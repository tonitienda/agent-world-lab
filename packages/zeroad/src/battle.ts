import type {Command, RawState, ZeroAD} from './game.js';
import type {Scenario, Seat} from './scenario.js';

/** One soldier as the trusted runner sees it (read from the simulation each step). */
export type Unit = {id: number; owner: number; template: string; x: number; z: number; hp: number; maxHp: number; state: string; kind: Kind; hero: boolean};
export type Kind = 'infantry melee' | 'infantry ranged' | 'cavalry' | 'general' | 'other';
export type Base = {id: number; x: number; z: number; hp: number; maxHp: number; queue: {template: string; count: number; progress: number}[]};
export type Snapshot = {
  time: number; units: Unit[];
  players: Record<number, {resources: Record<string, number>; pop: number; popLimit: number; base?: Base}>;
  temple: {id: number; x: number; z: number; owner: number; capture: number[]; max: number};
  winner: number | null; reason: string | null;
};

export type Place = {x: number; z: number};
export type Order = {squad: string; action: Action; target?: string; x?: number; z?: number; formation?: string};
export type Action = 'move' | 'attack_move' | 'attack' | 'capture_temple' | 'garrison_temple' | 'leave_temple' | 'hold' | 'retreat' | 'formation' | 'escort_general';
export type News = {time: number; text: string; seat?: number};
export type Status = 'your_round' | 'waiting' | 'over';

const STEP_MS = 200;
const FORMATIONS: Record<string, string> = {
  line: 'special/formations/line_closed', box: 'special/formations/box', column: 'special/formations/column_closed',
  wedge: 'special/formations/wedge', skirmish: 'special/formations/skirmish', testudo: 'special/formations/testudo',
  phalanx: 'special/formations/phalanx', none: 'special/formations/null',
};

const SNAPSHOT_JS = `(() => {
  const R = Engine.QueryInterface(SYSTEM_ENTITY, IID_RangeManager);
  const TM = Engine.QueryInterface(SYSTEM_ENTITY, IID_TemplateManager);
  const T = Engine.QueryInterface(SYSTEM_ENTITY, IID_Trigger).terrarium || {};
  const out = {time: Engine.QueryInterface(SYSTEM_ENTITY, IID_Timer).GetTime(), units: [], players: {}, temple: null,
    winner: T.winner === undefined ? null : T.winner, reason: T.reason || null};
  const generals = Object.values(T.generals || {});
  for (const p of [1, 2]) {
    const cp = QueryPlayerIDInterface(p);
    out.players[p] = {resources: cp.GetResourceCounts(), pop: cp.GetPopulationCount(), popLimit: cp.GetPopulationLimit()};
    for (const e of R.GetEntitiesByPlayer(p)) {
      const pos = Engine.QueryInterface(e, IID_Position);
      if (!pos || !pos.IsInWorld()) continue;
      const name = TM.GetCurrentTemplateName(e) || '';
      if (name.startsWith('special/')) continue;
      const identity = Engine.QueryInterface(e, IID_Identity);
      const classes = identity ? identity.GetClassesList() : [];
      const h = Engine.QueryInterface(e, IID_Health);
      const p2 = pos.GetPosition2D();
      if (classes.indexOf('CivCentre') >= 0) {
        const q = Engine.QueryInterface(e, IID_ProductionQueue);
        let queue = [];
        try { queue = q ? q.GetQueue().map(i => ({template: i.unitTemplate || i.templateName || '', count: i.count || 1, progress: i.progress || 0})) : []; } catch (err) {}
        out.players[p].base = {id: e, x: p2.x, z: p2.y, hp: h ? h.GetHitpoints() : 0, maxHp: h ? h.GetMaxHitpoints() : 0, queue};
        continue;
      }
      if (classes.indexOf('Unit') < 0) continue;
      const ai = Engine.QueryInterface(e, IID_UnitAI);
      const kind = generals.indexOf(e) >= 0 ? 'general' : classes.indexOf('Cavalry') >= 0 ? 'cavalry'
        : classes.indexOf('Infantry') >= 0 ? (classes.indexOf('Ranged') >= 0 ? 'infantry ranged' : 'infantry melee') : 'other';
      out.units.push({id: e, owner: p, template: name, x: p2.x, z: p2.y, hp: h ? h.GetHitpoints() : 0, maxHp: h ? h.GetMaxHitpoints() : 0,
        state: ai ? ai.GetCurrentState() : '', kind, hero: classes.indexOf('Hero') >= 0});
    }
  }
  const t = T.temple;
  if (t) {
    const c = Engine.QueryInterface(t, IID_Capturable);
    const pos = Engine.QueryInterface(t, IID_Position).GetPosition2D();
    out.temple = {id: t, x: pos.x, z: pos.y, owner: Engine.QueryInterface(t, IID_Ownership).GetOwner(),
      capture: c ? c.GetCapturePoints() : [], max: c ? c.GetMaxCapturePoints() : 0};
  }
  return out;
})()`;

