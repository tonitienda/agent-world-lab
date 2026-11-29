// Explainers for the Freeciv video: what a line is talking about, made visible.
// - callouts: rings and labels on the units, cities and routes a line mentions, with the rest of the map dimmed;
// - unit cards: a unit's stats the first time the narration names it;
// - battle panel: attack against defence (with the defender's bonuses) for every attack;
// all in civ2civ3 numbers, the ruleset the server ran (Freeciv 3.1's default).
import {TILE, glyph} from './freeciv-art.js';

export type Point = {x: number; y: number};
/** A resolved callout in map tiles: a ring on a tile (or a dashed route) with a label. */
export type Callout = {x: number; y: number; label: string; color: string; to?: Point};

/** civ2civ3 unit stats (units.ruleset) and a one-line role for viewers. */
export const UNITS: Record<string, {a: number; d: number; m: number; role: string}> = {
  Warriors: {a: 1, d: 1, m: 1, role: 'The weakest soldier. Cheap to build.'},
  Phalanx: {a: 1, d: 2, m: 1, role: 'A defender: weak attack, twice the defence.'},
  Archers: {a: 3, d: 1, m: 1, role: 'The strongest early attacker, but fragile.'},
  Horsemen: {a: 2, d: 1, m: 2, role: 'Fast: two tiles a turn. Weak in defence.'},
  Legion: {a: 4, d: 2, m: 1, role: 'Heavy infantry: a strong attacker.'},
  Catapult: {a: 6, d: 1, m: 1, role: 'Siege engine, built to break city defences.'},
  Settlers: {a: 0, d: 1, m: 1, role: 'Founds a new city. Cannot fight.'},
};
/** Words in a line that name a unit type. */
const WORDS: [RegExp, string][] = [[/phalan|shield/i, 'Phalanx'], [/archer|\bbows?\b/i, 'Archers'], [/horse|hoove/i, 'Horsemen'],
  [/warrior/i, 'Warriors'], [/siege|catapult/i, 'Catapult'], [/legion/i, 'Legion'], [/settler/i, 'Settlers']];
export const unitsNamed = (text: string) => WORDS.filter(([re]) => re.test(text)).map(([, t]) => t);

const VET: Record<string, number> = {green: 1, veteran: 1.5, hardened: 1.75, elite: 2};
const TERRAIN: Record<string, number> = {Forest: 1.25, Jungle: 1.25, Swamp: 1.25, Hills: 1.5, Mountains: 2};

/** One attack, from the server's news line: "Your attacking green Archers failed against the Hittite veteran Phalanx !" */
export type Battle = {att: {type: string; vet: string; owner: string; color: string}; def: {type: string; vet: string; owner: string; color: string};
  won: boolean; terrain: string; city: boolean};
export function parseBattle(news: string): {att: {type: string; vet: string}; def: {type: string; vet: string}; won: boolean} | undefined {
  const m = /attacking (\w+) ([\w ]+?)\s+(succeeded|failed) against the \S+ (\w+) ([\w ]+?)\s*[.!]/.exec(news);
  return m ? {att: {vet: m[1]!, type: m[2]!.trim()}, def: {vet: m[4]!, type: m[5]!.trim()}, won: m[3] === 'succeeded'} : undefined;
}
/** Attack strength, and defence with each multiplier named (civ2civ3: README.civ2civ3, "DEFENSE"). */
export function strengths(b: Battle) {
  const A = UNITS[b.att.type]?.a ?? 1, D = UNITS[b.def.type]?.d ?? 1;
  const bonuses: [string, number][] = [];
  if ((VET[b.def.vet] ?? 1) > 1) bonuses.push([b.def.vet, VET[b.def.vet]!]);
  if (b.city) bonuses.push(['in a city', 1.5], ['fortified', 1.5]);
  if (TERRAIN[b.terrain]) bonuses.push([b.terrain.toLowerCase(), TERRAIN[b.terrain]!]);
  const attack = A * (VET[b.att.vet] ?? 1), defence = bonuses.reduce((v, [, f]) => v * f, D);
  return {A, D, attack, defence, bonuses, round: attack / (attack + defence)};
}

const esc = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const icon = (type: string, color: string, size: number) =>
  `<svg width="${size}" height="${size}" viewBox="-16 -16 32 32"><circle r="14.5" fill="${color}" stroke="#141413" stroke-width="2.5"/><g transform="scale(0.8)">${glyph(type)}</g></svg>`;
const fmt = (v: number) => (Math.round(v * 10) / 10).toString();

