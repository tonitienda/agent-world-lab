import { createServer, type Server } from "node:http";
import { randomBytes } from "node:crypto";
import type { GiantwakeMatch } from "./match.js";
import { toolDefinitions, type ToolName } from "./tools.js";

/** Runs one tool call for one seat. Arguments come from a model, so they are validated here. */
export async function callTool(match: GiantwakeMatch, seat: number, tool: string, rawArgs: unknown): Promise<unknown> {
  const definition = toolDefinitions[tool as ToolName];
  if (!definition) return { ok: false, error: `Unknown tool: ${tool}` };
  const parsed = definition.schema.safeParse(rawArgs ?? {});
  if (!parsed.success) return { ok: false, error: parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ") };
  const args = parsed.data as any;
  switch (tool as ToolName) {
    case "pick_hero": return match.pick(seat, args.class, args.say);
    case "observe": return match.view(seat);
    case "order": {
      const { say, note, ...order } = args;
      return match.order(seat, order, say, note);
    }
  }
}

export type Session = { url: string; tokens: string[]; close(): Promise<void> };

/**
 * Local HTTP endpoint the per-seat MCP adapters call. Each seat has its own bearer token,
 * and the token alone decides which hero a request plays.
 */
export async function startSession(match: GiantwakeMatch, onCall: (seat: number, tool: string, args: unknown, result: unknown) => void = () => undefined): Promise<Session> {
  const tokens = match.seats.map(() => randomBytes(24).toString("hex"));
  const server: Server = createServer((request, response) => {
    const seat = tokens.findIndex((token) => request.headers.authorization === `Bearer ${token}`);
    if (request.method !== "POST" || seat < 0) { response.writeHead(403).end(); return; }
    const chunks: Buffer[] = [];
    request.on("data", (chunk) => chunks.push(chunk));
    request.on("end", async () => {
      let result: unknown;
      try {
        const { tool, args } = JSON.parse(Buffer.concat(chunks).toString("utf8")) as { tool: string; args: unknown };
        result = await callTool(match, seat, tool, args);
        onCall(seat, tool, args, result);
      } catch (error) {
        result = { ok: false, error: (error as Error).message };
      }
      response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(result));
    });
  });
  server.requestTimeout = 0;
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Session server has no port");
  return { url: `http://127.0.0.1:${address.port}`, tokens,
    close: () => new Promise<void>((done) => { server.closeAllConnections(); server.close(() => done()); }) };
}
