// Single-line (engraving) SVG fonts -> stroke polylines in mm.
// Built-in fonts: Hershey (public domain, via hersheytext, MIT) and the EMS fonts by Windell Oskay /
// Evil Mad Scientist (SIL OFL), Relief SingleLine (SIL OFL). Users can add their own single-line SVG font.

export const FONTS = [
  // [file id, name, group]
  ['HersheySans1', 'Hershey Sans', 'Sans'],
  ['EMSReadability', 'Readability', 'Sans'],
  ['EMSReadabilityItalic', 'Readability italic', 'Sans'],
  ['ReliefSingleLine', 'Relief', 'Sans'],
  ['EMSHerculean', 'Herculean', 'Sans'],
  ['EMSOsmotron', 'Osmotron (rounded)', 'Display'],
  ['EMSTech', 'Tech (block)', 'Display'],
  ['EMSAllure', 'Allure', 'Script'],
  ['EMSFelix', 'Felix', 'Script'],
  ['HersheyScript1', 'Hershey Script', 'Script'],
  ['EMSDecorousScript', 'Decorous Script', 'Script'],
  ['EMSInvite', 'Invite', 'Script'],
  ['EMSLeague', 'League', 'Script'],
  ['EMSSociety', 'Society', 'Script'],
  ['EMSSwiss', 'Swiss', 'Script'],
  ['EMSBrush', 'Brush', 'Script'],
  ['EMSCapitol', 'Capitol', 'Script'],
  ['EMSBird', 'Bird', 'Hand'],
  ['EMSCasualHand', 'Casual Hand', 'Hand'],
  ['EMSDelight', 'Delight', 'Hand'],
  ['EMSElfin', 'Elfin', 'Hand'],
  ['EMSLittlePrincess', 'Little Princess', 'Hand'],
  ['EMSNeato', 'Neato', 'Hand'],
  ['EMSNixish', 'Nixish', 'Hand'],
  ['EMSNixishItalic', 'Nixish italic', 'Hand'],
  ['EMSPancakes', 'Pancakes', 'Hand'],
  ['EMSPepita', 'Pepita', 'Hand'],
  ['EMSQwandry', 'Qwandry', 'Hand'],
];

// fonts the user added (kept in this browser): { id: { name, text } }
const CUSTOM_KEY = 'neonFonts';
export function customFonts() {
  try { return JSON.parse(globalThis.localStorage?.getItem(CUSTOM_KEY) || '{}'); } catch { return {}; }
}
export function addCustomFont(name, text) {
  const font = parseSVGFont(text, 'check');               // throws if it isn't a usable font
  const all = customFonts();
  const id = 'custom:' + name.replace(/\.svg$/i, '').replace(/[^\w-]+/g, '_').slice(0, 40);
  all[id] = { name: name.replace(/\.svg$/i, ''), text };
  localStorage.setItem(CUSTOM_KEY, JSON.stringify(all));  // throws QuotaExceededError if far too big
  cache.delete(id);
  return { id, font };
}
export function removeCustomFont(id) {
  const all = customFonts(); delete all[id];
  localStorage.setItem(CUSTOM_KEY, JSON.stringify(all)); cache.delete(id);
}

const cache = new Map();

