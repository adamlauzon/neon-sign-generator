// node helpers/gap_check.mjs "Text" FontId [part]
// Builds the IDEAL merged channel network for the whole sign and compares it with the union of the
// exported pieces laid back in place. Missing material = a gap (light leak); extra = overlap.
import fs from 'fs';
import { loadManifold, toSolid, sweepRun, manifold } from '../app/js/solid.js';
await loadManifold(new URL('../app/vendor/manifold/manifold.js', import.meta.url).href);
const { buildSign } = await import('../app/js/build.js');
const { sweepPiece } = await import('../app/js/geometry.js');
const [text = 'Hello', id = 'HersheySans1', part = 'back'] = process.argv.slice(2);
const svg = fs.readFileSync(new URL(`../app/fonts/${id}.svg`, import.meta.url), 'utf8');
const dec = u => u.replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16))).replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'");
const glyphs = new Map();
for (const m of svg.matchAll(/<glyph([^>]*)\/>/g)) { const a = m[1], u = /unicode="([^"]*)"/.exec(a), adv = /horiz-adv-x="([^"]*)"/.exec(a), d = /\sd="([^"]*)"/.exec(a); if (!u) continue; const st = []; let cur; const tok = (d ? d[1] : '').match(/[ML]|-?\d*\.?\d+(?:e-?\d+)?/g) || []; let cmd = 'M'; for (let i = 0; i < tok.length;) { if (/[ML]/.test(tok[i])) { cmd = tok[i++]; continue; } const x = +tok[i++], y = +tok[i++]; if (cmd === 'M') { cur = [[x, y]]; st.push(cur); cmd = 'L'; } else cur.push([x, y]); } glyphs.set(dec(u[1]), { adv: adv ? +adv[1] : 500, strokes: st.filter(s => s.length > 1) }); }
let capH = 0; for (const s of glyphs.get('H').strokes) for (const p of s) capH = Math.max(capH, p[1]);
const S = { text: text.replace(/\\n/g, '\n'), height: +(process.env.H || 250), tracking: 0, lineSpacing: 1, tube: +(process.env.T || 20), clearance: 0.15, cornerR: 15, smooth: 6, gapClear: 3, sectionLen: 180, bedX: 256, bedY: 256, connect: true, joinMode: process.env.J || 'bottom', letters: 'whole' };
const r = buildSign({ glyphs, capH }, S);
const mf = manifold();
const P = r.paths, prof = r.prof;
const want = part === 'back' ? ['back'] : part === 'top' ? ['lens', 'lid'] : [part];
// per knee: the ideal network built locally (short runs of every path near the knee, each minus the
// hollows of the others) compared with all exported pieces, inside a box around the knee
const knees = r.sections.filter(x => x.knee && want.includes(x.part));
const actualAll = mf.Manifold.union(r.sections.filter(x => want.includes(x.part)).map(x => toSolid(x.mesh)));
const bbox = m => { let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9; for (let i = 0; i < m.pos.length; i += 3) { x0 = Math.min(x0, m.pos[i]); x1 = Math.max(x1, m.pos[i]); y0 = Math.min(y0, m.pos[i + 1]); y1 = Math.max(y1, m.pos[i + 1]); } return [x0, x1, y0, y1]; };
let total = 0;
const seen = new Set();
for (const k of knees) {
  if (seen.has(k.knee)) continue; seen.add(k.knee);
  const [x0, x1, y0, y1] = r.sections.filter(x => x.knee === k.knee && want.includes(x.part)).map(x => bbox(x.mesh)).reduce((a, b) => [Math.min(a[0], b[0]), Math.max(a[1], b[1]), Math.min(a[2], b[2]), Math.max(a[3], b[3])]);
  const m = 25, M = 60;
  const box = mf.Manifold.cube([x1 - x0 + 2 * m, y1 - y0 + 2 * m, 60]).translate([x0 - m, y0 - m, -5]);
  const runs = [];
  P.forEach((p, pi) => {
    const idx = [];
    p.pts.forEach((q, i) => { if (q[0] > x0 - M && q[0] < x1 + M && q[1] > y0 - M && q[1] < y1 + M) idx.push(i); });
    if (idx.length < 2) return;
    // split into contiguous runs
    let cur = [idx[0]];
    for (const i of idx.slice(1)) { if (i === cur[cur.length - 1] + 1) cur.push(i); else { runs.push({ p, pi, idx: cur }); cur = [i]; } }
    runs.push({ p, pi, idx: cur });
  });
  const solids = runs.filter(u => u.idx.length > 1).map(u => {
    const kind = part === 'back' ? 'back' : (u.p.lit && u.p.lit[0] ? 'lens' : 'lid');
    const n = u.p.pts.length;
    const s0 = u.idx[0] === 0, s1 = u.idx[u.idx.length - 1] === n - 1;
    return { u, kind, solid: toSolid(sweepPiece(u.p, { idx: u.idx, capStart: !u.p.cyclic && s0, capEnd: !u.p.cyclic && s1 }, prof, kind)),
      hollow: sweepRun(u.p, u.idx, part === 'back' ? prof.cut.hostInside : (u.p.lit && u.p.lit[0] ? prof.cut.lensInside : prof.cut.skirtBand)),
      hull: sweepRun(u.p, u.idx, prof.cut.lensRoom) };
  });
  const ideal = mf.Manifold.union(solids.map((a, ai) => {
    // other runs cut this one, including another run of the same path (a letter touching itself);
    // two runs of one path that just continue each other are one run here, so only true self-contacts count
    const others = solids.filter((b, bi) => bi !== ai);
    let x = others.length ? a.solid.subtract(mf.Manifold.union(others.map(b => b.hollow))) : a.solid;
    if (part !== 'back' && a.kind === 'lid') { const lits = others.filter(b => b.kind === 'lens'); if (lits.length) x = x.subtract(mf.Manifold.union(lits.map(b => b.hull))); }
    return x;
  })).intersect(box);
  const act = actualAll.intersect(box);
  const miss = ideal.subtract(act).decompose().filter(c => c.volume() > 3);
  const extra = act.subtract(ideal).decompose().filter(c => c.volume() > 3);
  const mv = miss.reduce((t, c) => t + c.volume(), 0), ev = extra.reduce((t, c) => t + c.volume(), 0);
  total += mv;
  console.log(`knee J${String(k.knee).padStart(2, '0')}: missing ${mv.toFixed(0)} mm3 in ${miss.length}, extra ${ev.toFixed(0)} mm3 in ${extra.length}`);
  for (const c of extra.slice(0, 2)) { const b = c.boundingBox(); console.log(`   extra ${c.volume().toFixed(1)} mm3 at x ${b.min[0].toFixed(0)}..${b.max[0].toFixed(0)} y ${b.min[1].toFixed(0)}..${b.max[1].toFixed(0)} z ${b.min[2].toFixed(1)}..${b.max[2].toFixed(1)}`); }
  for (const c of miss.slice(0, 4)) { const b = c.boundingBox(); console.log(`   gap ${c.volume().toFixed(1)} mm3 at x ${b.min[0].toFixed(0)}..${b.max[0].toFixed(0)} y ${b.min[1].toFixed(0)}..${b.max[1].toFixed(0)} z ${b.min[2].toFixed(1)}..${b.max[2].toFixed(1)}`); }
}
console.log(`${text} / ${id} / ${part}: total missing ${total.toFixed(0)} mm3`);
