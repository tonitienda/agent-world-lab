// Renders a Giantwake replay to MP4 with the replay viewer: the quick review cut, no voices.
// Usage: tsx scripts/giantwake-record.ts <replay.json or session folder> [--out file.mp4] [--speed 1.5]
//        [--fps 30] [--workers 4] [--html-only] [--still seconds]
// Also writes replay.html next to the replay: open it in a browser to watch and scrub.
// Needs ffmpeg on PATH and the Playwright Chromium.
import { readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import type { Replay } from "../packages/giantwake/src/index.js";
import { viewerHtml } from "../packages/giantwake/src/viewer.js";
import { renderStill, renderVideo } from "./giantwake-render.js";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    out: { type: "string" },
    speed: { type: "string", default: "1.5" },
    fps: { type: "string", default: "30" },
    workers: { type: "string" },
    "html-only": { type: "boolean", default: false },
    still: { type: "string" },
  },
});
if (positionals.length !== 1) throw new Error("usage: giantwake-record.ts <replay.json or session folder> [options]");
const input = resolve(positionals[0]);
const replayFile = statSync(input).isDirectory() ? join(input, "replay.json") : input;
const replay: Replay = JSON.parse(readFileSync(replayFile, "utf8"));
if (!replay.result) throw new Error("this replay has no result yet: the match is still running or was cut short");
const htmlFile = join(dirname(replayFile), "replay.html");
writeFileSync(htmlFile, viewerHtml(replay, { speed: Number(values.speed) }));
console.log(`viewer → ${htmlFile}`);
if (values["html-only"]) process.exit(0);
if (values.still) {
  const out = resolve(values.out ?? join(dirname(replayFile), `still-${values.still}.jpg`));
  writeFileSync(out, await renderStill(htmlFile, Number(values.still)));
  console.log(`still → ${out}`);
} else {
  await renderVideo(htmlFile, resolve(values.out ?? join(dirname(replayFile), "match.mp4")), { fps: Number(values.fps), ...(values.workers ? { workers: Number(values.workers) } : {}) });
}
process.exit(process.exitCode ?? 0);
