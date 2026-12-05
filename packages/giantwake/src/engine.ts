// The whole game: a deterministic tick simulation. Heroes carry out standing orders on their own,
// so a match is a pure function of the hero setup and the orders given each round.
import { ABILITY, CLASSES, ITEMS, RULES as R } from "./rules.js";
import type { Cast, Focus, HeroSetup, ItemId, Lane, MatchEvent, MatchState, Order, Team, Unit, UnitKind, Vec } from "./types.js";

export const dist = (a: Vec, b: Vec) => Math.hypot(a.x - b.x, a.y - b.y);
export const isStructure = (u: Unit) => u.kind === "tower" || u.kind === "core";
const isCreep = (u: Unit) => u.kind === "minion" || u.kind === "giant";
const radiusOf = (u: Unit) => (u.kind === "tower" ? R.tower.radius : u.kind === "core" ? R.core.radius : 0);
/** Distance from a point to the edge of a unit; structures have a body. */
export const reach = (from: Vec, to: Unit) => Math.max(0, dist(from, to.pos) - radiusOf(to));
const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));
const toward = (from: Vec, to: Vec, step: number): Vec => {
  const d = dist(from, to);
  return d <= step ? { x: to.x, y: to.y } : { x: from.x + ((to.x - from.x) * step) / d, y: from.y + ((to.y - from.y) * step) / d };
};

export const heroId = (name: string) => name.toLowerCase().replace(/[^a-z0-9]/g, "");
export const lanePath = (lane: Lane, team: Team): Vec[] => (team === 0 ? R.lanes[lane] : [...R.lanes[lane]].reverse());

/** The point `ahead` units further along a path than the path point nearest to `pos`. */
export function alongPath(pos: Vec, path: Vec[], ahead: number): Vec {
  let best = Infinity, at = 0, walked = 0;
  for (let i = 0; i + 1 < path.length; i++) {
    const a = path[i], b = path[i + 1], len = dist(a, b);
    const t = clamp(((pos.x - a.x) * (b.x - a.x) + (pos.y - a.y) * (b.y - a.y)) / (len * len), 0, 1);
    const d = dist(pos, { x: a.x + t * (b.x - a.x), y: a.y + t * (b.y - a.y) });
    if (d < best - 1e-9) { best = d; at = walked + t * len; }
    walked += len;
  }
  let s = Math.min(at + ahead, walked);
  for (let i = 0; i + 1 < path.length; i++) {
    const a = path[i], b = path[i + 1], len = dist(a, b);
    if (s <= len || i + 2 === path.length) return { x: a.x + (Math.min(s, len) / len) * (b.x - a.x), y: a.y + (Math.min(s, len) / len) * (b.y - a.y) };
    s -= len;
  }
  return path[path.length - 1];
}

function blank(id: string, kind: UnitKind, team: Team, pos: Vec, stats: { hp: number; damage: number; range: number; period: number; speed?: number }): Unit {
  return { id, kind, team, pos: { ...pos }, hp: stats.hp, maxHp: stats.hp, alive: true, damage: stats.damage, range: stats.range, period: stats.period, cooldown: 0, speed: stats.speed ?? 0, stun: 0, root: 0, rally: 0, guard: 0 };
}

/** Seats 0 and 1 are team 0 (left), seats 2 and 3 are team 1 (right). */
export function createMatch(heroes: HeroSetup[]): MatchState {
  if (heroes.length !== 4) throw new Error("Giantwake is 2v2: four heroes are required");
  const units: Unit[] = [];
  for (const team of [0, 1] as Team[]) {
    units.push(blank(`core${team}`, "core", team, R.cores[team], R.core));
    for (const lane of ["top", "bot"] as Lane[]) units.push({ ...blank(`tower${team}${lane}`, "tower", team, R.towers[lane][team], R.tower), lane });
  }
  heroes.forEach((setup, seat) => {
    const team = (seat < 2 ? 0 : 1) as Team;
    const spec = CLASSES[setup.cls];
    const u = blank(heroId(setup.name), "hero", team, R.spawns[team][seat % 2], { ...spec, speed: R.hero.speed });
    u.hero = { seat, name: setup.name, cls: setup.cls, level: 1, xp: 0, gold: 0, items: [], abilityCd: [0, 0], respawn: 0, order: { stance: "hold" }, casts: [], shopping: [], kills: 0, deaths: 0, assists: 0, hurtBy: {} };
    units.push(u);
  });
  if (new Set(units.map((u) => u.id)).size !== units.length) throw new Error("Hero names must be distinct");
  return { tick: 0, units, bombs: [], lantern: { progress: [0, 0], dormant: R.lantern.firstLitTicks, giantWaves: [0, 0], captures: [0, 0] }, wave: 0, nextId: 1, over: false, winner: null, reason: null, shots: [], aggro: {} };
}

