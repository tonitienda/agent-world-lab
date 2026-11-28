/**
 * The mini-war scenario: a small single-continent map, two agent civilizations
 * and two built-in AIs, a fixed turn limit and one winner. Everything here is
 * applied by the trusted runner through the server console before `start`.
 */
export type Seat = {
  /** Connection username; also the name used in tool calls and private messages. */
  username: string;
  /** Leader name shown to every player and on screen. */
  leader: string;
  /** Nation rule name, e.g. "Babylonian". */
  nation: string;
  family: 'claude' | 'codex';
  /** Character id from characters/roster.json. */
  character: string;
};

export type Scenario = {
  seed: number;
  turns: number;
  map: {width: number; height: number; landmass: number};
  aiPlayers: number;
  aiSkill: 'novice' | 'easy' | 'normal' | 'hard';
  /** Freeciv startunits letters: c settlers, w workers, x explorer, d defender, a fast attacker. */
  startUnits: string;
  /** Hard per-turn cap in seconds; the turn ends even if an agent never calls end_turn. 0 = wait forever. */
  turnTimeoutSeconds: number;
  seats: Seat[];
};

export const DEFAULT_SCENARIO: Scenario = {
  seed: 11,
  turns: 40,
  map: {width: 32, height: 20, landmass: 60},
  aiPlayers: 2,
  aiSkill: 'novice',
  startUnits: 'ccwxda',
  turnTimeoutSeconds: 900,
  seats: [
    {username: 'ada', leader: 'Ada', nation: 'Babylonian', family: 'claude', character: 'ada'},
    {username: 'bram', leader: 'Bram', nation: 'Carthaginian', family: 'codex', character: 'bram'},
  ],
};

/** Second seat when no Codex player is available: another Claude character. */
export const CLAUDE_RIVAL: Seat = {username: 'juno', leader: 'Juno', nation: 'Carthaginian', family: 'claude', character: 'juno'};

/** Console commands for the pregame. Order matters: aifill last so the AIs see the final map size. */
export function scenarioCommands(s: Scenario): string[] {
  return [
    `set mapseed ${s.seed}`, `set gameseed ${s.seed}`,
    // Flat, square-tiled map (no ISO, no wrapping) first: ISO would force an even ysize.
    'set topology ""', 'set mapsize XYSIZE', `set xsize ${s.map.width}`, `set ysize ${s.map.height}`, `set landmass ${s.map.landmass}`,
    'set generator FRACTAL', 'set startpos ALL', 'set tinyisles DISABLED', 'set separatepoles DISABLED',
    'set huts 0', 'set barbarians DISABLED', `set startunits ${s.startUnits}`, 'set dispersion 0',
    // The runner ends the game after `turns`; endturn is only a backstop.
    `set timeout ${s.turnTimeoutSeconds}`, `set endturn ${s.turns + 5}`, 'set victories ""',
    'set autosaves ""', 'set diplomacy ALL', 'set contactturns 20',
    // `novice` (etc.) with no argument sets every AI and the default for new ones.
    `set aifill ${s.seats.length + s.aiPlayers}`, s.aiSkill,
  ];
}
