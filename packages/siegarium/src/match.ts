// One live match for four seats. Agents (and bots) hand in one order per round; the round resolves
// when every waiting seat has answered, or when the round timer runs out. Also keeps the replay.
import { createBot, type BotKind } from "./bots.js";
import { clock, eventCaption, type Naming } from "./captions.js";
import { abilityCooldown, atBase, coreShielded, createMatch, dist, heroAt, heroId, heroes, isStructure, setOrder, step, unitById } from "./engine.js";
import { CLASSES, RULES as R } from "./rules.js";
import type { HeroClass, Lane, MatchEvent, MatchState, Order, Team, Unit, Vec } from "./types.js";

export type Seat = { name: string; team: string; kind: "agent" | BotKind; label?: string };
export type MatchOptions = {
  /** Seats 0,1 play left; seats 2,3 play right. */
  seats: Seat[];
  /** How long a round waits for missing orders once the first one is in. */
  roundTimeoutMs?: number;
  /** Classes for bot seats, and for agents that never pick. */
  defaultClasses?: HeroClass[];
  onRound?: (match: SiegariumMatch) => void;
};

/** [id, x, y, hp, maxHp, flags]; flags: 1 stunned, 2 rooted, 4 rallied, 8 guarded, 16 down. */
export type FrameUnit = [string, number, number, number, number, number];
export type Frame = {
  t: number;
  u: FrameUnit[];
  /** Per seat: level, gold, respawn ticks, ability 1 and 2 cooldown ticks, kills, deaths, assists, items. */
  h: [number, number, number, number, number, number, number, number, string][];
  /** Bombs: x, y, fuse ticks. */
  b: [number, number, number][];
  /** Lantern: progress left, progress right, dormant ticks, Giant waves left, Giant waves right. */
  l: [number, number, number, number, number];
  /** Basic attacks fired this tick. */
  s: [string, string][];
};
export type OrderRecord = { tick: number; round: number; seat: number; hero: string; order: Order | null; say?: string; note?: string; problems: string[]; late?: boolean; thinkMs?: number };
export type Replay = {
  game: "siegarium";
  version: 1;
  rules: typeof R;
  teams: [string, string];
  seats: { hero: string; name: string; team: Team; kind: string; label?: string; cls: HeroClass | null; pickSay?: string }[];
  frames: Frame[];
  events: MatchEvent[];
  orders: OrderRecord[];
  result: { winner: Team | null; reason: string; ticks: number } | null;
};

type Pos = [number, number];
const p1 = (v: Vec): Pos => [Math.round(v.x * 10) / 10, Math.round(v.y * 10) / 10];
const secs = (ticks: number) => Math.ceil(ticks / R.tps);

export type View = ReturnType<SiegariumMatch["view"]>;
export type RoundResult = { ok: boolean; problems: string[]; happened: string[]; view: View };
type Waiting = { order: Order; say?: string; note?: string; at: number; resolve: (r: RoundResult) => void };

export class SiegariumMatch {
  readonly seats: Seat[];
  readonly teams: [string, string];
  readonly replay: Replay;
  state: MatchState | null = null;
  round = 0;
  private readonly picks: (HeroClass | null)[] = [null, null, null, null];
  private readonly pickWaiters: (() => void)[] = [];
  private readonly bots: (ReturnType<typeof createBot> | null)[];
  private readonly waiting = new Map<number, Waiting>();
  private readonly missed = [0, 0, 0, 0];
  private readonly notes: (string | undefined)[] = [undefined, undefined, undefined, undefined];
  /** Where each team last saw each enemy hero. */
  private readonly lastSeen: Record<string, { pos: Pos; tick: number }>[] = [{}, {}];
  private readonly recent: MatchEvent[][] = [[], [], [], []];
  private timer: NodeJS.Timeout | null = null;
  private roundOpenedAt = Date.now();
  private readonly roundTimeoutMs: number;
  private readonly defaults: HeroClass[];
  private readonly onRound: (match: SiegariumMatch) => void;