const rankless = (template: string) => template.replace(/_[bae]$/, '');
const round1 = (n: number) => Math.round(n);

/**
 * The battle between two agent seats. The trusted runner owns the game: agents
 * queue orders during a round, and when both have ended the round (or timed out)
 * the simulation runs `roundSeconds` of game time with those orders.
 */
export class Battle {
  snapshot!: Snapshot;
  /** Squad name -> unit ids, per seat. */
  squads: Map<string, number[]>[] = [];
  round = 1;
  over = false;
  news: News[] = [];
  inbox: {from: string; text: string; round: number}[][] = [];
  private pending: Command[][] = [];
  private ended: boolean[] = [];
  private waiters: (() => void)[][] = [];
  private roundStarted = Date.now();
  private known = new Map<number, Unit>();
  private forest: number[][] = [];
  /** Every step's trusted snapshot goes here (for the video). */
  onSnapshot: (s: Snapshot) => void = () => undefined;
  onRound: (round: number, s: Snapshot) => void = () => undefined;
  private timeout?: NodeJS.Timeout;

  constructor(readonly game: ZeroAD, readonly scenario: Scenario) {
    for (const _ of scenario.seats) { this.squads.push(new Map()); this.inbox.push([]); this.pending.push([]); this.ended.push(false); this.waiters.push([]); }
  }

  get seats(): Seat[] { return this.scenario.seats; }
  player(seat: number) { return seat + 1; }
  private other(seat: number) { return 1 - seat; }

  /** After /reset: one step to run the trigger script's setup, then the starting squads. */
  async init(start: RawState): Promise<void> {
    this.mapSizeValue = start.mapSize;
    this.forestFrom(start);
    await this.game.step();
    await this.refresh();
    for (const [seat, s] of this.seats.entries()) {
      const mine = this.snapshot.units.filter(u => u.owner === this.player(seat));
      for (const a of s.army) {
        const ids = mine.filter(u => a.general ? u.kind === 'general' : rankless(u.template) === rankless(a.template) && u.kind !== 'general').map(u => u.id);
        this.squads[seat]!.set(a.squad, ids);
      }
      const base = this.snapshot.players[this.player(seat)]!.base;
      // Fresh recruits gather in front of the camp, on the side facing the temple.
      if (base) this.pending[seat]!.push(this.command(seat, {type: 'set-rallypoint', entities: [base.id], ...this.toward(base, this.snapshot.temple, 40), data: {command: 'walk'}, queued: false}));
      // Infantry starts in close line; skirmishers spread out.
      for (const [name, ids] of this.squads[seat]!) {
        const kind = this.snapshot.units.find(u => u.id === ids[0])?.kind;
        if (kind === 'infantry melee') this.pending[seat]!.push(this.command(seat, {type: 'formation', entities: ids, formation: FORMATIONS.line}));
        void name;
      }
    }
    for (const u of this.snapshot.units) this.known.set(u.id, u);
    this.startRoundClock();
  }

  private toward(from: Place, to: Place, distance: number): Place {
    const dx = to.x - from.x, dz = to.z - from.z, len = Math.hypot(dx, dz) || 1;
    return {x: from.x + dx / len * distance, z: from.z + dz / len * distance};
  }

