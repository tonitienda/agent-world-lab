// Every number and every room of the game. Our own game: its rules, rooms, names and look are original.

export const TITLE = "The Shifting House";

/** Door bits. */
export const N = 1, E = 2, S = 4, W = 8;
export type Dir = "N" | "E" | "S" | "W";
export const DIRS: Dir[] = ["N", "E", "S", "W"];
export const BIT: Record<Dir, number> = { N, E, S, W };
export const STEP: Record<Dir, [number, number]> = { N: [0, -1], E: [1, 0], S: [0, 1], W: [-1, 0] };
export const OPPOSITE: Record<Dir, Dir> = { N: "S", E: "W", S: "N", W: "E" };
export const doorsText = (mask: number) => DIRS.filter((d) => mask & BIT[d]).join(" ");
/** Rotate a door mask a quarter turn clockwise. */
export const rotate = (mask: number) => ((mask << 1) | (mask >> 3)) & 15;

export type Shape = "dead end" | "corridor" | "corner" | "tee" | "cross";
export const SHAPES: Record<Shape, number> = { "dead end": S, corridor: N | S, corner: S | E, tee: S | E | W, cross: N | E | S | W };

export type RoomSpec = {
  title: string;
  shape: Shape;
  /** Relative chance to be drawn. */
  weight: number;
  /** Paid when you choose it. */
  cost?: { keys?: number; coins?: number };
  /** Gained (or lost) the first time you enter it each night. */
  gain?: { oil?: number; keys?: number; coins?: number; clues?: number };
  /** Special powers. */
  trade?: boolean;
  peek?: boolean;
  /** Only drawn in the top rows, close to the Vault. */
  deep?: boolean;
  blurb: string;
};

export const ROOMS: Record<string, RoomSpec> = {
  hallway: { title: "Hallway", shape: "corridor", weight: 10, blurb: "A long, quiet hallway." },
  junction: { title: "Junction", shape: "cross", weight: 5, blurb: "Four doors, four choices." },
  landing: { title: "Landing", shape: "tee", weight: 8, blurb: "A creaking landing with three doors." },
  bend: { title: "Bend", shape: "corner", weight: 8, blurb: "A passage that turns a corner." },
  pantry: { title: "Pantry", shape: "corner", weight: 6, gain: { oil: 3 }, blurb: "Spare lamp oil on the shelves: +3 oil." },
  boiler: { title: "Boiler Room", shape: "tee", weight: 4, gain: { oil: 4 }, blurb: "Warm pipes and an oil drum: +4 oil." },
  lamproom: { title: "Lamp Room", shape: "dead end", weight: 2, gain: { oil: 7 }, blurb: "Rows of full lamps: +7 oil." },
  coatroom: { title: "Coat Room", shape: "dead end", weight: 5, gain: { keys: 1 }, blurb: "A key in a coat pocket: +1 key." },
  workshop: { title: "Workshop", shape: "tee", weight: 3, gain: { keys: 1, coins: 1 }, blurb: "Tools, a key and a coin: +1 key, +1 coin." },
  countinghouse: { title: "Counting House", shape: "dead end", weight: 4, gain: { coins: 4 }, blurb: "Ledgers and loose change: +4 coins." },
  strongroom: { title: "Strongroom", shape: "dead end", weight: 3, cost: { keys: 1 }, gain: { coins: 9 }, blurb: "Locked; costs a key. Full of coins: +9 coins." },
  study: { title: "Study", shape: "corner", weight: 5, gain: { clues: 1 }, blurb: "A desk with notes about the Vault: 1 clue." },
  gallery: { title: "Portrait Gallery", shape: "corridor", weight: 5, gain: { clues: 1 }, blurb: "One portrait holds a hint: 1 clue." },
  chapel: { title: "Chapel", shape: "tee", weight: 3, gain: { clues: 1 }, blurb: "Words carved in a pew: 1 clue." },
  archive: { title: "Archive", shape: "tee", weight: 3, cost: { keys: 1 }, gain: { clues: 2 }, blurb: "Locked; costs a key. Old records: 2 clues." },
  observatory: { title: "Observatory", shape: "cross", weight: 1, cost: { coins: 3 }, gain: { clues: 2, oil: 2 }, blurb: "Costs 3 coins. Star charts: 2 clues, +2 oil." },
  cellar: { title: "Cellar Stairs", shape: "dead end", weight: 2, gain: { clues: 1, oil: -2 }, blurb: "A long climb down to a scratched wall: 1 clue, -2 oil." },
  market: { title: "Night Market", shape: "tee", weight: 3, trade: true, blurb: "A peddler trades here: 2 coins for 3 oil, or 3 coins for a key." },
  maproom: { title: "Map Room", shape: "corner", weight: 3, peek: true, blurb: "Plans of the house: your next door shows 4 rooms instead of 3." },
  conservatory: { title: "Conservatory", shape: "corner", weight: 3, gain: { oil: 2, coins: 2 }, blurb: "Glass and plants: +2 oil, +2 coins." },
  musicroom: { title: "Music Room", shape: "corridor", weight: 3, gain: { coins: 2 }, blurb: "Coins in a piano: +2 coins." },
  courtyard: { title: "Courtyard", shape: "cross", weight: 2, cost: { coins: 1 }, gain: { oil: 3 }, blurb: "Costs 1 coin. Fresh air: +3 oil." },
  draughty: { title: "Draughty Hall", shape: "cross", weight: 4, gain: { oil: -2 }, blurb: "Wind blows out your lamp: -2 oil. But four doors." },
  collapsed: { title: "Collapsed Passage", shape: "dead end", weight: 3, gain: { oil: -3 }, blurb: "Rubble and a dead end: -3 oil." },
  vestibule: { title: "Vestibule", shape: "corridor", weight: 2, deep: true, gain: { clues: 1 }, blurb: "An inscription near the Vault: 1 clue." },
};

export const SYMBOLS = ["Moon", "Key", "Crown", "Fish", "Bell", "Star"] as const;
export type Symbol = (typeof SYMBOLS)[number];

export const RULES = {
  cols: 5,
  rows: 7,
  entrance: { x: 2, y: 6, doors: N | E | W },
  vault: { x: 2, y: 0, doors: S },
  start: { oil: 14, keys: 1, coins: 2 },
  nights: 3,
  /** Oil lost on a wrong Vault code. */
  wrongCode: 3,
  draws: 3,
  peekDraws: 4,
  trade: { oilFor: 2, oil: 3, keyFor: 3 },
  codeLength: 3,
};
