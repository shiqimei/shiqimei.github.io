// Shared by the browser checks (check-a11y.js, check-search.js): find Chrome, and serve the
// built site on 127.0.0.1 the way GitHub Pages does (/x finds x.html, /dir/ finds dir/index.html,
// anything else gets 404.html with status 404).
import fs from 'fs';
import http from 'http';
import path from 'path';

export function findChrome() {
  const candidates = [
    process.env.CHROME_PATH,
    '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
  ].filter(Boolean);
  return candidates.find(p => fs.existsSync(p));
}

const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp',
  '.json': 'application/json', '.woff2': 'font/woff2', '.xml': 'application/xml' };

// `files` maps a site path to a file served in its place (check-search tests a broken js/search.js this way).
// `port` 0 picks a free one.
// /sw.js is a worker that does nothing unless `serviceWorker` is set: the pages still register it, but the other
// checks see every request reach this server, as they were written for (offline reading is check-offline's, BLO-64).
export const NO_OP_SERVICE_WORKER = '// test server: a service worker without a fetch handler (scripts/browser.js)\n';
export function serve(ROOT, files = {}, port = 0, { serviceWorker = false } = {}) {
  const server = http.createServer((req, res) => {
    let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (p === '/sw.js' && !serviceWorker && !files[p]) {
      res.writeHead(200, { 'Content-Type': TYPES['.js'], 'Cache-Control': 'no-store' });
      return res.end(NO_OP_SERVICE_WORKER);
    }
    let file = files[p] || path.join(ROOT, p);
    if (!files[p] && !file.startsWith(ROOT)) { res.writeHead(403); return res.end(); }
    if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, 'index.html');
    else if (!fs.existsSync(file) && fs.existsSync(file + '.html')) file += '.html';
    if (!fs.existsSync(file)) {
      // Like GitHub Pages: an address that does not exist gets the site's 404.html (status 404)
      const notFound = path.join(ROOT, '404.html');
      res.writeHead(404, fs.existsSync(notFound) ? { 'Content-Type': TYPES['.html'] } : {});
      return fs.existsSync(notFound) ? fs.createReadStream(notFound).pipe(res) : res.end();
    }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' });
    fs.createReadStream(file).pipe(res);
  });
  return new Promise(resolve => server.listen(port, '127.0.0.1', () => resolve(server)));
}

