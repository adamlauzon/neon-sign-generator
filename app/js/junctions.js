// Join every lit tube into one piece with dark connectors that may branch off the SIDE of a
// tube (a T or a Y junction), not only continue from its ends.
//   mode 'nearest': connectors run between the closest points of neighbouring tubes.
//   mode 'bottom' : a dark rail runs under each line of text; each tube drops into it from its
//                   lowest point. Tubes that can't drop (e.g. a bar inside an "e") join the nearest tube.
// The result is a set of final paths (lit and dark samples) plus junction records; geometry.js
// cuts them into sections and solid.js carves the junctions open with booleans.
import { resample } from './paths.js';
import { dubins } from './connect.js';

const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const norm = v => { const l = Math.hypot(v[0], v[1]) || 1; return [v[0] / l, v[1] / l]; };
const sgn = x => (x < 0 ? -1 : 1);

function tangent(node, i) {
  const n = node.pts.length, P = node.pts;
  const a = P[node.cyclic ? (i - 2 + n) % n : Math.max(0, i - 2)];
  const b = P[node.cyclic ? (i + 2) % n : Math.min(n - 1, i + 2)];
  return norm([b[0] - a[0], b[1] - a[1]]);
}

export function planJunctions(tubes, W, clearance, step, { mode = 'nearest', shape = 'T', lineGap = 400 } = {}) {
  const need = W + clearance;
  const cell = need;
  const ez = Math.ceil((1.5 * W) / step);          // no side junction this close to an open end
  const sep = Math.ceil((2.5 * W) / step);         // side junctions on one tube at least this far apart
  const angle = shape === 'Y' ? Math.PI / 4 : Math.PI / 2;
  const zone = need / Math.sin(angle) + 2;          // stub length before a branch is clear of its host

  // nodes = lit tubes (+ dark rails in bottom mode)
  const nodes = tubes.map(t => ({ pts: t.pts, cyclic: !!t.cyclic, step, dark: false }));
  if (mode === 'bottom') {
    // group tubes into text lines by their top edge
    const lines = new Map();
    const tops = nodes.map(t => Math.max(...t.pts.map(q => q[1])));
    const topAll = Math.max(...tops);
    nodes.forEach((t, ti) => {
      const key = Math.round((topAll - tops[ti]) / lineGap);   // tall and short letters share a line
      if (!lines.has(key)) lines.set(key, []);
      lines.get(key).push(ti);
    });
    for (const ids of lines.values()) {
      let x0 = Infinity, x1 = -Infinity, y0 = Infinity;
      for (const ti of ids) for (const [x, y] of nodes[ti].pts) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); }
      const y = y0 - (2 * zone + 10);
      const pts = [];
      for (let x = x0 - W * 0.5; x <= x1 + W * 0.5; x += step) pts.push([x, y]);
      nodes.push({ pts, cyclic: false, step, dark: true, rail: true });
    }
  }

  // grid of all node samples
  const grid = new Map();
  nodes.forEach((p, pi) => p.pts.forEach((q, i) => {
    const k = `${Math.floor(q[0] / cell)},${Math.floor(q[1] / cell)}`;
    if (!grid.has(k)) grid.set(k, []);
    grid.get(k).push({ x: q[0], y: q[1], node: pi, i, n: p.pts.length });
  }));

  // attachment points ----------------------------------------------------------------
  const sideOk = (node, i) => node.cyclic || (i >= ez && i <= node.pts.length - 1 - ez);
  const endAtt = (ni, e) => {
    const P = nodes[ni].pts, n = P.length;
    const a = e === 0 ? P[0] : P[n - 1], b = e === 0 ? P[2] : P[n - 3];
    return { node: ni, kind: 'end', end: e, p: a, dir: norm([a[0] - b[0], a[1] - b[1]]) };
  };
  const sideAtts = (ni, i, target) => {
    const node = nodes[ni], P = node.pts[i], t = tangent(node, i), nL = [-t[1], t[0]];
    const toT = [target[0] - P[0], target[1] - P[1]];
    const s = sgn(toT[0] * nL[0] + toT[1] * nL[1]);
    const n = [nL[0] * s, nL[1] * s];
    if (shape !== 'Y') return [{ node: ni, kind: 'side', i, p: P, dir: n }];
    const st = sgn(toT[0] * t[0] + toT[1] * t[1]);
    return [st, -st].map(k => ({ node: ni, kind: 'side', i, p: P, dir: norm([n[0] + t[0] * k, n[1] + t[1] * k]) }));
  };
  const nearestIdx = (ni, pt, valid) => {
    let best = -1, bd = Infinity;
    nodes[ni].pts.forEach((q, i) => { if (valid && !sideOk(nodes[ni], i)) return; const d = dist(q, pt); if (d < bd) { bd = d; best = i; } });
    return best;
  };

  // routing ----------------------------------------------------------------------------
  const clear = (pts, A, B) => {
    for (let s = 0; s < pts.length; s += (s + 2 < pts.length ? 2 : 1)) {
      const [x, y] = pts[s];
      const inZA = A.kind === 'side' && dist(pts[s], A.p) < zone;
      const inZB = B.kind === 'side' && dist(pts[s], B.p) < zone;
      const cx = Math.floor(x / cell), cy = Math.floor(y / cell);
      for (let gx = cx - 1; gx <= cx + 1; gx++) for (let gy = cy - 1; gy <= cy + 1; gy++) {
        const list = grid.get(`${gx},${gy}`);
        if (!list) continue;
        for (const q of list) {
          if (q.node === A.node && (inZA || (A.kind === 'end' && (A.end === 0 ? q.i <= ez : q.i >= q.n - 1 - ez)))) continue;
          if (q.node === B.node && (inZB || (B.kind === 'end' && (B.end === 0 ? q.i <= ez : q.i >= q.n - 1 - ez)))) continue;
          if (Math.hypot(q.x - x, q.y - y) < need) return false;
        }
      }
    }
    return true;
  };
  const route = (A, B) => {
    // side attachments start with a straight stub out of the host
    const S = A.kind === 'side' ? [A.p[0] + A.dir[0] * zone, A.p[1] + A.dir[1] * zone] : A.p;
    const E = B.kind === 'side' ? [B.p[0] + B.dir[0] * zone, B.p[1] + B.dir[1] * zone] : B.p;
    const p0 = [S[0], S[1], Math.atan2(A.dir[1], A.dir[0])];
    const p1 = [E[0], E[1], Math.atan2(-B.dir[1], -B.dir[0])];
    const cands = [];
    // nearly in line (e.g. a drop straight down into the rail): just a straight run
    const sx = E[0] - S[0], sy = E[1] - S[1], sl = Math.hypot(sx, sy);
    if (sl > 1 && (sx * A.dir[0] + sy * A.dir[1]) / sl > 0.995 && -(sx * B.dir[0] + sy * B.dir[1]) / sl > 0.995)
      cands.push({ pts: [S, E], len: sl });
    for (const k of [0.8, 1.2, 2, 3.5]) for (const type of ['LSL', 'RSR', 'LSR', 'RSL']) {
      const d = dubins(p0, p1, W * k, type, step / 2);
      if (d) cands.push(d);
    }
    cands.sort((x, y) => x.len - y.len);
    for (const c of cands) {
      const raw = [];
      if (A.kind === 'side') raw.push(A.p);
      raw.push(...c.pts);
      if (B.kind === 'side') raw.push(B.p);
      const pts = resample({ pts: raw, cyclic: false }, step).pts;
      if (!clear(pts, A, B)) continue;
      return { pts, len: (pts.length - 1) * step };
    }
    return null;
  };

  // candidates -------------------------------------------------------------------------
  const cands = [];
  const add = (A, B, w) => { const r = route(A, B); if (r) cands.push({ A, B, ...r, cost: r.len * w }); };
  const closest = (a, b) => {
    // coarse then fine search for the closest pair of valid samples
    let best = null;
    const PA = nodes[a].pts, PB = nodes[b].pts;
    for (let i = 0; i < PA.length; i += 3) for (let j = 0; j < PB.length; j += 3) {
      const d = dist(PA[i], PB[j]);
      if (!best || d < best.d) best = { i, j, d };
    }
    return best;
  };
  const near = 4 * W + lineGap * 0.6;
  const minGap = 2 * zone - 4;                              // two stubs must fit between the tubes
  const spacing = Math.ceil((3 * W) / step);
  // several spread-out meeting points per pair of tubes, not just the single closest one
  const meetPoints = (a, b) => {
    const PA = nodes[a].pts, list = [];
    for (let i = 0; i < PA.length; i += Math.max(1, Math.round(W / step))) {
      if (!sideOk(nodes[a], i)) continue;
      const j = nearestIdx(b, PA[i], true);
      if (j < 0) continue;
      const d = dist(PA[i], nodes[b].pts[j]);
      if (d >= minGap) list.push({ i, j, d });
    }
    list.sort((x, y) => x.d - y.d);
    const pick = [];
    for (const m of list) {
      if (pick.length >= 4) break;
      if (pick.some(q => Math.abs(q.i - m.i) < spacing)) continue;
      pick.push(m);
    }
    return pick;
  };
  // pairs to try: everything within `near`, plus each tube's 3 nearest neighbours however far
  const cl = new Map();
  for (let a = 0; a < nodes.length; a++) for (let b = a + 1; b < nodes.length; b++) {
    if (nodes[a].rail && nodes[b].rail) continue;            // rails join each other end to end below
    cl.set(`${a}-${b}`, closest(a, b));
  }
  const tryPair = new Set();
  for (let a = 0; a < nodes.length; a++) {
    const mine = [];
    for (let b = 0; b < nodes.length; b++) {
      if (a === b) continue;
      const c = cl.get(a < b ? `${a}-${b}` : `${b}-${a}`);
      if (c) mine.push([c.d, a < b ? `${a}-${b}` : `${b}-${a}`]);
    }
    mine.sort((x, y) => x[0] - y[0]);
    mine.forEach(([d, k], r) => { if (d <= near || r < 3) tryPair.add(k); });
  }
  for (let a = 0; a < nodes.length; a++) for (let b = a + 1; b < nodes.length; b++) {
    if (!tryPair.has(`${a}-${b}`)) continue;
    const w = mode === 'bottom' ? 3 : 1;                     // in bottom mode prefer drops to the rail
    for (const m of meetPoints(a, b)) {
      const ib = nearestIdx(b, nodes[a].pts[m.i], true);
      for (const A of sideAtts(a, m.i, nodes[b].pts[ib])) for (const B of sideAtts(b, ib, nodes[a].pts[m.i])) add(A, B, w);
    }
    const ends = n => nodes[n].cyclic ? [] : [0, 1];
    for (const e of ends(a)) {
      const A = endAtt(a, e), j = nearestIdx(b, A.p, true);
      if (j >= 0) for (const B of sideAtts(b, j, A.p)) add(A, B, w * 1.05);
      for (const f of ends(b)) add(A, endAtt(b, f), w * 1.1);     // plain end-to-end, as a fallback
    }
    for (const e of ends(b)) {
      const B = endAtt(b, e), i = nearestIdx(a, B.p, true);
      if (i >= 0) for (const A of sideAtts(a, i, B.p)) add(A, B, w * 1.05);
    }
  }
  if (mode === 'bottom') {
    // drops: each tube's lowest points (and low ends) straight down into its rail
    const rails = nodes.map((n, i) => (n.rail ? i : -1)).filter(i => i >= 0);
    nodes.forEach((t, ti) => {
      if (t.rail) return;
      const rail = rails.reduce((best, r) => {
        const y = nodes[r].pts[0][1], top = Math.min(...t.pts.map(q => q[1]));
        return y < top && (best < 0 || y > nodes[best].pts[0][1]) ? r : best;
      }, -1);
      if (rail < 0) return;
      const order = t.pts.map((q, i) => [q[1], i]).sort((x, y) => x[0] - y[0]);
      const tried = [];
      for (const [, i] of order) {
        if (tried.length >= 3) break;
        if (!sideOk(t, i) || tried.some(k => Math.abs(k - i) < sep)) continue;
        tried.push(i);
        const below = [t.pts[i][0], nodes[rail].pts[0][1]];
        const j = nearestIdx(rail, below, true);
        for (const A of sideAtts(ti, i, below)) for (const B of sideAtts(rail, j, t.pts[i])) add(A, B, 1);
      }
      if (!t.cyclic) for (const e of [0, 1]) {
        const A = endAtt(ti, e);
        if (A.dir[1] > -0.3) continue;                       // only ends that point downwards
        const j = nearestIdx(rail, [A.p[0], nodes[rail].pts[0][1]], true);
        for (const B of sideAtts(rail, j, A.p)) add(A, B, 0.9);
      }
    });
    // rails of different lines: end to end
    for (let a = 0; a < rails.length; a++) for (let b = a + 1; b < rails.length; b++)
      for (const ea of [0, 1]) for (const eb of [0, 1]) add(endAtt(rails[a], ea), endAtt(rails[b], eb), 1);
  }
  cands.sort((x, y) => x.cost - y.cost);

  // Kruskal: one connector per end, side junctions spaced along a tube, no crossing routes
  const parent = nodes.map((_, i) => i);
  const find = i => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  const usedEnd = new Set(), sides = nodes.map(() => []), accepted = [];
  const sideFree = (A) => sides[A.node].every(k => {
    let d = Math.abs(k - A.i);
    if (nodes[A.node].cyclic) d = Math.min(d, nodes[A.node].pts.length - d);
    return d >= sep;
  });
  const routesClear = (pts) => accepted.every(c => {
    for (let i = 0; i < pts.length; i += 2) for (let j = 0; j < c.pts.length; j += 2)
      if (Math.hypot(pts[i][0] - c.pts[j][0], pts[i][1] - c.pts[j][1]) < need) return false;
    return true;
  });
  for (const c of cands) {
    if (find(c.A.node) === find(c.B.node)) continue;
    const ok = att => att.kind === 'end' ? !usedEnd.has(`${att.node}:${att.end}`) : sideFree(att);
    if (!ok(c.A) || !ok(c.B) || !routesClear(c.pts)) continue;
    for (const att of [c.A, c.B]) att.kind === 'end' ? usedEnd.add(`${att.node}:${att.end}`) : sides[att.node].push(att.i);
    parent[find(c.A.node)] = find(c.B.node);
    accepted.push(c);
  }
  // drop rails nothing ended up using; trim the others to just past their first and last drop
  const usedNode = new Set(accepted.flatMap(c => [c.A.node, c.B.node]));
  // a scrap of tube that is joined to nothing and shorter than 3 widths is left out, not left loose
  let dropped = 0;
  const keep = nodes.map((n, i) => {
    if (n.rail) return usedNode.has(i);
    if (!usedNode.has(i) && nodes.length > 1 && n.pts.length * step < 3 * W) { dropped++; return false; }
    return true;
  });
  nodes.forEach((n, ni) => {
    if (!n.rail || !keep[ni]) return;
    const atts = accepted.flatMap(c => [c.A, c.B]).filter(a => a.node === ni);
    if (atts.some(a => a.kind === 'end')) return;
    const is = atts.map(a => a.i);
    const m = Math.ceil(W / step);
    const a0 = Math.max(0, Math.min(...is) - m), a1 = Math.min(n.pts.length - 1, Math.max(...is) + m);
    n.pts = n.pts.slice(a0, a1 + 1);
    for (const a of atts) a.i -= a0;
  });

  // assemble final paths -----------------------------------------------------------------
  // connectors attached by an END continue that node's path (dark tail); end-to-end ones
  // merge two nodes into one chain. Side-to-side connectors become their own dark paths.
  const endLink = new Map();                  // "node:end" -> {conn, otherAtt, reversed}
  for (const c of accepted) {
    if (c.A.kind === 'end') endLink.set(`${c.A.node}:${c.A.end}`, { c, from: c.A, to: c.B, pts: c.pts });
    if (c.B.kind === 'end') endLink.set(`${c.B.node}:${c.B.end}`, { c, from: c.B, to: c.A, pts: c.pts.slice().reverse() });
  }
  const finals = [];                          // {pts, lit, cyclic, jEnd: [att|null, att|null]}
  const where = new Map();                    // node -> {f, off, rev}
  const connPlaced = new Set();
  const seen = new Set();
  for (let start = 0; start < nodes.length; start++) {
    if (seen.has(start) || !keep[start]) continue;
    const node = nodes[start];
    if (node.cyclic) {
      seen.add(start);
      where.set(start, { f: finals.length, off: 0, rev: false });
      finals.push({ pts: node.pts.slice(), lit: node.pts.map(() => !node.dark), cyclic: true, jEnd: [null, null] });
      continue;
    }
    // walk to the chain start: leave through end 0 while that end links end-to-end
    let t = start, e = 0, guard = 0;
    while (guard++ < 10000) {
      const l = endLink.get(`${t}:${e}`);
      if (!l || l.to.kind !== 'end') break;
      t = l.to.node; e = 1 - l.to.end;
    }
    const pts = [], lit = [], f = finals.length;
    let jStart = null, jEndAtt = null;
    // a dark tail into a side junction before the first node?
    const head = endLink.get(`${t}:${e}`);
    if (head && head.to.kind === 'side') {
      const hp = head.pts.slice().reverse();          // from the junction to this end
      for (let k = 0; k < hp.length - 1; k++) { pts.push(hp[k]); lit.push(false); }
      jStart = head.to; connPlaced.add(head.c);
    }
    let cur = t, inEnd = e;
    while (cur != null && !seen.has(cur)) {
      seen.add(cur);
      const n = nodes[cur].pts.length, rev = inEnd === 1;
      where.set(cur, { f, off: pts.length, rev, n });
      const P = rev ? nodes[cur].pts.slice().reverse() : nodes[cur].pts;
      for (const q of P) { pts.push(q); lit.push(!nodes[cur].dark); }
      const out = 1 - inEnd;
      const l = endLink.get(`${cur}:${out}`);
      if (!l) break;
      connPlaced.add(l.c);
      if (l.to.kind === 'side') {
        for (let k = 1; k < l.pts.length; k++) { pts.push(l.pts[k]); lit.push(false); }
        jEndAtt = l.to;
        break;
      }
      for (let k = 1; k < l.pts.length - 1; k++) { pts.push(l.pts[k]); lit.push(false); }
      cur = l.to.node; inEnd = l.to.end;
    }
    finals.push({ pts, lit, cyclic: false, jEnd: [jStart, jEndAtt] });
  }
  for (const c of accepted) {
    if (connPlaced.has(c)) continue;
    finals.push({ pts: c.pts, lit: c.pts.map(() => false), cyclic: false, jEnd: [c.A, c.B] });
  }
  // junction records with host positions mapped into the final paths
  const junctions = [];
  finals.forEach((fp, fi) => fp.jEnd.forEach((att, end) => {
    if (!att) return;
    const w = where.get(att.node);
    if (!w) return;
    const k = w.off + (w.rev ? w.n - 1 - att.i : att.i);
    junctions.push({ host: w.f, k, branch: fi, end });
  }));
  const groups = new Set(nodes.map((_, i) => keep[i] ? find(i) : -1).filter(x => x >= 0)).size;
  return {
    paths: finals.map(fp => ({ pts: fp.pts, lit: fp.lit, cyclic: fp.cyclic, step, jEnd: fp.jEnd.map(Boolean) })),
    junctions, connectors: accepted.length, groups, dropped,
  };
}