  private command(seat: number, command: Record<string, unknown>): Command { return {player: this.player(seat), command}; }

  private forestFrom(state: RawState): void {
    const cells = 32, size = state.mapSize, grid = Array.from({length: cells}, () => Array(cells).fill(0) as number[]);
    for (const e of Object.values(state.entities)) {
      if (e.owner !== 0 || !e.template.includes('tree')) continue;
      const cx = Math.floor(e.position[0] / size * cells), cz = Math.floor(e.position[1] / size * cells);
      if (grid[cz]?.[cx] !== undefined) grid[cz]![cx]!++;
    }
    this.forest = grid;
  }

  async refresh(): Promise<Snapshot> {
    this.snapshot = await this.game.evaluate<Snapshot>(SNAPSHOT_JS);
    this.onSnapshot(this.snapshot);
    return this.snapshot;
  }

  // ---------------------------------------------------------------- view

  places(seat: number): Record<string, Place> {
    const s = this.snapshot, t = s.temple;
    const mine = s.players[this.player(seat)]?.base, theirs = s.players[this.player(this.other(seat))]?.base;
    const out: Record<string, Place> = {temple: {x: round1(t.x), z: round1(t.z)}};
    if (mine) out.my_camp = {x: round1(mine.x), z: round1(mine.z)};
    if (theirs) out.enemy_camp = {x: round1(theirs.x), z: round1(theirs.z)};
    for (const [name, [dx, dz]] of Object.entries({temple_north: [0, 1], temple_south: [0, -1], temple_east: [1, 0], temple_west: [-1, 0]}))
      out[name] = {x: round1(t.x + dx! * 70), z: round1(t.z + dz! * 70)};
    return out;
  }

  private squadUnits(seat: number, name: string): Unit[] {
    const ids = new Set(this.squads[seat]!.get(name) ?? []);
    return this.snapshot.units.filter(u => ids.has(u.id));
  }

  private centre(units: Unit[]): Place {
    return {x: round1(units.reduce((a, u) => a + u.x, 0) / units.length), z: round1(units.reduce((a, u) => a + u.z, 0) / units.length)};
  }

  /** Living units with no squad yet (fresh recruits) join "recruits"; the dead leave their squads. */
  private sortSquads(): void {
    const alive = new Set(this.snapshot.units.map(u => u.id));
    for (const [seat, squads] of this.squads.entries()) {
      const owned = new Set<number>();
      for (const [name, ids] of squads) {
        const left = ids.filter(id => alive.has(id));
        left.forEach(id => owned.add(id));
        squads.set(name, left);
      }
      const fresh = this.snapshot.units.filter(u => u.owner === this.player(seat) && !owned.has(u.id)).map(u => u.id);
      if (fresh.length) squads.set('recruits', [...(squads.get('recruits') ?? []), ...fresh]);
      for (const [name, ids] of squads) if (!ids.length && name !== 'general') squads.delete(name);
    }
  }

  /** Enemy units grouped by proximity, so an agent can name a target: e1, e2, ... (biggest first). */
  enemyGroups(seat: number): {id: string; units: Unit[]; centre: Place}[] {
    const enemies = this.snapshot.units.filter(u => u.owner === this.player(this.other(seat)));
    const groups: Unit[][] = [];
    const seen = new Set<number>();
    for (const u of enemies) {
      if (seen.has(u.id)) continue;
      const group: Unit[] = [u];
      seen.add(u.id);
      for (let i = 0; i < group.length; i++) for (const v of enemies)
        if (!seen.has(v.id) && Math.hypot(v.x - group[i]!.x, v.z - group[i]!.z) < 22) { seen.add(v.id); group.push(v); }
      groups.push(group);
    }
    return groups.sort((a, b) => b.length - a.length).map((units, i) => ({id: `e${i + 1}`, units, centre: this.centre(units)}));
  }

  private describe(units: Unit[]): string {
    const counts = new Map<string, number>();
    for (const u of units) counts.set(u.kind, (counts.get(u.kind) ?? 0) + 1);
    return [...counts].map(([k, n]) => `${n} ${k}`).join(', ');
  }