export const heroes = (s: MatchState) => s.units.filter((u) => u.hero).sort((a, b) => a.hero!.seat - b.hero!.seat);
export const heroAt = (s: MatchState, seat: number) => s.units.find((u) => u.hero?.seat === seat)!;
export const unitById = (s: MatchState, id: string | undefined) => (id ? s.units.find((u) => u.id === id) : undefined);
/** A Core cannot be hurt while both of its towers stand. */
export const coreShielded = (s: MatchState, team: Team) => s.units.filter((u) => u.kind === "tower" && u.team === team).every((u) => u.alive);
const vulnerable = (s: MatchState, u: Unit) => u.alive && !(u.kind === "core" && coreShielded(s, u.team));
export const atBase = (u: Unit) => dist(u.pos, R.cores[u.team]) <= R.hero.baseRadius;
const power = (u: Unit) => 1 + R.hero.growth * ((u.hero?.level ?? 1) - 1);
const count = (items: ItemId[], item: ItemId) => items.filter((i) => i === item).length;

function recompute(u: Unit) {
  const h = u.hero!, spec = CLASSES[h.cls];
  const maxHp = Math.round(spec.hp * power(u) + 90 * count(h.items, "plate"));
  if (u.alive) u.hp += maxHp - u.maxHp;
  u.maxHp = maxHp;
  u.damage = Math.round(spec.damage * power(u) + 10 * count(h.items, "blade"));
  u.speed = R.hero.speed + count(h.items, "boots");
}

/** Cooldown of an ability in ticks, after Hourglasses. */
export function abilityCooldown(u: Unit, ability: 1 | 2): number {
  const h = u.hero!;
  return Math.round(CLASSES[h.cls].abilities[ability - 1].cooldownSeconds * R.tps * 0.85 ** count(h.items, "hourglass"));
}

/**
 * Gives a hero its order for the coming round. Anything the hero cannot do is dropped and reported,
 * so a half-valid order still does something sensible. Purchases happen here, at once.
 */
export function setOrder(s: MatchState, seat: number, order: Order, events: MatchEvent[] = []): string[] {
  const u = heroAt(s, seat), h = u.hero!, problems: string[] = [];
  const next: Order = { stance: order.stance, focus: order.focus ?? "auto" };
  switch (order.stance) {
    case "push":
      next.lane = order.lane ?? (u.pos.y <= R.height / 2 ? "top" : "bot");
      break;
    case "attack": {
      const t = unitById(s, order.target);
      if (!t || !t.alive || t.team === u.team) { problems.push(`attack: ${order.target ?? "no target"} is not a living enemy; holding instead`); next.stance = "hold"; }
      else if (t.kind === "core" && coreShielded(s, t.team)) { problems.push("attack: that Core is shielded until one of its towers falls; holding instead"); next.stance = "hold"; }
      else next.target = t.id;
      break;
    }
    case "move":
      if (typeof order.x !== "number" || typeof order.y !== "number") { problems.push("move: x and y are required; holding instead"); next.stance = "hold"; }
      else { next.x = clamp(order.x, 0, R.width); next.y = clamp(order.y, 0, R.height); }
      break;
    case "hold": case "retreat": case "capture":
      break;
    default:
      problems.push(`unknown stance ${String(order.stance)}; holding instead`);
      next.stance = "hold";
  }
  const casts: Cast[] = [];
  for (const c of order.cast ?? []) {
    if (c.ability !== 1 && c.ability !== 2) problems.push("cast: ability must be 1 or 2");
    else if (casts.some((x) => x.ability === c.ability)) problems.push(`cast: ability ${c.ability} listed twice`);
    else if (h.cls === "slinger" && c.ability === 2 && (typeof c.x !== "number" || typeof c.y !== "number")) problems.push("cast: Dash needs x and y");
    else casts.push({ ...c });
  }
  h.shopping = [];
  for (const item of order.buy ?? []) {
    const spec = ITEMS[item];
    if (!spec) problems.push(`buy: unknown item ${String(item)}`);
    else if (u.alive && !atBase(u)) h.shopping.push(item);
    else if (count(h.items, item) >= spec.max) problems.push(`buy ${item}: you already carry the maximum (${spec.max})`);
    else if (h.gold < spec.cost) problems.push(`buy ${item}: costs ${spec.cost}, you have ${Math.floor(h.gold)}`);
    else {
      h.gold -= spec.cost;
      h.items.push(item);
      recompute(u);
      events.push({ tick: s.tick, type: "bought", hero: u.id, item });
    }
  }
  h.order = next;
  h.casts = casts;
  return problems;
}

