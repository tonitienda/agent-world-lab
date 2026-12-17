// Rival Lines: Ada (Claude) and Bram (Codex) run rival transport companies in one OpenTTD world
// for one game year, in simultaneous turns of 15 days. Highest net worth on day 360 wins.
//
//   npm run openttd:rivals -- --self-test          scripted players through the real MCP adapters
//   npm run openttd:rivals                         Ada (claude) vs Bram (codex)
//   npm run openttd:rivals -- --players claude,claude --days 90
//
// Flags: --players a,b (claude | codex | idle), --claude-model id, --codex-model id, --budget usd (per
// Claude player), --days n, --seed n, --turn-timeout seconds, --out dir.
// Writes checkpoints.jsonl (one line per saved checkpoint), events.jsonl, result.json, transcripts
// and frame-NNNN.sav saves into the output folder; render them with openttd-rivals-shots.ts.
import {spawn, type ChildProcess} from 'node:child_process';
import {appendFileSync, createWriteStream, mkdirSync, writeFileSync} from 'node:fs';
import {createServer} from 'node:http';
import {randomBytes} from 'node:crypto';
import {join, resolve} from 'node:path';
import {parseArgs} from 'node:util';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
import {OpenTTDRuntime} from '../packages/openttd/src/runtime.js';
import {defaultRivalsSpec, RivalsMatch, rivalsTools, type Seat} from '../packages/openttd/src/rivals-session.js';
import {characterBrief, lookupCharacter} from '../src/characters.js';

const root = resolve(import.meta.dirname, '..');
const {values: flags} = parseArgs({options: {
  players: {type: 'string', default: 'claude,codex'},
  'self-test': {type: 'boolean', default: false},
  'claude-model': {type: 'string', default: process.env.RIVALS_CLAUDE_MODEL ?? 'claude-opus-5-5'},
  'codex-model': {type: 'string'},
  budget: {type: 'string', default: '25'},
  days: {type: 'string', default: String(defaultRivalsSpec.days)},
  seed: {type: 'string', default: '6'},
  'turn-timeout': {type: 'string', default: String(defaultRivalsSpec.turnTimeoutMs / 1000)},
  out: {type: 'string'},
}});
const players = flags['self-test'] ? ['self', 'self'] : flags.players!.split(',').map(p => p.trim());
if (players.length !== 2) throw new Error('--players needs two entries: west (Ada) and east (Bram)');
const CAST = [lookupCharacter('ada'), lookupCharacter('bram')];
const label = (p: string) => p === 'claude' ? flags['claude-model']! : p === 'codex' ? flags['codex-model'] ?? 'codex' : p;
const seats: Seat[] = [
  {name: 'Ada', company: 0, side: 'west', label: label(players[0]), companyName: 'Ada Transport', president: 'Ada'},
  {name: 'Bram', company: 1, side: 'east', label: label(players[1]), companyName: 'Bram Freight', president: 'Bram'},
];
const out = resolve(flags.out ?? join(root, 'data/openttd-rivals', new Date().toISOString().replace(/[:.]/g, '-')));
mkdirSync(out, {recursive: true});
const spec = {...defaultRivalsSpec, days: Number(flags.days), turnTimeoutMs: Number(flags['turn-timeout']) * 1000};
const world = new OpenTTDRuntime(root, out, {mapSize: 128, seed: Number(flags.seed), gameScript: 'Terrarium Rivals', companies: 2, towns: 0,
  goalFile: 'scripts/openttd-rivals.ts'});
const match = new RivalsMatch(world, seats, spec);

