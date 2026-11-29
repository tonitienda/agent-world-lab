// Hand-drawn SVG art for the Freeciv first cut: textured terrain with coasts,
// little towns for cities, unit figures by type, borders and combat markers.
// Everything is drawn in map pixels (TILE per tile) so the camera can zoom in.

export const TILE = 40;

type Tile = [number, number, string];
const WATER = new Set(['Deep Ocean', 'Ocean', 'Lake', 'Inaccessible']);
const BASE: Record<string, string> = {'Deep Ocean': '#1b3650', Ocean: '#25507a', Lake: '#3a6f99', Inaccessible: '#111',
  Grassland: '#6c9a4b', Plains: '#a1a75a', Desert: '#d9c38a', Tundra: '#a8ad9f', Glacier: '#e6eef1', Forest: '#557f43', Jungle: '#4b8250',
  Swamp: '#5f7352', Hills: '#94905d', Mountains: '#8a8273'};

/** Deterministic noise in [0, 1) per tile and salt, so every frame draws the same details. */
function rand(x: number, y: number, k = 0): number {
  let h = (x * 374761393 + y * 668265263 + k * 2147483647) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function shade(hex: string, f: number): string {
  const n = parseInt(hex.slice(1), 16);
  const c = [n >> 16, (n >> 8) & 255, n & 255].map(v => Math.max(0, Math.min(255, Math.round(f >= 0 ? v + (255 - v) * f : v * (1 + f)))));
  return `#${c.map(v => v.toString(16).padStart(2, '0')).join('')}`;
}

function decoration(x: number, y: number, name: string): string {
  const X = x * TILE, Y = y * TILE, r = (k: number) => rand(x, y, k);
  const at = (k: number, lo = 6, hi = 34) => lo + r(k) * (hi - lo);
  switch (name) {
    case 'Grassland': return [0, 1, 2].map(i => { const a = X + at(i * 2), b = Y + at(i * 2 + 1, 12, 36);
      return `<path d="M${a} ${b}l-2 -6M${a + 2} ${b}l0 -7M${a + 4} ${b}l2 -6" stroke="#4d7a34" stroke-width="1.6" fill="none" stroke-linecap="round"/>`; }).join('');
    case 'Plains': return [0, 1, 2].map(i => { const a = X + at(i * 2), b = Y + at(i * 2 + 1, 12, 36);
      return `<path d="M${a} ${b}l0 -8" stroke="#7c7a35" stroke-width="1.4"/><ellipse cx="${a}" cy="${b - 9}" rx="1.8" ry="3.2" fill="#d8cf73"/>`; }).join('');
    case 'Forest': return [[10, 24], [26, 20], [18, 33]].map(([a, b], i) => { const px = X + a! + (r(i) - 0.5) * 6, py = Y + b! + (r(i + 5) - 0.5) * 4;
      return `<rect x="${px - 1.5}" y="${py}" width="3" height="5" fill="#5b3b22"/><path d="M${px} ${py - 15}L${px + 8} ${py + 1}L${px - 8} ${py + 1}Z" fill="#2d5a2b"/>`
        + `<path d="M${px} ${py - 15}L${px - 8} ${py + 1}L${px - 2} ${py + 1}Z" fill="#3e7b3a"/>`; }).join('');
    case 'Jungle': return [[13, 18], [27, 26], [14, 31]].map(([a, b], i) => { const px = X + a!, py = Y + b! + (r(i) - 0.5) * 4;
      return `<circle cx="${px}" cy="${py}" r="8" fill="#2c6a3d"/><circle cx="${px - 2.5}" cy="${py - 2.5}" r="4" fill="#4c9a56"/>`; }).join('');
    case 'Hills': return `<path d="M${X + 3} ${Y + 32}Q${X + 13} ${Y + 12} ${X + 23} ${Y + 32}Z" fill="#a8a26b" stroke="#6f6b42" stroke-width="1.5"/>`
      + `<path d="M${X + 17} ${Y + 30}Q${X + 27} ${Y + 14} ${X + 37} ${Y + 30}Z" fill="#9b955f" stroke="#6f6b42" stroke-width="1.5"/>`;
    case 'Mountains': { const h = 4 + r(1) * 4;
      return `<path d="M${X + 2} ${Y + 35}L${X + 17} ${Y + h}L${X + 32} ${Y + 35}Z" fill="#9b9488"/><path d="M${X + 17} ${Y + h}L${X + 32} ${Y + 35}L${X + 20} ${Y + 35}Z" fill="#6f695f"/>`
        + `<path d="M${X + 17} ${Y + h}L${X + 12.5} ${Y + h + 9}L${X + 16} ${Y + h + 7}L${X + 18} ${Y + h + 10}L${X + 21.5} ${Y + h + 9}Z" fill="#f4f4f0"/>`
        + `<path d="M${X + 22} ${Y + 35}L${X + 31} ${Y + 18}L${X + 39} ${Y + 35}Z" fill="#8a8377"/>`; }
    case 'Desert': return `<path d="M${X + 4} ${Y + 18}q8 -6 16 0M${X + 16} ${Y + 30}q9 -6 18 0" stroke="#b99f62" stroke-width="2" fill="none"/>`
      + (r(3) < 0.3 ? `<path d="M${X + 30} ${Y + 16}v-9M${X + 30} ${Y + 12}h-4v-3M${X + 30} ${Y + 10}h3v-3" stroke="#5f8a45" stroke-width="2.4" fill="none" stroke-linecap="round"/>` : '');
    case 'Swamp': return `<ellipse cx="${X + 14}" cy="${Y + 26}" rx="9" ry="4" fill="#4b6869"/><ellipse cx="${X + 29}" cy="${Y + 15}" rx="6" ry="3" fill="#4b6869"/>`
      + `<path d="M${X + 24} ${Y + 32}l-1 -9M${X + 27} ${Y + 32}l1 -10M${X + 9} ${Y + 16}l0 -8" stroke="#3f5a2a" stroke-width="1.6"/>`;
    case 'Tundra': return [0, 1, 2, 3].map(i => `<circle cx="${X + at(i)}" cy="${Y + at(i + 9)}" r="1.4" fill="#d8dcd2"/>`).join('');
    case 'Glacier': return `<path d="M${X + 8} ${Y + 12}l9 7l-3 9M${X + 26} ${Y + 8}l-4 10l8 9" stroke="#b5c8d1" stroke-width="1.6" fill="none"/>`;
    case 'Ocean': case 'Deep Ocean': return r(7) < 0.45 ? `<path d="M${X + at(1, 4, 22)} ${Y + at(2, 10, 32)}q4 -4 8 0q4 4 8 0" stroke="#ffffff22" stroke-width="1.6" fill="none"/>` : '';
    default: return '';
  }
}

/** Static terrain layer (drawn once): textured tiles, coastlines, decorations. */
export function terrainLayer(terrain: {width: number; height: number; tiles: Tile[]}): string {
  const at = new Map(terrain.tiles.map(([x, y, n]) => [`${x},${y}`, n]));
  const water = (x: number, y: number) => { const n = at.get(`${x},${y}`); return n === undefined || WATER.has(n); };
  const base = terrain.tiles.map(([x, y, n]) => `<rect x="${x * TILE}" y="${y * TILE}" width="${TILE + 0.5}" height="${TILE + 0.5}" fill="${shade(BASE[n] ?? '#555', (rand(x, y, 9) - 0.5) * 0.1)}"/>`).join('');
  // Coast: a sand strip on the land side and foam on the water side of every land/water edge.
  const coast: string[] = [];
  for (const [x, y, n] of terrain.tiles) {
    if (WATER.has(n)) continue;
    const X = x * TILE, Y = y * TILE;
    const edges: [boolean, string, string][] = [
      [water(x, y - 1), `M${X} ${Y}h${TILE}`, `M${X} ${Y - 3}h${TILE}`], [water(x, y + 1), `M${X} ${Y + TILE}h${TILE}`, `M${X} ${Y + TILE + 3}h${TILE}`],
      [water(x - 1, y), `M${X} ${Y}v${TILE}`, `M${X - 3} ${Y}v${TILE}`], [water(x + 1, y), `M${X + TILE} ${Y}v${TILE}`, `M${X + TILE + 3} ${Y}v${TILE}`]];
    for (const [is, sand, foam] of edges) if (is) coast.push(`<path d="${sand}" stroke="#e0cf98" stroke-width="7"/><path d="${foam}" stroke="#ffffff44" stroke-width="2"/>`);
  }
  const deco = terrain.tiles.map(([x, y, n]) => decoration(x, y, n)).join('');
  return base + deco + coast.join('');
}

/** Territory: a faint wash plus a solid line where the owner changes. */
export function bordersLayer(borders: [number, number, number][], color: (owner: number) => string): string {
  const owner = new Map(borders.map(([x, y, o]) => [`${x},${y}`, o]));
  const wash = borders.map(([x, y, o]) => `<rect x="${x * TILE}" y="${y * TILE}" width="${TILE}" height="${TILE}" fill="${color(o)}" fill-opacity="0.16"/>`).join('');
  const lines = borders.flatMap(([x, y, o]) => {
    const X = x * TILE, Y = y * TILE, c = color(o), out: string[] = [];
    if (owner.get(`${x},${y - 1}`) !== o) out.push(`M${X + 2} ${Y + 2}h${TILE - 4}`);
    if (owner.get(`${x},${y + 1}`) !== o) out.push(`M${X + 2} ${Y + TILE - 2}h${TILE - 4}`);
    if (owner.get(`${x - 1},${y}`) !== o) out.push(`M${X + 2} ${Y + 2}v${TILE - 4}`);
    if (owner.get(`${x + 1},${y}`) !== o) out.push(`M${X + TILE - 2} ${Y + 2}v${TILE - 4}`);
    return out.length ? [`<path d="${out.join('')}" stroke="${c}" stroke-width="2.5" stroke-dasharray="6 3" fill="none" opacity="0.95"/>`] : [];
  }).join('');
  return wash + lines;
}

/** A white glyph for a unit type, drawn in a 24x24 box centred on (0, 0). */
export function glyph(type: string): string {
  const s = 'stroke="#fff" stroke-width="2.2" fill="none" stroke-linecap="round" stroke-linejoin="round"';
  switch (type) {
    case 'Warriors': return `<path d="M-6 7L4 -3" ${s}/><ellipse cx="5" cy="-5" rx="3.5" ry="4.5" fill="#fff" transform="rotate(45 5 -5)"/>`;
    case 'Phalanx': case 'Pikemen': return `<path d="M-7 -7h10v6q0 7 -5 9q-5 -2 -5 -9z" fill="#fff"/><path d="M6 9V-9M6 -9l-2 3M6 -9l2 3" ${s}/>`;
    case 'Archers': return `<path d="M-3 -9q10 9 0 18" ${s}/><path d="M-3 -9V9" stroke="#fff" stroke-width="1.2"/><path d="M-8 0H8M8 0l-3 -2.5M8 0l-3 2.5" ${s}/>`;
    case 'Horsemen': case 'Chariot': case 'Knights': return `<path d="M-6 9l1 -8q-2 -6 3 -9l2 -3l1 3q6 1 7 7l-3 1l-3 -3l-1 5l1 7z" fill="#fff"/>`;
    case 'Legion': return `<path d="M-6 8L7 -7M-7 2l7 7M5 -9l3 -1l-1 3" ${s}/>`;
    case 'Catapult': return `<circle cx="-5" cy="6" r="3" ${s}/><circle cx="5" cy="6" r="3" ${s}/><path d="M-8 2H8M-2 2L6 -8" ${s}/><circle cx="6" cy="-8" r="2.5" fill="#fff"/>`;
    case 'Settlers': return `<path d="M-8 1L0 -7L8 1M-6 0v8h12v-8" ${s}/><rect x="-2" y="3" width="4" height="5" fill="#fff"/>`;
    case 'Workers': return `<path d="M-6 8L5 -3M2 -8q6 0 7 6" ${s}/>`;
    case 'Explorer': return `<circle r="8" ${s}/><path d="M0 -6L2.5 0L0 6L-2.5 0Z" fill="#fff"/>`;
    case 'Trireme': return `<path d="M-9 2h18l-4 6h-10z" fill="#fff"/><path d="M0 2V-9l6 7h-6" ${s}/>`;
    default: return `<circle r="4" fill="#fff"/>`;
  }
}
const STRENGTH = ['Catapult', 'Legion', 'Knights', 'Chariot', 'Horsemen', 'Archers', 'Pikemen', 'Phalanx', 'Warriors', 'Trireme', 'Settlers', 'Workers', 'Explorer'];
const rank = (t: string) => { const i = STRENGTH.indexOf(t); return i < 0 ? STRENGTH.length : i; };

/** Unit tokens outside cities: the strongest unit of each stack, with a count badge. */
export function unitsLayer(units: {owner: number; type: string; x: number; y: number}[], cityTiles: Set<string>, color: (owner: number) => string): string {
  const stacks = new Map<string, {owner: number; types: string[]; x: number; y: number}>();
  for (const u of units) { const k = `${u.x},${u.y}`; const s = stacks.get(k) ?? {owner: u.owner, types: [], x: u.x, y: u.y}; s.types.push(u.type); stacks.set(k, s); }
  return [...stacks.values()].filter(s => !cityTiles.has(`${s.x},${s.y}`)).map(s => {
    const top = [...s.types].sort((a, b) => rank(a) - rank(b))[0]!, cx = s.x * TILE + 20, cy = s.y * TILE + 20, c = color(s.owner);
    return `<g transform="translate(${cx} ${cy})"><ellipse cx="0" cy="13" rx="11" ry="3.5" fill="#0006"/>`
      + `<circle r="13" fill="${c}" stroke="#1a1a1a" stroke-width="2.5"/><circle r="13" fill="none" stroke="${shade(c, 0.45)}" stroke-width="1.2" stroke-dasharray="2 2"/>`
      + `<g transform="scale(0.78)">${glyph(top)}</g>`
      + (s.types.length > 1 ? `<circle cx="11" cy="-11" r="7" fill="#faf9f5" stroke="#1a1a1a" stroke-width="1.5"/><text x="11" y="-7.5" font-size="10" font-weight="800" text-anchor="middle" fill="#1a1a1a">${s.types.length}</text>` : '')
      + `</g>`;
  }).join('');
}

const esc = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** A city: a little town whose houses grow with its size, a banner, walls for the Crown, and a name plate. */
export function cityArt(c: {x: number; y: number; size: number; name: string}, color: string, opts: {walls?: boolean; defenders?: number} = {}): string {
  const X = c.x * TILE, Y = c.y * TILE, roof = shade(color, -0.25);
  const spots = [[20, 22], [11, 26], [29, 26], [14, 15], [27, 15], [20, 31]];
  const houses = spots.slice(0, Math.min(6, Math.max(2, c.size + 1))).sort((a, b) => a[1]! - b[1]!).map(([a, b], i) => {
    const w = i === 0 ? 10 : 8, h = i === 0 ? 8 : 6, hx = X + a! - w / 2, hy = Y + b! - h / 2;
    return `<rect x="${hx}" y="${hy}" width="${w}" height="${h}" fill="#eee4cc" stroke="#5a4a36" stroke-width="1"/>`
      + `<path d="M${hx - 1.5} ${hy}L${hx + w / 2} ${hy - h * 0.8}L${hx + w + 1.5} ${hy}Z" fill="${roof}" stroke="#3a2e22" stroke-width="1"/>`;
  }).join('');
  const walls = opts.walls ? `<rect x="${X + 2}" y="${Y + 5}" width="36" height="32" rx="3" fill="none" stroke="#b9b2a2" stroke-width="4"/>`
    + [4, 13, 22, 31].map(a => `<rect x="${X + a}" y="${Y + 1}" width="5" height="5" fill="#b9b2a2" stroke="#5f5a50" stroke-width="0.8"/>`).join('') : '';
  const flag = `<path d="M${X + 5} ${Y + 20}V${Y - 6}" stroke="#3a2e22" stroke-width="1.6"/><path d="M${X + 5} ${Y - 6}h11l-3 4l3 4h-11z" fill="${color}" stroke="#1a1a1a" stroke-width="1"/>`;
  const label = esc(c.name), w = Math.max(44, label.length * 8.6 + 30);
  const plate = `<g transform="translate(${X + 20} ${Y + 45}) scale(0.8)"><rect x="${-w / 2}" y="-10" width="${w}" height="20" rx="10" fill="#1d1c1aee" stroke="${color}" stroke-width="2"/>`
    + `<circle cx="${-w / 2 + 10}" cy="0" r="8" fill="${color}"/><text x="${-w / 2 + 10}" y="4" font-size="11" font-weight="800" text-anchor="middle" fill="#111">${c.size}</text>`
    + `<text x="${-w / 2 + 22}" y="4.5" font-size="13" font-weight="700" fill="#faf9f5">${label}</text></g>`;
  return `<ellipse cx="${X + 20}" cy="${Y + 24}" rx="18" ry="14" fill="#b7a27a" opacity="0.85"/>${walls}${houses}${flag}${plate}`;
}

/** A gold crown floating over a tile. */
export function crownArt(x: number, y: number): string {
  const cx = x * TILE + 20, cy = y * TILE - 2;
  return `<g transform="translate(${cx} ${cy})"><path d="M-12 0V-13L-6 -6L0 -16L6 -6L12 -13V0Z" fill="#f5c542" stroke="#3a2e10" stroke-width="1.8"/>`
    + `<circle cx="0" cy="-16" r="2" fill="#e04848"/><rect x="-12" y="-2" width="24" height="4" fill="#d9a92c" stroke="#3a2e10" stroke-width="1.2"/></g>`;
}

/** A clash marker on the target tile, with a dashed arrow from the attacker. */
export function combatArt(from: {x: number; y: number} | undefined, to: {x: number; y: number}, won: boolean): string {
  const tx = to.x * TILE + 20, ty = to.y * TILE + 20;
  const arrow = from ? `<path d="M${from.x * TILE + 20} ${from.y * TILE + 20}Q${(from.x + to.x) * TILE / 2 + 20} ${Math.min(from.y, to.y) * TILE} ${tx} ${ty}" stroke="#ff5a4a" stroke-width="3" stroke-dasharray="7 5" fill="none"/>` : '';
  const burst = Array.from({length: 10}, (_, i) => { const a = (i / 10) * Math.PI * 2, r = i % 2 ? 14 : 26; return `${tx + Math.cos(a) * r},${ty + Math.sin(a) * r}`; }).join(' ');
  return `${arrow}<polygon points="${burst}" fill="${won ? '#ffd65a' : '#ff5a4a'}" fill-opacity="0.85" stroke="#2a0f0a" stroke-width="2"/>`
    + `<g transform="translate(${tx} ${ty})"><path d="M-8 8L8 -8M-8 -8L8 8" stroke="#1a1a1a" stroke-width="3.5" stroke-linecap="round"/><path d="M-8 8L8 -8M-8 -8L8 8" stroke="#fff" stroke-width="1.6" stroke-linecap="round"/></g>`;
}

/** A city that just changed hands or was founded: glow, pulse rings (animated by id p1/p2) and a ribbon. */
export function highlightArt(h: {x: number; y: number; label: string; color: string; from?: string}): string {
  const cx = h.x * TILE + 20, cy = h.y * TILE + 20, w = h.label.length * 10 + 34;
  return `<circle cx="${cx}" cy="${cy}" r="30" fill="none" stroke="${h.color}" stroke-width="8" opacity="0.55"/>`
    + `<circle id="p1" cx="${cx}" cy="${cy}" r="22" fill="none" stroke="#fff" stroke-width="5" opacity="0"/>`
    + `<circle id="p2" cx="${cx}" cy="${cy}" r="22" fill="none" stroke="${h.color}" stroke-width="5" opacity="0"/>`
    + `<g transform="translate(${cx} ${cy - 44})"><path d="M${-w / 2 - 8} 0l8 -12h${w}l8 12l-8 12h${-w}z" fill="${h.color}" stroke="#1a1a1a" stroke-width="2.5"/>`
    + (h.from ? `<rect x="${-w / 2 - 2}" y="-6" width="8" height="12" fill="${h.from}" stroke="#1a1a1a" stroke-width="1.5"/><path d="M${-w / 2 + 9} 0h5m-2 -3l3 3l-3 3" stroke="#1a1a1a" stroke-width="2" fill="none"/>` : '')
    + `<text x="${h.from ? 8 : 0}" y="5.5" font-size="15" font-weight="900" text-anchor="middle" fill="#111" letter-spacing="1">${h.label}</text></g>`;
}

/** Small action icons for captions (white on the speaker's colour). */
export function actionIcon(kind: string, size: number): string {
  const s = 'stroke="#fff" stroke-width="2.6" fill="none" stroke-linecap="round" stroke-linejoin="round"';
  const body: Record<string, string> = {
    attack: `<path d="M-8 8L8 -8M3 -9l6 0l0 6M-8 -8L8 8M-9 3l0 6l6 0" ${s}/>`,
    war: `<path d="M0 -10q7 7 3 12q5 -2 3 -6q5 6 0 12q-6 4 -12 0q-5 -6 1 -12q0 4 3 5q-3 -6 2 -11z" fill="#fff"/>`,
    treaty: `<path d="M-8 -9h13q3 0 3 3v15h-13q-3 0 -3 -3z" ${s}/><path d="M-4 -4h8M-4 0h8M-4 4h5" stroke="#fff" stroke-width="1.8"/>`,
    city: `<path d="M-9 9V-1l5 -5l5 5V9M1 9V-4l4 -4l4 4V9M-9 9h18" ${s}/>`,
    move: `<path d="M-9 0h16M3 -6l6 6l-6 6" ${s}/>`,
    fortify: `<path d="M-7 -8h14v7q0 8 -7 11q-7 -3 -7 -11z" ${s}/>`,
    automate: `<circle r="4" ${s}/><path d="M0 -10v4M0 6v4M-10 0h4M6 0h4M-7 -7l3 3M4 4l3 3M7 -7l-3 3M-4 4l-3 3" ${s}/>`,
    build: `<path d="M-8 8l9 -9M-2 -9l7 0l4 4l-4 4l-7 -7z" ${s}/>`,
    research: `<path d="M-3 -9h6M-2 -9v6l-6 11h16l-6 -11v-6" ${s}/>`,
    turn: `<path d="M-6 -9h12M-6 9h12M-5 -9q0 6 5 9q-5 3 -5 9M5 -9q0 6 -5 9q5 3 5 9" ${s}/>`,
    message: `<path d="M-9 -7h18v11h-10l-5 5v-5h-3z" ${s}/>`,
    diary: `<path d="M-8 -9h12q4 0 4 4v14h-12q-4 0 -4 -4z" ${s}/><rect x="-3" y="-1" width="6" height="5" fill="#fff"/><path d="M-2 -1v-2q2 -3 4 0v2" stroke="#fff" stroke-width="1.6" fill="none"/>`,
    captured: `<path d="M-8 10V-10M-8 -9h14l-4 5l4 5h-14" ${s}/>`,
    report: `<path d="M-9 -3l12 -6v18l-12 -6zM-9 -3v6M3 -4q6 4 0 8" stroke="#8a6d1c" stroke-width="2.6" fill="none" stroke-linejoin="round"/>`,
  };
  return `<svg width="${size}" height="${size}" viewBox="-12 -12 24 24">${body[kind] ?? body.turn}</svg>`;
}