type Hit = { src?: Unit; to: Unit; amount: number; bomb?: boolean };
type Intent = { move?: Vec; attack?: Unit };

function strike(src: Unit, to: Unit): Hit {
  let amount = src.damage;
  if (isCreep(src) && src.rally > 0) amount *= 1 + ABILITY.rally.damageBonus;
  if (isStructure(to)) {
    if (src.kind === "giant") amount *= R.giant.structureBonus;
    if (src.hero) amount *= CLASSES[src.hero.cls].structureBonus * (src.hero.items.includes("siegekit") ? 1.4 : 1);
  }
  return { src, to, amount };
}

function pickTarget(u: Unit, inReach: Unit[], focus: Focus): Unit | undefined {
  if (inReach.length === 0) return undefined;
  const weakest = (list: Unit[]) => list.reduce<Unit | undefined>((best, t) => (!best || t.hp < best.hp ? t : best), undefined);
  const hs = inReach.filter((t) => t.hero), creeps = inReach.filter(isCreep), structures = inReach.filter(isStructure);
  const order =
    focus === "heroes" ? [hs, creeps, structures]
    : focus === "minions" ? [creeps, hs, structures]
    : focus === "structures" ? [structures, creeps, hs]
    : [hs.filter((t) => t.hp < 0.35 * t.maxHp), creeps, hs, structures];
  for (const group of order) if (group.length > 0) return weakest(group);
  return undefined;
}

/** Inside an enemy tower's or Core's range with no allied minion there to draw its fire. */
function underFire(s: MatchState, u: Unit, at: Vec): boolean {
  for (const st of s.units) {
    if (!isStructure(st) || !st.alive || st.team === u.team || dist(at, st.pos) > st.range + 0.5) continue;
    if (!s.units.some((m) => isCreep(m) && m.alive && m.team === u.team && dist(m.pos, st.pos) <= st.range)) return true;
  }
  return false;
}

function heroIntent(s: MatchState, u: Unit, enemies: Unit[]): Intent {
  const o = u.hero!.order;
  const pick = () => pickTarget(u, enemies.filter((t) => reach(u.pos, t) <= u.range + 0.01), o.focus ?? "auto");
  switch (o.stance) {
    case "retreat": {
      const home = R.spawns[u.team][u.hero!.seat % 2];
      return dist(u.pos, home) > 0.5 ? { move: home } : { attack: pick() };
    }
    case "move": {
      const dest = { x: o.x!, y: o.y! };
      return dist(u.pos, dest) > 0.5 ? { move: dest } : { attack: pick() };
    }
    case "capture":
      return dist(u.pos, R.lantern.pos) > 2 ? { move: R.lantern.pos } : { attack: pick() };
    case "attack": {
      const t = unitById(s, o.target);
      if (!t || !t.alive) return { attack: pick() };
      return reach(u.pos, t) <= u.range + 0.01 ? { attack: t } : { move: t.pos };
    }
    case "push": {
      const lane = o.lane ?? "top";
      // Pushing is careful: never stand in tower fire without minions to take it.
      if (underFire(s, u, u.pos)) return { move: alongPath(u.pos, lanePath(lane, (1 - u.team) as Team), 4) };
      const target = pick();
      if (target) return { attack: target };
      const near = enemies.filter((t) => !isStructure(t) && dist(u.pos, t.pos) <= 9).sort((a, b) => dist(u.pos, a.pos) - dist(u.pos, b.pos))[0];
      const dest = near ? near.pos : alongPath(u.pos, lanePath(lane, u.team), 4);
      return underFire(s, u, toward(u.pos, dest, u.speed / R.tps)) ? {} : { move: dest };
    }
    default:
      return { attack: pick() };
  }
}

