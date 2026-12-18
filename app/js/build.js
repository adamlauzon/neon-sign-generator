// Settings -> tube paths, printable sections and stats. No DOM, no three.js.
import { makeProfile } from './profile.js';
import { layout } from './font.js';
import { joinStrokes, filletCorners, spline, resample, smooth, cutCollisions, tightSpots, pathLength, relaxTightBends } from './paths.js';
import { buildSections, volume } from './geometry.js';
import { connectAll } from './connect.js';
import { planJunctions } from './junctions.js';
import { applyJunctions } from './solid.js';
import { baselineRails, snapEnds, markOpenEnds, extendMeetingEnds } from './network.js';
import { buildNodes } from './nodes.js';

export const STEP = 2.0;          // mm between samples along a tube
const PETG = 1.27;                // g/cm3

export function buildSign(font, s) {
  const prof = makeProfile({ width: s.tube, clearance: s.clearance, channel: s.channel });
  const W = prof.W;
  // the text's strokes plus anything drawn in the Draw view (already in sign mm)
  const drawn = (s.drawing || []).filter(t => t.length > 1).map(t => t.map(p => [+p[0], +p[1]]));
  const strokes = [...layout(font, s.text, { height: s.height, tracking: s.tracking, lineSpacing: s.lineSpacing }), ...drawn];
  let paths = joinStrokes(strokes, Math.max(1, s.height * 0.03));
  const usable = p => p.pts.length >= 3;
  paths = paths.map(p => filletCorners(p, s.cornerR)).filter(p => p.pts.length >= 2)
    .map(p => smooth(resample(spline(p, STEP), STEP), s.smooth)).filter(usable)
    .map(p => dotToDash(p, W)).filter(usable);
  const whole = (s.letters || 'whole') === 'whole';
  if (whole) return buildWhole(paths, prof, s);
  const cut = cutCollisions(paths, W, s.gapClear, Math.max(W * 1.2, 30));
  paths = cut.paths.map(p => resample(p, STEP)).filter(usable);           // even spacing again after trimming
  const tubesLit = paths.length;
  let connectors = 0, dropped = 0, junctions = [];
  const joinMode = s.joinMode || 'ends';
  if (s.connect && joinMode === 'ends') {
    const c = connectAll(paths, W, s.gapClear, STEP);
    paths = c.chains;
    connectors = c.connectors.length;
    dropped = c.dropped;
  } else if (s.connect) {
    const c = planJunctions(paths, W, s.gapClear, STEP, { mode: joinMode, shape: s.junction || 'T', lineGap: s.height * s.lineSpacing * 1.6 });
    paths = c.paths;
    connectors = c.connectors;
    junctions = c.junctions;
    dropped = c.dropped;
    // no section cut where a branch comes in
    const win = Math.ceil((2 * W) / STEP);
    for (const j of junctions) (paths[j.host].forbid ||= []).push({ at: j.k, win });
  }
  let sections = buildSections(paths, prof, { sectionLen: s.sectionLen, bed: [s.bedX - 4, s.bedY - 4] });

  // names: chain/tube (in reading order) + part + section number. B = back, L = lens, C = lid (cover)
  const order = paths.map((p, i) => [Math.round(-maxY(p) / (s.height * 0.6)), minX(p), i])
    .sort((a, b) => a[0] - b[0] || a[1] - b[1]).map(a => a[2]);
  const rank = new Map(order.map((pi, r) => [pi, r + 1]));
  const pad = n => String(n).padStart(2, '0');
  const letter = { back: 'B', lens: 'L', lid: 'C' };
  const chainName = pi => paths.length === 1 ? '' : (s.connect && paths.length <= 26 ? String.fromCharCode(64 + rank.get(pi)) : `T${pad(rank.get(pi))}`) + '-';
  for (const sec of sections) sec.name = `${chainName(sec.path)}${letter[sec.part]}${pad(sec.k + 1)}`;
  // carve the T/Y junctions open; back pieces that meet at a junction print as one ("B03+B11")
  const jr = applyJunctions(paths, sections, junctions, prof, STEP, [s.bedX - 4, s.bedY - 4]);
  sections = jr.sections;
  for (const sec of sections) if (sec.members) sec.name = sec.members.join('+');

  return finish(paths, sections, prof, s, { tubesLit, connectors, dropped, junctions: junctions.length, jFailed: jr.failed, butts: jr.butts.length, gaps: cut.gaps,
    groups: junctions.length ? countGroups(paths, junctions) : paths.length });
}

