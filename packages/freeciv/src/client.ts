import {EventEmitter} from 'node:events';
import {Socket, connect} from 'node:net';
import {ACTION, ACTION_NONE, ACTIVITY, CLAUSE, ORDER, SSA, FrameDecoder, NETWORK_CAPSTRING, PID, encode, type Packet} from './protocol.js';

export type Player = {playerno: number; name: string; username: string; nation: number; gold: number; is_alive: boolean; phase_done: boolean; ai: boolean;
  score: number; government: number; embassy: boolean[]; color?: string};
export type Unit = {id: number; owner: number; tile: number; type: number; movesleft: number; hp: number; activity: number; veteran: number;
  hasOrders: boolean; ssa: number};
export type City = {id: number; owner: number; tile: number; name: string; size: number; capital: boolean; occupied: boolean; walls: boolean;
  /** Only known for own cities (CITY_INFO); undefined for foreign ones (CITY_SHORT_INFO). */
  production?: {kind: number; value: number}; shieldStock?: number; foodStock?: number; surplus?: number[]; turnFounded?: number};
export type Diplstate = {plr1: number; plr2: number; type: number; turns_left: number; contact_turns_left: number};
export type Chat = {turn: number; message: string; conn_id: number; event: number; tile: number};
export type Tile = {terrain: number; owner: number; known: number; continent: number; extras: number[]};
export type UnitTypeInfo = {id: number; name: string; attack: number; defense: number; moves: number; cost: number; hp: number; firepower: number;
  techReq: number; unitClass: number; worker: boolean; obsoletedBy: number};
export type Requirement = {kind: number; value: number; range: number; present: boolean};
export type Building = {id: number; name: string; cost: number; genus: number; reqs: Requirement[]; obsReqs: Requirement[]};
export type Tech = {id: number; name: string; reqs: number[]};
export type Research = {researching: number; goal: number; bulbs: number; cost: number; known: Set<number>; perTurn: number};
export type Clause = {giver: number; type: number; value: number};
export type Meeting = {counterpart: number; initiatedFrom: number; clauses: Clause[]; iAccepted: boolean; otherAccepted: boolean};
/** The JSON protocol sends ESTRING fields (city names) URL-encoded. */
const estring = (v: unknown) => { try { return decodeURIComponent(String(v)); } catch { return String(v); } };

export type Combat = {turn: number; attacker: number; defender: number; attackerHp: number; defenderHp: number};

/**
 * A Freeciv JSON-protocol player client. It keeps the state an agent needs
 * (own units and cities, visible map, players, research, diplomacy, chat) and
 * exposes the commands the match layer uses. Every received packet is also
 * emitted as `packet`, so callers can log or extend without touching this class.
 */
export class FreecivClient extends EventEmitter {
  readonly players = new Map<number, Player>();
  readonly units = new Map<number, Unit>();
  readonly cities = new Map<number, City>();
  readonly diplstates = new Map<string, Diplstate>();
  readonly chat: Chat[] = [];
  readonly tiles = new Map<number, Tile>();
  readonly unitTypes = new Map<number, string>();
  readonly unitTypeInfo = new Map<number, UnitTypeInfo>();
  readonly buildings = new Map<number, Building>();
  readonly techs = new Map<number, Tech>();
  readonly terrains = new Map<number, {name: string; moveCost: number; defense: number}>();
  readonly nations = new Map<number, {adjective: string; plural: string; ruleName: string; playable: boolean}>();
  readonly meetings = new Map<number, Meeting>();
  readonly combats: Combat[] = [];
  research: Research | undefined;
  /** Movement fragments per move point (RULESET_TERRAIN_CONTROL); unit move rates are in fragments. */
  moveFrags = 3;
  turn = 0;
  connId = -1;
  playerno = -1;
  gameOver = false;
  map: {xsize: number; ysize: number} | undefined;
  private socket: Socket | undefined;
  private decoder = new FrameDecoder();

  constructor(readonly username: string) { super(); }

