// node helpers/leak_check.mjs "Text" FontId          (env J=bottom|nearest, H, T, VOX=0.4, KNEE=3, V=1, DRAW=strokes.json)
// Real light-leak test, by flood fill. Around every knee: all exported pieces (backs, lenses, lids) are
// put together and sliced into a voxel grid (VOX mm). Tubes leaving the box are plugged with their full
// outline. Air is flooded from seeds inside every channel; if the flood reaches the box wall, light gets
// out, and the last stretch of the route it took is printed (that is where the hole is).
import fs from 'fs';
import { loadManifold, toSolid, sweepRun, manifold } from '../app/js/solid.js';
await loadManifold(new URL('../app/vendor/manifold/manifold.js', import.meta.url).href);
const { buildSign } = await import('../app/js/build.js');
const [text = 'Hello', id = 'HersheySans1'] = process.argv.slice(2);
const { parseSVGFont } = await import('../app/js/font.js');
const { glyphs, capH } = parseSVGFont(fs.readFileSync(new URL(`../app/fonts/${id}.svg`, import.meta.url), 'utf8'));   // the app's own parser
const S = { text: text.replace(/\\n/g, '\n'), height: +(process.env.H || 250), tracking: 0, lineSpacing: 1, tube: +(process.env.T || 20), clearance: 0.15, cornerR: 15, smooth: 6, gapClear: 3, sectionLen: 180, bedX: 256, bedY: 256, connect: true, joinMode: process.env.J || 'bottom', letters: 'whole', drawing: process.env.DRAW ? JSON.parse(fs.readFileSync(process.env.DRAW, 'utf8')) : [] };
const r = buildSign({ glyphs, capH }, S);
const mf = manifold(), prof = r.prof, P = r.paths, R = prof.R, J = prof.J;
// pieces become solids only around the knee being checked (and are freed after): keeping every piece of a
// big sign as a solid ran the wasm heap out
const bbox = r.sections.map(s => { let a = [1e9, 1e9], b = [-1e9, -1e9]; for (let i = 0; i < s.mesh.pos.length; i += 3) { a = [Math.min(a[0], s.mesh.pos[i]), Math.min(a[1], s.mesh.pos[i + 1])]; b = [Math.max(b[0], s.mesh.pos[i]), Math.max(b[1], s.mesh.pos[i + 1])]; } return { a, b }; });
const hullPoly = { poly: [[-(R + 0.6), -1], [R + 0.6, -1], [R + 0.6, J + R + 1], [-(R + 0.6), J + R + 1]] };
const h = +(process.env.VOX || 0.4);
const only = process.env.KNEE ? +process.env.KNEE : null;
const knees = [...new Set(r.sections.filter(s => s.knee).map(s => s.knee))].filter(k => only == null || k === only);
let leaks = 0;
for (const k of knees) {
  const parts = r.sections.filter(s => s.knee === k);
  let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
  for (const s of parts) for (let i = 0; i < s.mesh.pos.length; i += 3) { x0 = Math.min(x0, s.mesh.pos[i]); x1 = Math.max(x1, s.mesh.pos[i]); y0 = Math.min(y0, s.mesh.pos[i + 1]); y1 = Math.max(y1, s.mesh.pos[i + 1]); }
  x0 -= 4; x1 += 4; y0 -= 4; y1 += 4; const z0 = -1, z1 = J + R + 3;
  const box = mf.Manifold.cube([x1 - x0, y1 - y0, z1 - z0]).translate([x0, y0, z0]);
  const inner = mf.Manifold.cube([x1 - x0 - 2, y1 - y0 - 2, z1 - z0 + 4]).translate([x0 + 1, y0 + 1, z0 - 2]);
  const runs = [];
  P.forEach(p => {
    let cur = [];
    p.pts.forEach((q, i) => {
      const inb = q[0] > x0 - 30 && q[0] < x1 + 30 && q[1] > y0 - 30 && q[1] < y1 + 30;
      if (inb) cur.push(i); else if (cur.length) { if (cur.length > 1) runs.push({ p, idx: cur }); cur = []; }
    });
    if (cur.length > 1) runs.push({ p, idx: cur });
  });
  const plugs = runs.length ? mf.Manifold.union(runs.map(u => sweepRun(u.p, u.idx, hullPoly))).intersect(box).subtract(inner) : null;
  const near = r.sections.filter((s, i) => bbox[i].b[0] > x0 && bbox[i].a[0] < x1 && bbox[i].b[1] > y0 && bbox[i].a[1] < y1).map(s => toSolid(s.mesh));
  // close clearances under ~0.4 mm (snap fit) with a cheap dilation: each piece nudged 0.2 mm along each axis
  const D = +(process.env.DILATE ?? 0.2);
  const dil = m => D ? mf.Manifold.union([m, ...[[D, 0, 0], [-D, 0, 0], [0, D, 0], [0, -D, 0], [0, 0, D], [0, 0, -D]].map(t => m.translate(t))]) : m;
  // every temporary is freed (the wasm heap is never garbage collected; big knees ran it out)
  const tmp = [box, inner, ...near];
  const T = x => (tmp.push(x), x);
  const dil2 = m => { if (!D) return m; const ms = [m, ...[[D, 0, 0], [-D, 0, 0], [0, D, 0], [0, -D, 0], [0, 0, D], [0, 0, -D]].map(t => T(m.translate(t)))]; return T(mf.Manifold.union(ms)); };
  const pieces = near.map(m => dil2(T(m.intersect(box))));
  let solid = T(T(mf.Manifold.union(pieces)).intersect(box));
  if (plugs) { tmp.push(plugs); solid = T(solid.add(plugs)); }
  const nx = Math.ceil((x1 - x0) / h), ny = Math.ceil((y1 - y0) / h), nz = Math.ceil((z1 - z0) / h);
  const occ = new Uint8Array(nx * ny * nz);
  for (let kz = 0; kz < nz; kz++) {
    const polys = solid.slice(z0 + (kz + 0.5) * h).toPolygons();
    for (let j = 0; j < ny; j++) {
      const y = y0 + (j + 0.5) * h, xs = [];
      for (const p of polys) for (let a = 0; a < p.length; a++) { const A = p[a], B = p[(a + 1) % p.length]; if ((A[1] > y) !== (B[1] > y)) xs.push(A[0] + (y - A[1]) / (B[1] - A[1]) * (B[0] - A[0])); }
      xs.sort((a, b) => a - b);
      for (let s = 0; s + 1 < xs.length; s += 2) {
        const i0 = Math.max(0, Math.ceil((xs[s] - x0) / h - 0.5)), i1 = Math.min(nx - 1, Math.floor((xs[s + 1] - x0) / h - 0.5));
        for (let i = i0; i <= i1; i++) occ[(kz * ny + j) * nx + i] = 1;
      }
    }
  }
  for (const x of tmp) try { x.delete(); } catch (_) {}
  const at = (i, j, kz) => (kz * ny + j) * nx + i;
  const pt = c => { const i = c % nx, j = Math.floor(c / nx) % ny, kz = Math.floor(c / (nx * ny)); return [x0 + (i + 0.5) * h, y0 + (j + 0.5) * h, z0 + (kz + 0.5) * h]; };
  const prev = new Int32Array(nx * ny * nz).fill(-1), q = [];
  for (const u of runs) for (const i of u.idx) {
    // seeds well inside the channel: not on or near a tube end (the end face is outside)
    if (!u.p.cyclic && (i < 4 || i > u.p.pts.length - 5)) continue;
    const [x, y] = u.p.pts[i];
    if (x < x0 + 3 || x > x1 - 3 || y < y0 + 3 || y > y1 - 3) continue;
    const c = at(Math.floor((x - x0) / h), Math.floor((y - y0) / h), Math.floor((5 - z0) / h));
    if (!occ[c] && prev[c] < 0) { prev[c] = c; q.push(c); }
  }
  let hit = -1;
  for (let qi = 0; qi < q.length && hit < 0; qi++) {
    const c = q[qi], i = c % nx, j = Math.floor(c / nx) % ny, kz = Math.floor(c / (nx * ny));
    for (const [di, dj, dk] of [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]]) {
      const a = i + di, b = j + dj, d = kz + dk;
      if (a < 0 || b < 0 || d < 0 || a >= nx || b >= ny || d >= nz) { hit = c; break; }
      const n = at(a, b, d);
      if (occ[n] || prev[n] >= 0) continue;
      prev[n] = c; q.push(n);
    }
  }
  const name = `J${String(k).padStart(2, '0')}`;
  if (hit < 0) { if (process.env.V) console.log(`${name}: sealed`); continue; }
  leaks++;
  const route = []; let c = hit;
  while (prev[c] !== c) { route.push(c); c = prev[c]; }
  route.push(c); route.reverse();
  // where does the route leave every tube's outline? (distance to the nearest centre-line > R, or above the top)
  const outside = ([x, y, z]) => {
    let dmin = 1e9;
    for (const u of runs) for (const i of u.idx) { const q = u.p.pts[i]; const d = Math.hypot(q[0] - x, q[1] - y); if (d < dmin) dmin = d; }
    return dmin > R + 0.3 || z < 0 || z > J + R + 0.3;
  };
  let cross = route.findIndex(c => outside(pt(c)));
  if (cross < 0) cross = route.length - 1;
  const show = route.slice(Math.max(0, cross - (+process.env.BACK || 12)), cross + 3).filter((_, n) => n % (+process.env.EVERY || 1) === 0).map(pt).map(v => v.map(x => x.toFixed(1)).join(',')).join(' -> ');
  const tail = `escapes at ${pt(route[cross]).map(x => x.toFixed(1)).join(',')}  (route: ${show})`;
  console.log(`LEAK at knee ${name}: ...${tail}`);
}
console.log(`${text} / ${id} / ${S.joinMode}: ${knees.length} knees checked at ${h} mm, ${leaks} leak(s)`);