// whole letters: strokes merge where they touch or cross; optional rail / nearest links make one piece
function buildWhole(paths, prof, s) {
  const W = prof.W;
  // no bend tighter than the tube allows (half a width + 2 mm), or the inner wall folds over itself
  paths = paths.map(p => relaxTightBends(p, W / 2 + 2, STEP)).map(p => ({ ...p, ...resample(p, STEP) }));
  paths = snapEnds(paths, W, STEP).map(p => resample(p, STEP)).filter(p => p.pts.length >= 3)
    .map(p => ({ ...p, lit: p.pts.map(() => true) }));
  const tubesLit = paths.length;
  let connectors = 0;
  if (s.connect) {
    const extra = (s.joinMode || 'bottom') === 'bottom'
      ? baselineRails(paths, W, STEP, s.height * s.lineSpacing * 1.6, s.text.trim() ? s.height : undefined)
      : nearestLinks(paths, W, STEP);
    connectors = extra.length;
    paths = [...paths, ...extra];
    // letters that stop just above the rail get extended onto it too
    paths = snapEnds(paths, W, STEP).map(p => { const r = resample(p, STEP); return { ...p, ...r, lit: r.pts.map(() => p.lit ? p.lit[0] : true) }; })
      .filter(p => p.pts.length >= 3);
  }
  // a tube that ends inside another channel's hollow is left OPEN there (light and wires pass);
  // every other end keeps its end wall (sealed)
  paths = extendMeetingEnds(paths, W, STEP);
  markOpenEnds(paths, prof);
  // every place where channels meet becomes a knee piece with stubs; the runs between are bones
  const nb = buildNodes(paths, prof, { sectionLen: s.sectionLen, bed: [s.bedX - 4, s.bedY - 4] }, STEP);
  let sections = nb.sections;
  nameSections(paths, sections, s);
  const letter = { back: 'B', lens: 'L', lid: 'C' };
  for (const sec of sections) if (sec.kneeName) sec.name = `${sec.kneeName}-${letter[sec.part]}${sec.suffix || ''}`;
  return finish(paths, sections, prof, s, { tubesLit, connectors, dropped: 0, junctions: 0, jFailed: nb.failed, butts: 0, knees: nb.knees, gaps: 0,
    groups: components(paths, W).count, whole: true });
}

// channels that touch form one part; count them
function components(paths, W) {
  const parent = paths.map((_, i) => i);
  const find = i => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  for (let a = 0; a < paths.length; a++) for (let b = a + 1; b < paths.length; b++) {
    if (find(a) === find(b)) continue;
    const A = paths[a].pts, B = paths[b].pts;
    outer: for (let i = 0; i < A.length; i += 2) for (let j = 0; j < B.length; j += 2)
      if (Math.hypot(A[i][0] - B[j][0], A[i][1] - B[j][1]) < W + 0.5) { parent[find(b)] = find(a); break outer; }
  }
  return { count: new Set(paths.map((_, i) => find(i))).size, find };
}

// "nearest points" for whole letters: straight dark links between the closest points of parts
function nearestLinks(paths, W, step) {
  const out = [];
  let comp = components(paths, W);
  for (let guard = 0; guard < paths.length && comp.count > 1; guard++) {
    // closest pair of samples between two different parts whose straight link clears everything else
    let best = null;
    for (let a = 0; a < paths.length; a++) for (let b = 0; b < paths.length; b++) {
      if (comp.find(a) === comp.find(b) || a >= b) continue;
      const A = paths[a].pts, B = paths[b].pts;
      for (let i = 0; i < A.length; i += 3) for (let j = 0; j < B.length; j += 3) {
        const d = Math.hypot(A[i][0] - B[j][0], A[i][1] - B[j][1]);
        if (best && d >= best.d) continue;
        // the link may only touch its own two ends
        const p = A[i], q = B[j];
        let ok = true;
        for (let c = 0; c < paths.length && ok; c++) {
          if (c === a || c === b) continue;
          for (const r of paths[c].pts) {
            const t = Math.max(0, Math.min(1, ((r[0] - p[0]) * (q[0] - p[0]) + (r[1] - p[1]) * (q[1] - p[1])) / (d * d || 1)));
            if (Math.hypot(r[0] - p[0] - t * (q[0] - p[0]), r[1] - p[1] - t * (q[1] - p[1])) < W + 1) { ok = false; break; }
          }
        }
        if (ok) best = { d, p, q };
      }
    }
    if (!best) break;
    const k = Math.max(2, Math.round(best.d / step)), pts = [];
    for (let s = 0; s <= k; s++) pts.push([best.p[0] + (best.q[0] - best.p[0]) * s / k, best.p[1] + (best.q[1] - best.p[1]) * s / k]);
    const link = { pts, cyclic: false, step, lit: pts.map(() => false) };
    out.push(link);
    paths = [...paths, link];
    comp = components(paths, W);
  }
  return out;
}

