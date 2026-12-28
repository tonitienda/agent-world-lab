import assert from "node:assert/strict";
import test from "node:test";
import { allCodes, House, makePuzzle, RoomsMatch } from "../src/index.js";

test("every puzzle's clues leave exactly the secret", () => {
  for (let seed = 1; seed <= 200; seed++) {
    const { secret, clues } = makePuzzle(seed);
    const left = allCodes().filter((c) => clues.every((k) => k.test(c)));
    assert.deepEqual(left, [secret], `seed ${seed}`);
  }
});

test("the same door offers the same rooms in both houses", () => {
  const a = new House(42), b = new House(42);
  assert.deepEqual(a.openDoor("N").events, b.openDoor("N").events);
});

test("choosing a room costs oil and doors must match the offer", () => {
  const h = new House(5);
  h.openDoor("N");
  const o = h.pending!.options.findIndex((x) => !x.room.match(/strongroom|archive|observatory|courtyard/));
  const bad = h.choose(o + 1, "E");
  assert.equal(bad.ok, false);
  const before = h.oil;
  const ok = h.choose(o + 1, ["N S", "S", "S E", "S W", "S E W", "N E S W", "N S E", "N S W", "E S"].find((d) => h.choose.length && h.pending!.options[o].doors.includes(d.split(" ").reduce((m, x) => m | ({ N: 1, E: 2, S: 4, W: 8 } as Record<string, number>)[x], 0)))!);
  assert.equal(ok.ok, true);
  assert.ok(h.oil !== before || ok.events.some((e) => e.type === "gained"));
  assert.equal(h.y, 5);
});

test("bot races finish with a result", () => {
  const m = new RoomsMatch({ seed: 4, seats: [{ name: "A", team: "A", kind: "bot" }, { name: "B", team: "B", kind: "bot" }] });
  m.playBot(0); m.playBot(1, "bold");
  assert.ok(m.replay.result);
  assert.ok(m.houses.every((h) => h.over));
});
