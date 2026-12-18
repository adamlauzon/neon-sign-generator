// Cut each tube path into printable sections and sweep the profiles into solids.
// Back cuts at k*L, lens cuts at (k+1/2)*L, so every lens piece bridges a back joint.
import { triangulate } from './profile.js';

// left-hand normals along a path (z = away from the wall)
export function normals(pts, cyclic) {
  const n = pts.length;
  return pts.map((p, i) => {
    const a = pts[cyclic ? (i - 1 + n) % n : Math.max(0, i - 1)];
    const b = pts[cyclic ? (i + 1) % n : Math.min(n - 1, i + 1)];
    let tx = b[0] - a[0], ty = b[1] - a[1];
    const l = Math.hypot(tx, ty) || 1;
    return [-ty / l, tx / l];
  });
}

// bed footprint of a piece over rotations (centre-line plus tube width): the rotation with the SHORTEST
// LONGEST SIDE (then the smallest area). Minimum area alone picked 311 x 161 for a piece that fits a
// 256 bed as 248 x 207, and the piece was reported too big (2026-12-17). The STL export uses this angle.
export function footprint(pts, W) {
  // (W = margin added around the points: the tube width for centre-lines, 0 for mesh vertices)
  let best = null;
  for (let deg = 0; deg < 180; deg += 2) {
    const a = deg * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const [x, y] of pts) {
      const u = x * c - y * s, v = x * s + y * c;
      if (u < x0) x0 = u; if (u > x1) x1 = u; if (v < y0) y0 = v; if (v > y1) y1 = v;
    }
    const w = x1 - x0 + W, h = y1 - y0 + W;
    const L = Math.max(w, h), bL = best && Math.max(best.w, best.h);
    if (!best || L < bL - 1e-6 || (Math.abs(L - bL) <= 1e-6 && w * h < best.w * best.h)) best = { w, h, angle: a, cx: (x0 + x1) / 2, cy: (y0 + y1) / 2 };
  }
  return best;
}

// keep a cut index out of forbidden windows [{at, win}] (junctions, branch ends)
function dodge(c, forbid, n, cyclic) {
  if (!forbid.length) return c;
  // merge the windows into intervals, then step just outside the one c falls in
  const iv = forbid.map(f => [f.at - f.win, f.at + f.win]).sort((x, y) => x[0] - y[0]);
  const merged = [];
  for (const [lo, hi] of iv) {
    const last = merged[merged.length - 1];
    if (last && lo <= last[1] + 1) last[1] = Math.max(last[1], hi); else merged.push([lo, hi]);
  }
  const inside = x => merged.find(([lo, hi]) => (x >= lo && x <= hi) || (cyclic && ((x + n >= lo && x + n <= hi) || (x - n >= lo && x - n <= hi))));
  const m = inside(c);
  if (!m) return c;
  let lo = m[0] - 1, hi = m[1] + 1;
  if (cyclic) { lo = ((lo % n) + n) % n; hi = ((hi % n) + n) % n; }
  const dLo = Math.abs(c - m[0]), dHi = Math.abs(m[1] - c);
  const pick = dLo <= dHi ? [lo, hi] : [hi, lo];
  for (const x of pick) if (!inside(x) && (cyclic || (x > 2 && x < n - 3))) return x;
  return c;
}

const fits = (f, bed) => (f.w <= bed[0] && f.h <= bed[1]) || (f.w <= bed[1] && f.h <= bed[0]);

