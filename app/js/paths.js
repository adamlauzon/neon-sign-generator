// Font strokes -> tube centre-lines a printer and an LED strip can follow.
// join touching strokes, round sharp corners, resample, smooth, then cut gaps
// wherever a tube would run into another tube (or into itself).

const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

// 1. join strokes whose ends touch (fonts split letters into many pieces)
export function joinStrokes(strokes, tol) {
  let list = strokes.map(s => s.slice());
  let merged = true;
  while (merged) {
    merged = false;
    outer:
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const a = list[i], b = list[j];
        let c = null;
        if (dist(a[a.length - 1], b[0]) < tol) c = [...a, ...b.slice(1)];
        else if (dist(a[a.length - 1], b[b.length - 1]) < tol) c = [...a, ...b.slice(0, -1).reverse()];
        else if (dist(a[0], b[b.length - 1]) < tol) c = [...b, ...a.slice(1)];
        else if (dist(a[0], b[0]) < tol) c = [...b.slice().reverse(), ...a.slice(1)];
        if (c) { list[i] = c; list.splice(j, 1); merged = true; break outer; }
      }
    }
  }
  return list.map(pts => {
    // drop repeated points
    const p = pts.filter((q, i) => i === 0 || dist(q, pts[i - 1]) > 1e-6);
    const cyclic = p.length > 3 && dist(p[0], p[p.length - 1]) < tol;
    if (cyclic) p.pop();
    return { pts: p, cyclic };
  }).filter(s => s.pts.length > 1);
}

// 2. round corners sharper than ~40 deg with radius r (clamped to the segment lengths)
export function filletCorners({ pts, cyclic }, r, nArc = 8) {
  const n = pts.length, out = [];
  for (let i = 0; i < n; i++) {
    const isEnd = !cyclic && (i === 0 || i === n - 1);
    if (isEnd) { out.push(pts[i]); continue; }
    const p0 = pts[(i - 1 + n) % n], p1 = pts[i], p2 = pts[(i + 1) % n];
    let ax = p0[0] - p1[0], ay = p0[1] - p1[1], bx = p2[0] - p1[0], by = p2[1] - p1[1];
    const la = Math.hypot(ax, ay), lb = Math.hypot(bx, by);
    if (la < 1e-6 || lb < 1e-6) continue;
    ax /= la; ay /= la; bx /= lb; by /= lb;
    const ang = Math.acos(Math.max(-1, Math.min(1, ax * bx + ay * by)));  // pi = straight
    if (Math.PI - ang < 0.7) { out.push(p1); continue; }                   // < 40 deg turn: part of a curve
    let d = r / Math.tan(ang / 2);
    d = Math.min(d, la * 0.48, lb * 0.48);
    const rr = d * Math.tan(ang / 2);
    const t0 = [p1[0] + ax * d, p1[1] + ay * d], t1 = [p1[0] + bx * d, p1[1] + by * d];
    let sx = ax + bx, sy = ay + by; const ls = Math.hypot(sx, sy) || 1; sx /= ls; sy /= ls;
    const h = rr / Math.sin(ang / 2);
    const c = [p1[0] + sx * h, p1[1] + sy * h];
    const a0 = Math.atan2(t0[1] - c[1], t0[0] - c[0]), a1 = Math.atan2(t1[1] - c[1], t1[0] - c[0]);
    let da = a1 - a0; while (da > Math.PI) da -= 2 * Math.PI; while (da < -Math.PI) da += 2 * Math.PI;
    for (let k = 0; k <= nArc; k++) out.push([c[0] + rr * Math.cos(a0 + da * k / nArc), c[1] + rr * Math.sin(a0 + da * k / nArc)]);
  }
  return { pts: out, cyclic };
}

// 2b. centripetal Catmull-Rom through the points, so coarse font polylines become smooth curves
export function spline({ pts, cyclic }, step) {
  const n = pts.length;
  if (n < 3) return { pts, cyclic };
  const at = i => cyclic ? pts[(i + n) % n] : pts[Math.max(0, Math.min(n - 1, i))];
  const out = [];
  const segs = cyclic ? n : n - 1;
  for (let i = 0; i < segs; i++) {
    const p0 = at(i - 1), p1 = at(i), p2 = at(i + 1), p3 = at(i + 2);
    const t01 = Math.pow(dist(p0, p1), 0.5) || 1e-4, t12 = Math.pow(dist(p1, p2), 0.5) || 1e-4, t23 = Math.pow(dist(p2, p3), 0.5) || 1e-4;
    const k = Math.max(1, Math.ceil(dist(p1, p2) / (step / 2)));
    for (let j = 0; j < k; j++) {
      const t = j / k;
      const q = [0, 1].map(d => {
        const m1 = (p2[d] - p1[d] + t12 * ((p1[d] - p0[d]) / t01 - (p2[d] - p0[d]) / (t01 + t12)));
        const m2 = (p2[d] - p1[d] + t12 * ((p3[d] - p2[d]) / t23 - (p3[d] - p1[d]) / (t12 + t23)));
        const a = 2 * p1[d] - 2 * p2[d] + m1 + m2, b = -3 * p1[d] + 3 * p2[d] - 2 * m1 - m2;
        return a * t * t * t + b * t * t + m1 * t + p1[d];
      });
      out.push(q);
    }
  }
  if (!cyclic) out.push(pts[n - 1]);
  return { pts: out, cyclic };
}

