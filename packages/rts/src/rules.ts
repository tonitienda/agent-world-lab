// Every number of the game in one place. Our own game: its rules, names and look are original.
// Distances are map units; durations are ticks unless the name says seconds.

export const TITLE = "Relay War";

export type Vec = { x: number; y: number };
const v = (x: number, y: number): Vec => ({ x, y });

export type UnitType = "drone" | "trooper" | "lancer" | "warden" | "wasp" | "commander";
export type BuildingType = "spire" | "foundry" | "works" | "aerie" | "depot" | "turret" | "outpost" | "array";
export type Armor = "light" | "heavy" | "air" | "building";

export type UnitSpec = {
  title: string;
  cost: number;
  supply: number;
  buildSeconds: number;
  /** Which building trains it. */
  from: BuildingType;
  hp: number;
  /** Damage per shot, before bonuses. */
  damage: number;
  range: number;
  /** Seconds between shots. */
  period: number;
  speed: number;
  vision: number;
  armor: Armor;
  hitsGround: boolean;
  hitsAir: boolean;
  /** Splash radius: everything (friend and foe) near the impact point is hit. */
  splash?: number;
  minRange?: number;
  /** Damage multipliers by target armor. */
  bonus?: Partial<Record<Armor, number>>;
  does: string;
};

export const UNITS: Record<UnitType, UnitSpec> = {
  drone: {
    title: "Drone", cost: 50, supply: 1, buildSeconds: 8, from: "spire", hp: 40, damage: 0, range: 0, period: 1, speed: 5, vision: 7, armor: "light",
    hitsGround: false, hitsAir: false, does: "Harvests Ember and carries it to a Spire or Outpost. Cannot fight.",
  },
  trooper: {
    title: "Trooper", cost: 50, supply: 1, buildSeconds: 10, from: "foundry", hp: 60, damage: 7, range: 6, period: 1, speed: 5, vision: 9, armor: "light",
    hitsGround: true, hitsAir: true, bonus: { air: 1.5, heavy: 0.6 }, does: "Cheap rifle squad. The only unit that hits air besides Turrets; strong against Wasps, weak against Wardens.",
  },
  lancer: {
    title: "Lancer", cost: 100, supply: 2, buildSeconds: 14, from: "foundry", hp: 70, damage: 26, range: 13, period: 3, speed: 4, vision: 11, armor: "light",
    hitsGround: true, hitsAir: false, splash: 2.5, minRange: 3, bonus: { light: 1.3, building: 1.2 },
    does: "Long-range artillery. Its shells splash, so it shreds packed Troopers and Drones. Cannot hit air and is helpless up close.",
  },
  warden: {
    title: "Warden", cost: 150, supply: 3, buildSeconds: 20, from: "works", hp: 340, damage: 20, range: 5, period: 1.5, speed: 3.5, vision: 9, armor: "heavy",
    hitsGround: true, hitsAir: false, bonus: { heavy: 1.5, building: 1.6 }, does: "Heavy walker. Soaks damage and breaks buildings. Cannot hit air.",
  },
  wasp: {
    title: "Wasp", cost: 100, supply: 2, buildSeconds: 14, from: "aerie", hp: 90, damage: 11, range: 4, period: 1, speed: 7.5, vision: 10, armor: "air",
    hitsGround: true, hitsAir: false, bonus: { light: 1.4 }, does: "Fast flyer that crosses ridges. Hunts Drones and Lancers; only Troopers, Turrets, Spires and Commanders shoot it down.",
  },
  commander: {
    title: "Commander", cost: 0, supply: 0, buildSeconds: 0, from: "spire", hp: 650, damage: 16, range: 7, period: 1, speed: 4.5, vision: 12, armor: "heavy",
    hitsGround: true, hitsAir: true, bonus: { air: 1.3 },
    does: "Your one hero robot, never trained. Tough, hits ground and air, captures relays, and can raise a Shield Dome. If it falls you lose Uplink and it is rebuilt at your Spire a minute later.",
  },
};

export type BuildingSpec = {
  title: string;
  cost: number;
  buildSeconds: number;
  hp: number;
  radius: number;
  vision: number;
  /** Building types that must be standing first. */
  needs: BuildingType[];
  supply?: number;
  /** Buildings that shoot. */
  damage?: number;
  range?: number;
  period?: number;
  /** Only on an expansion site's outpost pad. */
  site?: "expansion";
  does: string;
};

