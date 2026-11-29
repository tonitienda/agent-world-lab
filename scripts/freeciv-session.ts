// Starts the Freeciv mini-war and a local session that one MCP adapter per
// civilization plays through.
//
//   npm run freeciv:session                    wait for agents to connect and play
//   npm run freeciv:session -- --self-test     play scripted turns through real MCP clients
//   npm run freeciv:session -- --play          launch the agents (Claude vs Codex) and let them play
//   add --rival claude to seat a second Claude character (Juno) instead of Codex
//   add --turns N / --seed N to override the scenario
//
// Set FREECIV_SERVER_BIN to a local freeciv-server build; otherwise the Docker image is used.
// Output: data/freeciv-sessions/<timestamp>/ with events.jsonl (every tool call with its
// narration, reaction, diary and messages), timeline.jsonl (trusted per-turn snapshot of the
// whole world for the video), terrain.json, transcripts and the server log.
import {spawn, type ChildProcess} from 'node:child_process';
import {createWriteStream} from 'node:fs';
import {appendFile, mkdir, writeFile} from 'node:fs/promises';
import {createServer} from 'node:net';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
import {FreecivClient} from '../packages/freeciv/src/client.js';
import {FreecivServer} from '../packages/freeciv/src/server.js';
import {FreecivMatch, type View} from '../packages/freeciv/src/match.js';
import {startSession} from '../packages/freeciv/src/session.js';
import {CLAUDE_RIVAL, DEFAULT_SCENARIO, scenarioCommands, type Scenario} from '../packages/freeciv/src/scenario.js';
import {lookupCharacter} from '../src/characters.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const argv = process.argv.slice(2);
const flag = (name: string) => argv.includes(name);
const option = (name: string) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined; };
const selfTest = flag('--self-test');
const play = flag('--play');
const scenario: Scenario = {
  ...DEFAULT_SCENARIO,
  ...(option('--turns') ? {turns: Number(option('--turns'))} : {}),
  ...(option('--seed') ? {seed: Number(option('--seed'))} : {}),
  seats: option('--rival') === 'claude' ? [DEFAULT_SCENARIO.seats[0]!, CLAUDE_RIVAL] : DEFAULT_SCENARIO.seats,
};
if (selfTest) { scenario.turns = Math.min(scenario.turns, 12); scenario.turnTimeoutSeconds = 0; }

async function freePort(): Promise<number> {
  const probe = createServer();
  await new Promise<void>(done => probe.listen(0, '127.0.0.1', done));
  const {port} = probe.address() as {port: number};
  await new Promise(done => probe.close(done));
  return port;
}