  constructor(options: MatchOptions) {
    if (options.seats.length !== 4) throw new Error("four seats are required");
    this.seats = options.seats;
    this.teams = [options.seats[0].team, options.seats[2].team];
    this.roundTimeoutMs = options.roundTimeoutMs ?? 120_000;
    this.defaults = options.defaultClasses ?? ["bulwark", "slinger", "sapper", "mender"];
    this.onRound = options.onRound ?? (() => undefined);
    this.bots = this.seats.map((seat, i) => (seat.kind === "agent" ? null : createBot(seat.kind, i)));
    this.replay = {
      game: "siegarium", version: 1, rules: R, teams: this.teams,
      seats: this.seats.map((seat, i) => ({ hero: heroId(seat.name), name: seat.name, team: (i < 2 ? 0 : 1) as Team, kind: seat.kind, ...(seat.label ? { label: seat.label } : {}), cls: null })),
      frames: [], events: [], orders: [], result: null,
    };
    this.seats.forEach((seat, i) => { if (seat.kind !== "agent") this.picks[i] = this.defaults[i]; });
    if (this.picks.every((p) => p)) this.begin();
  }

  get naming(): Naming {
    return { hero: (id) => this.seats.find((s) => heroId(s.name) === id)?.name ?? id, team: (team) => this.teams[team] };
  }
  get over() { return this.state?.over ?? false; }
  get agentSeats() { return this.seats.map((s, i) => (s.kind === "agent" ? i : -1)).filter((i) => i >= 0); }

  /** Blind draft: resolves once all four heroes are chosen. */
  async pick(seat: number, cls: HeroClass, say?: string): Promise<{ ok: boolean; message: string; view: View | null }> {
    if (this.state) return { ok: false, message: `The draft is over; you play ${this.picks[seat]}.`, view: this.view(seat) };
    if (!CLASSES[cls]) return { ok: false, message: `Unknown class ${String(cls)}. Choose one of ${Object.keys(CLASSES).join(", ")}.`, view: null };
    // A team fields two different classes; the first to choose keeps it.
    if (this.picks[seat ^ 1] === cls) return { ok: false, message: `Your partner ${this.seats[seat ^ 1].name} has already taken ${CLASSES[cls].title}. Pick a different class.`, view: null };
    this.picks[seat] = cls;
    if (say) this.replay.seats[seat].pickSay = say;
    if (this.picks.every((p) => p)) this.begin();
    else await new Promise<void>((done) => this.pickWaiters.push(done));
    return { ok: true, message: `You play ${CLASSES[cls].title}. Your partner ${this.seats[seat ^ 1].name} plays ${CLASSES[this.picks[seat ^ 1]!].title}.`, view: this.view(seat) };
  }

  /** Fills seats that have not picked with the default classes and starts the match. */
  begin() {
    if (this.state) return;
    this.picks.forEach((p, i) => { if (!p) this.picks[i] = this.defaults[i]; });
    this.state = createMatch(this.seats.map((seat, i) => ({ name: seat.name, cls: this.picks[i]! })));
    this.replay.seats.forEach((seat, i) => { seat.cls = this.picks[i]; });
    this.snapshot();
    this.roundOpenedAt = Date.now();
    for (const done of this.pickWaiters.splice(0)) done();
  }

  /** Hands in a seat's order; resolves with what happened once the round has been played. */
  order(seat: number, order: Order, say?: string, note?: string): Promise<RoundResult> {
    const s = this.state;
    if (!s) return Promise.resolve({ ok: false, problems: ["The draft is not finished: call pick_hero first."], happened: [], view: this.view(seat) });
    if (s.over) return Promise.resolve({ ok: false, problems: ["The match is over."], happened: [], view: this.view(seat) });
    if (this.waiting.has(seat)) return Promise.resolve({ ok: false, problems: ["You already gave an order for this round; wait for it to resolve."], happened: [], view: this.view(seat) });
    return new Promise<RoundResult>((resolve) => {
      this.waiting.set(seat, { order, say, note, at: Date.now(), resolve });
      this.missed[seat] = 0;
      // Seats that have gone quiet for two rounds are no longer waited for; they rejoin by ordering.
      const expected = this.agentSeats.filter((i) => this.missed[i] < 2);
      if (expected.every((i) => this.waiting.has(i))) this.resolveRound();
      else this.timer ??= setTimeout(() => this.resolveRound(), this.roundTimeoutMs);
    });
  }

