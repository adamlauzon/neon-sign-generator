// Draw view: the user sketches their own tubes on a 2D canvas, in sign millimetres (y up, same frame as the
// text layout). Strokes are drawn at the real tube width so touching and crossing look as they will be built.
// Tools: freehand, straight lines (tap points, finish with the button / double tap / tapping the first point),
// erase (tap a stroke). Undo and clear. The strokes go into the build next to the text's strokes.
// Move tool: tap strokes to select (shift adds, All selects every drawn stroke), drag to move, drag the round
// handle to rotate about the selection's centre (shift snaps to 15 deg); Delete removes, Escape deselects.
// View: scroll to zoom (around the cursor), right- or middle-drag to pan, two fingers to pinch and pan; Fit resets.

const SNAP = 0.6;                 // end points closer than SNAP x tube width join up
const MIN_LEN = 1.2;              // strokes shorter than this x tube width are dropped

export function setupDraw({ root, getGuide, getW, getColor, onChange }) {
  const cv = root.querySelector('canvas');
  const ctx = cv.getContext('2d');
  const bar = root.querySelector('.drawbar');
  const btn = id => bar.querySelector(`[data-act=${id}]`);
  let strokes = [], history = [], tool = 'free', cur = null, hover = null, view = null, shown = false, moved = false;
  let sel = new Set(), xf = null;                               // selection; xf: a move / rotate in progress

  const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  const len = s => s.reduce((t, p, i) => i ? t + dist(p, s[i - 1]) : 0, 0);
  const toMM = (x, y) => [(x - view.ox) / view.k, (view.oy - y) / view.k];
  const toPx = ([x, y]) => [view.ox + x * view.k, view.oy - y * view.k];

  // fit everything (text + drawing) with room around it to draw more
  function fit() {
    const pts = [...getGuide().flat(), ...strokes.flat()];
    let x0 = -500, x1 = 500, y0 = -150, y1 = 350;
    if (pts.length) {
      x0 = Math.min(...pts.map(p => p[0])); x1 = Math.max(...pts.map(p => p[0]));
      y0 = Math.min(...pts.map(p => p[1])); y1 = Math.max(...pts.map(p => p[1]));
      const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
      const w = Math.max(600, (x1 - x0) * 1.5), h = Math.max(400, (y1 - y0) * 1.8);
      x0 = cx - w / 2; x1 = cx + w / 2; y0 = cy - h / 2; y1 = cy + h / 2;
    }
    const W = cv.clientWidth, H = cv.clientHeight - 56;   // leave the tool bar clear
    const k = Math.min(W / (x1 - x0), H / (y1 - y0));
    view = { k, ox: W / 2 - (x0 + x1) / 2 * k, oy: 56 + H / 2 + (y0 + y1) / 2 * k };
  }

  function draw() {
    if (!shown) return;
    const dpr = Math.min(devicePixelRatio, 2), W = cv.clientWidth, H = cv.clientHeight;
    if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(H * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#0c0c0e'; ctx.fillRect(0, 0, W, H);
    // grid: the finest of 10 / 50 / 250 / 1000 mm whose lines stay at least 12 px apart; every 5th stronger
    const [mx0, my1] = toMM(0, 0), [mx1, my0] = toMM(W, H);
    const gs = [10, 50, 250, 1000, 5000].find(g => g * view.k >= 12) || 5000;
    for (let g = Math.floor(mx0 / gs) * gs; g <= mx1; g += gs) {
      const [x] = toPx([g, 0]); ctx.strokeStyle = Math.round(g / gs) % 5 ? '#1a1b1f' : '#2a2c33'; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke();
    }
    for (let g = Math.floor(my0 / gs) * gs; g <= my1; g += gs) {
      const [, y] = toPx([0, g]); ctx.strokeStyle = Math.round(g / gs) % 5 ? '#1a1b1f' : '#2a2c33'; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke();
    }
    const w = Math.max(2, getW() * view.k);
    const line = (s, color, width, alpha = 1) => {
      if (s.length < 2) return;
      ctx.globalAlpha = alpha; ctx.strokeStyle = color; ctx.lineWidth = width; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      ctx.beginPath(); s.forEach((p, i) => { const [x, y] = toPx(p); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); }); ctx.stroke();
      ctx.globalAlpha = 1;
    };
    const color = getColor();
    for (const s of getGuide()) line(s, '#8a8790', w, 0.45);               // the text, as a guide
    strokes.forEach((s, i) => {
      if (tool === 'select' && sel.has(i)) line(s, '#ffffff', w + 4, 0.9);     // white rim on selected strokes
      line(s, tool === 'erase' && i === hover ? '#ff5a5a' : color, w);
    });
    if (tool === 'select' && sel.size) {
      const b = selBox(), [x0, y0] = toPx([b.x0, b.y1]), [x1, y1] = toPx([b.x1, b.y0]), h = handle();
      ctx.setLineDash([6, 5]); ctx.strokeStyle = '#ffffffaa'; ctx.lineWidth = 1.2; ctx.strokeRect(x0, y0, x1 - x0, y1 - y0); ctx.setLineDash([]);
      ctx.beginPath(); ctx.moveTo(h[0], h[2]); ctx.lineTo(h[0], h[1] + (h[1] < h[2] ? 9 : -9)); ctx.stroke();
      ctx.fillStyle = '#ffffff'; ctx.beginPath(); ctx.arc(h[0], h[1], 9, 0, 7); ctx.fill();
      ctx.strokeStyle = '#111'; ctx.lineWidth = 1.6; ctx.beginPath(); ctx.arc(h[0], h[1], 4.5, -2.4, 1.6); ctx.stroke();   // a little rotate arrow
      if (xf && xf.mode === 'rotate') { ctx.fillStyle = '#ffffff'; ctx.font = '12px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.fillText(`${Math.round(xf.deg)}°`, h[0], h[1] - 16); }
    }
    if (cur) {
      const live = tool === 'line' && cur.mouse ? [...cur.pts, cur.mouse] : cur.pts;
      line(live, color, w, 0.7);
      if (tool === 'line') for (const p of cur.pts) { const [x, y] = toPx(p); ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(x, y, 3.5, 0, 7); ctx.fill(); }
    }
    // scale note
    ctx.fillStyle = '#6f6d68'; ctx.font = '12px system-ui, sans-serif'; ctx.textAlign = 'left';
    ctx.fillText(`grid ${gs} mm · tube ${getW()} mm · scroll to zoom, right-drag to pan`, 12, 74);   // under the tool bar
    btn('finish').hidden = !(tool === 'line' && cur && cur.pts.length > 1);
    btn('undo').disabled = !history.length;
    btn('all').hidden = tool !== 'select' || !strokes.length;
  }

  // Ramer-Douglas-Peucker: keeps a hand-drawn stroke's shape with few points (the build smooths it)
  function simplify(pts, tol) {
    if (pts.length < 3) return pts;
    const [a, b] = [pts[0], pts[pts.length - 1]];
    let best = -1, bi = 0;
    for (let i = 1; i < pts.length - 1; i++) {
      const p = pts[i], L = dist(a, b) || 1e-9;
      const d = L < 1e-6 ? dist(p, a) : Math.abs((b[0] - a[0]) * (a[1] - p[1]) - (a[0] - p[0]) * (b[1] - a[1])) / L;
      if (d > best) { best = d; bi = i; }
    }
    if (best <= tol) return [a, b];
    return [...simplify(pts.slice(0, bi + 1), tol).slice(0, -1), ...simplify(pts.slice(bi), tol)];
  }

  // close loops and join end points that land on other ends, so the build merges them into one tube
  function tidy(s) {
    const W = getW();
    if (s.length > 2 && dist(s[0], s[s.length - 1]) < W * 1.2 && len(s) > W * 5) s = [...s.slice(0, -1), s[0].slice()];
    const ends = [...strokes, ...getGuide()].flatMap(t => [t[0], t[t.length - 1]]);
    for (const at of [0, s.length - 1]) {
      if (at === s.length - 1 && dist(s[0], s[at]) < 1e-6) break;   // closed loop: leave it
      let best = null, bd = W * SNAP;
      for (const e of ends) { const d = dist(e, s[at]); if (d < bd) { bd = d; best = e; } }
      if (best) s[at] = best.slice();
    }
    return s.map(p => [Math.round(p[0] * 10) / 10, Math.round(p[1] * 10) / 10]);
  }

  function commit(s) {
    if (s.length < 2 || len(s) < getW() * MIN_LEN) return;
    history.push(strokes.map(t => t.slice())); strokes = [...strokes, tidy(s)]; onChange(strokes);
  }
  function nearestStroke(p) {
    let bi = -1, bd = getW() * 0.8;
    strokes.forEach((s, i) => {
      for (let k = 1; k < s.length; k++) {
        const a = s[k - 1], b = s[k], ab = [b[0] - a[0], b[1] - a[1]], L2 = ab[0] ** 2 + ab[1] ** 2 || 1e-9;
        const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * ab[0] + (p[1] - a[1]) * ab[1]) / L2));
        const d = dist(p, [a[0] + t * ab[0], a[1] + t * ab[1]]);
        if (d < bd) { bd = d; bi = i; }
      }
    });
    return bi;
  }
  function finishLine() { if (cur && cur.pts.length > 1) commit(cur.pts); cur = null; draw(); }

  // selection box (mm, includes the tube width) and the rotate handle (screen px, 30 px above the box)
  function selBox() {
    let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
    for (const i of sel) for (const [x, y] of strokes[i]) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
    const r = getW() / 2;
    return { x0: x0 - r, y0: y0 - r, x1: x1 + r, y1: y1 + r };
  }
  // (below the box instead when there is no room above it, under the tool bar)
  function handle() {
    const b = selBox(), [cx] = toPx([(b.x0 + b.x1) / 2, 0]), [, top] = toPx([0, b.y1]), [, bottom] = toPx([0, b.y0]);
    return top - 30 > 70 ? [cx, top - 30, top] : [cx, bottom + 30, bottom];
  }
  const transformSel = (fn) => { for (const i of sel) strokes[i] = xf.orig[i].map(fn); };

  let lastTap = 0;
  const px = e => { const r = cv.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  const at = e => { const [x, y] = px(e); return toMM(x, y); };
  // zoom by factor f keeping the screen point (sx, sy) fixed; 0.02 .. 40 px per mm
  const zoomAt = (sx, sy, f) => {
    const k = Math.max(0.02, Math.min(40, view.k * f)); f = k / view.k;
    view = { k, ox: sx - (sx - view.ox) * f, oy: sy - (sy - view.oy) * f }; moved = true;
  };
  cv.addEventListener('wheel', e => {
    e.preventDefault();
    const [sx, sy] = px(e);
    zoomAt(sx, sy, Math.exp(-e.deltaY * (e.deltaMode === 1 ? 0.05 : 0.0015)));
    draw();
  }, { passive: false });
  cv.addEventListener('contextmenu', e => e.preventDefault());
  cv.addEventListener('mousedown', e => { if (e.button === 1) e.preventDefault(); });   // no autoscroll on middle-drag

  // pan with the right or middle button; pinch / pan with two fingers
  let pan = null;
  const touches = new Map();
  let pinch = null;
  const pinchState = () => { const [a, b] = [...touches.values()]; return { cx: (a[0] + b[0]) / 2, cy: (a[1] + b[1]) / 2, d: Math.hypot(a[0] - b[0], a[1] - b[1]) || 1 }; };

  cv.addEventListener('pointerdown', e => {
    if (e.pointerType === 'touch') {
      touches.set(e.pointerId, px(e));
      if (touches.size === 2) {                                        // second finger: a view gesture, not a stroke
        if (tool === 'free') cur = null;
        if (xf) { strokes = xf.orig; xf = null; }                      // a move under way is undone
        pinch = pinchState(); draw(); return;
      }
      if (touches.size > 2) return;
    }
    if (e.button === 1 || e.button === 2) {
      e.preventDefault(); pan = { x: e.clientX, y: e.clientY };
      try { cv.setPointerCapture(e.pointerId); } catch { /* not a live pointer */ }
      cv.style.cursor = 'grabbing'; return;
    }
    if (e.button > 0) return;
    const p = at(e);
    if (tool === 'free') { cur = { pts: [p] }; try { cv.setPointerCapture(e.pointerId); } catch { /* not a live pointer */ } }
    else if (tool === 'line') {
      const now = performance.now(), dbl = now - lastTap < 320; lastTap = now;
      if (!cur) cur = { pts: [p] };
      else if (dbl || (cur.pts.length > 2 && dist(p, cur.pts[0]) < getW())) {
        if (!dbl) cur.pts.push(cur.pts[0].slice());                     // tapped the first point: closed shape
        finishLine(); return;
      } else cur.pts.push(p);
    } else if (tool === 'select') {
      const [sx, sy] = px(e);
      const startXf = mode => {
        const b = selBox();
        xf = { mode, p0: p, orig: strokes.map(t => t.map(q => q.slice())), c: [(b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2], deg: 0, changed: false };
        xf.a0 = Math.atan2(p[1] - xf.c[1], p[0] - xf.c[0]);
        try { cv.setPointerCapture(e.pointerId); } catch { /* not a live pointer */ }
      };
      if (sel.size && Math.hypot(sx - handle()[0], sy - handle()[1]) < 16) startXf('rotate');
      else {
        const i = nearestStroke(p), b = sel.size ? selBox() : null;
        const inBox = b && p[0] >= b.x0 && p[0] <= b.x1 && p[1] >= b.y0 && p[1] <= b.y1;
        if (i >= 0 && !sel.has(i)) { if (!e.shiftKey) sel = new Set(); sel.add(i); startXf('move'); }
        else if (i >= 0 && e.shiftKey) sel.delete(i);
        else if (inBox || i >= 0) startXf('move');
        else sel = new Set();
      }
    } else if (tool === 'erase') {
      const i = nearestStroke(p);
      if (i >= 0) { history.push(strokes.map(t => t.slice())); strokes = strokes.filter((_, k) => k !== i); hover = null; onChange(strokes); }
    }
    draw();
  });
  cv.addEventListener('pointermove', e => {
    if (e.pointerType === 'touch' && touches.has(e.pointerId)) {
      touches.set(e.pointerId, px(e));
      if (pinch && touches.size === 2) {
        const now = pinchState();
        view = { ...view, ox: view.ox + now.cx - pinch.cx, oy: view.oy + now.cy - pinch.cy };
        zoomAt(now.cx, now.cy, now.d / pinch.d);
        pinch = now; draw(); return;
      }
    }
    if (pan) {
      view = { ...view, ox: view.ox + e.clientX - pan.x, oy: view.oy + e.clientY - pan.y };
      pan = { x: e.clientX, y: e.clientY }; moved = true; draw(); return;
    }
    const p = at(e);
    if (xf) {
      if (xf.mode === 'move') {
        const dx = p[0] - xf.p0[0], dy = p[1] - xf.p0[1];
        transformSel(q => [q[0] + dx, q[1] + dy]);
        xf.changed = xf.changed || Math.hypot(dx, dy) > 0.5;
      } else {
        let deg = (Math.atan2(p[1] - xf.c[1], p[0] - xf.c[0]) - xf.a0) * 180 / Math.PI;
        deg = ((deg + 540) % 360) - 180;
        if (e.shiftKey) deg = Math.round(deg / 15) * 15;
        const a = deg * Math.PI / 180, c = Math.cos(a), sn = Math.sin(a), [cx, cy] = xf.c;
        transformSel(q => [cx + (q[0] - cx) * c - (q[1] - cy) * sn, cy + (q[0] - cx) * sn + (q[1] - cy) * c]);
        xf.deg = -deg;                                                 // shown clockwise-positive, like most apps
        xf.changed = xf.changed || Math.abs(deg) > 0.1;
      }
      draw(); return;
    }
    if (tool === 'free' && cur) { if (dist(p, cur.pts[cur.pts.length - 1]) > 1.5) cur.pts.push(p); }
    else if (tool === 'line' && cur) cur.mouse = p;
    else if (tool === 'erase') hover = nearestStroke(p);
    draw();
  });
  const end = e => {
    if (e.pointerType === 'touch') {
      touches.delete(e.pointerId);
      if (pinch) { if (touches.size < 2) pinch = null; return; }     // finish the gesture without drawing
    }
    if (pan) { pan = null; cv.style.cursor = ''; return; }
    if (xf) {
      if (xf.changed && e.type !== 'pointercancel') {
        for (const i of sel) strokes[i] = strokes[i].map(q => [Math.round(q[0] * 10) / 10, Math.round(q[1] * 10) / 10]);
        history.push(xf.orig); onChange(strokes);
      } else if (e.type === 'pointercancel') strokes = xf.orig;
      xf = null; draw(); return;
    }
    if (e.type === 'pointercancel') { if (tool === 'free') cur = null; draw(); return; }
    if (tool === 'free' && cur) { commit(simplify(cur.pts, 1.2)); cur = null; draw(); }
  };
  cv.addEventListener('pointerup', end);
  cv.addEventListener('pointercancel', end);
  addEventListener('keydown', e => {
    if (!shown) return;
    if (e.key === 'Enter') finishLine();
    if (e.key === 'Escape') { cur = null; sel = new Set(); draw(); }
    if ((e.key === 'Delete' || e.key === 'Backspace') && tool === 'select' && sel.size && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName)) {
      e.preventDefault(); history.push(strokes.map(t => t.slice())); strokes = strokes.filter((_, i) => !sel.has(i)); sel = new Set(); onChange(strokes); draw();
    }
    if ((e.ctrlKey || e.metaKey) && e.key === 'z') { e.preventDefault(); undo(); }
  });

  function undo() { if (!history.length) return; strokes = history.pop(); cur = null; sel = new Set(); onChange(strokes); draw(); }
  bar.addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    const act = b.dataset.act;
    if (act === 'undo') return undo();
    if (act === 'clear') { if (strokes.length) { history.push(strokes); strokes = []; onChange(strokes); } cur = null; sel = new Set(); return draw(); }
    if (act === 'all') { sel = new Set(strokes.map((_, i) => i)); return draw(); }
    if (act === 'finish') return finishLine();
    if (act === 'fit') { fit(); moved = false; return draw(); }
    if (['free', 'line', 'erase', 'select'].includes(act)) {
      if (tool === 'line') finishLine();
      tool = act; hover = null; if (act !== 'select') sel = new Set();
      cv.style.cursor = act === 'select' ? 'default' : '';
      bar.querySelectorAll('[data-tool]').forEach(x => x.classList.toggle('on', x.dataset.act === tool));
      draw();
    }
  });
  new ResizeObserver(() => { if (shown) { if (!moved || !view) fit(); draw(); } }).observe(cv);   // a zoomed / panned view is kept

  return {
    show(on) { shown = on; root.hidden = !on; document.body.classList.toggle('drawing', on); if (on) { if (!moved || !view) fit(); draw(); } },
    redraw: draw,
    get strokes() { return strokes; },
    set strokes(s) { strokes = Array.isArray(s) ? s.filter(t => Array.isArray(t) && t.length > 1) : []; history = []; sel = new Set(); },
  };
}
