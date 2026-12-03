// Bake an SVG's feTurbulence + feDisplacementMap "rough" filter into the geometry, so the figure renders as
// plain crisp vectors (no runtime filter: filters blur on phones and check-posts rejects them).
//
//   npm run bake-svg -- in.svg out.svg
//
// Every shape is redrawn as a polyline displaced by the same noise the filter would apply, then the filter is
// dropped. Needs Chrome (found as for the browser checks; CHROME_PATH overrides). Draw on paper (#faf7f0).
import fs from 'fs';
import puppeteer from 'puppeteer-core';
import { findChrome } from './browser.js';

(async () => {
  const [inp, out] = process.argv.slice(2);
  if (!inp || !out) { console.error('usage: npm run bake-svg -- in.svg out.svg'); process.exit(2); }
  const src = fs.readFileSync(inp, 'utf8');
  if (!/<filter\b/.test(src) || !/<feTurbulence\b/.test(src)) { console.error(`bake-svg: ${inp} has no <filter> with feTurbulence, nothing to bake`); process.exit(1); }
  const executablePath = findChrome();
  if (!executablePath) { console.error('bake-svg: Chrome not found; install Google Chrome or set CHROME_PATH'); process.exit(1); }
  const browser = await puppeteer.launch({ executablePath, args: ['--no-sandbox'] });
  const page = await browser.newPage();
  await page.setContent('<!doctype html><body></body>');
  const result = await page.evaluate((src) => {
    const NS = 'http://www.w3.org/2000/svg';
    const svg = new DOMParser().parseFromString(src, 'image/svg+xml').documentElement;
    document.body.appendChild(document.importNode(svg, true));
    const root = document.body.querySelector('svg');

    // Filter parameters
    const f = root.querySelector('filter');
    const turb = f.querySelector('feTurbulence');
    const freq = parseFloat(turb.getAttribute('baseFrequency'));
    const octaves = parseInt(turb.getAttribute('numOctaves') || '1');
    const seed = parseInt(turb.getAttribute('seed') || '0');
    const scale = parseFloat(f.querySelector('feDisplacementMap').getAttribute('scale'));
    const filterId = f.id;

    // Seeded 2D Perlin noise, one field per channel
    function rng(s) { return () => ((s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff); }
    function makeNoise(s) {
      const r = rng(s), p = [...Array(256).keys()];
      for (let i = 255; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [p[i], p[j]] = [p[j], p[i]]; }
      const perm = p.concat(p);
      const g = (h, x, y) => { const a = (h & 7) * Math.PI / 4; return Math.cos(a) * x + Math.sin(a) * y; };
      const fade = t => t * t * t * (t * (t * 6 - 15) + 10);
      return (x, y) => {
        const X = Math.floor(x) & 255, Y = Math.floor(y) & 255;
        x -= Math.floor(x); y -= Math.floor(y);
        const u = fade(x), v = fade(y);
        const aa = perm[perm[X] + Y], ab = perm[perm[X] + Y + 1], ba = perm[perm[X + 1] + Y], bb = perm[perm[X + 1] + Y + 1];
        const l1 = g(aa, x, y) + u * (g(ba, x - 1, y) - g(aa, x, y));
        const l2 = g(ab, x, y - 1) + u * (g(bb, x - 1, y - 1) - g(ab, x, y - 1));
        return l1 + v * (l2 - l1);
      };
    }
    const nx = makeNoise(seed * 2 + 1), ny = makeNoise(seed * 2 + 2);
    const fractal = (n, x, y) => { let s = 0, a = 1, fq = freq; for (let o = 0; o < octaves; o++) { s += n(x * fq, y * fq) * a; a /= 2; fq *= 2; } return s; };
    // fractalNoise output is (sum+1)/2 in [0,1]; displacement = scale*(C-0.5) = scale*sum/2
    const disp = (x, y) => [x + scale * fractal(nx, x, y) / 2 * 1.4, y + scale * fractal(ny, x, y) / 2 * 1.4];

    // 1. Expand <use> into real groups
    for (const u of [...root.querySelectorAll('use')]) {
      const ref = root.querySelector(u.getAttribute('href') || u.getAttribute('xlink:href'));
      const g = document.createElementNS(NS, 'g');
      for (const a of u.attributes) if (!['href', 'xlink:href', 'x', 'y'].includes(a.name)) g.setAttribute(a.name, a.value);
      const x = parseFloat(u.getAttribute('x') || 0), y = parseFloat(u.getAttribute('y') || 0);
      const t = (u.getAttribute('transform') || '') + (x || y ? ` translate(${x} ${y})` : '');
      if (t.trim()) g.setAttribute('transform', t.trim()); else g.removeAttribute('transform');
      const clone = ref.cloneNode(true); clone.removeAttribute('id');
      if (ref.tagName === 'g') { for (const a of clone.attributes) if (!g.hasAttribute(a.name)) g.setAttribute(a.name, a.value); while (clone.firstChild) g.appendChild(clone.firstChild); }
      else g.appendChild(clone);
      u.replaceWith(g);
    }
    // 2. Drop defs (filter + use sources) and filter attributes
    root.querySelectorAll('defs').forEach(d => d.remove());
    root.querySelectorAll('[filter]').forEach(e => { if (e.getAttribute('filter') === `url(#${filterId})`) e.removeAttribute('filter'); });

    // 3. Re-draw each shape as a displaced polyline in its own coordinates
    const geom = { path: ['d'], circle: ['cx', 'cy', 'r'], ellipse: ['cx', 'cy', 'rx', 'ry'], rect: ['x', 'y', 'width', 'height', 'rx', 'ry'], line: ['x1', 'y1', 'x2', 'y2'], polyline: ['points'], polygon: ['points'] };
    const rootInv = root.getScreenCTM().inverse();
    const fmt = n => (Math.round(n * 10) / 10).toString();
    let pts = 0;
    for (const el of [...root.querySelectorAll(Object.keys(geom).join(','))]) {
      const L = el.getTotalLength();
      const toRoot = rootInv.multiply(el.getScreenCTM()), back = toRoot.inverse();
      const step = Math.max(0.4, Math.min(2.5, L / 30));
      const n = Math.max(2, Math.ceil(L / step));
      const raw = [];
      for (let i = 0; i <= n; i++) raw.push(el.getPointAtLength(L * i / n));
      // split subpaths where consecutive samples jump (moveto gaps)
      const subs = [[raw[0]]];
      for (let i = 1; i < raw.length; i++) {
        const a = raw[i - 1], b = raw[i];
        if (Math.hypot(b.x - a.x, b.y - a.y) > step * 1.8 + 0.5) subs.push([]);
        subs[subs.length - 1].push(b);
      }
      let d = '';
      for (const s of subs) {
        const closed = s.length > 2 && Math.hypot(s[0].x - s.at(-1).x, s[0].y - s.at(-1).y) < 0.01;
        const q = (closed ? s.slice(0, -1) : s).map(p => {
          const r = new DOMPoint(p.x, p.y).matrixTransform(toRoot);
          const [X, Y] = disp(r.x, r.y);
          return new DOMPoint(X, Y).matrixTransform(back);
        });
        pts += q.length;
        d += 'M' + q.map(p => fmt(p.x) + ' ' + fmt(p.y)).join('L') + (closed ? 'Z' : '');
      }
      const p = document.createElementNS(NS, 'path');
      for (const a of el.attributes) if (!geom[el.tagName].includes(a.name)) p.setAttribute(a.name, a.value);
      p.setAttribute('d', d);
      el.replaceWith(p);
    }
    return { svg: new XMLSerializer().serializeToString(root), pts };
  }, src);
  fs.writeFileSync(out, result.svg.replace(/ xmlns="http:\/\/www.w3.org\/1999\/xhtml"/g, '') + '\n');
  console.log(out, result.pts, 'points', fs.statSync(out).size, 'bytes');
  await browser.close();
})();
