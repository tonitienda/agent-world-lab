/**
 * The 0 A.D. battle: two armies on one small map, a temple in the middle,
 * a general on each side. Everything the simulation needs travels in the game
 * settings (InitAttributes.settings.TerrariumBattle), so the replay rebuilds
 * the same battle; the trigger script is mod/terrarium/maps/scripts/TerrariumBattle.js.
 */
export type Seat = {
  username: string;
  /** Name shown to the other agent and on screen. */
  leader: string;
  family: 'claude' | 'codex';
  character: string;
  /** 0 A.D. civ code, e.g. "rome". */
  civ: string;
  /** Civilization name the agent and viewers read, e.g. "Rome". */
  nation: string;
  general: string;
  color: {r: number; g: number; b: number};
  army: {squad: string; template: string; count: number; general?: boolean; label: string}[];
};

export type Scenario = {
  seed: number;
  biome: string;
  /** Map size in tiles (192 = 768 m across). */
  size: number;
  mapName: string;
  /** Game seconds per round: both agents give orders, then the battle runs this long. */
  roundSeconds: number;
  /** Battle length in game seconds; the temple decides at the end. */
  timeLimit: number;
  /** Real seconds an agent may take for one round before it is skipped. 0 = wait forever. */
  roundTimeoutSeconds: number;
  temple: string;
  resources: {food: number; wood: number; stone: number; metal: number};
  seats: Seat[];
};

const ROME: Omit<Seat, 'username' | 'leader' | 'family' | 'character' | 'color'> = {
  civ: 'rome', nation: 'Rome', general: 'Scipio',
  army: [
    {squad: 'swords', template: 'units/rome/infantry_swordsman_a', count: 12, label: 'swordsmen (hastati, heavy melee infantry)'},
    {squad: 'spears', template: 'units/rome/infantry_spearman_a', count: 12, label: 'spearmen (triarii, melee infantry, strong against cavalry)'},
    {squad: 'javelins', template: 'units/rome/infantry_javelineer_a', count: 12, label: 'javelin skirmishers (velites, short-range missile infantry)'},
    {squad: 'horse', template: 'units/rome/cavalry_spearman_a', count: 8, label: 'spear cavalry (equites)'},
    {squad: 'general', template: 'units/rome/hero_scipio', count: 1, general: true, label: 'Scipio, your general (mounted hero; nearby troops fight better)'},
  ],
};

const CARTHAGE: Omit<Seat, 'username' | 'leader' | 'family' | 'character' | 'color'> = {
  civ: 'cart', nation: 'Carthage', general: 'Hannibal',
  army: [
    {squad: 'swords', template: 'units/cart/infantry_swordsman_gaul_a', count: 12, label: 'Gallic swordsmen (mercenary heavy melee infantry)'},
    {squad: 'spears', template: 'units/cart/infantry_spearman_a', count: 12, label: 'spearmen (Libyan hoplites, melee infantry, strong against cavalry)'},
    {squad: 'slingers', template: 'units/cart/infantry_slinger_iber_a', count: 12, label: 'Balearic slingers (missile infantry, longer range than javelins)'},
    {squad: 'horse', template: 'units/cart/cavalry_swordsman_iber_a', count: 8, label: 'Iberian sword cavalry'},
    {squad: 'general', template: 'units/cart/hero_hannibal', count: 1, general: true, label: 'Hannibal, your general (mounted hero; nearby troops fight better)'},
  ],
};

export const ADA: Seat = {username: 'ada', leader: 'Ada', family: 'claude', character: 'ada', color: {r: 217, g: 119, b: 87}, ...ROME};
export const BRAM: Seat = {username: 'bram', leader: 'Bram', family: 'codex', character: 'bram', color: {r: 16, g: 163, b: 127}, ...CARTHAGE};
/** Second seat when no Codex player is available: another Claude character. */
export const JUNO: Seat = {...BRAM, username: 'juno', leader: 'Juno', family: 'claude', character: 'juno'};

export const DEFAULT_SCENARIO: Scenario = {
  seed: 7,
  biome: 'generic/aegean',
  size: 192,
  mapName: 'The Temple Field',
  roundSeconds: 12,
  timeLimit: 360,
  roundTimeoutSeconds: 300,
  temple: 'structures/athen/temple',
  resources: {food: 600, wood: 600, stone: 0, metal: 300},
  seats: [ADA, BRAM],
};

/** Game attributes for the RL interface's /reset (and therefore the replay's header). */
export function gameAttributes(s: Scenario): Record<string, unknown> {
  return {
    mapType: 'random', map: 'maps/random/mainland', script: 'mainland.js', gameSpeed: 1,
    settings: {
      Name: 'Mainland', mapName: s.mapName, mapType: 'random', Script: 'mainland.js', Size: s.size, Seed: s.seed, AISeed: 0,
      Biome: s.biome, CircularMap: true, RevealMap: true, Ceasefire: 0, CheatsEnabled: false, PopulationCap: 300,
      VictoryConditions: [], TriggerScripts: ['scripts/TriggerHelper.js', 'scripts/TerrariumBattle.js'],
      PlayerData: s.seats.map(seat => ({Name: seat.leader, Civ: seat.civ, Color: seat.color, AI: '', Team: -1})),
      TerrariumBattle: {
        clearing: 30, armyDistance: 70, timeLimit: s.timeLimit, temple: s.temple,
        sides: s.seats.map((seat, i) => ({player: i + 1, resources: s.resources,
          army: seat.army.map(a => ({template: a.template, count: a.count, ...(a.general ? {general: true} : {})}))})),
      },
    },
  };
}
