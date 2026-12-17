// Record a chess replay as an MP4. Needs rsvg-convert and ffmpeg on PATH.
// Usage:
//   tsx examples/record.ts <outDir> [replay.json]          record an existing replay (e.g. a Claude game)
//   tsx examples/record.ts <outDir> --engines 1500,2000    play Stockfish vs Stockfish first (white,black Elo)
// Env: CHESS_TITLE, CHESS_CHANNEL (intro and end wordmark), CHESS_NEXT (outro hook), CHESS_ANALYSIS_DEPTH (default 18; 0 skips analysis),
//      CHESS_PACING (JSON pacing overrides), CHESS_VOICE (production/<episode> folder: time cards and cues from its recorded WAVs, see scripts/chess-narration.ts).
// Writes board.mp4, replay.json, analysis.json (cached between runs) and narration.json (card and cue timestamps).
import { execFile, execFileSync } from "node:child_process";
import { existsSync, linkSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import { basename, dirname, join } from "node:path";
import { promisify } from "node:util";
import {
  analyseReplay, buildStory, DEFAULT_PACING, playEngines, renderEnd, renderFrame, renderIntro, renderOutro, replayPositions,
  type Analysis, type ChessReplay, type Voicing,
} from "../src/index.js";

const run = promisify(execFile);
const FPS = 30;

const outDir = process.argv[2] ?? "out";
const source = process.argv[3];
let replay: ChessReplay;
if (source === "--engines") {
  const [w, b] = (process.argv[4] ?? "1500,2000").split(",").map(Number);
  console.log(`Playing Stockfish ${w} (white) vs Stockfish ${b} (black)…`);
  replay = await playEngines({ white: { elo: w }, black: { elo: b } });
} else if (source) {
  replay = JSON.parse(readFileSync(source, "utf8"));
} else throw Error("Pass a replay.json or --engines <whiteElo,blackElo>");

mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, "replay.json"), JSON.stringify(replay, null, 2));
const positions = replayPositions(replay);
const title = process.env.CHESS_TITLE ?? "Episode 003 · Chess";
const next = process.env.CHESS_NEXT;
const channel = process.env.CHESS_CHANNEL ?? "The Agent Terrarium";

// Analysis drives the win bar, callouts and pacing; reuse it while the game and depth are unchanged.
const depth = Number(process.env.CHESS_ANALYSIS_DEPTH ?? 18);
const analysisPath = join(outDir, "analysis.json");
let analysis: Analysis | null = null;
if (depth > 0) {
  const cached: Analysis | null = existsSync(analysisPath) ? JSON.parse(readFileSync(analysisPath, "utf8")) : null;
  if (cached && cached.depth === depth && cached.positions.length === positions.length) analysis = cached;
  else {
    console.log(`Analysing ${replay.moves.length} plies at depth ${depth}…`);
    analysis = await analyseReplay(replay, { depth });
    writeFileSync(analysisPath, JSON.stringify(analysis, null, 2));
  }
}

