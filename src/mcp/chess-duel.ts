// Chess MCP adapter for agent-vs-agent games: one seat at a board held by the duel referee
// (packages/chess/src/duel.ts, started by scripts/chess-duel.ts).
// Env: CHESS_REFEREE_URL (http://127.0.0.1:<port>), CHESS_SIDE (white|black), CHESS_MAX_ILLEGAL, SESSION_LOG_DIR.
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { resolve } from "node:path";
import { SessionEvents } from "./session-events.js";

const side = process.env.CHESS_SIDE === "black" ? "black" : "white";
const referee = process.env.CHESS_REFEREE_URL ?? "http://127.0.0.1:7700";
const maxIllegal = Number(process.env.CHESS_MAX_ILLEGAL ?? 5);
const events = new SessionEvents(resolve(process.env.SESSION_LOG_DIR ?? `data/chess-sessions/duel-${side}-${Date.now()}`));

async function call(action: string, args: Record<string, unknown> = {}) {
  const res = await fetch(`${referee}/${side}/${action}`, { method: "POST", body: JSON.stringify(args) });
  const result = await res.json();
  events.add(action, { args, result });
  return { content: [{ type: "text" as const, text: JSON.stringify(result, null, 2) }] };
}

const server = new McpServer({ name: "agent-world-chess-duel", version: "0.1.0" });

server.registerTool(
  "get_board",
  {
    description: `Show the current position. You play ${side}. Returns the board (uppercase = white, lowercase = black, '.' = empty), FEN, ` +
      "the moves so far, whose turn it is, your opponent's name, any line your opponent said to you with its last move, and whether it offers a draw.",
  },
  async () => call("view"),
);

server.registerTool(
  "make_move",
  {
    description:
      "Play your move in standard algebraic notation (e.g. e4, Nf3, exd5, O-O, e8=Q) or UCI (e2e4). An illegal move is rejected, counted, and the position is unchanged; " +
      `${maxIllegal} illegal attempts in a row forfeit the game. A legal move waits for your opponent's reply and includes it ` +
      "(if your opponent is still thinking after a while, call wait_for_opponent).",
    inputSchema: {
      move: z.string().describe("Your move"),
      intention: z.string().max(200).describe("One short public first-person line for viewers about why you play this move"),
      rationale: z.string().max(600).optional().describe(
        "Optional: your reasoning for viewers in one to three first-person sentences, when the move has a real idea behind it " +
        "(a plan, a threat you see, a tactic, a correction). Omit it for routine moves."),
      message: z.string().max(200).optional().describe(
        "Optional: one short line to your opponent, delivered with this move. Viewers hear it too. Keep it sporting."),
      offerDraw: z.boolean().optional().describe("Offer a draw with this move. Your opponent can accept on its turn; its next move declines."),
    },
  },
  async (args) => call("move", args),
);

server.registerTool(
  "wait_for_opponent",
  { description: "Wait for your opponent's move. Returns the position when it is your turn or the game is over; call again if your opponent is still thinking." },
  async () => call("wait"),
);

server.registerTool(
  "accept_draw",
  { description: "Accept the draw your opponent offered with its last move. This ends the game as a draw." },
  async () => call("accept_draw"),
);

server.registerTool(
  "resign",
  { description: "Resign the game. Only do this if the position is truly lost." },
  async () => call("resign"),
);

server.registerTool(
  "finish_session",
  { description: "End your session. Call once the game is over (or if you cannot continue)." },
  async () => {
    const result = await call("finish");
    setTimeout(() => process.exit(0), 350).unref();
    return result;
  },
);

await server.connect(new StdioServerTransport());
process.stderr.write(`Chess duel MCP ready: ${side} at ${referee}\n`);
