import { CLASSES, ITEMS, RULES } from "./rules.js";
import type { MatchEvent, Team } from "./types.js";

export const clock = (tick: number) => `${Math.floor(tick / RULES.tps / 60)}:${String(Math.floor(tick / RULES.tps) % 60).padStart(2, "0")}`;

export type Naming = {
  /** Display name of a hero id, e.g. "Ada". */
  hero: (id: string) => string;
  team: (team: Team) => string;
};

/** A unit id as a viewer would say it. */
export function unitLabel(id: string | null | undefined, n: Naming): string {
  if (!id) return "the minions";
  const tower = /^tower([01])(top|bot)$/.exec(id);
  if (tower) return `${n.team(Number(tower[1]) as Team)}'s ${tower[2] === "top" ? "top" : "bottom"} tower`;
  const core = /^core([01])$/.exec(id);
  if (core) return `${n.team(Number(core[1]) as Team)}'s Core`;
  const creep = /^([mg])([01])/.exec(id);
  if (creep) return creep[1] === "g" ? `${n.team(Number(creep[2]) as Team)}'s Giant` : `a ${n.team(Number(creep[2]) as Team)} minion`;
  return n.hero(id);
}

/** One line per notable event, or null for events too small to mention. */
export function eventCaption(e: MatchEvent, n: Naming): string | null {
  switch (e.type) {
    case "wave": return e.giants.length > 0 ? `A wave marches out, with a Giant for ${e.giants.map(n.team).join(" and ")}` : null;
    case "cast": return `${n.hero(e.hero)} uses ${e.name}${e.target ? ` on ${unitLabel(e.target, n)}` : ""}`;
    case "bomb_exploded": return e.affected.length > 0 ? `${n.hero(e.owner)}'s Charge goes off and hits ${e.affected.length} ${e.affected.length === 1 ? "target" : "targets"}` : `${n.hero(e.owner)}'s Charge goes off and hits nothing`;
    case "hero_killed": return `${n.hero(e.hero)} is taken down by ${unitLabel(e.by, n)}${e.assists.length > 0 ? ` (assist: ${e.assists.map(n.hero).join(", ")})` : ""}`;
    case "respawned": return `${n.hero(e.hero)} is back`;
    case "level_up": return `${n.hero(e.hero)} reaches level ${e.level}`;
    case "bought": return `${n.hero(e.hero)} buys a ${e.item}`;
    case "tower_destroyed": return `${n.team(e.team)}'s ${e.lane === "top" ? "top" : "bottom"} tower falls`;
    case "core_exposed": return `${n.team(e.team)}'s Core loses its shield`;
    case "lantern_captured": return `${n.team(e.team)} captures the Lantern: Giants join their next two waves`;
    case "lantern_lit": return "The Lantern is lit again";
    case "giant_slain": return `${n.team(e.team)}'s Giant is slain`;
    case "match_over": return e.winner === null ? "Time is up: a draw" : e.reason === "core" ? `${n.team(e.winner)} destroys the Core and wins` : `Time is up: ${n.team(e.winner)} wins on ${e.reason === "towers" ? "towers standing" : e.reason === "core_health" ? "Core health" : "takedowns"}`;
  }
}

/** The rules as told to a player. Built from the tables, so it cannot drift from the game. */
export function briefing(): string {
  const R = RULES;
  const secs = (ticks: number) => ticks / R.tps;
  const classes = Object.entries(CLASSES).map(([id, c]) =>
    `- ${id} (${c.title}): ${c.role} Health ${c.hp}, attack ${c.damage} per second at range ${c.range}${c.structureBonus > 1 ? `, x${c.structureBonus} against towers and Cores` : ""}.\n` +
    c.abilities.map((a, i) => `  - Ability ${i + 1}, ${a.name} (ready every ${a.cooldownSeconds} s): ${a.does}`).join("\n")).join("\n");
  return [
    `The map is ${R.width} wide (x) and ${R.height} tall (y); y grows downward. The left team's Core is at (${R.cores[0].x}, ${R.cores[0].y}), the right team's at (${R.cores[1].x}, ${R.cores[1].y}).`,
    `Two lanes join the Cores: the top lane runs along y=${R.towers.top[0].y}, the bottom lane along y=${R.towers.bot[0].y}. Each team has one tower per lane, at x=${R.towers.top[0].x} (left team) and x=${R.towers.top[1].x} (right team). Between the lanes is open ground, the garden, which heroes can cross freely.`,
    `Destroy the enemy Core to win. A Core is shielded until one of its two towers has fallen. Towers (${R.tower.hp} health) and Cores (${R.core.hp} health) shoot enemies within ${R.tower.range} and ${R.core.range}: minions first, heroes when no minion is in range, and at once any hero who hurts one of their heroes nearby. For the first ${secs(R.tower.fortifiedTicks)} s towers are fortified and take only half damage.`,
    `Every ${secs(R.wave.periodTicks)} s each team sends ${R.wave.size} minions down each lane. They fight whatever they meet and grow a little stronger every wave. Enemy minions that die near you give gold and experience; the last hit gives extra gold.`,
    `The Lantern at (${R.lantern.pos.x}, ${R.lantern.pos.y}) is dark at the start and first lights at ${clock(R.lantern.firstLitTicks)}. Once lit, a team whose hero stands within ${R.lantern.radius} of it for ${secs(R.lantern.captureTicks)} s, with no enemy hero inside, captures it. That adds a Giant (a heavy minion that hits structures harder) to both lanes in that team's next ${R.lantern.giantWaves} waves and pays each hero ${R.lantern.gold} gold. It then goes dark for ${secs(R.lantern.dormantTicks)} s.`,
    `Heroes level up to ${R.hero.xp.length} from experience (+${R.hero.growth * 100}% health, attack and ability power per level). A hero taken down returns at base after ${secs(R.hero.respawnBase)} s plus ${secs(R.hero.respawnPerLevel)} s per level; the enemy earns ${R.rewards.kill.gold} gold for it.`,
    `Within ${R.hero.baseRadius} of your own Core you heal quickly and can buy items (also while waiting to respawn): ${Object.entries(ITEMS).map(([id, item]) => `${id} (${item.does}, ${item.cost} gold, max ${item.max})`).join("; ")}. Heroes walk at ${R.hero.speed} per second, so crossing the map takes about 13 s.`,
    `You see enemies only within ${R.hero.vision} of your own heroes, minions or buildings. Enemy towers and Cores are always visible.`,
    `Time is frozen while you think. Each round every hero gives one order, then ${secs(R.roundTicks)} s pass in which heroes carry out their orders on their own. The match ends after ${secs(R.maxTicks) / 60} minutes at the latest; then the team with more towers standing wins, then the healthier Core, then more takedowns.`,
    `Hero classes:\n${classes}`,
  ].join("\n\n");
}
