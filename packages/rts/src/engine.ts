// The tick simulation. A match is a pure function of the orders it is given: same orders, same match.
import { BUILDINGS, RULES as R, UNITS, mirror, type Armor, type BuildingType, type UnitType, type Vec } from "./rules.js";

export type Team = 0 | 1;
export type Action = "attack" | "move" | "hold" | "capture" | "retreat";

/** What a combat unit is doing. Units carry it out on their own, tick by tick. */
export type UnitOrder = { action: Action; dest?: Vec; relay?: string; targetId?: string };

export type DroneJob = { site: string; node: number | null; carry: number; phase: "toNode" | "harvest" | "toDrop"; timer: number };

export type Entity = {
  id: string;
  team: Team;
  kind: "unit" | "building";
  type: UnitType | BuildingType;
  pos: Vec;
  hp: number;
  maxHp: number;
  alive: boolean;
  cooldown: number;
  /** Units */
  order?: UnitOrder;
  job?: DroneJob;
  /** Last target fired at, kept while it stays in range. */
  targetId?: string;
  /** Buildings */
  pad?: string;
  built?: boolean;
  /** Construction ticks done (buildings) or production ticks done for the head of the queue. */
  progress?: number;
  queue?: UnitType[];
};

export type Node = { pos: Vec; ember: number; site: string };
export type Relay = { id: string; pos: Vec; owner: Team | null; progress: [number, number] };
export type Strike = { team: Team; pos: Vec; at: number };
export type Shot = { from: string; to: Vec; kind: "bullet" | "shell" | "laser" };

export type MatchEvent =
  | { tick: number; type: "building_started"; team: Team; building: BuildingType; id: string; pad: string }
  | { tick: number; type: "building_done"; team: Team; building: BuildingType; id: string }
  | { tick: number; type: "building_destroyed"; team: Team; building: BuildingType; id: string; by: string | null }
  | { tick: number; type: "unit_lost"; team: Team; unit: UnitType; id: string; by: string | null; pos: Vec }
  | { tick: number; type: "relay_captured"; team: Team; relay: string; from: Team | null }
  | { tick: number; type: "lance_fired"; team: Team; pos: Vec }
  | { tick: number; type: "lance_hit"; team: Team; pos: Vec; killed: string[]; damaged: number }
  | { tick: number; type: "uplink"; team: Team; percent: number }
  | { tick: number; type: "site_exhausted"; site: string }
  | { tick: number; type: "commander_down"; team: Team; by: string | null; pos: Vec }
  | { tick: number; type: "commander_back"; team: Team; id: string }
  | { tick: number; type: "shield_up"; team: Team; pos: Vec }
  | { tick: number; type: "array_online"; team: Team; id: string; pos: Vec }
  | { tick: number; type: "array_countdown"; team: Team; secondsLeft: number }
  | { tick: number; type: "match_over"; winner: Team | null; reason: "spire" | "uplink" | "array" | "time" | "draw" };

export type MatchState = {
  tick: number;
  entities: Entity[];
  nodes: Node[];
  relays: Relay[];
  ember: [number, number];
  uplink: [number, number];
  /** Ticks until each team's Orbital Lance is ready. */
  lance: [number, number];
  strikes: Strike[];
  /** Order for newly trained combat units, per team. */
  rally: [UnitOrder, UnitOrder];
  /** Where new Drones go to work, per team. */
  droneSite: [string, string];
  nextId: number;
  over: boolean;
  winner: Team | null;
  reason: string | null;
  shots: Shot[];
  /** Every entity ever created: id -> [type, team, tick]. For the viewer. */
  registry: Record<string, [string, Team, number]>;
  /** Total Ember mined and spent per team, for the scoreboard. */
  mined: [number, number];
  lost: [number, number];
  killedValue: [number, number];
  /** Events raised by commands between ticks; delivered with the next tick. */
  pending: MatchEvent[];
  /** Ticks until a fallen Commander is rebuilt (0: it is alive). */
  commanderBack: [number, number];
  /** Ticks the Shield Dome stays up, and ticks until it can be raised again. */
  shield: [number, number];
  shieldCooldown: [number, number];
};

const TPS = R.tps;
export const dist = (a: Vec, b: Vec) => Math.hypot(a.x - b.x, a.y - b.y);
export const isUnit = (e: Entity) => e.kind === "unit";
export const isBuilding = (e: Entity) => e.kind === "building";
export const unitSpec = (e: Entity) => UNITS[e.type as UnitType];
export const buildingSpec = (e: Entity) => BUILDINGS[e.type as BuildingType];
export const radius = (e: Entity) => (isBuilding(e) ? buildingSpec(e).radius : e.type === "warden" ? 1 : e.type === "commander" ? 0.9 : 0.6);
export const armor = (e: Entity): Armor => (isBuilding(e) ? "building" : unitSpec(e).armor);
export const vision = (e: Entity) => (isBuilding(e) ? (e.built ? buildingSpec(e).vision : 4) : unitSpec(e).vision);
export const isCombat = (e: Entity) => isUnit(e) && e.type !== "drone";
export const foe = (t: Team): Team => (1 - t) as Team;

