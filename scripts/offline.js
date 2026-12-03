// Offline reading (BLO-64): posts a reader has opened still open on a weak or dead network, with their figures and
// styles; any other page shows offline.html (English, or Chinese under /zh/) instead of the browser's error.
//
//   - registerOnPages(root): every served page but offline.html and the redirect stubs gets SW_REGISTER, a small
//     inline script that registers /sw.js after the load event (so it costs the first screen nothing), then sends the
//     worker the page's address and the files it loaded and loads the page's lazy figures, so the whole post is saved.
//     Not on a dev preview (npm run dev sets window.__blogDev) or when the reader asked to save data.
//   - writeServiceWorker(root): /sw.js from templates/sw.js with the MANIFEST of every site file (css, js, fonts,
//     images; not share or feed images) and its hash, and the SHELL it caches when installed. Run after the pages are
//     final; the output only depends on the files, so a rebuild gives the same sw.js.
// scripts/check-offline.js tests it in Chrome (CI); the build runs both steps.
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { sitePages } from './security.js';

export const OFFLINE_PAGE = 'offline.html';
export const PAGES_CACHE = 'blog-pages-v1';

export const SW_REGISTER = "(function(){var w=navigator.serviceWorker;if(!w)return;addEventListener('load',function(){if(window.__blogDev)return;"
  + "w.register('/sw.js',{updateViaCache:'none'}).then(function(){return w.ready}).then(function(){"
  + "function keep(){var c=navigator.connection;w.controller.postMessage({type:'keep',page:location.href,files:performance.getEntriesByType('resource').map(function(e){return e.name})});"
  + "if(c&&c.saveData)return;Array.prototype.forEach.call(document.querySelectorAll('img[loading=lazy]'),function(i){if(i.getClientRects().length)i.loading='eager'})}"
  + "if(w.controller)keep();else w.addEventListener('controllerchange',keep,{once:true})}).catch(function(){})})})();";
export const REGISTER_TAG = `<script>${SW_REGISTER}</script>`;

// A page that is really a page: has the site stylesheet and is not a redirect stub
export const wantsRegistration = (file, html) => path.basename(file) !== OFFLINE_PAGE
  && /<link rel="stylesheet" href="\/?css\/style\.css">/.test(html) && !/<meta http-equiv="refresh"/i.test(html);

export function withRegistration(html) {
  const out = html.split(`  ${REGISTER_TAG}\n`).join('');
  const at = out.lastIndexOf('</body>');
  if (at < 0) throw new Error('no </body> to put the service worker registration before');
  return `${out.slice(0, at)}  ${REGISTER_TAG}\n${out.slice(at)}`;
}

export function registerOnPages(root) {
  let pages = 0;
  for (const file of sitePages(root)) {
    const p = path.join(root, file);
    const html = fs.readFileSync(p, 'utf-8');
    if (!wantsRegistration(file, html)) continue;
    pages++;
    const out = withRegistration(html);
    if (out !== html) fs.writeFileSync(p, out);
  }
  return pages;
}

// Site files the worker may keep: what pages load. Share cards (images/og) and feed copies (images/feed) are only
// fetched by other sites and feed readers; photos.json is build data.
const ASSET_DIRS = ['css', 'js', 'fonts', 'images'];
const NOT_ASSETS = /^images\/(og|feed)\/|^images\/photos\.json$|(^|\/)\./;
const ROOT_ASSETS = /^(favicon\.png|avatar\.(png|avif|webp))$/;

export const hashOf = buf => crypto.createHash('sha256').update(buf).digest('hex').slice(0, 16);

export function assetFiles(root) {
  const out = [];
  const walk = rel => {
    for (const e of fs.readdirSync(path.join(root, rel), { withFileTypes: true })) {
      const r = `${rel}/${e.name}`;
      if (NOT_ASSETS.test(r)) continue;
      if (e.isDirectory()) walk(r); else out.push(r);
    }
  };
  for (const d of ASSET_DIRS) if (fs.existsSync(path.join(root, d))) walk(d);
  for (const f of fs.readdirSync(root)) if (ROOT_ASSETS.test(f)) out.push(f);
  out.push(OFFLINE_PAGE);
  return out.sort();
}

// What the worker caches when it is installed: enough to show any saved post and the offline page
export const isShell = f => f === OFFLINE_PAGE || f === 'favicon.png' || /^css\/[^/]+\.css$/.test(f) || /^js\/[^/]+\.js$/.test(f)
  || /^fonts\/[^/]+-core\.woff2$/.test(f);

