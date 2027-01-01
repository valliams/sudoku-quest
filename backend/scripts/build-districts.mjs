/**
 * Builds src/data/districts-<ISO2>.json from geoBoundaries (https://www.geoboundaries.org).
 *   npm run districts -- IN IND
 * Any country file in src/data is picked up by the server automatically.
 */
import fs from 'node:fs';

const [iso2, iso3] = process.argv.slice(2);
if (!/^[A-Z]{2}$/.test(iso2 ?? '') || !/^[A-Z]{3}$/.test(iso3 ?? '')) {
  console.error('Usage: npm run districts -- <ISO2> <ISO3>, e.g. IN IND');
  process.exit(1);
}
/** Coordinates are stored as integers in units of 0.001 degrees (about 100 m). */
const SCALE = 1000;
const TOLERANCE = 3;

async function load(level) {
  const meta = await (await fetch(`https://www.geoboundaries.org/api/current/gbOpen/${iso3}/${level}/`)).json();
  const geo = await (await fetch(meta.simplifiedGeometryGeoJSON)).json();
  const shapes = geo.features.map((f) => ({
    name: f.properties.shapeName.replace(/\s*\(.*\)$/, '').trim(),
    polygons: f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates,
  }));
  return { shapes, credit: `${meta.boundarySource} via geoBoundaries (${meta.boundaryLicense})` };
}

const inRing = (x, y, ring) => {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [x1, y1] = ring[i];
    const [x2, y2] = ring[j];
    if (y1 > y !== y2 > y && x < ((x2 - x1) * (y - y1)) / (y2 - y1) + x1) inside = !inside;
  }
  return inside;
};

/** Douglas-Peucker, without recursion. */
function simplify(points) {
  const keep = new Uint8Array(points.length);
  keep[0] = keep[points.length - 1] = 1;
  // A ring starts where it ends, so split it at its farthest point first.
  const stack = [[0, points.length - 1]];
  while (stack.length > 0) {
    const [a, b] = stack.pop();
    const [ax, ay] = points[a];
    const dx = points[b][0] - ax;
    const dy = points[b][1] - ay;
    const length = Math.hypot(dx, dy);
    let far = 0;
    let index = -1;
    for (let i = a + 1; i < b; i++) {
      const px = points[i][0] - ax;
      const py = points[i][1] - ay;
      const d = length === 0 ? Math.hypot(px, py) : Math.abs(px * dy - py * dx) / length;
      if (d > far) [far, index] = [d, i];
    }
    if (far > TOLERANCE) {
      keep[index] = 1;
      stack.push([a, index], [index, b]);
    }
  }
  return points.filter((_, i) => keep[i]);
}

const [districts, states] = await Promise.all([load('ADM2'), load('ADM1')]);
const shapes = districts.shapes.map(({ name, polygons }) => {
  // The state containing most of the district's outline.
  const votes = new Map();
  const outline = polygons.flatMap((p) => p[0]);
  for (let i = 0; i < outline.length; i += Math.max(1, Math.floor(outline.length / 40))) {
    const [x, y] = outline[i];
    const state = states.shapes.find((s) => s.polygons.some((p) => inRing(x, y, p[0])));
    if (state) votes.set(state.name, (votes.get(state.name) ?? 0) + 1);
  }
  const state = [...votes].sort((a, b) => b[1] - a[1])[0]?.[0] ?? '';
  const rings = polygons
    .flat()
    .map((ring) => simplify(ring.map(([x, y]) => [Math.round(x * SCALE), Math.round(y * SCALE)])))
    .filter((ring) => ring.length >= 4)
    .map((ring) => ring.flat());
  return { name, state, rings };
});

const seen = new Map();
for (const s of shapes) seen.set(`${s.state}/${s.name}`, (seen.get(`${s.state}/${s.name}`) ?? 0) + 1);
console.log('Districts:', shapes.length, '| without state:', shapes.filter((s) => !s.state).map((s) => s.name));
console.log('Same name twice in one state:', [...seen].filter(([, n]) => n > 1));
console.log('Without outline:', shapes.filter((s) => s.rings.length === 0).map((s) => s.name));

const file = new URL(`../src/data/districts-${iso2}.json`, import.meta.url);
fs.writeFileSync(file, JSON.stringify({ credits: [districts.credit, states.credit], shapes }));
console.log(`Wrote ${file.pathname} (${Math.round(fs.statSync(file).size / 1024)} KB)`);
