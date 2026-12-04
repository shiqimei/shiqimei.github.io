// scripts/check-audit.js (BLO-77): the Dependency audit workflow fails on a high or critical npm advisory and says
// which package, which version and what fixes it. Real `npm audit` against a stand-in registry (its audit endpoint,
// package metadata and GitHub's advisory lookup), so the test never depends on what is published upstream today:
// a project with lodash 4.17.20 (a real old version with real high advisories) fails, the same with nothing reported
// passes. Also: the workflow runs on push and weekly and is not a Deploy Pages gate.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import http from 'http';
import zlib from 'zlib';
import { execFile } from 'child_process';
import { fileURLToPath } from 'url';
import { WORKFLOWS } from '../wait-for-checks.js';
import { fixedIn } from '../check-audit.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const SCRIPT = path.join(ROOT, 'scripts/check-audit.js');

// A project: package.json "wrapper" (which depends on minimist 1.2.5) and dev dependency lodash 4.17.20
function project() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'check-audit-'));
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({
    name: 'audit-sample', version: '1.0.0', private: true, dependencies: { wrapper: '^1.0.0' }, devDependencies: { lodash: '4.17.20' },
  }));
  fs.writeFileSync(path.join(dir, 'package-lock.json'), JSON.stringify({
    name: 'audit-sample', version: '1.0.0', lockfileVersion: 3, requires: true,
    packages: {
      '': { name: 'audit-sample', version: '1.0.0', dependencies: { wrapper: '^1.0.0' }, devDependencies: { lodash: '4.17.20' } },
      'node_modules/lodash': { version: '4.17.20', resolved: 'http://registry.invalid/lodash-4.17.20.tgz', dev: true },
      'node_modules/wrapper': { version: '1.0.0', resolved: 'http://registry.invalid/wrapper-1.0.0.tgz', dependencies: { minimist: '1.2.5' } },
      'node_modules/minimist': { version: '1.2.5', resolved: 'http://registry.invalid/minimist-1.2.5.tgz' },
    },
  }));
  return dir;
}

// The advisories as the registry reports them (lodash's is GHSA-35jh-r3h4-6jhm, minimist's GHSA-xvch-5gv4-984h)
const LODASH_HIGH = { id: 1106913, url: 'https://github.com/advisories/GHSA-35jh-r3h4-6jhm', title: 'Command Injection in lodash', severity: 'high', vulnerable_versions: '<4.17.21', cwe: ['CWE-77'], cvss: { score: 7.2 } };
const MINIMIST_CRITICAL = { id: 1096466, url: 'https://github.com/advisories/GHSA-xvch-5gv4-984h', title: 'Prototype Pollution in minimist', severity: 'critical', vulnerable_versions: '<1.2.6', cwe: ['CWE-1321'], cvss: { score: 9.8 } };
const PATCHED = { 'GHSA-35jh-r3h4-6jhm': ['lodash', '4.17.21'], 'GHSA-xvch-5gv4-984h': ['minimist', '1.2.6'] };
const VERSIONS = {
  lodash: { '4.17.20': {}, '4.17.21': {} },
  minimist: { '1.2.5': {}, '1.2.6': {} },
  wrapper: { '1.0.0': { minimist: '1.2.5' }, '1.1.0': { minimist: '^1.2.6' } },
};

