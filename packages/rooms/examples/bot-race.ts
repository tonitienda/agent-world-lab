// Two bots race through the same house: npx tsx packages/rooms/examples/bot-race.ts [seed]
import { RoomsMatch } from "../src/index.js";
const seed = Number(process.argv[2] ?? 7);
const m = new RoomsMatch({ seed, seats: [{ name: "West", team: "A", kind: "bot" }, { name: "East", team: "B", kind: "bot" }] });
m.playBot(0); m.playBot(1, "bold");
console.log("secret", m.replay.secret.join(" "), "clues", m.replay.clues.length);
for (const c of m.replay.clues) console.log("  ", c);
console.log(JSON.stringify(m.replay.result), "steps", m.replay.steps.length);
if (process.env.OUT) { const { mkdirSync, writeFileSync } = await import("node:fs"); mkdirSync(process.env.OUT, { recursive: true }); writeFileSync(process.env.OUT + "/replay.json", JSON.stringify(m.replay)); }
