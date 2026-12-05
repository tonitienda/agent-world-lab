// Turns one recorded Giantwake match into an episode: the spoken script, then the final video.
//
//   tsx scripts/giantwake-episode.ts script production/<episode>     script.json → narration-manifest.json, recording-sheet.md
//   npm run narration -- <episode>   (scripts/elevenlabs-narration.mjs)  voices → production/public/<episode>/audio
//   tsx scripts/giantwake-episode.ts render production/<episode> [--preview] [--still seconds] [--music file.mp3]
//
// script.json is the edit decision list, written by hand after watching the match:
//   { "replay": "episodes/<episode>/takes/take-00N/replay.json", "speed": 2, "slow": 0.35, "lines": [
//     { "presenter": "…", "card": "opening" },                       before the match: opening, rules or draft card
//     { "presenter": "…", "card": "rules", "highlight": ["cores", "towers"] },
//     { "pick": "ada" },                                             the agent's own line from the draft
//     { "say": "juno", "round": 12 },                                the line the agent spoke with that round's order, verbatim
//     { "note": "bram", "round": 14 },                               the private note to the partner, verbatim
//     { "presenter": "…", "at": "1:20" },                            an editorial line at a game clock time
//     any match line may set "slow" (game speed while it is spoken) to stretch a moment
//     { "presenter": "…", "card": "result" } ] }                     after the match
// Agent lines are never rewritten: the text always comes from the replay.
// While a line is spoken the match runs in slow motion; between lines it runs at `speed`.
// Without voice files the render uses estimated clip lengths and has music only (a preview).
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join, relative, resolve } from "node:path";
import { parseArgs } from "node:util";
import type { Replay } from "../packages/giantwake/src/index.js";
import { viewerHtml, type Cut } from "../packages/giantwake/src/viewer.js";
import { renderStill, renderVideo } from "./giantwake-render.js";

const root = resolve(import.meta.dirname, "..");
const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { preview: { type: "boolean", default: false }, still: { type: "string" }, music: { type: "string" }, workers: { type: "string" }, out: { type: "string" } },
});
const [command, folderArg] = positionals;
if (!["script", "render"].includes(command) || !folderArg) throw new Error("usage: giantwake-episode.ts script|render production/<episode> [options]");
const folder = resolve(folderArg), episode = basename(folder);

type ScriptLine = { presenter?: string; card?: string; highlight?: string[]; context?: string; focus?: string[]; at?: string; pick?: string; say?: string; note?: string; round?: number; slow?: number; settings?: { stability: number; similarityBoost: number } };
type Script = { replay: string; speed?: number; slow?: number; lines: ScriptLine[] };
type ManifestLine = { speaker: string; voice: "presenter" | "agent"; text: string; kind: string; card?: string; highlight?: string[]; context?: string; focus?: string[]; tick?: number; source?: string; slow?: number;
  line: number; audio: string; voiceSettings: { stability: number; similarityBoost: number } };

const script: Script = JSON.parse(readFileSync(join(folder, "script.json"), "utf8"));
const replay: Replay = JSON.parse(readFileSync(resolve(root, script.replay), "utf8"));
const TPS = replay.rules.tps;
const clockToTick = (clock: string) => { const [m, s] = clock.split(":").map(Number); return (m * 60 + s) * TPS; };
const tickToClock = (tick: number) => `${Math.floor(tick / TPS / 60)}:${String(Math.floor(tick / TPS) % 60).padStart(2, "0")}`;

function buildManifest(): ManifestLine[] {
  let phase: "before" | "match" | "after" = "before";
  return script.lines.map((l, i) => {
    const n = i + 1;
    const base = { ...(l.slow !== undefined ? { slow: l.slow } : {}), ...(l.context ? { context: l.context } : {}), ...(l.focus ? { focus: l.focus } : {}), line: n, audio: `${n}_Chapter_1.wav`, voiceSettings: l.settings ?? { stability: 0.4, similarityBoost: 0.75 } };
    const where = (what: string) => new Error(`script.json line ${n}: ${what}`);
    if (l.presenter !== undefined) {
      if (l.card && ["opening", "rules", "draft"].includes(l.card) && phase !== "before") throw where(`a ${l.card} card must come before the match`);
      if (l.card === "result" || l.card === "ending") phase = "after";
      else if (!l.card) { if (phase === "after") throw where("a line after the result needs a card"); if (!l.at) throw where("a presenter line during the match needs \"at\""); phase = "match"; }
      return { speaker: "presenter", voice: "presenter" as const, text: l.presenter, kind: l.card ? "card" : "news", ...(l.card ? { card: l.card } : { tick: clockToTick(l.at!) }), ...(l.highlight ? { highlight: l.highlight } : {}), ...base };
    }
    if (l.pick) {
      const seat = replay.seats.find((s) => s.hero === l.pick);
      if (!seat?.pickSay) throw where(`${l.pick} said nothing in the draft`);
      if (phase !== "before") throw where("draft picks come before the match");
      return { speaker: seat.hero, voice: "agent" as const, text: seat.pickSay, kind: "pick", card: "draft", source: `${script.replay}#seats.${seat.hero}.pickSay`, ...base };
    }
    const hero = l.say ?? l.note;
    const order = replay.orders.find((o) => o.hero === hero && o.round === l.round);
    const text = l.say ? order?.say : order?.note;
    if (!order || !text) throw where(`${hero} has no ${l.say ? "spoken line" : "note"} in round ${l.round}`);
    if (phase === "after") throw where("agent lines come before the result card");
    phase = "match";
    return { speaker: order.hero, voice: "agent" as const, text, kind: l.say ? "say" : "note", tick: order.tick, source: `${script.replay}#orders round ${order.round} ${order.hero} (${l.say ? "say" : "note"})`, ...base };
  });
}

