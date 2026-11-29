import type {City, FreecivClient, Player, Unit} from './client.js';
import {ACTION, ACTIVITY, CLAUSE, DIPLSTATE, SSA, VUT} from './protocol.js';
import {NAVAL, WATER, distance, findPath, plainText, renderTextMap, type MapMarker} from './map.js';
import type {Scenario} from './scenario.js';
import {parseChat} from './briefing.js';

export type Status = 'your_turn' | 'waiting' | 'over';
type XY = {x: number; y: number};

export type Standing = {name: string; you: boolean; agent: boolean;
  /** Cities held, with the Crown counted at its worth. */
  cities: number; holdsCrown?: boolean; relation: string; embassy: boolean; score?: number; gold?: number};

export type View = {
  status: Status;
  turn: number;
  lastTurn: number;
  /** Present when the game is over. */
  result?: {winner: string; you: 'won' | 'lost'; standings: Standing[]};
  you: {name: string; nation: string; gold: number; research: string};
  standings: Standing[];
  /** The contested city that counts as several cities at the end. */
  crown?: {name: string; x: number; y: number; worth: number; holder: string};
  cities: {id: number; name: string; x: number; y: number; size: number; building: string; progress: string; defenders: number}[];
  units: {id: number; type: string; x: number; y: number; hp: number; movesLeft: number; status: string}[];
  canBuild: {units: string[]; buildings: string[]};
  canResearch: string[];
  seen: {cities: {name: string; owner: string; x: number; y: number; size: number}[]; units: {owner: string; type: string; x: number; y: number}[]};
  diplomacy: {with: string; state: string; proposal?: {from: string; clauses: string[]; theyAccepted: boolean}}[];
  /** Messages from other players since you last looked. */
  inbox: {from: string; text: string; private: boolean}[];
  /** Game reports since you last looked: combat, captured cities, new units, research. */
  news: string[];
  /** Text map; see `legend`. */
  map: string[];
  legend: string;
};

export type ActionResult = ({ok: true; result: string} | {ok: false; error: string}) & {news?: string[]};

const CLAUSE_NAMES: Record<number, string> = {[CLAUSE.ADVANCE]: 'technology', [CLAUSE.GOLD]: 'gold', [CLAUSE.MAP]: 'world map', [CLAUSE.SEAMAP]: 'sea map',
  [CLAUSE.CITY]: 'city', [CLAUSE.CEASEFIRE]: 'ceasefire', [CLAUSE.PEACE]: 'peace', [CLAUSE.ALLIANCE]: 'alliance', [CLAUSE.VISION]: 'shared vision', [CLAUSE.EMBASSY]: 'embassy'};
/** Noise the agents never need: calendar ticks and pregame chatter. */
const NOISE = /^(Year:|Turn \d+|.* rules the |.* is the .* ruler |Technology goal is|Welcome|You are logged in|Game: )/;

/**
 * The mini-war as the agents see it. One FreecivClient per seat holds that
 * seat's own (fogged) knowledge; the match only reads from the client of the
 * seat that is asking, so no agent learns more than its civilization knows.
 */
export class FreecivMatch {
  /** Per seat: what it has already been told (indexes into client.chat). */
  private told = new Map<number, number>();
  private endedTurn = new Map<number, number>();
  /** The trusted runner decides when the game is over (turn limit reached). */
  over = false;

  constructor(readonly clients: FreecivClient[], readonly scenario: Scenario) {
    clients.forEach((_, seat) => this.told.set(seat, 0));
  }

  private c(seat: number): FreecivClient { return this.clients[seat]!; }
  private nameOf(c: FreecivClient, playerno: number): string { return c.players.get(playerno)?.name ?? `player ${playerno}`; }
  private agentNames(): Set<string> { return new Set(this.scenario.seats.map(s => s.leader)); }

  status(seat: number): Status {
    const c = this.c(seat);
    if (this.over || c.gameOver) return 'over';
    if (!c.me()?.is_alive) return 'over';
    return this.endedTurn.get(seat) === c.turn ? 'waiting' : 'your_turn';
  }

