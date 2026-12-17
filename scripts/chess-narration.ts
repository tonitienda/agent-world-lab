// Turn a recorded chess video's narration.json into the episode's voice script: a presenter line over
// the intro, outro and end cards, and the agent's own words at each cue. One line per WAV, numbered for
// production/public/<episode>/audio/<line>_Chapter_1.wav. Re-record the video with CHESS_VOICE once the
// WAVs exist so every slot fits its real recording, then run this again to refresh the timings.
// It also copies board.mp4 into production/public/<episode>/video/ and writes the Motion Canvas edit plan:
// one full-frame shot of the board video with every line placed, keeping the plan's title and music.
// Usage: tsx scripts/chess-narration.ts <video dir> <production dir>   (reads replay.json + narration.json)
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { DEFAULT_PACING, VOICE_LEAD, type ChessReplay, type NarrationCue, type Termination } from "../packages/chess/src/index.js";

type Slot = { start: number; duration: number };
export type Narration = { duration: number; intro: Slot; outro: Slot; end?: Slot; cues: NarrationCue[] };
export type ScriptLine = {
  line: number;
  voice: "presenter" | "agent";
  /** Character voice in a two-agent game (production/voices.json speakers), e.g. "ada" or "bram". */
  speaker?: string;
  /** Seconds into board.mp4 where the line starts, and the time it has before the next beat. */
  at: number;
  slot: number;
  ply: number | null;
  kind: "intro" | "outro" | "end" | NarrationCue["kind"];
  text: string;
  audio: string;
};

const TERMINATIONS: Record<Termination, string> = {
  checkmate: "checkmate", stalemate: "stalemate", resignation: "resignation", "move-limit": "the move limit",
  "insufficient-material": "insufficient material", "threefold-repetition": "repetition", "fifty-move-rule": "the fifty-move rule",
  "illegal-move-forfeit": "forfeit, after too many illegal moves", agreement: "agreement",
};

export function presenterLines(replay: ChessReplay): { intro: string; outro: string; end: string } {
  const sides = ["white", "black"] as const;
  const agents = sides.filter((s) => replay.players[s].kind === "agent");
  const agent = agents[0];
  const other = agent === "white" ? "black" : "white";
  const name = agent ? replay.players[agent].label : replay.players.white.label;
  const rival = agent ? replay.players[other].label : replay.players.black.label;
  const duel = agents.length === 2;
  const intro = duel
    ? `${replay.players.white.label} has white, ${replay.players.black.label} has black. One board, and no list of legal moves for either of them.`
    : agent
    ? `${name} versus ${rival}. No list of legal moves, just the board.`
    : `${replay.players.white.label} plays ${replay.players.black.label}.`;
  const moves = Math.ceil(replay.moves.length / 2);
  const tried = (side: "white" | "black") => replay.illegal.filter((a) => a.side === side).length;
  const result = replay.result;
  const how = result ? TERMINATIONS[result.termination] : null;
  const verdict = !result ? `The game stopped after ${moves} moves.`
    : result.winner ? `${replay.players[result.winner].label} wins by ${how} after ${moves} moves.`
    : `A draw by ${how} after ${moves} moves.`;
  const plural = (n: number) => `${n} illegal move${n === 1 ? "" : "s"}`;
  const outro = duel
    ? `${verdict} Illegal moves tried: ${replay.players.white.label} ${tried("white")}, ${replay.players.black.label} ${tried("black")}.`
    : agent ? `${verdict} Along the way, it tried ${plural(tried(agent))}.` : verdict;
  return { intro, outro, end: "Thanks for watching." };
}

/** In a two-agent game each side gets its own character voice (Claude: Ada, Codex: Bram). */
export function speakerFor(replay: ChessReplay, ply: number): string | undefined {
  const sides = ["white", "black"] as const;
  if (sides.some((s) => replay.players[s].kind !== "agent")) return undefined;
  const id = replay.players[replay.moves[ply - 1]?.side ?? "white"].id;
  return id.startsWith("codex") ? "bram" : id.endsWith("-black") ? "bram" : "ada";
}

export function narrationScript(replay: ChessReplay, narration: Narration): ScriptLine[] {
  const said = presenterLines(replay);
  const r = (n: number) => Math.round(n * 1000) / 1000;
  const card = (kind: "intro" | "outro" | "end", slot: Slot) =>
    ({ voice: "presenter" as const, at: r(slot.start + VOICE_LEAD), slot: r(slot.duration - VOICE_LEAD), ply: null, kind, text: said[kind] });
  const lines: Omit<ScriptLine, "line" | "audio">[] = [
    card("intro", narration.intro),
    ...narration.cues.map((c) => {
      const speaker = speakerFor(replay, c.ply);
      return { voice: "agent" as const, ...(speaker ? { speaker } : {}), at: r(c.start), slot: r(c.duration), ply: c.ply, kind: c.kind, text: c.text };
    }),
    card("outro", narration.outro),
    ...(narration.end ? [card("end", narration.end)] : []),
  ];
  return lines.map((l, i) => ({ line: i + 1, ...l, audio: `${i + 1}_Chapter_1.wav` }));
}

