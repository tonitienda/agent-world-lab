// A race: two players, each in their own copy of the same house (same seed, same Vault code, and the
// same three rooms behind the same door). Nobody waits for anybody: the replay lines their moves up.
import { House, type GameEvent, type Result } from "./engine.js";
import { botMove, type BotStyle } from "./bots.js";
import { ROOMS, RULES as R, SYMBOLS, TITLE, doorsText, type Dir } from "./rules.js";

export type Seat = { name: string; team: string; kind: "agent" | "bot"; label?: string };
export type Snapshot = {
  night: number; oil: number; keys: number; coins: number; x: number; y: number;
  rooms: [number, number, string, number][];
  pending: { x: number; y: number; from: Dir; options: { room: string; doors: number[] }[] } | null;
  clues: number; oilSpent: number; over: boolean; won: boolean;
};
export type Step = { seat: number; n: number; at: number; tool: string; args: Record<string, unknown>; say?: string; ok: boolean; message: string; events: GameEvent[]; after: Snapshot };
export type Replay = {
  game: "rooms"; title: string; version: 1; rules: typeof R; rooms: typeof ROOMS; seed: number;
  secret: string[]; clues: string[];
  seats: Seat[]; start: Snapshot; steps: Step[];
  result: { winner: number | null; reason: string; scores: { won: boolean; night: number; oilSpent: number; actions: number }[] } | null;
};

const snapshot = (h: House): Snapshot => ({
  night: h.night, oil: h.oil, keys: h.keys, coins: h.coins, x: h.x, y: h.y,
  rooms: h.grid.flatMap((row, y) => row.flatMap((c, x) => (c ? [[x, y, c.room, c.doors] as [number, number, string, number]] : []))),
  pending: h.pending ? { x: h.pending.x, y: h.pending.y, from: h.pending.from, options: h.pending.options.map((o) => ({ room: o.room, doors: o.doors })) } : null,
  clues: h.cluesFound, oilSpent: h.oilSpent, over: h.over, won: h.won,
});

export const roomTitle = (id: string) => (id === "entrance" ? "Entrance Hall" : id === "vault" ? "Vault" : ROOMS[id].title);
const cell = (x: number, y: number) => `c${x + 1}r${y + 1}`;

export class RoomsMatch {
  readonly seats: Seat[];
  readonly houses: House[];
  readonly replay: Replay;
  private readonly onStep: (m: RoomsMatch) => void;
  private readonly seen: number[] = [0, 0];

  constructor(options: { seats: Seat[]; seed: number; onStep?: (m: RoomsMatch) => void }) {
    this.seats = options.seats;
    this.houses = options.seats.map(() => new House(options.seed));
    this.onStep = options.onStep ?? (() => undefined);
    const h = this.houses[0];
    this.replay = { game: "rooms", title: TITLE, version: 1, rules: R, rooms: ROOMS, seed: options.seed, secret: h.secret, clues: h.clueList, seats: this.seats, start: snapshot(h), steps: [], result: null };
  }

  get over() { return this.houses.every((h) => h.over); }

  act(seat: number, tool: string, args: Record<string, unknown>, say?: string): { ok: boolean; message: string; happened: string[]; view: ReturnType<RoomsMatch["view"]> } {
    const h = this.houses[seat];
    let r: Result;
    switch (tool) {
      case "open_door": r = h.openDoor(String(args.dir ?? "").toUpperCase()[0] as Dir); break;
      case "choose_room": r = h.choose(Number(args.option), args.doors as string | undefined); break;
      case "walk": r = h.walk(((args.route as string[]) ?? []).map((d) => d.toUpperCase()[0] as Dir)); break;
      case "trade": r = h.trade(args.what === "key" ? "key" : "oil"); break;
      case "try_code": r = h.tryCode((args.code as string[]) ?? []); break;
      case "end_night": r = h.endNightNow(); break;
      default: r = { ok: false, message: `Unknown action ${tool}`, events: [] };
    }
    if (r.ok || r.events.length) {
      this.replay.steps.push({ seat, n: this.replay.steps.filter((s) => s.seat === seat).length, at: Date.now(), tool, args, ...(say ? { say } : {}), ok: r.ok, message: r.message, events: r.events, after: snapshot(h) });
    }
    if (this.over && !this.replay.result) this.finishResult();
    this.onStep(this);
    return { ok: r.ok, message: r.message, happened: this.describe(r.events), view: this.view(seat) };
  }