  private health(units: Unit[]): number {
    const max = units.reduce((a, u) => a + u.maxHp, 0);
    return max ? Math.round(units.reduce((a, u) => a + u.hp, 0) / max * 100) : 0;
  }

  private activity(units: Unit[]): string {
    const states = units.map(u => u.state);
    if (states.some(s => /COMBAT\.(ATTACKING|APPROACHING|CHASING|FINDINGNEWTARGET)/.test(s))) return 'fighting';
    if (states.some(s => /WALKING|APPROACHING|FORMATION/.test(s) && !/IDLE/.test(s))) return 'moving';
    return 'idle';
  }

  /** The text map: 32 x 32 cells of 24 m, north (high z) at the top. */
  private textMap(seat: number, groups: {id: string; units: Unit[]; centre: Place}[]): string[] {
    const s = this.snapshot, size = this.mapSize, cells = 32, cell = size / cells;
    const grid: string[][] = Array.from({length: cells}, (_, r) => Array.from({length: cells}, (_, c): string => {
      const x = (c + 0.5) * cell - size / 2, z = (r + 0.5) * cell - size / 2;
      if (Math.hypot(x, z) > size / 2) return ' ';
      return (this.forest[r]?.[c] ?? 0) >= 4 ? '#' : '.';
    }));
    const put = (p: Place, ch: string) => {
      const c = Math.floor(p.x / cell), r = Math.floor(p.z / cell);
      if (grid[r]?.[c] !== undefined) grid[r]![c] = ch;
    };
    const places = this.places(seat);
    put(places.temple!, 'T');
    if (places.my_camp) put(places.my_camp, 'C');
    if (places.enemy_camp) put(places.enemy_camp, 'X');
    groups.forEach((g, i) => put(g.centre, String.fromCharCode(97 + Math.min(i, 25))));
    [...this.squads[seat]!.entries()].forEach(([name, ids], i) => {
      const units = this.squadUnits(seat, name);
      if (units.length) put(this.centre(units), String(i + 1));
      void ids;
    });
    void s;
    return grid.reverse().map(row => row.join(''));
  }

  get mapSize(): number { return this.mapSizeValue; }
  mapSizeValue = 768;

