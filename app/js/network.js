// Whole letters, path prep: snap stroke ends onto the strokes they meet, baseline rails,
// and speck removal for carved meshes. The knee/bone pieces themselves are built in nodes.js.

const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

// rails along the baseline of each text line, touching the letters, plus short dark drops for
// anything that does not reach the rail (i-dots, floating bars). Returns extra dark paths.
export function baselineRails(tubes, W, step, lineGap, capTop) {
  if (!tubes.length) return [];
  const tops = tubes.map(t => Math.max(...t.pts.map(q => q[1])));
  // lines are counted down from the TEXT's cap height (line 0's tops), not from the highest stroke: a
  // drawing above the text must not push short letters (u, n) into a line of their own
  const ref = capTop ?? Math.max(...tops);
  const lines = new Map();
  tubes.forEach((t, i) => { const k = Math.round((ref - tops[i]) / lineGap); if (!lines.has(k)) lines.set(k, []); lines.get(k).push(i); });
  const out = [];
  const keys = [...lines.keys()].sort((a, b) => a - b);
  const railYs = [];
  let leftX = Infinity;
  const lineRails = [];
  for (const key of keys) {
    const ids = lines.get(key);
    // the baseline: where most letters bottom out (median of the lowest points), not the lowest descender
    const lows = ids.map(i => Math.min(...tubes[i].pts.map(q => q[1]))).sort((a, b) => a - b);
    // rail 0.4 W below the baseline: deep enough that the channels' hollows overlap (wires pass),
    // shallow enough that letters only touch it near their lowest points (short knees)
    const yb = lows[Math.floor(lows.length / 2)] - 0.4 * W;
    // which tubes reach the rail, and the x span it must cover
    let x0 = Infinity, x1 = -Infinity;
    // strokes that touch each other form one group (an H: two stems + crossbar)
    const parent = new Map(ids.map(i => [i, i]));
    const find = i => (parent.get(i) === i ? i : (parent.set(i, find(parent.get(i))), parent.get(i)));
    for (const a of ids) for (const b of ids) {
      if (a >= b || find(a) === find(b)) continue;
      const A = tubes[a].pts, B = tubes[b].pts;
      outer: for (let i = 0; i < A.length; i += 2) for (let j = 0; j < B.length; j += 2)
        if (Math.hypot(A[i][0] - B[j][0], A[i][1] - B[j][1]) < W + 0.5) { parent.set(find(b), find(a)); break outer; }
    }
    const groups = new Map();
    for (const i of ids) { const r = find(i); if (!groups.has(r)) groups.set(r, []); groups.get(r).push(i); }
    const drops = [];
    for (const g of groups.values()) {
      let on = false;
      for (const i of g) for (const q of tubes[i].pts) if (Math.abs(q[1] - yb) < W * 0.75) { on = true; x0 = Math.min(x0, q[0]); x1 = Math.max(x1, q[0]); }
      if (!on) drops.push(g);
    }
    // a group that doesn't reach the rail (an i-dot) drops straight down from its lowest point
    const dropPaths = [];
    for (const g of drops) {
      const all = g.flatMap(i => tubes[i].pts);
      const low = all.reduce((b, q) => (q[1] < b[1] ? q : b)), high = all.reduce((b, q) => (q[1] > b[1] ? q : b));
      const pts = [];
      if (low[1] >= yb) {                                       // above the rail (an i-dot): drop down onto it
        for (let y = low[1]; y > yb; y -= step) pts.push([low[0], y]);
        pts.push([low[0], yb]);
      } else if (high[1] < yb) {                                // wholly below it (a drawn underline): rise up to it
        for (let y = high[1]; y < yb; y += step) pts.push([high[0], y]);
        pts.push([high[0], yb]);
      } else continue;                                          // it crosses the rail anyway (a descender)
      if (pts.length >= 3) { dropPaths.push({ pts, cyclic: false, step, lit: pts.map(() => false) }); x0 = Math.min(x0, pts[0][0]); x1 = Math.max(x1, pts[0][0]); }
    }
    if (!isFinite(x0)) continue;
    // run half a tube width past the outermost letters so the corner knees come out square
    x0 -= W / 2; x1 += W / 2;
    lineRails.push({ yb, x0, x1, dropPaths });
    leftX = Math.min(leftX, x0);
    railYs.push(yb);
  }
  // rails; with several lines, all start at the same left x and a dark riser joins them
  lineRails.forEach((L, li) => {
    const start = lineRails.length > 1 ? leftX : L.x0;
    const pts = [];
    for (let x = start; x < L.x1; x += step) pts.push([x, L.yb]);
    pts.push([L.x1, L.yb]);
    out.push({ pts, cyclic: false, step, lit: pts.map(() => false), rail: true });
    for (const d of L.dropPaths) out.push(...trimCoaxial(d, tubes, W, step));
  });
  if (lineRails.length > 1) {
    const ys = lineRails.map(L => L.yb).sort((a, b) => b - a);
    const pts = [];
    const rx = leftX + W / 2;                                // rails run half a width past the riser
    for (let y = ys[0]; y > ys[ys.length - 1]; y -= step) pts.push([rx, y]);
    pts.push([rx, ys[ys.length - 1]]);
    out.push(...trimCoaxial({ pts, cyclic: false, step, lit: pts.map(() => false) }, tubes, W, step));
  }
  return out;
}

