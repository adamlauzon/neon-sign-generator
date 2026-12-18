// Whole letters, built like a skeleton: every place where channels meet (an H crossbar into a stem,
// an X, a letter standing on the rail) becomes ONE "knee" piece that holds the joint plus a short stub of
// every tube that meets there, merged and opened inside. The long runs between knees are plain "bones"
// that butt square onto the stub ends. The lens/lid over a knee reaches further than the knee's back,
// so the top piece bridges the knee-to-bone seam (same stagger as everywhere else).
import { sweepPiece, fitBed, footprint, buildSections } from './geometry.js';
import { toSolid, toMesh, sweepRun, manifold } from './solid.js';
import { dropSpecks } from './network.js';

export function buildNodes(paths, prof, { sectionLen, bed }, step) {
  const mf = manifold();
  const W = prof.W;
  const reach = W + 0.5;
  const own = Math.ceil((2 * W) / step);
  const sb = Math.ceil((1.0 * W) / step);                  // back stub beyond the contact zone
  const st = sb + Math.ceil(30 / step);                    // top stub: 30 mm longer, bridges the knee seam
  const minBone = Math.ceil((2.5 * W) / step);             // no shorter bone than this at a path end
  const minGap = Math.ceil((1.0 * W) / step);              // two knees closer than this become one
  const L = Math.max(10, Math.round(sectionLen / step));

  // 1. contacts: for each sample, a partner sample on another channel (or far along the same one)
  const cell = reach, grid = new Map();
  paths.forEach((p, pi) => p.pts.forEach((q, i) => {
    const k = `${Math.floor(q[0] / cell)},${Math.floor(q[1] / cell)}`;
    if (!grid.has(k)) grid.set(k, []);
    grid.get(k).push({ x: q[0], y: q[1], p: pi, i });
  }));
  const partners = paths.map(() => new Map());             // path -> (i -> [{p, i}])
  paths.forEach((p, pi) => {
    const n = p.pts.length;
    p.pts.forEach((q, i) => {
      const cx = Math.floor(q[0] / cell), cy = Math.floor(q[1] / cell);
      for (let gx = cx - 1; gx <= cx + 1; gx++) for (let gy = cy - 1; gy <= cy + 1; gy++)
        for (const r of grid.get(`${gx},${gy}`) || []) {
          if (r.p === pi) { let d = Math.abs(r.i - i); if (p.cyclic) d = Math.min(d, n - d); if (d <= own) continue; }
          if (Math.hypot(r.x - q[0], r.y - q[1]) >= reach) continue;
          if (!partners[pi].has(i)) partners[pi].set(i, []);
          partners[pi].get(i).push({ p: r.p, i: r.i });
        }
    });
  });

  // 2. contact intervals per path (runs of touching samples), as [a, b] in unwrapped indices
  const ivs = [];                                          // {path, a, b}
  const ivOf = paths.map(() => new Map());
  paths.forEach((p, pi) => {
    const n = p.pts.length;
    const idx = [...partners[pi].keys()].sort((x, y) => x - y);
    if (!idx.length) return;
    const runs = [];
    let a = idx[0], b = idx[0];
    for (const i of idx.slice(1)) { if (i - b <= Math.ceil(W / step)) b = i; else { runs.push([a, b]); a = b = i; } }
    runs.push([a, b]);
    if (p.cyclic && runs.length > 1 && runs[0][0] <= Math.ceil(W / step) && n - 1 - runs[runs.length - 1][1] <= Math.ceil(W / step)) {
      const last = runs.pop(); runs[0] = [last[0], runs[0][1] + n];         // wraps past the start
    }
    for (const [a2, b2] of runs) {
      const id = ivs.length;
      ivs.push({ path: pi, a: a2, b: b2 });
      for (let i = a2; i <= b2; i++) ivOf[pi].set(((i % n) + n) % n, id);
    }
  });
  const parent = ivs.map((_, i) => i);
  const find = i => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  paths.forEach((p, pi) => partners[pi].forEach((list, i) => {
    const a = ivOf[pi].get(i);
    for (const r of list) { const b = ivOf[r.p].get(r.i); if (a != null && b != null) parent[find(b)] = find(a); }
  }));

  // 3. knee ranges per path (back and top), merged when they overlap or would leave a tiny bone
  const ranges = paths.map(() => []);                      // {ba, bb, ta, tb, iv}
  for (let k = 0; k < ivs.length; k++) {
    const v = ivs[k];
    ranges[v.path].push({ ba: v.a - sb, bb: v.b + sb, ta: v.a - st, tb: v.b + st, iv: k });
  }
  paths.forEach((p, pi) => {
    const n = p.pts.length;
    let R = ranges[pi].sort((x, y) => x.ta - y.ta);
    const merged = [];
    for (const r of R) {
      const last = merged[merged.length - 1];
      if (last && r.ba <= last.bb + minGap) {                // backs nearly touch: one knee
        last.ba = Math.min(last.ba, r.ba); last.bb = Math.max(last.bb, r.bb);
        last.ta = Math.min(last.ta, r.ta); last.tb = Math.max(last.tb, r.tb);
        parent[find(r.iv)] = find(last.iv);
      } else merged.push({ ...r });
    }
    if (p.cyclic && merged.length > 1) {
      const f = merged[0], l = merged[merged.length - 1];
      if (f.ba + n <= l.bb + minGap) { l.ba = Math.min(l.ba, f.ba + n); l.bb = Math.max(l.bb, f.bb + n); l.ta = Math.min(l.ta, f.ta + n); l.tb = Math.max(l.tb, f.tb + n); parent[find(f.iv)] = find(l.iv); merged.shift(); }
    }
    if (!p.cyclic) for (const r of merged) {
      // never leave a short stub of tube beyond a knee: let the knee take the path end
      if (r.ba < minBone) r.ba = 0;
      if (r.ta < minBone) r.ta = 0;
      if (r.bb > n - 1 - minBone) r.bb = n - 1;
      if (r.tb > n - 1 - minBone) r.tb = n - 1;
      r.ba = Math.max(0, r.ba); r.ta = Math.max(0, r.ta); r.bb = Math.min(n - 1, r.bb); r.tb = Math.min(n - 1, r.tb);
    }
    // neighbouring knees whose tops would overlap: cut the top halfway along the short bone between them
    for (let k = 0; k + 1 < merged.length; k++) {
      const A = merged[k], B = merged[k + 1];
      if (A.tb >= B.ta) { const mid = Math.round((A.bb + B.ba) / 2); A.tb = mid; B.ta = mid; }
    }
    if (p.cyclic && merged.length > 1) {
      const A = merged[merged.length - 1], B = merged[0];
      if (A.tb >= B.ta + n) { const mid = Math.round((A.bb + B.ba + n) / 2); A.tb = mid; B.ta = mid - n; }
    }
    // a top span too short to be its own piece: the knee tops meet instead
    const minTop = Math.ceil(12 / step);
    for (let k = 0; k + 1 < merged.length; k++) { const A = merged[k], B = merged[k + 1]; if (B.ta - A.tb < minTop) { const m = Math.round((A.tb + B.ta) / 2); A.tb = m; B.ta = m; } }
    if (!p.cyclic && merged.length) {
      if (merged[0].ta < minTop) merged[0].ta = 0;
      if (n - 1 - merged[merged.length - 1].tb < minTop) merged[merged.length - 1].tb = n - 1;
    }
    // a loop that is all knee
    if (p.cyclic && merged.length === 1 && merged[0].tb - merged[0].ta >= n - minBone) merged[0].whole = true;
    ranges[pi] = merged;
  });

  // 4. pieces: knees + evenly cut bones between them; top bone cuts sit midway between back cuts
  const pieces = [];
  const range = (a, b, n, cyclic) => { const r = []; for (let i = a; i <= b; i++) r.push(cyclic ? ((i % n) + n) % n : i); return r; };
  paths.forEach((p, pi) => {
    const n = p.pts.length, R = ranges[pi];
    const lit = p.lit ? p.lit[0] : true, top = lit ? 'lens' : 'lid';
    if (!R.length) return;                                  // no contacts: cut normally below
    const add = (part, a, b, node) => {
      if (b - a < 1) return;
      // every tube end gets its end wall (back) and end cap (lens/lid). Where the end sits inside another
      // channel, that channel's hollow carves the wall away exactly where the two insides overlap, so the
      // passage is as wide as the overlap and everything else stays sealed (a lens ending on a dark rail
      // keeps just its dome cap, because the rail carves the cap below the wall top)
      pieces.push({ path: pi, part, idx: range(a, b, n, p.cyclic), node,
        capStart: !p.cyclic && a === 0, capEnd: !p.cyclic && b === n - 1 });
    };
    if (R.length === 1 && R[0].whole) {
      pieces.push({ path: pi, part: 'back', idx: range(0, n - 1, n, true), node: find(R[0].iv), ring: true });
      pieces.push({ path: pi, part: top, idx: range(0, n - 1, n, true), node: find(R[0].iv), ring: true });
      return;
    }
    // spans between knees (open: from 0 / to n-1; loop: from the last knee round to the first)
    const spans = [];
    if (p.cyclic) for (let k = 0; k < R.length; k++) spans.push([R[k], R[(k + 1) % R.length], k === R.length - 1 ? n : 0]);
    else {
      spans.push([null, R[0], 0]);
      for (let k = 0; k < R.length - 1; k++) spans.push([R[k], R[k + 1], 0]);
      spans.push([R[R.length - 1], null, 0]);
    }
    for (const r of R) { add('back', r.ba, r.bb, find(r.iv)); add(top, r.ta, r.tb, find(r.iv)); }
    for (const [A, B, wrap] of spans) {
      const bs = A ? A.bb : 0, be = B ? B.ba + wrap : n - 1;
      const ts = A ? A.tb : 0, te = B ? B.ta + wrap : n - 1;
      if (be - bs < 1) continue;
      const nseg = Math.max(1, Math.ceil((be - bs) / L));
      const cuts = [];
      for (let k = 0; k <= nseg; k++) cuts.push(Math.round(bs + (be - bs) * k / nseg));
      for (let k = 0; k < nseg; k++) add('back', cuts[k], cuts[k + 1], null);
      // tops: as FEW pieces as possible. Each runs up to the section length, and a cut only lands at least
      // 25 mm from every back seam (the knee seams at the span ends too), so every top bridges the seams
      // under it. Cutting each back segment's top in the middle gave one more lens than backs, even where a
      // single lens would do (Adam, 2026-12-18).
      const minSeg = Math.ceil(12 / step), off = Math.ceil(25 / step);
      const seams = [bs, ...cuts.slice(1, -1), be];
      const clear = i => seams.every(c => Math.abs(i - c) >= off);
      const tc = [ts];
      while (te - tc[tc.length - 1] > L) {
        const from = tc[tc.length - 1];
        let c = -1;
        for (let i = Math.min(te - minSeg, from + L); i > from + minSeg; i--) if (clear(i)) { c = i; break; }
        if (c < 0) c = Math.min(te - minSeg, from + L);
        if (c <= from) break;
        tc.push(c);
      }
      tc.push(te);
      for (let k = 0; k < tc.length - 1; k++) add(top, tc[k], tc[k + 1], null);
    }
  });
  // bones that are still too big for the bed get split
  const out = [];
  const byPath = new Map();
  for (const pc of pieces) {
    if (pc.node != null) { out.push(pc); continue; }
    const fixed = fitBed([pc], paths[pc.path].pts, W, bed);
    out.push(...fixed.map(f => ({ ...pc, ...f })));
  }
  // paths without any contact: the normal cutter
  const loose = paths.map((p, pi) => (ranges[pi].length ? null : pi)).filter(x => x != null);
  const plain = buildSections(loose.map(pi => paths[pi]), prof, { sectionLen, bed }).map(s => ({ ...s, path: loose[s.path] }));

  // 5. sweep everything; then carve and fuse each knee
  const swept = out.map(pc => ({ ...pc, mesh: sweepPiece(paths[pc.path], pc, prof, pc.part) }));
  const count = {};
  for (const s of [...swept, ...plain]) if (s.node == null) { const key = `${s.path}:${s.part}`; s.k = count[key] = (count[key] ?? -1) + 1; }
  const knees = new Map();
  for (const s of swept) if (s.node != null) { if (!knees.has(s.node)) knees.set(s.node, []); knees.get(s.node).push(s); }
  const result = [...swept.filter(s => s.node == null), ...plain];
  let failed = 0, kneeNo = 0, tooBig = 0;
  const c = prof.cut;
  const kneeIds = [...knees.keys()].sort((a, b) => {
    const ma = Math.min(...knees.get(a).map(s => paths[s.path].pts[s.idx[0]][0])), mb = Math.min(...knees.get(b).map(s => paths[s.path].pts[s.idx[0]][0]));
    return ma - mb;
  });
  const fits = f => (f.w <= bed[0] && f.h <= bed[1]) || (f.w <= bed[1] && f.h <= bed[0]);
  const footOf = mesh => { const pts = []; for (let i = 0; i < mesh.pos.length; i += 3) pts.push([mesh.pos[i], mesh.pos[i + 1]]); return footprint(pts, 0); };
  // slice a solid that is too big for the bed, halving until every part fits. Cuts are made SQUARE
  // ACROSS A TUBE (perpendicular to one member's path, like a bone joint), choosing the spot that crosses
  // the fewest other channels, leaves the fewest separate bits and gives the most even halves.
  // Returns the parts and the planes used ([nx, ny, offset]).
  let bag = null;                                           // manifold objects to free after each knee part
  const slice = (solid, runs, depth = 0) => {
    const mesh = toMesh(solid), f = footOf(mesh);
    if (fits(f) || depth > 6) return { parts: [solid], planes: [] };
    const bb = solid.boundingBox();
    const inBox = q => q[0] > bb.min[0] && q[0] < bb.max[0] && q[1] > bb.min[1] && q[1] < bb.max[1];
    const cands = [];
    for (const run of runs) {
      const P = paths[run.path].pts, n = P.length;
      for (let k = 2; k < run.idx.length - 2; k += 3) {
        const i = run.idx[k], q = P[i];
        if (!inBox(q)) continue;
        const a2 = P[run.idx[k - 2]], b2 = P[run.idx[k + 2]];
        let tx = b2[0] - a2[0], ty = b2[1] - a2[1]; const l = Math.hypot(tx, ty);
        if (!(l > 1e-6)) continue;                            // repeated samples: no direction, no plane
        tx /= l; ty /= l;
        cands.push({ nx: tx, ny: ty, off: tx * q[0] + ty * q[1] });
      }
    }
    // how many channels does a plane cut (consecutive samples on both sides, inside this solid)?
    const crosses = c => runs.reduce((t, run) => {
      const P = paths[run.path].pts;
      for (let k = 1; k < run.idx.length; k++) {
        const u = P[run.idx[k - 1]], v = P[run.idx[k]];
        if (!inBox(u) && !inBox(v)) continue;
        if ((u[0] * c.nx + u[1] * c.ny - c.off) * (v[0] * c.nx + v[1] * c.ny - c.off) < 0) return t + 1;
      }
      return t;
    }, 0);
    // does the plane run ALONG a tube (within its outline for more than a width)? That slices the tube's
    // walls off lengthwise into slivers: never cut there
    // (a square cut keeps ~W/2 samples inside its band, a 40 deg crossing ~1.5 W; 3 widths of tube = 1.5 W samples)
    const R = W / 2 + 1, alongMax = Math.ceil(1.5 * W);
    const along = c => runs.some(run => {
      const P = paths[run.path].pts; let k0 = 0;
      for (const i of run.idx) {
        const q = P[i];
        if (inBox(q) && Math.abs(q[0] * c.nx + q[1] * c.ny - c.off) < R) { if (++k0 > alongMax) return true; } else k0 = 0;
      }
      return false;
    });
    // every candidate split is freed unless it wins: the wasm heap is never garbage collected, and a big
    // script knee tries a few hundred splits (Felix "Lauzon's Pub" ran manifold out of memory, 2026-12-17)
    const free = (...xs) => xs.forEach(x => x && x.delete && x.delete());
    const bitsOf = m => { const d = m.decompose(); const n = d.filter(x => x.volume() > 40).length; free(...d); return n; };
    let best = null;
    const curMax = Math.max(f.w, f.h);
    const step2 = Math.max(1, Math.floor(cands.length / 24));     // try up to ~24 spots
    for (let k = 0; k < cands.length; k += step2) {
      const c = cands[k];
      if (along(c)) continue;
      const [p, q] = solid.splitByPlane([c.nx, c.ny, 0], c.off);
      if (p.isEmpty() || q.isEmpty()) { free(p, q); continue; }
      const bits = bitsOf(p) + bitsOf(q);
      const fp = footOf(toMesh(p)), fq = footOf(toMesh(q));
      const size = Math.max(fp.w, fp.h, fq.w, fq.h);
      // a cut that only shaves a strip off the edge makes no progress (it was repeated until the depth limit,
      // leaving a 414 mm knee): it loses to any cut that takes at least 15% off the biggest dimension
      const score = bits * 1000 + crosses(c) * 300 + size + (size > curMax * 0.85 ? 5000 : 0);
      if (!best || score < best.score) { if (best) free(best.p, best.q); best = { score, c, p, q }; } else free(p, q);
    }
    if (!best) return { parts: [solid], planes: [] };
    if (bag) { bag.add(best.p); bag.add(best.q); }
    const A = slice(best.p, runs, depth + 1), B = slice(best.q, runs, depth + 1);
    return { parts: [...A.parts, ...B.parts], planes: [[best.c.nx, best.c.ny, best.c.off], ...A.planes, ...B.planes] };
  };
  const SHIFT = 30;                                         // top slices sit 30 mm from the back slices
  for (const id of kneeIds) {
    const members = knees.get(id);
    kneeNo++;
    let planes = [];
    for (const part of ['back', 'lens', 'lid']) {
      const own = members.filter(s => s.part === part);
      if (!own.length) continue;
      // every manifold object made for this part goes in the bag and is freed at the end: the wasm heap is
      // never garbage collected and the worker reuses it for every rebuild
      bag = new Set();
      const keep = x => { bag.add(x); return x; };
      const keepAll = xs => { xs.forEach(keep); return xs; };
      try {
        // one cutter per (stub, kind), built once and reused; a stub is only cut by stubs whose boxes overlap
        // its own (most stubs of a big knee never touch). A 34-stub script knee built ~1100 cutters at once
        // and ran the wasm heap out (2026-12-17).
        const box = m => { let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9; for (let i = 0; i < m.pos.length; i += 3) { x0 = Math.min(x0, m.pos[i]); x1 = Math.max(x1, m.pos[i]); y0 = Math.min(y0, m.pos[i + 1]); y1 = Math.max(y1, m.pos[i + 1]); } return [x0 - 1, y0 - 1, x1 + 1, y1 + 1]; };
        const boxes = new Map(members.map(M => [M, box(M.mesh)]));
        const overlap = (A, B) => { const a = boxes.get(A), b = boxes.get(B); return a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3]; };
        const kindFor = (X, Y) => {
          if (X.part === 'back') return Y.part === 'back' ? 'hostInside' : null;
          if (Y.part === 'back') return null;
          if (X.part === 'lens') return Y.part === 'lens' ? 'lensInside' : 'skirtBand';
          return Y.part === 'lens' ? 'lensRoom' : 'skirtBand';
        };
        const cutters = new Map();
        const cutFor = (X, Y) => {
          const kind = kindFor(X, Y);
          if (!kind) return null;
          const key = members.indexOf(Y) + ':' + kind;
          if (!cutters.has(key)) cutters.set(key, keep(sweepRun(paths[Y.path], Y.idx, c[kind])));
          return cutters.get(key);
        };
        const del = x => { if (x && !bag.has(x)) try { x.delete(); } catch (_) {} };
        const parts = own.map(X => {
          // every OTHER stub cuts this one, including another stretch of the same stroke where a letter
          // touches itself (the bowl of an a closing onto its stem): otherwise a wall stays across the channel
          const cuts = members.filter(Y => Y !== X && overlap(X, Y)).map(Y => cutFor(X, Y)).filter(Boolean);
          const solid = toSolid(X.mesh);
          if (!cuts.length) return keep(solid);
          const u = cuts.length === 1 ? cuts[0] : mf.Manifold.union(cuts);
          const out = keep(solid.subtract(u));
          del(solid); if (u !== cuts[0] || cuts.length > 1) del(u);
          return out;
        });
        let solid = parts.length === 1 ? parts[0] : keep(mf.Manifold.union(parts));
        if (parts.length > 1) parts.forEach(p => { bag.delete(p); p.delete(); });
        const comps = keepAll(solid.decompose());
        // drop only true specks (under 40 mm3). A relative limit (3% of the biggest body) deleted a real 5 mm
        // strip of rail lid beside a lens running along the rail, leaving a hole in the top (2026-12-17)
        if (comps.length > 1) { const v = comps.map(x => x.volume()); solid = keep(mf.Manifold.union(comps.filter((x, k) => v[k] > 40))); }
        // too big for the bed: slice it. The back sets the planes; tops use the same planes shifted,
        // so a top piece still bridges every back seam
        let bodies;
        if (part === 'back') { const r = slice(solid, own); bodies = r.planes.length ? keepAll(r.parts.flatMap(b => b.decompose())) : r.parts; planes = r.planes; }
        else {
          // the losing try and every intermediate are freed at once: with many planes the bag would grow
          // with every trial and run the wasm heap out (21-stub script knee, 2026-12-17)
          let cur = [solid];
          for (const [nx, ny, off] of planes) {
            const tries = [SHIFT, -SHIFT].map(sh => {
              const all = cur.flatMap(b => b.splitByPlane([nx, ny, 0], off + sh));
              const ok = all.filter(b => !b.isEmpty() && b.volume() > 40);
              all.filter(b => !ok.includes(b)).forEach(b => b.delete());
              return ok;
            });
            const count = list => list.reduce((t, b) => { const d = b.decompose(); const n = d.length; d.forEach(x => x.delete()); return t + n; }, 0);
            const pick = count(tries[0]) <= count(tries[1]) ? 0 : 1;
            tries[1 - pick].forEach(del);
            cur.forEach(del);
            cur = tries[pick];
          }
          keepAll(cur);
          bodies = keepAll(cur.flatMap(b => slice(b, own).parts).flatMap(b => b.decompose()));
        }
        bodies = bodies.filter(b => b.volume() > 40);
        bodies.forEach((body, bi) => {
          const mesh = dropSpecks(toMesh(body));
          const foot = footOf(mesh);
          if (!fits(foot)) tooBig++;
          const suffix = bodies.length > 1 ? String.fromCharCode(97 + bi) : '';
          result.push({ ...own[0], mesh, foot, knee: kneeNo, kneeName: `J${String(kneeNo).padStart(2, '0')}`, suffix, stubs: own.length, runs: own.map(x => ({ path: x.path, idx: x.idx })) });
        });
      } catch (e) {
        if (globalThis.process?.env?.KNEEDBG) console.error('knee', kneeNo, part, 'failed:', e.message, 'stubs', own.length);
        failed++;
        for (const X of own) result.push({ ...X, node: null, k: 900 + result.length, foot: footOf(X.mesh) });
      } finally {
        for (const x of bag) try { x.delete(); } catch (_) { /* already freed */ }
        bag = null;
      }
    }
  }
  return { sections: result, knees: kneeNo, failed, tooBig };
}
