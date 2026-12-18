import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js';
import { FONTS, loadFont, layout, customFonts, addCustomFont, removeCustomFont, missingChars } from './font.js';
import { setupDraw } from './draw.js';
import { testPieces } from './build.js';
import { stripMesh } from './geometry.js';
import { pieceSTL, zip, assemblyMap } from './export.js';

const $ = id => document.getElementById(id);
const IDS = ['text', 'font', 'height', 'tracking', 'lineSpacing', 'color', 'letters', 'connect', 'joinMode', 'junction', 'tube', 'clearance',
  'cornerR', 'smooth', 'gapClear', 'sectionLen', 'bedX', 'bedY'];
const UNITS = { height: ' mm', tracking: ' mm', lineSpacing: '×', tube: ' mm', clearance: ' mm',
  cornerR: ' mm', smooth: '', gapClear: ' mm', sectionLen: ' mm' };

// ---------------------------------------------------------------- UI
// font list in groups, then the user's own fonts
function fillFonts(select) {
  const sel = $('font'), keep = select || sel.value;
  sel.innerHTML = '';
  const groups = new Map();
  for (const [id, name, group] of FONTS) { if (!groups.has(group)) groups.set(group, []); groups.get(group).push(new Option(name, id)); }
  const mine = Object.entries(customFonts());
  if (mine.length) groups.set('Your fonts', mine.map(([id, c]) => new Option(c.name, id)));
  for (const [g, opts] of groups) { const og = document.createElement('optgroup'); og.label = g; opts.forEach(o => og.append(o)); sel.append(og); }
  if (keep && [...sel.options].some(o => o.value === keep)) sel.value = keep;
  $('removeFont').hidden = !sel.value.startsWith('custom:');
}
const fontName = id => FONTS.find(f => f[0] === id)?.[1] || customFonts()[id]?.name || id;
fillFonts();
$('addFont').addEventListener('click', () => $('fontFile').click());
$('fontFile').addEventListener('change', async e => {
  const file = e.target.files[0]; e.target.value = '';
  if (!file) return;
  try {
    if (!/\.svg$/i.test(file.name)) throw new Error('Pick an SVG font file (.svg). TTF/OTF fonts are outline fonts: every stroke would become two tubes.');
    const { id } = addCustomFont(file.name, await file.text());
    fillFonts(id); fitted = false; schedule();
  } catch (err) {
    $('fontMsg').textContent = /quota/i.test(err.name + err.message) ? 'That font is too big to keep in this browser.' : err.message;
    $('fontMsg').hidden = false;
  }
});
$('font').addEventListener('input', () => { $('removeFont').hidden = !$('font').value.startsWith('custom:'); });
$('removeFont').addEventListener('click', () => {
  const id = $('font').value; if (!id.startsWith('custom:')) return;
  removeCustomFont(id); fillFonts(FONTS[0][0]); schedule();
});
// the Draw view: the user's own tubes, drawn over the text (which shows as a grey guide)
let guide = [];
const drawer = setupDraw({
  root: $('drawPane'), getGuide: () => guide, getW: () => +$('tube').value, getColor: () => $('color').value,
  onChange: () => { fitted = false; save(settings()); schedule(); },
});
restore();
$('removeFont').hidden = !$('font').value.startsWith('custom:');
let view = 'lit';
function showMissing(font, text) {
  const miss = missingChars(font, text);
  $('fontMsg').hidden = !miss.length;
  if (miss.length) $('fontMsg').textContent = `This font has no ${miss.map(c => `"${c}"`).join(' ')}: ${miss.length > 1 ? 'they show' : 'it shows'} as "?" or nothing. Try another font.`;
}
async function updateGuide() {
  const s = settings();
  try { const font = await loadFont(s.font); showMissing(font, s.text); guide = layout(font, s.text, { height: s.height, tracking: s.tracking, lineSpacing: s.lineSpacing }); } catch { guide = []; }
  drawer.redraw();
}
// what to call the sign in file names and notes
const title = s => s.text.trim() ? `"${s.text.trim().replace(/\n/g, ' / ')}"${s.drawing.length ? ' + drawing' : ''}` : 'Custom drawing';