  look(seat: number): Record<string, unknown> {
    const s = this.snapshot, me = this.player(seat), them = this.player(this.other(seat));
    const groups = this.enemyGroups(seat);
    const squads = [...this.squads[seat]!.keys()].map((name, i) => {
      const units = this.squadUnits(seat, name);
      return {key: i + 1, squad: name, units: units.length, made_of: this.describe(units), health: `${this.health(units)}%`,
        at: units.length ? this.centre(units) : null, doing: units.length ? this.activity(units) : 'fallen'};
    });
    const enemyGeneral = s.units.find(u => u.owner === them && u.kind === 'general');
    const myGeneral = s.units.find(u => u.owner === me && u.kind === 'general');
    const t = s.temple;
    const capture = t.max ? Object.fromEntries(t.capture.map((v, p) => [p === 0 ? 'neutral' : this.seats[p - 1]?.leader ?? `p${p}`, `${Math.round(v / t.max * 100)}%`])) : {};
    const player = s.players[me]!;
    const base = player.base;
    const queue = base?.queue.map(q => `${q.count} x ${this.unitName(q.template)} (${Math.round(q.progress * 100)}%)`) ?? [];
    const seat_ = this.seats[seat]!;
    return {
      status: this.status(seat), round: this.round, game_time: `${Math.floor(s.time / 1000)} s of ${this.scenario.timeLimit} s`,
      rounds_left: Math.max(0, Math.ceil((this.scenario.timeLimit * 1000 - s.time) / (this.scenario.roundSeconds * 1000))),
      you: `${seat_.leader}, commanding ${seat_.nation} (general ${seat_.general})`,
      enemy: `${this.seats[this.other(seat)]!.leader}, commanding ${this.seats[this.other(seat)]!.nation} (general ${this.seats[this.other(seat)]!.general})`,
      your_general: myGeneral ? {health: `${Math.round(myGeneral.hp / myGeneral.maxHp * 100)}%`, at: {x: round1(myGeneral.x), z: round1(myGeneral.z)}} : 'fallen',
      enemy_general: enemyGeneral ? {health: `${Math.round(enemyGeneral.hp / enemyGeneral.maxHp * 100)}%`, at: {x: round1(enemyGeneral.x), z: round1(enemyGeneral.z)}} : 'fallen',
      temple: {owner: t.owner === 0 ? 'nobody' : this.seats[t.owner - 1]?.leader, capture_points: capture, at: {x: round1(t.x), z: round1(t.z)}},
      your_squads: squads,
      enemy_groups: groups.map((g, i) => ({id: g.id, map_letter: String.fromCharCode(97 + Math.min(i, 25)), units: g.units.length, made_of: this.describe(g.units),
        health: `${this.health(g.units)}%`, at: g.centre, doing: this.activity(g.units)})),
      enemy_total: s.units.filter(u => u.owner === them).length,
      places: this.places(seat),
      camp: base ? {health: `${Math.round(base.hp / base.maxHp * 100)}%`, training: queue, resources: player.resources,
        can_train: this.trainable(seat).map(t => `${t.name}: ${Object.entries(t.cost).filter(([, v]) => v).map(([k, v]) => `${v} ${k}`).join(' + ')}`)} : 'destroyed',
      news: this.news.filter(n => n.seat === undefined || n.seat === seat).slice(-12).map(n => `[${Math.floor(n.time / 1000)} s] ${n.text}`),
      inbox: this.unread(seat),
      map: this.textMap(seat, groups),
      legend: 'north is up; x grows east (right), z grows north (up); one character = 24 m. T temple, C your camp, X enemy camp, '
        + 'digits = your squads (key), letters = enemy groups (map_letter), # forest',
    };
  }

  private seenMessages: number[] = [0, 0];
  /** Messages the seat has not been shown yet (each appears in one view). */
  private unread(seat: number): string[] {
    const list = this.inbox[seat]!.slice(this.seenMessages[seat]);
    this.seenMessages[seat] = this.inbox[seat]!.length;
    return list.map(m => `${m.from} (round ${m.round}): ${m.text}`);
  }

  status(seat: number): Status {
    if (this.over) return 'over';
    return this.ended[seat] ? 'waiting' : 'your_round';
  }

  // ---------------------------------------------------------------- training

  private trainableCache = new Map<string, {name: string; template: string; cost: Record<string, number>}[]>();
  trainable(seat: number): {name: string; template: string; cost: Record<string, number>}[] {
    return this.trainableCache.get(this.seats[seat]!.civ) ?? [];
  }

  async loadTrainable(): Promise<void> {
    for (const seat of this.seats) {
      const list = await this.game.evaluate<{template: string; cost: Record<string, number>; name: string}[]>(`(() => {
        const TM = Engine.QueryInterface(SYSTEM_ENTITY, IID_TemplateManager);
        const cc = TM.GetTemplate('structures/${seat.civ}/civil_centre');
        return cc.Trainer.Entities._string.split(/\\s+/).filter(x => x && x.indexOf('support_') < 0).map(t => t.replace('{civ}', '${seat.civ}')).map(t => {
          const tp = TM.GetTemplate(t);
          const cost = {};
          for (const k in tp.Cost.Resources) cost[k] = +tp.Cost.Resources[k];
          return {template: t, cost, name: tp.Identity.GenericName};
        });
      })()`);
      this.trainableCache.set(seat.civ, list.map(t => ({name: t.name.toLowerCase(), template: t.template, cost: t.cost})));
    }
  }

  unitName(template: string): string {
    for (const list of this.trainableCache.values()) { const t = list.find(x => x.template === template); if (t) return t.name; }
    return template.split('/').pop()!.replace(/_[bae]$/, '').replaceAll('_', ' ');
  }

