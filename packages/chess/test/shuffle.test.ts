import { test } from "node:test";
import assert from "node:assert/strict";
import { Chess } from "chess.js";
import { ChessMatch, drawShuffledStart, shuffledBackRanks, shuffledStartFen } from "../src/index.js";

test("17 shuffled back ranks, all valid, none standard", () => {
  const ranks = shuffledBackRanks();
  assert.equal(ranks.length, 17);
  assert.equal(new Set(ranks).size, 17);
  for (const r of ranks) {
    assert.match(r, /^R.{3}K.{2}R$/);
    assert.equal([...r].sort().join(""), "BBKNNQRR");
    const bishops = [...r].flatMap((p, i) => (p === "B" ? [i % 2] : []));
    assert.notEqual(bishops[0], bishops[1], `${r}: bishops on one colour`);
    new Chess(shuffledStartFen(r));
  }
});

test("castling works normally from a shuffled start", () => {
  const match = new ChessMatch({
    white: { id: "w", kind: "agent", label: "W" }, black: { id: "b", kind: "agent", label: "B" },
    startFen: shuffledStartFen("RQNBKNBR"),
  });
  for (const m of ["Ne3", "Ne6", "f4", "f5", "Bf2", "Bf7", "O-O", "O-O"]) assert.equal(match.play(m).ok, true, m);
  assert.equal(match.chess.get("g1")?.type, "k");
  assert.equal(match.chess.get("f8")?.type, "r");
});

test("draw is deterministic for a given random source", () => {
  assert.deepEqual(drawShuffledStart(() => 0), { backRank: shuffledBackRanks()[0], fen: shuffledStartFen(shuffledBackRanks()[0]) });
});