function settings() {
  const s = {};
  for (const id of IDS) {
    const el = $(id);
    s[id] = el.type === 'checkbox' ? el.checked : el.type === 'range' || el.type === 'number' ? parseFloat(el.value) : el.value;
  }
  s.text = s.text.replace(/\r/g, '').trimEnd() || ' ';
  s.drawing = drawer.strokes;
  return s;
}
function showOutputs() {
  for (const o of document.querySelectorAll('output')) {
    const id = o.htmlFor.value, v = $(id).value;
    o.textContent = v + (UNITS[id] || '');
  }
}

// ---------------------------------------------------------------- three
const canvas = $('view');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.toneMapping = THREE.ACESFilmicToneMapping;
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(35, 1, 1, 20000);
const controls = new OrbitControls(camera, canvas);
window.__view = { camera, controls };   // for automated checks (camera placement)
controls.enableDamping = true;
const composer = new EffectComposer(renderer);
composer.addPass(new RenderPass(scene, camera));
const bloom = new UnrealBloomPass(new THREE.Vector2(512, 512), 0.75, 0.45, 0.35);
composer.addPass(bloom);
composer.addPass(new OutputPass());

const hemi = new THREE.HemisphereLight(0xffffff, 0x404040, 0.6);
const key = new THREE.DirectionalLight(0xffffff, 1.6);
key.position.set(600, 900, 1400);
scene.add(hemi, key);
const wallMat = new THREE.MeshStandardMaterial({ color: 0x1b1a1c, roughness: 0.95 });
const wall = new THREE.Mesh(new THREE.PlaneGeometry(20000, 20000), wallMat);
wall.position.z = -0.5;
scene.add(wall);
const glowLight = new THREE.PointLight(0xff2e7e, 0, 0, 1.2);
scene.add(glowLight);

let group = null, result = null, fitted = false;

function geom({ pos, idx }) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setIndex(new THREE.BufferAttribute(idx, 1));
  return toCreasedNormals(g, 0.6);
}

function makeMaterials(color) {
  const c = new THREE.Color(color);
  return {
    lit: {
      back: new THREE.MeshStandardMaterial({ color: 0x18191b, roughness: 0.7 }),
      lens: new THREE.MeshStandardMaterial({ color: c.clone().lerp(new THREE.Color(1, 1, 1), 0.3), emissive: c, emissiveIntensity: 1.0, roughness: 0.35 }),
      lid: new THREE.MeshStandardMaterial({ color: 0x1c1d20, roughness: 0.6 }),
      strip: new THREE.MeshBasicMaterial({ color: c }),
    },
    day: {
      back: new THREE.MeshStandardMaterial({ color: 0x2a2b2f, roughness: 0.6 }),
      lens: new THREE.MeshPhysicalMaterial({ color: 0xf4eef0, roughness: 0.55, transmission: 0.35, thickness: 2 }),
      lid: new THREE.MeshStandardMaterial({ color: 0x2e2f33, roughness: 0.55 }),
      strip: new THREE.MeshStandardMaterial({ color: 0xe8e2c8 }),
    },
    sections: {
      back: [new THREE.MeshStandardMaterial({ color: 0x9aa0a8, roughness: 0.6 }), new THREE.MeshStandardMaterial({ color: 0x3f6fb8, roughness: 0.6 })],
      lens: [new THREE.MeshStandardMaterial({ color: c.clone().lerp(new THREE.Color(1, 1, 1), 0.45), roughness: 0.5, transparent: true, opacity: 0.55, depthWrite: false }),
             new THREE.MeshStandardMaterial({ color: 0xfff1b8, roughness: 0.5, transparent: true, opacity: 0.55, depthWrite: false })],
      lid: [new THREE.MeshStandardMaterial({ color: 0x5a4a8c, roughness: 0.55 }), new THREE.MeshStandardMaterial({ color: 0x9a86d0, roughness: 0.55 })],
      // knees (junction pieces) in orange so the knee-and-bone layout is easy to read
      knee: { back: new THREE.MeshStandardMaterial({ color: 0xe07a1f, roughness: 0.55 }),
              lens: new THREE.MeshStandardMaterial({ color: 0xffb066, roughness: 0.5, transparent: true, opacity: 0.6, depthWrite: false }),
              lid: new THREE.MeshStandardMaterial({ color: 0xb85a10, roughness: 0.55 }) },
      strip: new THREE.MeshStandardMaterial({ color: c.clone().lerp(new THREE.Color(1, 1, 1), 0.6) }),
    },
  };
}