/** The board video already carries its cards, so the edit is one shot with the voice script laid over it. */
export function editPlan(script: ScriptLine[], frames: number, fps: number, previous: { title?: string; music?: unknown; effects?: unknown } = {}) {
  const duration = frames / fps;
  return {
    version: 2,
    ...(previous.title ? { title: previous.title } : {}),
    fps,
    ...(previous.music ? { music: previous.music } : {}),
    ...(previous.effects ? { effects: previous.effects } : {}),
    cameras: [{ id: "board", file: "board.mp4" }],
    segments: [{
      id: "game", kind: "shot", duration,
      narration: script.map((l) => ({ line: l.line, audio: l.audio, at: l.at })),
      shot: { kind: "full", cameras: ["board"], start: 0, duration },
    }],
  };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const [videoDir, outDir] = process.argv.slice(2).map((p) => resolve(p));
  if (!videoDir || !outDir) throw Error("Usage: tsx scripts/chess-narration.ts <video dir> <production dir>");
  const replay = JSON.parse(readFileSync(join(videoDir, "replay.json"), "utf8")) as ChessReplay;
  const narration = JSON.parse(readFileSync(join(videoDir, "narration.json"), "utf8")) as Narration;
  const presenterPath = join(outDir, "presenter-lines.json");
  const presenter: Partial<Record<"intro" | "outro" | "end", string>> = existsSync(presenterPath)
    ? JSON.parse(readFileSync(presenterPath, "utf8")) : {};
  const rawPath = join(videoDir, "session/replay.json");
  const rawReplay: ChessReplay = existsSync(rawPath) ? JSON.parse(readFileSync(rawPath, "utf8")) : replay;
  const script = narrationScript(replay, narration).map((line) => ({
    ...line,
    text: line.voice === "presenter" ? presenter[line.kind as "intro" | "outro" | "end"] ?? line.text : line.text,
    source: line.voice === "agent"
      ? { kind: "recorded-public-commentary", file: relative(outDir, join(videoDir, "replay.json")), ply: line.ply, field: line.kind,
          origin: line.kind === "rationale" && !rawReplay.moves[(line.ply ?? 1) - 1]?.rationale
            ? "transcript.jsonl: public assistant text before the move (harvested by chess-rationale.ts)"
            : "session/replay.json: make_move public " + line.kind }
      : { kind: "editorial-presenter", generator: existsSync(presenterPath) ? "presenter-lines.json" : "scripts/chess-narration.ts:presenterLines", verifiedAgainst: relative(outDir, join(videoDir, "replay.json")) },
  }));
  mkdirSync(outDir, { recursive: true });
  writeFileSync(join(outDir, "narration.txt"), script.map((l) => l.text.replace(/\s+/g, " ")).join("\n") + "\n");
  writeFileSync(join(outDir, "narration-manifest.json"), JSON.stringify(script, null, 2) + "\n");
  writeFileSync(join(outDir, "expected-audio.txt"), script.map((l) => l.audio).join("\n") + "\n");
  // Speaker subsets retain master IDs: their rows must never be renumbered for WAV export.
  for (const voice of ["agent", "presenter"] as const) {
    const lines = script.filter((l) => l.voice === voice);
    writeFileSync(join(outDir, `narration-${voice}.txt`), lines.map((l) => l.text.replace(/\s+/g, " ")).join("\n") + "\n");
    writeFileSync(join(outDir, `narration-${voice}-files.json`), JSON.stringify(lines.map((l, i) => ({
      row: i + 1, line: l.line, audio: l.audio, text: l.text,
    })), null, 2) + "\n");
  }
  const agentCount = script.filter((l) => l.voice === "agent").length;
  const audioDir = join(dirname(outDir), "public", basename(outDir), "audio");
  const hasAudio = script.every((l) => existsSync(join(audioDir, l.audio)));
  writeFileSync(join(outDir, "recording-sheet.md"), [
    "# Narration recording sheet", "",
    `${script.length} clips total: ${agentCount} AGENT, ${script.length - agentCount} PRESENTER.`, "",
    "Generate one whole clip per entry. Master line N saves as N_Chapter_1.wav; speaker subsets retain these master IDs.", "",
    "Agent clips are public commentary from the recorded game, not verified analysis. Presenter clips are editorial copy. " +
      (hasAudio ? "Slots have been rebuilt from the current WAV durations; replacement audio requires another timing pass." : "Timings are estimates until the complete WAV set is supplied."), "",
    ...script.flatMap((l) => [
      `## ${l.line}. ${l.voice.toUpperCase()} — ${l.audio}`, "",
      `Placement: ${l.at}s; slot: ${l.slot}s; ${l.ply === null ? l.kind + " card" : "before ply " + l.ply + " (" + l.kind + ")"}.`, "",
      l.text.replace(/\s+/g, " "), "",
    ]),
  ].join("\n"));
  for (const l of script) {
    const needs = hasAudio
      ? Number(execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", join(audioDir, l.audio)], { encoding: "utf8" }))
      : l.text.split(/\s+/).length / DEFAULT_PACING.wordsPerSecond;
    if (needs > l.slot) console.warn(`line ${l.line} needs ~${needs.toFixed(1)} s but has ${l.slot} s: ${l.text}`);
  }
  console.log(`${script.length} lines (${script.filter((l) => l.voice === "presenter").length} presenter) → ${outDir}`);

  const video = join(dirname(outDir), "public", basename(outDir), "video");
  mkdirSync(video, { recursive: true });
  copyFileSync(join(videoDir, "board.mp4"), join(video, "board.mp4"));
  const [rate, frames] = execFileSync("ffprobe", ["-v", "error", "-select_streams", "v:0", "-count_frames",
    "-show_entries", "stream=r_frame_rate,nb_read_frames", "-of", "csv=p=0", join(video, "board.mp4")], { encoding: "utf8" }).trim().split(",");
  const [num, den] = rate.split("/").map(Number);
  const planPath = join(outDir, "edit-plan.json");
  const previous = existsSync(planPath) ? JSON.parse(readFileSync(planPath, "utf8")) : {};
  writeFileSync(planPath, JSON.stringify(editPlan(script, Number(frames), num / den, previous), null, 2) + "\n");
  console.log(`board.mp4 (${frames} frames) → ${video}; ${planPath}`);
}
