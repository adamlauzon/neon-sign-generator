// STL files, a zip with no dependencies, and a printable assembly map.

// piece mesh -> binary STL, laid flat and centred on the bed
export function pieceSTL(piece) {
  const { pos, idx } = piece.mesh;
  const f = piece.foot;
  const c = Math.cos(f.angle), s = Math.sin(f.angle);
  // lids print plate-down: turn them over (180 deg about x keeps the mesh right-handed)
  const flip = piece.part === 'lid' ? -1 : 1;
  const P = new Float32Array(pos.length);
  let zmin = Infinity;
  for (let i = 0; i < pos.length; i += 3) {
    const x = pos[i], y = pos[i + 1];
    P[i] = x * c - y * s - f.cx;
    P[i + 1] = flip * (x * s + y * c - f.cy);
    P[i + 2] = flip * pos[i + 2];
    zmin = Math.min(zmin, P[i + 2]);
  }
  for (let i = 2; i < P.length; i += 3) P[i] -= zmin;
  return stl(P, idx);
}

export function stl(P, idx) {
  const nt = idx.length / 3;
  const buf = new ArrayBuffer(84 + nt * 50);
  const dv = new DataView(buf);
  const head = 'neon-sign casing';
  for (let i = 0; i < head.length; i++) dv.setUint8(i, head.charCodeAt(i));
  dv.setUint32(80, nt, true);
  let o = 84;
  for (let t = 0; t < idx.length; t += 3) {
    const a = idx[t] * 3, b = idx[t + 1] * 3, c = idx[t + 2] * 3;
    const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2];
    const vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz) || 1;
    for (const v of [nx / l, ny / l, nz / l]) { dv.setFloat32(o, v, true); o += 4; }
    for (const k of [a, b, c]) for (let d = 0; d < 3; d++) { dv.setFloat32(o, P[k + d], true); o += 4; }
    dv.setUint16(o, 0, true); o += 2;
  }
  return new Uint8Array(buf);
}

// ---------------------------------------------------------------- zip (store only)
const CRC = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
  return t;
})();
function crc32(d) { let c = 0xFFFFFFFF; for (let i = 0; i < d.length; i++) c = CRC[(c ^ d[i]) & 0xFF] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; }

export function zip(files) {   // files: [{name, data: Uint8Array|string}]
  const enc = new TextEncoder();
  const parts = [], central = [];
  let offset = 0;
  for (const f of files) {
    const data = typeof f.data === 'string' ? enc.encode(f.data) : f.data;
    const name = enc.encode(f.name);
    const crc = crc32(data);
    const h = new DataView(new ArrayBuffer(30));
    h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(12, 33, true);
    h.setUint32(14, crc, true); h.setUint32(18, data.length, true); h.setUint32(22, data.length, true);
    h.setUint16(26, name.length, true);
    parts.push(new Uint8Array(h.buffer), name, data);
    const c = new DataView(new ArrayBuffer(46));
    c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(14, 33, true);
    c.setUint32(16, crc, true); c.setUint32(20, data.length, true); c.setUint32(24, data.length, true);
    c.setUint16(28, name.length, true); c.setUint32(42, offset, true);
    central.push(new Uint8Array(c.buffer), name);
    offset += 30 + name.length + data.length;
  }
  const csize = central.reduce((s, a) => s + a.length, 0);
  const e = new DataView(new ArrayBuffer(22));
  e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true);
  e.setUint32(12, csize, true); e.setUint32(16, offset, true);
  return new Blob([...parts, ...central, new Uint8Array(e.buffer)], { type: 'application/zip' });
}