const manifestFile = join(folder, "narration-manifest.json");
if (command === "script") {
  const manifest = buildManifest();
  for (let i = 1; i < manifest.length; i++) if ((manifest[i].tick ?? Infinity) < (manifest[i - 1].tick ?? -1) && manifest[i].tick !== undefined && manifest[i - 1].tick !== undefined) throw new Error(`script.json line ${i + 1} comes earlier in the match than line ${i}`);
  writeFileSync(manifestFile, JSON.stringify(manifest, null, 2) + "\n");
  const voices = JSON.parse(readFileSync(join(root, "production/voices.json"), "utf8")).speakers as Record<string, { name: string }>;
  const name = (hero: string) => replay.seats.find((s) => s.hero === hero)?.name ?? hero;
  const count = (who: string) => manifest.filter((m) => m.speaker === who).length;
  const sheet = [`# Giantwake: recording sheet`, "",
    `${manifest.length} clips: presenter ${count("presenter")}, ${replay.seats.map((s) => `${s.name} ${count(s.hero)}`).join(", ")}. Agent lines are verbatim from the match (\`${script.replay}\`, source on each line); presenter lines are editorial and must not be attributed to an agent.`, "",
    ...manifest.flatMap((m) => [
      `**${m.line}. ${m.voice === "presenter" ? "PRESENTER" : `AGENT · ${name(m.speaker)}`} (${voices[m.speaker]?.name ?? "no voice set"})** · ${m.card ? `card: ${m.card}` : tickToClock(m.tick!)}${m.kind === "note" ? " · private note to partner" : ""} · \`${m.audio}\`  `,
      `> ${m.text}  `, ...(m.source ? [`<sub>${m.source}</sub>`] : []), ""])];
  writeFileSync(join(folder, "recording-sheet.md"), sheet.join("\n"));
  const words = manifest.reduce((n, m) => n + m.text.split(/\s+/).length, 0);
  console.log(`${manifest.length} lines, ${words} words, ${manifest.reduce((n, m) => n + m.text.length, 0)} characters → ${relative(root, manifestFile)}`);
  process.exit(0);
}

// ---- render ----
const manifest: ManifestLine[] = JSON.parse(readFileSync(manifestFile, "utf8"));
if (JSON.stringify(manifest) !== JSON.stringify(buildManifest())) throw new Error("narration-manifest.json is out of date: run the script step again (and regenerate voices if text changed)");
const audioDir = join(root, "production/public", episode, "audio");
const audioMeta = existsSync(join(folder, "elevenlabs-audio.json")) ? (JSON.parse(readFileSync(join(folder, "elevenlabs-audio.json"), "utf8")).clips as { line: number; text: string; duration: number }[]) : [];
const voiced = manifest.every((m) => existsSync(join(audioDir, m.audio)) && audioMeta.find((c) => c.line === m.line)?.text === m.text);
if (!voiced && !values.preview && !values.still) throw new Error("voices are missing or do not match the script: generate them first, or pass --preview");
const estimate = (text: string) => Math.max(1.8, text.replace(/\[[^\]]*\]/g, "").split(/\s+/).length / 2.7 + 0.5);
const seconds = (m: ManifestLine) => (voiced ? audioMeta.find((c) => c.line === m.line)!.duration : estimate(m.text));