  async connect(host: string, port: number): Promise<void> {
    const socket = connect({host, port});
    this.socket = socket;
    await new Promise<void>((done, fail) => { socket.once('connect', done); socket.once('error', fail); });
    socket.on('data', chunk => { for (const packet of this.decoder.push(chunk)) this.handle(packet); });
    socket.on('error', error => this.emit('error', error));
    socket.on('close', () => this.emit('close'));
    const reply = this.next(p => p.pid === PID.SERVER_JOIN_REPLY, 10_000);
    this.send({pid: PID.SERVER_JOIN_REQ, username: this.username, capability: NETWORK_CAPSTRING,
      version_label: '', major_version: 3, minor_version: 1, patch_version: 4});
    const joined = await reply;
    if (!joined.you_can_join) throw new Error(`Join refused: ${String(joined.message)}`);
    this.connId = Number(joined.conn_id);
  }

  send(packet: Packet): void {
    if (!this.socket) throw new Error('Not connected');
    this.socket.write(encode(packet));
  }

  close(): void { this.socket?.end(); }

  /** Resolves with the first packet (from now on) that matches. */
  next(match: (p: Packet) => boolean, timeoutMs = 15_000): Promise<Packet> {
    return new Promise((done, fail) => {
      const timer = setTimeout(() => { this.off('packet', listener); fail(new Error(`${this.username}: timed out waiting for packet`)); }, timeoutMs);
      const listener = (p: Packet) => { if (match(p)) { clearTimeout(timer); this.off('packet', listener); done(p); } };
      this.on('packet', listener);
    });
  }

  /** Resolves once a state predicate holds, re-checking after every packet. */
  until(check: () => boolean, timeoutMs = 15_000): Promise<void> {
    if (check()) return Promise.resolve();
    return this.next(() => check(), timeoutMs).then(() => undefined);
  }