const out = join(root, 'data/freeciv-sessions', option('--name') ?? new Date().toISOString().replaceAll(':', '-'));
await mkdir(out, {recursive: true});
const serverLog = createWriteStream(join(out, 'server.log'));
const server = new FreecivServer({port: await freePort(), outDir: out, onLine: line => serverLog.write(line + '\n')});
const clients = scenario.seats.map(s => new FreecivClient(s.username));
let failed = false;
try {
  await server.start();
  for (const command of scenarioCommands(scenario)) {
    const out = await server.command(command);
    // A setting the server rejects is silently left at its default (episode 13 take-002 ran with diplomacy ALL): stop instead.
    const bad = out.find(l => /No match|out of range|[Ii]nvalid|[Uu]nknown (option|command)|not allowed/.test(l));
    if (bad) throw new Error(`Server rejected "${command}": ${bad}`);
  }
  for (const c of clients) await c.connect('127.0.0.1', server.options.port);
  await Promise.all(clients.map(c => c.until(() => c.playerno >= 0 && c.nations.size > 10, 20_000)));
  scenario.seats.forEach((seat, i) => {
    const c = clients[i]!;
    const nation = [...c.nations].find(([, n]) => n.ruleName.toLowerCase() === seat.nation.toLowerCase())?.[0];
    if (nation === undefined) throw new Error(`Unknown nation ${seat.nation}`);
    c.selectNation(nation, seat.leader);
  });
  await new Promise(done => setTimeout(done, 500));
  await server.command('start', 60_000);
  await Promise.all(clients.map(c => c.until(() => c.myUnits().length > 0 && !!c.map && c.turn > 0 && !!c.research, 30_000)));
  await Promise.all(clients.map(c => c.settle(500)));
  await writeFile(join(out, 'scenario.json'), JSON.stringify(scenario, null, 2));

  const match = new FreecivMatch(clients, scenario);
  if (scenario.crown) {
    match.crown = await setupCrown(scenario.crown);
    console.log(`crown: ${JSON.stringify(match.crown)}`);
    await Promise.all(clients.map(c => c.settle(500)));
  }
  await snapshot(match, true);
  // A new turn: record the world, refresh the public scoreboard, and stop after the last turn.
  let recorded = clients[0]!.turn;
  clients[0]!.on('packet', p => {
    if (p.pid !== 127) return;
    const turn = Number(p.turn);
    if (turn <= recorded) return;
    recorded = turn;
    void snapshot(match).then(() => {
      console.log(`turn ${turn}: ${JSON.stringify(Object.fromEntries([...(match.publicCityCounts ?? [])].map(([k, v]) => [clients[0]!.players.get(k)?.name, v])))}`);
      if (turn > scenario.turns) { match.over = true; clients.forEach(c => c.emit('packet', {pid: -1})); }
    });
  });

  const session = await startSession(match, event => {
    void appendFile(join(out, 'events.jsonl'), JSON.stringify({...event, result: compact(event.result)}) + '\n');
    const lines = [event.narration && `${event.tool}: ${event.narration}`, event.reaction && `reacts: ${event.reaction}`,
      event.diary && `diary: ${event.diary}`, event.message && `-> ${event.message.to}: ${event.message.text}`].filter(Boolean);
    for (const line of lines) console.log(`[T${event.turn} ${event.leader}] ${line}`);
  });
  const configs = await Promise.all(scenario.seats.map(async (seat, i) => {
    const mcp = {command: process.execPath, args: ['--import', 'tsx', join(root, 'src/mcp/freeciv.ts')], cwd: root,
      env: {FREECIV_SESSION_URL: session.url, FREECIV_SESSION_TOKEN: session.tokens[i]!}};
    const file = join(out, `mcp-${seat.username}.json`);
    await writeFile(file, JSON.stringify({mcpServers: {'agent-world': mcp}}, null, 2), {mode: 0o600});
    return {seat, file, server: mcp};
  }));
  console.log(`Freeciv mini-war ready: ${out}`);
  for (const config of configs) console.log(`  ${config.seat.leader}: --mcp-config ${config.file}`);

  if (selfTest) await playScripted(match, configs.map(c => c.server));
  else if (play) await playModels(configs, () => match.over, seat => {
    // A player whose model stopped early keeps ending its turns, so the other can finish the game.
    const c = clients[seat]!;
    const pass = () => { if (!match.over && c.me()?.is_alive) c.phaseDone(); };
    pass();
    c.on('packet', p => { if (p.pid === 127) setTimeout(pass, 2000); });
  });
  else await new Promise<void>(done => { const t = setInterval(() => { if (match.over) { clearInterval(t); done(); } }, 1000); });
  await snapshot(match);
  await writeFile(join(out, 'result.json'), JSON.stringify(match.result(0), null, 2));
  console.log('result', JSON.stringify(match.result(0)));
  await server.command('save final').catch(() => undefined);
  await session.close();
} catch (error) {
  failed = true;
  console.log('FAIL', error instanceof Error ? error.stack : error);
} finally {
  for (const c of clients) c.close();
  await server.stop().catch(() => undefined);
  serverLog.end();
  console.log('artifacts:', out);
  process.exit(failed ? 1 : 0);
}

