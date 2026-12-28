// Rival Lines: two agent companies in one OpenTTD world, playing simultaneous turns of game days.
// The game script (packages/openttd/game/rivals) owns the world; this module owns the rules:
// which company a seat may use, the turn barrier, budgets, scoring and the recorded timeline.
import {appendFile, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {z} from 'zod';
import type {OpenTTDRuntime} from './runtime.js';

export type Position = {x: number; y: number};
/** A market event the session applies on a set day. Players learn of it only when it happens. */
export type Shock = {day: number; headline: string; news: string} & (
  {kind: 'level'; key: string; level: number} |
  {kind: 'open'; key: string; type: string; x: number; y: number; level: number});
export type RivalsSpec = {
  days: number; turnDays: number; loan: number; maxVehicles: number; turnTimeoutMs: number;
  maxActions: number; maxCalls: number; shocks: Shock[];
  /** Game days between saved checkpoints while a turn runs (each save becomes a possible video frame). */
  checkpointDays: number;
};
// Three game years in 36 turns of 30 days, with market shocks that force plans to change.
export const defaultShocks: Shock[] = [
  {day: 240, kind: 'level', key: 'mine', level: 20, headline: 'Strike at the coal mine',
    news: 'Miners strike at the coal mine in the north: its output drops to about a third until further notice.'},
  {day: 390, kind: 'open', key: 'mine2', type: 'coal mine', x: 127, y: 250, level: 64, headline: 'New coal mine in the far south',
    news: 'A second coal mine opens on the centre line in the far south, next to the factory. It is busy from day one and nobody serves it yet.'},
  {day: 600, kind: 'level', key: 'mine', level: 128, headline: 'Coal boom in the north',
    news: 'The strike is over and the northern coal mine hits a rich seam: its output is now double what it was before the strike.'},
  {day: 810, kind: 'level', key: 'iron_mines', level: 96, headline: 'Iron ore boom',
    news: 'Both iron ore mines, one on each side, double their output.'},
];
export const defaultRivalsSpec: RivalsSpec = {days: 1080, turnDays: 30, loan: 300_000, maxVehicles: 30,
  turnTimeoutMs: 6 * 60_000, maxActions: 700, maxCalls: 1600, shocks: defaultShocks, checkpointDays: 2};

// World layout on a flat 256x256 map. West belongs to seat 0, east (mirrored) to seat 1; industries on the
// centre column are contested. Three chains: coal to the power station, wood to the sawmill, and iron ore,
// grain and livestock through the steel mill and the factory to goods that towns buy.
export const rivalsLayout = {
  mine: {x: 127, y: 24}, sawmill: {x: 127, y: 72}, power: {x: 127, y: 124},
  forest: {x: 40, y: 40}, town: {x: 36, y: 110}, hq: {x: 24, y: 142},
  city: {name: 'Midvale', x: 127, y: 150}, mirror_generated: true,
  levels: {mine: 64, forest: 32},
  extras: [
    {key: 'steel_mill', type: 'steel mill', x: 127, y: 176, level: 0, mirror: false},
    {key: 'factory', type: 'factory', x: 127, y: 226, level: 0, mirror: false},
    {key: 'iron_mines', type: 'iron ore mine', x: 46, y: 172, level: 48, mirror: true},
    {key: 'farms', type: 'farm', x: 46, y: 228, level: 32, mirror: true},
  ],
};

const coord = z.number().int().min(1).max(254);
const xy = {x: coord, y: coord};
const point = z.object(xy);
const front = {front_x: coord, front_y: coord};
const vehicle = {vehicle: z.number().int().min(0).max(100_000)};
const cargo = z.enum(['coal', 'wood', 'goods', 'passengers', 'iron_ore', 'steel', 'grain', 'livestock']);

// Narration is its own lane: one broadcast per turn, written for viewers who have seen nothing else.
// Build and vehicle tools carry no commentary.
const sentence = (max: number) => z.string().min(1).max(max);
export const broadcastSchema = z.object({
  plan: sentence(320).describe('Your long-term plan for the rest of the match in one or two plain sentences: what you are building, why, and what comes next. Write it so a viewer who missed everything understands it.'),
  expected_net_worth: z.number().int().describe('The net worth you expect to have by expected_by_day if the plan works.'),
  expected_by_day: z.number().int().min(1).describe('The game day by which you expect that net worth.'),
  review: sentence(320).optional().describe('How the last turn went against what you expected, and why. Required from your second broadcast on.'),
  plan_change: sentence(320).optional().describe('Only when you change plan: what you are dropping or starting instead, and the reason.'),
  speak: sentence(360).describe('What you say on air this turn: two or three spoken sentences to the viewers. Self-contained: name the things you mean (the coal mine, your rail line, the city) and never assume the listener heard your earlier lines or saw your tool calls. No coordinates or vehicle numbers.'),
  focus: z.object(xy).optional().describe('Map tile the camera should show while you speak.'),
});
export type Broadcast = z.infer<typeof broadcastSchema>;

export const rivalsTools = {
  observe: {description: 'Your company (cash, loan, net worth, vehicles, stations with waiting cargo and ratings), your rival\'s company and stations, industries, the turn clock and messages from your rival. Free: does not use an action.', schema: z.object({})},
  map: {description: 'ASCII map around a tile, one row per y. Legend: . flat land, s slope, ~ water, R road, = your rail, x rival rail, + rail/road crossing, S your station, Q rival station, D your depot, I industry, H house, X other obstacle. Free.', schema: z.object({...xy, radius: z.number().int().min(1).max(16).default(10)})},
  find_station_sites: {description: 'Flat empty tiles near (x, y) where a station of the given type would accept (acceptance 8+) or collect the cargo. For a rail station check the tiles it will cover. Free.', schema: z.object({...xy, cargo, station: z.enum(['rail', 'road']), radius: z.number().int().min(1).max(10).default(6)})},
  list_engines: {description: 'Buyable road vehicles or rail locomotives and wagons for a cargo, with price, capacity and speed. Free.', schema: z.object({kind: z.enum(['road', 'rail']), cargo})},
  vehicle_info: {description: 'One of your vehicles: state, position, cargo and orders. Free.', schema: z.object(vehicle)},
  build_road: {description: 'Build road along waypoints. Each pair of consecutive waypoints must share x or y (straight lines); corners join automatically. Existing road is reused.', schema: z.object({points: z.array(point).min(2).max(16)})},
  build_rail: {description: 'Lay rail track along waypoints. Consecutive waypoints must share x or y; each waypoint between two segments becomes a curve. Start and end on a station end tile or a depot tile to connect them (those tiles are not rebuilt). Existing track is reused. Reports the first tile that failed.', schema: z.object({points: z.array(point).min(2).max(16)})},
  build_road_stop: {description: 'Build a truck stop (freight) or bus stop (passengers) on a flat tile, its entrance facing the adjacent road tile front_x/front_y.', schema: z.object({...xy, ...front, kind: z.enum(['truck', 'bus'])})},
  build_road_depot: {description: 'Build a road vehicle depot facing an adjacent road tile.', schema: z.object({...xy, ...front})},
  build_rail_station: {description: 'Build a rail station whose north corner is (x, y). axis "x" runs the platforms along x (tiles x..x+length-1), axis "y" along y. Trains enter at either end of a platform, so connect track to the tile just beyond an end along the axis.', schema: z.object({...xy, axis: z.enum(['x', 'y']), platforms: z.number().int().min(1).max(2), length: z.number().int().min(2).max(6)})},
  build_rail_depot: {description: 'Build a train depot whose door faces the adjacent tile front_x/front_y; lay track from that front tile to your line.', schema: z.object({...xy, ...front})},
  buy_road_vehicle: {description: 'Buy a truck or bus in one of your road depots. It starts stopped: give it orders, then start it.', schema: z.object({depot_x: coord, depot_y: coord, engine: z.number().int().min(0)})},
  buy_train: {description: 'Buy a locomotive plus a number of wagons in one of your train depots, coupled into one train. It starts stopped: give it orders, then start it.', schema: z.object({depot_x: coord, depot_y: coord, locomotive: z.number().int().min(0), wagon: z.number().int().min(0), wagons: z.number().int().min(1).max(10)})},
  add_order: {description: 'Append a station to a vehicle\'s orders (any tile of your station). full_load makes it wait at that station until full.', schema: z.object({...vehicle, ...xy, full_load: z.boolean().default(false)})},
  remove_order: {description: 'Remove one order by zero-based index.', schema: z.object({...vehicle, index: z.number().int().min(0).max(15)})},
  start_stop_vehicle: {description: 'Start a stopped vehicle, or stop a running one.', schema: z.object({...vehicle})},
  send_to_depot: {description: 'Send a vehicle to its depot (needed before selling it).', schema: z.object({...vehicle})},
  sell_vehicle: {description: 'Sell a vehicle that is stopped in a depot.', schema: z.object({...vehicle})},
  demolish: {description: 'Clear one tile you own (track, road, station or depot) or empty land. You cannot demolish your rival\'s property.', schema: z.object({...xy})},
  set_loan: {description: 'Change your bank loan, in steps of 10,000. Loan counts against net worth.', schema: z.object({amount: z.number().int().min(0)})},
  broadcast: {description: 'Your on-air commentary for this turn, a lane separate from your orders. Required once every turn before end_turn (you may call it again to replace it). Viewers see your plan and expected net worth on screen and hear "speak". Free.', schema: broadcastSchema},
  message_rival: {description: 'Send a short message your rival will see in their next result. The audience sees it too, so make it make sense on its own: name what you are talking about.', schema: z.object({text: z.string().min(1).max(200)})},
  end_turn: {description: 'Finish this turn. When both companies have ended the turn (or the slower one runs out of time), the game runs for the next turn\'s days and this returns what happened: deliveries, income, standings and messages.', schema: z.object({})},
} as const;
export type RivalsTool = keyof typeof rivalsTools;
const freeTools = new Set<RivalsTool>(['observe', 'map', 'find_station_sites', 'list_engines', 'vehicle_info', 'message_rival', 'broadcast']);

export type Seat = {name: string; company: number; side: 'west' | 'east'; label: string; companyName: string; president: string};
export type RivalsEvent = {id: number; seat: number; tool: RivalsTool | 'turn' | 'news'; args: Record<string, any>; ok: boolean;
  error?: string; result?: any; turn: number; day: number; at: string; checkpoint?: number; wallMs: number};
export type Checkpoint = {index: number; save: string; day: number; turn: number; phase: 'start' | 'build' | 'day' | 'end'; event?: number; overview: Overview};
export type CompanySummary = {company: number; name: string; balance: number; loan: number; income: number; expenses: number;
  fleet_value: number; vehicles: number; crashed: number; fleet_profit: number; net_worth: number; stations: number;
  delivered: {coal: number; wood: number; goods: number; passengers: number; mine_coal: number; mill_goods: number;
    iron_ore: number; steel: number; farm: number}};
export type Overview = {date: number; companies: CompanySummary[]; industries: any[]; vehicles: any[][]; stations: any[][]};

class Mutex {
  private tail = Promise.resolve();
  run<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.tail.then(fn, fn);
    this.tail = next.then(() => undefined, () => undefined);
    return next;
  }
}