// A dark riser or drop that would run INSIDE a lit stroke (the riser up an H's or L's left stem, an i-dot's
// drop down the i) skips that stretch: the lit channel already carries the wires. Each remaining bit reaches
// half a width into the stroke so the channels overlap. Inside stretches shorter than 2 widths (a plain
// crossing) are kept, so a crossing stays one X knee.
function trimCoaxial(dark, tubes, W, step) {
  const P = dark.pts, n = P.length;
  const lit = tubes.filter(t => !t.lit || t.lit.every(Boolean)).flatMap(t => t.pts);
  const inside = P.map(q => lit.some(r => Math.hypot(r[0] - q[0], r[1] - q[1]) < W * 0.3));
  const drop = new Array(n).fill(false), ext = Math.ceil(W / 2 / step), long = Math.ceil(2 * W / step);
  for (let i = 0; i < n;) {
    if (!inside[i]) { i++; continue; }
    let j = i; while (j < n && inside[j]) j++;
    if (j - i >= long) for (let k = i + (i > 0 ? ext : 0); k < j - (j < n ? ext : 0); k++) drop[k] = true;
    i = j;
  }
  if (!drop.some(Boolean)) return [dark];
  const out = [];
  for (let i = 0; i < n;) {
    if (drop[i]) { i++; continue; }
    let j = i; while (j < n && !drop[j]) j++;
    if (j - i >= 3) { const pts = P.slice(i, j); out.push({ ...dark, pts, lit: pts.map(() => false) }); }
    i = j;
  }
  return out;
}

// stroke ends that stop just short of (or just past) another stroke are snapped onto its centre-line,
// so an H crossbar or an e bar really joins its stem / bowl
export function snapEnds(paths, W, step) {
  const all = [];
  paths.forEach((p, pi) => p.pts.forEach((q, i) => all.push({ q, pi, i })));
  const own = Math.ceil((2 * W) / step);
  return paths.map((p, pi) => {
    if (p.cyclic || p.pts.length < 4) return p;
    let pts = p.pts.slice();
    for (const end of [0, 1]) {
      const n = pts.length;
      const e = end === 0 ? pts[0] : pts[n - 1], e2 = end === 0 ? pts[2] : pts[n - 3];
      const dir = [e[0] - e2[0], e[1] - e2[1]], dl = Math.hypot(...dir) || 1;
      let best = null;
      for (const r of all) {
        if (r.pi === pi && (end === 0 ? r.i <= own : r.i >= p.pts.length - 1 - own)) continue;
        const d = dist(e, r.q);
        if (d < W * 1.1 && (!best || d < best.d)) best = { d, q: r.q };
      }
      if (!best || best.d < 0.5) continue;
      const to = [best.q[0] - e[0], best.q[1] - e[1]];
      if ((to[0] * dir[0] + to[1] * dir[1]) / (dl * best.d) < 0.3) continue;   // only straight on, not sideways
      const add = [];
      const k = Math.max(1, Math.round(best.d / step));
      for (let s = 1; s <= k; s++) add.push([e[0] + to[0] * s / k, e[1] + to[1] * s / k]);
      pts = end === 0 ? [...add.reverse(), ...pts] : [...pts, ...add];
    }
    return { ...p, pts, lit: p.lit ? pts.map(() => p.lit[0]) : undefined };
  });
}

// weld at 1/1000 mm like a slicer would, then drop any loose speck under 40 mm3
export function dropSpecks({ pos, idx }) {
  const key = i => `${Math.round(pos[i * 3] * 1000)},${Math.round(pos[i * 3 + 1] * 1000)},${Math.round(pos[i * 3 + 2] * 1000)}`;
  const vid = new Map(), weld = new Int32Array(pos.length / 3);
  for (let i = 0; i < weld.length; i++) { const k = key(i); if (!vid.has(k)) vid.set(k, vid.size); weld[i] = vid.get(k); }
  const parent = new Int32Array(vid.size).map((_, i) => i);
  const find = i => { while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; } return i; };
  for (let t = 0; t < idx.length; t += 3) { const a = find(weld[idx[t]]), b = find(weld[idx[t + 1]]), c = find(weld[idx[t + 2]]); parent[b] = a; parent[find(c)] = a; }
  const vol = new Map();
  for (let t = 0; t < idx.length; t += 3) {
    const r = find(weld[idx[t]]);
    const A = idx[t] * 3, B = idx[t + 1] * 3, C = idx[t + 2] * 3;
    const v = (pos[A] * (pos[B + 1] * pos[C + 2] - pos[B + 2] * pos[C + 1]) - pos[A + 1] * (pos[B] * pos[C + 2] - pos[B + 2] * pos[C]) + pos[A + 2] * (pos[B] * pos[C + 1] - pos[B + 1] * pos[C])) / 6;
    vol.set(r, (vol.get(r) || 0) + v);
  }
  if (vol.size < 2) return { pos, idx };
  const keepTri = [];
  for (let t = 0; t < idx.length; t += 3) if (Math.abs(vol.get(find(weld[idx[t]]))) >= 40) keepTri.push(idx[t], idx[t + 1], idx[t + 2]);
  return { pos, idx: Uint32Array.from(keepTri) };
}

