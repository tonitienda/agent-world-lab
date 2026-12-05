import assert from "node:assert/strict";
import test from "node:test";
import { alongPath, coreShielded, createBot, createMatch, dist, heroAt, lanePath, RULES, setOrder, step, unitById, type HeroClass, type MatchEvent, type MatchState } from "../src/index.js";

const CLASSES: HeroClass[] = ["bulwark", "slinger", "sapper", "mender"];
const fresh = (classes = CLASSES) => createMatch(classes.map((cls, i) => ({ name: ["Ada", "Juno", "Bram", "Otto"][i], cls })));
function run(s: MatchState, ticks: number): MatchEvent[] {
  const events: MatchEvent[] = [];
  for (let i = 0; i < ticks && !s.over; i++) events.push(...step(s));
  return events;
}
function botMatch(classes = CLASSES): MatchState {
  const s = fresh(classes);
  const bots = [0, 1, 2, 3].map((seat) => createBot(seat % 2 === 0 ? "pusher" : "roamer", seat));
  while (!s.over) {
    if (s.tick % RULES.roundTicks === 0) bots.forEach((bot, seat) => setOrder(s, seat, bot(s)));
    step(s);
  }
  return s;
}

test("a match is a pure function of the setup and the orders", () => {
  assert.deepEqual(botMatch(), botMatch());
});

test("every bot match ends, by a Core or by the clock", () => {
  for (const classes of [CLASSES, ["slinger", "slinger", "bulwark", "bulwark"], ["mender", "sapper", "mender", "sapper"]] as HeroClass[][]) {
    const s = botMatch(classes);
    assert.ok(s.over && s.tick <= RULES.maxTicks);
    assert.ok(s.reason === "core" ? s.units.some((u) => u.kind === "core" && !u.alive) : s.tick === RULES.maxTicks);
  }
});

test("neither side is favoured across class pairings", () => {
  const wins = [0, 0];
  for (const a of CLASSES) for (const b of CLASSES) for (const c of CLASSES) {
    const s = botMatch([a, b, c, a]);
    if (s.winner !== null) wins[s.winner]++;
    const mirrored = botMatch([c, a, a, b]);
    if (mirrored.winner !== null) wins[mirrored.winner]++;
  }
  const share = wins[0] / (wins[0] + wins[1]);
  assert.ok(share > 0.38 && share < 0.62, `left side won ${wins[0]} of ${wins[0] + wins[1]}`);
});

test("lane paths mirror each other", () => {
  const left = alongPath(RULES.cores[0], lanePath("top", 0), 30), right = alongPath(RULES.cores[1], lanePath("top", 1), 30);
  assert.ok(Math.abs(left.x - (RULES.width - right.x)) < 1e-9 && Math.abs(left.y - right.y) < 1e-9);
});

test("a Core is shielded until one of its towers falls", () => {
  const s = fresh();
  assert.ok(coreShielded(s, 1));
  assert.match(setOrder(s, 0, { stance: "attack", target: "core1" }).join(), /shielded/);
  const ada = heroAt(s, 0), tower = unitById(s, "tower1top")!, core = unitById(s, "core1")!;
  // Park the defenders far away and give Ada a nearly dead tower.
  for (const seat of [2, 3]) { heroAt(s, seat).pos = { x: 50, y: 55 }; setOrder(s, seat, { stance: "hold" }); }
  ada.pos = { x: tower.pos.x - 3, y: tower.pos.y };
  ada.hp = ada.maxHp = 100000;
  tower.hp = 10;
  assert.deepEqual(setOrder(s, 0, { stance: "attack", target: "tower1top" }), []);
  const events = run(s, 8);
  assert.ok(events.some((e) => e.type === "tower_destroyed" && e.tower === "tower1top"));
  assert.ok(events.some((e) => e.type === "core_exposed" && e.team === 1));
  assert.ok(!coreShielded(s, 1));
  assert.deepEqual(setOrder(s, 0, { stance: "attack", target: "core1" }), []);
  core.hp = 20;
  const end = run(s, 80);
  assert.ok(end.some((e) => e.type === "match_over" && e.winner === 0 && e.reason === "core"));
  assert.equal(s.winner, 0);
});

