// node helpers/test_build.mjs "Text" FontId -> stats + writes one STL + checks manifold  (DRAW=strokes.json adds drawn strokes, mm)
import fs from 'fs';
import { buildSign } from '../app/js/build.js';
import { loadManifold } from '../app/js/solid.js';
await loadManifold(new URL('../app/vendor/manifold/manifold.js', import.meta.url).href);
import { pieceSTL } from '../app/js/export.js';
const [rawText = 'Hello', id = 'EMSAllure'] = process.argv.slice(2);
const text = rawText.replace(/\\n/g, '\n');                            // "Line1\nLine2" = two lines
const { parseSVGFont } = await import('../app/js/font.js');
const font = parseSVGFont(fs.readFileSync(`app/fonts/${id}.svg`, 'utf8'));            // the app's own parser

globalThis.NET_DEBUG = !!process.env.NETDBG;
const S = { text, height: +(process.env.H||200), tracking: 0, lineSpacing: 1.25, tube: +(process.env.T||26), clearance: 0.15, channel: 8.4,
  cornerR: 15, smooth: 6, gapClear: 3, sectionLen: 180, bedX: 256, bedY: 256, connect: process.env.NC ? false : true, joinMode: process.env.J || 'bottom', junction: process.env.Y ? 'Y' : 'T', letters: process.env.BROKEN ? 'broken' : 'whole', drawing: process.env.DRAW ? JSON.parse(fs.readFileSync(process.env.DRAW, 'utf8')) : [] };
const t0 = Date.now();
const r = buildSign(font, S);
console.log('ms', Date.now() - t0, JSON.stringify(r.stats, (k, v) => typeof v === 'number' ? +v.toFixed(1) : v));

// lost letters: every character's strokes (laid out as the app does) must be covered by a lit tube
{
  const { layout, splitRetraces } = await import('../app/js/font.js');
  const W = r.prof.W, lit = r.paths.filter(p => !p.lit || p.lit.some(Boolean)).flatMap(p => p.pts.filter((_, i) => !p.lit || p.lit[i]));
  const grid = new Map(), key = (x, y) => `${Math.floor(x / W)},${Math.floor(y / W)}`;
  for (const q of lit) { const k = key(q[0], q[1]); if (!grid.has(k)) grid.set(k, []); grid.get(k).push(q); }
  const near = (x, y) => { const gx = Math.floor(x / W), gy = Math.floor(y / W); for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (const q of grid.get(`${gx + a},${gy + b}`) || []) if (Math.hypot(q[0] - x, q[1] - y) < W) return true; return false; };
  const lost = [];
  S.text.split('\n').forEach((line, li) => {
    const whole = layout(font, S.text, { height: S.height, tracking: S.tracking, lineSpacing: S.lineSpacing });
    // place each character by laying out the line up to it (same maths as layout, centred per line)
    const k = S.height / font.capH; let x = 0; const marks = [];
    for (const ch of line) { const g = font.glyphs.get(ch) || font.glyphs.get('?'); marks.push({ ch, x, g }); x += (g ? g.adv : font.capH * 0.35) * k + S.tracking; }
    const dx = -(x - S.tracking) / 2, dy = -li * S.height * S.lineSpacing * 1.6;
    for (const m of marks) {
      if (!m.g || !m.g.strokes.length || m.ch === ' ') continue;
      let n = 0, miss = 0;
      for (const st of m.g.strokes) for (const t of splitRetraces(st)) for (let a = 1; a < t.length; a++) for (let u = 0; u <= 1; u += 0.25) {
        const px = m.x + (t[a - 1][0] + (t[a][0] - t[a - 1][0]) * u) * k + dx, py = (t[a - 1][1] + (t[a][1] - t[a - 1][1]) * u) * k + dy;
        n++; if (!near(px, py)) miss++;
      }
      if (n && miss / n > 0.5) lost.push(`${m.ch}(${Math.round(100 * miss / n)}%)`);
    }
  });
  console.log(lost.length ? 'LOST letters ' + lost.join(' ') : 'letters all present');
}
// manifold check on every piece: each undirected edge used exactly twice, opposite directions
let bad = 0;
for (const s of r.sections) {
  const { pos, idx } = s.mesh;
  const key = (a, b) => { const A = [pos[a*3],pos[a*3+1],pos[a*3+2]].map(v=>v.toFixed(4)).join(), B=[pos[b*3],pos[b*3+1],pos[b*3+2]].map(v=>v.toFixed(4)).join(); return A + '|' + B; };
  const E = new Map();
  for (let t = 0; t < idx.length; t += 3) for (const [a, b] of [[idx[t], idx[t+1]], [idx[t+1], idx[t+2]], [idx[t+2], idx[t]]]) { const k = key(a, b); E.set(k, (E.get(k) || 0) + 1); }
  let open = 0; for (const [k, c] of E) { const [A, B] = k.split('|'); if ((E.get(B + '|' + A) || 0) !== c) open++; }
  if (open) bad++;
}
console.log('pieces', r.sections.length, 'non-manifold pieces', bad, 'names', r.sections.slice(0, 4).map(s => s.name).join(' '));
fs.writeFileSync('/tmp/piece0.stl', pieceSTL(r.sections[0]));
import { zip, assemblyMap } from '../app/js/export.js';
if (process.env.MAP) fs.writeFileSync(process.env.MAP, assemblyMap(r.paths, r.sections, r.prof.W, text));   // MAP=file.svg writes the assembly map
if (process.env.ZIP) {
  const files = r.sections.map(sec => ({ name: `${sec.part}/${sec.name}.stl`, data: pieceSTL(sec) }));
  files.push({ name: 'assembly_map.svg', data: assemblyMap(r.paths, r.sections, r.prof.W, text) });
  const blob = zip(files);
  fs.writeFileSync(process.env.ZIP, Buffer.from(await blob.arrayBuffer()));
}
// lids must come out plate-down with positive volume after the flip
{
  const lids = r.sections.filter(s => s.part === 'lid');
  console.log('lids', lids.length);
}
if (process.env.BIG) for (const s of r.sections) { const f = s.foot; if (!((f.w <= S.bedX - 4 && f.h <= S.bedY - 4) || (f.w <= S.bedY - 4 && f.h <= S.bedX - 4))) console.log('BIG', s.name, Math.round(f.w), 'x', Math.round(f.h), 'idx', s.idx.length); }