  /** One map letter per civilization: the leader's initial, or the next unused letter of the name. */
  letters(c: FreecivClient): Map<number, string> {
    const used = new Set<string>();
    const out = new Map<number, string>();
    for (const p of [...c.players.values()].sort((a, b) => a.playerno - b.playerno)) {
      if (p.name.startsWith('AI*') && !p.is_alive) continue;
      let letter = p.name[0]!.toUpperCase();
      for (const candidate of (p.name.toUpperCase() + 'QXZJKVWY').replace(/[^A-Z]/g, '')) { if (!used.has(candidate)) { letter = candidate; break; } }
      used.add(letter); out.set(p.playerno, letter);
    }
    return out;
  }

  standings(seat: number): Standing[] {
    const c = this.c(seat), me = c.me()!;
    const agents = this.agentNames();
    return [...c.players.values()].filter(p => p.is_alive || p.name !== '').filter(p => !(p.name.startsWith('AI*') && !p.is_alive))
      .sort((a, b) => a.playerno - b.playerno).map(p => {
        const you = p.playerno === me.playerno;
        const d = c.diplstate(me.playerno, p.playerno);
        const embassy = you || Boolean(me.embassy[p.playerno]);
        return {name: p.name, you, agent: agents.has(p.name), cities: this.cityCount(seat, p.playerno),
          ...(this.crown?.holder === p.playerno ? {holdsCrown: true} : {}),
          relation: you ? 'you' : !p.is_alive ? 'destroyed' : d ? DIPLSTATE[d.type] ?? 'unknown' : 'no-contact', embassy,
          ...(embassy ? {score: p.score, gold: p.gold} : {})};
      });
  }

  /**
   * City counts are public: they are the scoreboard everyone plays for. The
   * trusted runner supplies them (a seat's own client only sees cities it has
   * discovered); without a runner count we fall back to what this seat knows.
   */
  publicCityCounts: Map<number, number> | undefined;
  /** The contested Crown city, set up by the trusted runner. Its holder is read from the seat's own client when visible. */
  crown: {id: number; name: string; x: number; y: number; worth: number; holder?: number} | undefined;
  /** Trusted final scores (by leader name) for the tie-break; a seat only knows scores it has an embassy for. */
  trustedScores: Map<string, number> | undefined;
  private cityCount(seat: number, playerno: number): number {
    if (this.publicCityCounts) return this.publicCityCounts.get(playerno) ?? 0;
    const owned = [...this.c(seat).cities.values()].filter(x => x.owner === playerno);
    return owned.length + (this.crown && owned.some(x => x.id === this.crown!.id) ? this.crown.worth - 1 : 0);
  }

