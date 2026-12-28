import { createServer, type Server } from "node:http";
import { ChessMatch, type ChessReplay, type PlayerInfo, type Side } from "./match.js";
import { agentView } from "./view.js";

const other = (side: Side): Side => (side === "white" ? "black" : "white");

export type DuelOptions = {
  white: PlayerInfo;
  black: PlayerInfo;
  /** Start position (FEN); the standard start when omitted. */
  startFen?: string;
  maxIllegalStreak?: number;
  maxPlies?: number;
  /** Longest a call blocks waiting for the opponent before answering "still thinking". */
  waitMs?: number;
  /** Called after every change (move, illegal attempt, resignation, draw) with the replay to save. */
  onChange?: (replay: ChessReplay) => void;
};

/**
 * Referee for a game between two agents on one board. Each agent reaches it through its own MCP
 * adapter (src/mcp/chess-duel.ts); it only ever sees its own side's view, the opponent's last move
 * and whatever line the opponent addressed to it.
 */
export class DuelReferee {
  readonly match: ChessMatch;
  private drawOfferBy: Side | null = null;
  private finished = new Set<Side>();
  private waiters: (() => void)[] = [];
  private readonly waitMs: number;

  constructor(private readonly options: DuelOptions) {
    this.match = new ChessMatch({
      white: options.white,
      black: options.black,
      startFen: options.startFen,
      maxIllegalStreak: options.maxIllegalStreak ?? 5,
      maxPlies: options.maxPlies ?? 200,
    });
    this.waitMs = options.waitMs ?? 150_000;
  }

  get over() {
    return this.match.over;
  }

  /** Both agents called finish_session, or the game is over and one of them did. */
  get done() {
    return this.finished.size === 2 || (this.match.over && this.finished.size > 0);
  }

  view(side: Side) {
    const last = this.match.moves.at(-1);
    const opponent = this.match.players[other(side)];
    return {
      ...agentView(this.match, side),
      opponent: opponent.label,
      opponentSaid: last && last.side !== side && last.message ? last.message : null,
      drawOfferedByOpponent: this.drawOfferBy === other(side),
    };
  }

  move(side: Side, input: { move: string; intention: string; rationale?: string; message?: string; offerDraw?: boolean }) {
    if (this.match.over) return { ok: false, message: "The game is over", result: this.match.result };
    if (this.match.turn !== side) return { ok: false, message: "It is not your turn. Call wait_for_opponent." };
    const outcome = this.match.play(input.move, { intention: input.intention, rationale: input.rationale, message: input.message });
    if (!outcome.ok) {
      this.changed();
      return { ok: false, reason: outcome.reason, illegalAttemptsInARow: outcome.illegalStreak, result: outcome.result };
    }
    // Moving declines any standing offer from the opponent; a new offer travels with the move.
    this.drawOfferBy = input.offerDraw && !this.match.over ? side : null;
    this.changed();
    return { ok: true, yourMove: outcome.move.san, result: this.match.result };
  }

  acceptDraw(side: Side) {
    if (this.match.over) return { ok: false, message: "The game is over", result: this.match.result };
    if (this.drawOfferBy !== other(side)) return { ok: false, message: "There is no draw offer from your opponent to accept" };
    this.match.agreeDraw();
    this.changed();
    return { ok: true, result: this.match.result };
  }

  resign(side: Side) {
    this.match.resign(side);
    this.changed();
    return { ok: true, result: this.match.result };
  }

  finish(side: Side) {
    this.finished.add(side);
    this.changed();
    return { ok: true, result: this.match.result };
  }

  /** Resolves once it is `side`'s turn or the game is over, or after the wait limit. */
  async waitForTurn(side: Side, limitMs = this.waitMs) {
    const ready = () => this.match.over || this.match.turn === side;
    const deadline = Date.now() + limitMs;
    while (!ready() && Date.now() < deadline) {
      await new Promise<void>((wake) => {
        const timer = setTimeout(wake, deadline - Date.now());
        this.waiters.push(() => (clearTimeout(timer), wake()));
      });
    }
    if (!ready()) return { yourTurn: false, message: "Your opponent is still thinking. Call wait_for_opponent again." };
    return { yourTurn: !this.match.over, position: this.view(side) };
  }

  private changed() {
    this.options.onChange?.(this.match.replay());
    const waiters = this.waiters;
    this.waiters = [];
    for (const wake of waiters) wake();
  }

  /** JSON over HTTP on 127.0.0.1: POST /<side>/<action> with the action's arguments as the body. */
  listen(port = 0): Promise<Server> {
    const server = createServer(async (req, res) => {
      try {
        const [, side, action] = (req.url ?? "").split("/");
        if (side !== "white" && side !== "black") throw Error(`unknown side ${side}`);
        let body = "";
        for await (const chunk of req) body += chunk;
        const args = body ? JSON.parse(body) : {};
        const result =
          action === "view" ? this.view(side)
          : action === "move" ? await this.moveAndWait(side, args)
          : action === "wait" ? await this.waitForTurn(side)
          : action === "accept_draw" ? this.acceptDraw(side)
          : action === "resign" ? this.resign(side)
          : action === "finish" ? this.finish(side)
          : (() => { throw Error(`unknown action ${action}`); })();
        res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(result));
      } catch (error) {
        res.writeHead(400, { "content-type": "application/json" }).end(JSON.stringify({ ok: false, error: String(error) }));
      }
    });
    return new Promise((ready) => server.listen(port, "127.0.0.1", () => ready(server)));
  }

  /** A legal move answers once the opponent has replied (or the wait limit passes). */
  private async moveAndWait(side: Side, args: Parameters<DuelReferee["move"]>[1]) {
    const played = this.move(side, args);
    if (!played.ok || this.match.over) return played;
    const waited = await this.waitForTurn(side);
    if (!waited.yourTurn && !this.match.over) return { ...played, opponentReply: null, message: waited.message };
    const reply = this.match.moves.at(-1)!;
    return { ...played, opponentReply: reply.side !== side ? reply.san : null, position: this.view(side) };
  }
}