test("standing alone on the Lantern captures it and brings Giants", () => {
  const s = fresh();
  setOrder(s, 1, { stance: "capture" });
  for (const seat of [2, 3]) setOrder(s, seat, { stance: "hold" });
  const events = run(s, 700);
  const captured = events.find((e) => e.type === "lantern_captured");
  assert.ok(captured && captured.type === "lantern_captured" && captured.team === 0);
  const wave = events.find((e) => e.type === "wave" && e.tick > captured.tick);
  assert.ok(wave && wave.type === "wave" && wave.giants.includes(0));
  assert.ok(s.units.some((u) => u.kind === "giant" && u.team === 0) || events.some((e) => e.type === "giant_slain"));
});

test("an enemy hero on the Lantern blocks the capture", () => {
  const s = fresh();
  setOrder(s, 1, { stance: "capture" });
  setOrder(s, 3, { stance: "capture" });
  for (const u of [heroAt(s, 1), heroAt(s, 3)]) { u.hp = u.maxHp = 100000; u.damage = 0; }
  assert.ok(!run(s, 500).some((e) => e.type === "lantern_captured"));
});

test("pushing backs out of tower fire once no minion is left to take it", () => {
  const s = fresh();
  setOrder(s, 0, { stance: "push", lane: "top" });
  for (const seat of [2, 3]) setOrder(s, seat, { stance: "hold" });
  const ada = heroAt(s, 0), tower = unitById(s, "tower1top")!;
  let exposed = 0;
  for (let i = 0; i < 480; i++) {
    step(s);
    const covered = s.units.some((u) => (u.kind === "minion" || u.kind === "giant") && u.team === 0 && dist(u.pos, tower.pos) <= tower.range);
    if (ada.alive && dist(ada.pos, tower.pos) <= tower.range && !covered) exposed++;
  }
  // A melee hero needs a few ticks to walk out each time her wave dies; she must not linger.
  assert.ok(exposed <= 60, `Ada stood exposed for ${exposed} of 480 ticks`);
  assert.equal(ada.hero!.deaths, 0);
});

test("orders that cannot be carried out are reported and made safe", () => {
  const s = fresh();
  assert.match(setOrder(s, 0, { stance: "attack", target: "nobody" }).join(), /not a living enemy/);
  assert.equal(heroAt(s, 0).hero!.order.stance, "hold");
  assert.match(setOrder(s, 0, { stance: "move" }).join(), /x and y/);
  assert.match(setOrder(s, 0, { stance: "hold", buy: ["plate"] }).join(), /costs 60/);
  assert.match(setOrder(s, 1, { stance: "hold", cast: [{ ability: 2 }] }).join(), /Dash needs/);
});

test("items are bought at base only and change the hero", () => {
  const s = fresh();
  const ada = heroAt(s, 0);
  ada.hero!.gold = 200;
  const before = ada.maxHp;
  const events: MatchEvent[] = [];
  assert.deepEqual(setOrder(s, 0, { stance: "hold", buy: ["plate", "blade"] }, events), []);
  assert.equal(ada.maxHp, before + 90);
  assert.equal(ada.hero!.gold, 80);
  assert.equal(events.filter((e) => e.type === "bought").length, 2);
  // Away from base the purchase waits until she is home.
  ada.pos = { x: 30, y: 30 };
  assert.deepEqual(setOrder(s, 0, { stance: "retreat", buy: ["boots"] }), []);
  assert.ok(!ada.hero!.items.includes("boots"));
  assert.ok(run(s, 40).some((e) => e.type === "bought" && e.item === "boots"));
});

test("a fallen hero returns at base and the killer is paid", () => {
  const s = fresh(["slinger", "slinger", "mender", "mender"]);
  const juno = heroAt(s, 1), otto = heroAt(s, 3);
  juno.pos = { x: 50, y: 30 };
  otto.pos = { x: 55, y: 30 };
  otto.hp = 20;
  setOrder(s, 1, { stance: "attack", target: otto.id });
  setOrder(s, 3, { stance: "hold" });
  const events = run(s, 8);
  const kill = events.find((e) => e.type === "hero_killed");
  assert.ok(kill && kill.type === "hero_killed" && kill.hero === "otto" && kill.by === "juno");
  assert.equal(juno.hero!.kills, 1);
  assert.ok(juno.hero!.gold >= RULES.rewards.kill.gold);
  assert.ok(!otto.alive);
  const later = run(s, RULES.hero.respawnBase + RULES.hero.respawnPerLevel + 2);
  assert.ok(later.some((e) => e.type === "respawned" && e.hero === "otto"));
  assert.ok(otto.alive && dist(otto.pos, RULES.cores[1]) <= RULES.hero.baseRadius);
});