// index runs for one part of one path. Returns [{idx:[...], capStart, capEnd, ring}]
function cutPath(path, L, offset, W, bed) {
  const { pts, cyclic, step } = path;
  const forbid = path.forbid || [];
  const n = pts.length;
  const total = cyclic ? n * step : (n - 1) * step;
  const nsec = Math.max(1, Math.ceil(total / L));
  const per = (cyclic ? n : n - 1) / nsec;
  let pieces = [];
  if (cyclic) {
    const whole = { idx: [...Array(n).keys()], ring: true };
    const fw = footprint(pts, W);
    if (nsec === 1 && fits(fw, bed)) return [{ ...whole, foot: fw }];
    const N = Math.max(2, nsec);
    const p2 = n / N;
    const cs = [];
    for (let k = 0; k < N; k++) cs.push(dodge(Math.round((k + offset) * p2) % n, forbid, n, true));
    cs.sort((a, b) => a - b);
    for (let k = 0; k < cs.length; k++) {
      const a = cs[k], b = k + 1 < cs.length ? cs[k + 1] : cs[0] + n;
      if (b - a < 2) continue;
      const idx = []; for (let i = a; i <= b; i++) idx.push(i % n);
      pieces.push({ idx });
    }
  } else {
    const cuts = new Set([0, n - 1]);
    for (let k = 0; k <= nsec; k++) {
      const c = Math.round((k + offset) * per);
      if (c > 1 && c < n - 2) cuts.add(c);
    }
    const cs = [...cuts].sort((a, b) => a - b);
    for (let i = 0; i < cs.length - 1; i++) {
      const idx = []; for (let j = cs[i]; j <= cs[i + 1]; j++) idx.push(j);
      pieces.push({ idx, capStart: cs[i] === 0, capEnd: cs[i + 1] === n - 1 });
    }
  }
  return fitBed(pieces, pts, W, bed, forbid);
}

// split anything that still does not fit the bed (never inside a forbidden window)
export function fitBed(pieces, pts, W, bed, forbid = []) {
  const out = [];
  const stack = pieces.slice().reverse();
  while (stack.length) {
    const p = stack.pop();
    const f = footprint(p.idx.map(i => pts[i]), W);
    if (fits(f, bed) || p.idx.length < 8) { p.foot = f; out.push(p); continue; }
    let m = Math.floor(p.idx.length / 2);
    if (forbid.length) {
      const at = dodge(p.idx[m], forbid, pts.length, false), k = p.idx.indexOf(at);
      if (k > 2 && k < p.idx.length - 3) m = k;
    }
    stack.push({ ...p, idx: p.idx.slice(m), capStart: false, capEnd: p.capEnd },
               { ...p, idx: p.idx.slice(0, m + 1), capStart: p.capStart, capEnd: false });
  }
  return out;
}

export function buildSections(paths, prof, { sectionLen, bed }) {
  const all = [];
  paths.forEach((path, pi) => {
    const pieces = path.lit && !path.cyclic ? cutChain(path, sectionLen, prof.W, bed)
      : ['back', 'lens'].flatMap(part => cutPath(path, sectionLen, part === 'back' ? 0 : 0.5, prof.W, bed).map(pc => ({ ...pc, part })));
    const count = {};
    for (const pc of pieces) {
      count[pc.part] = (count[pc.part] || 0) + 1;
      all.push({ path: pi, k: count[pc.part] - 1, ...pc, mesh: sweepPiece(path, pc, prof, pc.part) });
    }
  });
  return all;
}

// A chain = lit tubes joined by dark connectors. The back runs the whole chain, cut every L;
// on top, a lens over lit runs and a flat lid over dark runs, cut at L/2 offsets and where
// lit meets dark. Back cuts are kept away from those lit/dark joints.
function cutChain(path, L, W, bed) {
  const { pts, lit, step } = path;
  const n = pts.length;
  const jEnd = path.jEnd || [false, false];
  const jw = Math.ceil(2.4 * W / step);
  const forbid = [...(path.forbid || []), ...(jEnd[0] ? [{ at: 0, win: jw }] : []), ...(jEnd[1] ? [{ at: n - 1, win: jw }] : [])];
  const nsec = Math.max(1, Math.ceil(((n - 1) * step) / L));
  const per = (n - 1) / nsec;
  const bounds = [];
  for (let i = 0; i < n - 1; i++) if (lit[i] !== lit[i + 1]) bounds.push(lit[i] ? i : i + 1);
  const keepOff = Math.ceil(16 / step);
  const near = (c, list, d) => list.some(b => Math.abs(b - c) < d);
  const range = (a, b) => { const r = []; for (let i = a; i <= b; i++) r.push(i); return r; };
  const out = [];
  // back
  const bc = new Set([0, n - 1]);
  for (let k = 1; k < nsec; k++) {
    let c = Math.round(k * per);
    if (near(c, bounds, keepOff)) c = bounds.find(b => Math.abs(b - c) < keepOff) + keepOff;
    c = dodge(c, forbid, n, false);
    if (c > 2 && c < n - 3) bc.add(c);
  }
  const bcs = [...bc].sort((a, b) => a - b);
  const backs = [];
  for (let i = 0; i < bcs.length - 1; i++) backs.push({ part: 'back', idx: range(bcs[i], bcs[i + 1]), capStart: bcs[i] === 0 && !jEnd[0], capEnd: bcs[i + 1] === n - 1 && !jEnd[1] });
  out.push(...fitBed(backs, pts, W, bed, forbid));
  // top: runs of lens / lid
  const edges = [0, ...bounds, n - 1];
  const tops = [];
  for (let r = 0; r < edges.length - 1; r++) {
    const a = edges[r], b = edges[r + 1];
    if (b - a < 1) continue;
    const part = lit[Math.min(b, a + 1)] && lit[Math.max(a, b - 1)] ? 'lens' : 'lid';
    const tc = [a];
    for (let k = 0; k <= nsec; k++) {
      const c = dodge(Math.round((k + 0.5) * per), forbid, n, false);
      if (c > a + keepOff / 2 && c < b - keepOff / 2) tc.push(c);
    }
    tc.push(b);
    tc.sort((x, y) => x - y);
    for (let i = 0; i < tc.length - 1; i++) if (tc[i + 1] > tc[i]) tops.push({ part, idx: range(tc[i], tc[i + 1]), capStart: tc[i] === 0 && !jEnd[0], capEnd: tc[i + 1] === n - 1 && !jEnd[1] });
  }
  out.push(...fitBed(tops, pts, W, bed, forbid));
  return out;
}