// 3. even spacing along the path
export function resample({ pts, cyclic }, step) {
  const P = cyclic ? [...pts, pts[0]] : pts;
  const seg = [];
  let total = 0;
  for (let i = 0; i < P.length - 1; i++) { const l = dist(P[i], P[i + 1]); seg.push(l); total += l; }
  if (P.length < 2 || total < 1e-6) return { pts: pts.slice(), cyclic: false, step };
  const n = Math.max(2, Math.round(total / step));
  const out = [];
  let i = 0, acc = 0;
  for (let k = 0; k < n + (cyclic ? 0 : 1); k++) {
    const s = total * k / n;
    while (i < seg.length - 1 && acc + seg[i] < s) { acc += seg[i]; i++; }
    const t = seg[i] ? Math.min(1, (s - acc) / seg[i]) : 0;
    out.push([P[i][0] + (P[i + 1][0] - P[i][0]) * t, P[i][1] + (P[i + 1][1] - P[i][1]) * t]);
  }
  return { pts: out, cyclic, step: total / n };
}

// 4. gentle Laplacian smoothing (ends stay put)
export function smooth({ pts, cyclic, step }, passes) {
  let p = pts;
  const n = p.length;
  for (let k = 0; k < passes; k++) {
    const q = p.map(v => v.slice());
    for (let i = 0; i < n; i++) {
      if (!cyclic && (i === 0 || i === n - 1)) continue;
      const a = p[(i - 1 + n) % n], b = p[(i + 1) % n];
      q[i][0] = p[i][0] * 0.5 + (a[0] + b[0]) * 0.25;
      q[i][1] = p[i][1] * 0.5 + (a[1] + b[1]) * 0.25;
    }
    p = q;
  }
  return { pts: p, cyclic, step };
}

const len = ({ pts, cyclic }) => {
  let l = 0;
  for (let i = 0; i < pts.length - (cyclic ? 0 : 1); i++) l += dist(pts[i], pts[(i + 1) % pts.length]);
  return l;
};