  train(seat: number, unit: string, count: number): Record<string, unknown> {
    if (this.status(seat) !== 'your_round') return {ok: false, error: `You cannot act now (${this.status(seat)})`};
    const base = this.snapshot.players[this.player(seat)]!.base;
    if (!base) return {ok: false, error: 'Your camp is gone'};
    const t = this.trainable(seat).find(x => x.name === unit.toLowerCase() || x.template === unit);
    if (!t) return {ok: false, error: `Your camp trains only: ${this.trainable(seat).map(x => x.name).join(', ')}`};
    const res = this.snapshot.players[this.player(seat)]!.resources;
    const short = Object.entries(t.cost).filter(([k, v]) => v * count > (res[k] ?? 0));
    if (short.length) return {ok: false, error: `Not enough ${short.map(([k]) => k).join(' and ')} for ${count} (you have ${JSON.stringify(res)})`};
    this.pending[seat]!.push(this.command(seat, {type: 'train', entities: [base.id], template: t.template, count}));
    return {ok: true, queued: `${count} x ${t.name}`, note: 'They appear at your camp over the next rounds and join the squad "recruits".'};
  }

  // ---------------------------------------------------------------- orders

  resolveTarget(seat: number, o: {target?: string; x?: number; z?: number}): Place | {entity: number; place: Place} | {error: string} {
    if (o.x !== undefined && o.z !== undefined) return {x: o.x, z: o.z};
    if (!o.target) return {error: 'Give a target (a place name, an enemy group id like e1, enemy_general, one of your squads) or x and z'};
    const places = this.places(seat);
    if (places[o.target]) return places[o.target]!;
    const them = this.player(this.other(seat));
    if (o.target === 'enemy_general') {
      const g = this.snapshot.units.find(u => u.owner === them && u.kind === 'general');
      return g ? {entity: g.id, place: {x: g.x, z: g.z}} : {error: 'The enemy general has fallen'};
    }
    const group = this.enemyGroups(seat).find(g => g.id === o.target);
    if (group) return group.centre;
    const squad = this.squadUnits(seat, o.target);
    if (squad.length) return this.centre(squad);
    return {error: `Unknown target "${o.target}". Places: ${Object.keys(places).join(', ')}; enemy groups: ${this.enemyGroups(seat).map(g => g.id).join(', ')}; or enemy_general`};
  }

  orders(seat: number, orders: Order[]): Record<string, unknown> {
    if (this.status(seat) !== 'your_round') return {ok: false, error: `You cannot give orders now (${this.status(seat)})`};
    const results: string[] = [];
    let accepted = 0;
    const attackClasses = {attack: ['Unit', 'Structure'], avoid: []};
    for (const o of orders) {
      const units = this.squadUnits(seat, o.squad);
      if (!units.length) { results.push(`${o.squad}: no such squad (yours: ${[...this.squads[seat]!.keys()].join(', ')})`); continue; }
      const entities = units.map(u => u.id);
      const push = (c: Record<string, unknown>) => this.pending[seat]!.push(this.command(seat, c));
      const stance = (name: string) => push({type: 'stance', entities, name});
      switch (o.action) {
        case 'formation': {
          const f = FORMATIONS[o.formation ?? ''];
          if (!f) { results.push(`${o.squad}: formation must be one of ${Object.keys(FORMATIONS).join(', ')}`); continue; }
          push({type: 'formation', entities, formation: f});
          break;
        }
        case 'hold':
          push({type: 'stop', entities, queued: false});
          stance('standground');
          break;
        case 'retreat': {
          const camp = this.places(seat).my_camp ?? this.places(seat).temple!;
          stance('passive');
          push({type: 'walk', entities, x: camp.x, z: camp.z, queued: false});
          break;
        }
        case 'capture_temple':
          stance('aggressive');
          push({type: 'attack', entities, target: this.snapshot.temple.id, allowCapture: true, queued: false});
          break;
        case 'garrison_temple':
          if (this.snapshot.temple.owner !== this.player(seat)) { results.push(`${o.squad}: you can only garrison a temple you hold`); continue; }
          push({type: 'garrison', entities, target: this.snapshot.temple.id, queued: false});
          break;
        case 'leave_temple':
          if (this.snapshot.temple.owner !== this.player(seat)) { results.push(`${o.squad}: you do not hold the temple`); continue; }
          push({type: 'unload-all', garrisonHolders: [this.snapshot.temple.id]});
          break;
        case 'escort_general': {
          const g = this.snapshot.units.find(u => u.owner === this.player(seat) && u.kind === 'general');
          if (!g || entities.includes(g.id)) { results.push(`${o.squad}: no general to escort`); continue; }
          stance('defensive');
          push({type: 'guard', entities, target: g.id, queued: false});
          break;
        }
        case 'move': case 'attack_move': case 'attack': {
          const target = this.resolveTarget(seat, o);
          if ('error' in target) { results.push(`${o.squad}: ${target.error}`); continue; }
          if ('entity' in target) {
            stance('aggressive');
            push({type: 'attack', entities, target: target.entity, allowCapture: false, queued: false});
          } else if (o.action === 'move') {
            stance('defensive');
            push({type: 'walk', entities, x: target.x, z: target.z, queued: false});
          } else {
            stance('aggressive');
            push({type: 'attack-walk', entities, x: target.x, z: target.z, targetClasses: attackClasses, allowCapture: false, queued: false});
          }
          break;
        }
      }
      accepted++;
      results.push(`${o.squad}: ${o.action}${o.target ? ' ' + o.target : o.x !== undefined ? ` (${o.x}, ${o.z})` : ''}${o.formation ? ' ' + o.formation : ''}`);
    }
    return {ok: accepted > 0, results, note: 'Orders take effect when the round runs (after end_round).'};
  }

