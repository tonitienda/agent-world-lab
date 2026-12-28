// Scripted players: good enough to test the rules, tune the numbers and stand in for an agent.
// They read the full state (no fog), which a real agent never gets.
import { dist, foe, freePads, has, isCombat, spireOf, supply, type MatchState, type Team } from "./engine.js";
import type { ArmyOrder, Orders } from "./orders.js";
import { BUILDINGS, RULES as R, UNITS, type BuildingType, type UnitType } from "./rules.js";

export type BotKind = "balanced" | "rush" | "air" | "turtle";
export type Bot = (s: MatchState) => Orders;

export function createBot(kind: BotKind, team: Team): Bot {
  let attacking = false;
  return (s) => {
    const o: Orders = { build: [], train: [], army: [] };
    const mine = s.entities.filter((e) => e.alive && e.team === team);
    const count = (type: string) => mine.filter((e) => e.type === type).length;
    const building = (type: BuildingType) => mine.some((e) => e.type === type);
    let ember = s.ember[team];
    const want = (type: BuildingType, where?: string) => {
      if (ember < BUILDINGS[type].cost) return false;
      if (BUILDINGS[type].needs.some((n) => !has(s, team, n))) return false;
      ember -= BUILDINGS[type].cost;
      o.build!.push({ structure: type, ...(where ? { where } : {}) });
      return true;
    };
    const queue = (unit: UnitType, n: number) => {
      const k = Math.min(n, Math.floor(ember / UNITS[unit].cost));
      if (k <= 0) return;
      ember -= k * UNITS[unit].cost;
      o.train!.push({ unit, count: k });
    };
    const sup = supply(s, team);
    const minute = s.tick / R.tps / 60;
    // Economy
    const drones = count("drone");
    const droneGoal = kind === "rush" ? 9 : building("outpost") ? 20 : 14;
    if (drones < droneGoal && mine.find((e) => e.type === "spire")!.queue!.length < 2) queue("drone", 1);
    if (sup.cap - sup.used < 5 && sup.cap < R.maxSupply && !mine.some((e) => e.type === "depot" && !e.built)) want("depot");
    if (!building("foundry")) want("foundry");
    if (kind === "air" && !building("aerie")) want("aerie");
    if ((kind === "balanced" || kind === "turtle") && minute > 2.5 && !building("works")) want("works");
    if (kind === "turtle" && count("turret") < 2) want("turret");
    if (kind !== "rush" && minute > 3 && !building("outpost")) {
      const site = team === 0 ? "northwest" : "southeast";
      if (mine.some((e) => isCombat(e) && dist(e.pos, R.sites.find((x) => x.id === site)!.pos) < 12)) { if (want("outpost", site)) o.drones = [{ site, count: 6 }]; }
      else if (!o.army!.length) o.army!.push({ units: "army", action: "attack", relay: site });
    }
    if (kind === "balanced" && minute > 4 && count("foundry") < 2 && freePads(s, team).length > 4) want("foundry");
    // Army
    const army = mine.filter(isCombat);
    const ownArray = mine.find((e) => e.type === "array");
    if (kind !== "rush" && !ownArray && minute >= R.array.unlockSeconds / 60 + (kind === "turtle" ? 0 : 1) && army.length >= 6) want("array");
    if (kind === "air") queue("wasp", 2);
    if (kind === "balanced" || kind === "turtle") { if (count("lancer") * 2 < count("trooper")) queue("lancer", 1); queue("warden", 1); }
    queue("trooper", kind === "rush" ? 4 : 2);
    if (kind === "balanced" || kind === "turtle") queue("lancer", 1);
    const enemySpire = spireOf(s, foe(team));
    const attackAt = kind === "rush" ? 7 : kind === "turtle" ? 26 : 16;
    if (army.length >= attackAt) attacking = true;
    if (army.length < attackAt / 2) attacking = false;
    const relays = s.relays.filter((r) => r.owner !== team).sort((a, b) => dist(a.pos, R.spires[team]) - dist(b.pos, R.spires[team]));
    const lines: ArmyOrder[] = [];
    if (attacking) lines.push({ units: "army", action: "attack", target: enemySpire.id });
    else if (army.length >= 6 && relays.length) lines.push({ units: "army", action: "capture", relay: relays[0].id });
    else if (army.length >= 6) lines.push({ units: "army", action: "hold", relay: s.relays.find((r) => r.owner === team)?.id ?? "center" });
    if (kind === "air" && count("wasp") >= 4) lines.unshift({ units: "wasp", action: "attack", x: R.spires[foe(team)].x + (team === 0 ? 6 : -6), y: R.spires[foe(team)].y });
    // Signal Arrays: build one when strong; drop everything to kill an enemy one.
    const enemyArray = s.entities.find((e) => e.alive && e.team !== team && e.type === "array" && e.built);
    if (enemyArray) lines.unshift({ units: "army", action: "attack", target: enemyArray.id });
    if (ownArray && !enemyArray && !attacking) lines.unshift({ units: "army", action: "hold", x: ownArray.pos.x + (team === 0 ? 4 : -4), y: ownArray.pos.y });
    if (lines.length) o.army = [...lines, ...o.army!];
    // Shield Dome when the Commander is in a fight.
    const cmd = mine.find((e) => e.type === "commander");
    if (cmd && s.shield[team] === 0 && s.shieldCooldown[team] === 0 && s.entities.filter((e) => e.alive && e.team !== team && e.kind === "unit" && e.type !== "drone" && dist(e.pos, cmd.pos) < 10).length >= 3) o.shield = true;
    // Orbital Lance at the densest enemy group we can see (bots cheat on vision, so check it).
    if (s.lance[team] === 0) {
      const foes = s.entities.filter((e) => e.alive && e.team !== team && e.kind === "unit");
      let best: { x: number; y: number } | null = null, bestN = 3;
      for (const f of foes) {
        const n = foes.filter((g) => dist(g.pos, f.pos) <= R.lance.radius).length;
        const friends = mine.filter((g) => g.kind === "unit" && dist(g.pos, f.pos) <= R.lance.radius + 1).length;
        if (n - friends * 2 > bestN && s.entities.some((e) => e.alive && e.team === team && dist(e.pos, f.pos) < 9)) { bestN = n - friends * 2; best = f.pos; }
      }
      if (best) o.strike = { x: best.x, y: best.y };
    }
    return o;
  };
}