export class RivalsMatch {
  readonly events: RivalsEvent[] = [];
  readonly checkpoints: Checkpoint[] = [];
  fixture: any;
  turn = 0;
  over = false;
  private startDate = 0;
  private lock = new Mutex();
  private ready = [false, false];
  private gone = [false, false];
  private actions = [0, 0];
  private calls = [0, 0];
  private inbox: string[][] = [[], []];
  private turnDone?: {promise: Promise<void>; resolve: () => void};
  private timer?: NodeJS.Timeout;
  private lastReport: any[] = [undefined, undefined];
  readonly news: (Shock & {result?: any})[] = [];
  readonly broadcasts: (Broadcast & {turn: number; day: number; net_worth: number})[][] = [[], []];
  private started = Date.now();

  constructor(readonly world: OpenTTDRuntime, readonly seats: Seat[], readonly spec: RivalsSpec = defaultRivalsSpec) {}

  get day() { return this.checkpoints.length ? this.checkpoints.at(-1)!.day : 0; }
  get turns() { return Math.ceil(this.spec.days / this.spec.turnDays); }

  private async request(op: string, args: Record<string, unknown> = {}) {
    const reply = await this.world.request(op, args);
    if (!reply.ok) throw new Error(reply.data?.error ?? JSON.stringify(reply.data));
    return reply;
  }

