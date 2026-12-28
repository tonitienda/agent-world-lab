// One player's house. Every night the house is empty again except the Entrance Hall and the Vault;
// rooms appear as doors are opened. Clues and wrong guesses are remembered across nights.
import { allCodes, hashSeed, makePuzzle, placed, rng, type Code } from "./puzzle.js";
import { BIT, DIRS, OPPOSITE, ROOMS, RULES as R, SHAPES, STEP, SYMBOLS, doorsText, rotate, type Dir, type Symbol } from "./rules.js";

export type Placed = { room: string; doors: number; night: number };
export type Option = { room: string; doors: number[] };
export type Pending = { from: Dir; x: number; y: number; options: Option[] };
export type Guess = { code: Code; placed: number; night: number };

export type GameEvent =
  | { type: "night_started"; night: number }
  | { type: "door_opened"; x: number; y: number; dir: Dir; options: Option[] }
  | { type: "room_placed"; x: number; y: number; room: string; doors: number }
  | { type: "moved"; x: number; y: number }
  | { type: "gained"; oil?: number; keys?: number; coins?: number }
  | { type: "paid"; keys?: number; coins?: number }
  | { type: "clue"; index: number; text: string }
  | { type: "traded"; for: "oil" | "key" }
  | { type: "guess"; code: Code; placed: number }
  | { type: "vault_opened"; night: number; oilSpent: number }
  | { type: "night_ended"; night: number; why: "oil" | "stuck" | "chose" }
  | { type: "game_over"; won: boolean };

export type Result = { ok: boolean; message: string; events: GameEvent[] };

/** "N E", "N,S", "north east" -> door mask. */
export function parseDoors(text: string): number {
  return text.toUpperCase().split(/[^A-Z]+/).filter(Boolean).reduce((m, t) => m | (BIT[t[0] as Dir] ?? 0), 0);
}

export class House {
  readonly seed: number;
  readonly secret: Code;
  readonly clueList: string[];
  night = 0;
  oil = 0;
  keys = 0;
  coins = 0;
  x: number = R.entrance.x;
  y: number = R.entrance.y;
  grid: (Placed | null)[][] = [];
  pending: Pending | null = null;
  peek = false;
  cluesFound = 0;
  guesses: Guess[] = [];
  /** Oil burned over all nights: the race score. */
  oilSpent = 0;
  actions = 0;
  over = false;
  won = false;
  private readonly tests: ((c: Code) => boolean)[];

  constructor(seed: number) {
    this.seed = seed;
    const p = makePuzzle(seed);
    this.secret = p.secret;
    this.clueList = p.clues.map((c) => c.text);
    this.tests = p.clues.map((c) => c.test);
    this.startNight([]);
  }

  get clues() { return this.clueList.slice(0, this.cluesFound); }
  at(x: number, y: number) { return x >= 0 && y >= 0 && x < R.cols && y < R.rows ? this.grid[y][x] : undefined; }
  get room() { return this.grid[this.y][this.x]!; }

  private startNight(events: GameEvent[]) {
    this.night++;
    this.oil = R.start.oil; this.keys = R.start.keys; this.coins = R.start.coins;
    this.grid = Array.from({ length: R.rows }, () => Array<Placed | null>(R.cols).fill(null));
    this.grid[R.entrance.y][R.entrance.x] = { room: "entrance", doors: R.entrance.doors, night: this.night };
    this.grid[R.vault.y][R.vault.x] = { room: "vault", doors: R.vault.doors, night: this.night };
    this.x = R.entrance.x; this.y = R.entrance.y;
    this.pending = null; this.peek = false;
    events.push({ type: "night_started", night: this.night });
  }

  private endNight(why: "oil" | "stuck" | "chose", events: GameEvent[]) {
    events.push({ type: "night_ended", night: this.night, why });
    if (this.night >= R.nights) { this.over = true; events.push({ type: "game_over", won: false }); return; }
    this.startNight(events);
  }

  private spend(n: number) { const k = Math.min(this.oil, n); this.oil -= k; this.oilSpent += k; }