function rebuildScene(s) {
  const v = view === 'draw' ? 'lit' : view;   // the 3D scene under the Draw pane stays lit
  if (group) { group.traverse(o => o.geometry?.dispose()); scene.remove(group); }
  group = new THREE.Group();
  const M = makeMaterials(s.color);
  const W = result.prof.W;
  const lift = v === 'sections' ? W * 3 : 0;
  for (const sec of result.sections) {
    let mat;
    if (v === 'sections') mat = sec.knee ? M.sections.knee[sec.part] : M.sections[sec.part][sec.k % 2];
    else mat = M[v][sec.part];
    const mesh = new THREE.Mesh(geom(sec.mesh), mat);
    if (sec.part !== 'back') mesh.position.z = lift;
    mesh.userData.name = sec.name;
    group.add(mesh);
  }
  for (const p of result.paths) {
    const m = stripMesh(p, result.prof);
    if (m.idx.length) group.add(new THREE.Mesh(geom(m), v === 'sections' ? M.sections.strip : M[v].strip));
  }
  // tight bends
  const ringG = new THREE.TorusGeometry(W * 0.9, 1.6, 8, 32);
  const ringM = new THREE.MeshBasicMaterial({ color: 0xff3b3b });
  for (const sp of result.spots) {
    const r = new THREE.Mesh(ringG, ringM);
    r.position.set(sp.p[0], sp.p[1], W + 2 + lift);
    group.add(r);
  }
  scene.add(group);

  const lit = v === 'lit';
  wallMat.color.set(lit ? 0x2a282b : v === 'day' ? 0xb9b4ac : 0xd9d5cd);
  hemi.intensity = lit ? 0.25 : 0.9;
  key.intensity = lit ? 0.6 : 1.8;
  bloom.enabled = lit;
  glowLight.color.set(s.color);
  glowLight.intensity = lit ? 0.6 : 0;
  const st = result.stats;
  glowLight.position.set(st.center[0], st.center[1], Math.max(st.width, st.height) * 0.35);
  glowLight.distance = Math.max(st.width, st.height) * 2.5;
  scene.background = new THREE.Color(lit ? 0x09090a : 0xb9b4ac);
  if (!fitted) fitCamera();
}

function fitCamera() {
  const v = view === 'draw' ? 'lit' : view;
  const st = result.stats;
  const [cx, cy] = st.center;
  const aspect = canvas.clientWidth / Math.max(1, canvas.clientHeight);
  const fov = camera.fov * Math.PI / 180;
  const needH = Math.max(st.height, st.width / aspect) * 1.25;
  const d = needH / 2 / Math.tan(fov / 2);
  if (v === 'sections') camera.position.set(cx + d * 0.32, cy - d * 0.38, d * 0.85);
  else camera.position.set(cx + d * 0.18, cy - d * 0.12, d);
  controls.target.set(cx, cy, 0);
  controls.update();
  fitted = true;
}