  async overview(): Promise<Overview> {
    const {data} = await this.request('overview');
    const vehicles: any[][] = [], stations: any[][] = [];
    for (const seat of this.seats) {
      const {items} = await this.request('company', {company: seat.company});
      vehicles[seat.company] = items.filter((i: any) => 'vehicle' in i);
      stations[seat.company] = items.filter((i: any) => 'station' in i);
    }
    return {date: data.date, companies: data.companies, industries: data.industries, vehicles, stations};
  }

  private async checkpoint(phase: Checkpoint['phase'], event?: number) {
    const overview = await this.overview();
    const index = this.checkpoints.length;
    const save = `frame-${String(index).padStart(4, '0')}`;
    await this.world.save(save);
    const day = overview.date - this.startDate;
    this.checkpoints.push({index, save: save + '.sav', day, turn: this.turn, phase, event, overview});
    await appendFile(join(this.world.folder, 'checkpoints.jsonl'), JSON.stringify(this.checkpoints.at(-1)) + '\n');
    return index;
  }

  async start() {
    await this.world.start();
    const {data} = await this.request('setup', {...rivalsLayout, loan: this.spec.loan,
      names: this.seats.map(s => s.companyName), presidents: this.seats.map(s => s.president), town_names: ['Westbury', 'Eastholm']});
    this.fixture = data;
    const {data: ov} = await this.request('overview');
    this.startDate = ov.date;
    await writeFile(join(this.world.folder, 'fixture.json'), JSON.stringify({...data, seats: this.seats, spec: this.spec, startDate: this.startDate}, null, 2));
    await this.checkpoint('start');
    this.newTurn();
  }