// open ends: an end point lying inside another channel's hollow (closer than the inner wall to its
// centre-line) gets no end wall, so the channels open into each other; all other ends stay sealed
export function markOpenEnds(paths, prof) {
  const inner = prof.R - 2.0 - 0.5;                         // inside face of the wall, minus a margin
  const own = Math.ceil((2 * prof.W) / 2);
  for (const [pi, p] of paths.entries()) {
    if (p.cyclic) { p.openEnd = [false, false]; p.endIn = [null, null]; continue; }
    const n = p.pts.length;
    // what an end sits inside: 'lit' (a glowing tube), 'dark' (rail / connector) or null (open air)
    p.endIn = [0, n - 1].map(e => {
      const q = p.pts[e];
      let kind = null;
      paths.forEach((o, oi) => o.pts.forEach((r, ri) => {
        if (oi === pi && Math.abs(ri - e) <= own) return;
        if (Math.hypot(r[0] - q[0], r[1] - q[1]) >= inner) return;
        const k = o.lit && o.lit[ri] === false ? 'dark' : 'lit';
        if (kind !== 'lit') kind = k;
      }));
      return kind;
    });
    p.openEnd = p.endIn.map(k => k != null);
  }
}

// Two tubes meeting END TO END (a dark link starting at the end of a letter stroke) leave a wedge on the
// outside of the bend that neither square-cut end covers. The HOST (the lit one, or the longer) runs on
// past the meeting point by half a tube width; the GUEST does not overrun backwards (at a shallow angle its
// square end would poke out of the host) but starts INSIDE the host instead, on the host's centre-line half
// a width back from the meeting point, so it enters the host like a T with its end fully inside.
export function extendMeetingEnds(paths, W, step) {
  const ends = [];
  paths.forEach((p, i) => { if (!p.cyclic && p.pts.length > 3) { ends.push({ i, e: 0 }); ends.push({ i, e: 1 }); } });
  const at = ({ i, e }) => { const P = paths[i].pts; return e === 0 ? P[0] : P[P.length - 1]; };
  const pairs = [];
  for (let a = 0; a < ends.length; a++) for (let b = a + 1; b < ends.length; b++) {
    if (ends[a].i === ends[b].i) continue;
    const p = at(ends[a]), q = at(ends[b]);
    if (Math.hypot(p[0] - q[0], p[1] - q[1]) < 3) pairs.push([ends[a], ends[b]]);
  }
  const k = Math.max(1, Math.round(W / 2 / step));
  const out = paths.map(p => ({ ...p, pts: p.pts.slice() }));
  const lit = i => !!(paths[i].lit && paths[i].lit[0]);
  for (const [A, B] of pairs) {
    const [host, guest] = lit(A.i) !== lit(B.i) ? (lit(A.i) ? [A, B] : [B, A])
      : (paths[A.i].pts.length >= paths[B.i].pts.length ? [A, B] : [B, A]);
    const H = out[host.i].pts, n = H.length;
    // host: run on past its end
    const a = host.e === 0 ? H[0] : H[n - 1], b = host.e === 0 ? H[3] : H[n - 4];
    let tx = a[0] - b[0], ty = a[1] - b[1]; const l = Math.hypot(tx, ty) || 1; tx /= l; ty /= l;
    const add = []; for (let s = 1; s <= k; s++) add.push([a[0] + tx * step * s, a[1] + ty * step * s]);
    out[host.i].pts = host.e === 0 ? [...add.reverse(), ...H] : [...H, ...add];
    // guest: start inside the host, half a width back along it from the meeting point
    const inside = host.e === 0 ? H[Math.min(n - 1, k)] : H[Math.max(0, n - 1 - k)];
    const G = out[guest.i].pts, gEnd = guest.e === 0 ? G[0] : G[G.length - 1];
    const d = Math.hypot(gEnd[0] - inside[0], gEnd[1] - inside[1]), m = Math.max(1, Math.round(d / step));
    const lead = []; for (let s = 0; s < m; s++) lead.push([inside[0] + (gEnd[0] - inside[0]) * s / m, inside[1] + (gEnd[1] - inside[1]) * s / m]);
    out[guest.i].pts = guest.e === 0 ? [...lead, ...G] : [...G, ...lead.reverse()];
  }
  return out.map((p, i) => (p.pts.length === paths[i].pts.length ? paths[i] : { ...p, lit: p.pts.map(() => (paths[i].lit ? paths[i].lit[0] : true)) }));
}