// 5. tubes may not touch. Longest paths are placed first; any later sample whose
// tube would hit an already placed tube (or its own tube further along) is removed,
// which leaves a clean gap with capped ends - the way flat LED neon signs do crossings.
export function cutCollisions(paths, W, clearance, minPiece) {
  const need = W + clearance;
  const cell = need;
  const grid = new Map();
  const order = paths.map((p, i) => [len(p), i]).sort((a, b) => b[0] - a[0]).map(a => a[1]);
  const result = [];
  let gaps = 0;
  // any live sample closer than r to (x, y)? own samples within `skip` along the tube don't count
  const near = (x, y, r, pi, i, n, cyclic, skip) => {
    const cx = Math.floor(x / cell), cy = Math.floor(y / cell);
    for (let gx = cx - 1; gx <= cx + 1; gx++) for (let gy = cy - 1; gy <= cy + 1; gy++) {
      const list = grid.get(`${gx},${gy}`);
      if (!list) continue;
      for (const q of list) {
        if (q.dead) continue;
        if (q.path === pi) {
          let d = Math.abs(q.i - i);
          if (cyclic) d = Math.min(d, n - d);
          if (d <= skip) continue;
        }
        if (Math.hypot(q.x - x, q.y - y) < r) return true;
      }
    }
    return false;
  };
  for (const pi of order) {
    const { pts, cyclic, step } = paths[pi];
    const n = pts.length;
    const keep = new Array(n).fill(true);
    const entries = new Array(n).fill(null);
    const ownSkip = Math.ceil((need * 1.6) / step);   // neighbours along the same tube are fine
    for (let i = 0; i < n; i++) {
      if (near(pts[i][0], pts[i][1], need, pi, i, n, cyclic, ownSkip)) { keep[i] = false; continue; }
      const e = { x: pts[i][0], y: pts[i][1], path: pi, i };
      const k = `${Math.floor(e.x / cell)},${Math.floor(e.y / cell)}`;
      if (!grid.has(k)) grid.set(k, []);
      grid.get(k).push(e); entries[i] = e;
    }
    if (keep.every(Boolean)) { result.push({ pts, cyclic, step }); continue; }
    gaps++;
    const start = cyclic ? keep.indexOf(false) : 0;
    const runs = [];
    let cur = [];
    for (let k = 0; k < n; k++) {
      const i = (start + k) % n;
      if (keep[i]) cur.push(i);
      else if (cur.length) { runs.push(cur); cur = []; }
    }
    if (cur.length) runs.push(cur);
    const maxBack = Math.ceil(W / step);
    // end cap corners must clear other tubes too: walk each cut end back until they do
    const capClear = (run, at, dir) => {
      const i = run[at], j = run[Math.max(0, Math.min(run.length - 1, at + dir))];
      let tx = pts[i][0] - pts[j][0], ty = pts[i][1] - pts[j][1];
      const l = Math.hypot(tx, ty) || 1; tx /= l; ty /= l;
      for (const sgn of [-1, 1]) {
        const x = pts[i][0] - ty * sgn * W / 2, y = pts[i][1] + tx * sgn * W / 2;
        if (near(x, y, W / 2 + clearance, pi, i, n, cyclic, ownSkip)) return false;
      }
      return true;
    };
    for (const run of runs) {
      let a = 0, b = run.length - 1;
      const cutStart = cyclic || run[0] !== 0, cutEnd = cyclic || run[run.length - 1] !== n - 1;
      if (cutStart) while (a < b && a < maxBack && !capClear(run, a, 1)) a++;
      if (cutEnd) while (b > a && run.length - 1 - b < maxBack && !capClear(run, b, -1)) b--;
      const kept = run.slice(a, b + 1);
      const ok = kept.length * step >= minPiece;
      for (const i of run) if (!ok || i < kept[0] || i > kept[kept.length - 1]) { if (entries[i]) entries[i].dead = true; }
      if (ok) result.push({ pts: kept.map(i => pts[i]), cyclic: false, step });
    }
  }
  return { paths: result, gaps };
}

// 6. radius of curvature per sample, measured over +-span samples
export function tightSpots({ pts, cyclic }, span, minR) {
  const n = pts.length, spots = [];
  let last = -1e9;
  for (let i = 0; i < n; i++) {
    if (!cyclic && (i - span < 0 || i + span >= n)) continue;
    const a = pts[(i - span + n) % n], b = pts[i], c = pts[(i + span) % n];
    const A = dist(b, c), B = dist(a, c), C = dist(a, b);
    const area2 = Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]));
    const R = area2 < 1e-9 ? Infinity : (A * B * C) / (2 * area2);
    if (R < minR && i - last > span * 2) { spots.push({ p: b, R }); last = i; }
  }
  return spots;
}

export function pathLength(p) { return len(p); }

// Ease bends tighter than minR: smooth only around those spots, repeatedly, until the radius clears.
// A bend tighter than half the tube width folds the inside wall back over itself (stray walls inside
// the channel), so this runs before any solid is built. Ends stay put.
export function relaxTightBends(path, minR, step, maxIter = 60) {
  let { pts } = path;
  const cyclic = path.cyclic, n = pts.length;
  const span = 3;
  const radiusAt = (P, i) => {
    const a = P[cyclic ? (i - span + n) % n : i - span], b = P[i], c = P[cyclic ? (i + span) % n : i + span];
    const A = dist(b, c), B = dist(a, c), C = dist(a, b);
    const area2 = Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]));
    return area2 < 1e-9 ? Infinity : (A * B * C) / (2 * area2);
  };
  for (let it = 0; it < maxIter; it++) {
    const bad = [];
    for (let i = 0; i < n; i++) {
      if (!cyclic && (i - span < 0 || i + span >= n)) continue;
      if (radiusAt(pts, i) < minR) bad.push(i);
    }
    if (!bad.length) break;
    const q = pts.map(v => v.slice());
    const touched = new Set();
    for (const i of bad) for (let k = -6; k <= 6; k++) {
      const j = cyclic ? (i + k + n) % n : i + k;
      if (j <= 0 || j >= n - 1) { if (!cyclic) continue; }
      touched.add(j);
    }
    for (const j of touched) {
      const a = pts[cyclic ? (j - 1 + n) % n : j - 1], b = pts[cyclic ? (j + 1) % n : j + 1];
      if (!a || !b) continue;
      q[j] = [pts[j][0] * 0.5 + (a[0] + b[0]) * 0.25, pts[j][1] * 0.5 + (a[1] + b[1]) * 0.25];
    }
    pts = q;
  }
  return { ...path, pts };
}
