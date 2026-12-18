// Turns one recorded Relay War match into an episode: the spoken script, then the final video.
//
//   tsx scripts/rts-episode.ts script production/<episode>      script.json → narration-manifest.json, recording-sheet.md
//   npm run narration -- <episode>   (scripts/elevenlabs-narration.mjs, on the Mac)  voices → production/public/<episode>/audio
//   tsx scripts/rts-episode.ts render production/<episode> [--preview] [--still seconds] [--music file.mp3] [--workers n]
//
// script.json is the edit decision list, written after watching the match:
//   { "replay": "production/relay-war/take-001/replay.json", "speed": 5, "slow": 0.8, "lines": [
//     { "presenter": "…", "card": "opening" },                         title card
//     { "presenter": "…", "card": "rules", "highlight": ["relay"] },   one way-to-win card each: relay, array, spire
//     { "say": "ada", "round": 12, "context": "…" },                    the agent's line from that round, verbatim
//     { "presenter": "…", "at": "4:30" },                               an editorial line at a game clock time
//     { "presenter": "…", "card": "result" } ] }                        after the match (result, ending)
// Agent lines are never rewritten: the text always comes from the replay. While a line is spoken the match runs at
// `slow` game seconds per video second (a line may set its own), between lines at `speed`.
// Without voice files the render uses estimated clip lengths (a preview with effects and music only).
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join, relative, resolve } from "node:path";
import { parseArgs } from "node:util";
import type { Replay } from "../packages/rts/src/index.js";
import { cuesFor, mix, wav } from "../packages/rts/src/sfx.js";
import type { Cut } from "../packages/rts/src/viewer.js";
import { viewer3dHtml } from "../packages/rts/src/viewer3d.js";
import { renderStill, renderVideo } from "./giantwake-render.js";

const root = resolve(import.meta.dirname, "..");
const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { preview: { type: "boolean", default: false }, still: { type: "string" }, music: { type: "string" }, workers: { type: "string" }, out: { type: "string" } },
});
const [command, folderArg] = positionals;
if (!["script", "render"].includes(command) || !folderArg) throw new Error("usage: rts-episode.ts script|render production/<episode> [options]");
const folder = resolve(folderArg), episode = basename(folder);

type ScriptLine = { presenter?: string; card?: string; highlight?: string[]; context?: string; at?: string; say?: string; round?: number; slow?: number; settings?: { stability: number; similarityBoost: number } };
type Script = { replay: string; speed?: number; slow?: number; lines: ScriptLine[] };
type ManifestLine = { speaker: string; voice: "presenter" | "agent"; text: string; kind: string; card?: string; highlight?: string[]; context?: string; tick?: number; source?: string; slow?: number;
  line: number; audio: string; voiceSettings: { stability: number; similarityBoost: number } };

const script: Script = JSON.parse(readFileSync(join(folder, "script.json"), "utf8"));
const replay: Replay = JSON.parse(readFileSync(resolve(root, script.replay), "utf8"));
const TPS = replay.rules.tps;
const clockToTick = (clock: string) => { const [m, s] = clock.split(":").map(Number); return (m * 60 + s) * TPS; };
const tickToClock = (tick: number) => `${Math.floor(tick / TPS / 60)}:${String(Math.floor(tick / TPS) % 60).padStart(2, "0")}`;
const seatOf = (speaker: string) => replay.seats.findIndex((s) => s.name.toLowerCase() === speaker);

function buildManifest(): ManifestLine[] {
  let phase: "before" | "match" | "after" = "before";
  return script.lines.map((l, i) => {
    const n = i + 1;
    const base = { ...(l.slow !== undefined ? { slow: l.slow } : {}), ...(l.context ? { context: l.context } : {}), line: n, audio: `${n}_Chapter_1.wav`, voiceSettings: l.settings ?? { stability: 0.4, similarityBoost: 0.75 } };
    const where = (what: string) => new Error(`script.json line ${n}: ${what}`);
    if (l.presenter !== undefined) {
      if (l.card && ["opening", "rules"].includes(l.card) && phase !== "before") throw where(`a ${l.card} card must come before the match`);
      if (l.card === "result" || l.card === "ending") phase = "after";
      else if (!l.card) { if (phase === "after") throw where("a line after the result needs a card"); if (!l.at) throw where("a presenter line during the match needs \"at\""); phase = "match"; }
      return { speaker: "presenter", voice: "presenter" as const, text: l.presenter, kind: l.card ? "card" : "news", ...(l.card ? { card: l.card } : { tick: clockToTick(l.at!) }), ...(l.highlight ? { highlight: l.highlight } : {}), ...base };
    }
    const seat = seatOf(l.say ?? "");
    const order = replay.orders.find((o) => o.seat === seat && o.round === l.round);
    if (seat < 0 || !order?.say) throw where(`${l.say} has no spoken line in round ${l.round}`);
    if (phase === "after") throw where("agent lines come before the result card");
    phase = "match";
    return { speaker: l.say!, voice: "agent" as const, text: order.say, kind: "say", tick: order.tick, source: `${script.replay}#orders round ${order.round} ${replay.seats[seat].name}`, ...base };
  });
}

