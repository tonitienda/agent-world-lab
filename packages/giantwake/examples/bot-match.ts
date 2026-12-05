// Plays bots against bots and prints how the matches went: the quickest way to see what a rule change does.
// Usage: tsx examples/bot-match.ts [classes for seats 0-3, comma separated] [bot kinds, comma separated]
import { createBot, createMatch, heroes, RULES, setOrder, step, type BotKind, type HeroClass, type MatchEvent } from "../src/index.js";

const classes = (process.argv[2] ?? "bulwark,slinger,sapper,mender").split(",") as HeroClass[];
const kinds = (process.argv[3] ?? "pusher,roamer,pusher,roamer").split(",") as BotKind[];
const names = ["Ada", "Juno", "Bram", "Otto"];
const s = createMatch(classes.map((cls, i) => ({ name: names[i], cls })));
const bots = kinds.map((kind, seat) => createBot(kind, seat));
const all: MatchEvent[] = [];
while (!s.over) {
  if (s.tick % RULES.roundTicks === 0) bots.forEach((bot, seat) => setOrder(s, seat, bot(s), all));
  all.push(...step(s));
}
const clock = (tick: number) => `${Math.floor(tick / RULES.tps / 60)}:${String(Math.floor(tick / RULES.tps) % 60).padStart(2, "0")}`;
for (const e of all) {
  if (["hero_killed", "tower_destroyed", "lantern_captured", "match_over", "core_exposed", "giant_slain"].includes(e.type)) console.log(clock(e.tick), JSON.stringify({ ...e, tick: undefined, pos: undefined }));
}
console.log(`ended ${clock(s.tick)} winner=${s.winner} (${s.reason})`);
for (const u of heroes(s)) console.log(`  ${u.hero!.name} ${u.hero!.cls} L${u.hero!.level} K/D/A ${u.hero!.kills}/${u.hero!.deaths}/${u.hero!.assists} gold ${Math.floor(u.hero!.gold)} items ${u.hero!.items.join(",")}`);
for (const u of s.units.filter((u) => u.kind === "tower" || u.kind === "core")) console.log(`  ${u.id} ${Math.round(u.hp)}/${u.maxHp}`);
