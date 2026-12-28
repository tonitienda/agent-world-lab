// One live match for two seats. Each player hands in one set of orders per round; the round resolves
// when both have answered (or the round timer runs out). Time is frozen while players think.
// Also keeps the replay.
import { createBot, type BotKind } from "./bots.js";
import { clock, eventCaption } from "./captions.js";
import { commanderOf, createMatch, dist, foe, freePads, isBuilding, isCombat, isUnit, PADS, step, supply, visibleTo, type Entity, type MatchEvent, type MatchState, type Team } from "./engine.js";
import { applyOrders, type Orders } from "./orders.js";
import { BUILDINGS, RULES as R, TITLE, UNITS, type Vec } from "./rules.js";

export type Seat = { name: string; team: string; kind: "agent" | BotKind; label?: string };
export type MatchOptions = { seats: [Seat, Seat]; roundTimeoutMs?: number; onRound?: (m: RtsMatch) => void };

/** [id, x, y, hp, extra]; extra: buildings = construction or production progress 0..100 (negative while building), drones = 1 when carrying. */
export type FrameEntity = [string, number, number, number, number];
export type Frame = {
  t: number;
  e: FrameEntity[];
  /** Relays: owner (-1 none), progress team 0, progress team 1 (ticks). */
  r: [number, number, number][];
  ember: [number, number];
  uplink: [number, number];
  supply: [[number, number], [number, number]];
  lance: [number, number];
  /** Pending strikes: x, y, ticks left, team. */
  st: [number, number, number, number][];
  /** Shots since the last frame: from id, to x, to y, kind (0 bullet, 1 shell, 2 laser). */
  s: [string, number, number, number][];
  /** Ember left per node. */
  n: number[];
  /** Per team: Shield Dome ticks left, ticks until a fallen Commander is back. */
  cm?: [[number, number], [number, number]];
};
export type OrderRecord = { tick: number; round: number; seat: number; orders: Orders | null; say?: string; problems: string[]; late?: boolean; thinkMs?: number };
export type Replay = {
  game: "rts";
  title: string;
  version: 1;
  rules: typeof R;
  units: typeof UNITS;
  buildings: typeof BUILDINGS;
  pads: typeof PADS;
  nodes: { pos: Vec; site: string; ember: number }[];
  seats: { name: string; team: string; kind: string; label?: string }[];
  registry: MatchState["registry"];
  frames: Frame[];
  events: MatchEvent[];
  orders: OrderRecord[];
  result: { winner: Team | null; reason: string; ticks: number } | null;
};

export const FRAME_EVERY = 5;
const r1 = (n: number) => Math.round(n * 10) / 10;
const p1 = (v: Vec): [number, number] => [r1(v.x), r1(v.y)];
const secs = (ticks: number) => Math.ceil(ticks / R.tps);

export type View = ReturnType<RtsMatch["view"]>;
export type RoundResult = { ok: boolean; problems: string[]; happened: string[]; view: View };
type Waiting = { orders: Orders; say?: string; at: number; resolve: (r: RoundResult) => void };

export class RtsMatch {
  readonly seats: [Seat, Seat];
  readonly replay: Replay;
  readonly state: MatchState;
  round = 0;
  private readonly bots: (ReturnType<typeof createBot> | null)[];
  private readonly waiting = new Map<number, Waiting>();
  private readonly missed = [0, 0];
  private readonly recent: MatchEvent[][] = [[], []];
  /** Enemy buildings each side has seen: id -> last known. */
  private readonly memory: Record<string, { type: string; pos: [number, number]; hp: number; tick: number }>[] = [{}, {}];
  private timer: NodeJS.Timeout | null = null;
  private roundOpenedAt = Date.now();
  private readonly roundTimeoutMs: number;
  private readonly onRound: (m: RtsMatch) => void;
  private shotBuffer: Frame["s"] = [];

  constructor(options: MatchOptions) {
    this.seats = options.seats;
    this.roundTimeoutMs = options.roundTimeoutMs ?? 120_000;
    this.onRound = options.onRound ?? (() => undefined);
    this.bots = this.seats.map((seat, i) => (seat.kind === "agent" ? null : createBot(seat.kind, i as Team)));
    this.state = createMatch();
    this.replay = {
      game: "rts", title: TITLE, version: 1, rules: R, units: UNITS, buildings: BUILDINGS, pads: PADS,
      nodes: this.state.nodes.map((n) => ({ pos: n.pos, site: n.site, ember: n.ember })),
      seats: this.seats.map((s) => ({ name: s.name, team: s.team, kind: s.kind, ...(s.label ? { label: s.label } : {}) })),
      registry: this.state.registry, frames: [], events: [], orders: [], result: null,
    };
    this.snapshot();
  }

  get over() { return this.state.over; }
  get agentSeats() { return this.seats.map((s, i) => (s.kind === "agent" ? i : -1)).filter((i) => i >= 0); }