// ---------- Map: pads, sites, path grid ----------

export type Pad = { id: string; pos: Vec; site: string; outpost: boolean };
/** Building pads per team. B1..B8 at home; at each expansion site <site>-1 takes an Outpost, <site>-2 and -3 take anything else. */
export const PADS: [Pad[], Pad[]] = [0, 1].map((team) => {
  const home = R.basePads.map((p, i) => ({ id: `B${i + 1}`, pos: team === 0 ? p : mirror(p), site: "home", outpost: false }));
  const sites = R.sites.flatMap((s) => s.pads.map((p, i) => ({ id: `${s.id}-${i + 1}`, pos: p, site: s.id, outpost: i === 0 })));
  return [...home, ...sites];
}) as [Pad[], Pad[]];

const GW = R.width / R.cell, GH = R.height / R.cell;
const blocked = new Uint8Array(GW * GH);
for (let cy = 0; cy < GH; cy++) for (let cx = 0; cx < GW; cx++) {
  const x = (cx + 0.5) * R.cell, y = (cy + 0.5) * R.cell;
  if (R.rocks.some((r) => x > r.x - 0.6 && x < r.x + r.w + 0.6 && y > r.y - 0.6 && y < r.y + r.h + 0.6)) blocked[cy * GW + cx] = 1;
}
export const inRock = (p: Vec) => R.rocks.some((r) => p.x > r.x && p.x < r.x + r.w && p.y > r.y && p.y < r.y + r.h);
const cellOf = (p: Vec) => Math.min(GH - 1, Math.max(0, Math.floor(p.y / R.cell))) * GW + Math.min(GW - 1, Math.max(0, Math.floor(p.x / R.cell)));
const cellCenter = (c: number): Vec => ({ x: ((c % GW) + 0.5) * R.cell, y: (Math.floor(c / GW) + 0.5) * R.cell });
const fields = new Map<number, Float32Array>();
/** Distance to a goal cell from every cell, around the rocks. */
function field(goal: number): Float32Array {
  let f = fields.get(goal);
  if (f) return f;
  f = new Float32Array(GW * GH).fill(Infinity);
  f[goal] = 0;
  const open = [goal];
  // Small grid: a plain label-correcting search is fast enough.
  while (open.length) {
    const c = open.shift()!;
    const cx = c % GW, cy = Math.floor(c / GW);
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      if (!dx && !dy) continue;
      const nx = cx + dx, ny = cy + dy;
      if (nx < 0 || ny < 0 || nx >= GW || ny >= GH) continue;
      const n = ny * GW + nx;
      if (blocked[n]) continue;
      if (dx && dy && (blocked[cy * GW + nx] || blocked[ny * GW + cx])) continue;
      const d = f[c] + (dx && dy ? 1.414 : 1);
      if (d < f[n] - 1e-6) { f[n] = d; open.push(n); }
    }
  }
  fields.set(goal, f);
  return f;
}
/** True when the straight segment stays out of rocks. */
export function clearLine(a: Vec, b: Vec): boolean {
  const steps = Math.ceil(dist(a, b) / 0.7);
  for (let i = 1; i < steps; i++) {
    const p = { x: a.x + ((b.x - a.x) * i) / steps, y: a.y + ((b.y - a.y) * i) / steps };
    if (blocked[cellOf(p)] && inRock(p)) return false;
    if (blocked[cellOf(p)]) return false;
  }
  return true;
}
/** Next point to walk to on the way to dest. */
function waypoint(from: Vec, dest: Vec, flying: boolean): Vec {
  if (flying || clearLine(from, dest)) return dest;
  let goal = cellOf(dest);
  if (blocked[goal]) {
    // Destination inside a rock: aim for the nearest open cell.
    let best = goal, bd = Infinity;
    for (let c = 0; c < GW * GH; c++) if (!blocked[c]) { const d = dist(cellCenter(c), dest); if (d < bd) { bd = d; best = c; } }
    goal = best;
  }
  const f = field(goal);
  const here = cellOf(from);
  let best = here, bd = f[here];
  const cx = here % GW, cy = Math.floor(here / GW);
  for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
    const nx = cx + dx, ny = cy + dy;
    if (nx < 0 || ny < 0 || nx >= GW || ny >= GH) continue;
    const n = ny * GW + nx;
    if (f[n] < bd) { bd = f[n]; best = n; }
  }
  if (best === here) return dest;
  // Look ahead: skip to the farthest cell along the descent that is still in a straight clear line.
  let ahead = best;
  for (let i = 0; i < 6; i++) {
    const ax = ahead % GW, ay = Math.floor(ahead / GW);
    let next = ahead, nd = f[ahead];
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const nx = ax + dx, ny = ay + dy;
      if (nx < 0 || ny < 0 || nx >= GW || ny >= GH) continue;
      const n = ny * GW + nx;
      if (f[n] < nd) { nd = f[n]; next = n; }
    }
    if (next === ahead || !clearLine(from, cellCenter(next))) break;
    ahead = next;
  }
  return cellCenter(ahead);
}