const SPEED = script.speed ?? 2, SLOW = script.slow ?? 0.35, GAP = 0.35;
const endG = replay.result!.ticks / TPS;
const cut: Cut = { duration: 0, gameStartV: 0, gameEndV: 0, segments: [], lines: [] };
let v = 0.6, g = 0;
const speak = (m: ManifestLine, moving: boolean) => {
  const d = seconds(m);
  cut.lines.push({ v0: v, v1: v + d, who: m.speaker, text: m.text.replace(/\[[^\]]*\]\s*/g, ""), kind: m.kind, ...(m.card ? { card: m.card } : {}), ...(m.highlight ? { highlight: m.highlight } : {}), ...(m.context ? { context: m.context } : {}), ...(m.focus ? { focus: m.focus } : {}), line: m.line });
  if (moving) { const g1 = Math.min(endG, g + (d + GAP) * (m.slow ?? SLOW)); cut.segments.push({ v0: v, v1: v + d + GAP, g0: g, g1 }); g = g1; }
  v += d + GAP;
};
const before = manifest.filter((m) => m.card && ["opening", "rules", "draft"].includes(m.card));
const during = manifest.filter((m) => m.tick !== undefined);
const after = manifest.filter((m) => m.card === "result" || m.card === "ending");
let lastCard = "";
for (const m of before) { if (m.card !== lastCard && lastCard) v += 0.5; lastCard = m.card!; speak(m, false); }
v += 0.6;
cut.gameStartV = v;
for (const m of during) {
  const anchor = Math.min(endG, m.tick! / TPS);
  if (anchor > g) { cut.segments.push({ v0: v, v1: v + (anchor - g) / SPEED, g0: g, g1: anchor }); v += (anchor - g) / SPEED; g = anchor; }
  speak(m, true);
}
// A finish that is only moments away plays out slowly instead of snapping past.
if (endG > g) { const pace = endG - g < 3 ? 0.5 : SPEED; cut.segments.push({ v0: v, v1: v + (endG - g) / pace, g0: g, g1: endG }); v += (endG - g) / pace; g = endG; }
cut.gameEndV = v;
v += 2.6;
for (const m of after) speak(m, false);
cut.duration = v + 2.5;
writeFileSync(join(folder, "timing.json"), JSON.stringify({ voiced, speed: SPEED, slow: SLOW, ...cut}, null, 2) + "\n");

const final = !values.preview;
const outDir = join(root, "production/output");
mkdirSync(outDir, { recursive: true });
const htmlFile = join(outDir, `${episode}${final ? "" : "-preview"}.html`);
writeFileSync(htmlFile, viewerHtml(replay, { speed: SPEED, cut, scale: final ? 2 : 1 }));
console.log(`${cut.lines.length} lines, ${cut.duration.toFixed(1)} s (${voiced ? "voiced" : "estimated clip lengths"}); match ${cut.gameStartV.toFixed(1)}–${cut.gameEndV.toFixed(1)} s`);
if (values.still) {
  const out = resolve(values.out ?? join(outDir, `${episode}-still-${values.still}.jpg`));
  writeFileSync(out, await renderStill(htmlFile, Number(values.still), final ? { width: 3840, height: 2160 } : {}));
  console.log(`still → ${out}`);
  process.exit(process.exitCode ?? 0);
}
const silent = join(outDir, `${episode}${final ? "" : "-preview"}.silent.mp4`);
await renderVideo(htmlFile, silent, { ...(final ? { fps: 60, width: 3840, height: 2160, crf: 17, quality: 0.95 } : { fps: 30 }), ...(values.workers ? { workers: Number(values.workers) } : {}) });

// Mix: voices at their cut times, music underneath, ducked while someone speaks (as in the Freeciv final).
const out = resolve(values.out ?? join(outDir, `${episode}${final ? "" : "-preview"}.mp4`));
const music = resolve(values.music ?? join(root, "production/public/episode-003/music/clean-soul.mp3"));
const total = cut.duration.toFixed(3);
const clips = voiced ? cut.lines : [];
const inputs = clips.flatMap((l) => ["-i", join(audioDir, `${l.line}_Chapter_1.wav`)]);
const delays = clips.map((l, k) => `[${k + 1}:a]aresample=48000,aformat=channel_layouts=mono,adelay=${Math.round(l.v0 * 1000)}:all=1[v${k}]`).join(";");
const bed = `[${clips.length + 1}:a]aresample=48000,aformat=channel_layouts=stereo,volume=0.30,atrim=duration=${total},afade=t=out:st=${Math.max(0, cut.duration - 3).toFixed(2)}:d=3`;
const graph = clips.length
  ? `${delays};${clips.map((_, k) => `[v${k}]`).join("")}amix=inputs=${clips.length}:normalize=0:dropout_transition=0,apad,atrim=duration=${total},asplit=2[sp][key];` +
    `${bed}[bed];[bed][key]sidechaincompress=threshold=0.02:ratio=8:attack=20:release=400[duck];[sp]pan=stereo|c0=c0|c1=c0,volume=1.4[spk];[duck][spk]amix=inputs=2:normalize=0:dropout_transition=0,alimiter=limit=0.89:level=disabled[mix]`
  : `${bed}[mix]`;
execFileSync("ffmpeg", ["-loglevel", "error", "-y", "-i", silent, ...inputs, "-stream_loop", "-1", "-i", music, "-filter_complex", graph,
  "-map", "0:v", "-map", "[mix]", "-c:v", "copy", "-c:a", "aac", "-b:a", "192k", "-t", total, "-movflags", "+faststart", out], { stdio: "inherit" });
console.log(`episode → ${out}`);
process.exit(process.exitCode ?? 0);