  view(seat: number): View {
    const c = this.c(seat), me = c.me();
    if (!me || !c.map) throw new Error('The game has not started yet');
    const letters = this.letters(c);
    const unitStatus = (u: Unit) => u.ssa === SSA.AUTOEXPLORE ? 'auto-explore' : u.ssa === SSA.AUTOWORKER ? 'auto-work'
      : u.hasOrders ? 'moving' : u.activity === ACTIVITY.FORTIFIED || u.activity === ACTIVITY.FORTIFYING ? 'fortified'
      : u.activity === ACTIVITY.SENTRY ? 'sentry' : u.activity === ACTIVITY.IDLE ? (u.movesleft > 0 ? 'ready' : 'done') : 'busy';
    const cities = c.myCities().map(city => {
      const {x, y} = c.tileXY(city.tile);
      const item = this.productionName(c, city);
      const cost = this.productionCost(c, city);
      const surplus = city.surplus?.[1] ?? 0;
      const remaining = Math.max(0, cost - (city.shieldStock ?? 0));
      return {id: city.id, name: city.name, x, y, size: city.size, building: item,
        progress: `${city.shieldStock ?? 0}/${cost} shields, +${surplus}/turn${surplus > 0 ? `, ~${Math.ceil(remaining / surplus)} turns` : ''}`,
        defenders: c.myUnits().filter(u => u.tile === city.tile).length};
    });
    const units = c.myUnits().map(u => ({id: u.id, type: c.unitType(u), ...c.tileXY(u.tile), hp: u.hp, movesLeft: Math.floor(u.movesleft / c.moveFrags), status: unitStatus(u)}));
    const foreignCities = [...c.cities.values()].filter(x => x.owner !== me.playerno)
      .map(x => ({name: x.name, owner: this.nameOf(c, x.owner), ...c.tileXY(x.tile), size: x.size}));
    const foreignUnits = [...c.units.values()].filter(u => u.owner !== me.playerno)
      .map(u => ({owner: this.nameOf(c, u.owner), type: c.unitType(u), ...c.tileXY(u.tile)}));
    const markers: MapMarker[] = [];
    for (const u of c.units.values()) markers.push({...c.tileXY(u.tile), char: (letters.get(u.owner) ?? '?').toLowerCase()});
    for (const city of c.cities.values()) markers.push({...c.tileXY(city.tile), char: letters.get(city.owner) ?? '?'});
    const tiles = [...c.tiles.entries()].map(([i, t]) => ({...c.tileXY(i), terrain: c.terrains.get(t.terrain)?.name ?? '?', known: t.known > 0}));
    const research = c.research;
    const researchText = research
      ? `${c.techs.get(research.researching)?.name ?? 'nothing'} (${research.bulbs}/${research.cost} bulbs, +${research.perTurn}/turn)`
        + (research.goal > 0 && research.goal !== research.researching && c.techs.has(research.goal) ? `, goal ${c.techs.get(research.goal)!.name}` : '')
      : 'unknown';
    const view: View = {
      status: this.status(seat), turn: c.turn, lastTurn: this.scenario.turns,
      you: {name: me.name, nation: (c.nations.get(me.nation)?.plural ?? '?').replace(/^\?plural:/, ''), gold: me.gold, research: researchText},
      standings: this.standings(seat),
      ...(this.crown ? {crown: {name: this.crown.name, x: this.crown.x, y: this.crown.y, worth: this.crown.worth,
        holder: this.crown.holder === undefined ? 'unknown' : this.nameOf(c, this.crown.holder)}} : {}),
      cities, units,
      canBuild: this.canBuild(c),
      canResearch: this.canResearch(c),
      seen: {cities: foreignCities, units: foreignUnits},
      diplomacy: this.diplomacy(seat),
      inbox: [], news: [],
      map: renderTextMap(c.map.xsize, c.map.ysize, tiles, markers),
      legend: `Columns are x, rows are y. ~ water, . grassland/plains, : desert/tundra, f forest/jungle/swamp, h hills, M mountains, blank = unexplored. `
        + `Capital letter = a city, lower-case = units, by civilization: ${[...letters].map(([p, l]) => `${l} ${this.nameOf(c, p)}`).join(', ')}.`,
    };
    return view;
  }

  /** The view plus everything said and reported since this seat last looked. */
  look(seat: number): View {
    const c = this.c(seat), me = c.me()!;
    const since = this.told.get(seat) ?? 0;
    const fresh = c.chat.slice(since);
    this.told.set(seat, c.chat.length);
    const view = this.view(seat);
    view.inbox = fresh.filter(m => m.conn_id >= 0).map(m => parseChat(m.message)).filter((m): m is NonNullable<typeof m> => !!m && m.from !== me.name && m.from !== me.username);
    view.news = fresh.filter(m => m.conn_id < 0).map(m => plainText(m.message)).filter(t => t && !NOISE.test(t)).slice(-30);
    if (view.status === 'over') view.result = this.result(seat);
    return view;
  }

  /** Winner: most cities; ties go to the higher Freeciv score. */
  result(seat: number): NonNullable<View['result']> {
    const c = this.c(seat);
    const standings = this.standings(seat).filter(s => s.relation !== 'destroyed' || s.you);
    const scores = this.trustedScores ?? new Map([...c.players.values()].map(p => [p.name, p.score]));
    const ranked = [...standings].sort((a, b) => b.cities - a.cities || (scores.get(b.name) ?? 0) - (scores.get(a.name) ?? 0));
    // The Crown's guardian is scenery, not a contender.
    const guardian = this.scenario.crown?.guardian;
    const winner = ranked.find(s => s.name !== guardian)?.name ?? '?';
    return {winner, you: winner === c.me()?.name ? 'won' : 'lost', standings: ranked};
  }