// Sweep a profile along an index run -> one closed shell {pos, idx}.
// Section cuts get a flat face; the ends of a tube get a solid end wall that fills
// the profile's cavity over the last sample (so the end is closed, still one shell).
export function sweepPiece(path, piece, prof, part) {
  let { pts, cyclic } = path;
  let nrm = normals(pts, cyclic);
  let run = piece.idx;
  const pos = [], idx = [];
  const allDark = path.lit && path.lit.every(x => !x);
  const profile = part === 'back' && allDark ? prof.backDark : part === 'lens' && piece.dome ? prof.lensDome : prof[part];
  let capS = !!piece.capStart && run.length > 4, capE = !!piece.capEnd && run.length > 4;
  if (profile.noCap) capS = capE = false;
  // the back's end wall sits one step BEYOND the tube end, so it caps the whole end (under the lens too)
  if (profile.extendCap && (capS || capE)) {
    const n = pts.length, step = Math.hypot(pts[1][0] - pts[0][0], pts[1][1] - pts[0][1]) || 2;
    const beyond = (a, b) => { const l = Math.hypot(a[0] - b[0], a[1] - b[1]) || 1; return [a[0] + (a[0] - b[0]) / l * step, a[1] + (a[1] - b[1]) / l * step]; };
    pts = [beyond(pts[0], pts[1]), ...pts, beyond(pts[n - 1], pts[n - 2])];
    nrm = [nrm[0], ...nrm, nrm[n - 1]];
    run = [...(capS ? [0] : []), ...run.map(i => i + 1), ...(capE ? [n + 1] : [])];
  }
  sweepSolid(pts, nrm, run, profile, pos, idx, { closed: !!piece.ring, wallStart: capS, wallEnd: capE });
  return { pos: new Float32Array(pos), idx: new Uint32Array(idx) };
}

const triCache = new Map();
function tris(key, poly) {
  if (!triCache.has(key)) triCache.set(key, triangulate(poly));
  return triCache.get(key);
}
const ccw = poly => {
  let a = 0;
  for (let i = 0; i < poly.length; i++) { const p = poly[i], q = poly[(i + 1) % poly.length]; a += p[0] * q[1] - q[0] * p[1]; }
  return a > 0;
};