/** Drops the bulky parts of a result (the map) from the event log. */
function compact(result: unknown): unknown {
  if (!result || typeof result !== 'object') return result;
  const {map, legend, canBuild, canResearch, ...rest} = result as Record<string, unknown>;
  void map; void legend; void canBuild; void canResearch;
  return rest;
}

/**
 * Places the Crown: a guardian civilization (a passive AI with no other units)
 * holds one city on the land tile nearest the map centre that is at least four
 * moves from every starting position.
 */
async function setupCrown(crown: NonNullable<Scenario['crown']>): Promise<NonNullable<FreecivMatch['crown']>> {
  const map = clients[0]!.map!;
  const WATER = new Set(['Lake', 'Ocean', 'Deep Ocean', 'Inaccessible']);
  const tiles = (await server.lua('for t in whole_map_iterate() do print(string.format("@@%d|%d|%s", t.x, t.y, t.terrain:rule_name())) end'))
    .map(r => r.split('|')).map(([x, y, name]) => ({x: +x!, y: +y!, name: name!}));
  const starts = (await server.lua('for p in players_iterate() do for u in p:units_iterate() do print(string.format("@@%d|%d", u.tile.x, u.tile.y)) end end'))
    .map(r => r.split('|').map(Number));
  // Everyone must share one landmass, or the war cannot happen (a landmass-45 take stranded Ada on an island).
  const land = new Set(tiles.filter(t => !WATER.has(t.name)).map(t => t.y * map.xsize + t.x));
  const reach = new Set<number>([starts[0]![1]! * map.xsize + starts[0]![0]!]);
  for (const queue = [...reach]; queue.length;) {
    const i = queue.pop()!, x = i % map.xsize, y = Math.floor(i / map.xsize);
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
      const j = (y + dy) * map.xsize + x + dx;
      if (x + dx >= 0 && x + dx < map.xsize && land.has(j) && !reach.has(j)) { reach.add(j); queue.push(j); }
    }
  }
  if (!starts.every(([x, y]) => reach.has(y! * map.xsize + x!))) throw new Error(`Seed ${scenario.seed} does not put every civilization on one continent; pick another seed`);
  const away = (t: {x: number; y: number}) => Math.min(...starts.map(([x, y]) => Math.max(Math.abs(t.x - x!), Math.abs(t.y - y!))));
  const centre = {x: (map.xsize - 1) / 2, y: (map.ysize - 1) / 2};
  const site = tiles.filter(t => !WATER.has(t.name) && t.name !== 'Glacier' && away(t) >= 4)
    .sort((a, b) => Math.hypot(a.x - centre.x, a.y - centre.y) - Math.hypot(b.x - centre.x, b.y - centre.y))[0];
  if (!site) throw new Error('No land site for the Crown');
  const created = await server.lua(`local p = edit.create_player("${crown.guardian}", find.nation_type("${crown.guardianNation}"), "classic") print("@@" .. p.id)`);
  const guardian = Number(created[0]);
  if (!Number.isFinite(guardian)) throw new Error(`Could not create the ${crown.guardian}: ${server.lines.slice(-6).join(' | ')}`);
  // A player created mid-game as an AI never finishes its first phase and trips
  // the advisor code, so the guardian is an unconnected human instead: with
  // turnblock off nobody waits for it, and it never moves or builds anything.
  await server.command(`aitoggle ${crown.guardian}`);
  await server.lua(`for u in find.player(${guardian}):units_iterate() do edit.unit_kill(u, "editor", nil) end`);
  await server.lua(`edit.create_city(find.player(${guardian}), find.tile(${site.x}, ${site.y}), "${crown.name}")`);
  for (const type of crown.defenders) await server.lua(`edit.create_unit(find.player(${guardian}), find.tile(${site.x}, ${site.y}), find.unit_type("${type}"), 1, nil, -1)`);
  const id = Number((await server.lua(`print("@@" .. find.tile(${site.x}, ${site.y}):city().id)`))[0]);
  if (!Number.isFinite(id)) throw new Error('The Crown city was not created');
  return {id, name: crown.name, x: site.x, y: site.y, worth: crown.worth, holder: guardian};
}