const manifestFile = join(folder, "narration-manifest.json");
if (command === "script") {
  const manifest = buildManifest();
  for (let i = 1; i < manifest.length; i++) if (manifest[i].tick !== undefined && manifest[i - 1].tick !== undefined && manifest[i].tick! < manifest[i - 1].tick!) throw new Error(`script.json line ${i + 1} comes earlier in the match than line ${i}`);
  writeFileSync(manifestFile, JSON.stringify(manifest, null, 2) + "\n");
  const voices = JSON.parse(readFileSync(join(root, "production/voices.json"), "utf8")).speakers as Record<string, { name: string }>;
  const count = (who: string) => manifest.filter((m) => m.speaker === who);
  const words = (list: ManifestLine[]) => list.reduce((n, m) => n + m.text.split(/\s+/).length, 0);
  const sheet = [`# Relay War: recording sheet`, "",
    `${manifest.length} clips: presenter ${count("presenter").length} (${words(count("presenter"))} words), ${replay.seats.map((s) => `${s.name} ${count(s.name.toLowerCase()).length} (${words(count(s.name.toLowerCase()))} words)`).join(", ")}. ` +
    `Agent lines are verbatim from the match (\`${script.replay}\`, source on each line); presenter lines are editorial and must not be attributed to an agent.`, "",
    ...manifest.flatMap((m) => [
      `**${m.line}. ${m.voice === "presenter" ? "PRESENTER" : `AGENT · ${replay.seats[seatOf(m.speaker)].name}`} (${voices[m.speaker]?.name ?? "no voice set"})** · ${m.card ? `card: ${m.card}` : tickToClock(m.tick!)} · \`${m.audio}\`  `,
      ...(m.context ? [`*On screen: ${m.context}*  `] : []), `> ${m.text}  `, ...(m.source ? [`<sub>${m.source}</sub>`] : []), ""])];
  writeFileSync(join(folder, "recording-sheet.md"), sheet.join("\n"));
  console.log(`${manifest.length} lines, ${words(manifest)} words, ${manifest.reduce((n, m) => n + m.text.length, 0)} characters → ${relative(root, manifestFile)}`);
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

const SPEED = script.speed ?? 5, SLOW = script.slow ?? 0.8, GAP = 0.35;
const endG = replay.result!.ticks / TPS;
const cut: Cut = { duration: 0, gameStartV: 0, gameEndV: 0, segments: [], lines: [] };
const nameOf = (speaker: string) => (speaker === "presenter" ? "presenter" : replay.seats[seatOf(speaker)].name);
let v = 0.8, g = 0;
const speak = (m: ManifestLine, moving: boolean) => {
  const d = seconds(m);
  cut.lines.push({ v0: v, v1: v + d, who: nameOf(m.speaker), text: m.text.replace(/\[[^\]]*\]\s*/g, ""), kind: m.kind, ...(m.card ? { card: m.card } : {}), ...(m.highlight ? { highlight: m.highlight } : {}), ...(m.context ? { context: m.context } : {}), line: m.line });
  if (moving) { const g1 = Math.min(endG, g + (d + GAP) * (m.slow ?? SLOW)); cut.segments.push({ v0: v, v1: v + d + GAP, g0: g, g1 }); g = g1; }
  v += d + GAP;
};
const before = manifest.filter((m) => m.card === "opening" || m.card === "rules");
const during = manifest.filter((m) => m.tick !== undefined);
const after = manifest.filter((m) => m.card === "result" || m.card === "ending");
for (const [i, m] of before.entries()) { if (i && m.card !== before[i - 1].card) v += 0.6; speak(m, false); }
v += 2.2; // the camera dives in after the last rule card
cut.gameStartV = v;
for (const m of during) {
  const anchor = Math.min(endG, m.tick! / TPS);
  if (anchor > g) { cut.segments.push({ v0: v, v1: v + (anchor - g) / SPEED, g0: g, g1: anchor }); v += (anchor - g) / SPEED; g = anchor; }
  speak(m, true);
}
if (endG > g) { const pace = endG - g < 3 ? 0.6 : SPEED; cut.segments.push({ v0: v, v1: v + (endG - g) / pace, g0: g, g1: endG }); v += (endG - g) / pace; g = endG; }
cut.gameEndV = v;
v += 2.4;
for (const m of after) speak(m, false);
cut.duration = v + 3;
writeFileSync(join(folder, "timing.json"), JSON.stringify({ voiced, speed: SPEED, slow: SLOW, ...cut }, null, 2) + "\n");

