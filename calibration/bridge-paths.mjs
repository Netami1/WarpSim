// Read the saved Bambu CLI slices used for these experiments (M83, linear moves).
// node calibration/bridge-paths.mjs [other plate_1.gcode ...]
import { readFileSync } from 'node:fs';
import { basename, dirname } from 'node:path';

function paths(file) {
  let x = 0, y = 0, speed = 0, fan = 0, layer = 0, object, feature, relative = false;
  const groups = new Map();
  for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
    if (line.startsWith('; layer num/')) layer++;
    if (line.startsWith('; start printing object')) object = line.split(': ')[1];
    if (line.startsWith('; stop printing object')) object = undefined;
    if (line.startsWith('; FEATURE: ')) feature = line.slice(11);
    if (line.startsWith('M83')) relative = true;
    if (line.startsWith('M82')) relative = false;
    if (line.startsWith('M106 S')) fan = parseFloat(line.slice(6)) / 2.55;
    if (object && /^G[23] .* E/.test(line)) throw Error('Extruding arcs are unsupported');
    if (!/^G[01] /.test(line)) continue;
    const oldX = x, oldY = y;
    let e = 0;
    for (const token of line.split(';')[0].split(' ')) {
      const n = Number(token.slice(1));
      if (token[0] === 'X') x = n;
      if (token[0] === 'Y') y = n;
      if (token[0] === 'F') speed = n / 60;
      if (token[0] === 'E') e = n;
    }
    const dx = x - oldX, dy = y - oldY, len = Math.hypot(dx, dy);
    if (!object || !len || e <= 0) continue;
    if (!relative || !speed) throw Error('Expected relative extrusion and a known feed rate');
    const key = [object, layer, feature].join('/');
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push({ x: oldX, y: oldY, dx, dy, len, e, fan, speed });
  }
  return groups;
}

// Distances between successive crossings of the preceding gyroid centerlines.
// Sample long strokes only, omitting the two ends of each stroke and turns.
function spans(strokes, support) {
  const gaps = [];
  for (const a of strokes) {
    const hits = [];
    for (const b of support) {
      const det = a.dx * b.dy - a.dy * b.dx;
      if (Math.abs(det) < 1e-9) continue;
      const x = b.x - a.x, y = b.y - a.y;
      const t = (x * b.dy - y * b.dx) / det, u = (x * a.dy - y * a.dx) / det;
      if (t > 0 && t < 1 && u >= 0 && u < 1) hits.push(t * a.len);
    }
    hits.sort((a, b) => a - b);
    for (let i = 1; i < hits.length; i++) gaps.push(hits[i] - hits[i - 1]);
  }
  gaps.sort((a, b) => a - b);
  return gaps;
}

const sum = (moves, fn) => moves.reduce((s, m) => s + fn(m), 0);
const round = n => +n.toFixed(3);
function report(file) {
  const groups = paths(file);
  for (const [key, bridge] of groups) {
    const [obj, layer, feature] = key.split('/');
    if (feature !== 'Bridge' || sum(bridge, m => m.len) < 10000) continue;
    const solid = groups.get([obj, +layer + 1, 'Internal solid infill'].join('/'));
    const sparse = groups.get([obj, +layer - 1, 'Sparse infill'].join('/'));
    if (!solid || !sparse) throw Error('Missing comparison path: ' + key);
    const strokes = bridge.filter(m => m.len > 30);
    const gaps = spans(strokes, sparse);
    if (!gaps.length) throw Error('No support crossings: ' + key);
    const long = strokes.reduce((a, b) => a.len > b.len ? a : b);
    const values = [bridge, solid].flatMap(path => {
      const time = sum(path, m => m.len / m.speed);
      return [sum(path, m => m.e), time, sum(path, m => m.fan * m.len / m.speed) / time];
    });
    console.log([basename(dirname(file)), obj, layer, ...[...values, values[0] / values[3],
      (Math.atan2(long.dy, long.dx) * 180 / Math.PI + 180) % 180, gaps.length,
      gaps[Math.floor(gaps.length / 2)], gaps[Math.floor(0.95 * gaps.length)], gaps.at(-1)].map(round)].join(','));
  }
}
const files = process.argv.slice(2);
console.log('slice,object,layer,bridge_E_mm,bridge_s,bridge_fan_pct,solid_E_mm,solid_s,solid_fan_pct,ratio,angle_deg,crossing_intervals,median_mm,p95_mm,max_mm');
for (const file of files.length ? files : ['1_PLA', '2_PETG', '3_PETG', '4_PLA'].map((tag, i) =>
  'calibration/' + (i < 2 ? 'pla-petg-h2d' : 'plate-thickness-h2d') + '/_work/' + tag + '_slice/plate_1.gcode')) report(file);