/**
 * Trusted, whole-world snapshot through the server console (never shown to the
 * agents): players, cities, units and tile owners. It feeds the video and the
 * public city counts.
 */
async function snapshot(match: FreecivMatch, withTerrain = false): Promise<void> {
  const rows = await server.lua(
    'for p in players_iterate() do print(string.format("@@P|%d|%s|%d|%d|%d|%s", p.id, p.name, p:num_cities(), server.civilization_score(p), p:gold(), tostring(p.is_alive))) '
    + 'local walls = find.building_type("City Walls") '
    + 'for c in p:cities_iterate() do local ok, w = pcall(function() return walls and c:has_building(walls) end) '
    + 'print(string.format("@@C|%d|%d|%s|%d|%d|%d|%s", p.id, c.id, c.name, c.tile.x, c.tile.y, c.size, tostring(ok and w == true))) end '
    + 'for u in p:units_iterate() do print(string.format("@@U|%d|%d|%s|%d|%d", p.id, u.id, u.utype:rule_name(), u.tile.x, u.tile.y)) end end '
    + 'for t in whole_map_iterate() do local o = t.owner if o then print(string.format("@@B|%d|%d|%d", t.x, t.y, o.id)) end end');
  const turn = clients[0]!.turn;
  const players: unknown[] = [], cities: unknown[] = [], units: unknown[] = [], borders: number[][] = [];
  const counts = new Map<number, number>();
  for (const row of rows) {
    const [kind, ...f] = row.split('|');
    if (kind === 'P') { players.push({id: +f[0]!, name: f[1], cities: +f[2]!, score: +f[3]!, gold: +f[4]!, alive: f[5] === 'true'}); counts.set(+f[0]!, +f[2]!); }
    if (kind === 'C') cities.push({owner: +f[0]!, id: +f[1]!, name: f[2], x: +f[3]!, y: +f[4]!, size: +f[5]!, walls: f[6] === 'true'});
    if (kind === 'U') units.push({owner: +f[0]!, id: +f[1]!, type: f[2], x: +f[3]!, y: +f[4]!});
    if (kind === 'B') borders.push([+f[0]!, +f[1]!, +f[2]!]);
  }
  if (match.crown) {
    const crown = (cities as {id: number; owner: number}[]).find(c => c.id === match.crown!.id);
    match.crown.holder = crown?.owner;
    if (crown) counts.set(crown.owner, (counts.get(crown.owner) ?? 0) + match.crown.worth - 1);
    for (const p of players as {id: number; cities: number}[]) p.cities = counts.get(p.id) ?? 0;
  }
  match.publicCityCounts = counts;
  match.trustedScores = new Map(players.map((p: any) => [p.name as string, p.score as number]));
  // Relations between every pair of civilizations as the agents' clients see them, with the
  // client that saw each (a client that is party to a pair knows it best; see freeciv-news.ts).
  const relations = clients.flatMap(c => [...c.diplstates.values()].filter(d => d.plr1 !== d.plr2).map(d => [d.plr1, d.plr2, d.type, c.playerno]));
  const colors = Object.fromEntries([...clients[0]!.players.values()].map(p => [p.playerno, p.color]));
  await appendFile(join(out, 'timeline.jsonl'), JSON.stringify({turn, at: new Date().toISOString(), players, colors, cities, units, borders, relations, crown: match.crown}) + '\n');
  if (withTerrain) {
    const t = await server.lua('for t in whole_map_iterate() do print(string.format("@@%d|%d|%s", t.x, t.y, t.terrain:rule_name())) end');
    await writeFile(join(out, 'terrain.json'), JSON.stringify({width: clients[0]!.map!.xsize, height: clients[0]!.map!.ysize,
      tiles: t.map(r => r.split('|')).map(([x, y, name]) => [+x!, +y!, name])}));
  }
}