// ---------------------------------------------------------------- assembly map (1:1 scale SVG)
// text from the user (the sign's words) must be escaped, or an & or < breaks the SVG
const esc = t => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
export function assemblyMap(paths, sections, W, label) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of paths) for (const [x, y] of p.pts) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  const m = W + 30;
  x0 -= m; y0 -= m; x1 += m; y1 += m;
  const w = x1 - x0, h = y1 - y0;
  const X = x => (x - x0).toFixed(1), Y = y => (y1 - y).toFixed(1);
  const out = [`<svg xmlns="http://www.w3.org/2000/svg" width="${w.toFixed(0)}mm" height="${h.toFixed(0)}mm" viewBox="0 0 ${w.toFixed(1)} ${h.toFixed(1)}">`,
    `<rect width="100%" height="100%" fill="#fff"/>`,
    `<text x="10" y="18" font-family="sans-serif" font-size="12">${esc(label)} - 1:1 scale. Light grey = lit tube, dark grey = dark connector (lid C), ORANGE = knee pieces J01.. (back J01-B, lens J01-L, lid J01-C). Black ticks = ends of back pieces, pink/purple = ends of lens/lid pieces. Arrows show stroke direction.</text>`];
  paths.forEach((p, pi) => {
    const d = p.pts.map((q, i) => `${i ? 'L' : 'M'}${X(q[0])},${Y(q[1])}`).join('') + (p.cyclic ? 'Z' : '');
    out.push(`<path d="${d}" fill="none" stroke="#d9d9d9" stroke-width="${W}" stroke-linecap="butt" stroke-linejoin="round"/>`);
    // dark connector runs drawn darker
    if (p.lit) {
      let run = [];
      const flush = () => { if (run.length > 1) out.push(`<path d="${run.map((q, i) => `${i ? 'L' : 'M'}${X(q[0])},${Y(q[1])}`).join('')}" fill="none" stroke="#8a8a8a" stroke-width="${W}" stroke-linejoin="round"/>`); run = []; };
      p.pts.forEach((q, i) => { if (!p.lit[i]) run.push(q); else { if (run.length) { run.push(q); flush(); } } if (!p.lit[i] && i > 0 && p.lit[i - 1] && run.length === 1) run.unshift(p.pts[i - 1]); });
      flush();
    }
    out.push(`<path d="${d}" fill="none" stroke="#555" stroke-width="0.6"/>`);
  });
  // knees: orange along every stub they hold, labelled where the piece actually is
  const knees = sections.filter(s => s.knee && s.part === 'back');
  for (const s of knees) for (const r of s.runs || []) {
    const P = paths[r.path].pts;
    const d = r.idx.map((i, k) => `${k ? 'L' : 'M'}${X(P[i][0])},${Y(P[i][1])}`).join('');
    out.push(`<path d="${d}" fill="none" stroke="#f0a050" stroke-opacity="0.55" stroke-width="${W}" stroke-linejoin="round"/>`);
  }
  const centre = s => { let x = 0, y = 0, n = 0; for (let i = 0; i < s.mesh.pos.length; i += 30) { x += s.mesh.pos[i]; y += s.mesh.pos[i + 1]; n++; } return [x / n, y / n]; };
  // every piece: a tick at BOTH ends
  for (const s of sections) {
    const col = s.part === 'back' ? '#333' : s.part === 'lid' ? '#6a4fb0' : '#e0357a';
    const runs = s.knee ? (s.runs || []) : [{ path: s.path, idx: s.idx }];
    for (const r of runs) {
      const p = paths[r.path].pts;
      if (s.ring && !s.knee) continue;
      for (const at of [0, r.idx.length - 1]) {
        const i = r.idx[at], j = r.idx[at === 0 ? Math.min(1, r.idx.length - 1) : Math.max(0, r.idx.length - 2)];
        const a = p[i], b = p[j];
        const dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy) || 1;
        const ext = W / 2 + (s.part === 'back' ? 0 : 4);
        const nx = -dy / l * ext, ny = dx / l * ext;
        out.push(`<line x1="${X(a[0] - nx)}" y1="${Y(a[1] - ny)}" x2="${X(a[0] + nx)}" y2="${Y(a[1] + ny)}" stroke="${col}" stroke-width="${s.part === 'back' ? 1.2 : 1}"/>`);
      }
    }
  }

  // LABELS: every piece gets its file name. Each label tries spots along its piece, on both sides of the
  // tube and further out, and takes the first that overlaps no other label and sits off the tubes
  // (2026-12-18: knee lenses / lids had no label at all, and neighbouring labels ran into each other).
  const FS = 8;                                                      // label height, mm (1:1 map)
  const boxes = [];
  const cell = W, grid = new Map(), gk = (x, y) => `${Math.floor(x / cell)},${Math.floor(y / cell)}`;
  for (const p of paths) for (const q of p.pts) { const k = gk(q[0], q[1]); if (!grid.has(k)) grid.set(k, []); grid.get(k).push(q); }
  const onTube = (x, y) => {
    const gx = Math.floor(x / cell), gy = Math.floor(y / cell);
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (const q of grid.get(`${gx + a},${gy + b}`) || []) if (Math.hypot(q[0] - x, q[1] - y) < W / 2 + 1) return true;
    return false;
  };
  const boxOf = (x, y, text, size) => { const w = text.length * size * 0.58 + 2, h = size + 2; return { x0: x - w / 2, x1: x + w / 2, y0: y - h / 2, y1: y + h / 2 }; };
  const hits = (b) => boxes.some(o => b.x0 < o.x1 && o.x0 < b.x1 && b.y0 < o.y1 && o.y0 < b.y1);
  const offTubes = (b) => ![[b.x0, b.y0], [b.x1, b.y0], [b.x0, b.y1], [b.x1, b.y1], [(b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2], [b.x0, (b.y0 + b.y1) / 2], [b.x1, (b.y0 + b.y1) / 2]].some(([x, y]) => onTube(x, y));
  const place = (text, cands, size, attrs) => {
    let pick = cands.find(([x, y]) => { const b = boxOf(x, y, text, size); return !hits(b) && offTubes(b); })
      || cands.find(([x, y]) => !hits(boxOf(x, y, text, size))) || cands[0];
    if (!pick) return;
    boxes.push(boxOf(pick[0], pick[1], text, size));
    out.push(`<text x="${X(pick[0])}" y="${Y(pick[1])}" font-family="sans-serif" font-size="${size}" ${attrs} text-anchor="middle" dominant-baseline="middle">${esc(text)}</text>`);
  };
  // candidate spots beside a run: at its middle first, then further along; preferred side first
  const spots = (runs, side) => {
    const out2 = [];
    const fr = [0.5, 0.35, 0.65, 0.2, 0.8, 0.1, 0.9];
    for (const dist of [W / 2 + 7, W / 2 + 16, W / 2 + 28, W / 2 + 42]) for (const f of fr) for (const r of runs) for (const sd of [side, -side]) {
      const P = paths[r.path].pts, n = r.idx.length;
      if (n < 2) continue;
      const k = Math.min(n - 2, Math.max(0, Math.floor(f * (n - 1))));
      const a = P[r.idx[k]], b = P[r.idx[k + 1]];
      const tx = b[0] - a[0], ty = b[1] - a[1], tl = Math.hypot(tx, ty) || 1;
      out2.push([a[0] - ty / tl * dist * sd, a[1] + tx / tl * dist * sd]);
    }
    return out2;
  };
  // 1. the joint markers (bold J01 at the knee's back), placed first
  for (const s of sections) if (s.knee && s.part === 'back') {
    const name = s.name.replace(/-B/, '');
    const [cx, cy] = centre(s);
    place(name, [[cx, cy], ...spots(s.runs || [], 1)], 11, 'font-weight="bold" fill="#b5520a"');
  }
  // 2. every piece by name: backs on one side of the tube, lenses / lids on the other
  for (const s of sections) {
    const col = s.part === 'back' ? '#333' : s.part === 'lid' ? '#6a4fb0' : '#e0357a';
    const runs = s.knee ? (s.runs || []) : [{ path: s.path, idx: s.idx }];
    place(s.name, spots(runs, s.part === 'back' ? -1 : 1), FS, `fill="${col}"${s.knee ? ' font-weight="bold"' : ''}`);
  }
  paths.forEach((p, pi) => {
    const a = p.pts[0], b = p.pts[Math.min(4, p.pts.length - 1)];
    const ang = Math.atan2(-(b[1] - a[1]), b[0] - a[0]) * 180 / Math.PI;
    out.push(`<g transform="translate(${X(a[0])},${Y(a[1])}) rotate(${ang.toFixed(1)})"><path d="M-4,-4 L6,0 L-4,4 z" fill="#06c"/></g>`);
  });
  out.push('</svg>');
  return out.join('\n');
}
