export type Team = 0 | 1;
export type Vec = { x: number; y: number };
export type Lane = "top" | "bot";
export type HeroClass = "bulwark" | "slinger" | "mender" | "sapper";
export type ItemId = "blade" | "plate" | "boots" | "hourglass" | "siegekit";
export type Stance = "push" | "attack" | "move" | "hold" | "retreat" | "capture";
export type Focus = "auto" | "heroes" | "minions" | "structures";
export type UnitKind = "hero" | "minion" | "giant" | "tower" | "core";

/** An ability to use during the coming round, as soon as it is ready and its target is in range. */
export type Cast = { ability: 1 | 2; target?: string; x?: number; y?: number };

/** One hero's standing order for a round. The hero carries it out on its own, tick by tick. */
export type Order = {
  stance: Stance;
  /** push: which lane to walk down. */
  lane?: Lane;
  /** attack: the unit to chase. */
  target?: string;
  /** move: where to go. */
  x?: number;
  y?: number;
  /** What to hit first among enemies in reach. */
  focus?: Focus;
  cast?: Cast[];
  buy?: ItemId[];
};

export type HeroInfo = {
  seat: number;
  name: string;
  cls: HeroClass;
  level: number;
  xp: number;
  gold: number;
  items: ItemId[];
  /** Ticks until each ability is ready. */
  abilityCd: [number, number];
  /** Ticks until respawn while dead. */
  respawn: number;
  order: Order;
  /** Casts of the current order not yet carried out. */
  casts: Cast[];
  /** Items ordered away from base; bought on arrival there, while this order stands. */
  shopping: ItemId[];
  kills: number;
  deaths: number;
  assists: number;
  /** Enemy heroes that hurt this hero recently: id -> tick. Decides kill credit and assists. */
  hurtBy: Record<string, number>;
};

export type Unit = {
  id: string;
  kind: UnitKind;
  team: Team;
  pos: Vec;
  hp: number;
  maxHp: number;
  alive: boolean;
  damage: number;
  range: number;
  /** Ticks between basic attacks. */
  period: number;
  cooldown: number;
  /** Units per second. */
  speed: number;
  lane?: Lane;
  /** Sideways offset from the lane, so a wave does not walk in a single dot. */
  offset?: number;
  stun: number;
  root: number;
  rally: number;
  guard: number;
  /** Towers and cores keep shooting the same target while it stays in range. */
  targetId?: string;
  hero?: HeroInfo;
};

export type Bomb = { owner: string; team: Team; pos: Vec; fuse: number; power: number };

export type Lantern = {
  /** Capture progress per team, in ticks. */
  progress: [number, number];
  /** Ticks until the Lantern lights again; 0 while it can be captured. */
  dormant: number;
  /** Coming waves that include a Giant, per team. */
  giantWaves: [number, number];
  captures: [number, number];
};

export type MatchEvent =
  | { tick: number; type: "wave"; wave: number; giants: Team[] }
  | { tick: number; type: "cast"; hero: string; ability: 1 | 2; name: string; target?: string; pos?: Vec; affected?: string[] }
  | { tick: number; type: "bomb_exploded"; owner: string; pos: Vec; affected: string[] }
  | { tick: number; type: "hero_killed"; hero: string; by: string | null; byKind: UnitKind | "bomb"; assists: string[]; pos: Vec }
  | { tick: number; type: "respawned"; hero: string }
  | { tick: number; type: "level_up"; hero: string; level: number }
  | { tick: number; type: "bought"; hero: string; item: ItemId }
  | { tick: number; type: "tower_destroyed"; tower: string; team: Team; lane: Lane; by: string | null }
  | { tick: number; type: "core_exposed"; team: Team }
  | { tick: number; type: "lantern_captured"; team: Team; heroes: string[] }
  | { tick: number; type: "lantern_lit" }
  | { tick: number; type: "giant_slain"; giant: string; team: Team; by: string | null }
  | { tick: number; type: "match_over"; winner: Team | null; reason: "core" | "towers" | "core_health" | "kills" | "draw" };

export type MatchState = {
  tick: number;
  units: Unit[];
  bombs: Bomb[];
  lantern: Lantern;
  wave: number;
  nextId: number;
  over: boolean;
  winner: Team | null;
  reason: string | null;
  /** Basic attacks fired this tick, for the viewer: [attacker, target]. */
  shots: [string, string][];
  /** Tick at which each hero last hurt an enemy hero; towers punish that. */
  aggro: Record<string, number>;
};

export type HeroSetup = { name: string; cls: HeroClass };
