// Local preview while writing (BLO-48): npm run dev [-- <slug>] [--port N] [--host H]
//
// Serves the site from the repo root the way GitHub Pages does (/posts/x -> posts/x.html, /zh/ -> zh/index.html,
// 404.html for anything missing), watches the sources and rebuilds on save, then reloads only the browser tabs
// whose page changed (a CSS, client JS or image change reloads every tab).
//
// A rebuild is the same steps precheck runs (og-images.js, feed-images.js, photos.js, build.js; about 1 s for the whole
// site), so what lands on disk is exactly what npm run build writes, and the committed-site check in CI
// (node scripts/build.js && git diff --exit-code) is unaffected. build.js is not incremental: every page depends
// on the post list (home, feeds, search, "Reading on" links), and a full run is fast enough.
//
// The reload script is added to HTML responses on the fly, never written to a file. It is an external
// same-origin script (/__dev/reload.js) talking to /__dev/events over EventSource, both allowed by the pages'
// own CSP (script-src 'self', connect-src 'self'), so the preview runs under the real policy.
//
// After each rebuild caused by a post (src/posts/<slug>.md or images/<slug>/), npm run precheck -- <slug>
// --no-build runs in the background and its ✗ items are printed. They never block the preview.
import fs from 'fs';
import os from 'os';
import http from 'http';
import path from 'path';
import crypto from 'crypto';
import { spawn } from 'child_process';
import { fileURLToPath } from 'url';

const DEFAULT_ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const BUILD_STEPS = [['og-images.js'], ['feed-images.js'], ['photos.js'], ['build.js']];

// Sources that feed the build, relative to the root. Generated output (images/og, images/feed, photo copies, pages) is not watched.
const WATCH_DIRS = ['src', 'templates', 'css', 'js', 'images', 'scripts', 'fonts'];
const WATCH_FILES = ['about.html', 'projects.html']; // hand-written pages (build.js adds their CSP and the /zh/ copies)
const SOURCE_EXT = /\.(md|html|css|js|json|svg|png|jpe?g|webp|gif|woff2?|ttf)$/;
const IGNORED = /^(images\/(og|feed)\/|scripts\/tests\/)|(^|\/)\.|~$|\.swp$|\.tmp$/;
// Not part of the site: never served (as on GitHub Pages, where _config.yml excludes them)
const PRIVATE = /^(src|scripts|templates|node_modules)(\/|$)|^(CLAUDE\.md|README\.md|AGENTS\.md|package(-lock)?\.json|lighthouserc\.json)$/;

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.xml': 'application/xml; charset=utf-8', '.txt': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif',
  '.webp': 'image/webp', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf',
  '.mp4': 'video/mp4', '.webm': 'video/webm', '.pdf': 'application/pdf',
};

export const RELOAD_SCRIPT_TAG = '<script src="/__dev/reload.js" defer></script>';

// One key per page, whatever address form the browser used: / /zh /posts/x /zh/posts/x /about
export function pageKey(p) {
  const k = p.replace(/\/index\.html$/, '/').replace(/\.html$/, '').replace(/\/+$/, '');
  return k || '/';
}

// The browser side: kept tiny and served from memory. Reloads when its own page (or everything) changed,
// and once after the dev server restarts (a new server id).
// window.__blogDev tells the pages not to register the offline service worker (BLO-64), which would serve saved
// copies instead of the rebuilt files.
const CLIENT = `(function(){
window.__blogDev=true;
function key(p){p=p.replace(/\\/index\\.html$/,'/').replace(/\\.html$/,'').replace(/\\/+$/,'');return p||'/'}
var id=null,es=new EventSource('/__dev/events');
es.addEventListener('hello',function(e){if(id&&id!==e.data)location.reload();id=e.data});
es.addEventListener('reload',function(e){var d=JSON.parse(e.data);if(d.all||d.pages.indexOf(key(location.pathname))>=0)location.reload()});
})();
`;

export const DEV_SERVICE_WORKER = `self.addEventListener('install',function(){self.skipWaiting()});
self.addEventListener('activate',function(e){e.waitUntil(caches.keys().then(function(k){return Promise.all(k.map(function(n){return caches.delete(n)}))})
.then(function(){return self.registration.unregister()}).then(function(){return self.clients.matchAll()}).then(function(c){c.forEach(function(x){x.navigate(x.url)})}))});
`;