  // ---- what can be built / researched ----------------------------------
  private canBuild(c: FreecivClient): {units: string[]; buildings: string[]} {
    const known = (tech: number) => tech === 0 || !!c.research?.known.has(tech);
    const units = [...c.unitTypeInfo.values()].filter(u => known(u.techReq) && u.techReq < 200 && !NAVAL.has(c.unitTypes.get(u.id) ?? ''))
      .filter(u => !(u.obsoletedBy >= 0 && u.obsoletedBy < 200 && c.unitTypeInfo.has(u.obsoletedBy) && known(c.unitTypeInfo.get(u.obsoletedBy)!.techReq)))
      .filter(u => !['Barbarian Leader', 'Leader', 'AWACS'].includes(u.name))
      .map(u => `${u.name} (${u.cost} shields, A${u.attack}/D${u.defense}/M${u.moves})`);
    // Ordinary improvements only (genus 2): wonders take far longer than a 40-turn game.
    // Location requirements (coastal, river) are left to the game, which refuses them.
    const buildings = [...c.buildings.values()].filter(b => b.genus === 2)
      .filter(b => b.reqs.every(r => r.kind !== 1 || !r.present || known(r.value)))
      .map(b => `${b.name} (${b.cost} shields)`);
    return {units, buildings};
  }
  private canResearch(c: FreecivClient): string[] {
    const known = c.research?.known ?? new Set<number>();
    return [...c.techs.values()].filter(t => t.id > 0 && !known.has(t.id) && t.reqs.every(r => r === 0 || known.has(r))).map(t => t.name);
  }
  private productionName(c: FreecivClient, city: City): string {
    const p = city.production;
    if (!p) return '?';
    return p.kind === VUT.UTYPE ? c.unitTypeInfo.get(p.value)?.name ?? '?' : c.buildings.get(p.value)?.name ?? '?';
  }
  private productionCost(c: FreecivClient, city: City): number {
    const p = city.production;
    if (!p) return 0;
    return p.kind === VUT.UTYPE ? c.unitTypeInfo.get(p.value)?.cost ?? 0 : c.buildings.get(p.value)?.cost ?? 0;
  }

  private diplomacy(seat: number): View['diplomacy'] {
    const c = this.c(seat), me = c.me()!;
    return [...c.players.values()].filter(p => p.playerno !== me.playerno && p.is_alive).map(p => {
      const d = c.diplstate(me.playerno, p.playerno);
      const meeting = c.meetings.get(p.playerno);
      return {with: p.name, state: d ? DIPLSTATE[d.type] ?? 'unknown' : 'no-contact',
        ...(meeting && meeting.clauses.length ? {proposal: {from: meeting.initiatedFrom === me.playerno ? me.name : p.name,
          clauses: meeting.clauses.map(cl => this.clauseText(c, cl.giver, cl.type, cl.value)), theyAccepted: meeting.otherAccepted}} : {})};
    });
  }
  private clauseText(c: FreecivClient, giver: number, type: number, value: number): string {
    const who = this.nameOf(c, giver);
    if (type === CLAUSE.GOLD) return `${who} gives ${value} gold`;
    if (type === CLAUSE.EMBASSY) return `${who} gives an embassy`;
    if (type === CLAUSE.VISION) return `${who} shares vision`;
    if (type === CLAUSE.ADVANCE) return `${who} gives ${c.techs.get(value)?.name ?? 'a technology'}`;
    return CLAUSE_NAMES[type] ?? `clause ${type}`;
  }

  // ---- helpers for actions ----------------------------------------------
  private player(c: FreecivClient, name: string): Player | undefined {
    const n = name.trim().toLowerCase();
    return [...c.players.values()].find(p => p.name.toLowerCase() === n || p.username.toLowerCase() === n);
  }
  private myUnit(c: FreecivClient, id: number): Unit | string {
    const u = c.units.get(id);
    if (!u || u.owner !== c.playerno) return `You have no unit with id ${id}.`;
    return u;
  }
  private refuseIfNotTurn(seat: number): string | undefined {
    const s = this.status(seat);
    if (s === 'over') return 'The game is over.';
    if (s === 'waiting') return 'You already ended this turn. Call wait_for_turn.';
    return undefined;
  }
  /** Runs a command and collects the game reports it caused. */
  private async act(seat: number, run: () => void): Promise<string[]> {
    const c = this.c(seat);
    const mark = c.chat.length;
    run();
    await c.settle();
    return c.chat.slice(mark).filter(m => m.conn_id < 0).map(m => plainText(m.message)).filter(t => t && !NOISE.test(t));
  }

