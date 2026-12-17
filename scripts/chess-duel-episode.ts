// A several-game chess episode (e.g. Claude vs Codex, best of three): joins each game's board video and
// narration into one production folder, like chess-narration.ts does for one game.
// Usage: tsx scripts/chess-duel-episode.ts <production dir> <game 1 video dir> <game 2 video dir> ...
//   Each video dir holds replay.json, narration.json and board.mp4 (packages/chess/examples/record.ts).
//   presenter-lines.json in the production dir may override card lines per game: {"1": {"intro": "...", "outro": "..."}, "3": {"end": "..."}}.
//   Record each game with CHESS_VOICE=<production dir> CHESS_VOICE_GAME=<n> once the WAVs exist, then rerun this.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { DEFAULT_PACING, type ChessReplay, type SoundCue } from "../packages/chess/src/index.js";
import { editPlan, narrationScript, type Narration, type ScriptLine } from "./chess-narration.js";
import { effectsStem } from "./chess-sfx.js";

type Game = { replay: ChessReplay; narration: Narration & { sounds?: SoundCue[] }; duration: number };
export type EpisodeLine = ScriptLine & { game: number };

const ordinal = ["one", "two", "three", "four", "five"];
const kindOf = (label: string) => (/codex/i.test(label) ? "Codex" : "Claude");

/** Running score after each game, keyed by player kind (Claude / Codex) so colours can swap. */
export function scores(replays: ChessReplay[]) {
  const score: Record<string, number> = { Claude: 0, Codex: 0 };
  return replays.map((r) => {
    if (r.result?.winner) score[kindOf(r.players[r.result.winner].label)] += 1;
    else if (r.result) (score.Claude += 0.5, score.Codex += 0.5);
    return { ...score };
  });
}

const fmt = (n: number) => (n % 1 ? `${Math.floor(n) || ""}½` : String(n));

/** Presenter lines for every game's cards: who has white, the result, and the running score. */
export function episodeCards(replays: ChessReplay[]): { intro: string; outro: string; end: string }[] {
  const after = scores(replays);
  const total = replays.length;
  return replays.map((r, i) => {
    const white = r.players.white.label, black = r.players.black.label;
    const last = i === total - 1;
    const intro = i === 0
      ? `${kindOf(white)} versus ${kindOf(black)}: ${ordinal[total - 1] ?? total} games, one board, no list of legal moves. Game one: ${white} has white.`
      : last && total > 2 ? `The decider. ${white} has white, ${black} has black.`
      : `Game ${ordinal[i] ?? i + 1}. Colours swap: ${white} has white.`;
    const moves = Math.ceil(r.moves.length / 2);
    const how = r.result?.termination.replace(/-/g, " ");
    const verdict = !r.result ? `The game stopped after ${moves} moves.`
      : r.result.winner ? `${r.players[r.result.winner].label} wins by ${how} in ${moves} moves.`
      : `A draw by ${how} after ${moves} moves.`;
    const s = after[i];
    const leader = s.Claude === s.Codex ? `It's ${fmt(s.Claude)} all.` : s.Claude > s.Codex
      ? `Claude ${last ? "takes the match" : "leads"}, ${fmt(s.Claude)} to ${fmt(s.Codex)}.`
      : `Codex ${last ? "takes the match" : "leads"}, ${fmt(s.Codex)} to ${fmt(s.Claude)}.`;
    return { intro, outro: `${verdict} ${leader}`, end: "Thanks for watching." };
  });
}

export function episodeScript(games: Game[], overrides: Record<string, Partial<Record<"intro" | "outro" | "end", string>>> = {}): EpisodeLine[] {
  const cards = episodeCards(games.map((g) => g.replay));
  const lines: Omit<EpisodeLine, "line" | "audio">[] = [];
  let offset = 0;
  games.forEach((g, i) => {
    const said = { ...cards[i], ...overrides[String(i + 1)] };
    for (const l of narrationScript(g.replay, g.narration)) {
      const { line: _line, audio: _audio, ...rest } = l;
      lines.push({ ...rest, at: Math.round((l.at + offset) * 1000) / 1000, text: l.voice === "presenter" ? said[l.kind as "intro" | "outro" | "end"] : l.text, game: i + 1 });
    }
    offset += g.duration;
  });
  return lines.map((l, i) => ({ ...l, line: i + 1, audio: `${i + 1}_Chapter_1.wav` }));
}