function resize() {
  const w = canvas.clientWidth, h = canvas.clientHeight;
  renderer.setSize(w, h, false);
  composer.setSize(w, h);
  camera.aspect = w / Math.max(1, h);
  camera.updateProjectionMatrix();
}
new ResizeObserver(resize).observe(canvas);
renderer.setAnimationLoop(() => { controls.update(); composer.render(); });

// ---------------------------------------------------------------- stats
function fmt(n, d = 0) { return n.toLocaleString(undefined, { maximumFractionDigits: d, minimumFractionDigits: d }); }
function showStats() {
  const st = result.stats;
  const msgs = [];
  if (st.tooBig) msgs.push(`<p class="msg bad">${st.tooBig} piece(s) are still too big for the bed: lower the section length.</p>`);
  if (st.tight) msgs.push(`<p class="msg warn">${st.tight} bend(s) are tighter than the tube allows (red rings). Make the letters taller, raise smoothing, or pick a simpler font.</p>`);
  if (st.connect && st.groups === 1 && st.connectors) msgs.push(`<p class="msg ok">One piece: ${st.connectors} dark connector${st.connectors === 1 ? '' : 's'} (${fmt(st.dark / 1000, 2)} m, flat opaque lid, wires only)${st.junctions ? ` with ${st.junctions} T/Y junctions` : ''} join every tube.</p>`);
  if (st.jFailed) msgs.push(`<p class="msg bad">${st.jFailed} junction piece(s) could not be carved (usually a bend that is too tight nearby). Those pieces are exported uncut.</p>`);
  if (st.connect && st.groups > 1) msgs.push(`<p class="msg warn">${st.groups} separate parts: some tubes have no free end that can reach another tube without crossing one. Try more letter spacing, a bigger size or another font.</p>`);
  if (st.dropped) msgs.push(`<p class="msg">${st.dropped} small loose scrap${st.dropped === 1 ? '' : 's'} of tube could not be joined and ${st.dropped === 1 ? 'was' : 'were'} left out.</p>`);
  if (st.knees) msgs.push(`<p class="msg">${st.knees} knee piece${st.knees === 1 ? '' : 's'} (orange in Print sections): each holds a joint plus short stubs of every tube meeting there. The runs between are plain sections that butt square onto the stub ends.</p>`);
  if (st.whole && st.butts) msgs.push(`<p class="msg">${st.butts} join(s) would have made a piece bigger than your bed, so those pieces butt together there: glue them.</p>`);
  if (st.gaps) msgs.push(`<p class="msg">${st.gaps} stroke(s) were broken where tubes would cross or touch. That gap is normal for neon; widen it with <em>Gap at crossings</em>.</p>`);
  if (!st.tight && !st.tooBig) msgs.push(`<p class="msg ok">Every piece fits your bed and every bend is printable.</p>`);
  $('stats').innerHTML = `<div class="grid">
    <span>Sign size</span><span>${fmt(st.width)} × ${fmt(st.height)} mm</span>
    <span>LED strip needed</span><span>${fmt(st.tube / 1000, 2)} m in ${st.tubes} run${st.tubes === 1 ? '' : 's'}</span>
    <span>Parts to hang</span><span>${st.groups}</span>
    <span>Back pieces</span><span>${st.backs}</span>
    <span>Lens pieces</span><span>${st.lenses}</span>
    ${st.lids ? `<span>Connector lids</span><span>${st.lids}</span>` : ''}
    <span>Filament (PETG, solid)</span><span>≈ ${fmt(st.gramsBack)} g opaque + ${fmt(st.gramsLens)} g clear</span>
  </div>${msgs.join('')}`;
}

// ---------------------------------------------------------------- build loop
let worker = null, jobId = 0;
const pending = new Map();
// a failed build gets a fresh worker: once manifold's wasm aborts, every later call in that worker fails too
function startWorker() {
  if (worker) worker.terminate();
  worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
  worker.onmessage = ({ data }) => {
    const p = pending.get(data.id); pending.delete(data.id);
    if (!p) return;
    if (data.error) { startWorker(); p.reject(new Error(data.error)); }
    else p.resolve({ ...data.result, rank: new Map(data.result.rank) });
  };
}
startWorker();
function buildInWorker(font, s) {
  return new Promise((resolve, reject) => {
    const id = ++jobId;
    pending.set(id, { resolve, reject });
    worker.postMessage({ id, settings: s, font: { id: font.id, capH: font.capH, defAdv: font.defAdv, glyphs: [...font.glyphs] } });
  });
}