  // ---- actions -----------------------------------------------------------
  async foundCity(seat: number, unitId: number, name: string): Promise<ActionResult> {
    const refused = this.refuseIfNotTurn(seat); if (refused) return {ok: false, error: refused};
    const c = this.c(seat);
    const u = this.myUnit(c, unitId); if (typeof u === 'string') return {ok: false, error: u};
    if (c.unitType(u) !== 'Settlers') return {ok: false, error: `Only Settlers can found cities; unit ${unitId} is ${c.unitType(u)}.`};
    const before = c.myCities().length;
    const news = await this.act(seat, () => c.foundCity(unitId, name));
    if (c.myCities().length > before) return {ok: true, result: `Founded ${name}.`, news};
    return {ok: false, error: `The game did not found the city here. ${news.join(' ') || 'Cities must be at least 2 tiles from other cities and on land.'}`, news};
  }

  async setProduction(seat: number, cityId: number, item: string): Promise<ActionResult> {
    const refused = this.refuseIfNotTurn(seat); if (refused) return {ok: false, error: refused};
    const c = this.c(seat);
    const city = c.cities.get(cityId);
    if (!city || city.owner !== c.playerno) return {ok: false, error: `You have no city with id ${cityId}.`};
    const wanted = item.trim().toLowerCase();
    const unit = [...c.unitTypeInfo.values()].find(u => u.name.toLowerCase() === wanted);
    const building = [...c.buildings.values()].find(b => b.name.toLowerCase() === wanted);
    if (!unit && !building) return {ok: false, error: `Unknown unit or building "${item}". See canBuild in observe.`};
    const kind = unit ? VUT.UTYPE : VUT.IMPROVEMENT, value = unit ? unit.id : building!.id;
    const news = await this.act(seat, () => c.changeProduction(cityId, kind, value));
    const now = c.cities.get(cityId)?.production;
    if (now?.kind === kind && now.value === value) return {ok: true, result: `${city.name} is now building ${unit?.name ?? building!.name}.`, news};
    return {ok: false, error: `${city.name} cannot build ${item} yet. ${news.join(' ')}`.trim(), news};
  }

  async setResearch(seat: number, tech: string): Promise<ActionResult> {
    const refused = this.refuseIfNotTurn(seat); if (refused) return {ok: false, error: refused};
    const c = this.c(seat);
    const t = [...c.techs.values()].find(x => x.name.toLowerCase() === tech.trim().toLowerCase());
    if (!t) return {ok: false, error: `Unknown technology "${tech}".`};
    if (c.research?.known.has(t.id)) return {ok: false, error: `You already know ${t.name}.`};
    const direct = t.reqs.every(r => r === 0 || c.research?.known.has(r));
    const news = await this.act(seat, () => { c.setTechGoal(t.id); if (direct) c.setResearch(t.id); });
    return {ok: true, result: direct ? `Researching ${t.name} now.` : `${t.name} set as the research goal; prerequisites come first.`, news};
  }