// ---------- Setup ----------

export function createMatch(): MatchState {
  const s: MatchState = {
    tick: 0, entities: [], nodes: [], relays: R.relays.map((r) => ({ id: r.id, pos: r.pos, owner: null, progress: [0, 0] })),
    ember: [R.start.ember, R.start.ember], uplink: [0, 0], lance: [R.lance.firstSeconds * TPS, R.lance.firstSeconds * TPS], strikes: [],
    rally: [{ action: "hold", dest: rallyPoint(0) }, { action: "hold", dest: rallyPoint(1) }], droneSite: ["home", "home"],
    nextId: 1, over: false, winner: null, reason: null, shots: [], registry: {}, mined: [0, 0], lost: [0, 0], killedValue: [0, 0], pending: [],
    commanderBack: [0, 0], shield: [0, 0], shieldCooldown: [0, 0],
  };
  for (const team of [0, 1] as Team[]) {
    for (const p of R.homeNodes) s.nodes.push({ pos: team === 0 ? p : mirror(p), ember: R.homeNodeEmber, site: team === 0 ? "home0" : "home1" });
  }
  for (const site of R.sites) for (const p of site.nodes) s.nodes.push({ pos: p, ember: R.siteNodeEmber, site: site.id });
  for (const team of [0, 1] as Team[]) {
    const spire = addBuilding(s, team, "spire", R.spires[team], "HQ");
    spire.built = true; spire.hp = spire.maxHp;
    for (let i = 0; i < R.start.drones; i++) {
      const a = (i / R.start.drones) * Math.PI - Math.PI / 2;
      addUnit(s, team, "drone", { x: R.spires[team].x + (team === 0 ? -1 : 1) * 4 * Math.cos(a), y: R.spires[team].y + 4 * Math.sin(a) });
    }
    addCommander(s, team);
  }
  return s;
}

export function rallyPoint(team: Team): Vec {
  return team === 0 ? { x: 24, y: 36 } : mirror({ x: 24, y: 36 });
}

function addUnit(s: MatchState, team: Team, type: UnitType, pos: Vec): Entity {
  const spec = UNITS[type];
  const id = `${type}${s.nextId++}`;
  const e: Entity = { id, team, kind: "unit", type, pos: { ...pos }, hp: spec.hp, maxHp: spec.hp, alive: true, cooldown: 0 };
  if (type === "drone") e.job = { site: s.droneSite[team], node: null, carry: 0, phase: "toNode", timer: 0 };
  else e.order = structuredClone(s.rally[team]);
  s.entities.push(e);
  s.registry[id] = [type, team, s.tick];
  return e;
}

function addCommander(s: MatchState, team: Team): Entity {
  const c = addUnit(s, team, "commander", { x: R.spires[team].x + (team === 0 ? 5 : -5), y: R.spires[team].y });
  c.order = { action: "hold", dest: rallyPoint(team) };
  return c;
}
export const commanderOf = (s: MatchState, team: Team) => s.entities.find((e) => e.alive && e.team === team && e.type === "commander");

function addBuilding(s: MatchState, team: Team, type: BuildingType, pos: Vec, pad: string): Entity {
  const spec = BUILDINGS[type];
  const id = type === "spire" ? `spire${team}` : `${type}${s.nextId++}`;
  const e: Entity = { id, team, kind: "building", type, pos: { ...pos }, hp: Math.max(1, spec.hp * 0.15), maxHp: spec.hp, alive: true, cooldown: 0,
    pad, built: false, progress: 0, queue: [] };
  s.entities.push(e);
  s.registry[id] = [type, team, s.tick];
  return e;
}

// ---------- Queries ----------

export const alive = (s: MatchState) => s.entities.filter((e) => e.alive);
export const byId = (s: MatchState, id: string | undefined) => (id ? s.entities.find((e) => e.id === id && e.alive) : undefined);
export const spireOf = (s: MatchState, team: Team) => s.entities.find((e) => e.type === "spire" && e.team === team)!;
export const has = (s: MatchState, team: Team, type: BuildingType) => s.entities.some((e) => e.alive && e.team === team && e.type === type && e.built);

export function supply(s: MatchState, team: Team): { used: number; cap: number } {
  let used = 0, cap = 0;
  for (const e of s.entities) {
    if (!e.alive || e.team !== team) continue;
    if (isUnit(e)) used += unitSpec(e).supply;
    else {
      if (e.built) cap += buildingSpec(e).supply ?? 0;
      if (e.built && e.queue!.length && (e.progress ?? 0) > 0) used += UNITS[e.queue![0]].supply;
    }
  }
  return { used, cap: Math.min(R.maxSupply, cap) };
}