function probe(file: string, entries: string, stream = false): string {
  return execFileSync("ffprobe", ["-v", "error", ...(stream ? ["-select_streams", "v:0", "-count_frames"] : []), "-show_entries", entries, "-of", "csv=p=0", file], { encoding: "utf8" }).trim();
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const [outArg, ...gameArgs] = process.argv.slice(2);
  if (!outArg || !gameArgs.length) throw Error("Usage: tsx scripts/chess-duel-episode.ts <production dir> <game video dir>...");
  const outDir = resolve(outArg);
  const games: Game[] = gameArgs.map((dir) => ({
    replay: JSON.parse(readFileSync(join(dir, "replay.json"), "utf8")),
    narration: JSON.parse(readFileSync(join(dir, "narration.json"), "utf8")),
    duration: Number(probe(join(dir, "board.mp4"), "format=duration")),
  }));
  const presenterPath = join(outDir, "presenter-lines.json");
  const script = episodeScript(games, existsSync(presenterPath) ? JSON.parse(readFileSync(presenterPath, "utf8")) : {}).map((l) => ({
    ...l,
    source: l.voice === "agent"
      ? { kind: "recorded-public-commentary", game: l.game, file: join(gameArgs[l.game - 1], "replay.json"), ply: l.ply, field: l.kind }
      : { kind: "editorial-presenter", generator: existsSync(presenterPath) ? "presenter-lines.json" : "scripts/chess-duel-episode.ts:episodeCards" },
  }));
  mkdirSync(outDir, { recursive: true });
  writeFileSync(join(outDir, "narration.txt"), script.map((l) => l.text.replace(/\s+/g, " ")).join("\n") + "\n");
  writeFileSync(join(outDir, "narration-manifest.json"), JSON.stringify(script, null, 2) + "\n");
  writeFileSync(join(outDir, "expected-audio.txt"), script.map((l) => l.audio).join("\n") + "\n");
  const audioDir = join(dirname(outDir), "public", basename(outDir), "audio");
  const hasAudio = script.every((l) => existsSync(join(audioDir, l.audio)));
  const who = (l: EpisodeLine) => l.voice === "presenter" ? "PRESENTER" : (l.speaker ?? "agent").toUpperCase();
  writeFileSync(join(outDir, "recording-sheet.md"), [
    "# Narration recording sheet", "",
    `${script.length} clips over ${games.length} games. Master line N saves as N_Chapter_1.wav.`, "",
    "Agent clips are the players' public commentary and lines to each other, not verified analysis. Presenter clips are editorial copy. " +
      (hasAudio ? "Slots come from the current WAV durations." : "Timings are estimates until the WAVs exist."), "",
    ...script.flatMap((l) => [`## ${l.line}. ${who(l)} — game ${l.game} — ${l.audio}`, "",
      `Placement: ${l.at}s; slot: ${l.slot}s; ${l.ply === null ? l.kind + " card" : "ply " + l.ply + " (" + l.kind + ")"}.`, "", l.text.replace(/\s+/g, " "), ""]),
  ].join("\n"));
  for (const l of script) {
    const needs = hasAudio ? Number(probe(join(audioDir, l.audio), "format=duration")) : l.text.split(/\s+/).length / DEFAULT_PACING.wordsPerSecond;
    if (needs > l.slot + 0.05) console.warn(`line ${l.line} (game ${l.game}) needs ~${needs.toFixed(1)} s but has ${l.slot} s: ${l.text}`);
  }
  // One board video: the games back to back (same encoder settings, so a stream copy joins them).
  const video = join(dirname(outDir), "public", basename(outDir), "video");
  mkdirSync(video, { recursive: true });
  const list = join(video, "games.txt");
  writeFileSync(list, gameArgs.map((d) => `file '${resolve(d, "board.mp4")}'`).join("\n") + "\n");
  execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "concat", "-safe", "0", "-i", list, "-c", "copy", join(video, "board.mp4")]);
  const [rate, frames] = probe(join(video, "board.mp4"), "stream=r_frame_rate,nb_read_frames", true).split(",");
  const [num, den] = rate.split("/").map(Number);
  const planPath = join(outDir, "edit-plan.json");
  const previous = existsSync(planPath) ? JSON.parse(readFileSync(planPath, "utf8")) : {};
  const plan: Record<string, unknown> = editPlan(script, Number(frames), num / den, previous);
  // Sound effects: every game's cues (record.ts narration.json `sounds`) on one stem the length of the edit.
  if (games.every((g) => g.narration.sounds)) {
    let offset = 0;
    const cues = games.flatMap((g) => { const at = offset; offset += g.duration; return g.narration.sounds!.map((c) => ({ ...c, at: c.at + at })); });
    const effects = join(dirname(outDir), "public", basename(outDir), "effects");
    mkdirSync(effects, { recursive: true });
    effectsStem(cues, Number(frames) / (num / den), join(effects, "effects.wav"));
    plan.effects = { volume: 0.7, duck: true, ...previous.effects, file: "effects.wav" };
  }
  writeFileSync(planPath, JSON.stringify(plan, null, 2) + "\n");
  const final = scores(games.map((g) => g.replay)).at(-1)!;
  console.log(`${script.length} lines over ${games.length} games (Claude ${final.Claude}, Codex ${final.Codex}); board.mp4 ${frames} frames → ${video}`);
}
