// Starts a 0 A.D. battle and a local session that one MCP adapter per commander
// plays through.
//
//   npm run zeroad:session                    wait for agents to connect and play
//   npm run zeroad:session -- --self-test     scripted rounds through real MCP clients
//   npm run zeroad:session -- --play          launch the agents (Claude vs Codex) and let them play
//   add --rival claude to seat a second Claude character (Juno) instead of Codex
//   add --seed N / --time-limit S / --round S to override the scenario
//
// Needs 0 A.D. 0.0.26 (Alpha 26). ZEROAD_BIN overrides the game binary; ZEROAD_RUN_AS=<user>
// runs it as that user (pyrogenesis refuses to run as root, as in the cloud sandbox).
// Output: data/zeroad-sessions/<name>/ with events.jsonl (every tool call with its narration,
// reaction, diary and messages), timeline.jsonl (trusted snapshot every game second for the video),
// scenario.json, result.json, the replay (replay/commands.txt) and the game log.
import {spawn, type ChildProcess} from 'node:child_process';
import {cpSync, createWriteStream} from 'node:fs';
import {appendFile, mkdir, writeFile} from 'node:fs/promises';
import {createServer} from 'node:net';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
import {ZeroAD, installMod, replayDirs} from '../packages/zeroad/src/game.js';
import {Battle} from '../packages/zeroad/src/battle.js';
import {startSession} from '../packages/zeroad/src/session.js';
import {DEFAULT_SCENARIO, JUNO, gameAttributes, type Scenario} from '../packages/zeroad/src/scenario.js';
import {lookupCharacter} from '../src/characters.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const argv = process.argv.slice(2);
const flag = (name: string) => argv.includes(name);
const option = (name: string) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined; };
const selfTest = flag('--self-test');
const play = flag('--play');
const scenario: Scenario = {
  ...DEFAULT_SCENARIO,
  ...(option('--seed') ? {seed: Number(option('--seed'))} : {}),
  ...(option('--time-limit') ? {timeLimit: Number(option('--time-limit'))} : {}),
  ...(option('--round') ? {roundSeconds: Number(option('--round'))} : {}),
  seats: option('--rival') === 'claude' ? [DEFAULT_SCENARIO.seats[0]!, JUNO] : DEFAULT_SCENARIO.seats,
};
if (selfTest) { scenario.timeLimit = Math.min(scenario.timeLimit, 120); scenario.roundTimeoutSeconds = 0; }

async function freePort(): Promise<number> {
  const probe = createServer();
  await new Promise<void>(done => probe.listen(0, '127.0.0.1', done));
  const {port} = probe.address() as {port: number};
  await new Promise(done => probe.close(done));
  return port;
}

const out = join(root, 'data/zeroad-sessions', option('--name') ?? new Date().toISOString().replaceAll(':', '-'));
await mkdir(out, {recursive: true});
const runAs = process.env.ZEROAD_RUN_AS || undefined;
const gameLog = createWriteStream(join(out, 'game.log'));
installMod(runAs);
const before = new Set(replayDirs(runAs));
const game = new ZeroAD({port: await freePort(), runAs, onLine: line => gameLog.write(line + '\n')});
let failed = false;
try {
  await game.start();
  const attributes = gameAttributes(scenario);
  await writeFile(join(out, 'scenario.json'), JSON.stringify({scenario, attributes}, null, 2));
  const start = await game.reset(attributes);
  await writeFile(join(out, 'map.json'), JSON.stringify({mapSize: start.mapSize,
    trees: Object.values(start.entities).filter(e => e.owner === 0 && e.template.includes('tree')).map(e => [Math.round(e.position[0]), Math.round(e.position[1])])}));
  const battle = new Battle(game, scenario);
  battle.onSnapshot = s => { void appendFile(join(out, 'timeline.jsonl'), JSON.stringify(compactSnapshot(s)) + '\n'); };
  battle.onRound = (round, s) => {
    const alive = (p: number) => s.units.filter(u => u.owner === p).length;
    console.log(`round ${round} done at ${Math.round(s.time / 1000)} s: ${scenario.seats.map((seat, i) => `${seat.leader} ${alive(i + 1)}`).join(', ')}; temple ${s.temple.owner} ${JSON.stringify(s.temple.capture.map(Math.round))}`);
    void appendFile(join(out, 'rounds.jsonl'), JSON.stringify({round, time: s.time, news: battle.news.filter(n => n.time > s.time - scenario.roundSeconds * 1000 - 1)}) + '\n');
  };
  await battle.loadTrainable();
  await battle.init(start);

  const session = await startSession(battle, event => {
    void appendFile(join(out, 'events.jsonl'), JSON.stringify({...event, result: compact(event.result)}) + '\n');
    const lines = [event.narration && `${event.tool}: ${event.narration}`, event.reaction && `reacts: ${event.reaction}`,
      event.diary && `diary: ${event.diary}`, event.message && `-> ${event.message}`].filter(Boolean);
    for (const line of lines) console.log(`[R${event.round} ${event.leader}] ${line}`);
  });
  const configs = await Promise.all(scenario.seats.map(async (seat, i) => {
    const mcp = {command: process.execPath, args: ['--import', 'tsx', join(root, 'src/mcp/zeroad.ts')], cwd: root,
      env: {ZEROAD_SESSION_URL: session.url, ZEROAD_SESSION_TOKEN: session.tokens[i]!}};
    const file = join(out, `mcp-${seat.username}.json`);
    await writeFile(file, JSON.stringify({mcpServers: {'agent-world': mcp}}, null, 2), {mode: 0o600});
    return {seat, file, server: mcp};
  }));
  console.log(`0 A.D. battle ready: ${out}`);
  for (const config of configs) console.log(`  ${config.seat.leader}: --mcp-config ${config.file}`);

  if (selfTest) await playScripted(battle, configs.map(c => c.server));
  else if (play) await playModels(configs, () => battle.over, seat => {
    // A commander whose model stopped early keeps ending rounds, so the battle can finish.
    const loop = async () => { while (!battle.over) await battle.endRound(seat); };
    void loop();
  });
  else await new Promise<void>(done => { const t = setInterval(() => { if (battle.over) { clearInterval(t); done(); } }, 1000); });
  await writeFile(join(out, 'result.json'), JSON.stringify(battle.result(), null, 2));
  console.log('result', JSON.stringify(battle.result()));
  await session.close();
} catch (error) {
  failed = true;
  console.log('FAIL', error instanceof Error ? error.stack : error);
} finally {
  await game.stop().catch(() => undefined);
  gameLog.end();
  // The replay this game wrote: the newest folder that was not there before.
  const replay = replayDirs(runAs).filter(d => !before.has(d)).pop();
  if (replay) { cpSync(replay, join(out, 'replay'), {recursive: true}); console.log('replay:', replay); }
  else console.log('no replay found');
  console.log('artifacts:', out);
  process.exit(failed ? 1 : 0);
}

