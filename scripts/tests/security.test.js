// Tests for scripts/security.js (BLO-37): the CSP the build writes into each page, and rel="noopener".
// The static half of check-csp.js runs on a tiny site in a temporary directory (deleted afterwards).
// Run: npm test
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { spawnSync } from 'child_process';
import { fileURLToPath } from 'url';
import { secureHtml, cspPolicy, addNoopener, inlineSources } from '../security.js';

const CHECKER = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'check-csp.js');
const temps = [];
after(() => { for (const t of temps) fs.rmSync(t, { recursive: true, force: true }); });
const hash = s => `'sha256-${crypto.createHash('sha256').update(s, 'utf8').digest('base64')}'`;

const PAGE = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <title>T</title>
  <script>document.documentElement.classList.add('js')</script>
  <script type="application/ld+json">{"@type":"WebSite"}</script>
  <style>.a{color:red}</style>
</head>
<body>
  <p style="color:#d73948">x</p><span style="a&amp;b">y</span>
  <script>var s = '<a target="_blank" rel="noopener" style="evil">';</script>
  <a href="https://example.com" target="_blank">out</a>
  <a href="https://example.com" target="_blank" rel="me">me</a>
  <script src="/js/search.js" defer></script>
</body>
</html>
`;

test('policy hashes inline scripts, styles and style attributes; JSON-LD and script text are left out', () => {
  const policy = cspPolicy(PAGE);
  const scriptSrc = policy.split('; ').find(d => d.startsWith('script-src '));
  assert.equal(scriptSrc, ['script-src', "'self'", ...[hash("document.documentElement.classList.add('js')"),
    hash(`var s = '<a target="_blank" rel="noopener" style="evil">';`)].sort()].join(' '));
  const styleSrc = policy.split('; ').find(d => d.startsWith('style-src '));
  assert.ok(styleSrc.includes(hash('.a{color:red}')));
  assert.ok(styleSrc.includes("'unsafe-hashes'"));
  assert.ok(styleSrc.includes(hash('color:#d73948')));
  assert.ok(styleSrc.includes(hash('a&b')), 'attribute value is hashed after entity decoding');
  assert.ok(!styleSrc.includes(hash('evil')), 'a style= inside a script string is not an attribute');
  assert.ok(!policy.includes('unsafe-inline'));
  assert.ok(!policy.includes('media-src'));
  assert.ok(cspPolicy('<video src="/v.mp4"></video>').includes("media-src 'self'"));
});

test('noopener is added to new-tab links, an existing rel is kept, script text is untouched', () => {
  const out = addNoopener(PAGE);
  assert.ok(out.includes('<a rel="noopener" href="https://example.com" target="_blank">out</a>'));
  assert.ok(out.includes('rel="me noopener"'));
  assert.ok(out.includes(`var s = '<a target="_blank" rel="noopener" style="evil">';`));
});

test('secureHtml puts the metas right after <meta charset>, and running it again changes nothing', () => {
  const once = secureHtml(PAGE);
  assert.match(once, /<meta charset="UTF-8">\n {2}<meta http-equiv="Content-Security-Policy" content="[^"]+">\n {2}<meta name="referrer" content="strict-origin-when-cross-origin">\n {2}<title>/);
  assert.equal(secureHtml(once), once);
  const stub = secureHtml('<html><head><meta charset="UTF-8"><title>Moved</title></head><body></body></html>');
  assert.match(stub, /<meta charset="UTF-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'self'; style-src 'self'; [^"]*"><meta name="referrer"[^>]*><title>/);
  assert.deepEqual(inlineSources(once).scripts, inlineSources(PAGE).scripts);
});

test('check-csp --static passes a secured site and fails on each kind of gap', () => {
  const run = files => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'check-csp-'));
    temps.push(dir);
    for (const [f, html] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
      fs.writeFileSync(path.join(dir, f), html);
    }
    return spawnSync(process.execPath, [CHECKER, '--root', dir, '--static'], { encoding: 'utf-8' });
  };
  const good = secureHtml(PAGE);
  assert.equal(run({ 'index.html': good }).status, 0);
  const cases = {
    'no CSP meta': [good.replace(/ *<meta http-equiv="Content-Security-Policy"[^>]*>\n/, ''), /0 Content-Security-Policy metas/],
    'inline script changed': [good.replace("add('js')", "add('x')"), /CSP is out of date/],
    'external script without SRI': [good.replace('</head>', '<script src="https://cdn.example.com/a.js"></script></head>'), /no integrity/],
    '_blank without noopener': [good.replace('</body>', '<a href="/x" target="_blank">x</a></body>'), /without rel="noopener"/],
    'no referrer meta': [good.replace(/ *<meta name="referrer"[^>]*>\n/, ''), /meta name="referrer"/],
  };
  for (const [name, [html, want]] of Object.entries(cases)) {
    const r = run({ 'index.html': html });
    assert.equal(r.status, 1, name);
    assert.match(r.stderr, want, name);
  }
});