  /** A seat whose player is gone is no longer waited for; its hero keeps its last order. */
  leave(seat: number) {
    this.missed[seat] = 99;
    if (!this.state || this.state.over || this.waiting.size === 0) return;
    if (this.agentSeats.filter((i) => this.missed[i] < 2).every((i) => this.waiting.has(i))) this.resolveRound();
  }

  /** Plays the rest of the match with whatever orders the heroes last had (used when every agent has left). */
  finish() {
    while (this.state && !this.state.over) this.resolveRound();
  }

  private visibleTo(team: Team, u: Unit): boolean {
    if (u.team === team || isStructure(u)) return true;
    return this.state!.units.some((a) => a.team === team && a.alive && dist(a.pos, u.pos) <= R.hero.vision);
  }

  private resolveRound() {
    const s = this.state!;
    if (this.timer) { clearTimeout(this.timer); this.timer = null; }
    if (s.over) return;
    this.round++;
    const results: { seat: number; problems: string[]; waiter?: Waiting }[] = [];
    const startEvents: MatchEvent[] = [];
    for (let seat = 0; seat < 4; seat++) {
      const hero = heroAt(s, seat), team = hero.team;
      const waiter = this.waiting.get(seat);
      const bot = this.bots[seat];
      const order = waiter?.order ?? (bot ? bot(s) : null);
      const problems: string[] = [];
      if (order) {
        const clean: Order = { ...order, cast: order.cast?.map((c) => ({ ...c })) };
        const hidden = (id?: string) => { const t = unitById(s, id); return t !== undefined && !this.visibleTo(team, t); };
        if (clean.stance === "attack" && hidden(clean.target)) { problems.push(`attack: you cannot see ${clean.target}; holding instead`); clean.stance = "hold"; delete clean.target; }
        for (const c of clean.cast ?? []) if (hidden(c.target)) { problems.push(`cast ${c.ability}: you cannot see ${c.target}; it will pick its own target`); delete c.target; }
        problems.push(...setOrder(s, seat, clean, startEvents));
      } else if (this.seats[seat].kind === "agent") this.missed[seat]++;
      if (waiter?.note !== undefined) this.notes[seat] = waiter.note;
      this.replay.orders.push({ tick: s.tick, round: this.round, seat, hero: hero.id, order, ...(waiter?.say ? { say: waiter.say } : {}), ...(waiter?.note ? { note: waiter.note } : {}), problems,
        ...(order ? {} : { late: true }), ...(waiter ? { thinkMs: waiter.at - this.roundOpenedAt } : {}) });
      results.push({ seat, problems, waiter });
    }
    this.waiting.clear();
    const events = [...startEvents];
    for (let i = 0; i < R.roundTicks && !s.over; i++) {
      events.push(...step(s));
      this.snapshot();
    }
    this.replay.events.push(...events);
    if (s.over) this.replay.result = { winner: s.winner, reason: s.reason ?? "", ticks: s.tick };
    for (let seat = 0; seat < 4; seat++) this.recent[seat].push(...events);
    this.roundOpenedAt = Date.now();
    this.onRound(this);
    for (const { seat, problems, waiter } of results) {
      if (!waiter) continue;
      waiter.resolve({ ok: problems.length === 0, problems, happened: this.happened(seat), view: this.view(seat) });
    }
  }

