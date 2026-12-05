import type { HeroClass, ItemId, Lane, Vec } from "./types.js";

const v = (x: number, y: number): Vec => ({ x, y });

/** Every number of the game in one place. Distances are map units, durations are ticks unless named otherwise. */
export const RULES = {
  /** Ticks per game second. */
  tps: 4,
  /** Ticks per order round (5 game seconds). */
  roundTicks: 20,
  /** Time cap: 7 game minutes. */
  maxTicks: 1680,
  width: 100,
  height: 60,
  cores: [v(8, 30), v(92, 30)],
  towers: { top: [v(34, 10), v(66, 10)], bot: [v(34, 50), v(66, 50)] } as Record<Lane, Vec[]>,
  /** Lane paths from team 0's Core to team 1's Core; team 1 walks them backwards. */
  lanes: {
    top: [v(8, 30), v(16, 10), v(84, 10), v(92, 30)],
    bot: [v(8, 30), v(16, 50), v(84, 50), v(92, 30)],
  } as Record<Lane, Vec[]>,
  spawns: [[v(11, 27), v(11, 33)], [v(89, 27), v(89, 33)]],
  lantern: { pos: v(50, 30), radius: 5, firstLitTicks: 240, captureTicks: 40, dormantTicks: 240, giantWaves: 2, gold: 40 },
  wave: { firstTick: 20, periodTicks: 80, size: 3, growth: 0.06 },
  minion: { hp: 70, damage: 8, range: 2.5, period: 4, speed: 4.5, aggro: 8 },
  giant: { hp: 280, damage: 26, range: 3, period: 4, speed: 4, structureBonus: 1.5 },
  /** Towers are fortified early on: they take `fortifiedFactor` of all damage until `fortifiedTicks`. */
  tower: { hp: 1800, damage: 40, range: 12, period: 4, radius: 2, fortifiedTicks: 480, fortifiedFactor: 0.5 },
  core: { hp: 4200, damage: 60, range: 10, period: 4, radius: 3 },
  hero: {
    speed: 6.5,
    vision: 16,
    respawnBase: 24,
    respawnPerLevel: 8,
    /** Within this distance of your own Core you heal and can shop. */
    baseRadius: 9,
    /** Share of max health healed per tick at base. */
    baseRegen: 0.02,
    /** Total experience needed for levels 1..6. */
    xp: [0, 50, 120, 210, 320, 450],
    /** Health, damage and ability power gained per level. */
    growth: 0.1,
    /** A hero that hurt an enemy hero this recently draws tower fire and earns kill credit. */
    creditTicks: 40,
    rewardRadius: 14,
  },
  rewards: {
    passiveGoldPerSecond: 1,
    minion: { gold: 6, lastHit: 8, xp: 12 },
    giant: { gold: 18, lastHit: 24, xp: 36 },
    kill: { gold: 70, xp: 60 },
    assist: { gold: 35, xp: 30 },
    tower: { gold: 90, xp: 40 },
  },
};
export type Rules = typeof RULES;

export type AbilitySpec = { name: string; cooldownSeconds: number; range: number; does: string };
export type ClassSpec = {
  title: string;
  role: string;
  hp: number;
  damage: number;
  range: number;
  period: number;
  /** Multiplier on basic attacks against towers and Cores. */
  structureBonus: number;
  abilities: [AbilitySpec, AbilitySpec];
};

export const ABILITY = {
  slam: { radius: 4.5, damage: 45, stunTicks: 8 },
  guard: { radius: 6, ticks: 16, factor: 0.5 },
  longShot: { damage: 85 },
  dash: { distance: 9 },
  mend: { heal: 90, autoBelow: 0.7 },
  snare: { rootTicks: 10, damage: 25 },
  charge: { fuseTicks: 6, radius: 4.5, damage: 85, structureDamage: 120 },
  rally: { radius: 9, ticks: 24, damageBonus: 0.4, speedBonus: 0.4 },
};

export const CLASSES: Record<HeroClass, ClassSpec> = {
  bulwark: {
    title: "Bulwark", role: "Melee tank. Starts fights and soaks damage.",
    hp: 520, damage: 30, range: 3, period: 4, structureBonus: 1,
    abilities: [
      { name: "Slam", cooldownSeconds: 12, range: ABILITY.slam.radius, does: "Stuns every enemy hero and minion within 4.5 for 2 s and deals 45 damage. Fires as soon as an enemy hero is that close." },
      { name: "Guard", cooldownSeconds: 18, range: ABILITY.guard.radius, does: "You and allied heroes within 6 take half damage for 4 s. Fires at once." },
    ],
  },
  slinger: {
    title: "Slinger", role: "Ranged damage. Fragile, deadly from a distance.",
    hp: 260, damage: 27, range: 10, period: 4, structureBonus: 1,
    abilities: [
      { name: "Long Shot", cooldownSeconds: 10, range: 18, does: "85 damage to one enemy hero, minion or Giant within 18. Without a target it picks the weakest enemy hero in range." },
      { name: "Dash", cooldownSeconds: 14, range: ABILITY.dash.distance, does: "Jump up to 9 toward the point x,y. Fires at once; blocked while rooted." },
    ],
  },
  mender: {
    title: "Mender", role: "Ranged support. Keeps a partner alive and pins enemies down.",
    hp: 290, damage: 16, range: 9, period: 4, structureBonus: 1,
    abilities: [
      { name: "Mend", cooldownSeconds: 10, range: 10, does: "Heals an allied hero (or yourself) within 10 for 90. Without a target it heals whoever is hurt most, once someone is below 70%." },
      { name: "Snare", cooldownSeconds: 13, range: 10, does: "Roots an enemy hero within 10 for 2.5 s (it can still attack) and deals 25 damage. Without a target it picks the nearest." },
    ],
  },
  sapper: {
    title: "Sapper", role: "Siege. Tears down towers and leads the minions.",
    hp: 360, damage: 22, range: 4, period: 4, structureBonus: 1.5,
    abilities: [
      { name: "Charge", cooldownSeconds: 12, range: 9, does: "Throws a bomb to a unit or point within 9. After 1.5 s it deals 85 to enemy units and 120 to enemy towers and an exposed Core within 4.5. Without a target it picks a structure, else a hero." },
      { name: "Rally", cooldownSeconds: 20, range: ABILITY.rally.radius, does: "Allied minions and Giants within 9 deal 40% more damage and move 40% faster for 6 s. Fires once minions are near." },
    ],
  },
};

export type ItemSpec = { name: string; cost: number; max: number; does: string };
export const ITEMS: Record<ItemId, ItemSpec> = {
  blade: { name: "Blade", cost: 60, max: 3, does: "+10 attack damage" },
  plate: { name: "Plate", cost: 60, max: 3, does: "+90 max health" },
  boots: { name: "Boots", cost: 50, max: 2, does: "+1 move speed" },
  hourglass: { name: "Hourglass", cost: 70, max: 2, does: "abilities recharge 15% faster" },
  siegekit: { name: "Siege Kit", cost: 80, max: 1, does: "+40% damage to towers and Cores" },
};
