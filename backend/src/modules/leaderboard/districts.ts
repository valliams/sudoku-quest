import fs from 'node:fs';

const DATA_DIR = new URL('../../data/', import.meta.url);
const SCALE = 1000;
/** Outlines are simplified and phones report approximate positions, so allow a small gap (about 5 km). */
const MAX_GAP = 50;

export interface District {
  /** Stable key such as `IN/Tamil Nadu/Salem`. */
  code: string;
  name: string;
}

interface Shape extends District {
  /** Flat [x, y, x, y, …] lists in thousandths of a degree. */
  rings: number[][];
  box: [number, number, number, number];
}

let shapes: Shape[] | null = null;

function loadShapes(): Shape[] {
  const files = fs.readdirSync(DATA_DIR).filter((f) => /^districts-[A-Z]{2}\.json$/.test(f));
  return files.flatMap((file) => {
    const country = file.slice(10, 12);
    const data = JSON.parse(fs.readFileSync(new URL(file, DATA_DIR), 'utf8')) as {
      shapes: { name: string; state: string; rings: number[][] }[];
    };
    return data.shapes.map(({ name, state, rings }): Shape => {
      const box: Shape['box'] = [Infinity, Infinity, -Infinity, -Infinity];
      for (const ring of rings) {
        for (let i = 0; i < ring.length; i += 2) {
          box[0] = Math.min(box[0], ring[i]!);
          box[1] = Math.min(box[1], ring[i + 1]!);
          box[2] = Math.max(box[2], ring[i]!);
          box[3] = Math.max(box[3], ring[i + 1]!);
        }
      }
      return { code: `${country}/${state}/${name}`, name: districtName(`${country}/${state}/${name}`), rings, box };
    });
  });
}

/** `IN/Tamil Nadu/Salem` -> `Salem, Tamil Nadu`. Some states and districts share a name. */
export function districtName(code: string): string {
  const [, state, name] = code.split('/');
  return state && state !== name ? `${name}, ${state}` : (name ?? code);
}

/** Zero inside the district, otherwise the distance to its outline. */
function distanceTo(shape: Shape, x: number, y: number): number {
  let inside = false;
  let nearest = Infinity;
  for (const ring of shape.rings) {
    for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
      const [x1, y1, x2, y2] = [ring[j]!, ring[j + 1]!, ring[i]!, ring[i + 1]!];
      const [dx, dy] = [x2 - x1, y2 - y1];
      if (y1 > y !== y2 > y && x < (dx * (y - y1)) / dy + x1) inside = !inside;
      const length = dx * dx + dy * dy;
      const t = length === 0 ? 0 : Math.max(0, Math.min(1, ((x - x1) * dx + (y - y1) * dy) / length));
      nearest = Math.min(nearest, Math.hypot(x - x1 - t * dx, y - y1 - t * dy));
    }
  }
  return inside ? 0 : nearest;
}

/** The district at a position, or null where there is no district data. */
export function findDistrict(latitude: number, longitude: number): District | null {
  shapes ??= loadShapes();
  const [x, y] = [longitude * SCALE, latitude * SCALE];
  let best: District | null = null;
  let bestDistance = MAX_GAP;
  for (const shape of shapes) {
    const [x1, y1, x2, y2] = shape.box;
    if (x < x1 - MAX_GAP || x > x2 + MAX_GAP || y < y1 - MAX_GAP || y > y2 + MAX_GAP) continue;
    const distance = distanceTo(shape, x, y);
    if (distance === 0) return { code: shape.code, name: shape.name };
    if (distance < bestDistance) [best, bestDistance] = [{ code: shape.code, name: shape.name }, distance];
  }
  return best;
}