  async move(seat: number, unitId: number, to: XY): Promise<ActionResult> {
    const refused = this.refuseIfNotTurn(seat); if (refused) return {ok: false, error: refused};
    const c = this.c(seat), map = c.map!;
    const u = this.myUnit(c, unitId); if (typeof u === 'string') return {ok: false, error: u};
    if (to.x < 0 || to.y < 0 || to.x >= map.xsize || to.y >= map.ysize) return {ok: false, error: `(${to.x}, ${to.y}) is off the map (${map.xsize}×${map.ysize}).`};
    const from = c.tileXY(u.tile);
    if (from.x === to.x && from.y === to.y) return {ok: false, error: 'The unit is already there.'};
    const naval = NAVAL.has(c.unitType(u));
    const foreign = new Set([...c.units.values()].filter(x => x.owner !== c.playerno).map(x => x.tile));
    const foreignCity = new Set([...c.cities.values()].filter(x => x.owner !== c.playerno).map(x => x.tile));
    const dest = c.tileIndex(to.x, to.y);
    if (foreign.has(dest) || foreignCity.has(dest)) return {ok: false, error: 'That tile holds foreign units or a foreign city. Use attack from an adjacent tile.'};
    const path = findPath({width: map.xsize, height: map.ysize, from, to, cost: (x, y) => {
      const i = c.tileIndex(x, y), tile = c.tiles.get(i);
      if (!tile || tile.known === 0) return undefined;
      if (foreign.has(i) || foreignCity.has(i)) return undefined;
      const terrain = c.terrains.get(tile.terrain);
      const water = WATER.has(terrain?.name ?? '');
      const ownCity = [...c.cities.values()].some(x => x.tile === i && x.owner === c.playerno);
      if (naval ? !(water || ownCity) : water) return undefined;
      return Math.max(1, terrain?.moveCost ?? 1);
    }});
    if (!path) return {ok: false, error: `No route over known ${naval ? 'water' : 'land'} from (${from.x}, ${from.y}) to (${to.x}, ${to.y}).`};
    const moves = Math.max(1, c.unitTypeInfo.get(u.type)?.moves ?? 1);
    const news = await this.act(seat, () => c.moveOrders(unitId, path.dirs, dest));
    const now = c.units.get(unitId);
    const at = now ? c.tileXY(now.tile) : undefined;
    if (!now) return {ok: true, result: 'The unit was lost on the way.', news};
    if (at!.x === from.x && at!.y === from.y && !now.hasOrders) return {ok: false, error: `The game refused the move. ${news.join(' ')}`.trim(), news};
    const arrived = at!.x === to.x && at!.y === to.y;
    return {ok: true, result: arrived ? `Arrived at (${to.x}, ${to.y}).`
      : `Now at (${at!.x}, ${at!.y}), heading for (${to.x}, ${to.y}); about ${Math.max(1, Math.ceil((path.cost - (distance(from, at!) ? 0 : 0)) / moves))} turn(s) in total, continuing automatically.`, news};
  }

  async attack(seat: number, unitId: number, target: XY): Promise<ActionResult> {
    const refused = this.refuseIfNotTurn(seat); if (refused) return {ok: false, error: refused};
    const c = this.c(seat);
    const u = this.myUnit(c, unitId); if (typeof u === 'string') return {ok: false, error: u};
    const from = c.tileXY(u.tile);
    if (distance(from, target) !== 1) return {ok: false, error: `Attacks need an adjacent target; the unit is at (${from.x}, ${from.y}). Move next to it first.`};
    if (u.movesleft <= 0) return {ok: false, error: 'This unit has no moves left this turn.'};
    const tile = c.tileIndex(target.x, target.y);
    const defenders = [...c.units.values()].filter(x => x.tile === tile && x.owner !== c.playerno);
    const city = [...c.cities.values()].find(x => x.tile === tile && x.owner !== c.playerno);
    const owner = defenders[0]?.owner ?? city?.owner;
    if (owner === undefined) return {ok: false, error: 'Nothing foreign is visible on that tile. Use move instead.'};
    const relation = c.diplstate(c.playerno, owner);
    const state = relation ? DIPLSTATE[relation.type] : 'no-contact';
    if (state !== 'war' && state !== 'no-contact') return {ok: false, error: `You are at ${state} with ${this.nameOf(c, owner)}. Call declare_war first.`};
    const mark = c.combats.length;
    const unitsBefore = defenders.length;
    // Units inside a foreign city are hidden from us; the city's "occupied" flag says whether it is defended.
    const defended = defenders.length > 0 || Boolean(city?.occupied);
    let news = await this.act(seat, () => defended ? c.doAction(unitId, tile, ACTION.ATTACK) : c.doAction(unitId, city!.id, ACTION.CONQUER_CITY));
    if (c.combats.length === mark && c.units.get(unitId)?.tile === u.tile && city && c.cities.get(city.id)?.owner !== c.playerno) {
      // Our picture of the city may be stale: try the other action once.
      news = news.concat(await this.act(seat, () => defended ? c.doAction(unitId, city.id, ACTION.CONQUER_CITY) : c.doAction(unitId, tile, ACTION.ATTACK)));
    }
    const combats = c.combats.slice(mark);
    const alive = c.units.has(unitId);
    const captured = city && c.cities.get(city.id)?.owner === c.playerno;
    const left = [...c.units.values()].filter(x => x.tile === tile && x.owner !== c.playerno).length;
    const parts: string[] = [];
    if (combats.length) parts.push(alive ? `Your unit won the fight (${c.units.get(unitId)!.hp} hp left).` : 'Your unit lost the fight and was destroyed.');
    if (unitsBefore && left < unitsBefore) parts.push(`${unitsBefore - left} defender(s) destroyed.`);
    if (captured) parts.push(`You captured ${city!.name}!`);
    if (!parts.length) return {ok: false, error: `The game did not carry out the attack. ${news.join(' ')}`.trim(), news};
    return {ok: true, result: parts.join(' '), news};
  }

