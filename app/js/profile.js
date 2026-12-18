// Tube cross-section (mm). x = across the tube, y = away from the wall.
// Same design as ../tube_profile.py, with the main sizes as settings.
// Back "U" (opaque, on the wall) + lens "n" (translucent) snap into an "O".

export function makeProfile(o = {}) {
  const W = o.width ?? 26;           // outer width = outer height
  const R = W / 2;
  const J = R;                       // split line = dome centre
  const WALL = o.wall ?? 2.0;
  const FLOOR = o.floor ?? 2.4;
  const CORNER = Math.min(3.0, R / 3);
  const LENS_T = o.lensT ?? 1.8;
  const SKIRT_T = 1.2;
  const CLEAR = o.clearance ?? 0.15;
  const CHANNEL = o.channel ?? 8.4;
  const RAIL_W = 0.8, RAIL_H = 1.0;
  const GROOVE = 0.5, BEAD = o.bead ?? 0.35;

  const IX = R - WALL;               // inside face of U wall
  const SO = IX - CLEAR;             // skirt outside
  const SI = SO - SKIRT_T;           // skirt inside
  const LI = R - LENS_T;             // inner dome radius
  const rx = Math.min(CHANNEL / 2, IX - RAIL_W - 0.5);
  const YB = Math.max(FLOOR + 0.6, J - 5.5);   // top of the back's end wall: meets the lens/lid end cap exactly (no slit)

  const arc = (cx, cy, r, a0, a1, n) => {
    const out = [];
    for (let i = 0; i <= n; i++) {
      const a = (a0 + (a1 - a0) * i / n) * Math.PI / 180;
      out.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
    }
    return out;
  };

  const back = [[0, FLOOR], [rx, FLOOR], [rx, FLOOR + RAIL_H], [rx + RAIL_W, FLOOR + RAIL_H], [rx + RAIL_W, FLOOR],
    [IX, FLOOR], [IX, YB], [IX, J - 4.6], [IX + GROOVE, J - 3.6], [IX + GROOVE, J - 3.0], [IX, J - 2.8],
    [IX, J - 0.4], [IX + 0.4, J], [R, J], [R, CORNER],
    ...arc(R - CORNER, CORNER, CORNER, 0, -90, 6).slice(1), [0, 0]];

  // dark (wires-only) channels: same U without the LED guide rails
  const backDark = [[0, FLOOR], [IX, FLOOR], [IX, YB], [IX, J - 4.6], [IX + GROOVE, J - 3.6], [IX + GROOVE, J - 3.0], [IX, J - 2.8],
    [IX, J - 0.4], [IX + 0.4, J], [R, J], [R, CORNER],
    ...arc(R - CORNER, CORNER, CORNER, 0, -90, 6).slice(1), [0, 0]];

  const aIn = Math.acos(SI / LI) * 180 / Math.PI;
  const lens = [...arc(0, J, R, 90, 0, 20),
    [SO, J], [SO, J - 2.85], [SO + BEAD, J - 3.0], [SO + BEAD, J - 3.5], [SO, J - 4.4],
    [SO, J - 5.0], [SO - 0.5, J - 5.5], [SI, J - 5.5],
    [SI, J], [SI, J + LI * Math.sin(aIn * Math.PI / 180)],
    ...arc(0, J, LI, aIn, 90, 16).slice(1)];

  // flat opaque lid for the dark connector runs: same skirt and snap bead, flat plate on top
  const LID_T = 2.0;
  const lid = [[0, J + LID_T], [R, J + LID_T], [R, J],
    [SO, J], [SO, J - 2.85], [SO + BEAD, J - 3.0], [SO + BEAD, J - 3.5], [SO, J - 4.4],
    [SO, J - 5.0], [SO - 0.5, J - 5.5], [SI, J - 5.5], [SI, J], [0, J]];

  const strip = [[0, FLOOR], [4, FLOOR], [4, FLOOR + 0.8], [1.6, FLOOR + 0.8], [1.6, FLOOR + 1.6], [0, FLOOR + 1.6]];
  const B = mirrorLoop(back), L = mirrorLoop(lens), C = mirrorLoop(lid);
  return {
    W, R, J, skirtBottom: J - 5.5, ledZ: FLOOR + 1.6,
    // cavity = the hollow an end wall fills: chain of profile vertices between two points on a level line
    // (LED guide rails dropped: they left slivers wherever channels merge; the strip's adhesive holds it)
    // the BACK closes its own end: a full end wall up to the wall tops (J), one step beyond the lens end
    back: (() => { const D = mirrorLoop(backDark); return { poly: D, cavity: cavity(D, [IX + 0.4, J], [-(IX + 0.4), J], [0, FLOOR]), extendCap: true }; })(),
    backDark: (() => { const D = mirrorLoop(backDark); return { poly: D, cavity: cavity(D, [IX + 0.4, J], [-(IX + 0.4), J], [0, FLOOR]), extendCap: true }; })(),
    // the LENS closes only its dome (above the wall tops); its skirts run on and stop against the back's end wall
    lens: { poly: L, cavity: cavity(L, [SI, J], [-SI, J], [0, J + LI]) },
    // a lens ending at a dark connector: cap only the dome (from the top of the back wall up), so it
    // closes against the connector's flat lid while wires still pass underneath
    lensDome: { poly: L, cavity: cavity(L, [SI, J], [-SI, J], [0, J + LI]) },
    // the LID's flat end closes itself (no cap needed)
    lid: { poly: C, cavity: null, noCap: true, top: J + LID_T },
    strip: { poly: mirrorLoop(strip) },
    // cutters for T/Y junctions (swept along a piece, then subtracted with booleans)
    cut: {
      hostInside: { poly: rect(-IX, FLOOR, IX, J + 1.5) },                  // host hollow, cut out of the branch
      branchInside: { poly: rect(-IX, FLOOR, IX, J + 1.5) },                // branch hollow, cut out of the host (keeps host floor)
      skirtBand: { poly: rect(-IX, J - 6, IX, J) },                          // host lens/lid skirts in the branch opening
      // exact (no clearance): a lid trimmed wider than the dome would leave a hairline slot into the channel
      hullLit: { poly: mirrorLoop([[0, -1], [R, -1], [R, J], ...arc(0, J, R, 0, 90, 20).slice(1)]) },
      hullDark: { poly: rect(-R, -1, R, J + LID_T) },
      // the room a lens needs, cut out of a lid it crosses: the dome above the wall top plus the channel's
      // inside below it. The lid keeps whatever sits in a WALL position (e.g. its end wall at a rail's end),
      // which is what seals the corner where a letter stands at the end of the rail
      lensRoom: { poly: mirrorLoop([[0, FLOOR], [IX, FLOOR], [IX, J], [R, J], ...arc(0, J, R, 0, 90, 20).slice(1)]) },
      // inside of a lens (skirt zone + under the dome), cut out of OTHER lenses where domes merge
      lensInside: { poly: mirrorLoop([[0, J - 6], [IX, J - 6], [IX, J], [IX, J + Math.sqrt(Math.max(0, LI * LI - IX * IX))],
        ...arc(0, J, LI, Math.acos(Math.min(1, IX / LI)) * 180 / Math.PI, 90, 16).slice(1)]) },
    },
  };
}

