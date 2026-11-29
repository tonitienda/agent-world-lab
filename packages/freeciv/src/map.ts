import {DIR8} from './protocol.js';

/** Terrain rule names that only boats can enter. */
export const WATER = new Set(['Lake', 'Ocean', 'Deep Ocean', 'Inaccessible']);
/** Classic-ruleset units that move on water. Everything else moves on land. */
export const NAVAL = new Set(['Trireme', 'Caravel', 'Galleon', 'Frigate', 'Ironclad', 'Destroyer', 'Cruiser', 'AEGIS Cruiser', 'Battleship',
  'Submarine', 'Carrier', 'Transport']);

const TERRAIN_CHAR: Record<string, string> = {
  Lake: '~', Ocean: '~', 'Deep Ocean': '~', Inaccessible: '~',
  Grassland: '.', Plains: '.', Desert: ':', Tundra: ':', Glacier: ':',
  Forest: 'f', Jungle: 'f', Swamp: 'f', Hills: 'h', Mountains: 'M',
};

export type MapTile = {x: number; y: number; terrain: string; known: boolean};
export type MapMarker = {x: number; y: number; char: string};

/**
 * A text map of what one player knows. Unknown tiles are blank. Markers
 * (cities and units, one letter per civilization) are drawn over the terrain.
 */
export function renderTextMap(width: number, height: number, tiles: MapTile[], markers: MapMarker[]): string[] {
  const grid = Array.from({length: height}, () => Array.from({length: width}, () => ' '));
  for (const t of tiles) if (t.known) grid[t.y]![t.x] = TERRAIN_CHAR[t.terrain] ?? '?';
  for (const m of markers) if (grid[m.y]?.[m.x] !== undefined) grid[m.y]![m.x] = m.char;
  const tens = Array.from({length: width}, (_, x) => (x % 10 === 0 ? String(Math.floor(x / 10) % 10) : ' ')).join('');
  const ones = Array.from({length: width}, (_, x) => String(x % 10)).join('');
  return [`    ${tens}`, `    ${ones}`, ...grid.map((row, y) => `${String(y).padStart(3)} ${row.join('')}`)];
}

export type PathQuery = {
  width: number; height: number;
  from: {x: number; y: number}; to: {x: number; y: number};
  /** Movement cost (whole move points) to enter a tile, or undefined if it cannot be entered. */
  cost(x: number, y: number): number | undefined;
};

/** Cheapest 8-way path. Returns direction8 steps, or undefined when the target is unreachable over known terrain. */
export function findPath(q: PathQuery): {dirs: number[]; cost: number} | undefined {
  const {width, height, from, to} = q;
  const index = (x: number, y: number) => y * width + x;
  const best = new Map<number, number>([[index(from.x, from.y), 0]]);
  const via = new Map<number, {prev: number; dir: number}>();
  // Small maps: a sorted frontier is plenty.
  const frontier: {i: number; cost: number}[] = [{i: index(from.x, from.y), cost: 0}];
  const target = index(to.x, to.y);
  while (frontier.length) {
    frontier.sort((a, b) => a.cost - b.cost);
    const {i, cost} = frontier.shift()!;
    if (i === target) break;
    if (cost > (best.get(i) ?? Infinity)) continue;
    const x = i % width, y = Math.floor(i / width);
    DIR8.forEach(([dx, dy], dir) => {
      const nx = x + dx, ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= width || ny >= height) return;
      const step = q.cost(nx, ny);
      if (step === undefined) return;
      const ni = index(nx, ny), next = cost + step;
      if (next < (best.get(ni) ?? Infinity)) { best.set(ni, next); via.set(ni, {prev: i, dir}); frontier.push({i: ni, cost: next}); }
    });
  }
  if (!best.has(target)) return undefined;
  const dirs: number[] = [];
  for (let i = target; i !== index(from.x, from.y);) { const step = via.get(i)!; dirs.unshift(step.dir); i = step.prev; }
  return {dirs, cost: best.get(target)!};
}

/** Chebyshev distance: the number of single moves between two tiles. */
export function distance(a: {x: number; y: number}, b: {x: number; y: number}): number {
  return Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
}

/** Strips Freeciv chat markup ([c fg=..], [l tgt=city name="Uruk" /]) down to readable text. */
export function plainText(message: string): string {
  return message.replace(/\[l [^\]]*name="([^"]*)"[^\]]*\/\]/g, '$1').replace(/\[\/?[a-z]+[^\]]*\]/g, '').trim();
}