  /** Doors of the current house that lead to an empty cell inside the grid, with a walking route to each. */
  frontier(): { x: number; y: number; dir: Dir; route: Dir[] }[] {
    const out: { x: number; y: number; dir: Dir; route: Dir[] }[] = [];
    const seen = new Set<string>([`${this.x},${this.y}`]);
    const queue: { x: number; y: number; route: Dir[] }[] = [{ x: this.x, y: this.y, route: [] }];
    while (queue.length) {
      const c = queue.shift()!;
      const here = this.grid[c.y][c.x]!;
      for (const d of DIRS) {
        if (!(here.doors & BIT[d])) continue;
        const nx = c.x + STEP[d][0], ny = c.y + STEP[d][1];
        const next = this.at(nx, ny);
        if (next === undefined) continue;
        if (next === null) { out.push({ x: c.x, y: c.y, dir: d, route: c.route }); continue; }
        if (!(next.doors & BIT[OPPOSITE[d]]) || next.room === "vault" || seen.has(`${nx},${ny}`)) continue;
        seen.add(`${nx},${ny}`);
        queue.push({ x: nx, y: ny, route: [...c.route, d] });
      }
    }
    return out;
  }

  /** Walking route to a placed room, or null. */
  routeTo(tx: number, ty: number): Dir[] | null {
    const seen = new Set<string>([`${this.x},${this.y}`]);
    const queue: { x: number; y: number; route: Dir[] }[] = [{ x: this.x, y: this.y, route: [] }];
    while (queue.length) {
      const c = queue.shift()!;
      if (c.x === tx && c.y === ty) return c.route;
      const here = this.grid[c.y][c.x]!;
      for (const d of DIRS) {
        if (!(here.doors & BIT[d])) continue;
        const nx = c.x + STEP[d][0], ny = c.y + STEP[d][1], next = this.at(nx, ny);
        if (!next || !(next.doors & BIT[OPPOSITE[d]]) || next.room === "vault" || seen.has(`${nx},${ny}`)) continue;
        seen.add(`${nx},${ny}`);
        queue.push({ x: nx, y: ny, route: [...c.route, d] });
      }
    }
    return null;
  }

  canTryCode() { return this.x === R.vault.x && this.y === R.vault.y + 1 && (this.room.doors & BIT.N) !== 0; }

  private checkStuck(events: GameEvent[]) {
    if (this.over || this.pending) return;
    if (this.oil <= 0) { this.endNight("oil", events); return; }
    if (this.frontier().length > 0) return;
    const below = this.grid[R.vault.y + 1][R.vault.x];
    const vaultDoor = below !== null && (below.doors & BIT.N) !== 0 && this.routeTo(R.vault.x, R.vault.y + 1) !== null;
    if (!vaultDoor) this.endNight("stuck", events);
  }

  private guard(): string | null {
    if (this.over) return "The game is over.";
    return null;
  }

  /** Open a door from the current room into an empty space: shows the rooms you may draft. Costs nothing. */
  openDoor(dir: Dir): Result {
    const g = this.guard(); if (g) return { ok: false, message: g, events: [] };
    if (this.pending) return { ok: false, message: `You already opened the ${this.pending.from} door: choose one of its rooms first.`, events: [] };
    if (!(this.room.doors & BIT[dir])) return { ok: false, message: `This room has no ${dir} door. Doors here: ${doorsText(this.room.doors)}.`, events: [] };
    const nx = this.x + STEP[dir][0], ny = this.y + STEP[dir][1], next = this.at(nx, ny);
    if (next === undefined) return { ok: false, message: `The ${dir} door opens onto the outer wall; nothing is there.`, events: [] };
    if (next !== null) return { ok: false, message: `A room is already behind the ${dir} door: walk instead.`, events: [] };
    const options = this.draw(nx, ny, OPPOSITE[dir]);
    this.pending = { from: dir, x: nx, y: ny, options };
    this.peek = false;
    this.actions++;
    return { ok: true, message: `Behind the ${dir} door you may build one of ${options.length} rooms.`, events: [{ type: "door_opened", x: this.x, y: this.y, dir, options }] };
  }

  private draw(x: number, y: number, back: Dir): Option[] {
    const r = rng(hashSeed(this.seed, this.night, x, y));
    const ids = Object.keys(ROOMS).filter((id) => !ROOMS[id].deep || y <= 2);
    const count = this.peek ? R.peekDraws : R.draws;
    const picked: string[] = [];
    while (picked.length < count) {
      const pool = ids.filter((id) => !picked.includes(id));
      const total = pool.reduce((a, id) => a + ROOMS[id].weight, 0);
      let k = r() * total;
      for (const id of pool) { k -= ROOMS[id].weight; if (k <= 0) { picked.push(id); break; } }
      if (k > 0) picked.push(pool[pool.length - 1]);
    }
    if (picked.every((id) => ROOMS[id].cost)) picked[picked.length - 1] = r() < 0.5 ? "hallway" : "bend";
    return picked.map((room) => ({ room, doors: this.rotations(ROOMS[room].shape, x, y, back) }));
  }