  /** What a seat learns about the events since it last looked. Enemy purchases, levels and unseen casts stay hidden. */
  private happened(seat: number): string[] {
    const s = this.state!, team = heroAt(s, seat).team, n = this.naming;
    const mine = (id: string) => unitById(s, id)?.team === team;
    const lines: string[] = [];
    for (const e of this.recent[seat].splice(0)) {
      if ((e.type === "bought" || e.type === "level_up" || e.type === "respawned") && !mine(e.hero)) continue;
      if (e.type === "cast" && !mine(e.hero) && !(e.target && mine(e.target)) && !(e.affected ?? []).some(mine)) continue;
      if (e.type === "bomb_exploded" && !mine(e.owner) && !e.affected.some(mine)) continue;
      if (e.type === "wave" && e.giants.length === 0) continue;
      const line = eventCaption(e, n);
      if (line) lines.push(`[${clock(e.tick)}] ${line}`);
    }
    return lines;
  }

  private snapshot() {
    const s = this.state!;
    const r = (n: number) => Math.round(n * 100) / 100;
    this.replay.frames.push({
      t: s.tick,
      u: s.units.map((u) => [u.id, r(u.pos.x), r(u.pos.y), Math.max(0, Math.round(u.hp)), u.maxHp, (u.stun > 0 ? 1 : 0) | (u.root > 0 ? 2 : 0) | (u.rally > 0 ? 4 : 0) | (u.guard > 0 ? 8 : 0) | (u.alive ? 0 : 16)]),
      h: heroes(s).map((u) => { const h = u.hero!; return [h.level, Math.floor(h.gold), h.respawn, h.abilityCd[0], h.abilityCd[1], h.kills, h.deaths, h.assists, h.items.join(",")]; }),
      b: s.bombs.map((b) => [r(b.pos.x), r(b.pos.y), b.fuse]),
      l: [s.lantern.progress[0], s.lantern.progress[1], s.lantern.dormant, s.lantern.giantWaves[0], s.lantern.giantWaves[1]],
      s: s.shots.map(([a, b]) => [a, b]),
    });
    for (const team of [0, 1] as Team[]) for (const u of s.units) {
      if (u.hero && u.team !== team && u.alive && this.visibleTo(team, u)) this.lastSeen[team][u.id] = { pos: p1(u.pos), tick: s.tick };
    }
  }