  /**
   * Waits until the server has gone quiet: no packet for `quietMs`, or
   * `timeoutMs` in total. Used after a command, whose answers (unit, city and
   * notice packets) arrive as a burst.
   */
  async settle(quietMs = 250, timeoutMs = 5_000): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    let last = Date.now();
    const bump = () => { last = Date.now(); };
    this.on('packet', bump);
    try {
      while (Date.now() - last < quietMs && Date.now() < deadline) await new Promise(done => setTimeout(done, 50));
    } finally { this.off('packet', bump); }
  }

  // ---- commands --------------------------------------------------------
  say(message: string): void { this.send({pid: PID.CHAT_MSG_REQ, message}); }
  /** Freeciv private message syntax: "<player or user>: text". */
  whisper(to: string, text: string): void { this.say(`${to}: ${text}`); }
  phaseDone(): void { this.send({pid: PID.PLAYER_PHASE_DONE, turn: this.turn}); }
  /** Pregame: choose nation and leader name. The leader name becomes the player name everyone sees. */
  selectNation(nation: number, leader: string, isMale = false, style = 0): void {
    this.send({pid: PID.NATION_SELECT_REQ, player_no: this.playerno, nation_no: nation, is_male: isMale, name: leader, style});
  }
  foundCity(unitId: number, name: string): void {
    const unit = this.units.get(unitId);
    if (!unit) throw new Error(`Unknown unit ${unitId}`);
    this.doAction(unitId, unit.tile, ACTION.FOUND_CITY, name);
  }
  doAction(actorId: number, targetId: number, action: number, name = ''): void {
    this.send({pid: PID.UNIT_DO_ACTION, actor_id32: actorId, target_id: targetId, sub_tgt_id: 0, name, action_type: action});
  }
  /** Multi-turn movement: one regular move per step, executed by the server across turns. */
  moveOrders(unitId: number, dirs: number[], destTile: number): void {
    const unit = this.units.get(unitId);
    if (!unit) throw new Error(`Unknown unit ${unitId}`);
    this.send({pid: PID.UNIT_ORDERS, unit_id32: unitId, src_tile: unit.tile, length: dirs.length, repeat: false, vigilant: false, dest_tile: destTile,
      orders: dirs.map(dir => ({order: ORDER.MOVE, activity: ACTIVITY.IDLE, target: 0, sub_target: 0, action: ACTION_NONE, dir}))});
  }
  changeActivity(unitId: number, activity: number): void {
    this.send({pid: PID.UNIT_CHANGE_ACTIVITY, unit_id32: unitId, activity, target: -1});
  }
  changeProduction(cityId: number, kind: number, value: number): void {
    this.send({pid: PID.CITY_CHANGE, city_id32: cityId, production_kind: kind, production_value: value});
  }
  setTechGoal(tech: number): void { this.send({pid: PID.PLAYER_TECH_GOAL, tech}); }
  setResearch(tech: number): void { this.send({pid: PID.PLAYER_RESEARCH, tech}); }
  /** Hand a unit to Freeciv's own server-side agent (auto explore / auto worker). */
  setAgent(unitId: number, agent: number): void { this.send({pid: PID.UNIT_SERVER_SIDE_AGENT_SET, unit_id32: unitId, agent}); }
  autoExplore(unitId: number): void { this.setAgent(unitId, SSA.AUTOEXPLORE); }
  autoWork(unitId: number): void { this.setAgent(unitId, SSA.AUTOWORKER); }
  openMeeting(counterpart: number): void { this.send({pid: PID.DIPLOMACY_INIT_MEETING_REQ, counterpart}); }
  addClause(counterpart: number, giver: number, type: number, value = 0): void {
    this.send({pid: PID.DIPLOMACY_CREATE_CLAUSE_REQ, counterpart, giver, type, value});
  }
  acceptTreaty(counterpart: number): void { this.send({pid: PID.DIPLOMACY_ACCEPT_TREATY_REQ, counterpart}); }
  cancelMeeting(counterpart: number): void { this.send({pid: PID.DIPLOMACY_CANCEL_MEETING_REQ, counterpart}); }
  /** Cancels the current pact with a player (peace → war, ceasefire → war, alliance → armistice...). */
  cancelPact(other: number, clause: number): void { this.send({pid: PID.DIPLOMACY_CANCEL_PACT, other_player_id: other, clause}); }

  // ---- queries ---------------------------------------------------------
  me(): Player | undefined { return this.players.get(this.playerno); }
  unitType(unit: Unit): string { return this.unitTypes.get(unit.type) ?? `type#${unit.type}`; }
  myUnits(): Unit[] { return [...this.units.values()].filter(u => u.owner === this.playerno); }
  myCities(): City[] { return [...this.cities.values()].filter(c => c.owner === this.playerno); }
  playerByName(name: string): Player | undefined { return [...this.players.values()].find(p => p.name.toLowerCase() === name.toLowerCase()); }
  diplstate(a: number, b: number): Diplstate | undefined { return this.diplstates.get(`${Math.min(a, b)}:${Math.max(a, b)}`); }
  tileXY(tile: number): {x: number; y: number} {
    if (!this.map) throw new Error('No map info yet');
    return {x: tile % this.map.xsize, y: Math.floor(tile / this.map.xsize)};
  }
  tileIndex(x: number, y: number): number {
    if (!this.map) throw new Error('No map info yet');
    return y * this.map.xsize + x;
  }
  /** Server notices addressed to this connection (combat, captured cities, research...), not player speech. */
  notices(since = 0): Chat[] { return this.chat.slice(since).filter(c => c.conn_id < 0); }

  private handle(p: Packet): void {
    switch (p.pid) {
      case PID.CONN_PING: this.send({pid: PID.CONN_PONG}); break;
      case PID.CONN_INFO:
        if (Number(p.id) === this.connId) this.playerno = p.used ? Number(p.player_num) : -1;
        break;
      case PID.MAP_INFO: this.map = {xsize: Number(p.xsize), ysize: Number(p.ysize)}; break;
      case PID.GAME_INFO: this.turn = Number(p.turn); break;
      case PID.NEW_YEAR: this.turn = Number(p.turn); break;
      case PID.TILE_INFO:
        this.tiles.set(Number(p.tile), {terrain: Number(p.terrain), owner: Number(p.owner), known: Number(p.known), continent: Number(p.continent),
          extras: Array.isArray(p.extras) ? p.extras.map(Number) : []});
        break;
      case PID.PLAYER_INFO:
        this.players.set(Number(p.playerno), {playerno: Number(p.playerno), name: String(p.name), username: String(p.username),
          nation: Number(p.nation), gold: Number(p.gold), is_alive: Boolean(p.is_alive), phase_done: Boolean(p.phase_done),
          ai: Number(p.ai_skill_level) > 0 && !p.is_connected, score: Number(p.score), government: Number(p.government),
          embassy: Array.isArray(p.real_embassy) ? p.real_embassy.map(Boolean) : [],
          ...(p.color_valid ? {color: `#${[p.color_red, p.color_green, p.color_blue].map(c => Number(c).toString(16).padStart(2, '0')).join('')}`} : {})});
        break;
      case PID.PLAYER_DIPLSTATE: {
        const d = {plr1: Number(p.plr1), plr2: Number(p.plr2), type: Number(p.type), turns_left: Number(p.turns_left), contact_turns_left: Number(p.contact_turns_left)};
        this.diplstates.set(`${Math.min(d.plr1, d.plr2)}:${Math.max(d.plr1, d.plr2)}`, d);
        break;
      }
      case PID.RESEARCH_INFO: {
        const inventions = String(p.inventions ?? '');
        const known = new Set<number>();
        for (let i = 0; i < inventions.length; i++) if (inventions[i] === '2') known.add(i);
        this.research = {researching: Number(p.researching), goal: Number(p.tech_goal), bulbs: Number(p.bulbs_researched),
          cost: Number(p.researching_cost), known, perTurn: Number(p.total_bulbs_prod)};
        break;
      }
      case PID.UNIT_INFO: case PID.UNIT_SHORT_INFO:
        // A short info with packet_use > 0 is a city's supported/present list, not a map update.
        if (p.pid === PID.UNIT_SHORT_INFO && Number(p.packet_use ?? 0) !== 0) break;
        this.units.set(Number(p.id32), {id: Number(p.id32), owner: Number(p.owner), tile: Number(p.tile), type: Number(p.type),
          movesleft: Number(p.movesleft ?? 0), hp: Number(p.hp), activity: Number(p.activity), veteran: Number(p.veteran ?? 0),
          hasOrders: Boolean(p.has_orders), ssa: Number(p.ssa_controller ?? 0)});
        break;
      case PID.UNIT_REMOVE: this.units.delete(Number(p.unit_id32)); break;
      case PID.UNIT_COMBAT_INFO:
        this.combats.push({turn: this.turn, attacker: Number(p.attacker_unit_id32), defender: Number(p.defender_unit_id32),
          attackerHp: Number(p.attacker_hp), defenderHp: Number(p.defender_hp)});
        break;
      case PID.CITY_INFO:
        this.cities.set(Number(p.id32), {id: Number(p.id32), owner: Number(p.owner), tile: Number(p.tile), name: estring(p.name), size: Number(p.size),
          capital: Number(p.capital) > 0, occupied: false, walls: Number(p.walls) > 0,
          production: {kind: Number(p.production_kind), value: Number(p.production_value)}, shieldStock: Number(p.shield_stock),
          foodStock: Number(p.food_stock), surplus: Array.isArray(p.surplus) ? p.surplus.map(Number) : [], turnFounded: Number(p.turn_founded)});
        break;
      case PID.CITY_SHORT_INFO:
        this.cities.set(Number(p.id32), {id: Number(p.id32), owner: Number(p.owner), tile: Number(p.tile), name: estring(p.name), size: Number(p.size),
          capital: Number(p.capital) > 0, occupied: Boolean(p.occupied), walls: Number(p.walls) > 0});
        break;
      case PID.CITY_REMOVE: this.cities.delete(Number(p.city_id32)); break;
      case PID.RULESET_UNIT:
        this.unitTypes.set(Number(p.id), String(p.rule_name));
        this.unitTypeInfo.set(Number(p.id), {id: Number(p.id), name: String(p.name), attack: Number(p.attack_strength), defense: Number(p.defense_strength),
          moves: Math.round(Number(p.move_rate) / this.moveFrags), cost: Number(p.build_cost), hp: Number(p.hp), firepower: Number(p.firepower),
          techReq: Number(p.tech_requirement), unitClass: Number(p.unit_class_id), worker: Boolean(p.worker), obsoletedBy: Number(p.obsoleted_by)});
        break;
      case PID.RULESET_BUILDING: {
        const reqs = (list: unknown) => (Array.isArray(list) ? list : []).map((r: any) => ({kind: Number(r.kind), value: Number(r.value), range: Number(r.range), present: Boolean(r.present)}));
        this.buildings.set(Number(p.id), {id: Number(p.id), name: String(p.name), cost: Number(p.build_cost), genus: Number(p.genus),
          reqs: reqs(p.reqs), obsReqs: reqs(p.obs_reqs)});
        break;
      }
      case PID.RULESET_TECH:
        this.techs.set(Number(p.id), {id: Number(p.id), name: String(p.name),
          reqs: (Array.isArray(p.research_reqs) ? p.research_reqs : []).filter((r: any) => Number(r.kind) === 1 && r.present).map((r: any) => Number(r.value))});
        break;
      case PID.RULESET_TERRAIN_CONTROL: this.moveFrags = Math.max(1, Number(p.move_fragments)); break;
      case PID.RULESET_TERRAIN:
        this.terrains.set(Number(p.id), {name: String(p.name), moveCost: Number(p.movement_cost), defense: Number(p.defense_bonus)});
        break;
      case PID.RULESET_NATION:
        this.nations.set(Number(p.id), {adjective: String(p.adjective), plural: String(p.noun_plural), ruleName: String(p.rule_name), playable: Boolean(p.is_playable)});
        break;
      case PID.DIPLOMACY_INIT_MEETING:
        this.meetings.set(Number(p.counterpart), {counterpart: Number(p.counterpart), initiatedFrom: Number(p.initiated_from), clauses: [], iAccepted: false, otherAccepted: false});
        break;
      case PID.DIPLOMACY_CANCEL_MEETING: this.meetings.delete(Number(p.counterpart)); break;
      case PID.DIPLOMACY_CREATE_CLAUSE: {
        const meeting = this.meetings.get(Number(p.counterpart));
        if (meeting) {
          meeting.clauses = meeting.clauses.filter(c => !(c.giver === Number(p.giver) && c.type === Number(p.type)));
          meeting.clauses.push({giver: Number(p.giver), type: Number(p.type), value: Number(p.value)});
          meeting.iAccepted = meeting.otherAccepted = false;
        }
        break;
      }
      case PID.DIPLOMACY_REMOVE_CLAUSE: {
        const meeting = this.meetings.get(Number(p.counterpart));
        if (meeting) meeting.clauses = meeting.clauses.filter(c => !(c.giver === Number(p.giver) && c.type === Number(p.type)));
        break;
      }
      case PID.DIPLOMACY_ACCEPT_TREATY: {
        const meeting = this.meetings.get(Number(p.counterpart));
        if (meeting) { meeting.iAccepted = Boolean(p.I_accepted); meeting.otherAccepted = Boolean(p.other_accepted); }
        break;
      }
      case PID.ENDGAME_REPORT: this.gameOver = true; break;
      case PID.CHAT_MSG: this.chat.push({turn: Number(p.turn), message: String(p.message), conn_id: Number(p.conn_id), event: Number(p.event), tile: Number(p.tile)}); break;
    }
    this.emit('packet', p);
  }
}

export {CLAUSE};
