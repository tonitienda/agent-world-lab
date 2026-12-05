// OpenRA two-agent smoke test: two scripted players join one match through two
// real MCP servers (one per seat) and play in lockstep. No model calls.
//
//   npm run openra:build && npm run openra:up
//   npm run openra:smoke -- --rounds 300
//
// Each MCP server runs inside the game container (docker exec), exactly as an
// agent's MCP config would start it.
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';

const base = process.env.OPENRA_URL ?? 'http://localhost:8000';
const container = process.env.OPENRA_CONTAINER ?? 'agent-world-openra';
const argRounds = process.argv.indexOf('--rounds');
const rounds = argRounds > 0 ? Number(process.argv[argRounds + 1]) : 200;

type Seat = {name: string; seat: string; opponent: string};
type Advance = {
  tick: number; done: boolean; result: string; own_units: number; own_buildings: number;
  visible_enemies: number; interrupt_reason?: string;
  units_summary: {id: number; type: string; cell_x: number; cell_y: number}[];
};

const t0 = Date.now();
const log = (...a: unknown[]) => console.log(`[${((Date.now() - t0) / 1000).toFixed(1).padStart(6)}s]`, ...a);

async function post(path: string): Promise<any> {
  const res = await fetch(base + path, {method: 'POST'});
  if (!res.ok) throw new Error(`${path}: ${res.status} ${await res.text()}`);
  return res.json();
}

function mcpFor(seat: Seat): StdioClientTransport {
  // OPENRA_MCP_BIN=/path/to/openra-rl runs the MCP server outside Docker (native build).
  const local = process.env.OPENRA_MCP_BIN;
  if (local)
    return new StdioClientTransport({
      command: local, args: ['mcp-server', '--server-url', base], stderr: 'ignore',
      env: {...process.env as Record<string, string>, OPENRA_JOIN_SESSION: seat.seat, OPENRA_OPPONENT_SLOT: seat.opponent},
    });
  return new StdioClientTransport({
    command: 'docker',
    args: ['exec', '-i', '-e', `OPENRA_JOIN_SESSION=${seat.seat}`, '-e', `OPENRA_OPPONENT_SLOT=${seat.opponent}`,
      container, 'openra-rl', 'mcp-server', '--server-url', 'http://localhost:8000'],
    stderr: 'ignore',
  });
}

async function play(seat: Seat, homes: Map<string, [number, number]>): Promise<Advance> {
  const client = new Client({name: `smoke-${seat.name}`, version: '0.1.0'});
  await client.connect(mcpFor(seat));
  const call = async (name: string, args: Record<string, unknown> = {}): Promise<string> => {
    const r: any = await client.callTool({name, arguments: args});
    return (r.content ?? []).map((c: any) => c.text ?? '').join('');
  };
  try {
    const first = JSON.parse(await call('advance', {ticks: 1})) as Advance;
    const mcv = first.units_summary.find(u => u.type === 'mcv');
    if (!mcv) throw new Error(`${seat.name}: no MCV at start`);
    await call('deploy_unit', {unit_id: mcv.id});
    homes.set(seat.name, [mcv.cell_x, mcv.cell_y]);
    while (homes.size < 2) await new Promise(done => setTimeout(done, 100));
    const target = [...homes].find(([name]) => name !== seat.name)![1];
    log(seat.name, seat.seat, 'home', homes.get(seat.name), 'target', target);
    const plan = ['powr', 'barr', 'tent', 'proc', 'powr', 'powr'];
    let last = first;
    for (let round = 0; round < rounds; round++) {
      if (plan.length && round % 3 === 0) await call('build_and_place', {building_type: plan.shift()});
      if (round >= 6 && round % 2 === 0) await call('build_unit', {unit_type: 'e1', count: 5});
      if (round >= 20) await call('attack_move', {unit_ids: 'all_combat', target_x: target[0], target_y: target[1]});
      last = JSON.parse(await call('advance', {ticks: seat.name === 'A' ? 250 : 400})) as Advance;
      if (round % 20 === 0 || last.done)
        log(seat.name, `round ${round} tick ${last.tick} units/buildings ${last.own_units}/${last.own_buildings}`,
          `enemies ${last.visible_enemies} ${last.interrupt_reason ?? ''}`, last.done ? `DONE ${last.result}` : '');
      if (last.done) break;
    }
    return last;
  } finally {
    await client.close();
  }
}

async function main(): Promise<void> {
  const match = await post('/match?map_name=singles.oramap&seed=11');
  log('match', match);
  const [s0, s1] = match.seats as string[];
  const slot = (s: string) => s.split('@')[1];
  const homes = new Map<string, [number, number]>();
  const results = await Promise.all([
    play({name: 'A', seat: s0, opponent: slot(s1)}, homes),
    play({name: 'B', seat: s1, opponent: slot(s0)}, homes),
  ]);
  const [a, b] = results;
  log('final ticks', a.tick, b.tick, a.tick === b.tick ? '(same tick: lockstep ok)' : '(TICKS DIFFER)');
  if (a.done) log('result A', a.result, 'B', b.result);
  log(await post(`/match/${match.session_id}/end`));
  log('replays are in the container under /root/.config/openra/Replays/ra/ (npm run openra:replays)');
}

main().catch(err => { console.error(err); process.exit(1); });