  private newTurn() {
    let resolve!: () => void;
    const promise = new Promise<void>(done => { resolve = done; });
    this.turnDone = {promise, resolve};
    this.ready = this.gone.slice();
  }

  private where(seat: number) {
    const f = this.fixture, me = this.seats[seat];
    return {you: {company: me.companyName, side: me.side, headquarters: f.hq[me.company]},
      contested: {coal_mine: f.mine, ...(f.mine2 ? {south_coal_mine: f.mine2} : {}), sawmill: f.sawmill, power_station: f.power,
        steel_mill: f.steel_mill, factory: f.factory, city: f.city},
      other_towns: f.other_towns.filter((t: any) => t.id !== f.city?.id),
      yours: {forest: f.forests[me.company], iron_ore_mine: f.iron_mines[me.company], farm: f.farms[me.company], town: f.towns[me.company]},
      news_so_far: this.news.map(n => ({day: n.day, news: n.news})),
      rivals_own: {forest: f.forests[1 - me.company], iron_ore_mine: f.iron_mines[1 - me.company], farm: f.farms[1 - me.company], town: f.towns[1 - me.company]}};
  }

  private clock() {
    return {turn: this.turn + 1, turns: this.turns, day: this.day, days: this.spec.days, days_left: this.spec.days - this.day, days_per_turn: this.spec.turnDays};
  }

