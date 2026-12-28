// Renders a Shifting House race to MP4 with the replay viewer: the quick review cut, no voices.
// Usage: tsx scripts/rooms-record.ts <replay.json or session folder> [--out file.mp4] [--pace 1]
//        [--fps 30] [--workers 4] [--html-only] [--still seconds]
// Also writes replay.html next to the replay: open it in a browser to watch and scrub.
import { readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import type { Replay } from "../packages/rooms/src/index.js";
import { viewerHtml } from "../packages/rooms/src/viewer.js";
import { renderStill, renderVideo } from "./giantwake-render.js";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { out: { type: "string" }, pace: { type: "string", default: "1" }, fps: { type: "string", default: "30" }, workers: { type: "string" }, "html-only": { type: "boolean", default: false }, still: { type: "string" } },
});
if (positionals.length !== 1) throw new Error("usage: rooms-record.ts <replay.json or session folder> [options]");
const input = resolve(positionals[0]);
const replayFile = statSync(input).isDirectory() ? join(input, "replay.json") : input;
const replay: Replay = JSON.parse(readFileSync(replayFile, "utf8"));
const htmlFile = join(dirname(replayFile), "replay.html");
writeFileSync(htmlFile, viewerHtml(replay, { pace: Number(values.pace) }));
console.log(`viewer → ${htmlFile}`);
if (values["html-only"]) process.exit(0);
if (values.still) {
  for (const t of values.still.split(",")) {
    const out = resolve(values.out ?? join(dirname(replayFile), `still-${t}.jpg`));
    writeFileSync(values.still.includes(",") ? join(dirname(replayFile), `still-${t}.jpg`) : out, await renderStill(htmlFile, Number(t)));
  }
  console.log("stills written");
} else {
  await renderVideo(htmlFile, resolve(values.out ?? join(dirname(replayFile), "match.mp4")), { fps: Number(values.fps), ...(values.workers ? { workers: Number(values.workers) } : {}) });
}
process.exit(process.exitCode ?? 0);
