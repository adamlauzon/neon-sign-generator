// Builds the sign off the main thread so the page stays responsive.
import { buildSign } from './build.js';
import { loadManifold } from './solid.js';

const ready = loadManifold(new URL('../vendor/manifold/manifold.js', import.meta.url).href);

self.onmessage = async ({ data }) => {
  const { id, font, settings } = data;
  try {
    await ready;
    const r = buildSign({ ...font, glyphs: new Map(font.glyphs) }, settings);
    const transfer = [];
    for (const s of r.sections) transfer.push(s.mesh.pos.buffer, s.mesh.idx.buffer);
    // the profile carries small helper functions (end-seal maps) that can't cross to the page: send plain data
    const prof = JSON.parse(JSON.stringify(r.prof));
    self.postMessage({ id, result: { ...r, prof, rank: [...r.rank] } }, transfer);
  } catch (e) {
    self.postMessage({ id, error: e.message });
  }
};