// `files` maps a site path ('css/style.css') to a file read in its place (scripts/check-offline.js uses it to
// make the worker of a "next deploy")
export function serviceWorkerSource(root, files = {}) {
  const manifest = {};
  for (const f of assetFiles(root)) manifest[`/${encodeURI(f)}`] = hashOf(fs.readFileSync(files[f] || path.join(root, f)));
  const shell = Object.keys(manifest).filter(p => isShell(decodeURI(p.slice(1))));
  const template = fs.readFileSync(path.join(root, 'templates', 'sw.js'), 'utf-8');
  const json = v => JSON.stringify(v, null, 2);
  return template.replace('{{MANIFEST}}', () => json(manifest)).replace('{{SHELL}}', () => json(shell));
}

export function writeServiceWorker(root) {
  const src = serviceWorkerSource(root);
  const p = path.join(root, 'sw.js');
  if (!fs.existsSync(p) || fs.readFileSync(p, 'utf-8') !== src) fs.writeFileSync(p, src);
  return { files: (src.match(/": "[0-9a-f]{16}"/g) || []).length };
}

// The offline page's doodle: a cloud and a crossed-out signal, drawn with a steady wobble like the site's other
// sketches (same path style: absolute start, then short relative steps). Deterministic, so a rebuild is identical.
function wobbly(points, seed) {
  const wob = i => 0.55 * Math.sin(i * 0.37 + seed) + 0.35 * Math.sin(i * 0.11 + seed * 2.3);
  const out = points.map(([x, y], i) => [x + wob(i), y + wob(i + 97)]);
  const r = v => { const s = (Math.round(v * 10) / 10).toFixed(1).replace(/\.0$/, ''); return s.replace(/^(-?)0\./, '$1.'); };
  let d = `M${r(out[0][0])} ${r(out[0][1])}l`;
  for (let i = 1; i < out.length; i++) {
    const dx = out[i][0] - out[i - 1][0], dy = out[i][1] - out[i - 1][1];
    d += `${i > 1 ? ' ' : ''}${r(dx)} ${r(dy)}`.replace(/ -/g, ' -');
  }
  return d;
}
const arc = (cx, cy, rx, ry, from, to, step = 2.6) => {
  const n = Math.max(2, Math.round(Math.abs(to - from) * Math.max(rx, ry) / step));
  return Array.from({ length: n + 1 }, (_, i) => { const a = from + (to - from) * i / n; return [cx + rx * Math.cos(a), cy + ry * Math.sin(a)]; });
};
const line = (x1, y1, x2, y2, step = 2.6) => {
  const n = Math.max(2, Math.round(Math.hypot(x2 - x1, y2 - y1) / step));
  return Array.from({ length: n + 1 }, (_, i) => [x1 + (x2 - x1) * i / n, y1 + (y2 - y1) * i / n]);
};
export function offlineArt() {
  const D = Math.PI / 180;
  // cloud: flat base and three lumps, drawn clockwise from the bottom left
  const cloud = [
    ...line(118, 214, 300, 214),
    ...arc(296, 184, 32, 30, 90 * D, -60 * D).slice(1),
    ...arc(238, 140, 52, 50, -10 * D, -165 * D).slice(1),
    ...arc(150, 170, 38, 34, -60 * D, -215 * D).slice(1),
    ...arc(122, 196, 20, 18, -150 * D, -270 * D).slice(1),
  ];
  const signal = [
    `<path class="draw d2 clay" d="${wobbly(arc(300, 318, 52, 52, -140 * D, -40 * D), 1.7)}"/>`,
    `<path class="draw d2 clay" d="${wobbly(arc(300, 318, 34, 34, -140 * D, -40 * D), 2.9)}"/>`,
    `<path class="draw d2 clay" d="${wobbly(arc(300, 318, 16, 16, -140 * D, -40 * D), 4.1)}"/>`,
    `<path class="draw d4 clay" d="${wobbly(arc(300, 330, 3, 3, 0, 2 * Math.PI, 1), 5.3)}z"/>`,
    `<path class="draw d4" d="${wobbly(line(252, 252, 350, 344), 6.6)}"/>`,
  ];
  const rain = [[150, 238, 140, 262], [192, 240, 182, 264], [234, 238, 224, 262]]
    .map(([a, b, c, d2], i) => `<path class="dash" d="${wobbly(line(a, b, c, d2), 8 + i)}"/>`);
  const ground = `<path class="draw faint" d="${wobbly(line(24, 352, 396, 352), 11.2)}"/>`;
  return [
    '        <svg class="sketch" viewBox="0 0 420 380">',
    `          <path class="draw" d="${wobbly(cloud, 0.4)}z"/>`,
    ...signal.map(s => `          ${s}`),
    ...rain.map(s => `          ${s}`),
    `          ${ground}`,
    '        </svg>',
  ].join('\n');
}