  async fortify(seat: number, unitId: number): Promise<ActionResult> {
    const refused = this.refuseIfNotTurn(seat); if (refused) return {ok: false, error: refused};
    const c = this.c(seat);
    const u = this.myUnit(c, unitId); if (typeof u === 'string') return {ok: false, error: u};
    const news = await this.act(seat, () => c.changeActivity(unitId, ACTIVITY.FORTIFYING));
    const now = c.units.get(unitId);
    if (now && (now.activity === ACTIVITY.FORTIFYING || now.activity === ACTIVITY.FORTIFIED)) return {ok: true, result: `${c.unitType(now)} is fortifying.`, news};
    return {ok: false, error: `This unit cannot fortify. ${news.join(' ')}`.trim(), news};
  }

  async automate(seat: number, unitId: number, mode: 'explore' | 'work'): Promise<ActionResult> {
    const refused = this.refuseIfNotTurn(seat); if (refused) return {ok: false, error: refused};
    const c = this.c(seat);
    const u = this.myUnit(c, unitId); if (typeof u === 'string') return {ok: false, error: u};
    const news = await this.act(seat, () => mode === 'explore' ? c.autoExplore(unitId) : c.autoWork(unitId));
    return {ok: true, result: `${c.unitType(u)} is now on auto-${mode}.`, news};
  }

  async message(seat: number, to: string, text: string): Promise<ActionResult> {
    const c = this.c(seat);
    // A leading "word:" would make the server treat a public message as private.
    if (to.trim().toLowerCase() === 'everyone') { c.say(text.replace(/^([^:\s]*):/, '$1 -')); return {ok: true, result: 'Sent to everyone.'}; }
    const p = this.player(c, to);
    if (!p || p.playerno === c.playerno) return {ok: false, error: `No other player called "${to}".`};
    // Address a connected leader by connection name: a leader name that differs only in case from
    // its username is ambiguous to the server.
    const news = await this.act(seat, () => c.whisper(p.username && p.username !== 'Unassigned' ? p.username : p.name, text));
    const refused = news.find(n => /no such|ambiguous|not found|cannot/i.test(n));
    if (refused) return {ok: false, error: refused};
    return {ok: true, result: `Sent privately to ${p.name}.`};
  }

  async proposeTreaty(seat: number, to: string, clauses: {type: string; amount?: number}[]): Promise<ActionResult> {
    const c = this.c(seat), me = c.me()!;
    const p = this.player(c, to);
    if (!p || p.playerno === me.playerno) return {ok: false, error: `No other player called "${to}".`};
    const state = DIPLSTATE[c.diplstate(me.playerno, p.playerno)?.type ?? 5];
    if (state === 'no-contact') return {ok: false, error: `You have not met ${p.name} yet; your units must meet theirs first.`};
    if (c.meetings.has(p.playerno)) { c.cancelMeeting(p.playerno); await c.settle(); }
    const opened = c.next(pk => pk.pid === 96 && Number(pk.counterpart) === p.playerno, 5_000).catch(() => undefined);
    c.openMeeting(p.playerno);
    if (!await opened) return {ok: false, error: `${p.name} could not be reached for talks.`};
    for (const clause of clauses) {
      switch (clause.type) {
        case 'ceasefire': c.addClause(p.playerno, me.playerno, CLAUSE.CEASEFIRE); break;
        case 'peace': c.addClause(p.playerno, me.playerno, CLAUSE.PEACE); break;
        case 'alliance': c.addClause(p.playerno, me.playerno, CLAUSE.ALLIANCE); break;
        case 'embassy_exchange': c.addClause(p.playerno, me.playerno, CLAUSE.EMBASSY); c.addClause(p.playerno, p.playerno, CLAUSE.EMBASSY); break;
        case 'shared_vision': c.addClause(p.playerno, me.playerno, CLAUSE.VISION); break;
        case 'give_gold': c.addClause(p.playerno, me.playerno, CLAUSE.GOLD, Math.max(1, Math.floor(clause.amount ?? 0))); break;
        case 'ask_gold': c.addClause(p.playerno, p.playerno, CLAUSE.GOLD, Math.max(1, Math.floor(clause.amount ?? 0))); break;
      }
    }
    await c.settle();
    const meeting = c.meetings.get(p.playerno);
    if (!meeting || !meeting.clauses.length) { c.cancelMeeting(p.playerno); return {ok: false, error: 'None of those clauses is possible right now (for example peace needs a ceasefire first, or you lack the gold).'}; }
    const before = c.diplstate(me.playerno, p.playerno)?.type;
    c.acceptTreaty(p.playerno);
    await c.settle(400, 3_000);
    const signed = !c.meetings.has(p.playerno);
    const after = c.diplstate(me.playerno, p.playerno)?.type;
    const text = meeting.clauses.map(cl => this.clauseText(c, cl.giver, cl.type, cl.value)).join(', ');
    if (signed) return {ok: true, result: `${p.name} signed: ${text}.${after !== before ? ` You are now at ${DIPLSTATE[after ?? 5]}.` : ''}`};
    return {ok: true, result: `Proposed to ${p.name}: ${text}. They must accept it; you will see the outcome in diplomacy.`};
  }