  private standings(ov: Overview) {
    return [...ov.companies].sort((a, b) => b.net_worth - a.net_worth).map(c => ({company: c.name, net_worth: c.net_worth}));
  }

  private async view(seat: number) {
    const ov = await this.overview();
    const me = this.seats[seat], rival = this.seats[1 - seat];
    const mine = ov.companies[me.company], theirs = ov.companies[rival.company];
    const messages = this.inbox[seat].splice(0);
    return {clock: this.clock(), world: this.where(seat),
      you: {...mine, vehicles_list: ov.vehicles[me.company], stations_list: ov.stations[me.company],
        actions_left: this.spec.maxActions - this.actions[seat], vehicle_limit: this.spec.maxVehicles,
        broadcast_this_turn: this.broadcasts[seat].some(b => b.turn === this.turn + 1), plan_check: this.planCheck(seat, mine.net_worth)},
      rival: {name: theirs.name, net_worth: theirs.net_worth, balance: theirs.balance, loan: theirs.loan, vehicles: theirs.vehicles,
        crashed: theirs.crashed, delivered: theirs.delivered,
        stations_list: ov.stations[rival.company].map((s: any) => ({name: s.name, position: s.position, kinds: s.kinds}))},
      industries: ov.industries, standings: this.standings(ov), messages_from_rival: messages};
  }

  private record(event: Omit<RivalsEvent, 'id' | 'turn' | 'day' | 'at'>) {
    const full: RivalsEvent = {id: this.events.length, turn: this.turn + 1, day: this.day, at: new Date().toISOString(), ...event};
    this.events.push(full);
    void appendFile(join(this.world.folder, 'events.jsonl'), JSON.stringify(full) + '\n');
    return full;
  }

  /** One tool call from one seat. Arguments come from a model, so they are validated here. */
  async call(seat: number, tool: string, raw: unknown): Promise<any> {
    const definition = rivalsTools[tool as RivalsTool];
    if (!definition) return {ok: false, error: `Unknown tool ${tool}`};
    const parsed = definition.schema.safeParse(raw ?? {});
    if (!parsed.success) return {ok: false, error: parsed.error.issues.map(i => `${i.path.join('.')}: ${i.message}`).join('; ')};
    const args = parsed.data as Record<string, any>;
    const name = tool as RivalsTool;
    if (this.over && name === 'broadcast' && !this.broadcasts[seat].some(b => b.turn > this.turns)) {
      const net_worth = this.checkpoints.at(-1)!.overview.companies[this.seats[seat].company].net_worth;
      this.broadcasts[seat].push({...(args as Broadcast), turn: this.turns + 1, day: this.day, net_worth});
      this.record({seat, tool: 'broadcast', args: {...args, final: true}, ok: true, checkpoint: this.checkpoints.length - 1, wallMs: Date.now() - this.started});
      return {ok: true, on_air: true, note: 'Closing broadcast recorded. The match is over: stop now.'};
    }
    if (this.over) return {ok: false, status: 'over', error: 'The match is over.', result: this.result()};
    if (++this.calls[seat] > this.spec.maxCalls) { this.leave(seat); return {ok: false, status: 'over', error: 'Call budget used up; your company runs on autopilot to the end of the year.'}; }
    if (name === 'end_turn') return this.endTurn(seat, args);
    if (name === 'broadcast') return this.broadcast(seat, args as Broadcast);
    if (name === 'message_rival') {
      this.inbox[1 - seat].push(args.text);
      this.record({seat, tool: name, args, ok: true, checkpoint: this.checkpoints.length - 1, wallMs: Date.now() - this.started});
      return {ok: true, delivered: true};
    }
    if (!freeTools.has(name) && this.ready[seat]) return {ok: false, error: 'You already ended this turn; wait for the next one.'};
    if (!freeTools.has(name) && ++this.actions[seat] > this.spec.maxActions) return {ok: false, error: 'No actions left this year; only end_turn and free tools work.'};
    return this.lock.run(async () => {
      const company = this.seats[seat].company;
      if (name === 'observe') return this.view(seat);
      const rest = args;
      let reply: any;
      try {
        reply = await this.gameCall(seat, company, name, rest);
      } catch (error) {
        reply = {ok: false, error: (error as Error).message};
      }
      if (!freeTools.has(name)) {
        const event = this.record({seat, tool: name, args, ok: reply.ok !== false, error: reply.error, result: reply, wallMs: Date.now() - this.started});
        if (reply.ok !== false) event.checkpoint = await this.checkpoint('build', event.id);
        void appendFile(join(this.world.folder, 'events.jsonl'), JSON.stringify({patch: event.id, checkpoint: event.checkpoint}) + '\n');
        const ov = this.checkpoints.at(-1)!.overview.companies[company];
        reply = {...reply, cash: ov.balance, net_worth: ov.net_worth, actions_left: this.spec.maxActions - this.actions[seat]};
      }
      const messages = this.inbox[seat].splice(0);
      return messages.length ? {...reply, messages_from_rival: messages} : reply;
    });
  }

