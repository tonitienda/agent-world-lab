import assert from "node:assert/strict";
import test from "node:test";
import { applyOrders, createMatch, RtsMatch, step, strike, supply, type MatchState } from "../src/index.js";

const run = (s: MatchState, ticks: number) => { for (let i = 0; i < ticks && !s.over; i++) step(s); };

test("bot matches are deterministic and end with a result", () => {
  const play = () => { const m = new RtsMatch({ seats: [{ name: "A", team: "A", kind: "balanced" }, { name: "B", team: "B", kind: "air" }] }); m.finish(); return m.replay; };
  const a = play(), b = play();
  assert.ok(a.result);
  assert.deepEqual(a.result, b.result);
  assert.equal(JSON.stringify(a.frames.at(-1)), JSON.stringify(b.frames.at(-1)));
});

test("drones mine Ember into the Spire", () => {
  const s = createMatch();
  run(s, 300);
  assert.ok(s.ember[0] > 200 && s.ember[0] === s.ember[1], `ember ${s.ember}`);
});

test("orders refuse what is not allowed and keep what is", () => {
  const s = createMatch();
  const problems = applyOrders(s, 0, { build: [{ structure: "aerie" }, { structure: "depot" }], train: [{ unit: "trooper", count: 2 }] });
  assert.ok(problems.some((p) => p.includes("needs a finished Foundry")));
  assert.ok(problems.some((p) => p.includes("Foundry")));
  assert.equal(s.ember[0], 100, "the depot was paid for");
  assert.equal(supply(s, 0).cap, 10);
});

test("holding relays charges the Uplink and wins", () => {
  const s = createMatch();
  for (const r of s.relays) r.owner = 0;
  run(s, 2300);
  assert.equal(s.winner, 0);
  assert.equal(s.reason, "uplink");
});

test("the Orbital Lance needs vision, lands after a delay and hurts both sides", () => {
  const s = createMatch();
  s.lance[0] = 0;
  assert.match(strike(s, 0, { x: 100, y: 36 }) ?? "", /vision/);
  const spire = s.entities.find((e) => e.team === 0 && e.type === "spire")!;
  assert.equal(strike(s, 0, { ...spire.pos }), null);
  run(s, 29);
  assert.equal(spire.hp, spire.maxHp, "not yet");
  run(s, 2);
  assert.equal(spire.hp, spire.maxHp - 200, "own Spire hit");
});

test("a fallen Commander costs Uplink and comes back after a minute", () => {
  const s = createMatch();
  const c = s.entities.find((e) => e.type === "commander" && e.team === 0)!;
  s.uplink[0] = 40;
  c.hp = 1;
  s.strikes.push({ team: 1, pos: { ...c.pos }, at: s.tick + 1 });
  run(s, 2);
  assert.equal(c.alive, false);
  assert.equal(s.uplink[0], 25);
  run(s, 600);
  assert.ok(s.entities.some((e) => e.alive && e.type === "commander" && e.team === 0), "rebuilt");
});

test("the Shield Dome halves damage near the Commander", () => {
  const s = createMatch();
  assert.equal(applyOrders(s, 0, { shield: true }).length, 0);
  assert.ok(applyOrders(s, 0, { shield: true })[0].includes("recharging"));
  const c = s.entities.find((e) => e.type === "commander" && e.team === 0)!;
  run(s, 1);
  s.strikes.push({ team: 1, pos: { ...c.pos }, at: s.tick + 1 });
  run(s, 2);
  assert.equal(c.hp, c.maxHp - 65);
});

test("a Signal Array that stands for its countdown wins", () => {
  const s = createMatch();
  s.ember[0] = 2000;
  assert.ok(applyOrders(s, 0, { build: [{ structure: "array" }] }).some((p) => p.includes("needs a finished Foundry")));
  applyOrders(s, 0, { build: [{ structure: "foundry" }] });
  run(s, 260);
  assert.ok(applyOrders(s, 0, { build: [{ structure: "array" }] })[0].includes("unlocks at minute 4"));
  run(s, 2400 - s.tick);
  assert.deepEqual(applyOrders(s, 0, { build: [{ structure: "array" }] }), []);
  run(s, 300 + 900 + 5);
  assert.equal(s.winner, 0);
  assert.equal(s.reason, "array");
});

test("two Signal Arrays finishing together: the higher Uplink wins", () => {
  const s = createMatch();
  s.ember = [2000, 2000];
  applyOrders(s, 0, { build: [{ structure: "foundry" }] }); applyOrders(s, 1, { build: [{ structure: "foundry" }] });
  run(s, 2400);
  applyOrders(s, 0, { build: [{ structure: "array" }] }); applyOrders(s, 1, { build: [{ structure: "array" }] });
  s.uplink = [10, 30];
  run(s, 1300);
  assert.equal(s.reason, "array");
  assert.equal(s.winner, 1);
});