export function visibleTo(s: MatchState, team: Team, p: Vec, pad = 0): boolean {
  for (const e of s.entities) if (e.alive && e.team === team && dist(e.pos, p) <= vision(e) + pad) return true;
  for (const r of s.relays) if (r.owner === team && dist(r.pos, p) <= R.relay.vision + pad) return true;
  return false;
}

export function freePads(s: MatchState, team: Team): Pad[] {
  return PADS[team].filter((p) => !s.entities.some((e) => e.alive && isBuilding(e) && dist(e.pos, p.pos) < 1));
}

/** Drop points: built Spire and Outposts. */
const drops = (s: MatchState, team: Team) => s.entities.filter((e) => e.alive && e.team === team && e.built && (e.type === "spire" || e.type === "outpost"));

// ---------- Commands (validated; they return problems in plain words) ----------

export function build(s: MatchState, team: Team, type: BuildingType, where?: string): string | null {
  const spec = BUILDINGS[type];
  if (!spec || type === "spire") return `cannot build ${type}`;
  for (const need of spec.needs) if (!has(s, team, need)) return `${spec.title} needs a finished ${BUILDINGS[need].title} first`;
  if (type === "array") {
    if (s.tick < R.array.unlockSeconds * TPS) return `the Signal Array unlocks at minute ${R.array.unlockSeconds / 60}`;
    if (s.entities.some((e) => e.alive && e.team === team && e.type === "array")) return "you already have a Signal Array";
  }
  if (s.ember[team] < spec.cost) return `${spec.title} costs ${spec.cost} Ember; you have ${Math.floor(s.ember[team])}`;
  const free = freePads(s, team);
  let pad: Pad | undefined;
  if (where && /^B\d$|-\d$/.test(where)) {
    pad = free.find((p) => p.id === where);
    if (!pad) return `pad ${where} is taken or does not exist`;
  } else {
    const site = where ?? (type === "outpost" ? undefined : "home");
    const options = free.filter((p) => (site ? p.site === site : p.site !== "home"));
    pad = type === "outpost" ? options.find((p) => p.outpost) : options.find((p) => !p.outpost) ?? (site === "home" ? undefined : undefined);
    if (!pad) return type === "outpost" ? `no free Outpost pad${site ? ` at ${site}` : ""}` : `no free pad at ${site}`;
  }
  if (type === "outpost" && !pad.outpost) return "an Outpost goes on an expansion site's first pad (<site>-1)";
  if (type !== "outpost" && pad.outpost) return `pad ${pad.id} is reserved for an Outpost`;
  if (pad.site !== "home") {
    // Expansion pads need your own presence: an Outpost there, or one of your units nearby.
    const site = R.sites.find((x) => x.id === pad!.site)!;
    const present = s.entities.some((e) => e.alive && e.team === team && dist(e.pos, site.pos) < 12);
    if (!present) return `you need a unit at ${pad.site} before you can build there`;
  }
  s.ember[team] -= spec.cost;
  const e = addBuilding(s, team, type, pad.pos, pad.id);
  s.pending.push({ tick: s.tick, type: "building_started", team, building: type, id: e.id, pad: pad.id });
  return null;
}

export function train(s: MatchState, team: Team, type: UnitType, count: number): string | null {
  const spec = UNITS[type];
  if (!spec) return `unknown unit ${type}`;
  if (type === "commander") return "your Commander is never trained: it is rebuilt at your Spire a minute after it falls";
  const makers = s.entities.filter((e) => e.alive && e.team === team && e.built && e.type === spec.from);
  if (!makers.length) return `${spec.title}s come from a ${BUILDINGS[spec.from].title}; you have none finished`;
  let made = 0;
  for (let i = 0; i < count; i++) {
    if (s.ember[team] < spec.cost) break;
    const maker = makers.filter((m) => m.queue!.length < R.queueLimit).sort((a, b) => a.queue!.length - b.queue!.length)[0];
    if (!maker) break;
    s.ember[team] -= spec.cost;
    maker.queue!.push(type);
    made++;
  }
  if (made < count) return `queued ${made} of ${count} ${spec.title}s (${s.ember[team] < spec.cost ? "not enough Ember" : "queues full"})`;
  return null;
}

/** Points a group of units at a goal. */
export function command(s: MatchState, team: Team, units: Entity[], order: UnitOrder) {
  for (const u of units) if (u.team === team && isCombat(u)) u.order = structuredClone(order);
}