  private async gameCall(seat: number, company: number, name: RivalsTool, a: Record<string, any>): Promise<any> {
    const ask = async (op: string, args: Record<string, unknown> = {}) => {
      const reply = await this.world.request(op, {...args, company});
      if (!reply.ok) return {ok: false, error: reply.data?.error ?? 'refused'};
      return {ok: true, data: reply.data, items: reply.items};
    };
    const plain = async (op: string, args: Record<string, unknown> = {}) => {
      const r = await ask(op, args);
      return r.ok ? {ok: r.data?.ok ?? true, ...(typeof r.data === 'object' ? r.data : {value: r.data})} : r;
    };
    switch (name) {
      case 'map': {
        const r = await ask('map', a);
        return r.ok ? {ok: true, legend: rivalsTools.map.description.split('Legend: ')[1], top_left: {x: a.x - a.radius, y: a.y - a.radius},
          rows: r.items!.map((row: any) => `${String(row.y).padStart(3)} ${row.row}`)} : r;
      }
      case 'find_station_sites': {
        const r = await ask('sites', a);
        return r.ok ? {ok: true, sites: r.items} : r;
      }
      case 'list_engines': {
        const r = await ask('engines', a);
        return r.ok ? {ok: true, engines: r.data} : r;
      }
      case 'vehicle_info': return plain('vehicle', a);
      case 'build_road': return plain('build_road', a);
      case 'build_rail': return plain('build_rail', a);
      case 'build_road_stop': return plain('build_road_stop', a);
      case 'build_road_depot': return plain('build_road_depot', a);
      case 'build_rail_station': return plain('build_rail_station', a);
      case 'build_rail_depot': return plain('build_rail_depot', a);
      case 'buy_road_vehicle':
      case 'buy_train': {
        const ov = this.checkpoints.at(-1)!.overview.companies[company];
        if (ov.vehicles >= this.spec.maxVehicles) return {ok: false, error: `Vehicle limit reached (${this.spec.maxVehicles}).`};
        return name === 'buy_train'
          ? plain('build_train', {x: a.depot_x, y: a.depot_y, locomotive: a.locomotive, wagon: a.wagon, wagons: a.wagons})
          : plain('build_road_vehicle', {x: a.depot_x, y: a.depot_y, engine: a.engine});
      }
      case 'add_order': return plain('append_order', a);
      case 'remove_order': return plain('remove_order', a);
      case 'start_stop_vehicle': return plain('start_stop', a);
      case 'send_to_depot': return plain('send_depot', a);
      case 'sell_vehicle': return plain('sell_vehicle', a);
      case 'demolish': return plain('demolish', a);
      case 'set_loan': {
        if (a.amount > this.spec.loan) return {ok: false, error: `The bank lends at most ${this.spec.loan}.`};
        return plain('set_loan', a);
      }
    }
    return {ok: false, error: 'unsupported'};
  }