function creepIntent(u: Unit, enemies: Unit[]): Intent {
  const near = enemies.filter((t) => reach(u.pos, t) <= R.minion.aggro).sort((a, b) => reach(u.pos, a) - reach(u.pos, b))[0];
  if (near) return reach(u.pos, near) <= u.range + 0.01 ? { attack: near } : { move: near.pos };
  const ahead = alongPath(u.pos, lanePath(u.lane!, u.team), 4);
  return { move: { x: ahead.x, y: ahead.y + (u.offset ?? 0) } };
}

function structureIntent(s: MatchState, u: Unit, enemies: Unit[]): Intent {
  const inRange = enemies.filter((t) => !isStructure(t) && dist(u.pos, t.pos) <= u.range);
  const nearest = (list: Unit[]) => list.sort((a, b) => dist(u.pos, a.pos) - dist(u.pos, b.pos))[0];
  // A hero who has just hurt one of ours is shot first; otherwise minions shield heroes.
  const aggressor = nearest(inRange.filter((t) => t.hero && s.tick - (s.aggro[t.id] ?? -999) <= 8));
  const current = inRange.find((t) => t.id === u.targetId);
  const target = aggressor ?? current ?? nearest(inRange.filter(isCreep)) ?? nearest(inRange);
  u.targetId = target?.id;
  return { attack: target };
}