  split(seat: number, squad: string, count: number, name: string, kind?: string): Record<string, unknown> {
    if (this.status(seat) !== 'your_round') return {ok: false, error: `You cannot act now (${this.status(seat)})`};
    const squads = this.squads[seat]!;
    if (!/^[a-z][a-z0-9_]{1,15}$/.test(name)) return {ok: false, error: 'New squad name: 2-16 lowercase letters, digits or _'};
    if (squads.has(name)) return {ok: false, error: `You already have a squad called ${name}`};
    let units = this.squadUnits(seat, squad).filter(u => u.kind !== 'general');
    if (kind) units = units.filter(u => u.kind === kind);
    if (count < 1 || count >= this.squadUnits(seat, squad).length + (kind ? 1 : 0) && !kind) return {ok: false, error: `Split off 1 to ${Math.max(0, units.length - 1)} units`};
    if (units.length < count) return {ok: false, error: `${squad} has only ${units.length}${kind ? ' ' + kind : ''} units`};
    const moved = units.slice(0, count).map(u => u.id);
    squads.set(squad, squads.get(squad)!.filter(id => !moved.includes(id)));
    squads.set(name, moved);
    if (!squads.get(squad)!.length) squads.delete(squad);
    return {ok: true, squads: [...squads].map(([n, ids]) => `${n} (${ids.length})`)};
  }

  merge(seat: number, from: string, into: string): Record<string, unknown> {
    const squads = this.squads[seat]!;
    if (!squads.has(from) || !squads.has(into) || from === into) return {ok: false, error: 'Name two different squads you have'};
    if (from === 'general') return {ok: false, error: 'The general keeps his own squad; use escort_general to guard him'};
    squads.set(into, [...squads.get(into)!, ...squads.get(from)!]);
    squads.delete(from);
    return {ok: true, squads: [...squads].map(([n, ids]) => `${n} (${ids.length})`)};
  }

  message(seat: number, text: string): Record<string, unknown> {
    const other = this.other(seat);
    this.inbox[other]!.push({from: this.seats[seat]!.leader, text, round: this.round});
    return {ok: true, delivered_to: this.seats[other]!.leader};
  }

  // ---------------------------------------------------------------- rounds

