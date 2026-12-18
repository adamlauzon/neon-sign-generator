// Link every lit tube into one continuous channel so the sign hangs as one piece.
// A connector is more of the same U back, carrying only wires, with a flat opaque lid
// instead of a lens. It leaves a tube end along the tube's own direction and joins another
// tube end the same way, so the channel never has to T into the side of a tube.
import { resample } from './paths.js';

const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const norm = v => { const l = Math.hypot(v[0], v[1]) || 1; return [v[0] / l, v[1] / l]; };

// open each closed loop at the point nearest another tube, so it has ends to connect
function openLoops(paths, W, clearance, step) {
  return paths.map((p, pi) => {
    if (!p.cyclic) return p;
    let best = Infinity, at = 0;
    p.pts.forEach((q, i) => {
      for (let pj = 0; pj < paths.length; pj++) if (pj !== pi)
        for (const r of paths[pj].pts) { const d = dist(q, r); if (d < best) { best = d; at = i; } }
    });
    const n = p.pts.length;
    const g = Math.ceil((1.6 * W + clearance) / step / 2);
    const pts = [];
    for (let k = g; k <= n - g; k++) pts.push(p.pts[(at + k) % n]);
    return { pts, cyclic: false, step: p.step, opened: true };
  });
}

// grid of tube samples for clearance checks
function makeGrid(paths, cell) {
  const grid = new Map();
  paths.forEach((p, pi) => p.pts.forEach((q, i) => {
    const k = `${Math.floor(q[0] / cell)},${Math.floor(q[1] / cell)}`;
    if (!grid.has(k)) grid.set(k, []);
    grid.get(k).push({ x: q[0], y: q[1], path: pi, i, n: p.pts.length });
  }));
  return grid;
}

// is a connector centre-line clear of every tube (apart from where it plugs in)?
function clearOfTubes(route, grid, cell, need, ea, eb, skip) {
  const own = (q, e) => q.path === e.path && (e.end === 0 ? q.i <= e.trim + skip : q.i >= q.n - 1 - e.trim - skip);
  for (let s = 0; s < route.length; s += (s + 2 < route.length ? 2 : 1)) {
    const [x, y] = route[s];
    const cx = Math.floor(x / cell), cy = Math.floor(y / cell);
    for (let gx = cx - 1; gx <= cx + 1; gx++) for (let gy = cy - 1; gy <= cy + 1; gy++) {
      const list = grid.get(`${gx},${gy}`);
      if (!list) continue;
      for (const q of list) {
        if (own(q, ea) || own(q, eb)) continue;
        if (Math.hypot(q.x - x, q.y - y) < need) return false;
      }
    }
  }
  return true;
}

function clearOfRoutes(route, accepted, need) {
  for (const r of accepted) {
    // the ends of two connectors may share a tube but never an end, so a plain check is fine
    for (let i = 0; i < route.length; i += 2) for (let j = 0; j < r.length; j += 2)
      if (Math.hypot(route[i][0] - r[j][0], route[i][1] - r[j][1]) < need) return false;
  }
  return true;
}

// Shortest arc-straight-arc path (Dubins CSC) between two oriented points, turn radius r.
// pose = [x, y, heading]. Returns sampled points or null.
export function dubins(p0, p1, r, type, ds) {
  const [x0, y0, h0] = p0, [x1, y1, h1] = p1;
  const L = 1, R = -1;
  const t0 = type[0] === 'L' ? L : R, t1 = type[2] === 'L' ? L : R;
  const centre = (x, y, h, t) => [x - t * r * Math.sin(h), y + t * r * Math.cos(h)];
  const c0 = centre(x0, y0, h0, t0), c1 = centre(x1, y1, h1, t1);
  const vx = c1[0] - c0[0], vy = c1[1] - c0[1], D = Math.hypot(vx, vy), phi = Math.atan2(vy, vx);
  let h;
  if (t0 === t1) h = phi;
  else { if (D < 2 * r) return null; h = phi + t0 * Math.asin(2 * r / D); }
  const onCircle = (c, t, hh) => [c[0] + t * r * Math.sin(hh), c[1] - t * r * Math.cos(hh)];
  const TAU = 2 * Math.PI;
  const sweep = (from, to, t) => { let d = (to - from) * t; d = ((d % TAU) + TAU) % TAU; return d * t; };
  const out = [];
  const arc = (c, t, from, to) => {
    const d = sweep(from, to, t), n = Math.max(1, Math.ceil(Math.abs(d) * r / ds));
    for (let k = 0; k <= n; k++) out.push(onCircle(c, t, from + d * k / n));
    return Math.abs(d) * r;
  };
  let len = arc(c0, t0, h0, h);
  const a = out[out.length - 1], bpt = onCircle(c1, t1, h);
  const sl = Math.hypot(bpt[0] - a[0], bpt[1] - a[1]);
  const n = Math.max(1, Math.ceil(sl / ds));
  for (let k = 1; k < n; k++) out.push([a[0] + (bpt[0] - a[0]) * k / n, a[1] + (bpt[1] - a[1]) * k / n]);
  len += sl + arc(c1, t1, h, h1);
  return { pts: out, len };
}