export function sweepSolid(pts, nrm, run, profile, pos, idx, { closed = false, wallStart = false, wallEnd = false } = {}) {
  const poly = profile.poly, m = poly.length;
  // at a closed end the snap clearance (skirt 0.15 mm inside the wall, plus the groove) would run out
  // through the end face as a hairline: the end ring seals it (wall solid, skirt flared out to the wall)
  const capPt = profile.capMap || (p => p);
  const put = (i, x, y) => { const [px, py] = pts[i], [nx, ny] = nrm[i]; pos.push(px + nx * x, py + ny * x, y); return pos.length / 3 - 1; };
  // chains: cavity I = a..b forward, outer O = b..a forward
  let I = null, O = null;
  if (wallStart || wallEnd) {
    const [a, b] = profile.cavity;
    I = []; for (let k = a; ; k = (k + 1) % m) { I.push(k); if (k === b) break; }
    O = []; for (let k = b; ; k = (k + 1) % m) { O.push(k); if (k === a) break; }
  }
  // body rings
  const bodyRun = run.slice(wallStart ? 1 : 0, wallEnd ? run.length - 1 : run.length);
  const rings = bodyRun.map(i => poly.map(([x, y]) => put(i, x, y)));
  const quad = (a, b, c, d) => idx.push(a, b, c, a, c, d);
  const R = rings.length, segs = closed ? R : R - 1;
  for (let r = 0; r < segs; r++) {
    const r0 = rings[r], r1 = rings[(r + 1) % R];
    for (let j = 0; j < m; j++) { const j1 = (j + 1) % m; quad(r0[j], r0[j1], r1[j1], r1[j]); }
  }
  if (closed) return;
    const face = (ring, flip, list, key) => {      // list: profile indices of a CCW-or-not polygon
    let P = list.map(k => poly[k]), L = list.slice();
    if (!ccw(P)) { P.reverse(); L.reverse(); }
    for (const [a, b, c] of tris(key, P)) flip ? idx.push(ring[L[a]], ring[L[c]], ring[L[b]]) : idx.push(ring[L[a]], ring[L[b]], ring[L[c]]);
  };
  const all = [...Array(m).keys()];
  const pk = profile.key || (profile.key = Math.random().toString(36));
  // start
  if (wallStart) {
    const wall = []; for (const k of O) wall[k] = put(run[0], ...capPt(poly[k]));
    for (let t = 0; t < O.length; t++) { const k = O[t], k1 = O[(t + 1) % O.length]; quad(wall[k], wall[k1], rings[0][k1], rings[0][k]); }
    face(wall, true, O, pk + 'O');           // outer end face, looking back along -T
    face(rings[0], false, I, pk + 'I');      // cavity face inside, looking along +T
  } else face(rings[0], true, all, pk + 'A');
  // end
  if (wallEnd) {
    const last = rings[R - 1];
    const wall = []; for (const k of O) wall[k] = put(run[run.length - 1], ...capPt(poly[k]));
    for (let t = 0; t < O.length; t++) { const k = O[t], k1 = O[(t + 1) % O.length]; quad(last[k], last[k1], wall[k1], wall[k]); }
    face(wall, false, O, pk + 'O');
    face(last, true, I, pk + 'I');
  } else face(rings[R - 1], false, all, pk + 'A');
}

// LED strip for the preview (lit runs only)
export function stripMesh(path, prof) {
  const nrm = normals(path.pts, path.cyclic);
  const pos = [], idx = [];
  if (path.cyclic) {
    sweepSolid(path.pts, nrm, [...path.pts.keys()], prof.strip, pos, idx, { closed: true });
  } else {
    const lit = path.lit || path.pts.map(() => true);
    let a = -1;
    for (let i = 0; i <= lit.length; i++) {
      if (i < lit.length && lit[i]) { if (a < 0) a = i; continue; }
      if (a >= 0 && i - 1 - a > 6) {
        const run = []; for (let k = a + 2; k <= i - 3; k++) run.push(k);
        sweepSolid(path.pts, nrm, run, prof.strip, pos, idx);
      }
      a = -1;
    }
  }
  return { pos: new Float32Array(pos), idx: new Uint32Array(idx) };
}

export function volume({ pos, idx }) {
  let v = 0;
  for (let t = 0; t < idx.length; t += 3) {
    const a = idx[t] * 3, b = idx[t + 1] * 3, c = idx[t + 2] * 3;
    v += pos[a] * (pos[b + 1] * pos[c + 2] - pos[b + 2] * pos[c + 1])
       - pos[a + 1] * (pos[b] * pos[c + 2] - pos[b + 2] * pos[c])
       + pos[a + 2] * (pos[b] * pos[c + 1] - pos[b + 1] * pos[c]);
  }
  return v / 6;
}