/** Effects are queued in `after` and land once every unit has decided, so no side acts first. */
function tryCast(s: MatchState, u: Unit, c: Cast, enemies: Unit[], hits: Hit[], heals: Hit[], after: (() => void)[], events: MatchEvent[]): boolean {
  const h = u.hero!, pw = power(u);
  if (h.abilityCd[c.ability - 1] > 0) return false;
  const name = CLASSES[h.cls].abilities[c.ability - 1].name;
  const range = CLASSES[h.cls].abilities[c.ability - 1].range;
  const named = unitById(s, c.target);
  const done = (extra: Partial<Extract<MatchEvent, { type: "cast" }>>) => {
    h.abilityCd[c.ability - 1] = abilityCooldown(u, c.ability);
    events.push({ tick: s.tick, type: "cast", hero: u.id, ability: c.ability, name, ...extra });
    return true;
  };
  const foes = enemies.filter((t) => !isStructure(t));
  const key = `${h.cls}${c.ability}`;
  if (key === "bulwark1") {
    const hit = foes.filter((t) => dist(u.pos, t.pos) <= ABILITY.slam.radius);
    if (!hit.some((t) => t.hero || t.id === c.target)) return false;
    for (const t of hit) { hits.push({ src: u, to: t, amount: ABILITY.slam.damage * pw }); after.push(() => { t.stun = Math.max(t.stun, ABILITY.slam.stunTicks); }); }
    return done({ pos: { ...u.pos }, affected: hit.map((t) => t.id) });
  }
  if (key === "bulwark2") {
    const allies = s.units.filter((t) => t.hero && t.alive && t.team === u.team && dist(u.pos, t.pos) <= ABILITY.guard.radius);
    after.push(() => { for (const t of allies) t.guard = ABILITY.guard.ticks; });
    return done({ pos: { ...u.pos }, affected: allies.map((t) => t.id) });
  }
  if (key === "slinger1") {
    const t = named && named.team !== u.team ? named : foes.filter((f) => f.hero && dist(u.pos, f.pos) <= range).sort((a, b) => a.hp - b.hp)[0];
    if (!t || !t.alive || isStructure(t) || dist(u.pos, t.pos) > range) return false;
    hits.push({ src: u, to: t, amount: ABILITY.longShot.damage * pw });
    return done({ target: t.id, pos: { ...t.pos } });
  }
  if (key === "slinger2") {
    if (u.root > 0) return false;
    const from = { ...u.pos };
    const to = toward(u.pos, { x: clamp(c.x!, 0, R.width), y: clamp(c.y!, 0, R.height) }, ABILITY.dash.distance);
    after.push(() => { u.pos = to; });
    return done({ pos: from });
  }
  if (key === "mender1") {
    const allies = s.units.filter((t) => t.hero && t.alive && t.team === u.team && dist(u.pos, t.pos) <= range);
    const t = named ? allies.find((a) => a.id === named.id && a.hp < a.maxHp) : allies.filter((a) => a.hp < ABILITY.mend.autoBelow * a.maxHp).sort((a, b) => a.hp / a.maxHp - b.hp / b.maxHp)[0];
    if (!t) return false;
    heals.push({ src: u, to: t, amount: ABILITY.mend.heal * pw });
    return done({ target: t.id, pos: { ...t.pos } });
  }
  if (key === "mender2") {
    const inRange = foes.filter((f) => f.hero && dist(u.pos, f.pos) <= range);
    const t = named ? inRange.find((f) => f.id === named.id) : inRange.sort((a, b) => dist(u.pos, a.pos) - dist(u.pos, b.pos))[0];
    if (!t) return false;
    after.push(() => { t.root = Math.max(t.root, ABILITY.snare.rootTicks); });
    hits.push({ src: u, to: t, amount: ABILITY.snare.damage * pw });
    return done({ target: t.id, pos: { ...t.pos } });
  }
  if (key === "sapper1") {
    let point: Vec | undefined;
    if (named && named.alive) point = named.pos;
    else if (!c.target && typeof c.x === "number" && typeof c.y === "number") point = { x: c.x, y: c.y };
    else if (!c.target) {
      const near = (list: Unit[]) => list.filter((t) => reach(u.pos, t) <= range).sort((a, b) => reach(u.pos, a) - reach(u.pos, b))[0];
      point = (near(enemies.filter((t) => isStructure(t) && vulnerable(s, t))) ?? near(foes.filter((t) => t.hero)))?.pos;
    }
    if (!point || dist(u.pos, point) > range + (named ? radiusOf(named) : 0)) return false;
    const at = { ...point };
    after.push(() => { s.bombs.push({ owner: u.id, team: u.team, pos: at, fuse: ABILITY.charge.fuseTicks, power: pw }); });
    return done({ pos: { ...point }, ...(named ? { target: named.id } : {}) });
  }
  if (key === "sapper2") {
    const troops = s.units.filter((t) => isCreep(t) && t.alive && t.team === u.team && dist(u.pos, t.pos) <= ABILITY.rally.radius);
    if (troops.length === 0) return false;
    after.push(() => { for (const t of troops) t.rally = ABILITY.rally.ticks; });
    return done({ pos: { ...u.pos }, affected: troops.map((t) => t.id) });
  }
  return false;
}

function gainXp(s: MatchState, u: Unit, xp: number, events: MatchEvent[]) {
  const h = u.hero!;
  h.xp += xp;
  while (h.level < R.hero.xp.length && h.xp >= R.hero.xp[h.level]) {
    h.level++;
    recompute(u);
    events.push({ tick: s.tick, type: "level_up", hero: u.id, level: h.level });
  }
}

function spawnWave(s: MatchState, events: MatchEvent[]) {
  const scale = 1 + R.wave.growth * s.wave;
  const giants: Team[] = [];
  for (const team of [0, 1] as Team[]) {
    const giant = s.lantern.giantWaves[team] > 0;
    if (giant) { s.lantern.giantWaves[team]--; giants.push(team); }
    for (const lane of ["top", "bot"] as Lane[]) {
      const start = alongPath(R.cores[team], lanePath(lane, team), 4);
      for (let i = 0; i < R.wave.size + (giant ? 1 : 0); i++) {
        const big = i === R.wave.size;
        const stats = big ? R.giant : R.minion;
        const offset = big ? 0 : (i - (R.wave.size - 1) / 2) * 1.4;
        const u = blank(`${big ? "g" : "m"}${team}${lane[0]}${s.nextId++}`, big ? "giant" : "minion", team, { x: start.x, y: start.y + offset },
          { ...stats, hp: Math.round(stats.hp * scale), damage: Math.round(stats.damage * scale * 10) / 10 });
        u.lane = lane;
        u.offset = offset;
        s.units.push(u);
      }
    }
  }
  s.wave++;
  events.push({ tick: s.tick, type: "wave", wave: s.wave, giants });
}