export const BUILDINGS: Record<BuildingType, BuildingSpec> = {
  spire: { title: "Spire", cost: 0, buildSeconds: 0, hp: 2200, radius: 3, vision: 13, needs: [], supply: 10, damage: 12, range: 8, period: 1,
    does: "Your headquarters. Trains Drones, takes Ember, fires the Orbital Lance. Lose it and you lose the match." },
  foundry: { title: "Foundry", cost: 150, buildSeconds: 25, hp: 700, radius: 2, vision: 8, needs: [], does: "Trains Troopers and Lancers." },
  works: { title: "Heavy Works", cost: 200, buildSeconds: 30, hp: 800, radius: 2, vision: 8, needs: ["foundry"], does: "Trains Wardens." },
  aerie: { title: "Aerie", cost: 200, buildSeconds: 30, hp: 650, radius: 2, vision: 8, needs: ["foundry"], does: "Trains Wasps." },
  depot: { title: "Depot", cost: 100, buildSeconds: 15, hp: 350, radius: 1.5, vision: 6, needs: [], supply: 8, does: "Adds 8 supply." },
  turret: { title: "Turret", cost: 125, buildSeconds: 20, hp: 450, radius: 1.2, vision: 11, needs: [], damage: 12, range: 10, period: 1,
    does: "Guns that hit ground and air." },
  outpost: { title: "Outpost", cost: 300, buildSeconds: 40, hp: 900, radius: 2.5, vision: 12, needs: [], supply: 4, site: "expansion",
    does: "A second drop point for Ember at an expansion site, so Drones there need not walk home." },
  array: { title: "Signal Array", cost: 400, buildSeconds: 30, hp: 1600, radius: 2.2, vision: 10, needs: ["foundry"],
    does: "Wins the match if it stays standing for 90 s after it is finished. Both sides see the countdown. One at a time; not before minute 4." },
};

/** Point symmetry: team 1's copy of a team 0 position. */
export const mirror = (p: Vec): Vec => ({ x: 120 - p.x, y: 72 - p.y });

export type Rect = { x: number; y: number; w: number; h: number };
const team0Rocks: Rect[] = [
  { x: 26, y: 16, w: 4, h: 12 },
  { x: 26, y: 44, w: 4, h: 12 },
  { x: 50, y: 24, w: 5, h: 6 },
  { x: 44, y: 46, w: 6, h: 4 },
  { x: 48, y: 0, w: 4, h: 4 },
];
const mirrorRect = (r: Rect): Rect => ({ x: 120 - r.x - r.w, y: 72 - r.y - r.h, w: r.w, h: r.h });

export type SiteSpec = { id: string; pos: Vec; nodes: Vec[]; pads: Vec[] };
const expansion = (id: string, c: Vec, side: 1 | -1): SiteSpec => ({
  id, pos: c,
  nodes: [v(c.x - 3, c.y + 2 * side), v(c.x, c.y + 3 * side), v(c.x + 3, c.y + 2 * side), v(c.x + 5, c.y + side)],
  pads: [v(c.x + 1, c.y - 4 * side), v(c.x - 5, c.y - 4 * side), v(c.x + 6, c.y - 5 * side)],
});

export const RULES = {
  /** Ticks per game second. */
  tps: 10,
  /** One order round: 10 game seconds. */
  roundTicks: 100,
  /** Time cap: 10 game minutes. */
  maxTicks: 6000,
  width: 120,
  height: 72,
  /** Path grid cell size. */
  cell: 2,
  rocks: [...team0Rocks, ...team0Rocks.map(mirrorRect)],
  spires: [v(13, 36), mirror(v(13, 36))],
  /** Home Ember nodes, team 0 (team 1 mirrors). */
  homeNodes: [v(5, 29), v(4, 33), v(4, 37), v(4, 41), v(6, 45), v(7, 26)],
  homeNodeEmber: 900,
  /** Building pads around the Spire, team 0 (team 1 mirrors). Named B1..B8. */
  basePads: [v(20, 28), v(20, 44), v(13, 27), v(13, 45), v(22, 36), v(8, 50), v(8, 22), v(18, 52)],
  /** Expansion sites: each has Ember nodes, an Outpost pad (first) and two Turret pads. */
  sites: [
    expansion("northwest", v(38, 9), -1),
    expansion("southwest", v(38, 63), 1),
  ].flatMap((s) => [s, { id: (mirror(s.pos).y < 36 ? "north" : "south") + "east", pos: mirror(s.pos), nodes: s.nodes.map(mirror), pads: s.pads.map(mirror) }]),
  siteNodeEmber: 1400,
  /** Relays: hold more than the enemy and your Uplink charges. */
  relays: [
    { id: "north", pos: v(60, 10) },
    { id: "center", pos: v(60, 36) },
    { id: "south", pos: v(60, 62) },
  ],
  relay: { radius: 6, captureSeconds: 8, vision: 9 },
  /** Uplink percent per second for each relay you hold beyond the enemy's count. 100% wins. */
  uplinkPerRelayLead: 0.15,
  start: { ember: 200, drones: 6 },
  drone: { carry: 6, harvestSeconds: 2 },
  maxSupply: 80,
  /** The Orbital Lance: every Spire charges one strike. */
  lance: { firstSeconds: 90, cooldownSeconds: 75, delaySeconds: 3, radius: 6, damage: 130, buildingDamage: 200 },
  /** Units on attack orders engage enemies this far beyond their range. */
  aggro: 4,
  /** Units stay out of each other's way. */
  separation: 0.9,
  queueLimit: 5,
  /** The Commander: a single hero unit per side. */
  commander: { respawnSeconds: 60, uplinkPenalty: 15, shield: { radius: 7, seconds: 8, cooldownSeconds: 45, damageTaken: 0.5 } },
  /** The Signal Array: finished and standing this long wins. */
  array: { unlockSeconds: 240, holdSeconds: 90 },
};
export type Rules = typeof RULES;