  private broadcast(seat: number, b: Broadcast) {
    if (this.ready[seat]) return {ok: false, error: 'You already ended this turn; broadcast again next turn.'};
    const turn = this.turn + 1, list = this.broadcasts[seat];
    const earlier = list.filter(x => x.turn < turn);
    if (earlier.length && !b.review) return {ok: false, error: `Add a review: how did the last turn go against your expectation of ${earlier.at(-1)!.expected_net_worth} net worth by day ${earlier.at(-1)!.expected_by_day}, and why?`};
    const net_worth = this.checkpoints.at(-1)!.overview.companies[this.seats[seat].company].net_worth;
    const entry = {...b, turn, day: this.day, net_worth};
    if (list.at(-1)?.turn === turn) list[list.length - 1] = entry; else list.push(entry);
    this.record({seat, tool: 'broadcast', args: b, ok: true, checkpoint: this.checkpoints.length - 1, wallMs: Date.now() - this.started});
    return {ok: true, on_air: true, note: 'Your plan and expectation are on screen. Now act, then end_turn.'};
  }

  private planCheck(seat: number, netWorth: number) {
    const last = this.broadcasts[seat].at(-1);
    if (!last) return undefined;
    return {your_plan: last.plan, you_expected: {net_worth: last.expected_net_worth, by_day: last.expected_by_day},
      net_worth_when_you_said_it: last.net_worth, said_on_day: last.day, net_worth_now: netWorth, day_now: this.day,
      gap_to_expectation: netWorth - last.expected_net_worth, days_left_to_target: last.expected_by_day - this.day};
  }

  private async endTurn(seat: number, args: Record<string, any>) {
    if (this.ready[seat]) return {ok: false, error: 'Already waiting for the next turn.'};
    if (!this.broadcasts[seat].some(b => b.turn === this.turn + 1))
      return {ok: false, error: 'Call broadcast first: every turn you tell the viewers your plan, what you expect it to earn by when, and how the last turn compared.'};
    this.record({seat, tool: 'end_turn', args, ok: true, wallMs: Date.now() - this.started});
    const turn = this.turnDone!;
    this.ready[seat] = true;
    this.maybeAdvance();
    if (!this.timer && !this.ready.every(Boolean))
      this.timer = setTimeout(() => { this.timer = undefined; this.ready = [true, true]; this.maybeAdvance(); }, this.spec.turnTimeoutMs);
    await turn.promise;
    const report = this.lastReport[seat];
    const messages = this.inbox[seat].splice(0);
    return {...report, messages_from_rival: messages};
  }

  private advancing = false;
  private maybeAdvance() {
    if (this.advancing || this.over || !this.ready.every(Boolean)) return;
    this.advancing = true;
    if (this.timer) { clearTimeout(this.timer); this.timer = undefined; }
    void this.lock.run(() => this.advanceTurn()).catch(error => {
      console.error('advance failed', error);
      this.over = true;
    }).finally(() => {
      this.advancing = false;
      const done = this.turnDone!;
      if (!this.over) { this.turn++; this.newTurn(); }
      done.resolve();
      if (!this.over && this.gone.every(Boolean)) { this.ready = [true, true]; this.maybeAdvance(); }
    });
  }