  order(seat: number, orders: Orders, say?: string): Promise<RoundResult> {
    if (this.state.over) return Promise.resolve({ ok: false, problems: ["The match is over."], happened: [], view: this.view(seat) });
    if (this.waiting.has(seat)) return Promise.resolve({ ok: false, problems: ["You already gave orders for this round; wait for it to resolve."], happened: [], view: this.view(seat) });
    return new Promise<RoundResult>((resolve) => {
      this.waiting.set(seat, { orders, say, at: Date.now(), resolve });
      this.missed[seat] = 0;
      const expected = this.agentSeats.filter((i) => this.missed[i] < 2);
      if (expected.every((i) => this.waiting.has(i))) this.resolveRound();
      else this.timer ??= setTimeout(() => this.resolveRound(), this.roundTimeoutMs);
    });
  }

  leave(seat: number) {
    this.missed[seat] = 99;
    if (this.state.over || this.waiting.size === 0) return;
    if (this.agentSeats.filter((i) => this.missed[i] < 2).every((i) => this.waiting.has(i))) this.resolveRound();
  }

  finish() { while (!this.state.over) this.resolveRound(); }

  private resolveRound() {
    const s = this.state;
    if (this.timer) { clearTimeout(this.timer); this.timer = null; }
    if (s.over) return;
    this.round++;
    const results: { seat: number; problems: string[]; waiter?: Waiting }[] = [];
    for (const seat of [0, 1] as Team[]) {
      const waiter = this.waiting.get(seat), bot = this.bots[seat];
      const orders = waiter?.orders ?? (bot ? bot(s) : null);
      const problems = orders ? applyOrders(s, seat, orders) : [];
      if (!orders && this.seats[seat].kind === "agent") this.missed[seat]++;
      this.replay.orders.push({ tick: s.tick, round: this.round, seat, orders, ...(waiter?.say ? { say: waiter.say } : {}), problems,
        ...(orders ? {} : { late: true }), ...(waiter ? { thinkMs: waiter.at - this.roundOpenedAt } : {}) });
      results.push({ seat, problems, waiter });
    }
    this.waiting.clear();
    const events: MatchEvent[] = [];
    for (let i = 0; i < R.roundTicks && !s.over; i++) {
      events.push(...step(s));
      for (const sh of s.shots) this.shotBuffer.push([sh.from, r1(sh.to.x), r1(sh.to.y), sh.kind === "bullet" ? 0 : sh.kind === "shell" ? 1 : 2]);
      if (s.tick % FRAME_EVERY === 0 || s.over) this.snapshot();
      if (s.tick % 10 === 0) this.remember();
    }
    this.replay.events.push(...events);
    if (s.over) this.replay.result = { winner: s.winner, reason: s.reason ?? "", ticks: s.tick };
    for (const seat of [0, 1]) this.recent[seat].push(...events);
    this.roundOpenedAt = Date.now();
    this.onRound(this);
    for (const { seat, problems, waiter } of results) {
      if (!waiter) continue;
      waiter.resolve({ ok: problems.length === 0, problems, happened: this.happened(seat), view: this.view(seat) });
    }
  }

  private remember() {
    const s = this.state;
    for (const team of [0, 1] as Team[]) {
      const mem = this.memory[team];
      for (const e of s.entities) {
        if (e.team === team || !isBuilding(e)) continue;
        if (!e.alive) { if (mem[e.id] && visibleTo(s, team, e.pos)) delete mem[e.id]; continue; }
        if (visibleTo(s, team, e.pos, BUILDINGS[e.type as keyof typeof BUILDINGS].radius)) mem[e.id] = { type: e.type, pos: p1(e.pos), hp: Math.round(e.hp), tick: s.tick };
      }
    }
  }

  private happened(seat: number): string[] {
    const s = this.state, team = seat as Team;
    const lines: string[] = [];
    let ourLosses = 0, theirLosses = 0;
    const lostTypes: Record<string, number> = {}, killedTypes: Record<string, number> = {};
    for (const e of this.recent[seat].splice(0)) {
      if (e.type === "unit_lost") {
        if (e.team === team) { ourLosses++; lostTypes[e.unit] = (lostTypes[e.unit] ?? 0) + 1; }
        else if (visibleTo(s, team, e.pos, 2) || e.by) { theirLosses++; killedTypes[e.unit] = (killedTypes[e.unit] ?? 0) + 1; }
        continue;
      }
      if ((e.type === "building_started" || e.type === "building_done") && e.team !== team) continue;
      if (e.type === "building_destroyed" && e.team !== team && !e.by) continue;
      if (e.type === "shield_up" && e.team !== team && !visibleTo(s, team, e.pos, 2)) continue;
      if (e.type === "commander_back" && e.team !== team) continue;
      if (e.type === "lance_fired" && e.team !== team) { lines.push(`[${clock(e.tick)}] Warning: an enemy Orbital Lance is targeting (${Math.round(e.pos.x)}, ${Math.round(e.pos.y)})`); continue; }
      const line = eventCaption(e, (t) => (t === team ? "You" : "The enemy"), team);
      if (line) lines.push(`[${clock(e.tick)}] ${line}`);
    }
    const list = (m: Record<string, number>) => Object.entries(m).map(([k, n]) => `${n} ${UNITS[k as keyof typeof UNITS].title}${n === 1 ? "" : "s"}`).join(", ");
    if (ourLosses) lines.push(`You lost ${list(lostTypes)} this round.`);
    if (theirLosses) lines.push(`You destroyed ${list(killedTypes)} this round.`);
    return lines;
  }