// Served HTML files and a hash of each, to tell which pages a rebuild really changed
function htmlHashes(root) {
  const out = new Map();
  const walk = rel => {
    for (const e of fs.readdirSync(path.join(root, rel), { withFileTypes: true })) {
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.name.startsWith('.') || PRIVATE.test(r)) continue;
      if (e.isDirectory()) walk(r);
      else if (e.name.endsWith('.html')) out.set(r, crypto.createHash('sha1').update(fs.readFileSync(path.join(root, r))).digest('hex'));
    }
  };
  walk('');
  return out;
}

function lanAddresses() {
  return Object.values(os.networkInterfaces()).flat().filter(a => a && a.family === 'IPv4' && !a.internal).map(a => a.address);
}

// The post a source path belongs to, if any
function postOf(rel, root) {
  const m = /^src\/posts\/([^/]+)\.md$/.exec(rel) || /^images\/([^/]+)\//.exec(rel);
  return m && fs.existsSync(path.join(root, 'src/posts', m[1] + '.md')) ? m[1] : null;
}

export async function startDev({ root = DEFAULT_ROOT, port = 4000, host = '0.0.0.0', slug = null, log = console.log, precheck = true, strictPort = false } = {}) {
  const serverId = crypto.randomBytes(6).toString('hex');
  const clients = new Set();
  const listeners = new Set(); // in-process subscribers (tests)
  const send = (event, data) => {
    for (const fn of listeners) fn(event, data);
    for (const res of clients) res.write(`event: ${event}\ndata: ${typeof data === 'string' ? data : JSON.stringify(data)}\n\n`);
  };

  // --- build ---
  let hashes = htmlHashes(root);
  let building = false, checking = null, lastBuildEnd = 0;
  // Saves noticed so far (each batch of changed files is one) and how many are still waiting for or in a rebuild
  let batches = 0, queued = 0;
  let urls = { local: `http://localhost:${port}`, lan: [] };
  const runStep = ([script, ...args]) => new Promise(resolve => {
    const child = spawn(process.execPath, [path.join(root, 'scripts', script), ...args], { cwd: root });
    let out = '';
    child.stdout.on('data', d => { out += d; });
    child.stderr.on('data', d => { out += d; });
    child.on('close', status => resolve({ status, out }));
  });

  async function rebuild(changed, batch = 0) {
    if (checking) { checking.kill(); checking = null; }
    building = true;
    const t0 = Date.now();
    let failed = null;
    for (const step of BUILD_STEPS) {
      const r = await runStep(step);
      if (r.status !== 0) { failed = { step: step[0], out: r.out }; break; }
    }
    const ms = Date.now() - t0;
    building = false;
    lastBuildEnd = Date.now();
    const names = [...changed].slice(0, 3).join(', ') + (changed.size > 3 ? ` +${changed.size - 3}` : '');
    if (failed) {
      log(`✗ ${names}: ${failed.step} failed after ${ms} ms; the preview still shows the last good build`);
      for (const l of failed.out.trim().split('\n').slice(-8)) log(`    ${l}`);
      return { ok: false, ms };
    }
    const next = htmlHashes(root);
    const pages = new Set();
    for (const [f, h] of next) if (hashes.get(f) !== h) pages.add(pageKey('/' + f));
    hashes = next;
    // Served as-is (not through build.js): a style, client script, font or figure change can touch any page
    const all = [...changed].some(f => /^(css|js|fonts|images)\//.test(f));
    const list = [...pages].sort();
    const what = all ? 'reloading every page' : list.length ? `reloading ${list.length > 6 ? list.slice(0, 6).join(' ') + ` +${list.length - 6}` : list.join(' ')}` : 'no page changed';
    log(`↻ ${names}: rebuilt in ${ms} ms, ${what}`);
    send('reload', { all, pages: list, ms, batch });
    return { ok: true, ms, pages: list, all };
  }

  function runPrecheck(slugs, batch = 0) {
    if (!precheck || !slugs.length) return;
    const child = spawn(process.execPath, [path.join(root, 'scripts/precheck.js'), ...slugs, '--no-build'], { cwd: root });
    checking = child;
    let out = '';
    child.stdout.on('data', d => { out += d; });
    child.stderr.on('data', d => { out += d; });
    child.on('close', code => {
      if (checking !== child) return; // superseded by a newer save
      checking = null;
      if (code === 0) { log(`  ✓ precheck ${slugs.join(', ')}: nothing to fix`); send('precheck', { ok: true, slugs, batch }); return; }
      if (code === null) return;
      // Only the ✗ items and their lines, not the ✓ list
      const report = [];
      let inBad = false;
      for (const l of out.split('\n')) {
        if (/^✗ /.test(l)) { inBad = true; report.push(l); } else if (/^[✓·] /.test(l) || !l.trim()) inBad = false;
        else if (inBad) report.push(l);
      }
      log(`  ⚠ precheck ${slugs.join(', ')} (not blocking; npm run precheck -- ${slugs.join(' ')} for the full list):`);
      for (const l of report.length ? report : out.trim().split('\n').slice(-6)) log(`    ${l}`);
      send('precheck', { ok: false, slugs, report, batch });
    });
  }

  let queue = Promise.resolve();
  function schedule(changed) {
    const batch = ++batches;
    queued++;
    queue = queue.then(async () => {
      const r = await rebuild(changed, batch).finally(() => { queued--; });
      const slugs = [...new Set([...changed].map(f => postOf(f, root)).filter(Boolean))];
      if (r.ok) {
        for (const s of slugs) log(`    ${s}:  ${urls.local}/posts/${s}   ${urls.local}/zh/posts/${s}`);
        runPrecheck(slugs, batch);
      }
      return r;
    });
    return queue;
  }

  const photoCopy = rel => {
    try { return Object.hasOwn(JSON.parse(fs.readFileSync(path.join(root, 'images/photos.json'), 'utf-8')), `/${rel}`); } catch { return false; }
  };

  // --- watch ---
  let timer = null;
  const changedFiles = new Set();
  const onChange = rel => {
    if (!rel) return;
    rel = rel.split(path.sep).join('/');
    if (IGNORED.test(rel)) return;
    // AVIF / WebP / JPEG copies photos.js writes (BLO-62): generated, like images/og and images/feed
    if (rel === 'images/photos.json' || /\.avif$/i.test(rel) || photoCopy(rel)) return;
    // build.js itself rewrites about.html / projects.html (their CSP): ignore our own writes
    if (WATCH_FILES.includes(rel) && (building || Date.now() - lastBuildEnd < 300)) return;
    changedFiles.add(rel);
    clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      // Keep files that exist and deletions of real sources; drop editors' and sed's short-lived temp files
      const batch = new Set([...changedFiles].filter(f => {
        try { return fs.statSync(path.join(root, f)).isFile(); } catch { return SOURCE_EXT.test(f); }
      }));
      changedFiles.clear();
      if (batch.size) schedule(batch);
    }, 120);
  };
  // One non-recursive watcher per directory: a directory watch keeps seeing a file that an editor or git
  // replaces (write to temp, rename over), which Node's recursive watch on Linux loses track of.
  const watchers = new Map();
  const watchDir = rel => {
    if (watchers.has(rel) || IGNORED.test(rel + '/')) return;
    let w;
    try { w = fs.watch(path.join(root, rel), (_e, f) => {
      if (!f) return;
      const child = `${rel}/${f}`;
      try { if (fs.statSync(path.join(root, child)).isDirectory()) { watchTree(child); return; } } catch {}
      onChange(child);
    }); } catch { return; }
    w.on('error', () => { w.close(); watchers.delete(rel); });
    watchers.set(rel, w);
  };
  const watchTree = rel => {
    watchDir(rel);
    for (const e of fs.readdirSync(path.join(root, rel), { withFileTypes: true })) if (e.isDirectory()) watchTree(`${rel}/${e.name}`);
  };
  for (const d of WATCH_DIRS) if (fs.existsSync(path.join(root, d))) watchTree(d);
  // The hand-written pages sit in the root, next to the generated ones: watch the root and keep only those names
  watchers.set('', fs.watch(root, (_e, f) => f && WATCH_FILES.includes(f) && onChange(f)));

  // --- serve ---
  function resolveFile(urlPath) {
    let rel;
    try { rel = decodeURIComponent(urlPath).replace(/^\/+/, ''); } catch { return null; }
    if (rel.split('/').some(s => s === '..' || (s.startsWith('.') && s !== '')) || PRIVATE.test(rel)) return null;
    const abs = p => path.join(root, p);
    const isFile = p => { try { return fs.statSync(abs(p)).isFile(); } catch { return false; } };
    const isDir = p => { try { return fs.statSync(abs(p)).isDirectory(); } catch { return false; } };
    if (rel === '' || rel.endsWith('/')) return isFile(rel + 'index.html') ? rel + 'index.html' : null;
    if (isFile(rel)) return rel;
    if (isFile(rel + '.html')) return rel + '.html'; // /posts/x -> posts/x.html, as on the live site
    if (isDir(rel) && isFile(rel + '/index.html')) return { redirect: '/' + rel + '/' };
    return null;
  }

  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    if (url.pathname === '/__dev/reload.js') {
      res.writeHead(200, { 'content-type': TYPES['.js'], 'cache-control': 'no-store' });
      return res.end(CLIENT);
    }
    // A service worker this address got from elsewhere (a built site served on the same port) would answer with saved
    // copies; this one removes itself and its caches, and the pages here do not register one (BLO-64)
    if (url.pathname === '/sw.js') {
      res.writeHead(200, { 'content-type': TYPES['.js'], 'cache-control': 'no-store' });
      return res.end(DEV_SERVICE_WORKER);
    }
    if (url.pathname === '/__dev/events') {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' });
      res.write(`retry: 500\nevent: hello\ndata: ${serverId}\n\n`);
      clients.add(res);
      const ping = setInterval(() => res.write(': ping\n\n'), 20000);
      req.on('close', () => { clearInterval(ping); clients.delete(res); });
      return;
    }
    let file = resolveFile(url.pathname);
    if (file && file.redirect) { res.writeHead(301, { location: file.redirect + url.search }); return res.end(); }
    let status = 200;
    if (!file) { status = 404; file = '404.html'; }
    const type = TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream';
    let body = fs.readFileSync(path.join(root, file));
    if (type.startsWith('text/html')) {
      const html = body.toString('utf-8');
      body = html.includes('</body>') ? html.replace(/<\/body>(?![\s\S]*<\/body>)/, `${RELOAD_SCRIPT_TAG}\n</body>`) : html + RELOAD_SCRIPT_TAG;
    }
    res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store' });
    res.end(req.method === 'HEAD' ? undefined : body);
  });

  // First build: sources may have changed since the site was last built
  const first = await (queue = queue.then(() => rebuild(new Set(['(start)']))));

  const listen = p => new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(p, host, () => { server.off('error', reject); resolve(server.address().port); });
  });
  let actual;
  for (let p = port, tries = 0; ; p++, tries++) {
    try { actual = await listen(p); break; } catch (e) {
      if (e.code !== 'EADDRINUSE' || strictPort || port === 0 || tries >= 20) throw e;
    }
  }
  urls = { local: `http://localhost:${actual}`, lan: host === '0.0.0.0' ? lanAddresses().map(a => `http://${a}:${actual}`) : [] };

  log(`\nPreview: ${first.ok ? `built in ${first.ms} ms` : 'the first build failed (see above); serving the last good build'}`);
  log(`  English   ${urls.local}/${slug ? `posts/${slug}` : ''}`);
  log(`  中文      ${urls.local}/zh/${slug ? `posts/${slug}` : ''}`);
  for (const l of urls.lan) log(`  Phone (same Wi-Fi)  ${l}/${slug ? `posts/${slug}` : ''}   ${l}/zh/${slug ? `posts/${slug}` : ''}`);
  log(`Watching ${WATCH_DIRS.join('/, ')}/ and ${WATCH_FILES.join(', ')}. Save a file and open tabs of the changed pages reload. Ctrl+C to stop.\n`);
  if (slug) runPrecheck([slug]);

  return {
    port: actual, urls, server,
    on: fn => { listeners.add(fn); return () => listeners.delete(fn); },
    idle: () => queue,
    // Readiness for tests and tools: saves noticed so far, and whether anything is still to come from them
    // (a save waiting out the 120 ms pause, a rebuild queued or running, a precheck running)
    state: () => ({ batches, busy: Boolean(timer) || queued > 0 || Boolean(checking) }),
    close: async () => {
      clearTimeout(timer);
      for (const w of watchers.values()) w.close();
      if (checking) checking.kill();
      for (const res of clients) res.end();
      await new Promise(r => server.close(r));
    },
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const value = name => (args.indexOf(name) >= 0 ? args[args.indexOf(name) + 1] : undefined);
  const slug = args.find((a, i) => !a.startsWith('--') && !['--port', '--host'].includes(args[i - 1]));
  const name = slug && slug.replace(/^src\/posts\//, '').replace(/\.md$/, '');
  if (name && !fs.existsSync(path.join(DEFAULT_ROOT, 'src/posts', name + '.md'))) {
    console.error(`dev: no src/posts/${name}.md (start one with npm run new-post -- ${name})`);
    process.exit(1);
  }
  startDev({ slug: name, port: Number(value('--port') ?? process.env.PORT ?? 4000), host: value('--host') ?? '0.0.0.0', strictPort: args.includes('--port') })
    .catch(e => { console.error(`dev: ${e.message}`); process.exit(1); });
}