// Recorded narration: the manifest maps each WAV to its card or cue (production/public/<episode>/audio).
const voicing: Voicing = {};
if (process.env.CHESS_VOICE) {
  const folder = process.env.CHESS_VOICE;
  const audio = join(dirname(folder), "public", basename(folder), "audio");
  // CHESS_VOICE_GAME: in a several-game episode, only that game's lines (manifest `game`) time this video.
  const game = process.env.CHESS_VOICE_GAME ? Number(process.env.CHESS_VOICE_GAME) : null;
  const manifest: { kind: string; ply: number | null; audio: string; game?: number }[] = (JSON.parse(readFileSync(join(folder, "narration-manifest.json"), "utf8")) as { kind: string; ply: number | null; audio: string; game?: number }[])
    .filter((line) => game === null || line.game === game);
  voicing.cues = {};
  voicing.messages = {};
  for (const line of manifest) {
    const file = join(audio, line.audio);
    if (!existsSync(file)) continue;
    const seconds = Number(execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", file], { encoding: "utf8" }));
    if (line.kind === "intro" || line.kind === "outro" || line.kind === "end") voicing[line.kind] = seconds;
    else if (line.ply !== null && line.kind === "message") voicing.messages[line.ply] = seconds;
    else if (line.ply !== null) voicing.cues[line.ply] = seconds;
  }
  console.log(`Timing from ${Object.keys(voicing.cues).length} cue recordings in ${audio}`);
}

// CHESS_PACING: JSON overrides of DEFAULT_PACING, e.g. {"allRationales":false,"end":0} for a tighter cut.
const pacing = { ...DEFAULT_PACING, ...(process.env.CHESS_PACING ? JSON.parse(process.env.CHESS_PACING) : {}) };
const story = buildStory(replay, analysis, pacing, voicing);
const slot = (kind: string) => {
  let start = 0;
  for (const s of story.segments) { if (s.kind === kind) return { start, duration: s.duration }; start += s.duration; }
};
// Sound-effect events on the same frame-snapped clock as the video: a piece lands at the end of its slide.
const events: { at: number; kind: "intro" | "move" | "illegal" | "outro"; ply?: number; san?: string }[] = [];
{
  let at = 0;
  for (const seg of story.segments) {
    const start = Math.round(at * FPS) / FPS;
    at += seg.duration;
    const end = Math.round(at * FPS) / FPS;
    if (seg.kind === "intro" || seg.kind === "outro") events.push({ at: start, kind: seg.kind });
    else if (seg.kind === "board" && seg.illegal) events.push({ at: start, kind: "illegal" });
    else if (seg.kind === "board" && seg.animate && seg.ply > 0) events.push({ at: end, kind: "move", ply: seg.ply, san: replay.moves[seg.ply - 1].san });
  }
}
writeFileSync(join(outDir, "narration.json"), JSON.stringify({
  duration: story.duration, intro: slot("intro"), outro: slot("outro"), end: slot("end"), cues: story.cues, events,
}, null, 2));

const ease = (t: number) => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2);
const whiteWin = (ply: number, t: number) => {
  if (!analysis) return undefined;
  const to = analysis.positions[ply].white;
  if (ply === 0 || t >= 1) return to;
  const from = analysis.positions[ply - 1].white;
  return from + (to - from) * ease(t);
};

// Every frame's SVG; identical frames (most holds) are rendered once and hard-linked.
const svgs: string[] = [];
// Segment boundaries snap to frames on the cumulative clock, so narration cues stay in sync.
let elapsed = 0;
for (const seg of story.segments) {
  const first = Math.round(elapsed * FPS);
  elapsed += seg.duration;
  const n = Math.round(elapsed * FPS) - first;
  for (let k = 0; k < n; k++) {
    const clock = (first + k) / FPS;
    const progress = (k + 1) / n;
    if (seg.kind === "board") {
      const t = seg.animate ? progress : 1;
      svgs.push(renderFrame(replay, {
        ply: seg.ply, t, positions, title, caption: seg.caption, toOpponent: seg.toOpponent, callout: seg.callout, calloutAge: k / FPS,
        illegal: seg.illegal, thinking: seg.thinking, clock, whiteWin: whiteWin(seg.ply, t),
      }));
    } else if (seg.kind === "intro") svgs.push(renderIntro(replay, { title, channel, t: progress }));
    else if (seg.kind === "outro") svgs.push(renderOutro(replay, analysis, { title, next, t: progress }));
    else svgs.push(renderEnd(replay, { channel, t: progress }));
  }
}

const started = Date.now();
const dir = join(outDir, "frames");
rmSync(dir, { recursive: true, force: true });
mkdirSync(dir);
const framePath = (k: number) => join(dir, `${String(k).padStart(5, "0")}.png`);
const firstSeen = new Map<string, number>();
const unique: number[] = [];
svgs.forEach((svg, k) => { if (!firstSeen.has(svg)) (firstSeen.set(svg, k), unique.push(k)); });
let cursor = 0;
const worker = async () => {
  for (let i = cursor++; i < unique.length; i = cursor++) {
    const k = unique[i];
    const svgPath = framePath(k).replace(/png$/, "svg");
    writeFileSync(svgPath, svgs[k]);
    await run("rsvg-convert", ["-o", framePath(k), svgPath]);
    rmSync(svgPath);
  }
};
await Promise.all(Array.from({ length: availableParallelism() }, worker));
svgs.forEach((svg, k) => { const first = firstSeen.get(svg)!; if (first !== k) linkSync(framePath(first), framePath(k)); });

const video = join(outDir, "board.mp4");
execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-framerate", String(FPS), "-i", join(dir, "%05d.png"),
  "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "18", "-movflags", "+faststart", video]);
rmSync(dir, { recursive: true });
const result = replay.result;
console.log(`${replay.moves.length} plies, ${result ? `${result.winner ?? "draw"} (${result.termination})` : "unfinished"}`);
console.log(`${video}: ${story.duration.toFixed(1)} s, ${svgs.length} frames (${unique.length} unique), ${story.cues.length} narration cues, ${((Date.now() - started) / 1000).toFixed(0)} s`);