  private snapshot() {
    const s = this.state;
    const extra = (e: Entity) => {
      if (isBuilding(e)) {
        const spec = BUILDINGS[e.type as keyof typeof BUILDINGS];
        if (!e.built) return -Math.round((100 * (e.progress ?? 0)) / (spec.buildSeconds * R.tps));
        if (e.type === "array") return Math.round((1000 * (e.progress ?? 0)) / (R.array.holdSeconds * R.tps)) / 10;
        if (e.queue!.length) return Math.round((100 * (e.progress ?? 0)) / (UNITS[e.queue![0]].buildSeconds * R.tps));
        return 0;
      }
      return e.job && e.job.carry > 0 ? 1 : 0;
    };
    this.replay.frames.push({
      t: s.tick,
      e: s.entities.filter((e) => e.alive).map((e) => [e.id, r1(e.pos.x), r1(e.pos.y), Math.max(0, Math.round(e.hp)), extra(e)]),
      r: s.relays.map((r) => [r.owner ?? -1, r.progress[0], r.progress[1]]),
      ember: [Math.floor(s.ember[0]), Math.floor(s.ember[1])],
      uplink: [r1(s.uplink[0]), r1(s.uplink[1])],
      supply: [0, 1].map((t) => { const x = supply(s, t as Team); return [x.used, x.cap]; }) as Frame["supply"],
      lance: [s.lance[0], s.lance[1]],
      st: s.strikes.map((x) => [r1(x.pos.x), r1(x.pos.y), x.at - s.tick, x.team]),
      s: this.shotBuffer,
      n: s.nodes.map((n) => n.ember),
      cm: [[s.shield[0], s.commanderBack[0]], [s.shield[1], s.commanderBack[1]]],
    });
    this.shotBuffer = [];
    // The registry grows as units are made; the replay shares the object.
  }

  /** A name for a spot on the map, as players and captions say it. */
  placeName(p: Vec, team: Team): string {
    const spots: [string, Vec][] = [
      ["your base", R.spires[team]], ["enemy base", R.spires[foe(team)]],
      ...R.relays.map((r) => [`relay ${r.id}`, r.pos] as [string, Vec]),
      ...R.sites.map((x) => [`site ${x.id}`, x.pos] as [string, Vec]),
    ];
    let best = spots[0], bd = Infinity;
    for (const sp of spots) { const d = dist(sp[1], p); if (d < bd) { bd = d; best = sp; } }
    return bd < 13 ? best[0] : `(${Math.round(p.x)}, ${Math.round(p.y)})`;
  }

