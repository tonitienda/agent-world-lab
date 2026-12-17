// Renders a Relay War replay to MP4 with the replay viewer: the quick review cut, no voices.
// Usage: tsx scripts/rts-record.ts <replay.json or session folder> [--out file.mp4] [--speed 4]
//        [--fps 30] [--workers 4] [--html-only] [--still seconds] [--flat (the top-down 2D view)]
// Also writes replay.html next to the replay: open it in a browser to watch and scrub.
import { readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import type { Replay } from "../packages/rts/src/index.js";
import { viewerHtml } from "../packages/rts/src/viewer.js";
import { viewer3dHtml } from "../packages/rts/src/viewer3d.js";
import { renderStill, renderVideo } from "./giantwake-render.js";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { out: { type: "string" }, speed: { type: "string", default: "4" }, fps: { type: "string", default: "30" }, workers: { type: "string" }, "html-only": { type: "boolean", default: false }, still: { type: "string" }, flat: { type: "boolean", default: false } },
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
  await renderVideo(htmlFile, resolve(values.out ?? join(dirname(replayFile), "match.mp4")), { fps: Number(values.fps), ...(values.workers ? { workers: Number(values.workers) } : {}) });
}
process.exit(process.exitCode ?? 0);
