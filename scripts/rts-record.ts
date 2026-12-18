// Renders a Relay War replay to MP4 with the replay viewer: the quick review cut, with sound effects
// from the match events and a music bed, no voices.
// Usage: tsx scripts/rts-record.ts <replay.json or session folder> [--out file.mp4] [--speed 4]
//        [--fps 30] [--workers 4] [--html-only] [--still seconds] [--flat (the top-down 2D view)]
//        [--music file.mp3] [--silent (no audio)]
// Also writes replay.html next to the replay: open it in a browser to watch and scrub.
import { execFileSync } from "node:child_process";
import { readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import type { Replay } from "../packages/rts/src/index.js";
import { viewerHtml } from "../packages/rts/src/viewer.js";
import { INTRO_BEATS, VIEW_INTRO, viewer3dHtml } from "../packages/rts/src/viewer3d.js";
import { mixEffects, pcmWav, soundCues } from "../packages/rts/src/sfx.js";
import { renderStill, renderVideo } from "./giantwake-render.js";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { out: { type: "string" }, speed: { type: "string", default: "4" }, fps: { type: "string", default: "30" }, workers: { type: "string" }, "html-only": { type: "boolean", default: false }, still: { type: "string" }, flat: { type: "boolean", default: false }, music: { type: "string" }, silent: { type: "boolean", default: false } },
});
if (positionals.length !== 1) throw new Error("usage: rts-record.ts <replay.json or session folder> [options]");
const input = resolve(positionals[0]);
const replayFile = statSync(input).isDirectory() ? join(input, "replay.json") : input;
const replay: Replay = JSON.parse(readFileSync(replayFile, "utf8"));
if (!replay.result) throw new Error("this replay has no result yet");
const htmlFile = join(dirname(replayFile), "replay.html");
writeFileSync(htmlFile, (values.flat ? viewerHtml : viewer3dHtml)(replay, { speed: Number(values.speed) }));
console.log(`viewer → ${htmlFile}`);
if (values["html-only"]) process.exit(0);
if (values.still) {
  for (const t of values.still.split(",")) {
    const out = resolve(values.out ?? join(dirname(replayFile), `still-${t}.jpg`));
    writeFileSync(values.still.includes(",") ? join(dirname(replayFile), `still-${t}.jpg`) : out, await renderStill(htmlFile, Number(t)));
  }
  console.log("stills written");
} else {
  const out = resolve(values.out ?? join(dirname(replayFile), "match.mp4"));
  const silent = values.silent ? out : out.replace(/\.mp4$/, "") + ".silent.mp4";
  const seconds = await renderVideo(htmlFile, silent, { fps: Number(values.fps), ...(values.workers ? { workers: Number(values.workers) } : {}) });
  if (!values.silent) {
    // Effects follow the 3D viewer's clock (title and how-to-win cards, then the match at --speed); the music sits under them.
    if (values.flat) console.warn("note: effects are timed for the 3D view's clock");
    const cues = soundCues(replay, { speed: Number(values.speed), intro: VIEW_INTRO, beats: INTRO_BEATS });
    const sfx = out.replace(/\.mp4$/, "") + ".sfx.wav";
    writeFileSync(sfx, pcmWav(mixEffects(cues, seconds)));
    const music = resolve(values.music ?? join(import.meta.dirname, "../production/public/episode-giantwake/music/five-armies.mp3"));
    const total = seconds.toFixed(3), fade = Math.max(0, seconds - 4).toFixed(2);
    execFileSync("ffmpeg", ["-loglevel", "error", "-y", "-i", silent, "-i", sfx, "-stream_loop", "-1", "-i", music, "-filter_complex",
      `[2:a]aresample=48000,aformat=channel_layouts=stereo,volume=0.32,atrim=duration=${total},afade=t=in:d=1.5,afade=t=out:st=${fade}:d=4[bed];` +
      `[1:a]aresample=48000,pan=stereo|c0=c0|c1=c0,volume=1.3[fx];[bed][fx]amix=inputs=2:normalize=0:dropout_transition=0,alimiter=limit=0.89:level=disabled[mix]`,
      "-map", "0:v", "-map", "[mix]", "-c:v", "copy", "-c:a", "aac", "-b:a", "192k", "-t", total, "-movflags", "+faststart", out], { stdio: "inherit" });
    rmSync(silent); rmSync(sfx);
    console.log(`${cues.length} sound cues, music ${music.split("/").pop()} → ${out}`);
  }
}
process.exit(process.exitCode ?? 0);