function die(s: MatchState, u: Unit, last: Hit | undefined, events: MatchEvent[]) {
  u.alive = false;
  u.hp = 0;
  const foes = s.units.filter((t) => t.hero && t.team !== u.team);
  const killer = last?.src?.hero ? last.src : undefined;
  if (isCreep(u)) {
    const reward = u.kind === "giant" ? R.rewards.giant : R.rewards.minion;
    for (const f of foes) {
      if (!f.alive || dist(f.pos, u.pos) > R.hero.rewardRadius) continue;
      f.hero!.gold += reward.gold;
      gainXp(s, f, reward.xp, events);
    }
    if (killer) killer.hero!.gold += reward.lastHit;
    if (u.kind === "giant") events.push({ tick: s.tick, type: "giant_slain", giant: u.id, team: u.team, by: killer?.id ?? null });
  } else if (u.hero) {
    const h = u.hero;
    const recent = foes.filter((f) => s.tick - (h.hurtBy[f.id] ?? -999) <= R.hero.creditTicks).sort((a, b) => h.hurtBy[b.id] - h.hurtBy[a.id]);
    const by = killer ?? recent[0];
    const assists = foes.filter((f) => f !== by && (recent.includes(f) || (f.alive && dist(f.pos, u.pos) <= R.hero.rewardRadius)));
    if (by) { by.hero!.kills++; by.hero!.gold += R.rewards.kill.gold; gainXp(s, by, R.rewards.kill.xp, events); }
    for (const a of assists) { a.hero!.assists++; a.hero!.gold += R.rewards.assist.gold; gainXp(s, a, R.rewards.assist.xp, events); }
    h.deaths++;
    h.respawn = R.hero.respawnBase + R.hero.respawnPerLevel * h.level;
    h.casts = [];
    h.hurtBy = {};
    u.stun = u.root = u.guard = 0;
    events.push({ tick: s.tick, type: "hero_killed", hero: u.id, by: by?.id ?? last?.src?.id ?? null, byKind: last?.bomb ? "bomb" : by ? "hero" : last?.src?.kind ?? "minion", assists: assists.map((a) => a.id), pos: { ...u.pos } });
  } else if (u.kind === "tower") {
    const wasShielded = s.units.filter((t) => t.kind === "tower" && t.team === u.team && t !== u).every((t) => t.alive);
    for (const f of foes) { f.hero!.gold += R.rewards.tower.gold; gainXp(s, f, R.rewards.tower.xp, events); }
    events.push({ tick: s.tick, type: "tower_destroyed", tower: u.id, team: u.team, lane: u.lane!, by: last?.src?.id ?? null });
    if (wasShielded) events.push({ tick: s.tick, type: "core_exposed", team: u.team });
  } else if (u.kind === "core" && !s.over) {
    s.over = true;
    s.winner = (1 - u.team) as Team;
    s.reason = "core";
    events.push({ tick: s.tick, type: "match_over", winner: s.winner, reason: "core" });
  }
}

