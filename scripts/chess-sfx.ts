// Sound effects for a chess episode: one effects stem across all games' board videos, from the move events
// that packages/chess/examples/record.ts writes into each narration.json. Adds `effects` to the edit plan.
// Usage: tsx scripts/chess-sfx.ts <production dir> <game 1 video dir> <game 2 video dir> ...
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { mixChessSfx, moveSfx, type ChessSfxCue } from "../packages/chess/src/index.js";
import { pcmWav } from "../src/detonarium/sfx.js";

type Event = { at: number; kind: "intro" | "move" | "illegal" | "outro"; san?: string };
const [outArg, ...dirs] = process.argv.slice(2);
if (!outArg || !dirs.length) throw Error("Usage: tsx scripts/chess-sfx.ts <production dir> <game video dir>...");
const outDir = resolve(outArg);
const seconds = (file: string) => Number(execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", file], { encoding: "utf8" }));

const cues: ChessSfxCue[] = [];
let offset = 0;
for (const dir of dirs) {
  const { events } = JSON.parse(readFileSync(join(dir, "narration.json"), "utf8")) as { events?: Event[] };
  if (!events) throw Error(`${dir}/narration.json has no events: record the game again`);
  for (const e of events) {
    const at = offset + e.at;
    if (e.kind === "intro") cues.push({ at: at + 0.05, kind: "whoosh" });
    else if (e.kind === "outro") cues.push({ at: at + 0.1, kind: "result" });
    else if (e.kind === "illegal") cues.push({ at, kind: "illegal" });
    else for (const kind of moveSfx(e.san!)) cues.push({ at: kind === "mate" ? at + 0.15 : at - 0.01, kind });
  }
  offset += seconds(join(dir, "board.mp4"));
}
const media = join(dirname(outDir), "public", basename(outDir));
mkdirSync(join(media, "effects"), { recursive: true });
writeFileSync(join(media, "effects", "chess-sfx.wav"), pcmWav(mixChessSfx(cues, offset)));
const planPath = join(outDir, "edit-plan.json");
const plan = JSON.parse(readFileSync(planPath, "utf8"));
plan.effects = { file: "chess-sfx.wav", volume: plan.effects?.volume ?? 0.8, duck: plan.effects?.duck ?? true };
writeFileSync(planPath, JSON.stringify(plan, null, 2) + "\n");
console.log(`${cues.length} sound effects over ${offset.toFixed(1)} s → ${join(media, "effects", "chess-sfx.wav")}`);
