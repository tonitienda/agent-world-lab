// What a player hands in each round, and how it is applied. Agents and bots use the same format.
import { build, byId, command, isCombat, rallyPoint, setDroneSite, shield, strike, train, type Action, type MatchState, type Team, type UnitOrder } from "./engine.js";
import { RULES as R, UNITS, type BuildingType, type UnitType, type Vec } from "./rules.js";

export type Group = "army" | UnitType | string[];
export type ArmyOrder = { units: Group; action: Action; relay?: string; x?: number; y?: number; target?: string };
export type Orders = {
  build?: { structure: BuildingType; where?: string }[];
  train?: { unit: UnitType; count: number }[];
  drones?: { site: string; count?: number | "all" }[];
  army?: ArmyOrder[];
  rally?: { action: Action; relay?: string; x?: number; y?: number };
  strike?: { x?: number; y?: number; target?: string };
  /** Raise the Commander's Shield Dome. */
  shield?: boolean;
};

function placeOf(s: MatchState, team: Team, o: { relay?: string; x?: number; y?: number; target?: string }): { dest?: Vec; relay?: string; targetId?: string } | string {
  if (o.target) {
    const t = byId(s, o.target);
    if (!t || t.team === team) return `no enemy ${o.target} in sight`;
    return { targetId: t.id, dest: { ...t.pos } };
  }
  if (o.relay) {
    const r = s.relays.find((x) => x.id === o.relay);
    const site = R.sites.find((x) => x.id === o.relay);
    if (r) return { relay: r.id, dest: { ...r.pos } };
    if (site) return { dest: { ...site.pos } };
    if (o.relay === "home") return { dest: rallyPoint(team) };
    if (o.relay === "enemy-base") return { dest: { ...R.spires[1 - team] } };
    return `unknown place ${o.relay}`;
  }
  if (o.x !== undefined && o.y !== undefined) return { dest: { x: Math.max(0, Math.min(R.width, o.x)), y: Math.max(0, Math.min(R.height, o.y)) } };
  return {};
}

function toOrder(s: MatchState, team: Team, o: { action: Action; relay?: string; x?: number; y?: number; target?: string }): UnitOrder | string {
  if (o.action === "retreat") return { action: "retreat" };
  const place = placeOf(s, team, o);
  if (typeof place === "string") return place;
  if (o.action === "capture" && !place.relay) return "capture needs a relay: north, center or south";
  if ((o.action === "attack" || o.action === "move") && !place.dest) return `${o.action} needs a place (relay, site, enemy-base, home, x/y) or a target`;
  return { action: o.action, ...place };
}

/** Applies one player's orders. Returns problems in plain words; whatever was valid still happens. */
export function applyOrders(s: MatchState, team: Team, orders: Orders): string[] {
  const problems: string[] = [];
  const note = (p: string | null) => { if (p) problems.push(p); };
  for (const b of orders.build ?? []) note(build(s, team, b.structure, b.where));
  for (const t of orders.train ?? []) note(train(s, team, t.unit, Math.max(1, Math.min(10, Math.floor(t.count)))));
  for (const d of orders.drones ?? []) note(setDroneSite(s, team, d.site, d.count ?? "all"));
  if (orders.rally) {
    const o = toOrder(s, team, orders.rally);
    if (typeof o === "string") problems.push(`rally: ${o}`); else s.rally[team] = o;
  }
  const taken = new Set<string>();
  for (const a of orders.army ?? []) {
    const mine = s.entities.filter((e) => e.alive && e.team === team && isCombat(e));
    let units = Array.isArray(a.units) ? mine.filter((e) => (a.units as string[]).includes(e.id)) : a.units === "army" ? mine : mine.filter((e) => e.type === a.units);
    // A later line for "army" does not override units an earlier line already placed.
    if (a.units === "army") units = units.filter((u) => !taken.has(u.id));
    if (!units.length) { problems.push(`army: no ${Array.isArray(a.units) ? "units with those ids" : a.units === "army" ? "fighting units" : `${UNITS[a.units as UnitType]?.title ?? a.units}s`} to order`); continue; }
    const o = toOrder(s, team, a);
    if (typeof o === "string") { problems.push(`army: ${o}`); continue; }
    command(s, team, units, o);
    units.forEach((u) => taken.add(u.id));
  }
  if (orders.shield) note(shield(s, team));
  if (orders.strike) {
    let pos: Vec | undefined;
    if (orders.strike.target) {
      const t = byId(s, orders.strike.target);
      if (t) pos = { ...t.pos }; else problems.push(`strike: ${orders.strike.target} is not in sight`);
    } else if (orders.strike.x !== undefined && orders.strike.y !== undefined) pos = { x: orders.strike.x, y: orders.strike.y };
    else problems.push("strike: give x and y or a target");
    if (pos) note(strike(s, team, pos));
  }
  return problems;
}
