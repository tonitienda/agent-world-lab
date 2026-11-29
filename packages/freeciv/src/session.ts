import {createServer, type Server} from 'node:http';
import {randomBytes} from 'node:crypto';
import type {FreecivMatch} from './match.js';
import {toolDefinitions, type ToolName} from './tools.js';

export type SessionEvent = {at: string; seat: number; leader: string; turn: number; tool: string; args: unknown;
  narration?: string; reaction?: string; diary?: string; message?: {to: string; text: string}; result: unknown};

/** Runs one tool call for one seat. Arguments come from a model, so they are validated here. */
export async function callTool(match: FreecivMatch, seat: number, tool: string, rawArgs: unknown): Promise<unknown> {
  const definition = toolDefinitions[tool as ToolName];
  if (!definition) return {ok: false, error: `Unknown tool: ${tool}`};
  const parsed = definition.schema.safeParse(rawArgs ?? {});
  if (!parsed.success) return {ok: false, error: parsed.error.issues.map(i => `${i.path.join('.')}: ${i.message}`).join('; ')};
  const a = parsed.data as any;
  switch (tool as ToolName) {
    case 'observe': return match.look(seat);
    case 'found_city': return match.foundCity(seat, a.unit, a.name);
    case 'set_production': return match.setProduction(seat, a.city, a.item);
    case 'set_research': return match.setResearch(seat, a.technology);
    case 'move': return match.move(seat, a.unit, {x: a.x, y: a.y});
    case 'attack': return match.attack(seat, a.unit, {x: a.x, y: a.y});
    case 'fortify': return match.fortify(seat, a.unit);
    case 'automate': return match.automate(seat, a.unit, a.mode);
    case 'send_message': return match.message(seat, a.to, a.text);
    case 'propose_treaty': return match.proposeTreaty(seat, a.to, a.clauses);
    case 'respond_treaty': return match.respondTreaty(seat, a.from, a.accept);
    case 'declare_war': return match.declareWar(seat, a.on);
    case 'end_turn': return match.endTurn(seat);
    case 'wait_for_turn': return match.waitForTurn(seat);
  }
}

export type Session = {url: string; tokens: string[]; close(): Promise<void>};

/**
 * Local HTTP endpoint the per-civilization MCP adapters call. Each seat gets
 * its own bearer token, and the token alone decides which civilization a
 * request plays for.
 */
export async function startSession(match: FreecivMatch, onEvent: (event: SessionEvent) => void = () => undefined): Promise<Session> {
  const tokens = match.scenario.seats.map(() => randomBytes(24).toString('hex'));
  // One call at a time per seat: a model that fires tools in parallel would otherwise interleave commands.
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
          const turn = match.clients[seat]!.turn;
          result = await callTool(match, seat, tool, args);
          onEvent({at: new Date().toISOString(), seat, leader: match.scenario.seats[seat]!.leader, turn, tool, args,
            ...(typeof args?.narration === 'string' ? {narration: args.narration} : {}),
            ...(typeof args?.reaction === 'string' ? {reaction: args.reaction} : {}),
            ...(typeof args?.diary === 'string' ? {diary: args.diary} : {}),
            ...(tool === 'send_message' ? {message: {to: String(args?.to), text: String(args?.text)}} : {}), result});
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