const final = !values.preview;
const outDir = join(root, "production/output");
mkdirSync(outDir, { recursive: true });
const htmlFile = join(outDir, `${episode}${final ? "" : "-preview"}.html`);
writeFileSync(htmlFile, viewer3dHtml(replay, { speed: SPEED, cut }));
console.log(`${cut.lines.length} lines, ${cut.duration.toFixed(1)} s (${voiced ? "voiced" : "estimated clip lengths"}); match ${cut.gameStartV.toFixed(1)}–${cut.gameEndV.toFixed(1)} s`);
if (values.still) {
  for (const t of values.still.split(",")) {
    const out = join(outDir, `${episode}-still-${t}.jpg`);
    writeFileSync(out, await renderStill(htmlFile, Number(t)));
    console.log(`still → ${out}`);
  }
  process.exit(process.exitCode ?? 0);
}
const silent = join(outDir, `${episode}${final ? "" : "-preview"}.silent.mp4`);
await renderVideo(htmlFile, silent, { fps: 30, resumeDir: join(outDir, `${episode}.chunks-${createHash("sha1").update(readFileSync(htmlFile)).digest("hex").slice(0, 10)}`), ...(values.workers ? { workers: Number(values.workers) } : {}) });

// Sound: effects on the cut's clock, music under them, both ducked while someone speaks; voices on top.
const timeOf = (tick: number) => {
  const gs = tick / TPS;
  for (const s of cut.segments) if (gs >= s.g0 && gs <= s.g1) return s.g1 > s.g0 ? s.v0 + ((gs - s.g0) / (s.g1 - s.g0)) * (s.v1 - s.v0) : s.v0;
  return gs <= 0 ? cut.gameStartV : cut.gameEndV;
};
const introCues = cut.lines.filter((l) => l.card === "rules" && l.highlight?.length).map((l) => l.v0);
const sfxFile = join(outDir, `${episode}.sfx.wav`);
writeFileSync(sfxFile, wav(mix(cuesFor(replay, { timeOf, introCues }), cut.duration)));
const out = resolve(values.out ?? join(outDir, `${episode}${final ? "" : "-preview"}.mp4`));
const music = resolve(values.music ?? join(root, "production/public/episode-giantwake/music/bgm.mp3"));
const total = cut.duration.toFixed(3);
const clips = voiced ? cut.lines : [];
const inputs = clips.flatMap((l) => ["-i", join(audioDir, `${l.line}_Chapter_1.wav`)]);
const m = clips.length + 1, fx = clips.length + 2;
const bed = `[${m}:a]aresample=48000,aformat=channel_layouts=stereo,volume=0.2,atrim=duration=${total},afade=t=in:d=2,afade=t=out:st=${Math.max(0, cut.duration - 4).toFixed(2)}:d=4[music];` +
  `[${fx}:a]aresample=48000,aformat=channel_layouts=stereo[fx];[music][fx]amix=inputs=2:normalize=0:dropout_transition=0`;
const graph = clips.length
  ? clips.map((l, k) => `[${k + 1}:a]aresample=48000,aformat=channel_layouts=mono,adelay=${Math.round(l.v0 * 1000)}:all=1[v${k}]`).join(";") + ";" +
    `${clips.map((_, k) => `[v${k}]`).join("")}amix=inputs=${clips.length}:normalize=0:dropout_transition=0,apad,atrim=duration=${total},asplit=2[sp][key];` +
    `${bed}[bed];[bed][key]sidechaincompress=threshold=0.03:ratio=5:attack=20:release=450[duck];[sp]pan=stereo|c0=c0|c1=c0,volume=1.5[spk];` +
    `[duck][spk]amix=inputs=2:normalize=0:dropout_transition=0,loudnorm=I=-14:TP=-1.5:LRA=11,aresample=48000[mix]`
  : `${bed},loudnorm=I=-14:TP=-1.5:LRA=11,aresample=48000[mix]`;
execFileSync("ffmpeg", ["-loglevel", "error", "-y", "-i", silent, ...inputs, "-stream_loop", "-1", "-i", music, "-i", sfxFile, "-filter_complex", graph,
  "-map", "0:v", "-map", "[mix]", "-c:v", "copy", "-c:a", "aac", "-b:a", "192k", "-t", total, "-movflags", "+faststart", out], { stdio: "inherit" });
console.log(`episode → ${out}`);
process.exit(process.exitCode ?? 0);
