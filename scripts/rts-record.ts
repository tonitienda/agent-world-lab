// Renders a Relay War replay to MP4 with the replay viewer: the quick review cut, no voices.
// Usage: tsx scripts/rts-record.ts <replay.json or session folder> [--out file.mp4] [--speed 4]
//        [--fps 30] [--workers 4] [--html-only] [--still seconds] [--flat (the top-down 2D view)]
//        [--silent] [--music file.mp3] [--sound-only existing.mp4 (re-mix sound onto a rendered video)]
// The 3D cut gets synthesized sound effects (packages/rts/src/sfx.ts) and a music bed under them.
// Also writes replay.html next to the replay: open it in a browser to watch and scrub.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import type { Replay } from "../packages/rts/src/index.js";
import { viewerHtml } from "../packages/rts/src/viewer.js";
import { viewer3dHtml } from "../packages/rts/src/viewer3d.js";
import { cuesFor, mix, wav } from "../packages/rts/src/sfx.js";
import { renderStill, renderVideo } from "./giantwake-render.js";

const DEFAULT_MUSIC = resolve(import.meta.dirname, "../production/public/episode-giantwake/music/bgm.mp3");

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { out: { type: "string" }, speed: { type: "string", default: "4" }, fps: { type: "string", default: "30" }, workers: { type: "string" }, "html-only": { type: "boolean", default: false }, still: { type: "string" }, flat: { type: "boolean", default: false },
    silent: { type: "boolean", default: false }, music: { type: "string" }, "sound-only": { type: "string" } },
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
  const silent = values["sound-only"] ? resolve(values["sound-only"]) : out.replace(/\.mp4$/, ".silent.mp4");
  if (!values["sound-only"]) await renderVideo(htmlFile, values.silent || values.flat ? out : silent, { fps: Number(values.fps), ...(values.workers ? { workers: Number(values.workers) } : {}) });
  if (!values.silent && !values.flat) addSound(silent, out);
}

/** Sound effects from the replay plus a looped, faded music bed, muxed onto the silent video. */
function addSound(video: string, out: string) {
  const speed = Number(values.speed), seconds = 16 + replay.result!.ticks / replay.rules.tps / speed + 8;
  const sfxFile = out.replace(/\.mp4$/, ".sfx.wav");
  writeFileSync(sfxFile, wav(mix(cuesFor(replay, { speed }), seconds)));
  const music = values.music ? resolve(values.music) : existsSync(DEFAULT_MUSIC) ? DEFAULT_MUSIC : null;
  const tmp = out.replace(/\.mp4$/, ".mixing.mp4");
  const args = ["-y", "-loglevel", "error", "-i", video, "-i", sfxFile];
  let filter = "[1:a]aformat=channel_layouts=stereo,volume=1.0[fx]";
  if (music) {
    args.push("-stream_loop", "-1", "-i", music);
    filter += `;[2:a]volume=0.2,atrim=0:${seconds.toFixed(2)},afade=t=in:d=2,afade=t=out:st=${(seconds - 4).toFixed(2)}:d=4[bg];[fx][bg]amix=inputs=2:normalize=0,loudnorm=I=-15:TP=-1.5:LRA=11,aresample=48000[a]`;
  } else filter += ";[fx]alimiter=limit=0.9[a]";
  args.push("-filter_complex", filter, "-map", "0:v", "-map", "[a]", "-c:v", "copy", "-c:a", "aac", "-b:a", "192k", "-shortest", tmp);
  execFileSync("ffmpeg", args, { stdio: "inherit" });
  renameSync(tmp, out);
  console.log(`sound → ${out}${music ? " (music: " + music + ")" : ""}`);
}
process.exit(process.exitCode ?? 0);