let timer = null, building = false, again = false;
async function rebuild() {
  if (building) { again = true; return; }
  building = true; $('busy').hidden = false;
  try {
    const s = settings();
    save(s);
    const font = await loadFont(s.font);
    result = await buildInWorker(font, s);
    result.settings = s;
    rebuildScene(s);
    showStats();
  } catch (e) {
    console.error(e);
    $('stats').innerHTML = `<p class="msg bad">Could not build that: ${e.message}</p>`;
  } finally {
    building = false; $('busy').hidden = true;
    if (again) { again = false; rebuild(); }
  }
}
function syncJoin() {
  const whole = $('letters').value === 'whole';
  $('joinOpts').classList.toggle('off', !$('connect').checked);
  // whole letters: rail or nearest links merge straight into the letters; T/Y and tube-end joining are for broken letters
  $('joinMode').querySelector('option[value=ends]').disabled = whole;
  if (whole && $('joinMode').value === 'ends') $('joinMode').value = 'bottom';
  $('junction').disabled = whole || $('joinMode').value === 'ends';
}
function schedule() { showOutputs(); syncJoin(); updateGuide(); clearTimeout(timer); timer = setTimeout(rebuild, 250); }
for (const id of IDS) $(id).addEventListener('input', () => {
  if (id === 'color') { drawer.redraw(); if (result) { rebuildScene(settings()); save(settings()); } return; }
  if (['text', 'font', 'height', 'tracking', 'lineSpacing'].includes(id)) fitted = false;
  schedule();
});
for (const b of document.querySelectorAll('.viewbar button')) b.addEventListener('click', () => {
  view = b.dataset.view;
  document.querySelectorAll('.viewbar button').forEach(x => x.classList.toggle('on', x === b));
  drawer.show(view === 'draw');
  if (view === 'draw') { updateGuide(); return; }
  fitted = false;
  if (result) rebuildScene(result.settings);
});
$('goDraw').addEventListener('click', e => { e.preventDefault(); document.querySelector('.viewbar [data-view=draw]').click(); });