function goal(seat: number): string {
  const me = seats[seat], rival = seats[1 - seat], f = match.fixture;
  const p = (x: {position: {x: number; y: number}}) => `(${x.position.x}, ${x.position.y})`;
  return [
    `You are ${me.name}, president of ${me.companyName}, playing OpenTTD (a transport tycoon game) live for a recorded show. ` +
    `Your rival ${rival.name} runs ${rival.companyName} in the same world. Use only the agent-world tools; do not run commands or read files.`,
    `## The race\n\nOne game year: ${spec.days} days in ${match.turns} turns of ${spec.turnDays} days. Both companies act at the same time while the game is paused, ` +
    `then each calls end_turn and the game runs for ${spec.turnDays} days. The company with the higher **net worth** on day ${spec.days} wins. ` +
    `Net worth = cash − loan + the current value of your vehicles. Track, roads and stations are spent money: they only pay back through cargo income. ` +
    `You start with a ${spec.loan.toLocaleString('en-US')} loan, all of it as cash. At most ${spec.maxVehicles} vehicles and ${spec.maxActions} building/vehicle actions for the year.`,
    `## The world (x grows to the ${seat === 0 ? 'east, away from your side' : 'east, toward your side'}; y grows to the south)\n\n` +
    `- Your side is the ${me.side}; your headquarters is at (${f.hq[me.company].x}, ${f.hq[me.company].y}). ${rival.name}'s side is the ${rival.side}.\n` +
    `- Contested, on the centre line: the coal mine at ${p(f.mine)} (busy: several hundred tonnes a month), the power station at ${p(f.power)} which accepts coal, ` +
    `the sawmill at ${p(f.sawmill)} which turns delivered wood into goods, and the city of ${f.other_towns[0]?.name ?? 'the centre'} at (${f.other_towns[0]?.position.x}, ${f.other_towns[0]?.position.y}) which accepts goods and makes many passengers.\n` +
    `- Your own: the forest at ${p(f.forests[me.company])} and the town of ${f.towns[me.company].name} at ${p(f.towns[me.company])}. ${rival.name} has the mirror-image forest and town.\n` +
    `- When both companies serve the same industry, the game splits its cargo by station rating: frequent pickups, fast new vehicles and short waits win the bigger share. ` +
    `You can see everything your rival builds, and you may build anywhere, but you can't use or demolish their track, stations or vehicles.`,
    `## Building\n\n` +
    `- Trains carry far more than trucks over long distances. A rail station (axis x or y, up to 2 platforms × 6 tiles) must touch the industry's catchment ` +
    `(find_station_sites with station "rail"). Lay track with build_rail from the tile just beyond a platform end, through waypoints, to the other station's end tile. ` +
    `A train depot needs a short build_rail from the depot tile through its front tile onto the line. Buy a train (locomotive + wagons), add orders (full_load at the pickup), then start it.\n` +
    `- One train on one single track is safe. Two trains on the same single track with no way to pass will collide and be destroyed; give each extra train its own track or a separate line.\n` +
    `- Road vehicles share roads safely. Truck and bus stops need an adjacent road tile to face; depots too.\n` +
    `- Use map to check the ground before building; failed builds cost an action. Check results: a vehicle that stays at its station or depot has a broken route.`,
    `## How to play\n\nEach turn: look (observe, map), act, then call end_turn. end_turn returns what happened during the ${spec.turnDays} days. ` +
    `Keep calling end_turn turn after turn until the result says status "over" — even when you have nothing to build, end the turn so time moves. ` +
    `Keep your thinking short: if you take longer than ${Math.round(spec.turnTimeoutMs / 60000)} minutes after your rival ends a turn, the game moves on without you. ` +
    `When the year is over, say one closing line and stop.`,
    `## For the audience\n\nGive important actions a short "say" line: your plan, a first delivery, a setback, a reaction to ${rival.name}. ` +
    `Two sentences at most, no coordinates or long numbers. You may trash-talk or negotiate with message_rival; the audience sees those messages too.`,
    characterBrief(CAST[seat]),
  ].join('\n\n');
}

type Server = {command: string; args: string[]; cwd: string; env: Record<string, string>};