  async respondTreaty(seat: number, from: string, accept: boolean): Promise<ActionResult> {
    const c = this.c(seat), me = c.me()!;
    const p = this.player(c, from);
    if (!p) return {ok: false, error: `No player called "${from}".`};
    const meeting = c.meetings.get(p.playerno);
    if (!meeting) return {ok: false, error: `There is no open proposal with ${p.name}.`};
    if (!accept) { c.cancelMeeting(p.playerno); await c.settle(); return {ok: true, result: `Rejected ${p.name}'s proposal.`}; }
    const before = c.diplstate(me.playerno, p.playerno)?.type;
    c.acceptTreaty(p.playerno);
    await c.settle(400, 3_000);
    const after = c.diplstate(me.playerno, p.playerno)?.type;
    if (!c.meetings.has(p.playerno)) return {ok: true, result: `Treaty with ${p.name} signed.${after !== before ? ` You are now at ${DIPLSTATE[after ?? 5]}.` : ''}`};
    return {ok: true, result: `You accepted; waiting for ${p.name} to accept too.`};
  }

  async declareWar(seat: number, on: string): Promise<ActionResult> {
    const refused = this.refuseIfNotTurn(seat); if (refused) return {ok: false, error: refused};
    const c = this.c(seat), me = c.me()!;
    const p = this.player(c, on);
    if (!p || p.playerno === me.playerno) return {ok: false, error: `No other player called "${on}".`};
    const state = DIPLSTATE[c.diplstate(me.playerno, p.playerno)?.type ?? 5];
    if (state === 'war') return {ok: false, error: `You are already at war with ${p.name}.`};
    if (state === 'no-contact') return {ok: false, error: `You have not met ${p.name}; there is no treaty to break.`};
    const news = await this.act(seat, () => c.cancelPact(p.playerno, CLAUSE.PEACE));
    const now = DIPLSTATE[c.diplstate(me.playerno, p.playerno)?.type ?? 5];
    if (now === state) return {ok: false, error: `The game did not let you break the ${state} now. ${news.join(' ')}`.trim(), news};
    return {ok: true, result: `Broke the ${state} with ${p.name}. You are now at ${now}${now !== 'war' ? '; break it again to reach war' : ''}.`, news};
  }

  /** Ends this seat's turn and waits (up to `timeoutMs`) for the next one. */
  async endTurn(seat: number, timeoutMs = 140_000): Promise<View> {
    const c = this.c(seat);
    if (this.status(seat) === 'your_turn') { this.endedTurn.set(seat, c.turn); c.phaseDone(); }
    return this.waitForTurn(seat, timeoutMs);
  }

  async waitForTurn(seat: number, timeoutMs = 140_000): Promise<View> {
    const c = this.c(seat);
    const deadline = Date.now() + timeoutMs;
    while (this.status(seat) === 'waiting' && Date.now() < deadline) {
      await c.next(() => this.status(seat) !== 'waiting', Math.max(1, deadline - Date.now())).catch(() => undefined);
    }
    // Let the start-of-turn burst (unit moves, city reports) arrive before describing it.
    await c.settle(300, 3_000);
    return this.look(seat);
  }
}