/** Small per-second snapshot for the video: positions rounded, no state strings. */
function compactSnapshot(s: Battle['snapshot']): unknown {
  return {time: s.time, winner: s.winner, reason: s.reason,
    temple: {owner: s.temple.owner, capture: s.temple.capture.map(Math.round), max: s.temple.max, x: s.temple.x, z: s.temple.z},
    players: Object.fromEntries(Object.entries(s.players).map(([p, v]) => [p, {resources: v.resources, pop: v.pop, base: v.base && {x: Math.round(v.base.x), z: Math.round(v.base.z), hp: Math.round(v.base.hp), queue: v.base.queue}}])),
    units: s.units.map(u => [u.id, u.owner, u.kind, Math.round(u.x), Math.round(u.z), Math.round(u.hp), Math.round(u.maxHp), /COMBAT/.test(u.state) ? 1 : 0])};
}

/** Drops the bulky parts of a result (the map) from the event log. */
function compact(result: unknown): unknown {
  if (!result || typeof result !== 'object') return result;
  const {map, legend, ...rest} = result as Record<string, unknown>;
  void map; void legend;
  return rest;
}

type SeatClient = {call: (name: string, args?: Record<string, unknown>) => Promise<any>; client: Client};

/** Drives both armies through their own MCP adapter processes, like a model would. */
async function playScripted(battle: Battle, servers: {command: string; args: string[]; cwd: string; env: Record<string, string>}[]): Promise<void> {
  const check = (ok: unknown, what: string, detail?: unknown) => {
    console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}${detail === undefined ? '' : ' ' + JSON.stringify(detail).slice(0, 400)}`);
    if (!ok) throw new Error(what);
  };
  const seats: SeatClient[] = await Promise.all(servers.map(async (server, i) => {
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
  check(tools.tools.length === 8, 'adapter lists the tools', tools.tools.map(t => t.name));
  const first = await seats[0]!.call('observe');
  console.log(first.mapText);
  console.log(JSON.stringify({your_squads: first.your_squads, enemy_groups: first.enemy_groups, camp: first.camp, temple: first.temple}, null, 1));
  check(first.your_squads.length === 5, 'five starting squads', first.your_squads.map((s: any) => `${s.squad} ${s.units}`));
  check(first.enemy_groups.length >= 1, 'enemy army visible');

  // Round 1: Ada sends skirmishers and swords to the temple, cavalry around a flank; Juno/Bram charges the temple.
  const bad = await seats[0]!.call('give_orders', {orders: [{squad: 'nobody', action: 'move', target: 'temple'}], narration: 'Testing a squad that does not exist.'});
  check(!bad.ok, 'unknown squad refused', bad.results);
  const split = await seats[0]!.call('split_squad', {squad: 'horse', count: 4, new_name: 'flankers', narration: 'Four riders peel off for the flank.'});
  check(split.ok, 'split squad', split);
  const a = await seats[0]!.call('give_orders', {orders: [
    {squad: 'swords', action: 'capture_temple'}, {squad: 'javelins', action: 'attack_move', target: 'temple_north'},
    {squad: 'spears', action: 'formation', formation: 'box'}, {squad: 'flankers', action: 'move', target: 'temple_east'},
    {squad: 'horse', action: 'escort_general'}], narration: 'Swords take the temple while the javelins screen them.'});
  check(a.ok, 'Ada orders', a.results);
  const b = await seats[1]!.call('give_orders', {orders: [
    {squad: 'swords', action: 'attack_move', target: 'temple'}, {squad: 'spears', action: 'attack_move', target: 'temple'},
    {squad: 'horse', action: 'attack', target: 'enemy_general'}], narration: 'Straight at them, and the riders go for their general.'});
  check(b.ok, 'rival orders', b.results);
  const rivalView = await seats[1]!.call('observe');
  const recruit = String(rivalView.camp.can_train[0]).split(':')[0];
  const trained = await seats[1]!.call('train', {unit: recruit, count: 3, narration: 'More men from the camp.'});
  check(trained.ok, 'train reinforcements', trained);
  check((await seats[0]!.call('send_message', {text: 'Good luck, you will need it.'})).ok, 'message sent');
  let views = await Promise.all(seats.map(s => s.call('end_round', {reaction: 'Here we go.', diary: 'I hope the flank holds.'})));
  check(views[1].inbox.some((m: string) => m.includes('Good luck')), 'rival got the message', views[1].inbox);
  for (let round = 0; round < 40 && !views.some(v => v.status === 'over'); round++) {
    views = await Promise.all(seats.map((s, i) => views[i].status === 'waiting' ? s.call('wait_for_round') : s.call('end_round', {reaction: 'The fight goes on.'})));
    const v = views[0];
    console.log(`round ${v.round} t=${v.game_time}: ${v.your_squads.map((s: any) => `${s.squad}:${s.units}/${s.doing}`).join(' ')} | enemy ${v.enemy_total} | temple ${v.temple.owner} ${JSON.stringify(v.temple.capture_points)} | ${v.news.slice(-2).join(' / ')}`);
  }
  check(views.some(v => v.status === 'over') || battle.over, 'battle ends', battle.result());
  await Promise.all(seats.map(s => s.client.close()));
}

function goal(seat: number): string {
  const me = scenario.seats[seat]!;
  const rival = scenario.seats[1 - seat]!;
  const character = lookupCharacter(me.character);
  const army = me.army.map(a => `- ${a.squad}: ${a.count} ${a.label}`).join('\n');
  return `You are ${me.leader}, commanding the army of ${me.nation} in a live battle of 0 A.D. (a historical real-time strategy game) recorded for a show. `
    + `${character.voice.replace(/^On screen you are [^.]*\.\s*/, '')}\n\n`
    + `Your opponent is ${rival.leader} (another AI agent, with the same tools), commanding ${rival.nation} under its general ${rival.general}. `
    + `Your general is ${me.general}. Two ways to win:\n`
    + `1. Kill ${rival.general}, the enemy general: the battle ends at once and you win. Lose ${me.general} and you lose at once.\n`
    + `2. Hold the temple in the middle of the field when time runs out (${scenario.timeLimit} seconds of game time). A neutral temple at the end is a draw. `
    + `Troops capture the temple by standing around it (more troops capture faster; enemies nearby push back). A temple nobody stands by slowly turns neutral again; `
    + `you can garrison troops inside a temple you hold.\n\n`
    + `Your army starts in squads:\n${army}\nYour camp (civic centre) can train reinforcements with your resources.\n\n`
    + `How it works: the game is paused while you think. Each round you look (observe, or the view end_round returns), give orders to squads with give_orders `
    + `(one call can order several squads), optionally split squads, train troops or message ${rival.leader}, then call end_round. When both commanders have ended the round, `
    + `the battle runs ${scenario.roundSeconds} seconds and you get the new view. Units fight on their own once engaged; you decide where they go and what they attack. `
    + `Spearmen beat cavalry, cavalry beats skirmishers and archers, missile troops wear down slow infantry. A general makes nearby troops fight better but can die.\n\n`
    + `Use only the agent-world tools; do not run commands or read files. This is a show, and your lines are read aloud by a voice actor. Give every give_orders, split_squad, `
    + `merge_squads and train a narration line for the viewers: one or two full spoken sentences (about 12 to 25 words) saying what you are doing and why, in your own voice, `
    + `never shorthand. At every end_round give a reaction (one or two full sentences), and often a diary line: your private aside to the viewers only, which ${rival.leader} never sees. `
    + `Messages to ${rival.leader} are shown on screen too; keep them in character. Be decisive and keep your thinking brief: a round should take you one or two tool calls plus end_round. `
    + `Keep playing until the status is "over", then say one closing line and stop.`;
}

/** Launches one model per commander, each restricted to its own MCP adapter, and waits for both to exit. */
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
    console.log(`${s.seat.username} exited ${code} (battle ${isOver() ? 'over' : 'NOT over'})`);
    if (!isOver()) autopilot(i);
    return code;
  }));
  if (!isOver()) {
    console.log(`models stopped before the battle ended (exit codes ${exits.join(', ')}); finishing on autopilot`);
    await new Promise<void>(done => { const t = setInterval(() => { if (isOver()) { clearInterval(t); done(); } }, 1000); });
  }
}