const tokens = seats.map(() => randomBytes(24).toString('hex'));
const http = createServer((request, response) => {
  const seat = tokens.findIndex(t => request.headers.authorization === `Bearer ${t}`);
  if (request.method !== 'POST' || seat < 0) { response.writeHead(403).end(); return; }
  const chunks: Buffer[] = [];
  request.on('data', c => chunks.push(c));
  request.on('end', async () => {
    let result: any;
    let tool = '?', args: any;
    try {
      ({tool, args} = JSON.parse(Buffer.concat(chunks).toString('utf8')));
      result = await match.call(seat, tool, args);
    } catch (error) { result = {ok: false, error: (error as Error).message}; }
    appendFileSync(join(out, 'calls.jsonl'), JSON.stringify({at: new Date().toISOString(), seat: seats[seat].name, tool, args,
      ok: result?.ok !== false, error: result?.error}) + '\n');
    if (args?.say) console.log(`[${seats[seat].name}] ${tool}: ${args.say}`);
    if (tool === 'message_rival') console.log(`[${seats[seat].name} → rival] ${args.text}`);
    if (tool === 'end_turn' && seat === 0) console.log(`  day ${match.day}: ${JSON.stringify(result?.standings ?? '')}`);
    response.writeHead(200, {'content-type': 'application/json'}).end(JSON.stringify(result));
  });
});
http.requestTimeout = 0;
await new Promise<void>(done => http.listen(0, '127.0.0.1', done));
const port = (http.address() as {port: number}).port;
const servers: Server[] = tokens.map(token => ({command: process.execPath, args: ['--import', 'tsx', join(root, 'src/mcp/openttd-rivals.ts')], cwd: root,
  env: {RIVALS_SESSION_URL: `http://127.0.0.1:${port}`, RIVALS_SESSION_TOKEN: token}}));

const startedAt = Date.now();
try {
  await match.start();
  console.log(`Rival Lines: ${out}`);
  for (const seat of [0, 1]) writeFileSync(join(out, `goal-${seats[seat].name.toLowerCase()}.md`), goal(seat));
  if (flags['self-test']) await playScripted();
  else await playModels();
  if (!match.over) { console.log('Players stopped before the end of the year; their companies run on to day ' + spec.days); await match.finish(); }
  const result = match.result();
  writeFileSync(join(out, 'summary.json'), JSON.stringify({players, seats, result, wallSeconds: Math.round((Date.now() - startedAt) / 1000)}, null, 2) + '\n');
  console.log(`${result.winner ?? 'Nobody'} wins: ${result.companies.map(c => `${c.seat} ${c.net_worth.toLocaleString('en-US')}`).join(' vs ')} (${Math.round((Date.now() - startedAt) / 60000)} min)`);
} finally {
  http.closeAllConnections();
  http.close();
  await world.close();
}
process.exit(0);

async function connect(seat: number) {
  const client = new Client({name: 'rivals-self-test', version: '0.1.0'});
  await client.connect(new StdioClientTransport({...servers[seat], env: {...process.env, ...servers[seat].env} as Record<string, string>}));
  return {client, call: async (name: string, args: Record<string, unknown> = {}) => {
    const r = await client.callTool({name, arguments: args}, undefined, {timeout: 590_000});
    return JSON.parse((r.content as {text: string}[])[0].text);
  }};
}