  /** Door layouts of a shape that include the door back; layouts with doors into the outer wall are dropped when others remain. */
  private rotations(shape: keyof typeof SHAPES, x: number, y: number, back: Dir): number[] {
    let mask = SHAPES[shape];
    const all = new Set<number>();
    for (let i = 0; i < 4; i++) { if (mask & BIT[back]) all.add(mask); mask = rotate(mask); }
    const inside = (m: number) => DIRS.every((d) => !(m & BIT[d]) || this.at(x + STEP[d][0], y + STEP[d][1]) !== undefined);
    const list = [...all];
    const good = list.filter(inside);
    return good.length ? good : list;
  }

  /** Build one of the offered rooms, turned one of its allowed ways, and walk into it (1 oil). */
  choose(option: number, doors?: string): Result {
    const g = this.guard(); if (g) return { ok: false, message: g, events: [] };
    const p = this.pending;
    if (!p) return { ok: false, message: "No door is open: call open_door first.", events: [] };
    const o = p.options[option - 1];
    if (!o) return { ok: false, message: `Choose an option from 1 to ${p.options.length}.`, events: [] };
    const spec = ROOMS[o.room];
    let mask = o.doors[0];
    if (doors) {
      const want = parseDoors(doors);
      if (!o.doors.includes(want)) return { ok: false, message: `${spec.title} can be turned to have doors ${o.doors.map(doorsText).map((t) => `"${t}"`).join(" or ")}.`, events: [] };
      mask = want;
    } else if (o.doors.length > 1) return { ok: false, message: `Say which way to turn the ${spec.title}: doors ${o.doors.map(doorsText).map((t) => `"${t}"`).join(" or ")}.`, events: [] };
    if ((spec.cost?.keys ?? 0) > this.keys) return { ok: false, message: `${spec.title} costs ${spec.cost!.keys} key and you have ${this.keys}. Choose another room.`, events: [] };
    if ((spec.cost?.coins ?? 0) > this.coins) return { ok: false, message: `${spec.title} costs ${spec.cost!.coins} coins and you have ${this.coins}. Choose another room.`, events: [] };
    const events: GameEvent[] = [];
    if (spec.cost) { this.keys -= spec.cost.keys ?? 0; this.coins -= spec.cost.coins ?? 0; events.push({ type: "paid", ...spec.cost }); }
    this.grid[p.y][p.x] = { room: o.room, doors: mask, night: this.night };
    events.push({ type: "room_placed", x: p.x, y: p.y, room: o.room, doors: mask });
    this.pending = null;
    this.actions++;
    this.enter(p.x, p.y, events);
    return { ok: true, message: `You built the ${spec.title} and walked in.`, events };
  }

  private enter(x: number, y: number, events: GameEvent[]) {
    this.x = x; this.y = y;
    this.spend(1);
    events.push({ type: "moved", x, y });
    const placedRoom = this.grid[y][x]!;
    const spec = ROOMS[placedRoom.room];
    if (spec && !(placedRoom as Placed & { used?: boolean }).used) {
      (placedRoom as Placed & { used?: boolean }).used = true;
      const g = spec.gain;
      if (g && (g.oil || g.keys || g.coins)) {
        if (g.oil && g.oil > 0) this.oil += g.oil; else if (g.oil) this.spend(-g.oil);
        this.keys += g.keys ?? 0; this.coins += g.coins ?? 0;
        events.push({ type: "gained", ...(g.oil ? { oil: g.oil } : {}), ...(g.keys ? { keys: g.keys } : {}), ...(g.coins ? { coins: g.coins } : {}) });
      }
      for (let i = 0; i < (g?.clues ?? 0); i++) {
        if (this.cluesFound >= this.clueList.length) break;
        events.push({ type: "clue", index: this.cluesFound, text: this.clueList[this.cluesFound] });
        this.cluesFound++;
      }
      if (spec.peek) this.peek = true;
    }
    this.checkStuck(events);
  }