export function strike(s: MatchState, team: Team, pos: Vec): string | null {
  if (s.lance[team] > 0) return `the Orbital Lance is charging: ready in ${Math.ceil(s.lance[team] / TPS)} s`;
  if (!visibleTo(s, team, pos)) return "the Orbital Lance needs vision of its target";
  s.lance[team] = R.lance.cooldownSeconds * TPS;
  s.strikes.push({ team, pos: { ...pos }, at: s.tick + R.lance.delaySeconds * TPS });
  s.pending.push({ tick: s.tick, type: "lance_fired", team, pos: { ...pos } });
  return null;
}

/** Raises the Commander's Shield Dome: friendly units near it take less damage for a few seconds. */
export function shield(s: MatchState, team: Team): string | null {
  const c = commanderOf(s, team);
  if (!c) return `your Commander is down: back in ${Math.ceil(s.commanderBack[team] / TPS)} s`;
  if (s.shieldCooldown[team] > 0) return `the Shield Dome is recharging: ready in ${Math.ceil(s.shieldCooldown[team] / TPS)} s`;
  s.shield[team] = R.commander.shield.seconds * TPS;
  s.shieldCooldown[team] = R.commander.shield.cooldownSeconds * TPS;
  s.pending.push({ tick: s.tick, type: "shield_up", team, pos: { ...c.pos } });
  return null;
}

export function setDroneSite(s: MatchState, team: Team, site: string, count: number | "all"): string | null {
  const valid = site === "home" || R.sites.some((x) => x.id === site);
  if (!valid) return `unknown site ${site}`;
  const drones = s.entities.filter((e) => e.alive && e.team === team && e.type === "drone");
  const movers = drones.filter((d) => d.job!.site !== site).slice(0, count === "all" ? drones.length : count);
  for (const d of movers) d.job = { site, node: null, carry: d.job!.carry, phase: d.job!.carry > 0 ? "toDrop" : "toNode", timer: 0 };
  if (count === "all") s.droneSite[team] = site;
  return null;
}

// ---------- Simulation ----------

function move(s: MatchState, e: Entity, dest: Vec, stopAt = 0.3) {
  const d = dist(e.pos, dest);
  if (d <= stopAt) return true;
  const flying = e.type === "wasp";
  const wp = waypoint(e.pos, dest, flying);
  const step = unitSpec(e).speed / TPS;
  const wd = dist(e.pos, wp);
  if (wd < 1e-6) return true;
  const k = Math.min(1, step / wd);
  const next = { x: e.pos.x + (wp.x - e.pos.x) * k, y: e.pos.y + (wp.y - e.pos.y) * k };
  if (!flying && inRock(next)) return false;
  e.pos = next;
  return false;
}

function canHit(attacker: Entity, target: Entity): boolean {
  if (!target.alive || target.team === attacker.team) return false;
  const air = target.type === "wasp";
  if (isBuilding(attacker)) return true;
  const spec = unitSpec(attacker);
  return air ? spec.hitsAir : spec.hitsGround;
}

const range = (e: Entity) => (isBuilding(e) ? buildingSpec(e).range ?? 0 : unitSpec(e).range);
const reach = (a: Entity, b: Entity) => dist(a.pos, b.pos) - radius(b);

function damageOf(attacker: Entity, target: Entity): number {
  if (isBuilding(attacker)) return buildingSpec(attacker).damage ?? 0;
  const spec = unitSpec(attacker);
  return spec.damage * (spec.bonus?.[armor(target)] ?? 1);
}

function hurt(s: MatchState, target: Entity, amount: number, by: Entity | null, events: MatchEvent[]) {
  if (!target.alive) return;
  if (s.shield[target.team] > 0 && isUnit(target)) {
    const c = commanderOf(s, target.team);
    if (c && dist(c.pos, target.pos) <= R.commander.shield.radius) amount *= R.commander.shield.damageTaken;
  }
  target.hp -= amount;
  if (target.hp > 0) return;
  target.alive = false;
  target.hp = 0;
  const value = isUnit(target) ? unitSpec(target).cost : buildingSpec(target).cost;
  s.lost[target.team] += value;
  s.killedValue[foe(target.team)] += value;
  if (target.type === "commander") {
    s.uplink[target.team] = Math.max(0, s.uplink[target.team] - R.commander.uplinkPenalty);
    s.commanderBack[target.team] = R.commander.respawnSeconds * TPS;
    s.shield[target.team] = 0;
    events.push({ tick: s.tick, type: "commander_down", team: target.team, by: by?.id ?? null, pos: { ...target.pos } });
  }
  if (isUnit(target)) events.push({ tick: s.tick, type: "unit_lost", team: target.team, unit: target.type as UnitType, id: target.id, by: by?.id ?? null, pos: { ...target.pos } });
  else events.push({ tick: s.tick, type: "building_destroyed", team: target.team, building: target.type as BuildingType, id: target.id, by: by?.id ?? null });
}

