// Scripted players: good enough to test the rules, tune the numbers and stand in for an agent.
// They read the full state (no fog), which a real agent never gets.
import { ITEMS } from "./rules.js";
import { atBase, coreShielded, dist, heroAt, isStructure, reach } from "./engine.js";
import type { Cast, HeroClass, ItemId, Lane, MatchState, Order, Unit } from "./types.js";

export type BotKind = "pusher" | "roamer";
export type Bot = (state: MatchState) => Order;

const BUILDS: Record<HeroClass, ItemId[]> = {
  bulwark: ["plate", "boots", "plate", "blade", "plate", "hourglass"],
  slinger: ["blade", "blade", "boots", "blade", "plate", "hourglass"],
  mender: ["hourglass", "plate", "boots", "hourglass", "plate", "blade"],
  sapper: ["siegekit", "plate", "blade", "boots", "plate", "blade"],
};

/** A bot for one seat. Seat parity picks the lane, so a team covers both. */
export function createBot(kind: BotKind, seat: number): Bot {
  const lane: Lane = seat % 2 === 0 ? "top" : "bot";
  let healing = false;
  return (s) => {
    const u = heroAt(s, seat), h = u.hero!;
    const foes = s.units.filter((t) => t.alive && t.team !== u.team);
    const foeHeroes = foes.filter((t) => t.hero);
    const near = (list: Unit[], range: number) => list.filter((t) => reach(u.pos, t) <= range).sort((a, b) => a.hp - b.hp);

    const buy: ItemId[] = [];
    if (!u.alive || atBase(u)) {
      let gold = h.gold;
      const owned = [...h.items];
      for (const item of BUILDS[h.cls]) {
        const i = owned.indexOf(item);
        if (i >= 0) { owned.splice(i, 1); continue; }
        if (gold < ITEMS[item].cost) break;
        gold -= ITEMS[item].cost;
        buy.push(item);
      }
    }
    if (!u.alive) return { stance: "hold", buy };

    if (u.hp < 0.3 * u.maxHp) healing = true;
    if (healing && u.hp > 0.85 * u.maxHp) healing = false;
    if (healing) return { stance: "retreat", buy, cast: h.cls === "mender" ? [{ ability: 1, target: u.id }] : h.cls === "bulwark" ? [{ ability: 2 }] : [] };

    const cast: Cast[] = [];
    if (h.cls === "bulwark") {
      cast.push({ ability: 1 });
      if (near(foeHeroes, 8).length > 0) cast.push({ ability: 2 });
    } else if (h.cls === "slinger") {
      const shot = near(foeHeroes, 18)[0] ?? near(foes.filter((t) => t.kind === "giant"), 18)[0];
      if (shot) cast.push({ ability: 1, target: shot.id });
    } else if (h.cls === "mender") {
      cast.push({ ability: 1 }, { ability: 2 });
    } else {
      cast.push({ ability: 1 });
      if (near(foes, 12).length > 0) cast.push({ ability: 2 });
    }

    const target = near(foeHeroes, u.range + 4).find((t) => t.hp < 0.4 * t.maxHp);
    const underTower = foes.some((t) => isStructure(t) && target && dist(target.pos, t.pos) <= t.range);
    if (target && !underTower) return { stance: "attack", target: target.id, cast, buy };
    if (kind === "roamer" && s.lantern.dormant === 0 && s.tick > 120 && u.hp > 0.6 * u.maxHp) return { stance: "capture", focus: "heroes", cast, buy };
    // Defend: a Core under attack matters more than the lane.
    const core = s.units.find((t) => t.kind === "core" && t.team === u.team)!;
    const raiders = foes.filter((t) => !isStructure(t) && dist(t.pos, core.pos) <= core.range + 4);
    if (!coreShielded(s, u.team) && raiders.length > 0 && dist(u.pos, core.pos) < 45) return { stance: "attack", target: raiders.sort((a, b) => a.hp - b.hp)[0].id, cast, buy };
    return { stance: "push", lane, cast, buy };
  };
}

export const BOT_CLASSES: HeroClass[] = ["bulwark", "slinger", "sapper", "mender"];
