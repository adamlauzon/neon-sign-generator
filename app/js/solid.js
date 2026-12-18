// T / Y junctions with real booleans (manifold-3d).
// At each junction a branch channel plugs into the side of a host channel:
//   back:  (host back - branch hollow) U (branch back - host hollow), printed as ONE piece
//   tops:  host lens/lid loses its skirt where the branch comes in;
//          branch lid is trimmed to butt against the host's outside.
import { sweepSolid, normals, footprint } from './geometry.js';

let mf = null;
export const manifold = () => mf;
export async function loadManifold(url) {
  if (mf) return mf;
  const Module = (await import(url)).default;
  mf = await Module();
  mf.setup();
  return mf;
}

export const toSolid = ({ pos, idx }) => {
  const mesh = new mf.Mesh({ numProp: 3, vertProperties: pos, triVerts: idx });
  mesh.merge();
  return new mf.Manifold(mesh);
};
export const toMesh = solid => {
  const m = solid.getMesh();
  return { pos: Float32Array.from(m.vertProperties), idx: Uint32Array.from(m.triVerts) };
};

export function sweepRun(path, run, profile) {
  const pos = [], idx = [];
  sweepSolid(path.pts, normals(path.pts, path.cyclic), run, profile, pos, idx);
  return toSolid({ pos: new Float32Array(pos), idx: new Uint32Array(idx) });
}

// sample window around k on a path (wraps on loops, clamps on open paths)
function windowAt(path, k, w) {
  const n = path.pts.length, run = [];
  for (let i = k - w; i <= k + w; i++) {
    if (path.cyclic) run.push(((i % n) + n) % n);
    else if (i >= 0 && i < n) run.push(i);
  }
  return run;
}
function branchStart(path, end, m) {
  const n = path.pts.length, run = [];
  if (end === 0) for (let i = 0; i <= Math.min(n - 1, m); i++) run.push(i);
  else for (let i = Math.max(0, n - 1 - m); i <= n - 1; i++) run.push(i);
  return run;
}

export function applyJunctions(paths, sections, junctions, prof, step, bed = [1e9, 1e9]) {
  if (!junctions.length) return { sections, failed: 0, butts: [] };
  const W = prof.W;
  const win = Math.ceil((3 * W) / step);
  const cutters = sections.map(() => []);
  const parent = sections.map((_, i) => i);
  const find = i => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  const pieceWith = (path, part, i, preferInside) => {
    let best = -1;
    sections.forEach((s, si) => {
      if (s.path !== path || s.part !== part || !s.idx.includes(i)) return;
      const inside = s.idx[0] !== i && s.idx[s.idx.length - 1] !== i;
      if (best < 0 || (preferInside && inside)) best = si;
    });
    return best;
  };
  const tops = ['lens', 'lid'];
  const butts = [];
  for (const j of junctions) {
    const host = paths[j.host], br = paths[j.branch];
    const bn = br.pts.length, bi = j.end === 0 ? 0 : bn - 1;
    const hb = pieceWith(j.host, 'back', j.k, true), bb = pieceWith(j.branch, 'back', bi, false);
    if (hb < 0 || bb < 0) continue;
    const hostRun = windowAt(host, j.k, win), brRun = branchStart(br, j.end, win);
    cutters[hb].push(() => sweepRun(br, brRun, prof.cut.branchInside));
    // fuse host and branch into one printed piece if that still fits the bed;
    // otherwise the branch is trimmed to butt (glue) against the host's side
    const ra = find(hb), rb = find(bb);
    const pts = [];
    sections.forEach((s, si) => { const r = find(si); if (r === ra || r === rb) for (const i of s.idx) pts.push(paths[s.path].pts[i]); });
    const f = footprint(pts, W);
    if (ra !== rb && ((f.w <= bed[0] && f.h <= bed[1]) || (f.w <= bed[1] && f.h <= bed[0]))) {
      cutters[bb].push(() => sweepRun(host, hostRun, prof.cut.hostInside));
      parent[rb] = ra;
    } else {
      cutters[bb].push(() => sweepRun(host, hostRun, host.lit && host.lit[j.k] ? prof.cut.hullLit : prof.cut.hullDark));
      butts.push(sections[bb].name);
    }
    // tops
    let ht = -1, bt = -1;
    for (const part of tops) { if (ht < 0) ht = pieceWith(j.host, part, j.k, true); if (bt < 0) bt = pieceWith(j.branch, part, bi, false); }
    if (ht >= 0) cutters[ht].push(() => sweepRun(br, brRun, prof.cut.skirtBand));
    if (bt >= 0) cutters[bt].push(() => sweepRun(host, hostRun, host.lit && host.lit[j.k] ? prof.cut.hullLit : prof.cut.hullDark));
  }
  // build every touched piece, then fuse the back groups
  let failed = 0;
  const solidOf = new Map();
  sections.forEach((s, si) => {
    const inGroup = sections.some((_, sj) => sj !== si && find(sj) === find(si));
    if (!cutters[si].length && !inGroup) return;
    try {
      let solid = toSolid(s.mesh);
      if (cutters[si].length) solid = solid.subtract(mf.Manifold.union(cutters[si].map(f => f())));
      solidOf.set(si, solid);
    } catch (e) { failed++; }
  });
  const out = [];
  const done = new Set();
  sections.forEach((s, si) => {
    const root = find(si);
    const members = sections.map((_, sj) => sj).filter(sj => find(sj) === root);
    if (members.length === 1) {
      if (solidOf.has(si)) {
        const mesh = toMesh(solidOf.get(si));
        out.push({ ...s, mesh, foot: footOf(mesh) });
      } else out.push(s);
      return;
    }
    if (done.has(root)) return;
    done.add(root);
    try {
      const solid = mf.Manifold.union(members.map(m => solidOf.get(m)).filter(Boolean));
      const mesh = toMesh(solid);
      const head = sections[members[0]];
      out.push({ ...head, mesh, foot: footOf(mesh), junction: true, members: members.map(m => sections[m].name) });
    } catch (e) { failed++; for (const m of members) out.push(sections[m]); }
  });
  return { sections: out, failed, butts };
}

function footOf({ pos }) {
  const pts = [];
  for (let i = 0; i < pos.length; i += 3 * 4) pts.push([pos[i], pos[i + 1]]);
  return footprint(pts, 0);
}