  /** Walk through rooms already built, one step per direction (1 oil each). */
  walk(route: Dir[]): Result {
    const g = this.guard(); if (g) return { ok: false, message: g, events: [] };
    if (this.pending) return { ok: false, message: "A door is open: choose one of its rooms first.", events: [] };
    const events: GameEvent[] = [];
    const startNight = this.night;
    let steps = 0;
    for (const d of route) {
      if (this.over || this.night !== startNight) break;
      const nx = this.x + STEP[d][0], ny = this.y + STEP[d][1], next = this.at(nx, ny);
      const why = !(this.room.doors & BIT[d]) ? `no ${d} door here` : next === undefined ? "the outer wall" : next === null ? `nothing built behind the ${d} door yet (open_door)` :
        next.room === "vault" ? "the Vault is sealed: try_code from this room" : !(next.doors & BIT[OPPOSITE[d]]) ? `the room to the ${d} has no door on this side` : null;
      if (why) return { ok: steps > 0, message: `Stopped after ${steps} step${steps === 1 ? "" : "s"}: ${why}.`, events };
      this.enter(nx, ny, events);
      steps++;
    }
    this.actions++;
    return { ok: true, message: `Walked ${steps} step${steps === 1 ? "" : "s"}.`, events };
  }

  trade(what: "oil" | "key"): Result {
    const g = this.guard(); if (g) return { ok: false, message: g, events: [] };
    if (!ROOMS[this.room.room]?.trade) return { ok: false, message: "There is no one to trade with here; find a Night Market.", events: [] };
    const price = what === "oil" ? R.trade.oilFor : R.trade.keyFor;
    if (this.coins < price) return { ok: false, message: `That costs ${price} coins; you have ${this.coins}.`, events: [] };
    this.coins -= price;
    if (what === "oil") this.oil += R.trade.oil; else this.keys++;
    this.actions++;
    return { ok: true, message: what === "oil" ? `Traded ${price} coins for ${R.trade.oil} oil.` : `Traded ${price} coins for a key.`, events: [{ type: "traded", for: what }] };
  }

  /** Try a code on the Vault door, from the room right below the Vault. */
  tryCode(code: string[]): Result {
    const g = this.guard(); if (g) return { ok: false, message: g, events: [] };
    if (this.pending) return { ok: false, message: "A door is open: choose one of its rooms first.", events: [] };
    if (!this.canTryCode()) return { ok: false, message: `You must stand in the room right below the Vault (column ${R.vault.x + 1}, row ${R.vault.y + 2}) and that room needs a N door.`, events: [] };
    const guess = code.map((c) => SYMBOLS.find((s) => s.toLowerCase() === c.trim().toLowerCase()));
    if (guess.length !== R.codeLength || guess.some((s) => !s) || new Set(guess).size !== guess.length) return { ok: false, message: `A code is ${R.codeLength} different symbols from ${SYMBOLS.join(", ")}.`, events: [] };
    const c = guess as Symbol[];
    const n = placed(c, this.secret);
    this.guesses.push({ code: c, placed: n, night: this.night });
    this.actions++;
    const events: GameEvent[] = [{ type: "guess", code: c, placed: n }];
    if (n === R.codeLength) {
      this.over = true; this.won = true;
      events.push({ type: "vault_opened", night: this.night, oilSpent: this.oilSpent }, { type: "game_over", won: true });
      return { ok: true, message: "The Vault opens!", events };
    }
    this.spend(R.wrongCode);
    this.checkStuck(events);
    return { ok: true, message: `Wrong code: ${n} of ${R.codeLength} symbols are in the right place. The lock bites: -${R.wrongCode} oil.`, events };
  }

  endNightNow(): Result {
    const g = this.guard(); if (g) return { ok: false, message: g, events: [] };
    const events: GameEvent[] = [];
    this.pending = null;
    this.actions++;
    this.endNight("chose", events);
    return { ok: true, message: this.over ? "That was the last night." : `Night ${this.night} begins.`, events };
  }

  /** Codes that agree with every clue found and every guess made. For bots and tests; players work it out. */
  candidates(): Code[] {
    return allCodes().filter((c) => this.tests.slice(0, this.cluesFound).every((t) => t(c)) && this.guesses.every((g) => placed(g.code, c) === g.placed));
  }
}