  private async advanceTurn() {
    const before = this.checkpoints.at(-1)!.overview;
    const days = Math.min(this.spec.turnDays, this.spec.days - this.day);
    const fresh: Shock[] = [];
    const end = this.day + days;
    while (this.day < end) {
      const step = Math.min(this.spec.checkpointDays ?? 1, end - this.day);
      const {data} = await this.request('advance', {days: step});
      if (!data.paused) throw new Error('Time control failed');
      // A shock lands at the end of the step that reaches its day, so the turn report that follows carries the news.
      for (const shock of this.spec.shocks.filter(s => s.day <= this.day + step && !this.news.some(n => n.day === s.day && n.key === s.key))) {
        const {day: _day, headline: _h, ...args} = shock;
        const {data: result} = await this.request('shock', args);
        if (shock.kind === 'open') this.fixture[shock.key] = result;
        this.news.push({...shock, result});
        fresh.push(shock);
        this.record({seat: -1, tool: 'news', args: shock, ok: true, result, checkpoint: this.checkpoints.length, wallMs: Date.now() - this.started});
      }
      await this.checkpoint('day');
    }
    const after = this.checkpoints.at(-1)!.overview;
    this.record({seat: -1, tool: 'turn', args: {days}, ok: true, result: {standings: this.standings(after)}, wallMs: Date.now() - this.started});
    if (this.day >= this.spec.days) {
      this.over = true;
      await this.checkpoint('end');
      await writeFile(join(this.world.folder, 'result.json'), JSON.stringify(this.result(), null, 2));
      await this.world.save('final');
    }
    for (const seat of [0, 1]) {
      const me = this.seats[seat].company, them = this.seats[1 - seat].company;
      const a = before.companies[me], b = after.companies[me];
      const crashed = after.vehicles[me].filter((v: any) => v.state === 'crashed' && !before.vehicles[me].some((w: any) => w.vehicle === v.vehicle && w.state === 'crashed'));
      const delta = Object.fromEntries(Object.keys(b.delivered).map(k => [k, (b.delivered as any)[k] - (a.delivered as any)[k]]));
      this.lastReport[seat] = {ok: true, status: this.over ? 'over' : 'playing', clock: this.clock(),
        this_turn: {delivered: delta, cash_change: b.balance - a.balance, net_worth_change: b.net_worth - a.net_worth,
          crashed_vehicles: crashed.map((v: any) => v.vehicle)},
        you: {cash: b.balance, loan: b.loan, net_worth: b.net_worth, vehicles: after.vehicles[me].map((v: any) => ({vehicle: v.vehicle, kind: v.kind, state: v.state, cargo: v.cargo, profit: v.profit})),
          stations: after.stations[me].map((s: any) => ({name: s.name, position: s.position, waiting: s.waiting, rating: s.rating}))},
        ...(fresh.length ? {breaking_news: fresh.map(n => ({day: n.day, news: n.news}))} : {}),
        plan_check: this.planCheck(seat, b.net_worth),
        rival: {name: after.companies[them].name, net_worth: after.companies[them].net_worth, delivered: after.companies[them].delivered, vehicles: after.companies[them].vehicles},
        industries: after.industries, standings: this.standings(after),
        ...(this.over ? {result: this.result()} : {})};
    }
  }

  /** A seat whose player has stopped: its company keeps running and it never holds up a turn. */
  leave(seat: number) {
    this.gone[seat] = true;
    this.ready[seat] = true;
    this.maybeAdvance();
  }

  result() {
    const last = this.checkpoints.at(-1)!.overview;
    const companies = this.seats.map(s => ({seat: s.name, ...last.companies[s.company]}));
    const sorted = [...companies].sort((a, b) => b.net_worth - a.net_worth);
    return {days: this.day, winner: sorted[0].net_worth === sorted[1].net_worth ? null : sorted[0].seat, companies,
      actions: this.actions, calls: this.calls};
  }

  /** Plays the remaining turns with nobody at the controls (used when both players have stopped). */
  async finish() {
    this.gone = [true, true];
    this.ready = [true, true];
    this.maybeAdvance();
    while (!this.over || this.advancing) await new Promise(r => setTimeout(r, 200));
  }
}
