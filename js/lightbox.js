// Post figures open full screen in the page (BLO-39). The build wraps each article image in
// <a class="figure-link" href="full file">, so without JS the link still opens the file.
// Pinch, double tap or double click, wheel or + / - / 0 zoom; drag or arrow keys pan; Esc, the close button, a tap on
// the background or the phone's Back closes. Zoom is committed to the image's real width and height
// (the transform scale only lives during a gesture), so SVGs are redrawn as vectors at every zoom.
(function () {
  var zh = /^zh/i.test(document.documentElement.lang);
  var T = zh
    ? { dialog: '图片查看', close: '关闭', hint: '双指或 + − 键缩放，拖动或方向键移动，Esc 关闭' }
    : { dialog: 'Image viewer', close: 'Close', hint: 'Pinch or press + and − to zoom, drag or use the arrow keys to move, Esc to close' };
  var MAX = 6, PAD = 12;
  var dlg, img, opener, ratio = 1, w0 = 0, h0 = 0, vw = 0, vh = 0;
  var s = 1, sc = 1, ox = 0, oy = 0; // live scale, committed scale, offset of the image centre
  var pts = new Map(), pinch = null, pan = null, tap = null, lastTap = null, frame = 0;

  if (history.state && history.state.lightbox) history.replaceState(null, '');

  function el(tag, cls) { var e = document.createElement(tag); e.className = cls; return e; }

  function build() {
    dlg = el('dialog', 'lightbox');
    dlg.setAttribute('aria-label', T.dialog);
    dlg.setAttribute('aria-describedby', 'lightboxHint');
    img = el('img', 'lightbox-img');
    img.draggable = false;
    var close = el('button', 'lightbox-close');
    close.type = 'button';
    close.setAttribute('aria-label', T.close);
    close.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6.2 6.4l11.5 11.3M17.9 6.1L6.1 17.8"/></svg>';
    var hint = el('p', 'lightbox-hint');
    hint.id = 'lightboxHint';
    hint.textContent = T.hint;
    dlg.append(img, close, hint);
    document.body.appendChild(dlg);
    close.addEventListener('click', requestClose);
    dlg.addEventListener('cancel', function (e) { e.preventDefault(); requestClose(); });
    dlg.addEventListener('keydown', onKey);
    dlg.addEventListener('pointerdown', onDown);
    dlg.addEventListener('pointermove', onMove);
    dlg.addEventListener('pointerup', onUp);
    dlg.addEventListener('pointercancel', onUp);
    dlg.addEventListener('touchstart', function (event) {
      if (event.target === dlg) event.preventDefault();
    }, { passive: false });
    dlg.addEventListener('wheel', onWheel, { passive: false });
    dlg.addEventListener('gesturestart', function (e) { e.preventDefault(); }); // iOS: no page zoom behind
    window.addEventListener('resize', function () { if (dlg.open) { fit(); clampAndCommit(); } });
  }

  function fit() {
    vw = dlg.clientWidth || window.innerWidth;
    vh = dlg.clientHeight || window.innerHeight;
    w0 = Math.min(vw - 2 * PAD, (vh - 2 * PAD) * ratio);
    h0 = w0 / ratio;
  }

  function clampOffsets() {
    var mx = Math.max(0, (w0 * s - vw) / 2), my = Math.max(0, (h0 * s - vh) / 2);
    ox = Math.min(mx, Math.max(-mx, ox));
    oy = Math.min(my, Math.max(-my, oy));
  }

  function render() {
    frame = 0;
    var wc = w0 * sc, hc = h0 * sc, k = s / sc;
    img.style.transform = 'translate(' + (vw / 2 + ox - wc / 2) + 'px,' + (vh / 2 + oy - hc / 2) + 'px)' + (k === 1 ? '' : ' scale(' + k + ')');
  }
  function schedule() { if (!frame) frame = requestAnimationFrame(render); }

  // Give the image its real size at the current zoom: the browser redraws the SVG sharp
  function commit() {
    if (frame) { cancelAnimationFrame(frame); frame = 0; }
    sc = s;
    img.style.width = w0 * sc + 'px';
    img.style.height = h0 * sc + 'px';
    dlg.classList.toggle('zoomed', s > 1.01);
    render();
  }
  function clampAndCommit() { clampOffsets(); commit(); }

  // Zoom to scale n keeping the screen point (x, y) still
  function zoomAt(n, x, y) {
    n = Math.min(MAX, Math.max(1, n));
    var px = x - vw / 2 - ox, py = y - vh / 2 - oy;
    ox -= px * (n / s - 1);
    oy -= py * (n / s - 1);
    s = n;
    clampOffsets();
  }
  function toggleZoom(x, y) { zoomAt(s > 1.01 ? 1 : 2.5, x, y); commit(); }

  function open(link) {
    var src = link.querySelector('img');
    if (!dlg) build();
    opener = link;
    var variant = link.querySelector('source[media][type="image/svg+xml"]');
    var size = variant && matchMedia(variant.media).matches ? variant : src;
    var w = +size.getAttribute('width'), h = +size.getAttribute('height');
    ratio = w && h ? w / h : (src.naturalWidth / src.naturalHeight) || 1;
    img.alt = src.alt;
    img.removeAttribute('src');
    img.src = size === variant ? variant.srcset : src.currentSrc || src.src;
    // a photo: the full file in the format the page shows (AVIF / WebP copies on the link, BLO-62), else the JPEG / PNG
    var shown = /\.(avif|webp)(?:[?#]|$)/i.exec(img.src);
    var full = shown && link.getAttribute('data-' + shown[1].toLowerCase()) ? new URL(link.getAttribute('data-' + shown[1].toLowerCase()), location.href).href : link.href;
    if (!variant && full !== img.src) { // a phone-size srcset copy: swap in the full file when it arrives
      var big = new Image();
      big.onload = function () { if (dlg.open && opener === link) img.src = full; };
      big.src = full;
    }
    s = sc = 1; ox = oy = 0; pts.clear(); pinch = pan = lastTap = null;
    document.documentElement.classList.add('lightbox-open');
    dlg.showModal();
    fit();
    commit();
    if (!(history.state && history.state.lightbox)) history.pushState({ lightbox: 1 }, '');
  }

  function requestClose() {
    if (history.state && history.state.lightbox) history.back(); // popstate closes it
    else doClose();
  }
  function doClose() {
    if (!dlg || !dlg.open) return;
    dlg.close();
    document.documentElement.classList.remove('lightbox-open');
    if (opener) opener.focus({ preventScroll: true });
  }
  window.addEventListener('popstate', function () {
    if (dlg && dlg.open && !(history.state && history.state.lightbox)) doClose();
  });

  function onKey(e) {
    var step = 60;
    if (e.key === '+' || e.key === '=') zoomAt(s * 1.5, vw / 2, vh / 2);
    else if (e.key === '-' || e.key === '_') zoomAt(s / 1.5, vw / 2, vh / 2);
    else if (e.key === '0') { s = 1; ox = oy = 0; }
    else if (e.key === 'ArrowLeft') ox += step;
    else if (e.key === 'ArrowRight') ox -= step;
    else if (e.key === 'ArrowUp') oy += step;
    else if (e.key === 'ArrowDown') oy -= step;
    else return;
    e.preventDefault();
    clampAndCommit();
  }

  function onWheel(e) {
    e.preventDefault();
    if (e.ctrlKey || !(s > 1.01)) zoomAt(s * Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.002)), e.clientX, e.clientY);
    else { ox -= e.deltaX; oy -= e.deltaY; clampOffsets(); }
    clearTimeout(onWheel.t);
    schedule();
    onWheel.t = setTimeout(commit, 150);
  }

  function mid() {
    var a = Array.from(pts.values());
    return { x: (a[0].x + a[1].x) / 2, y: (a[0].y + a[1].y) / 2, d: Math.hypot(a[0].x - a[1].x, a[0].y - a[1].y) || 1 };
  }

  function onDown(e) {
    if (e.target.closest('.lightbox-close') || pts.size >= 2) return;
    e.preventDefault(); // no follow-up mousedown (it would land after closing and pull focus off the figure), so no dblclick either: double taps and clicks are timed in onUp
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    try { dlg.setPointerCapture(e.pointerId); } catch (err) { /* pointer already gone */ }
    if (pts.size === 2) {
      var m = mid();
      pinch = { d: m.d, x: m.x, y: m.y, s: s, ox: ox, oy: oy };
      pan = tap = null;
    } else {
      pan = { x: e.clientX, y: e.clientY, ox: ox, oy: oy };
      tap = { x: e.clientX, y: e.clientY, t: Date.now(), onImg: e.target === img };
    }
  }

  function onMove(e) {
    if (!pts.has(e.pointerId)) return;
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pinch && pts.size === 2) {
      var m = mid();
      var n = Math.min(MAX, Math.max(1, pinch.s * m.d / pinch.d));
      // the image point under the starting midpoint follows the fingers
      ox = m.x - vw / 2 - (pinch.x - vw / 2 - pinch.ox) * n / pinch.s;
      oy = m.y - vh / 2 - (pinch.y - vh / 2 - pinch.oy) * n / pinch.s;
      s = n;
      clampOffsets();
      schedule();
    } else if (pan) {
      if (tap && Math.hypot(e.clientX - tap.x, e.clientY - tap.y) > 10) tap = null;
      if (s > 1.01) {
        ox = pan.ox + e.clientX - pan.x;
        oy = pan.oy + e.clientY - pan.y;
        clampOffsets();
        schedule();
      }
    }
  }

  function onUp(e) {
    if (!pts.delete(e.pointerId)) return;
    if (pinch) {
      if (pts.size < 2) { pinch = null; commit(); }
      if (pts.size === 1) { // keep panning with the finger that stayed
        var p = pts.values().next().value;
        pan = { x: p.x, y: p.y, ox: ox, oy: oy };
      }
      return;
    }
    pan = null;
    if (e.type === 'pointercancel' || !tap || Date.now() - tap.t > 500) { tap = null; return; }
    var t = tap; tap = null;
    if (!t.onImg) { lastTap = null; requestClose(); return; }
    if (lastTap && t.t - lastTap.t < 400 && Math.hypot(t.x - lastTap.x, t.y - lastTap.y) < 30) {
      lastTap = null;
      toggleZoom(t.x, t.y);
    } else lastTap = t;
  }

  document.addEventListener('click', function (e) {
    var link = e.target.closest && e.target.closest('a.figure-link');
    if (!link || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    if (typeof HTMLDialogElement !== 'function') return; // very old browsers: open the file
    e.preventDefault();
    open(link);
  });
  document.querySelectorAll('a.figure-link').forEach(function (a) { a.setAttribute('aria-haspopup', 'dialog'); });
})();