type Seat = {call: (name: string, args?: Record<string, unknown>) => Promise<any>; client: Client};

/** Drives every civilization through its own MCP adapter process, like a model would. */
async function playScripted(match: FreecivMatch, servers: {command: string; args: string[]; cwd: string; env: Record<string, string>}[]): Promise<void> {
  const check = (ok: unknown, what: string, detail?: unknown) => {
    console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}${detail === undefined ? '' : ' ' + JSON.stringify(detail).slice(0, 400)}`);
    if (!ok) throw new Error(what);
  };
  const seats: Seat[] = await Promise.all(servers.map(async (server, i) => {
    const client = new Client({name: `self-test-${i}`, version: '0.0.0'});
    await client.connect(new StdioClientTransport({...server, env: {...process.env as Record<string, string>, ...server.env}}));
    const call = async (name: string, args: Record<string, unknown> = {}) => {
      const result = await client.callTool({name, arguments: args}, undefined, {timeout: 170_000});
      const content = result.content as {type: string; text: string}[];
      if (result.isError) throw new Error(`${name}: ${content[0]?.text}`);
      return {...JSON.parse(content[0]!.text), mapText: content[1]?.text};
    };
    return {client, call};
  }));
  const tools = await seats[0]!.client.listTools();
  check(tools.tools.length === 14, 'adapter lists the tools', tools.tools.map(t => t.name));
  const names = scenario.seats.map(s => s.leader);

  // Turn 1: found cities, set production and research, automate explorers.
  for (const [i, seat] of seats.entries()) {
    const view: View & {mapText: string} = await seat.call('observe');
    if (i === 0) { console.log(view.mapText); console.log(JSON.stringify({you: view.you, standings: view.standings, units: view.units, canBuild: view.canBuild}, null, 1)); }
    check(view.status === 'your_turn' && view.units.length >= 4, `${names[i]} sees its units`, view.units.map(u => u.type));
    const settlers = view.units.filter(u => u.type === 'Settlers');
    const founded = await seat.call('found_city', {unit: settlers[0]!.id, name: `${names[i]}polis`, narration: 'A capital by the river.'});
    check(founded.ok, `${names[i]} founds a capital`, founded);
    const bad = await seat.call('found_city', {unit: settlers[0]!.id, name: 'Again', narration: 'Trying twice.'});
    check(!bad.ok, 'a used unit is refused', bad.error);
    const after = await seat.call('observe');
    const city = after.cities[0];
    const production = await seat.call('set_production', {city: city.id, item: 'Warriors', narration: 'Guards first.'});
    check(production.ok, 'set production', production);
    const nope = await seat.call('set_production', {city: city.id, item: 'Musketeers', narration: 'Too early.'});
    check(!nope.ok, 'unavailable production is refused', nope.error);
    const research = await seat.call('set_research', {technology: 'Monarchy', narration: 'Aiming for a crown.'});
    check(research.ok, 'research goal', research);
    for (const u of after.units.filter((x: any) => x.type === 'Explorer')) check((await seat.call('automate', {unit: u.id, mode: 'explore', narration: 'Go look.'})).ok, 'auto explore');
    for (const u of after.units.filter((x: any) => x.type === 'Workers')) check((await seat.call('automate', {unit: u.id, mode: 'work', narration: 'Farms.'})).ok, 'auto work');
    const warrior = after.units.find((x: any) => x.type === 'Warriors' || x.type === 'Phalanx');
    if (warrior) check((await seat.call('fortify', {unit: warrior.id, narration: 'Hold the walls.'})).ok, 'fortify', warrior.type);
    // Second settler walks two tiles before founding.
    const second = settlers[1];
    if (second) {
      const target = after.map ? undefined : undefined; void target;
      const legal = [[3, 0], [-3, 0], [0, 3], [0, -3], [3, 3], [-3, -3]].map(([dx, dy]) => ({x: second.x + dx!, y: second.y + dy!}));
      let moved: any;
      for (const t of legal) { moved = await seat.call('move', {unit: second.id, x: t.x, y: t.y, narration: 'Settling the frontier.'}); if (moved.ok) break; }
      check(moved.ok, 'move over known land', moved);
    }
  }
  const early = await seats[0]!.call('send_message', {to: names[1], text: 'Hello neighbour. Shall we keep the peace?'});
  check(early.ok, 'private message sent', early);

  // Play turns. Force contact on turn 3 so diplomacy and war can be tested.
  let heard = false;
  for (let turn = 0; turn < scenario.turns - 1; turn++) {
    const views = await Promise.all(seats.map(s => s.call('end_turn', {reaction: 'Another turn.', diary: 'I trust nobody.'})));
    let current = views;
    while (current.some(v => v.status === 'waiting')) current = await Promise.all(seats.map((s, i) => current[i].status === 'waiting' ? s.call('wait_for_turn') : current[i]));
    if (current.some(v => v.status === 'over')) { check(true, 'game over reached', current.map(v => v.result?.winner)); break; }
    const t = current[0].turn;
    check(current.every(v => v.turn === t), `both on turn ${t}`, current.map(v => ({cities: v.cities.length, news: v.news.slice(0, 3), inbox: v.inbox})));
    heard ||= current[1].inbox.some((m: any) => m.text.includes('keep the peace'));
    if (turn === 1) {
      check(heard, 'the rival received the private message');
      // Trusted setup for the test only: put an Ada horseman next to Bram's capital.
      const bram = clients[1]!.myCities()[0]!;
      const {x, y} = clients[1]!.tileXY(bram.tile);
      const horse = clients[0]!.myUnits().find(u => clients[0]!.unitType(u) === 'Horsemen') ?? clients[0]!.myUnits().find(u => (clients[0]!.unitTypeInfo.get(u.type)?.attack ?? 0) > 0)!;
      const spot = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1]].map(([dx, dy]) => ({x: x + dx!, y: y + dy!}))
        .find(p => { const tile = clients[1]!.tiles.get(clients[1]!.tileIndex(p.x, p.y)); return tile && !['Ocean', 'Lake', 'Deep Ocean'].includes(clients[1]!.terrains.get(tile.terrain)?.name ?? ''); })!;
      await server.lua(`edit.unit_teleport(find.unit(find.player(${clients[0]!.playerno}), ${horse.id}), find.tile(${spot.x}, ${spot.y}))`);
      await clients[0]!.settle();
      const obs = await seats[0]!.call('observe');
      const rel = obs.diplomacy.find((d: any) => d.with === names[1]);
      check(rel && rel.state !== 'no-contact', 'contact after meeting', obs.diplomacy);
      const treaty = await seats[0]!.call('propose_treaty', {to: names[1], clauses: [{type: 'embassy_exchange'}], narration: 'Let us exchange embassies.'});
      check(treaty.ok, 'treaty proposed', treaty);
      const rv = await seats[1]!.call('observe');
      const pending = rv.diplomacy.find((d: any) => d.with === names[0])?.proposal;
      check(pending, 'the rival sees the proposal', rv.diplomacy);
      const signed = await seats[1]!.call('respond_treaty', {from: names[0], accept: true, narration: 'Fine, embassies.'});
      check(signed.ok, 'treaty accepted', signed);
      const withEmbassy = await seats[0]!.call('observe');
      check(withEmbassy.standings.find((s: any) => s.name === names[1])?.embassy, 'embassy reveals score and gold', withEmbassy.standings);
      const state = withEmbassy.diplomacy.find((d: any) => d.with === names[1]).state;
      if (state !== 'war') {
        const war = await seats[0]!.call('declare_war', {on: names[1], narration: 'Nothing personal.'});
        check(war.ok, 'declare war', war);
        let s2 = (await seats[0]!.call('observe')).diplomacy.find((d: any) => d.with === names[1]).state;
        if (s2 !== 'war') { const again = await seats[0]!.call('declare_war', {on: names[1], narration: 'Really war.'}); check(again.ok, 'declare war again', again); }
        s2 = (await seats[0]!.call('observe')).diplomacy.find((d: any) => d.with === names[1]).state;
        check(s2 === 'war', 'at war', s2);
      }
      const attack = await seats[0]!.call('attack', {unit: horse.id, x, y, narration: 'Charge!'});
      check(attack.ok || /lost|refused|did not/.test(attack.error ?? ''), 'attack resolves', attack);
      console.log('attack:', JSON.stringify(attack), JSON.stringify(clients[0]!.chat.slice(-4)), JSON.stringify(clients[0]!.units.get(horse.id)), x, y);
      const peace = await seats[1]!.call('propose_treaty', {to: names[0], clauses: [{type: 'ceasefire'}], narration: 'Please stop.'});
      check(peace.ok, 'ceasefire offered', peace);
    }
  }
  const finals = await Promise.all(seats.map(s => s.call('observe')));
  console.log('final standings', JSON.stringify(finals[0].standings));
  await Promise.all(seats.map(s => s.client.close()));
  match.over = true;
}

function goal(seat: number): string {
  const me = scenario.seats[seat]!;
  const rival = scenario.seats[1 - seat]!;
  const character = lookupCharacter(me.character);
  return `You are ${me.leader}, leader of the ${me.nation} civilization, in a live game of Freeciv recorded for a show. `
    + `${character.voice.replace(/^On screen you are [^.]*\.\s*/, '')}\n\n`
    + `Four civilizations share one small continent: you, ${rival.leader} (another AI agent, who plays just like you, with its own tools), and two computer-controlled civilizations. `
    + `The game lasts ${scenario.turns} turns. When it ends, the civilization with the MOST CITIES wins (ties go to the higher game score). There is only one winner: `
    + `an alliance can help you, but only one of you can win. Captured cities count, and a civilization that loses all its cities is out.\n\n`
    + (scenario.crown ? `In the middle of the continent stands ${scenario.crown.name}, an old city held by the ${scenario.crown.guardian}, a small civilization that only defends. `
      + `Whoever holds ${scenario.crown.name} when the game ends counts it as ${scenario.crown.worth} cities. It is guarded; taking it needs an army (archers, legions, catapults or many horsemen), `
      + `and holding it means defending it. Its position is in observe under "crown".\n\n` : '')
    + `Use only the agent-world tools; do not run commands or read files. Each turn: call observe (or read the view end_turn returned), give your cities production, `
    + `move and fight with your units, talk to the other leaders with send_message and propose_treaty if you want, then call end_turn. `
    + `Settlers found new cities (found_city), but free land is scarce; cities need defending.You start at peace with nobody and know nobody: `
    + `you meet other civilizations when your units come near theirs, and first contact starts at WAR until someone agrees a ceasefire. Other leaders read your messages; you may negotiate, promise, bluff or betray. `
    + `Treaty proposals to you show up under diplomacy; answer them with respond_treaty. `
    + (scenario.diplomacy === 'NOMIXED' ? `The two computer civilizations make treaties only with each other: with you and ${rival.leader} they stay at war, so expect them to attack. `
      + `Treaties are possible only between you and ${rival.leader}.` : '')
    + `\n\n`
    + `This is a show, and your lines are read aloud by a voice actor. Give every action a narration line for the viewers: one or two full spoken sentences `
    + `(about 12 to 25 words) saying what you are doing and why, in your own voice, never shorthand like "Offer checked." `
    + `At every end_turn give a reaction to the turn (one or two full sentences), and often a diary line: your private aside to the viewers only, which the other leaders never see `
    + `(what you really think of them and what you are scheming). Talk about the computer players too when they matter to you. Keep messages to other leaders in character too. Be decisive and keep your thinking brief; `
    + `do not re-read the map every action. Play all ${scenario.turns} turns: keep calling end_turn / wait_for_turn until the status is "over", then say one closing line and stop.`;
}

/** Launches one model per civilization, each restricted to its own MCP adapter, and waits for both to exit. */
async function playModels(seats: {seat: {family: string; username: string}; file: string; server: {command: string; args: string[]; cwd: string; env: Record<string, string>}}[],
  isOver: () => boolean, autopilot: (seat: number) => void): Promise<void> {
  const toml = (value: unknown) => JSON.stringify(value);
  const models = [option('--model') ?? 'claude-opus-5-5', option('--rival-model') ?? 'claude-sonnet-5-5'];
  const launch = (i: number) => {
    const s = seats[i]!;
    if (s.seat.family === 'codex') {
      return {command: 'codex', args: ['exec', '--skip-git-repo-check', '--ephemeral', '--ignore-user-config', '-s', 'read-only', '--json',
        '-c', `mcp_servers.agent-world.command=${toml(s.server.command)}`, '-c', `mcp_servers.agent-world.args=${toml(s.server.args)}`,
        '-c', `mcp_servers.agent-world.cwd=${toml(s.server.cwd)}`,
        '-c', `mcp_servers.agent-world.env={${Object.entries(s.server.env).map(([k, v]) => `${k}=${toml(v)}`).join(',')}}`,
        '-c', 'mcp_servers.agent-world.tool_timeout_sec=170', '-c', 'mcp_servers.agent-world.default_tools_approval_mode="approve"', '-']};
    }
    return {command: 'claude', args: ['--setting-sources', '', '--settings', '{"disableAllHooks":true,"autoMemoryEnabled":false,"claudeMdExcludes":["**"]}',
      '--disable-slash-commands', '--strict-mcp-config', '--print', '--no-session-persistence', '--permission-mode', 'dontAsk', '--tools', '',
      '--mcp-config', s.file, '--allowedTools', 'mcp__agent-world__*', '--output-format', 'stream-json', '--verbose',
      '--model', models[i]!, '--max-budget-usd', option('--budget') ?? '40']};
  };
  // Which model played which leader, for the video's cast card.
  await writeFile(join(out, 'models.json'), JSON.stringify(Object.fromEntries(seats.map((s, i) => [scenario.seats[i]!.leader,
    s.seat.family === 'codex' ? 'Codex' : models[i]!]))));
  const children: ChildProcess[] = [];
  const exits = await Promise.all(seats.map(async (s, i) => {
    const cwd = join(out, s.seat.username);
    await mkdir(cwd, {recursive: true});
    const {command, args} = launch(i);
    const child = spawn(command, args, {cwd, stdio: ['pipe', 'pipe', 'pipe'], env: {...process.env, MCP_TOOL_TIMEOUT: '170000'}});
    children.push(child);
    child.stdin!.end(goal(i));
    child.stdout!.pipe(createWriteStream(join(out, `${s.seat.username}.transcript.jsonl`)));
    child.stderr!.pipe(createWriteStream(join(out, `${s.seat.username}.stderr.log`)));
    const code = await new Promise<number | null>((done, fail) => { child.once('error', fail); child.once('close', done); });
    console.log(`${s.seat.username} exited ${code} (game ${isOver() ? 'over' : 'NOT over'})`);
    if (!isOver()) autopilot(i);
    return code;
  }));
  if (!isOver()) console.log(`models stopped before the game ended (exit codes ${exits.join(', ')})`);
}