export async function loadFont(id) {
  if (cache.has(id)) return cache.get(id);
  let txt;
  if (id.startsWith('custom:')) {
    const c = customFonts()[id];
    if (!c) throw new Error('That added font is no longer in this browser: pick another font.');
    txt = c.text;
  } else txt = await (await fetch(`fonts/${id}.svg`)).text();
  const font = { id, ...parseSVGFont(txt) };
  cache.set(id, font);
  return font;
}

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const decode = u => u.replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/&(amp|lt|gt|quot|apos);/g, (_, e) => ENT[e]);
const attr = (a, name) => { const m = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`).exec(a); return m ? (m[1] ?? m[2]) : null; };

// SVG font text -> { glyphs: Map(char -> { adv, strokes }), capH, defAdv }. No DOM, so it runs in the page,
// the worker and Node alike. mode 'check' also rejects files that are not single-line fonts.
export function parseSVGFont(txt, mode) {
  const fontTag = /<font\b([^>]*)>/.exec(txt);
  if (!fontTag || !/<glyph\b/.test(txt)) throw new Error('This is not an SVG font (no <font> with <glyph>s). Single-line SVG fonts only: TTF/OTF outline fonts would give two tubes per stroke.');
  const defAdv = parseFloat(attr(fontTag[1], 'horiz-adv-x') || '500');
  const face = /<font-face\b([^>]*)>/.exec(txt);
  const glyphs = new Map();
  let closed = 0, open = 0;
  for (const m of txt.matchAll(/<glyph\b([^>]*?)\/?>/g)) {
    const a = m[1], u = attr(a, 'unicode');
    if (u == null) continue;
    const d = attr(a, 'd') || '';
    const strokes = parsePath(d);
    for (const s of strokes) { const p = s[0], q = s[s.length - 1]; if (Math.hypot(p[0] - q[0], p[1] - q[1]) < 1e-6) closed++; else open++; }
    glyphs.set(decode(u), { adv: parseFloat(attr(a, 'horiz-adv-x') || defAdv), strokes });
  }
  if (!glyphs.size) throw new Error('This font has no characters.');
  // outline fonts are almost all closed loops (every stroke drawn as its outline); single-line fonts are mostly open
  if (mode === 'check' && closed > 3 * open) throw new Error('This looks like an OUTLINE font (letters drawn as closed outlines), so every stroke would become two tubes. Use a single-line ("engraving", "plotter", "Hershey") SVG font.');
  // cap height from "H" (fallbacks: the font's cap-height, then 70% of ascent)
  let capH = 0;
  const H = glyphs.get('H');
  if (H) for (const s of H.strokes) for (const p of s) capH = Math.max(capH, p[1]);
  if (!capH && face) capH = parseFloat(attr(face[1], 'cap-height') || '0') || parseFloat(attr(face[1], 'ascent') || '1000') * 0.7;
  return { glyphs, capH: capH || 700, defAdv };
}

// SVG path data -> polylines. Straight commands (M L H V Z) and curves (C S Q T, flattened), absolute and
// relative. Arcs (A) are rare in fonts: drawn as a straight line to their end point.
export function parsePath(d) {
  const tok = d.match(/[a-zA-Z]|[-+]?(?:\d*\.\d+|\d+\.?)(?:[eE][-+]?\d+)?/g) || [];
  const strokes = [];
  let i = 0, cmd = null, x = 0, y = 0, sx = 0, sy = 0, cur = null, lastC = null, lastQ = null;
  const num = () => parseFloat(tok[i++]);
  const isNum = () => i < tok.length && !/^[a-zA-Z]$/.test(tok[i]);
  const to = (nx, ny) => { if (!cur) { cur = [[x, y]]; strokes.push(cur); } cur.push([nx, ny]); x = nx; y = ny; };
  const bez = (pts) => {                                   // flatten a Bezier (3 or 4 control points)
    let L = 0; for (let k = 1; k < pts.length; k++) L += Math.hypot(pts[k][0] - pts[k - 1][0], pts[k][1] - pts[k - 1][1]);
    const n = Math.max(2, Math.min(64, Math.ceil(L / 8)));
    for (let k = 1; k <= n; k++) {
      const t = k / n, u = 1 - t;
      const p = pts.length === 4
        ? [u * u * u * pts[0][0] + 3 * u * u * t * pts[1][0] + 3 * u * t * t * pts[2][0] + t * t * t * pts[3][0],
           u * u * u * pts[0][1] + 3 * u * u * t * pts[1][1] + 3 * u * t * t * pts[2][1] + t * t * t * pts[3][1]]
        : [u * u * pts[0][0] + 2 * u * t * pts[1][0] + t * t * pts[2][0], u * u * pts[0][1] + 2 * u * t * pts[1][1] + t * t * pts[2][1]];
      to(p[0], p[1]);
    }
  };
  while (i < tok.length) {
    if (/^[a-zA-Z]$/.test(tok[i])) cmd = tok[i++];
    else if (!cmd) { i++; continue; }
    const rel = cmd === cmd.toLowerCase(), C = cmd.toUpperCase();
    const ox = rel ? x : 0, oy = rel ? y : 0;
    if (C === 'Z') { if (cur) to(sx, sy); cur = null; lastC = lastQ = null; continue; }
    if (!isNum()) continue;
    if (C === 'M') { x = num() + ox; y = num() + oy; sx = x; sy = y; cur = null; cmd = rel ? 'l' : 'L'; lastC = lastQ = null; continue; }
    if (C === 'L') { to(num() + ox, num() + oy); lastC = lastQ = null; }
    else if (C === 'H') { to(num() + ox, y); lastC = lastQ = null; }
    else if (C === 'V') { to(x, num() + oy); lastC = lastQ = null; }
    else if (C === 'C') { const p1 = [num() + ox, num() + oy], p2 = [num() + ox, num() + oy], p = [num() + ox, num() + oy]; bez([[x, y], p1, p2, p]); lastC = p2; lastQ = null; }
    else if (C === 'S') { const p1 = lastC ? [2 * x - lastC[0], 2 * y - lastC[1]] : [x, y]; const p2 = [num() + ox, num() + oy], p = [num() + ox, num() + oy]; bez([[x, y], p1, p2, p]); lastC = p2; lastQ = null; }
    else if (C === 'Q') { const p1 = [num() + ox, num() + oy], p = [num() + ox, num() + oy]; bez([[x, y], p1, p]); lastQ = p1; lastC = null; }
    else if (C === 'T') { const p1 = lastQ ? [2 * x - lastQ[0], 2 * y - lastQ[1]] : [x, y]; const p = [num() + ox, num() + oy]; bez([[x, y], p1, p]); lastQ = p1; lastC = null; }
    else if (C === 'A') { for (let k = 0; k < 5; k++) num(); to(num() + ox, num() + oy); lastC = lastQ = null; }
    else i++;
  }
  // drop repeated points
  return strokes.map(s => s.filter((p, k) => k === 0 || Math.hypot(p[0] - s[k - 1][0], p[1] - s[k - 1][1]) > 1e-9)).filter(s => s.length > 1);
}

// Many engraving fonts draw a letter in one pen stroke that runs back over itself (Osmotron's H: down the
// left stem, back UP it to the bar, across...). A tube can't run back inside itself, so where a segment
// doubles back on the previous one the stroke is split and the retraced stretch dropped: the rest starts as
// a new stroke on the stem, like a Hershey branch (a T the knees handle).
export function splitRetraces(stroke, tol = 3) {
  const out = [];
  const dSeg = (p, a, b) => {
    const vx = b[0] - a[0], vy = b[1] - a[1], L2 = vx * vx + vy * vy || 1e-12;
    const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * vx + (p[1] - a[1]) * vy) / L2));
    return Math.hypot(p[0] - a[0] - t * vx, p[1] - a[1] - t * vy);
  };
  const on = (p, poly) => { for (let i = 1; i < poly.length; i++) if (dSeg(p, poly[i - 1], poly[i]) < tol) return true; return false; };
  let cur = [stroke[0]], prev = null, last = null;          // prev: the stroke being retraced; last: pen's last point on it
  for (let i = 1; i < stroke.length; i++) {
    const p = stroke[i];
    if (prev) {
      if (on(p, prev)) { last = p; continue; }               // still running back over drawn tube
      // left the old stroke somewhere between last and p: start the new stroke there
      let q = last;
      for (let k = 1; k <= 64; k++) { const t = k / 64, r = [last[0] + (p[0] - last[0]) * t, last[1] + (p[1] - last[1]) * t]; if (!on(r, prev)) break; q = r; }
      cur = [q, p]; prev = null; continue;
    }
    const a = cur[cur.length - 2], b = cur[cur.length - 1];
    if (a) {
      const ux = b[0] - a[0], uy = b[1] - a[1], vx = p[0] - b[0], vy = p[1] - b[1];
      const lu = Math.hypot(ux, uy), lv = Math.hypot(vx, vy);
      if (lu > 0 && lv > 0 && (ux * vx + uy * vy) / (lu * lv) < -0.98) {   // doubles back
        out.push(cur); prev = cur; last = b;
        if (on(p, prev)) { last = p; continue; }
        let q = b;
        for (let k = 1; k <= 64; k++) { const t = k / 64, r = [b[0] + vx * t, b[1] + vy * t]; if (!on(r, prev)) break; q = r; }
        cur = [q, p]; prev = null; continue;
      }
    }
    cur.push(p);
  }
  if (!prev) out.push(cur);
  return out.filter(s => s.length > 1 && Math.hypot(s[s.length - 1][0] - s[0][0], s[s.length - 1][1] - s[0][1]) > 1e-9 || s.length > 2);
}

// Lay out text (multi-line, centred) -> list of polylines in mm, y up.
export function layout(font, text, { height = 200, tracking = 0, lineSpacing = 1.25 } = {}) {
  const k = height / font.capH;
  const lines = text.split('\n');
  const out = [];
  const lineStrokes = lines.map(line => {
    let x = 0;
    const strokes = [];
    for (const ch of line) {
      if (ch === ' ' && !font.glyphs.has(' ')) { x += font.capH * 0.35 * k + tracking; continue; }
      const g = font.glyphs.get(ch) || font.glyphs.get('?');
      if (!g) continue;
      for (const s of g.strokes) for (const t of splitRetraces(s)) strokes.push(t.map(([px, py]) => [x + px * k, py * k]));
      x += g.adv * k + tracking;
    }
    return { strokes, width: x - tracking };
  });
  lineStrokes.forEach((L, i) => {
    const dx = -L.width / 2, dy = -i * height * lineSpacing * 1.6;
    for (const s of L.strokes) out.push(s.map(([x, y]) => [x + dx, y + dy]));
  });
  return out;
}

// characters in the text the font doesn't have (they come out as "?" or nothing)
export function missingChars(font, text) {
  return [...new Set([...text].filter(ch => ch !== '\n' && ch !== ' ' && !font.glyphs.has(ch)))];
}