/** Scripted players drive both companies through real MCP adapter processes: tests the whole path a model uses. */
async function playScripted() {
  const check = (ok: unknown, what: string, detail?: unknown) => {
    console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}${detail === undefined ? '' : ' ' + JSON.stringify(detail).slice(0, 400)}`);
    if (!ok) throw new Error(what);
  };
  const [ada, bram] = await Promise.all([connect(0), connect(1)]);
  check((await ada.client.listTools()).tools.length === Object.keys(rivalsTools).length, 'adapter lists every tool');
  const f = match.fixture, mine = f.mine.position, power = f.power.position;
  const view = await ada.call('observe');
  check(view.you.balance === spec.loan - 60 || view.you.balance > spec.loan - 1000, 'Ada starts with the loan as cash', view.you.balance);
  check((await bram.call('demolish', {x: f.hq[0].x, y: f.hq[0].y})).ok === false, 'Bram cannot demolish Ada\'s headquarters');

  // Ada: a coal railway on the west side of the mine.
  const ax = mine.x - 3;
  const r1 = await ada.call('build_rail_station', {x: ax, y: mine.y - 3, axis: 'y', platforms: 1, length: 4, say: 'A coal railway. Go big or go home.'});
  check(r1.ok, 'Ada builds a pickup rail station', r1);
  check((await ada.call('build_rail_station', {x: ax, y: power.y - 3, axis: 'y', platforms: 1, length: 4})).ok, 'Ada builds a drop rail station');
  const line = await ada.call('build_rail', {points: [{x: ax, y: mine.y}, {x: ax, y: power.y - 3}]});
  check(line.ok && line.built_tiles > 40, 'Ada lays the main line', line);
  check((await ada.call('build_rail_depot', {x: ax - 1, y: mine.y + 10, front_x: ax, front_y: mine.y + 10})).ok, 'Ada builds a train depot');
  check((await ada.call('build_rail', {points: [{x: ax - 1, y: mine.y + 10}, {x: ax, y: mine.y + 10}, {x: ax, y: mine.y + 11}]})).ok, 'Ada joins the depot to the line');
  const rail = await ada.call('list_engines', {kind: 'rail', cargo: 'coal'});
  const loco = rail.engines.filter((e: any) => e.role === 'locomotive').sort((a: any, b: any) => b.speed_kmh - a.speed_kmh)[0];
  const wagon = rail.engines.find((e: any) => e.role === 'wagon');
  const train = await ada.call('buy_train', {depot_x: ax - 1, depot_y: mine.y + 10, locomotive: loco.engine, wagon: wagon.engine, wagons: 5});
  check(train.ok !== false && train.vehicle !== undefined, 'Ada buys a train', train);
  await ada.call('add_order', {vehicle: train.vehicle, x: ax, y: mine.y - 2, full_load: true});
  await ada.call('add_order', {vehicle: train.vehicle, x: ax, y: power.y - 2});
  check((await ada.call('start_stop_vehicle', {vehicle: train.vehicle})).ok, 'Ada starts the train');

  // Bram: coal trucks on the east side.
  const bx = mine.x + 6;
  check((await bram.call('build_road', {points: [{x: bx, y: mine.y + 1}, {x: bx, y: power.y + 1}], say: 'Trucks. Cheap, quick, and already rolling.'})).ok, 'Bram builds a road');
  check((await bram.call('build_road_stop', {x: bx - 1, y: mine.y + 1, front_x: bx, front_y: mine.y + 1, kind: 'truck'})).ok, 'Bram builds a mine truck stop');
  check((await bram.call('build_road_stop', {x: bx - 1, y: power.y + 1, front_x: bx, front_y: power.y + 1, kind: 'truck'})).ok, 'Bram builds a power truck stop');
  check((await bram.call('build_road_depot', {x: bx + 1, y: mine.y + 20, front_x: bx, front_y: mine.y + 20})).ok, 'Bram builds a depot');
  const truck = (await bram.call('list_engines', {kind: 'road', cargo: 'coal'})).engines[0];
  for (let i = 0; i < 6; i++) {
    const v = await bram.call('buy_road_vehicle', {depot_x: bx + 1, depot_y: mine.y + 20, engine: truck.engine});
    await bram.call('add_order', {vehicle: v.vehicle, x: bx - 1, y: mine.y + 1, full_load: true});
    await bram.call('add_order', {vehicle: v.vehicle, x: bx - 1, y: power.y + 1});
    await bram.call('start_stop_vehicle', {vehicle: v.vehicle});
  }
  await ada.call('message_rival', {text: 'Enjoy the trucks, Bram.'});
  const report = await bram.call('observe');
  check(report.messages_from_rival?.[0] === 'Enjoy the trucks, Bram.', 'rival messages are delivered', report.messages_from_rival);
  check((await ada.call('vehicle_info', {vehicle: report.you.vehicles_list[0].vehicle})).ok === false, 'Ada cannot inspect Bram\'s trucks');

  let turns = 0;
  while (true) {
    const [a, b] = await Promise.all([ada.call('end_turn'), bram.call('end_turn')]);
    turns++;
    if (turns === 1) check(a.clock.day === spec.turnDays && b.clock.day === spec.turnDays, 'both players see the same clock after a turn', a.clock);
    if (a.status === 'over') {
      check(a.result.winner === b.result.winner, 'both players see the same result', a.result.winner);
      break;
    }
  }
  const r = match.result();
  if (spec.days >= 90) check(r.companies.every(c => c.delivered.coal > 0), 'both companies delivered coal', r.companies.map(c => c.delivered));
  await Promise.all([ada.client.close(), bram.client.close()]);
}

/** Launches one model per seat, each restricted to its own MCP adapter, and waits for both. */
async function playModels() {
  const toml = (value: unknown) => JSON.stringify(value);
  const children: ChildProcess[] = [];
  await Promise.all(players.map(async (player, seat) => {
    if (player === 'idle') { match.leave(seat); return; }
    const name = seats[seat].name.toLowerCase();
    const cwd = join(out, name);
    mkdirSync(cwd, {recursive: true});
    const server = servers[seat];
    let command: string, args: string[];
    if (player === 'claude') {
      const config = join(out, `mcp-${name}.json`);
      writeFileSync(config, JSON.stringify({mcpServers: {'agent-world': server}}, null, 2), {mode: 0o600});
      command = 'claude';
      args = ['--restricted', '--setting-sources', '', '--settings', '{"disableAllHooks":true,"autoMemoryEnabled":false,"claudeMdExcludes":["**"]}',
        '--disable-slash-commands', '--no-chrome', '--strict-mcp-config', '--print', '--no-session-persistence', '--permission-mode', 'dontAsk', '--tools', '',
        '--mcp-config', config, '--allowedTools', 'mcp__agent-world__*', '--output-format', 'stream-json', '--verbose',
        '--model', flags['claude-model']!, '--max-budget-usd', flags.budget!];
    } else if (player === 'codex') {
      command = 'codex';
      args = ['exec', '--skip-git-repo-check', '--ephemeral', '--ignore-user-config', '-s', 'read-only', '--json',
        ...(flags['codex-model'] ? ['-m', flags['codex-model']] : []),
        '-c', `mcp_servers.agent-world.command=${toml(server.command)}`,
        '-c', `mcp_servers.agent-world.args=${toml(server.args)}`,
        '-c', `mcp_servers.agent-world.cwd=${toml(server.cwd)}`,
        '-c', `mcp_servers.agent-world.env={${Object.entries(server.env).map(([k, v]) => `${k}=${toml(v)}`).join(',')}}`,
        '-c', 'mcp_servers.agent-world.tool_timeout_sec=600',
        '-c', 'mcp_servers.agent-world.default_tools_approval_mode="approve"', '-'];
    } else throw new Error(`Unknown player ${player}`);
    const prompt = goal(seat);
    const child = spawn(command, args, {cwd, stdio: ['pipe', 'pipe', 'pipe'], env: {...process.env, MCP_TOOL_TIMEOUT: '600000'}});
    children.push(child);
    child.stdin!.end(prompt);
    child.stdout!.pipe(createWriteStream(join(out, `${name}.transcript.jsonl`)));
    child.stderr!.pipe(createWriteStream(join(out, `${name}.stderr.log`)));
    const code = await new Promise<number | null>((done, fail) => { child.once('error', fail); child.once('close', done); });
    console.log(`${seats[seat].name} (${player}) exited ${code} on day ${match.day}; year ${match.over ? 'over' : 'NOT over'}`);
    match.leave(seat);
  }));
}