/** Best target in reach: keep the current one, else the most threatening nearby. */
function pickTarget(s: MatchState, e: Entity, candidates: Entity[], extra: number): Entity | undefined {
  const r = range(e);
  const current = byId(s, e.targetId);
  if (current && canHit(e, current) && reach(e, current) <= r) return current;
  let best: Entity | undefined, bestScore = Infinity;
  for (const t of candidates) {
    if (!canHit(e, t)) continue;
    const d = reach(e, t);
    if (d > r + extra) continue;
    if (!isBuilding(e) && unitSpec(e).minRange && d < unitSpec(e).minRange!) continue;
    // Prefer fighters, then drones, then buildings; then the closest, then the weakest.
    const rank = isCombat(t) ? 0 : isUnit(t) ? 12 : t.type === "turret" ? 4 : 25;
    const score = rank + d + t.hp / 200;
    if (score < bestScore) { bestScore = score; best = t; }
  }
  return best;
}

function fire(s: MatchState, e: Entity, t: Entity, events: MatchEvent[]) {
  const period = isBuilding(e) ? buildingSpec(e).period ?? 1 : unitSpec(e).period;
  e.cooldown = Math.round(period * TPS);
  e.targetId = t.id;
  const splash = isUnit(e) ? unitSpec(e).splash : undefined;
  if (splash) {
    s.shots.push({ from: e.id, to: { ...t.pos }, kind: "shell" });
    for (const o of s.entities) if (o.alive && o.team !== e.team && o.type !== "wasp" && dist(o.pos, t.pos) <= splash + radius(o) - 0.3) hurt(s, o, damageOf(e, o) * (o === t ? 1 : 0.6), e, events);
  } else {
    s.shots.push({ from: e.id, to: { ...t.pos }, kind: isBuilding(e) || e.type === "warden" || e.type === "commander" ? "laser" : "bullet" });
    hurt(s, t, damageOf(e, t), e, events);
  }
}

function orderGoal(s: MatchState, e: Entity): Vec | null {
  const o = e.order!;
  if (o.action === "retreat") return rallyPoint(e.team);
  if (o.action === "capture" && o.relay) return s.relays.find((r) => r.id === o.relay)?.pos ?? null;
  if (o.targetId) { const t = byId(s, o.targetId); if (t) return t.pos; }
  return o.dest ?? null;
}

function stepCombatUnit(s: MatchState, e: Entity, enemies: Entity[], events: MatchEvent[]) {
  const o = e.order!;
  const spec = unitSpec(e);
  const goal = orderGoal(s, e);
  const fights = o.action === "attack" || o.action === "capture" || o.action === "hold";
  const chase = o.action === "attack" || o.action === "capture";
  let target = pickTarget(s, e, enemies, chase ? spec.vision - spec.range + R.aggro * 0.25 : 0);
  // An attack on a named target goes for it first.
  if (o.targetId) { const t = byId(s, o.targetId); if (t && t.team !== e.team && canHit(e, t) && visibleTo(s, e.team, t.pos)) target = t; else if (!t) delete o.targetId; }
  if (target && fights) {
    const d = reach(e, target);
    if (d <= spec.range && !(spec.minRange && d < spec.minRange)) {
      if (e.cooldown <= 0) fire(s, e, target, events);
      return;
    }
    if (chase || o.targetId) { move(s, e, target.pos, spec.range * 0.8 + radius(target)); return; }
  } else if (target && e.cooldown <= 0 && reach(e, target) <= spec.range) {
    // Moving and retreating units still shoot what is already in range.
    fire(s, e, target, events);
  }
  if (goal) {
    const stop = o.action === "capture" ? 2.5 : o.action === "hold" ? 1 : 1.2;
    move(s, e, goal, stop);
  }
}

function stepDrone(s: MatchState, e: Entity, events: MatchEvent[]) {
  const job = e.job!;
  const siteKey = (site: string) => (site === "home" ? `home${e.team}` : site);
  const pickNode = (): number | null => {
    const want = siteKey(job.site);
    let options = s.nodes.map((n, i) => ({ n, i })).filter(({ n }) => n.site === want && n.ember > 0);
    if (!options.length) {
      // Site exhausted: the nearest node with Ember left next to one of our drop points.
      const ds = drops(s, e.team);
      options = s.nodes.map((n, i) => ({ n, i })).filter(({ n }) => n.ember > 0 && ds.some((d) => dist(d.pos, n.pos) < 14));
      if (!options.length) return null;
    }
    const load = (i: number) => s.entities.filter((d) => d.alive && d.type === "drone" && d.team === e.team && d.job!.node === i).length;
    options.sort((a, b) => load(a.i) - load(b.i) || dist(e.pos, a.n.pos) - dist(e.pos, b.n.pos));
    return options[0].i;
  };
  if (job.phase === "toNode") {
    if (job.node === null || s.nodes[job.node].ember <= 0) job.node = pickNode();
    if (job.node === null) { move(s, e, rallyPoint(e.team), 2); return; }
    if (move(s, e, s.nodes[job.node].pos, 1.3)) { job.phase = "harvest"; job.timer = R.drone.harvestSeconds * TPS; }
    return;
  }
  if (job.phase === "harvest") {
    if (--job.timer > 0) return;
    const node = job.node === null ? null : s.nodes[job.node];
    if (node && node.ember > 0) {
      const take = Math.min(R.drone.carry, node.ember);
      node.ember -= take;
      job.carry += take;
      if (node.ember <= 0 && !s.nodes.some((n) => n.site === node.site && n.ember > 0) && !node.site.startsWith("home")) events.push({ tick: s.tick, type: "site_exhausted", site: node.site });
    }
    job.phase = "toDrop";
    return;
  }
  const ds = drops(s, e.team);
  if (!ds.length) return;
  const drop = ds.reduce((a, b) => (dist(a.pos, e.pos) < dist(b.pos, e.pos) ? a : b));
  if (move(s, e, drop.pos, radius(drop) + 0.8)) {
    s.ember[e.team] += job.carry;
    s.mined[e.team] += job.carry;
    job.carry = 0;
    job.phase = "toNode";
  }
}

