// node helpers/plot_connect.mjs paths.json out.svg : lit tubes pink, connectors dark, ends marked
import fs from 'fs';
const C = await import('../app/js/connect.js');
const paths = JSON.parse(fs.readFileSync(process.argv[2]));
const W = +(process.env.W || 20);
const r = C.connectAll(paths, W, 3, 2);
let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
for (const p of paths) for (const [x, y] of p.pts) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
x0 -= 40; y0 -= 40; x1 += 40; y1 += 40;
const X = x => (x - x0).toFixed(1), Y = y => (y1 - y).toFixed(1);
const out = [`<svg xmlns="http://www.w3.org/2000/svg" width="${(x1 - x0) * 1.5}" height="${(y1 - y0) * 1.5}" viewBox="0 0 ${x1 - x0} ${y1 - y0}"><rect width="100%" height="100%" fill="#222"/>`];
for (const ch of r.chains) {
  let run = [], cur = null;
  const flush = () => { if (run.length > 1) out.push(`<polyline points="${run.map(q => X(q[0]) + ',' + Y(q[1])).join(' ')}" fill="none" stroke="${cur ? '#ff5fa0' : '#5a6270'}" stroke-width="${W}" stroke-linejoin="round" opacity="0.9"/>`); };
  ch.pts.forEach((q, i) => { const l = ch.lit[i]; if (l !== cur) { if (run.length) { flush(); run = [run[run.length - 1]]; } cur = l; } run.push(q); });
  flush();
}
out.push(`<text x="10" y="20" fill="#fff" font-size="14">groups ${r.groups}, connectors ${r.connectors.length}</text></svg>`);
fs.writeFileSync(process.argv[3], out.join('\n'));
console.log('groups', r.groups, 'conns', r.connectors.length);