/** Map layer: dims everything but the callouts (and an optional clash tile), then rings and labels them. */
export function calloutsLayer(callouts: Callout[], extra: Point[], W: number, H: number): string {
  if (!callouts.length) return '';
  const holes = [...callouts.flatMap(c => [c, ...(c.to ? [c.to] : [])]), ...extra]
    .map(p => `<circle cx="${p.x * TILE + 20}" cy="${p.y * TILE + 20}" r="44" fill="#000"/>`).join('');
  const dim = `<defs><mask id="spot"><rect x="-400" y="-400" width="${W + 800}" height="${H + 800}" fill="#fff"/>${holes}</mask>`
    + `<filter id="soft"><feGaussianBlur stdDeviation="9"/></filter></defs>`
    + `<rect x="-400" y="-400" width="${W + 800}" height="${H + 800}" fill="#05070b" opacity="0.5" mask="url(#spot)"/>`;
  // Labels go above the ring, nudged apart when two would overlap.
  const placed: {x: number; y: number}[] = [];
  const marks = callouts.map(c => {
    const cx = c.x * TILE + 20, cy = c.y * TILE + 20;
    const route = c.to ? `<path d="M${cx} ${cy}L${c.to.x * TILE + 20} ${c.to.y * TILE + 20}" stroke="#141413" stroke-width="7" stroke-linecap="round" stroke-dasharray="2 12" fill="none"/>`
      + `<path d="M${cx} ${cy}L${c.to.x * TILE + 20} ${c.to.y * TILE + 20}" stroke="${c.color}" stroke-width="4" stroke-linecap="round" stroke-dasharray="2 12" fill="none"/>` : '';
    const w = c.label.length * 7.6 + 18;
    let ly = cy - 46;
    while (placed.some(p => Math.abs(p.y - ly) < 24 && Math.abs(p.x - cx) < w)) ly -= 26;
    placed.push({x: cx, y: ly});
    return `${route}<circle cx="${cx}" cy="${cy}" r="25" fill="none" stroke="#141413" stroke-width="6"/><circle cx="${cx}" cy="${cy}" r="25" fill="none" stroke="${c.color}" stroke-width="3.5"/>`
      + `<path d="M${cx} ${cy - 25}V${ly + 11}" stroke="${c.color}" stroke-width="2"/>`
      + `<g transform="translate(${cx} ${ly})"><rect x="${-w / 2}" y="-11" width="${w}" height="22" rx="5" fill="#141413" stroke="${c.color}" stroke-width="2"/>`
      + `<text y="4.5" font-size="13" font-weight="700" text-anchor="middle" fill="#faf9f5" font-family="Inter,DejaVu Sans,sans-serif">${esc(c.label)}</text></g>`;
  }).join('');
  return dim + marks;
}

/** Bottom-left of the map: a unit's stats, the first time it is named. */
export function unitCards(types: string[], color: string): string {
  if (!types.length) return '';
  return `<div class="ucards">${types.map(t => { const u = UNITS[t]!; return `<div class="ucard">${icon(t, color, 72)}<div><div class="un">${t}</div>`
    + `<div class="us"><span>Attack <b>${u.a}</b></span><span>Defence <b>${u.d}</b></span><span>Moves <b>${u.m}</b></span></div><div class="ur">${esc(u.role)}</div></div></div>`; }).join('')}</div>`;
}

/** Bottom of the map during an attack: attack against defence, with the defender's bonuses spelled out. */
export function battlePanel(b: Battle): string {
  const s = strengths(b), total = s.attack + s.defence;
  const side = (u: Battle['att'], label: string, value: string) => `<div class="bside">${icon(u.type, u.color, 64)}<div><div class="bw">${esc(u.owner)}'s ${u.vet} ${u.type}</div>`
    + `<div class="bv">${label} <b>${value}</b></div></div></div>`;
  const chain = `${s.D}${s.bonuses.map(([k, f]) => ` <i>×${f}</i> ${esc(k)}`).join('')} = <b>${fmt(s.defence)}</b>`;
  return `<div class="battle"><div class="brow">${side(b.att, 'Attack', fmt(s.attack))}<div class="vs">vs</div>${side(b.def, 'Defence', fmt(s.defence))}</div>`
    + `<div class="bbar"><div style="width:${(s.attack / total * 100).toFixed(1)}%;background:${b.att.color}"></div><div style="flex:1;background:${b.def.color}"></div></div>`
    + `<div class="bnote">${s.bonuses.length ? `Defence ${chain}. ` : ''}Each round the attacker hits ${Math.round(s.round * 100)}% of the time.</div>`
    + `<div class="bres ${b.won ? 'won' : 'lost'}">${b.won ? 'Attacker won' : 'Attacker lost'}</div></div>`;
}

export const EXPLAIN_CSS = `.ucards{position:absolute;left:64px;bottom:214px;display:flex;flex-direction:column;gap:12px}
.ucard{display:flex;gap:16px;align-items:center;background:#141413f0;border:2px solid #3a3833;border-radius:14px;padding:14px 22px 14px 14px;width:600px;box-shadow:0 6px 20px #0008}
.ucard .un{font-size:30px;font-weight:800}.ucard .us{display:flex;gap:18px;font-size:22px;color:#cfcabd;margin:4px 0}.ucard .us b{color:#fff;font-size:26px}
.ucard .ur{font-size:21px;color:#b0aea5}
.battle{position:absolute;left:64px;bottom:214px;width:1232px;background:#141413f2;border:2px solid #3a3833;border-radius:16px;padding:18px 24px;box-shadow:0 6px 20px #0008}
.brow{display:flex;align-items:center;justify-content:space-between}.bside{display:flex;gap:14px;align-items:center}.bside:last-child{flex-direction:row-reverse;text-align:right}
.bw{font-size:24px;color:#cfcabd}.bv{font-size:26px}.bv b{font-size:40px;margin-left:6px}.vs{font-size:28px;color:#8b8a85;font-weight:800}
.bbar{display:flex;height:14px;border-radius:7px;overflow:hidden;margin:14px 0 10px;border:2px solid #000}
.bnote{font-size:22px;color:#d8d4c8}.bnote i{color:#f0c75e;font-style:normal;font-weight:700}
.bres{position:absolute;right:24px;top:-22px;font-size:22px;font-weight:900;letter-spacing:1px;padding:6px 16px;border-radius:8px;text-transform:uppercase}
.bres.won{background:#f0c75e;color:#141413}.bres.lost{background:#b8361f;color:#fff}
.siege{position:absolute;left:820px;top:34px;width:500px;text-align:right;font-size:24px;color:#d8d4c8}.siege b{color:#fff;font-size:28px}`;