const rect = (x0, y0, x1, y1) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];

// indices [a, b]: walking forward from a reaches b along the cavity side (the side containing `inside`)
function cavity(poly, pa, pb, inside) {
  const find = q => poly.findIndex(p => Math.abs(p[0] - q[0]) < 1e-9 && Math.abs(p[1] - q[1]) < 1e-9);
  const a = find(pa), b = find(pb), c = find(inside);
  if (a < 0 || b < 0 || c < 0) throw new Error('profile cavity points missing');
  const n = poly.length;
  const fwd = (from, to, x) => ((x - from + n) % n) <= ((to - from + n) % n);
  return fwd(a, b, c) ? [a, b] : [b, a];
}

// half runs from (0, ya) round the right side to (0, yb); mirror gives a closed CCW loop
function mirrorLoop(half) {
  const left = half.slice(1, -1).reverse().map(([x, y]) => [-x, y]);
  const poly = [...half, ...left];
  let a = 0;
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i], q = poly[(i + 1) % poly.length];
    a += p[0] * q[1] - q[0] * p[1];
  }
  return a > 0 ? poly : poly.reverse();
}

// ear clipping for a simple CCW polygon -> triangle index triples
export function triangulate(poly) {
  const idx = poly.map((_, i) => i), tris = [];
  const cross = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  const inside = (p, a, b, c) => cross(a, b, p) >= 0 && cross(b, c, p) >= 0 && cross(c, a, p) >= 0;
  let guard = 0;
  while (idx.length > 3 && guard++ < 10000) {
    let cut = false;
    // first look for a real (convex) ear; if there is none, clip a collinear vertex
    for (const strict of [true, false]) {
      for (let i = 0; i < idx.length; i++) {
        const i0 = idx[(i + idx.length - 1) % idx.length], i1 = idx[i], i2 = idx[(i + 1) % idx.length];
        const a = poly[i0], b = poly[i1], c = poly[i2];
        const cr = cross(a, b, c);
        if (strict ? cr <= 1e-9 : cr < -1e-9) continue;
        let ok = true;
        if (strict) for (const j of idx) {
          if (j === i0 || j === i1 || j === i2) continue;
          if (inside(poly[j], a, b, c)) { ok = false; break; }
        }
        if (!ok) continue;
        tris.push([i0, i1, i2]); idx.splice(i, 1); cut = true; break;
      }
      if (cut) break;
    }
    if (!cut) break;
  }
  if (idx.length === 3) tris.push([idx[0], idx[1], idx[2]]);
  return tris;
}