  /** Everything one side may know right now, kept short. */
  view(seat: number) {
    const s = this.state, team = seat as Team, enemy = foe(team);
    const mine = s.entities.filter((e) => e.alive && e.team === team);
    const sup = supply(s, team);
    const groups = (list: Entity[], withIds: boolean, withOrder: boolean) => {
      const m = new Map<string, { type: string; place: string; order?: string; ids: string[]; hp: number; maxHp: number }>();
      for (const u of list) {
        const place = this.placeName(u.pos, team);
        const order = withOrder && u.order ? u.order.action + (u.order.relay ? ` ${u.order.relay}` : u.order.targetId ? ` ${u.order.targetId}` : u.order.dest ? ` ${this.placeName(u.order.dest, team)}` : "") : undefined;
        const key = `${u.type}|${place}|${order ?? ""}`;
        const g = m.get(key) ?? { type: UNITS[u.type as keyof typeof UNITS].title, place, ...(order ? { order } : {}), ids: [], hp: 0, maxHp: 0 };
        g.ids.push(u.id); g.hp += u.hp; g.maxHp += u.maxHp;
        m.set(key, g);
      }
      return [...m.values()].map((g) => ({ type: g.type, count: g.ids.length, at: g.place, ...(g.order ? { order: g.order } : {}), health: `${Math.round((100 * g.hp) / g.maxHp)}%`, ...(withIds ? { ids: g.ids.join(" ") } : {}) }));
    };
    const drones = mine.filter((e) => e.type === "drone");
    const droneSites: Record<string, number> = {};
    for (const d of drones) droneSites[d.job!.site] = (droneSites[d.job!.site] ?? 0) + 1;
    const seenUnits = s.entities.filter((e) => e.alive && e.team === enemy && isUnit(e) && visibleTo(s, team, e.pos));
    const emberLeft = (site: string) => s.nodes.filter((n) => n.site === site).reduce((a, n) => a + n.ember, 0);
    const owner = (t: Team | null) => (t === null ? "nobody" : t === team ? "you" : "enemy");
    return {
      status: s.over ? ("over" as const) : ("playing" as const),
      ...(s.over ? { result: s.winner === null ? "draw" : s.winner === team ? "you won" : "you lost", reason: s.reason } : {}),
      clock: clock(s.tick),
      secondsLeft: Math.max(0, Math.round((R.maxTicks - s.tick) / R.tps)),
      side: team === 0 ? "west" : "east",
      ember: Math.floor(s.ember[team]),
      supply: `${sup.used}/${sup.cap}`,
      uplink: { you: `${Math.floor(s.uplink[team])}%`, enemy: `${Math.floor(s.uplink[enemy])}%` },
      orbitalLance: s.lance[team] > 0 ? `charging, ready in ${secs(s.lance[team])} s` : "READY",
      commander: (() => {
        const c = commanderOf(s, team);
        if (!c) return `down, rebuilt in ${secs(s.commanderBack[team])} s`;
        return { id: c.id, at: this.placeName(c.pos, team), hp: `${Math.round(c.hp)}/${c.maxHp}`, shieldDome: s.shield[team] > 0 ? `UP for ${secs(s.shield[team])} s` : s.shieldCooldown[team] > 0 ? `recharging, ready in ${secs(s.shieldCooldown[team])} s` : "READY" };
      })(),
      signalArrays: [team, enemy].flatMap((t) => s.entities.filter((e) => e.alive && e.type === "array" && e.team === t && (t === team || e.built || this.memory[team][e.id])).map((e) => ({
        owner: owner(t), id: e.id, at: this.placeName(e.pos, team), hp: `${Math.round(e.hp)}/${e.maxHp}`,
        status: e.built ? `ONLINE: wins in ${secs(R.array.holdSeconds * R.tps - (e.progress ?? 0))} s unless destroyed` : `under construction`,
      }))),
      ...(s.tick < R.array.unlockSeconds * R.tps ? { signalArrayUnlocksIn: `${secs(R.array.unlockSeconds * R.tps - s.tick)} s` } : {}),
      buildings: mine.filter(isBuilding).map((b) => ({
        id: b.id, type: BUILDINGS[b.type as keyof typeof BUILDINGS].title, pad: b.pad, hp: `${Math.round(b.hp)}/${b.maxHp}`,
        ...(b.built ? (b.queue!.length ? { training: b.queue!.map((q) => UNITS[q].title).join(", ") } : {}) : { underConstruction: `${Math.round((100 * (b.progress ?? 0)) / (BUILDINGS[b.type as keyof typeof BUILDINGS].buildSeconds * R.tps))}%` }),
      })),
      freePads: freePads(s, team).filter((p) => p.site === "home" || mine.some((e) => dist(e.pos, p.pos) < 14)).map((p) => p.id).join(" "),
      drones: { total: drones.length, bySite: droneSites },
      army: groups(mine.filter(isCombat), true, true),
      relays: s.relays.map((r) => ({ id: r.id, pos: p1(r.pos), owner: owner(r.owner), ...(r.progress[team] > 0 ? { yourCapture: `${Math.round((100 * r.progress[team]) / (R.relay.captureSeconds * R.tps))}%` } : {}),
        ...(r.progress[enemy] > 0 && visibleTo(s, team, r.pos) ? { enemyCapture: `${Math.round((100 * r.progress[enemy]) / (R.relay.captureSeconds * R.tps))}%` } : {}) })),
      sites: R.sites.map((x) => {
        const outpost = s.entities.find((e) => e.alive && e.type === "outpost" && dist(e.pos, x.pos) < 8);
        const seen = outpost && (outpost.team === team || this.memory[team][outpost.id]);
        return { id: x.id, pos: p1(x.pos), emberLeft: emberLeft(x.id), outpost: seen ? owner(outpost!.team) : "none seen" };
      }),
      homeEmberLeft: emberLeft(`home${team}`),
      enemySeen: groups(seenUnits, true, false),
      enemyBuildingsKnown: Object.entries(this.memory[team]).map(([id, m]) => ({ id, type: BUILDINGS[m.type as keyof typeof BUILDINGS].title, pos: m.pos, hp: m.hp, seenSecondsAgo: secs(s.tick - m.tick) })),
    };
  }
}