/** Advances the match by one tick and returns what happened. */
export function step(s: MatchState): MatchEvent[] {
  const events: MatchEvent[] = [];
  if (s.over) return events;
  s.tick++;
  s.shots = [];

  for (const u of s.units) {
    if (u.cooldown > 0) u.cooldown--;
    if (u.stun > 0) u.stun--;
    if (u.root > 0) u.root--;
    if (u.rally > 0) u.rally--;
    if (u.guard > 0) u.guard--;
    const h = u.hero;
    if (!h) continue;
    if (h.abilityCd[0] > 0) h.abilityCd[0]--;
    if (h.abilityCd[1] > 0) h.abilityCd[1]--;
    h.gold += R.rewards.passiveGoldPerSecond / R.tps;
    if (!u.alive && --h.respawn <= 0) {
      u.alive = true;
      u.hp = u.maxHp;
      u.pos = { ...R.spawns[u.team][h.seat % 2] };
      u.cooldown = 0;
      events.push({ tick: s.tick, type: "respawned", hero: u.id });
    } else if (u.alive && atBase(u)) u.hp = Math.min(u.maxHp, u.hp + u.maxHp * R.hero.baseRegen);
    // The shopping list of the standing order is filled as soon as the hero is home.
    while (h.shopping.length > 0 && (!u.alive || atBase(u))) {
      const item = h.shopping[0], spec = ITEMS[item];
      if (h.gold < spec.cost) break;
      h.shopping.shift();
      if (count(h.items, item) >= spec.max) continue;
      h.gold -= spec.cost;
      h.items.push(item);
      recompute(u);
      events.push({ tick: s.tick, type: "bought", hero: u.id, item });
    }
  }
  if (s.tick >= R.wave.firstTick && (s.tick - R.wave.firstTick) % R.wave.periodTicks === 0) spawnWave(s, events);

  // Everyone decides from the same picture, then everything lands at once: no side acts first.
  const hits: Hit[] = [], heals: Hit[] = [], after: (() => void)[] = [];
  const living = s.units.filter((u) => u.alive);
  const enemiesOf = [living.filter((u) => u.team === 1 && vulnerable(s, u)), living.filter((u) => u.team === 0 && vulnerable(s, u))];
  const moves: [Unit, Vec][] = [];
  for (const u of living) {
    if (u.stun > 0) continue;
    const enemies = enemiesOf[u.team];
    if (u.hero) {
      const cast = u.hero.casts.find((c) => tryCast(s, u, c, enemies, hits, heals, after, events));
      if (cast) u.hero.casts = u.hero.casts.filter((c) => c !== cast);
    }
    const intent = u.hero ? heroIntent(s, u, enemies) : isCreep(u) ? creepIntent(u, enemies) : structureIntent(s, u, enemies);
    if (intent.attack) {
      if (u.cooldown === 0) {
        u.cooldown = u.period;
        hits.push(strike(u, intent.attack));
        s.shots.push([u.id, intent.attack.id]);
      }
    } else if (intent.move && u.root === 0 && u.speed > 0) {
      const speed = (u.speed * (isCreep(u) && u.rally > 0 ? 1 + ABILITY.rally.speedBonus : 1)) / R.tps;
      moves.push([u, toward(u.pos, intent.move, speed)]);
    }
  }
  for (const [u, to] of moves) u.pos = { x: clamp(to.x, 0, R.width), y: clamp(to.y, 0, R.height) };
  // Bodies: walking units nudge each other apart so a fight is a crowd, not a single dot.
  const walkers = s.units.filter((u) => u.alive && !isStructure(u));
  const body = (u: Unit) => (u.hero ? 1.5 : u.kind === "giant" ? 1.6 : 0.8);
  const nudges = walkers.map(() => ({ x: 0, y: 0 }));
  for (let i = 0; i < walkers.length; i++) for (let j = i + 1; j < walkers.length; j++) {
    const a = walkers[i], b = walkers[j], gap = body(a) + body(b), d = dist(a.pos, b.pos);
    if (d >= gap) continue;
    // Units on the very same spot part along the lane's cross axis, each team to its own side.
    const nx = d > 1e-6 ? (a.pos.x - b.pos.x) / d : 0, ny = d > 1e-6 ? (a.pos.y - b.pos.y) / d : a.team === b.team ? (i < j ? -1 : 1) : a.team === 0 ? -1 : 1;
    const push = Math.min(0.6, (gap - d) / 2) * 0.5;
    nudges[i].x += nx * push; nudges[i].y += ny * push;
    nudges[j].x -= nx * push; nudges[j].y -= ny * push;
  }
  walkers.forEach((u, i) => { if (u.root === 0 && u.stun === 0) u.pos = { x: clamp(u.pos.x + nudges[i].x, 0, R.width), y: clamp(u.pos.y + nudges[i].y, 0, R.height) }; });
  // Bombs tick before new ones are thrown, so a fresh bomb keeps its full fuse.

  for (const b of s.bombs) {
    if (--b.fuse > 0) continue;
    const owner = unitById(s, b.owner);
    const caught = s.units.filter((t) => t.alive && t.team !== b.team && reach(b.pos, t) <= ABILITY.charge.radius);
    for (const t of caught) hits.push({ src: owner, to: t, amount: (isStructure(t) ? ABILITY.charge.structureDamage : ABILITY.charge.damage) * b.power, bomb: true });
    events.push({ tick: s.tick, type: "bomb_exploded", owner: b.owner, pos: b.pos, affected: caught.map((t) => t.id) });
  }
  s.bombs = s.bombs.filter((b) => b.fuse > 0);
  for (const effect of after) effect();

  for (const heal of heals) if (heal.to.alive) heal.to.hp = Math.min(heal.to.maxHp, heal.to.hp + heal.amount);
  const damage = new Map<Unit, number>(), last = new Map<Unit, Hit>();
  for (const hit of hits) {
    if (!vulnerable(s, hit.to)) continue;
    const amount = hit.amount * (hit.to.hero && hit.to.guard > 0 ? ABILITY.guard.factor : 1) * (hit.to.kind === "tower" && s.tick <= R.tower.fortifiedTicks ? R.tower.fortifiedFactor : 1);
    damage.set(hit.to, (damage.get(hit.to) ?? 0) + amount);
    if (!last.get(hit.to)?.src?.hero || hit.src?.hero) last.set(hit.to, hit);
    if (hit.src?.hero && hit.to.hero) { s.aggro[hit.src.id] = s.tick; hit.to.hero.hurtBy[hit.src.id] = s.tick; }
  }
  for (const [u, amount] of damage) {
    u.hp -= amount;
    if (u.hp <= 0) die(s, u, last.get(u), events);
  }
  s.units = s.units.filter((u) => u.alive || !isCreep(u));

  const l = s.lantern;
  if (l.dormant > 0) {
    if (--l.dormant === 0) events.push({ tick: s.tick, type: "lantern_lit" });
  } else {
    const inside = ([0, 1] as Team[]).map((team) => s.units.filter((u) => u.hero && u.alive && u.team === team && dist(u.pos, R.lantern.pos) <= R.lantern.radius));
    const holder = inside[0].length > 0 && inside[1].length === 0 ? 0 : inside[1].length > 0 && inside[0].length === 0 ? 1 : null;
    if (holder === null) {
      if (inside[0].length === 0) { l.progress[0] = Math.max(0, l.progress[0] - 1); l.progress[1] = Math.max(0, l.progress[1] - 1); }
    } else {
      l.progress[holder]++;
      l.progress[1 - holder] = Math.max(0, l.progress[1 - holder] - 2);
      if (l.progress[holder] >= R.lantern.captureTicks) {
        l.progress = [0, 0];
        l.dormant = R.lantern.dormantTicks;
        l.giantWaves[holder] += R.lantern.giantWaves;
        l.captures[holder]++;
        for (const u of s.units) if (u.hero && u.team === holder) u.hero.gold += R.lantern.gold;
        events.push({ tick: s.tick, type: "lantern_captured", team: holder, heroes: inside[holder].map((u) => u.id) });
      }
    }
  }

  if (!s.over && s.tick >= R.maxTicks) {
    const score = (team: Team) => ({
      towers: s.units.filter((u) => u.kind === "tower" && u.team === team && u.alive).length,
      core: s.units.find((u) => u.kind === "core" && u.team === team)!.hp,
      kills: s.units.filter((u) => u.hero && u.team === team).reduce((n, u) => n + u.hero!.kills, 0),
    });
    const a = score(0), b = score(1);
    const reason = a.towers !== b.towers ? "towers" : a.core !== b.core ? "core_health" : a.kills !== b.kills ? "kills" : "draw";
    const lead = reason === "towers" ? a.towers - b.towers : reason === "core_health" ? a.core - b.core : a.kills - b.kills;
    s.over = true;
    s.winner = reason === "draw" ? null : lead > 0 ? 0 : 1;
    s.reason = reason;
    events.push({ tick: s.tick, type: "match_over", winner: s.winner, reason });
  }
  return events;
}
