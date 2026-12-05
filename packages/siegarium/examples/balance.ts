// Every team pairing, bots against bots: win counts per class and match lengths. A mirror match must be a draw.
import { createBot, createMatch, RULES, setOrder, step, type HeroClass } from "../src/index.js";

const classes: HeroClass[] = ["bulwark", "slinger", "mender", "sapper"];
const pairs: [HeroClass, HeroClass][] = [];
for (const a of classes) for (const b of classes) pairs.push([a, b]);
const wins: Record<string, number> = {}, played: Record<string, number> = {};
const lengths: number[] = [];
const side = [0, 0];
let draws = 0, games = 0, mirrorsDrawn = 0, mirrors = 0;
const reasons: Record<string, number> = {};
for (const left of pairs) for (const right of pairs) {
  const s = createMatch([...left, ...right].map((cls, i) => ({ name: ["Ada", "Juno", "Bram", "Otto"][i], cls })));
  const bots = [0, 1, 2, 3].map((seat) => createBot(seat % 2 === 0 ? "pusher" : "roamer", seat));
  while (!s.over) {
    if (s.tick % RULES.roundTicks === 0) bots.forEach((bot, seat) => setOrder(s, seat, bot(s)));
    step(s);
  }
  games++;
  lengths.push(s.tick / RULES.tps);
  reasons[s.reason!] = (reasons[s.reason!] ?? 0) + 1;
  const mirror = left.join() === right.join();
  if (mirror) { mirrors++; if (s.winner === null) mirrorsDrawn++; }
  if (s.winner === null) draws++; else side[s.winner]++;
  if (mirror) console.log("mirror", left.join(), "winner", s.winner, s.reason, s.tick / RULES.tps);
  for (const [team, pair] of [[0, left], [1, right]] as const) for (const cls of pair) {
    played[cls] = (played[cls] ?? 0) + 1;
    if (s.winner === team) wins[cls] = (wins[cls] ?? 0) + 1;
  }
}
console.log("wins by side", side);
lengths.sort((a, b) => a - b);
console.log(`${games} games, ${draws} draws, mirrors drawn ${mirrorsDrawn}/${mirrors}`, reasons);
console.log(`length s: min ${lengths[0]} median ${lengths[lengths.length >> 1]} max ${lengths[lengths.length - 1]}`);
for (const cls of classes) console.log(`  ${cls}: ${((100 * (wins[cls] ?? 0)) / played[cls]).toFixed(0)}% wins`);