// Stand-in registry + GitHub advisory API. `bulk` is the audit endpoint's answer (or a status code to fail with).
async function registry({ bulk = {}, advisoryApi = true } = {}) {
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c)).on('end', () => {
      const send = (code, body) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
      const url = new URL(req.url, 'http://x');
      if (url.pathname.startsWith('/-/npm/v1/security/')) {
        if (typeof bulk === 'number') return send(bulk, { error: 'down' });
        if (!url.pathname.endsWith('/advisories/bulk')) return send(404, {}); // no fallback to the old quick audit
        zlib.gunzipSync(Buffer.concat(chunks)); // npm sends the tree gzipped
        return send(200, bulk);
      }
      const adv = url.pathname.match(/^\/advisories\/(GHSA-[\w-]+)$/);
      if (adv) {
        if (!advisoryApi || !PATCHED[adv[1]]) return send(404, {});
        const [name, first] = PATCHED[adv[1]];
        return send(200, { ghsa_id: adv[1], vulnerabilities: [{ package: { ecosystem: 'npm', name }, first_patched_version: first }] });
      }
      const name = decodeURIComponent(url.pathname.slice(1));
      if (!VERSIONS[name]) return send(404, {});
      const versions = Object.fromEntries(Object.entries(VERSIONS[name]).map(([v, dependencies]) => [v,
        { name, version: v, dependencies, dist: { tarball: `http://registry.invalid/${name}-${v}.tgz` } }]));
      return send(200, { name, 'dist-tags': { latest: Object.keys(versions).at(-1) }, versions });
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${server.address().port}`, close: () => new Promise((r) => server.close(r)) };
}

function audit(dir, reg, args = [], env = {}) {
  return new Promise((resolve) => {
    execFile(process.execPath, [SCRIPT, '--dir', dir, ...args], {
      env: {
        ...process.env, GITHUB_ACTIONS: '', GITHUB_STEP_SUMMARY: '', GITHUB_TOKEN: '',
        npm_config_registry: `${reg.url}/`, npm_config_cache: path.join(dir, '.npm-cache'), npm_config_audit_level: '',
        CHECK_AUDIT_ADVISORY_API: reg.url, ...env,
      },
      timeout: 60000,
    }, (err, stdout, stderr) => resolve({ code: err ? err.code : 0, out: stdout + stderr }));
  });
}

async function withRegistry(opts, fn) {
  const reg = await registry(opts);
  try { return await fn(reg); } finally { await reg.close(); }
}

test('nothing reported: passes and says how many dependencies were audited', async () => {
  await withRegistry({ bulk: {} }, async (reg) => {
    const r = await audit(project(), reg);
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /✓ No high or critical advisories in 3 dependencies \(critical 0, high 0, moderate 0, low 0\)/);
  });
});

test('broken on purpose: lodash 4.17.20 with its high advisory fails, naming the package, version and fixed version', async () => {
  await withRegistry({ bulk: { lodash: [LODASH_HIGH] } }, async (reg) => {
    const r = await audit(project(), reg);
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, /^✗ HIGH lodash 4\.17\.20 \(direct dependency, dev only\)$/m);
    assert.match(r.out, /high: Command Injection in lodash, affects <4\.17\.21; fixed in lodash 4\.17\.21 - https:\/\/github\.com\/advisories\/GHSA-35jh-r3h4-6jhm/);
    assert.match(r.out, /fix: upgrade lodash to 4\.17\.21/);
    assert.match(r.out, /✗ 1 package with a high or worse advisory \(critical 0, high 1/);
  });
});

test('broken on purpose: a critical advisory deep in the tree fails and names who pulls it in', async () => {
  await withRegistry({ bulk: { minimist: [MINIMIST_CRITICAL] } }, async (reg) => {
    const r = await audit(project(), reg);
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, /^✗ CRITICAL minimist 1\.2\.5 \(required by wrapper\)$/m);
    assert.match(r.out, /fixed in minimist 1\.2\.6/);
    assert.match(r.out, /^✗ CRITICAL wrapper 1\.0\.0 \(direct dependency\)\n {4}flagged because it depends on vulnerable minimist$/m);
    // wrapper ^1.0.0 already allows 1.1.0 (minimist ^1.2.6), so npm can fix it without touching package.json
    assert.match(r.out, /flagged because it depends on vulnerable minimist\n {4}fix: `npm audit fix` \(stays within the ranges in package\.json\)/);
  });
});

test('a moderate advisory is listed but does not fail; --level moderate makes it fail', async () => {
  await withRegistry({ bulk: { lodash: [{ ...LODASH_HIGH, severity: 'moderate' }] } }, async (reg) => {
    const dir = project();
    const r = await audit(dir, reg);
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /· MODERATE lodash 4\.17\.20 .*below --level, not failing/);
    assert.match(r.out, /✓ No high or critical advisories in 3 dependencies \(critical 0, high 0, moderate 1, low 0\)/);
    assert.equal((await audit(dir, reg, ['--level', 'moderate'])).code, 1);
  });
});

test('an audit that cannot run is red, never a pass: registry down, no lockfile', async () => {
  await withRegistry({ bulk: 503 }, async (reg) => {
    const r = await audit(project(), reg);
    assert.equal(r.code, 2, r.out);
    assert.match(r.out, /check-audit: npm audit/);
    const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'check-audit-'));
    fs.writeFileSync(path.join(empty, 'package.json'), '{"name":"x","version":"1.0.0"}');
    const n = await audit(empty, reg);
    assert.equal(n.code, 2, n.out);
    assert.match(n.out, /ENOLOCK|lockfile/);
  });
});

test('the "fixed in" lookup failing does not change the verdict', async () => {
  await withRegistry({ bulk: { lodash: [LODASH_HIGH] }, advisoryApi: false }, async (reg) => {
    const r = await audit(project(), reg);
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, /fixed in lodash \(see advisory\) - https:\/\/github\.com\/advisories\/GHSA-35jh-r3h4-6jhm/);
  });
});

test('on GitHub Actions: one error annotation per failing package and a table in the job summary', async () => {
  await withRegistry({ bulk: { lodash: [LODASH_HIGH] } }, async (reg) => {
    const dir = project();
    const summary = path.join(dir, 'summary.md');
    const r = await audit(dir, reg, [], { GITHUB_ACTIONS: 'true', GITHUB_STEP_SUMMARY: summary });
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, /^::error file=package-lock\.json,title=high advisory in lodash::lodash 4\.17\.20: Command Injection in lodash; fixed in lodash 4\.17\.21; fix: upgrade lodash/m);
    const md = fs.readFileSync(summary, 'utf8');
    assert.match(md, /## npm audit/);
    assert.match(md, /\| ✗ high \| lodash 4\.17\.20 \| \[GHSA-35jh-r3h4-6jhm\]\(https:\/\/github\.com\/advisories\/GHSA-35jh-r3h4-6jhm\) \| 4\.17\.21 \|/);
  });
});

test('"fixed in" for a package with several advisories is the version that clears all of them', () => {
  const f = { name: 'lodash', advisories: [{ ghsa: 'A' }, { ghsa: 'B' }, { ghsa: 'C' }] };
  // lodash 4.17.20 on 2026-12-04: GHSA-35jh 4.17.21, GHSA-r5fr 4.18.0, GHSA-xxjr 4.17.23
  assert.equal(fixedIn(f, { 'A lodash': '4.17.21', 'B lodash': '4.18.0', 'C lodash': '4.17.23' }), '4.18.0');
  assert.equal(fixedIn(f, { 'A lodash': '4.9.0', 'B lodash': '4.10.0', 'C lodash': '4.10.0' }), '4.10.0');
  assert.equal(fixedIn(f, { 'A lodash': '4.17.21', 'B lodash': '4.18.0' }), null, 'one unknown: only the advisories can say');
});

test('workflow: on push to main, pull requests and weekly; runs check-audit; not a Deploy Pages gate', () => {
  const yml = fs.readFileSync(path.join(ROOT, '.github/workflows/dependency-audit.yml'), 'utf8');
  assert.match(yml, /^on:\n {2}push:\n {4}branches: \[main\]\n/m);
  assert.match(yml, /^ {2}pull_request:$/m);
  assert.match(yml, /^ {2}schedule:\n {4}- cron: '\d+ \d+ \* \* \d'/m);
  assert.match(yml, /^ {6}- run: node scripts\/check-audit\.js$/m);
  assert.ok(!WORKFLOWS.includes('dependency-audit.yml'), 'an upstream advisory must not hold back a post');
  assert.doesNotMatch(fs.readFileSync(path.join(ROOT, '.github/workflows/pages.yml'), 'utf8'), /dependency-audit|check-audit/);
});

test('Dependabot: npm security updates only (grouped), Actions version updates weekly in one PR', () => {
  const yml = fs.readFileSync(path.join(ROOT, '.github/dependabot.yml'), 'utf8');
  const block = (eco) => yml.split(/^ {2}- /m).find((b) => b.startsWith(`package-ecosystem: ${eco}`));
  const npm = block('npm');
  const actions = block('github-actions');
  assert.match(npm, /interval: weekly/);
  assert.match(npm, /open-pull-requests-limit: 0/, 'npm version updates stay off; security updates are not limited by this');
  assert.match(npm, /applies-to: security-updates/);
  assert.match(actions, /interval: weekly/);
  assert.match(actions, /open-pull-requests-limit: [12]\b/);
  assert.match(actions, /applies-to: version-updates/);
});
