import { test } from "node:test";
import assert from "node:assert/strict";
import { DuelReferee } from "../src/index.js";

const players = {
  white: { id: "claude", kind: "agent" as const, label: "Claude" },
  black: { id: "codex", kind: "agent" as const, label: "Codex" },
};

async function post(port: number, path: string, body: unknown = {}) {
  const res = await fetch(`http://127.0.0.1:${port}/${path}`, { method: "POST", body: JSON.stringify(body) });
  return res.json() as Promise<Record<string, any>>;
}

test("two seats alternate over HTTP; a move answers with the opponent's reply and message", async () => {
  const saved: number[] = [];
  const referee = new DuelReferee({ ...players, waitMs: 2000, onChange: (r) => saved.push(r.moves.length) });
  const server = await referee.listen();
  const port = (server.address() as { port: number }).port;
  try {
    assert.equal((await post(port, "black/move", { move: "e5", intention: "x" })).ok, false);
    const blackWaits = post(port, "black/wait");
    const whiteMoves = post(port, "white/move", { move: "e4", intention: "centre", message: "Good luck" });
    const black = await blackWaits;
    assert.equal(black.yourTurn, true);
    assert.equal(black.position.opponentSaid, "Good luck");
    assert.equal(black.position.opponent, "Claude");
    assert.equal((await post(port, "black/move", { move: "e5", intention: "mirror", offerDraw: true })).ok, true);
    const white = await whiteMoves;
    assert.equal(white.yourMove, "e4");
    assert.equal(white.opponentReply, "e5");
    assert.equal(white.position.drawOfferedByOpponent, true);
    assert.equal((await post(port, "black/accept_draw")).ok, false, "cannot accept your own offer");
    assert.deepEqual((await post(port, "white/accept_draw")).result, { winner: null, termination: "agreement" });
    assert.deepEqual(saved, [1, 2, 2]);
    assert.equal(referee.match.moves[0].message, "Good luck");
  } finally {
    server.close();
  }
});

test("a move times out to 'still thinking' and a later move declines a standing draw offer", async () => {
  const referee = new DuelReferee({ ...players, waitMs: 50 });
  const played = await (referee as any).moveAndWait("white", { move: "d4", intention: "x", offerDraw: true });
  assert.equal(played.ok, true);
  assert.equal(played.opponentReply, null);
  assert.match(played.message, /still thinking/);
  referee.move("black", { move: "d5", intention: "y" });
  assert.equal(referee.view("black").drawOfferedByOpponent, false);
  assert.equal(referee.acceptDraw("black").ok, false);
});