  private startRoundClock(): void {
    this.roundStarted = Date.now();
    clearTimeout(this.timeout);
    const limit = this.scenario.roundTimeoutSeconds;
    if (limit > 0) this.timeout = setTimeout(() => {
      for (const [seat, done] of this.ended.entries()) if (!done) {
        this.news.push({time: this.snapshot.time, text: `${this.seats[seat]!.leader} took too long; the round ran without new orders.`});
        this.ended[seat] = true;
      }
      void this.maybeRun();
    }, limit * 1000);
  }

  async endRound(seat: number): Promise<Record<string, unknown>> {
    if (this.over) return this.look(seat);
    if (!this.ended[seat]) {
      this.ended[seat] = true;
      await this.maybeRun();
    }
    return this.waitForRound(seat);
  }

  async waitForRound(seat: number, maxMs = 150_000): Promise<Record<string, unknown>> {
    if (this.ended[seat] && !this.over) await new Promise<void>(done => {
      const t = setTimeout(done, maxMs);
      this.waiters[seat]!.push(() => { clearTimeout(t); done(); });
    });
    return this.look(seat);
  }

  private running = false;
  private async maybeRun(): Promise<void> {
    if (this.running || this.over || !this.ended.every(Boolean)) return;
    this.running = true;
    clearTimeout(this.timeout);
    try {
      const commands = this.pending.flat();
      this.pending = this.pending.map(() => []);
      const steps = Math.round(this.scenario.roundSeconds * 1000 / STEP_MS);
      for (let i = 0; i < steps && !this.over; i++) {
        await this.game.step(i === 0 ? commands : []);
        if (i % 5 === 4 || i === steps - 1) {
          await this.refresh();
          this.sortSquads();
          this.reportChanges();
          if (this.snapshot.winner !== null) this.over = true;
        }
      }
      this.onRound(this.round, this.snapshot);
      this.round++;
    } finally {
      this.running = false;
    }
    this.ended = this.ended.map(() => this.over);
    this.startRoundClock();
    for (const list of this.waiters) list.splice(0).forEach(w => w());
  }

  /** Trusted news for both sides: losses, the temple changing hands, generals wounded or fallen. */
  private reportChanges(): void {
    const now = new Map(this.snapshot.units.map(u => [u.id, u]));
    const t = this.snapshot.time;
    const lost = new Map<number, Map<string, number>>();
    for (const [id, u] of this.known) if (!now.has(id)) {
      if (u.kind === 'general') this.news.push({time: t, text: `${this.seats[u.owner - 1]!.general}, ${this.seats[u.owner - 1]!.leader}'s general, has fallen!`});
      else {
        const m = lost.get(u.owner) ?? new Map<string, number>();
        m.set(u.kind, (m.get(u.kind) ?? 0) + 1);
        lost.set(u.owner, m);
      }
    }
    for (const [owner, m] of lost) this.news.push({time: t, text: `${this.seats[owner - 1]!.leader} lost ${[...m].map(([k, n]) => `${n} ${k}`).join(', ')}.`});
    for (const u of now.values()) {
      const before = this.known.get(u.id);
      if (u.kind === 'general' && before && before.hp / before.maxHp > 0.5 && u.hp / u.maxHp <= 0.5)
        this.news.push({time: t, text: `${this.seats[u.owner - 1]!.general} is wounded (below half health).`});
    }
    if (this.lastTempleOwner !== undefined && this.lastTempleOwner !== this.snapshot.temple.owner)
      this.news.push({time: t, text: this.snapshot.temple.owner ? `${this.seats[this.snapshot.temple.owner - 1]!.leader} captured the temple!` : 'The temple is neutral again.'});
    this.lastTempleOwner = this.snapshot.temple.owner;
    this.known = now;
  }
  private lastTempleOwner?: number;

  result(): Record<string, unknown> {
    const s = this.snapshot;
    const alive = (p: number) => s.units.filter(u => u.owner === p).length;
    return {winner: s.winner ? this.seats[s.winner - 1]!.leader : s.winner === 0 ? 'nobody' : null, reason: s.reason, time: s.time,
      survivors: Object.fromEntries(this.seats.map((seat, i) => [seat.leader, alive(i + 1)])),
      temple: s.temple.owner ? this.seats[s.temple.owner - 1]!.leader : 'nobody'};
  }
}