function stepBuilding(s: MatchState, e: Entity, enemies: Entity[], events: MatchEvent[]) {
  const spec = buildingSpec(e);
  if (!e.built) {
    e.progress = (e.progress ?? 0) + 1;
    const total = spec.buildSeconds * TPS;
    e.hp = Math.min(e.maxHp, e.hp + (e.maxHp * 0.85) / total);
    if (e.progress >= total) {
      e.built = true; e.progress = 0;
      events.push({ tick: s.tick, type: "building_done", team: e.team, building: e.type as BuildingType, id: e.id });
    }
    return;
  }
  if (spec.damage && e.cooldown <= 0) {
    const t = pickTarget(s, e, enemies, 0);
    if (t) fire(s, e, t, events);
  }
  if (e.type === "array") {
    e.progress = (e.progress ?? 0) + 1;
    const left = (R.array.holdSeconds * TPS - e.progress) / TPS;
    if (e.progress === 1) events.push({ tick: s.tick, type: "array_online", team: e.team, id: e.id, pos: { ...e.pos } });
    else if ([60, 30, 10].includes(left)) events.push({ tick: s.tick, type: "array_countdown", team: e.team, secondsLeft: left });
    return;
  }
  const queue = e.queue!;
  if (!queue.length) return;
  const type = queue[0], unit = UNITS[type];
  if ((e.progress ?? 0) === 0) {
    const sup = supply(s, e.team);
    if (sup.used + unit.supply > sup.cap) return;
  }
  e.progress = (e.progress ?? 0) + 1;
  if (e.progress >= unit.buildSeconds * TPS) {
    e.progress = 0;
    queue.shift();
    const toward = { x: s.relays[1].pos.x - e.pos.x, y: s.relays[1].pos.y - e.pos.y };
    const len = Math.hypot(toward.x, toward.y) || 1;
    const off = spec.radius + 1.2;
    const jitter = ((s.nextId * 7919) % 100) / 100 - 0.5;
    addUnit(s, e.team, type,
      { x: e.pos.x + (toward.x / len) * off - (toward.y / len) * jitter * 2, y: e.pos.y + (toward.y / len) * off + (toward.x / len) * jitter * 2 });
  }
}

function separate(s: MatchState) {
  const units = s.entities.filter((e) => e.alive && isUnit(e));
  for (let i = 0; i < units.length; i++) for (let j = i + 1; j < units.length; j++) {
    const a = units[i], b = units[j];
    if ((a.type === "wasp") !== (b.type === "wasp")) continue;
    const dx = b.pos.x - a.pos.x, dy = b.pos.y - a.pos.y;
    const d = Math.hypot(dx, dy), min = R.separation + (a.type === "warden" || b.type === "warden" ? 0.6 : 0);
    if (d >= min) continue;
    const push = (min - d) / 2, nx = d > 1e-6 ? dx / d : ((i * 37) % 7) / 7 - 0.5, ny = d > 1e-6 ? dy / d : ((j * 53) % 7) / 7 - 0.5;
    const pa = { x: a.pos.x - nx * push, y: a.pos.y - ny * push }, pb = { x: b.pos.x + nx * push, y: b.pos.y + ny * push };
    if (a.type === "wasp" || !inRock(pa)) a.pos = pa;
    if (b.type === "wasp" || !inRock(pb)) b.pos = pb;
  }
  for (const u of units) { u.pos.x = Math.min(R.width - 0.5, Math.max(0.5, u.pos.x)); u.pos.y = Math.min(R.height - 0.5, Math.max(0.5, u.pos.y)); }
}

