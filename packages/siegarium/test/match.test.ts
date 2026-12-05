import assert from "node:assert/strict";
import test from "node:test";
import { SiegariumMatch, type Seat } from "../src/index.js";
import { callTool } from "../src/session.js";

const seats = (kinds: Seat["kind"][]): Seat[] => kinds.map((kind, i) => ({ name: ["Ada", "Juno", "Bram", "Otto"][i], team: i < 2 ? "Claude" : "Codex", kind }));

test("a round waits for every agent, then all of them get the same moment", async () => {
  const match = new SiegariumMatch({ seats: seats(["agent", "agent", "agent", "agent"]) });
  const picks = ["bulwark", "slinger", "sapper", "mender"].map((cls, seat) => callTool(match, seat, "pick_hero", { class: cls, say: "My pick." }));
  await Promise.all(picks);
  let settled = 0;
  const orders = [0, 1, 2].map((seat) => match.order(seat, { stance: "push", lane: "top" }, "Go.").then((r) => { settled++; return r; }));
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(settled, 0);
  const last = await match.order(3, { stance: "hold" }, "Hold.", "watch the garden");
  const results = await Promise.all(orders);
  assert.ok(results.every((r) => r.view.status === "playing" && last.view.status === "playing" && r.view.clock === last.view.clock));
  assert.equal(match.round, 1);
  assert.equal(match.replay.frames.length, 21);
});

test("a silent seat repeats its order after the timeout and is no longer waited for after two rounds", async () => {
  const match = new SiegariumMatch({ seats: seats(["agent", "agent", "pusher", "roamer"]), roundTimeoutMs: 30 });
  await Promise.all([match.pick(0, "bulwark"), match.pick(1, "mender")]);
  await match.order(0, { stance: "hold" }, "One.");
  await match.order(0, { stance: "hold" }, "Two.");
  const started = Date.now();
  await match.order(0, { stance: "hold" }, "Three.");
  assert.ok(Date.now() - started < 25, "the third round should not wait for the silent seat");
  assert.ok(match.replay.orders.some((o) => o.seat === 1 && o.late));
});

test("fog hides enemies and refuses orders against them; notes reach only the partner", async () => {
  const match = new SiegariumMatch({ seats: seats(["agent", "agent", "agent", "agent"]) });
  assert.equal((await Promise.race([match.pick(0, "slinger"), match.pick(1, "slinger")])).ok, false, "partners cannot share a class");
  await Promise.all([match.pick(1, "mender"), match.pick(2, "slinger"), match.pick(3, "mender")]);
  const results = await Promise.all([
    match.order(0, { stance: "attack", target: "bram" }, "Charge.", "meet me top"),
    match.order(1, { stance: "hold" }, "Hold."),
    match.order(2, { stance: "hold" }, "Hold."),
    match.order(3, { stance: "hold" }, "Hold."),
  ]);
  assert.match(results[0].problems.join(), /cannot see bram/);
  const view = results[1].view;
  assert.ok(view.status === "playing");
  assert.equal(view.partner.noteToYou, "meet me top");
  assert.ok(view.enemies.every((e) => e.alive && "visible" in e && e.visible === false));
  assert.ok(!JSON.stringify(results[2].view).includes("meet me top"));
});

test("tool arguments from a model are validated", async () => {
  const match = new SiegariumMatch({ seats: seats(["agent", "pusher", "pusher", "roamer"]) });
  assert.match(JSON.stringify(await callTool(match, 0, "order", { stance: "fly", say: "Up." })), /stance/);
  assert.match(JSON.stringify(await callTool(match, 0, "nope", {})), /Unknown tool/);
});

test("a match of bots finishes on its own and records a result", () => {
  const match = new SiegariumMatch({ seats: seats(["pusher", "roamer", "pusher", "roamer"]) });
  match.finish();
  assert.ok(match.over && match.replay.result);
  assert.equal(match.replay.frames.at(-1)!.t, match.replay.result.ticks);
});
