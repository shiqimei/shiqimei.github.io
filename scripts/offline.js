// Offline reading (BLO-64): posts a reader has opened still open on a weak or dead network, with their figures and
// styles; any other page shows offline.html (English, or Chinese under /zh/) instead of the browser's error.
//
//   - registerOnPages(root): every served page but offline.html and the redirect stubs gets SW_REGISTER, a small
//     inline script that registers /sw.js after the load event (so it costs the first screen nothing), then sends the
//     worker the page's address and the files it loaded and loads the page's lazy figures, so the whole post is saved.
//     Not on a dev preview (npm run dev sets window.__blogDev). A reader saving data gets no background downloads (BLO-69).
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

// Saving data (BLO-69): navigator.connection.saveData, or a 2g / slow-2g connection (Chrome, Edge and Samsung Internet
// tell; Safari and Firefox do not, so there the page acts as on a normal network). Then the page leaves an empty
// SAVE_DATA_CACHE as a mark for the worker (which installs before the page can tell it anything), says so with its
// files, and does not load its lazy figures ahead; the worker downloads nothing in the background. Otherwise the mark
// goes and the worker is registered when the browser is idle after load (requestIdleCallback, at most 3 s later;
// Safari has none: 1 s after load).
export const SAVE_DATA_CACHE = 'blog-save-data';
export const SW_REGISTER = "(function(){var w=navigator.serviceWorker;if(!w)return;addEventListener('load',function(){if(window.__blogDev)return;"
  + "var c=navigator.connection,light=!!(c&&(c.saveData||/2g$/.test(c.effectiveType||''))),k=window.caches;"
  + `function go(){(k?(light?k.open('${SAVE_DATA_CACHE}'):k.delete('${SAVE_DATA_CACHE}')).catch(function(){}):Promise.resolve()).then(function(){`
  + "return w.register('/sw.js',{updateViaCache:'none'})}).then(function(){return w.ready}).then(function(){"
  + "function keep(){w.controller.postMessage({type:'keep',page:location.href,light:light,files:performance.getEntriesByType('resource').map(function(e){return e.name})});"
  + "if(light)return;Array.prototype.forEach.call(document.querySelectorAll('img[loading=lazy]'),function(i){if(i.getClientRects().length)i.loading='eager'})}"
  + "if(w.controller)keep();else w.addEventListener('controllerchange',keep,{once:true})}).catch(function(){})}"
  + "if(window.requestIdleCallback)requestIdleCallback(go,{timeout:3000});else setTimeout(go,1000)})})();";
export const REGISTER_TAG = `<script>${SW_REGISTER}</script>`;

// Home pages (BLO-67): after load, each post card whose page is saved on this device gets a small "Saved" / "已存"
// tag (absolutely placed in the card's top corner, so nothing moves; its text is part of the link's name). When the
// page has no network (navigator.onLine false, or the worker showed its saved copy: <html data-saved-copy>), the
// <html> gets data-net="off": cards not saved look faded and dashed, and their name ends "needs a connection".
// Reads only the pages cache: no request. Runs again when the page comes back from the back/forward cache and when
// the connection changes. Inline (hashed by the CSP like the registration), only on the two home pages.
export const HOME_PAGES = ['index.html', 'zh/index.html'];
export const SAVED_TEXT = {
  en: { saved: 'Saved', savedMore: ' for offline reading', need: ' (needs a connection)' },
  zh: { saved: '已存', savedMore: '，可离线阅读', need: '（需联网）' },
};
export const HOME_SAVED = "(function(){var d=document.documentElement,w=window;if(!w.caches)return;"
  + `var T=d.lang.indexOf('zh')===0?${JSON.stringify(SAVED_TEXT.zh)}:${JSON.stringify(SAVED_TEXT.en)},copy=d.hasAttribute('data-saved-copy'),off=null;`
  + "function key(h){return new URL(h,location.href).pathname.replace(/\\/index\\.html$/,'/').replace(/\\.html$/,'')}"
  + "function span(c,t){var s=document.createElement('span');s.className=c;s.textContent=t;return s}"
  + "function mark(){caches.open(" + JSON.stringify(PAGES_CACHE) + ").then(function(c){return c.keys()}).then(function(keys){var have={};"
  + "keys.forEach(function(k){have[key(k.url)]=1});"
  + "Array.prototype.forEach.call(document.querySelectorAll('a.post-card'),function(a){var s=!!have[key(a.href)],t=a.querySelector('.saved-tag'),n=a.querySelector('.need-net');"
  + "a.classList.toggle('saved',s);"
  + "if(s&&!t){t=span('saved-tag','');t.innerHTML='<svg aria-hidden=\"true\" viewBox=\"0 0 12 12\"><path d=\"M2.2 6.4l2.3 2.4 5.3-5.6\"/></svg>';"
  + "t.appendChild(document.createTextNode(T.saved));t.appendChild(span('vh',T.savedMore));a.appendChild(t)}else if(!s&&t)t.remove();"
  + "if(!s&&off&&!n)a.appendChild(span('vh need-net',T.need));else if((s||!off)&&n)n.remove()})}).catch(function(){})}"
  + "function net(o){off=o;if(o)d.setAttribute('data-net','off');else d.removeAttribute('data-net');mark()}"
  + "function start(){net(copy||navigator.onLine===false)}"
  + "if(document.readyState==='complete')start();else addEventListener('load',start);"
  + "addEventListener('pageshow',function(e){if(e.persisted)start()});"
  + "addEventListener('offline',function(){net(true)});addEventListener('online',function(){copy=false;net(false)})})();";
export const HOME_SAVED_TAG = `<script>${HOME_SAVED}</script>`;

// A page that is really a page: has the site stylesheet and is not a redirect stub
export const wantsRegistration = (file, html) => path.basename(file) !== OFFLINE_PAGE
  && /<link rel="stylesheet" href="\/?css\/[a-z-]+\.css">/.test(html) && !/<meta http-equiv="refresh"/i.test(html);

// `tags` go before </body>, each once, in this order
export function withRegistration(html, tags = [REGISTER_TAG]) {
  let out = html;
  for (const t of [REGISTER_TAG, HOME_SAVED_TAG]) out = out.split(`  ${t}\n`).join('');
  const at = out.lastIndexOf('</body>');
  if (at < 0) throw new Error('no </body> to put the service worker registration before');
  return `${out.slice(0, at)}${tags.map(t => `  ${t}\n`).join('')}${out.slice(at)}`;
}

export const isHome = file => HOME_PAGES.includes(file.split(path.sep).join('/'));

export function registerOnPages(root) {
  let pages = 0;
  for (const file of sitePages(root)) {
    const p = path.join(root, file);
    const html = fs.readFileSync(p, 'utf-8');
    if (!wantsRegistration(file, html)) continue;
    pages++;
    const out = withRegistration(html, isHome(file) ? [HOME_SAVED_TAG, REGISTER_TAG] : [REGISTER_TAG]);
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