function stepRelays(s: MatchState, events: MatchEvent[]) {
  const need = R.relay.captureSeconds * TPS;
  for (const r of s.relays) {
    const near = [0, 1].map((t) => s.entities.some((e) => e.alive && e.team === t && isCombat(e) && dist(e.pos, r.pos) <= R.relay.radius));
    for (const t of [0, 1] as Team[]) {
      const alone = near[t] && !near[foe(t)];
      if (alone && r.owner !== t) {
        r.progress[t]++;
        if (r.progress[t] >= need) {
          events.push({ tick: s.tick, type: "relay_captured", team: t, relay: r.id, from: r.owner });
          r.owner = t; r.progress = [0, 0];
        }
      } else if (!near[t] && r.progress[t] > 0) r.progress[t] = Math.max(0, r.progress[t] - 2);
    }
  }
  const held = [0, 1].map((t) => s.relays.filter((r) => r.owner === t).length);
  for (const t of [0, 1] as Team[]) {
    const lead = held[t] - held[foe(t)];
    if (lead <= 0) continue;
    const before = s.uplink[t];
    s.uplink[t] = Math.min(100, s.uplink[t] + (lead * R.uplinkPerRelayLead) / TPS);
    for (const mark of [25, 50, 75, 90]) if (before < mark && s.uplink[t] >= mark) events.push({ tick: s.tick, type: "uplink", team: t, percent: mark });
  }
}

function stepStrikes(s: MatchState, events: MatchEvent[]) {
  for (const st of s.strikes.filter((x) => x.at <= s.tick)) {
    const killed: string[] = [];
    let damaged = 0;
    for (const e of s.entities) {
      if (!e.alive || dist(e.pos, st.pos) > R.lance.radius + radius(e)) continue;
      damaged++;
      const before = e.alive;
      hurt(s, e, isBuilding(e) ? R.lance.buildingDamage : R.lance.damage, null, events);
      if (before && !e.alive) killed.push(e.id);
    }
    events.push({ tick: s.tick, type: "lance_hit", team: st.team, pos: st.pos, killed, damaged });
  }
  s.strikes = s.strikes.filter((x) => x.at > s.tick);
}

/** The side whose Signal Array has stood long enough; undefined while none has. Both on the same tick: higher Uplink, else a draw. */
function arrayWinner(s: MatchState): Team | null | undefined {
  const done = [0, 1].map((t) => s.entities.some((e) => e.alive && e.team === t && e.type === "array" && e.built && (e.progress ?? 0) >= R.array.holdSeconds * TPS));
  if (!done[0] && !done[1]) return undefined;
  if (done[0] !== done[1]) return done[0] ? 0 : 1;
  return s.uplink[0] === s.uplink[1] ? null : s.uplink[0] > s.uplink[1] ? 0 : 1;
}

/** One tick. Returns what happened. */
export function step(s: MatchState): MatchEvent[] {
  if (s.over) return [];
  const events: MatchEvent[] = s.pending;
  s.pending = [];
  s.tick++;
  s.shots = [];
  for (const t of [0, 1] as Team[]) {
    if (s.lance[t] > 0) s.lance[t]--;
    if (s.shield[t] > 0) s.shield[t]--;
    if (s.shieldCooldown[t] > 0) s.shieldCooldown[t]--;
    if (s.commanderBack[t] > 0 && --s.commanderBack[t] === 0) events.push({ tick: s.tick, type: "commander_back", team: t, id: addCommander(s, t).id });
  }
  const live = alive(s);
  const enemiesOf = [live.filter((e) => e.team === 1), live.filter((e) => e.team === 0)];
  for (const e of live) {
    if (!e.alive) continue;
    if (e.cooldown > 0) e.cooldown--;
    if (isBuilding(e)) stepBuilding(s, e, enemiesOf[e.team], events);
    else if (e.type === "drone") stepDrone(s, e, events);
    else stepCombatUnit(s, e, enemiesOf[e.team], events);
  }
  separate(s);
  stepStrikes(s, events);
  stepRelays(s, events);
  const spireDown = [0, 1].map((t) => !spireOf(s, t as Team).alive);
  let winner: Team | null | undefined, reason: MatchState["reason"] = null;
  if (spireDown[0] || spireDown[1]) { winner = spireDown[0] && spireDown[1] ? null : spireDown[0] ? 1 : 0; reason = winner === null ? "draw" : "spire"; }
  else if (arrayWinner(s) !== undefined) { winner = arrayWinner(s)!; reason = winner === null ? "draw" : "array"; }
  else if (s.uplink[0] >= 100 || s.uplink[1] >= 100) { winner = s.uplink[0] >= 100 ? 0 : 1; reason = "uplink"; }
  else if (s.tick >= R.maxTicks) {
    const score = (t: Team) => s.uplink[t] * 100 + s.killedValue[t] / 10;
    winner = score(0) === score(1) ? null : score(0) > score(1) ? 0 : 1;
    reason = winner === null ? "draw" : "time";
  }
  if (winner !== undefined) {
    s.over = true; s.winner = winner; s.reason = reason;
    events.push({ tick: s.tick, type: "match_over", winner, reason: reason as "spire" });
  }
  return events;
}