  /** Everything one seat is allowed to know right now. */
  view(seat: number) {
    const s = this.state;
    if (!s) return { status: "draft" as const, message: "The match has not started: call pick_hero.", you: this.seats[seat].name, partner: this.seats[seat ^ 1].name };
    const me = heroAt(s, seat), team = me.team, foe = (1 - team) as Team;
    const heroView = (u: Unit) => {
      const h = u.hero!;
      return {
        id: u.id, class: h.cls, alive: u.alive, pos: p1(u.pos), hp: Math.round(u.hp), maxHp: u.maxHp, level: h.level, gold: Math.floor(h.gold), items: h.items,
        attack: u.damage, range: u.range,
        ...(u.alive ? {} : { respawnInSeconds: secs(h.respawn) }),
        abilities: CLASSES[h.cls].abilities.map((a, i) => ({ ability: i + 1, name: a.name, readyInSeconds: secs(h.abilityCd[i]), cooldownSeconds: abilityCooldown(u, (i + 1) as 1 | 2) / R.tps })),
        atBase: atBase(u),
        ...(u.stun > 0 ? { stunned: true } : {}), ...(u.root > 0 ? { rooted: true } : {}), ...(u.guard > 0 ? { guarded: true } : {}),
        order: h.order.stance + (h.order.lane ? ` ${h.order.lane}` : "") + (h.order.target ? ` ${h.order.target}` : ""),
        score: `${h.kills}/${h.deaths}/${h.assists}`,
      };
    };
    const partner = heroAt(s, seat ^ 1);
    const creeps = s.units.filter((u) => (u.kind === "minion" || u.kind === "giant") && u.alive);
    const laneView = (lane: Lane) => {
      const mine = creeps.filter((u) => u.team === team && u.lane === lane);
      const theirs = creeps.filter((u) => u.team === foe && u.lane === lane && this.visibleTo(team, u));
      const lead = (list: Unit[], t: Team) => (list.length === 0 ? null : p1(list.reduce((a, b) => ((t === 0 ? a.pos.x > b.pos.x : a.pos.x < b.pos.x) ? a : b)).pos));
      return {
        yourMinions: mine.filter((u) => u.kind === "minion").length, yourGiants: mine.filter((u) => u.kind === "giant").map((u) => ({ id: u.id, pos: p1(u.pos), hp: Math.round(u.hp) })), yourFront: lead(mine, team),
        enemyMinionsSeen: theirs.filter((u) => u.kind === "minion").length, enemyGiantsSeen: theirs.filter((u) => u.kind === "giant").map((u) => ({ id: u.id, pos: p1(u.pos), hp: Math.round(u.hp) })), enemyFront: lead(theirs, foe),
      };
    };
    const sinceWave = s.tick < R.wave.firstTick ? R.wave.firstTick - s.tick : R.wave.periodTicks - ((s.tick - R.wave.firstTick) % R.wave.periodTicks);
    const kills = (t: Team) => heroes(s).filter((u) => u.team === t).reduce((n, u) => n + u.hero!.kills, 0);
    return {
      status: s.over ? ("over" as const) : ("playing" as const),
      ...(s.over ? { result: s.winner === null ? "draw" : s.winner === team ? "your team won" : "your team lost", reason: s.reason } : {}),
      clock: clock(s.tick),
      secondsLeft: Math.max(0, (R.maxTicks - s.tick) / R.tps),
      side: team === 0 ? "left" : "right",
      you: heroView(me),
      partner: { ...heroView(partner), name: this.seats[seat ^ 1].name, ...(this.notes[seat ^ 1] ? { noteToYou: this.notes[seat ^ 1] } : {}) },
      enemies: heroes(s).filter((u) => u.team === foe).map((u) => {
        const h = u.hero!;
        if (!u.alive) return { id: u.id, class: h.cls, alive: false, respawnInSeconds: secs(h.respawn) };
        if (this.visibleTo(team, u)) return { id: u.id, class: h.cls, alive: true, visible: true, pos: p1(u.pos), hp: Math.round(u.hp), maxHp: u.maxHp, level: h.level, ...(u.stun > 0 ? { stunned: true } : {}), ...(u.root > 0 ? { rooted: true } : {}), ...(u.guard > 0 ? { guarded: true } : {}) };
        const seen = this.lastSeen[team][u.id];
        return { id: u.id, class: h.cls, alive: true, visible: false, lastSeen: seen ? { pos: seen.pos, secondsAgo: Math.round((s.tick - seen.tick) / R.tps) } : null };
      }),
      structures: s.units.filter(isStructure).map((u) => ({ id: u.id, owner: u.team === team ? "yours" : "enemy", pos: p1(u.pos), hp: Math.round(u.hp), maxHp: u.maxHp, standing: u.alive, ...(u.kind === "core" ? { shielded: coreShielded(s, u.team) } : {}) })),
      lanes: { top: laneView("top"), bot: laneView("bot") },
      enemyMinionsNearYou: creeps.filter((u) => u.team === foe && dist(u.pos, me.pos) <= R.hero.vision).map((u) => ({ id: u.id, pos: p1(u.pos), hp: Math.round(u.hp) })),
      lantern: {
        pos: p1(R.lantern.pos),
        ...(s.lantern.dormant > 0 ? { lit: false, litInSeconds: secs(s.lantern.dormant) } : { lit: true, yourProgress: `${Math.round((100 * s.lantern.progress[team]) / R.lantern.captureTicks)}%`, enemyProgress: `${Math.round((100 * s.lantern.progress[foe]) / R.lantern.captureTicks)}%` }),
        yourGiantWavesComing: s.lantern.giantWaves[team], enemyGiantWavesComing: s.lantern.giantWaves[foe],
      },
      nextWaveInSeconds: secs(sinceWave),
      takedowns: { yours: kills(team), enemy: kills(foe) },
    };
  }
}