  private finishResult() {
    const scores = this.houses.map((h) => ({ won: h.won, night: h.night, oilSpent: h.oilSpent, actions: h.actions }));
    const rank = (i: number) => (scores[i].won ? scores[i].night * 1000 + scores[i].oilSpent : Infinity);
    const [a, b] = [rank(0), rank(1)];
    const winner = a === b ? null : a < b ? 0 : 1;
    this.replay.result = { winner, reason: winner === null ? (a === Infinity ? "nobody opened the Vault" : "tie") : scores[1 - winner].won ? "fewer nights and less oil" : "only one opened the Vault", scores };
  }

  /** Bots play a seat to the end. */
  playBot(seat: number, style: BotStyle = "careful") {
    const h = this.houses[seat];
    let guard = 0;
    while (!h.over && guard++ < 500) {
      const m = botMove(h, style);
      const { tool, ...args } = m;
      this.act(seat, tool, args as Record<string, unknown>, undefined);
    }
  }

  private describe(events: GameEvent[]): string[] {
    const out: string[] = [];
    for (const e of events) {
      switch (e.type) {
        case "gained": out.push(`Gained: ${Object.entries(e).filter(([k]) => k !== "type").map(([k, v]) => `${(v as number) > 0 ? "+" : ""}${v} ${k}`).join(", ")}`); break;
        case "paid": out.push(`Paid: ${Object.entries(e).filter(([k]) => k !== "type").map(([k, v]) => `${v} ${k}`).join(", ")}`); break;
        case "clue": out.push(`CLUE ${e.index + 1}: ${e.text}`); break;
        case "night_ended": out.push(`Night ${e.night} is over (${e.why === "oil" ? "your lamp ran dry" : e.why === "stuck" ? "no door left to open" : "you ended it"}).`); break;
        case "night_started": out.push(`Night ${e.night} of ${R.nights} begins. The house is empty again; your clues and guesses are remembered.`); break;
        case "vault_opened": out.push(`THE VAULT IS OPEN on night ${e.night}, after ${e.oilSpent} oil.`); break;
        case "game_over": if (!e.won) out.push("Your last night is over. The Vault stays shut."); break;
      }
    }
    return out;
  }

  /** Everything a player knows. Columns 1-5 west to east, rows 1-7 north to south; the Vault is c3r1. */
  view(seat: number) {
    const h = this.houses[seat];
    const optionText = (o: { room: string; doors: number[] }, i: number) => {
      const s = ROOMS[o.room];
      return { option: i + 1, room: s.title, does: s.blurb, ...(s.cost ? { cost: Object.entries(s.cost).map(([k, v]) => `${v} ${k}`).join(", ") } : {}), doorLayouts: o.doors.map(doorsText) };
    };
    const rooms = h.grid.flatMap((row, y) => row.flatMap((c, x) => (c ? [`${cell(x, y)} ${roomTitle(c.room)} (doors ${doorsText(c.doors)})`] : [])));
    const below = h.grid[R.vault.y + 1][R.vault.x];
    const route = below && below.doors & 1 ? h.routeTo(R.vault.x, R.vault.y + 1) : null;
    return {
      status: h.over ? (h.won ? "vault opened" : "out of nights") : "playing",
      night: `${h.night} of ${R.nights}`,
      oil: h.oil, keys: h.keys, coins: h.coins,
      youAreIn: `${cell(h.x, h.y)} ${roomTitle(h.room.room)}, doors ${doorsText(h.room.doors)}`,
      ...(h.pending ? { choose: { behind: `the ${h.pending.from} door, at ${cell(h.pending.x, h.pending.y)}`, options: h.pending.options.map(optionText) } } : {}),
      house: rooms,
      unopenedDoors: h.frontier().map((f) => `${cell(f.x, f.y)} ${f.dir} door${f.route.length ? ` (walk ${f.route.join(" ")} first, ${f.route.length} oil)` : " (here)"}`),
      vaultDoor: h.canTryCode() ? "You are at the Vault door: try_code works here." : route ? `Reachable: walk ${route.join(" ")} (${route.length} oil), then try_code.` : `Not reachable yet: build a room at ${cell(R.vault.x, R.vault.y + 1)} with a N door, connected to the house.`,
      clues: h.clues,
      cluesFound: `${h.cluesFound} of ${h.clueList.length}`,
      guesses: h.guesses.map((g) => `${g.code.join(" ")}: ${g.placed} in the right place`),
      symbols: SYMBOLS.join(", "),
    };
  }
}
