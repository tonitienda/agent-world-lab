// Bots against bots, no agents: npx tsx packages/rts/examples/bot-match.ts [west] [east]
import { clock, eventCaption, RtsMatch, type BotKind } from "../src/index.js";
const [a = "balanced", b = "rush"] = process.argv.slice(2) as BotKind[];
const started = Date.now();
const m = new RtsMatch({ seats: [{ name: "West", team: "West", kind: a }, { name: "East", team: "East", kind: b }] });
m.finish();
const names = ["West", "East"];
for (const e of m.replay.events) { const l = eventCaption(e, (t) => names[t]); if (l && e.type !== "building_started") console.log(clock(e.tick), l); }
const s = m.state;
console.log(`${a} vs ${b}:`, m.replay.result, "uplink", s.uplink.map(Math.round), "mined", s.mined, "lost", s.lost, `${Date.now() - started} ms`, "frames", m.replay.frames.length, "bytes", JSON.stringify(m.replay).length);
if (process.env.OUT) { const { mkdirSync, writeFileSync } = await import("node:fs"); mkdirSync(process.env.OUT, { recursive: true }); writeFileSync(process.env.OUT + "/replay.json", JSON.stringify(m.replay)); }
