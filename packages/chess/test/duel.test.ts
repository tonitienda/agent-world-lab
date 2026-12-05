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

test("two-agent story voices both sides and lands a message to the opponent after the move", async () => {
  const { buildStory } = await import("../src/index.js");
  const { narrationScript, presenterLines } = await import("../../../scripts/chess-narration.js");
  const referee = new DuelReferee(players);
  referee.move("white", { move: "e4", intention: "centre", rationale: "Classical start, let's see what Codex does." });
  referee.move("black", { move: "c5", intention: "Sicilian", rationale: "I want an unbalanced game.", message: "No quiet draws today." });
  referee.resign("white");
  const replay = referee.match.replay();
  const story = buildStory(replay, null);
  assert.deepEqual(story.cues.map((c) => [c.ply, c.kind]), [[1, "rationale"], [2, "rationale"], [2, "message"]]);
  const said = story.cues[2];
  assert.ok(said.start > story.cues[1].start + story.cues[1].duration, "the message comes after the move");
  const narration = { duration: story.duration, intro: { start: 0, duration: 7 }, outro: { start: 1, duration: 8 }, end: null, cues: story.cues };
  const script = narrationScript(replay, narration as never);
  assert.deepEqual(script.filter((l) => l.voice === "agent").map((l) => l.speaker), ["ada", "bram", "bram"]);
  assert.match(presenterLines(replay).intro, /Claude has white, Codex has black/);
  assert.match(presenterLines(replay).outro, /Codex wins by resignation after 1 moves\. Illegal moves tried: Claude 0, Codex 0\./);
});

test("a several-game episode keeps a running score across colour swaps", async () => {
  const { episodeCards } = await import("../../../scripts/chess-duel-episode.js");
  const game = (white: string, black: string, winner: "white" | "black" | null) => {
    const referee = new DuelReferee({ white: { id: "a", kind: "agent", label: white }, black: { id: "b", kind: "agent", label: black } });
    referee.move("white", { move: "e4", intention: "x" });
    if (winner === "black") referee.resign("white");
    else if (winner === "white") referee.resign("black");
    else { referee.move("black", { move: "e5", intention: "y", offerDraw: true }); referee.acceptDraw("white"); }
    return referee.match.replay();
  };
  const cards = episodeCards([game("Codex", "Claude Opus 5.5", "white"), game("Claude Opus 5.5", "Codex", "white"), game("Codex", "Claude Opus 5.5", "black")]);
  assert.match(cards[0].intro, /^Codex versus Claude: three games, one board/);
  assert.match(cards[0].outro, /Codex leads, 1 to 0\.$/);
  assert.match(cards[1].outro, /It's 1 all\.$/);
  assert.match(cards[2].intro, /^The decider\./);
  assert.match(cards[2].outro, /Claude takes the match, 2 to 1\.$/);
});