function nameSections(paths, sections, s) {
  const order = paths.map((p, i) => [Math.round(-maxY(p) / (s.height * 0.6)), minX(p), i])
    .sort((a, b) => a[0] - b[0] || a[1] - b[1]).map(a => a[2]);
  const rank = new Map(order.map((pi, r) => [pi, r + 1]));
  const pad = n => String(n).padStart(2, '0');
  const letter = { back: 'B', lens: 'L', lid: 'C' };
  const chainName = pi => paths.length === 1 ? '' : (paths.length <= 26 ? String.fromCharCode(64 + rank.get(pi)) : `T${pad(rank.get(pi))}`) + '-';
  for (const sec of sections) sec.name = `${chainName(sec.path)}${letter[sec.part]}${pad(sec.k + 1)}`;
  return rank;
}

// a closed loop smaller than the tube (an i-dot drawn as a tiny circle) would sweep into a ring with a hole
// straight through its floor: it becomes a short straight dash (capped at both ends) at the dot's centre
function dotToDash(p, W) {
  if (!p.cyclic) return p;
  const xs = p.pts.map(q => q[0]), ys = p.pts.map(q => q[1]);
  const w = Math.max(...xs) - Math.min(...xs), h = Math.max(...ys) - Math.min(...ys);
  if (Math.max(w, h) >= W) return p;
  const cx = (Math.max(...xs) + Math.min(...xs)) / 2, cy = (Math.max(...ys) + Math.min(...ys)) / 2;
  const half = Math.max(w / 2, 6 * STEP / 2);           // at least 6 steps: end caps need a few samples
  return resample({ pts: [[cx - half, cy], [cx + half, cy]], cyclic: false }, STEP);
}

function finish(paths, sections, prof, s, info) {
  const W = prof.W;
  const rank = new Map(paths.map((_, i) => [i, i + 1]));
  const spots = paths.flatMap(p => tightSpots(p, 4, W / 2 + 4));
  const tube = paths.reduce((t, p) => t + (p.lit ? p.lit.filter(Boolean).length * STEP : pathLength(p)), 0);
  const dark = paths.reduce((t, p) => t + (p.lit ? p.lit.filter(x => !x).length * STEP : 0), 0);
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of paths) for (const [x, y] of p.pts) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  const vol = { back: 0, lens: 0, lid: 0 };
  for (const sec of sections) vol[sec.part] += Math.abs(volume(sec.mesh));
  const tooBig = sections.filter(x => !((x.foot.w <= s.bedX && x.foot.h <= s.bedY) || (x.foot.w <= s.bedY && x.foot.h <= s.bedX))).length;
  return {
    prof, paths, sections, spots, rank,
    stats: {
      width: x1 - x0 + W, height: y1 - y0 + W, tube, dark, tubes: info.tubesLit, groups: info.groups, connectors: info.connectors,
      dropped: info.dropped, connect: !!s.connect, junctions: info.junctions, knees: info.knees || 0, jFailed: info.jFailed, butts: info.butts, whole: !!info.whole,
      backs: sections.filter(x => x.part === 'back').length,
      lenses: sections.filter(x => x.part === 'lens').length,
      lids: sections.filter(x => x.part === 'lid').length,
      gramsBack: (vol.back + vol.lid) / 1000 * PETG, gramsLens: vol.lens / 1000 * PETG,
      gaps: info.gaps, tight: spots.length, tooBig,
      center: [(x0 + x1) / 2, (y0 + y1) / 2],
    },
  };
}

function countGroups(paths, junctions) {
  const parent = paths.map((_, i) => i);
  const find = i => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  for (const j of junctions) parent[find(j.branch)] = find(j.host);
  return new Set(paths.map((_, i) => find(i))).size;
}

const maxY = p => Math.max(...p.pts.map(q => q[1]));
const minX = p => Math.min(...p.pts.map(q => q[0]));

// two straight 100 mm pieces with open ends, to test the snap fit
export function testPieces(s) {
  const prof = makeProfile({ width: s.tube, clearance: s.clearance, channel: s.channel });
  const pts = [];
  for (let x = 0; x <= 100; x += STEP) pts.push([x, 0]);
  const path = { pts, cyclic: false, step: STEP };
  return buildSections([path], prof, { sectionLen: 1000, bed: [1000, 1000] })
    .map(p => ({ ...p, name: `test_${p.part}_100mm` }));
}
