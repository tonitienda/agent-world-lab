import {createServer, type Server} from 'node:http';
import {randomBytes} from 'node:crypto';
import type {Battle} from './battle.js';
import {toolDefinitions, type ToolName} from './tools.js';

export type SessionEvent = {at: string; seat: number; leader: string; round: number; time: number; tool: string; args: unknown;
  narration?: string; reaction?: string; diary?: string; message?: string; result: unknown};

/** Runs one tool call for one seat. Arguments come from a model, so they are validated here. */
export async function callTool(battle: Battle, seat: number, tool: string, rawArgs: unknown): Promise<unknown> {
  const definition = toolDefinitions[tool as ToolName];
  if (!definition) return {ok: false, error: `Unknown tool: ${tool}`};
  const parsed = definition.schema.safeParse(rawArgs ?? {});
  if (!parsed.success) return {ok: false, error: parsed.error.issues.map(i => `${i.path.join('.')}: ${i.message}`).join('; ')};
  const a = parsed.data as any;
  switch (tool as ToolName) {
    case 'observe': return battle.look(seat);
    case 'give_orders': return battle.orders(seat, a.orders);
    case 'split_squad': return battle.split(seat, a.squad, a.count, a.new_name, a.kind);
    case 'merge_squads': return battle.merge(seat, a.from, a.into);
    case 'train': return battle.train(seat, a.unit, a.count);
    case 'send_message': return battle.message(seat, a.text);
    case 'end_round': return battle.endRound(seat);
    case 'wait_for_round': return battle.waitForRound(seat);
  }
}

export type Session = {url: string; tokens: string[]; close(): Promise<void>};

/** Local HTTP endpoint the per-commander MCP adapters call; the bearer token decides the seat. */
export async function startSession(battle: Battle, onEvent: (event: SessionEvent) => void = () => undefined): Promise<Session> {
  const tokens = battle.seats.map(() => randomBytes(24).toString('hex'));
  const queues = tokens.map(() => Promise.resolve() as Promise<unknown>);
  const server: Server = createServer((request, response) => {
    const seat = tokens.findIndex(token => request.headers.authorization === `Bearer ${token}`);
    if (request.method !== 'POST' || seat < 0) { response.writeHead(403).end(); return; }
    const chunks: Buffer[] = [];
    request.on('data', chunk => chunks.push(chunk));
    request.on('end', () => {
      const run = async () => {
        let result: unknown;
        try {
          const {tool, args} = JSON.parse(Buffer.concat(chunks).toString('utf8')) as {tool: string; args: any};
          const round = battle.round, time = battle.snapshot.time;
          result = await callTool(battle, seat, tool, args);
          onEvent({at: new Date().toISOString(), seat, leader: battle.seats[seat]!.leader, round, time, tool, args,
            ...(typeof args?.narration === 'string' ? {narration: args.narration} : {}),
            ...(typeof args?.reaction === 'string' ? {reaction: args.reaction} : {}),
            ...(typeof args?.diary === 'string' && args.diary ? {diary: args.diary} : {}),
            ...(tool === 'send_message' ? {message: String(args?.text)} : {}), result});
        } catch (error) {
          result = {ok: false, error: (error as Error).message};
        }
        response.writeHead(200, {'content-type': 'application/json'}).end(JSON.stringify(result));
      };
      queues[seat] = queues[seat]!.then(run, run);
    });
  });
  await new Promise<void>(done => server.listen(0, '127.0.0.1', done));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Session server has no port');
  return {url: `http://127.0.0.1:${address.port}`, tokens,
    close: () => new Promise<void>(done => { server.closeAllConnections(); server.close(() => done()); })};
}