function route(ea, eb, W, step, grid, cell, need, skip) {
  const p0 = [ea.p[0], ea.p[1], Math.atan2(ea.dir[1], ea.dir[0])];
  const p1 = [eb.p[0], eb.p[1], Math.atan2(-eb.dir[1], -eb.dir[0])];
  const cands = [];
  for (const k of [0.8, 1.2, 2, 3.5]) for (const type of ['LSL', 'RSR', 'LSR', 'RSL']) {
    const d = dubins(p0, p1, W * k, type, step / 2);
    if (d) cands.push(d);
  }
  cands.sort((x, y) => x.len - y.len);
  for (const c of cands) {
    const r = resample({ pts: c.pts, cyclic: false }, step).pts;
    if (!clearOfTubes(r, grid, cell, need, ea, eb, skip)) continue;
    return { pts: r, len: c.len };
  }
  return null;
}

export function connectAll(paths, W, clearance, step) {
  if (paths.length <= 1) return { chains: paths.map(p => ({ ...p, lit: p.pts.map(() => true) })), connectors: [], groups: paths.length };
  const open = openLoops(paths, W, clearance, step).filter(p => p.pts.length > 3);
  const need = W + clearance;
  const cell = need;
  const grid = makeGrid(open, cell);
  const skip = Math.ceil((W * 1.5) / step);
  // tube ends, each also offered shortened by a little, which gives a connector room to turn
  const ends = [];
  const trims = [0, Math.round(0.75 * W / step), Math.round(1.5 * W / step), Math.round(2.5 * W / step)];
  open.forEach((p, pi) => {
    const n = p.pts.length;
    for (const t of trims) {
      if (n - 2 * t < Math.ceil(2 * W / step)) continue;
      const a = p.pts[t], a2 = p.pts[t + 2], b = p.pts[n - 1 - t], b2 = p.pts[n - 3 - t];
      ends.push({ path: pi, end: 0, trim: t, p: a, dir: norm([a[0] - a2[0], a[1] - a2[1]]) });
      ends.push({ path: pi, end: 1, trim: t, p: b, dir: norm([b[0] - b2[0], b[1] - b2[1]]) });
    }
  });
  // candidate pairs: each end with its nearest ends on other tubes
  const pairs = new Map();
  ends.forEach((a, ia) => {
    ends.map((b, ib) => [dist(a.p, b.p), b, ib]).filter(x => x[1].path !== a.path)
      .sort((x, y) => x[0] - y[0]).slice(0, 24)
      .forEach(([d, b, ib]) => {
        const key = ia < ib ? `${ia}-${ib}` : `${ib}-${ia}`;
        if (!pairs.has(key)) pairs.set(key, { a, b, d });
      });
  });
  const cands = [];
  for (const c of pairs.values()) {
    const r = route(c.a, c.b, W, step, grid, cell, need, skip);
    // lost light costs 2.5x its length: shorten a lit tube only when nothing else works
    if (r) cands.push({ ...c, ...r, cost: r.len + 2.5 * step * (c.a.trim + c.b.trim) });
  }
  cands.sort((x, y) => x.cost - y.cost);
  // conflicts between two connector routes, cached
  const conflict = new Map();
  const clash = (i, j) => {
    const k = i < j ? `${i}-${j}` : `${j}-${i}`;
    if (!conflict.has(k)) conflict.set(k, !clearOfRoutes(cands[i].pts, [cands[j].pts], need));
    return conflict.get(k);
  };
  // Kruskal with one connector per tube end. The greedy order can paint itself into a
  // corner (every end used, groups left over), so rerun with jittered costs and keep the best.
  const minLeft = 2 * W / step;
  const solve = (jitter, rnd) => {
    const order = cands.map((c, i) => [c.cost * (1 + jitter * rnd()), i]).sort((x, y) => x[0] - y[0]).map(x => x[1]);
    const parent = open.map((_, i) => i);
    const find = i => parent[i] === i ? i : (parent[i] = find(parent[i]));
    const used = new Set(), acc = [], trimOf = new Map();
    let cost = 0;
    for (const ci of order) {
      const c = cands[ci];
      const ka = `${c.a.path}:${c.a.end}`, kb = `${c.b.path}:${c.b.end}`;
      if (used.has(ka) || used.has(kb) || find(c.a.path) === find(c.b.path)) continue;
      const left = e => open[e.path].pts.length - e.trim - (trimOf.get(`${e.path}:${1 - e.end}`) || 0);
      if (left(c.a) < minLeft || left(c.b) < minLeft) continue;
      if (acc.some(j => clash(ci, j))) continue;
      used.add(ka); used.add(kb);
      trimOf.set(ka, c.a.trim); trimOf.set(kb, c.b.trim);
      parent[find(c.a.path)] = find(c.b.path);
      acc.push(ci); cost += c.cost;
    }
    return { acc, trimOf, groups: open.length - acc.length, cost };
  };
  let seed = 12345;
  const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  let best = solve(0, rnd);
  for (let it = 0; it < 300 && best.groups > 1; it++) {
    const s2 = solve(it < 100 ? 0.5 : 2, rnd);
    if (s2.groups < best.groups || (s2.groups === best.groups && s2.cost < best.cost)) best = s2;
  }
  const accepted = best.acc.map(i => cands[i]);
  const trimOf = best.trimOf;
  // apply the trims
  const tubes = open.map((p, pi) => {
    const t0 = trimOf.get(`${pi}:0`) || 0, t1 = trimOf.get(`${pi}:1`) || 0;
    return { ...p, pts: p.pts.slice(t0, p.pts.length - t1) };
  });
  // walk each group into one chain: tube, connector, tube, ...
  const link = new Map();   // "path:end" -> {conn, other end}
  for (const c of accepted) {
    link.set(`${c.a.path}:${c.a.end}`, { pts: c.pts, to: c.b });
    link.set(`${c.b.path}:${c.b.end}`, { pts: c.pts.slice().reverse(), to: c.a });
  }
  const seen = new Set(), chains = [];
  for (let start = 0; start < tubes.length; start++) {
    if (seen.has(start)) continue;
    // walk out through end 0 until an end with no connector: that is where the chain starts
    let t = start, e = 0, guard = 0;
    while (guard++ < 10000) {
      const l = link.get(`${t}:${e}`);
      if (!l) break;
      t = l.to.path; e = 1 - l.to.end;
    }
    const pts = [], lit = [];
    let cur = t, inEnd = e;
    while (cur != null && !seen.has(cur)) {
      seen.add(cur);
      const p = inEnd === 0 ? tubes[cur].pts : tubes[cur].pts.slice().reverse();
      for (const q of p) { if (pts.length && dist(q, pts[pts.length - 1]) < 1e-6) continue; pts.push(q); lit.push(true); }
      const outEnd = 1 - inEnd;
      const l = link.get(`${cur}:${outEnd}`);
      if (!l || seen.has(l.to.path)) break;
      for (let k = 1; k < l.pts.length - 1; k++) { pts.push(l.pts[k]); lit.push(false); }
      cur = l.to.path; inEnd = l.to.end;
    }
    chains.push({ pts, lit, cyclic: false, step });
  }
  // a scrap of tube that could not be joined to anything is dropped rather than left loose
  const big = chains.filter(c => chains.length === 1 || c.lit.filter(Boolean).length * step >= 3 * W);
  return { chains: big, connectors: accepted, groups: big.length, dropped: chains.length - big.length };
}