// ---------------------------------------------------------------- downloads
function download(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
const slug = t => (t.replace(/\s+/g, '-').replace(/[^\w-]/g, '').slice(0, 30) || 'sign').toLowerCase();

$('dlZip').addEventListener('click', () => {
  if (!result) return;
  const s = result.settings, st = result.stats;
  const folder = { back: 'back_opaque', lens: 'lens_translucent', lid: 'lid_opaque' };
  const files = result.sections.map(sec => ({ name: `${folder[sec.part]}/${sec.name}.stl`, data: pieceSTL(sec) }));
  files.push({ name: 'assembly_map.svg', data: assemblyMap(result.paths, result.sections, result.prof.W, title(s)) });
  files.push({ name: 'README.txt', data: readme(s, st) });
  download(zip(files), `neon-${slug(s.text.trim() ? s.text : 'drawing')}.zip`);
});
$('dlTest').addEventListener('click', () => {
  const s = settings();
  const files = testPieces(s).map(p => ({ name: `${p.name}.stl`, data: pieceSTL(p) }));
  files.push({ name: 'README.txt', data: `Clip test pieces, tube ${s.tube} mm, snap clearance ${s.clearance} mm.\nPrint the back flat (floor down) in opaque filament and the lens skirt-down in translucent PETG.\nSnap the lens on from the top. Too tight: raise Snap clearance by 0.05. Loose: lower it.\n` });
  download(zip(files), `neon-clip-test-${s.tube}mm-${s.clearance}.zip`);
});

function readme(s, st) {
  const one = st.groups === 1;
  return `Neon sign ${title(s)}  (${fontName(s.font)})
Size ${fmt(st.width)} x ${fmt(st.height)} mm, tube ${s.tube} mm, letter height ${s.height} mm.
${one ? 'Everything joins into one piece.' : `${st.groups} separate parts (A-, B-, ... in the file names).`}

PARTS
  back_opaque/       ${st.backs} pieces  - print floor-down, opaque PETG/PLA, no supports
  lens_translucent/  ${st.lenses} pieces  - print skirt-down (dome up), translucent/natural PETG,
                                  2 walls; no supports needed
  lid_opaque/        ${st.lids} pieces  - flat lids for the dark connector runs. Files are laid
                                  plate-down: print as they come, opaque, no supports.
  Names: B07 = back section 7, L03 = lens 3, C02 = connector lid 2 (in order along the run).
  ${st.whole ? 'Letters are whole: strokes merge where they touch or cross.\n  ' : ''}Joined with ${s.joinMode === 'bottom' ? 'a dark rail along the bottom' : s.joinMode === 'nearest' ? 'connectors between the nearest points' : 'connectors from tube end to tube end'}${s.joinMode !== 'ends' ? `, ${s.junction} junctions` : ''}.
  ${st.knees ? `KNEES: J03-B / J03-L / J03-C are the back, lens and lid of knee 3: a joint (a T, an X, a letter
  standing on the rail) with a short stub of every tube that meets there, walls opened inside so light and
  wires pass through. Every other piece is a plain run that butts square onto a stub end or onto the
  next run. The lens/lid over a knee reaches ~30 mm past the knee's back, bridging that seam.
  ` : ''}${st.junctions ? `A name like A-B02+H-B01 is a piece where channels meet (a T, an X, a letter on the
  rail): printed as one, walls opened inside so light and wires pass through.
  ${st.butts ? `${st.butts} place(s) would have made a piece too big for the bed: there the pieces simply
  butt together (a name ending a, b, ... is one of several parts cut that way) - glue them.` : ''}` : ''}
  The back is one continuous channel. Lens and lid cuts sit between back cuts,
  so every top piece locks two backs together.
  assembly_map.svg is 1:1 scale: print it tiled or use it as a wall template.

LEDs AND WIRES
  ${fmt(st.tube / 1000, 2)} m of strip in ${st.tubes} lit runs. The strip lies flat on the floor of the back,
  so it bends sideways around the letters: use "S-shape" / zigzag bendable strip, 6-10 mm wide,
  stuck down the middle of the floor with its own adhesive.
  ${fmt(st.dark / 1000, 2)} m of dark connector carries a 2-core wire from one lit run to the next.
  Solder each strip to the 2-core (all in parallel). Feed power at one free end
  (drill a hole for the cable in the end wall or the floor there).

ASSEMBLY
  1. Lay the back pieces out on the map, glue the butt joints (CA or PETG-friendly epoxy).
  2. Lay the 2-core wire through the whole channel, stick the strips down, solder, test.
  3. Snap the lens pieces on the lit runs and the flat lids on the dark runs.
  4. Mount: screws through the back floor before the tops go on, or double-sided tape.

Snap clearance ${s.clearance} mm. Test it first with the clip test pieces.
`;
}

// ---------------------------------------------------------------- persistence
function save(s) { try { localStorage.setItem('neonSign', JSON.stringify(s)); } catch {} }
function restore() {
  try {
    const s = JSON.parse(localStorage.getItem('neonSign') || 'null');
    if (s && s.drawing) drawer.strokes = s.drawing;
    if (s) for (const id of IDS) if (s[id] != null && $(id)) { if ($(id).type === 'checkbox') $(id).checked = !!s[id]; else $(id).value = s[id]; }
  } catch {}
}

showOutputs();
syncJoin();
resize();
rebuild();
