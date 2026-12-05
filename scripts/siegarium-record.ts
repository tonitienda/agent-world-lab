// Renders a Siegarium replay to MP4, frame by frame, with the replay viewer in headless Chromium.
// Usage: tsx scripts/siegarium-record.ts <replay.json or session folder> [--out file.mp4] [--speed 1.5]
//        [--fps 30] [--workers 4] [--html-only] [--still seconds]
// Also writes replay.html next to the replay: open it in a browser to watch and scrub.
// Needs ffmpeg on PATH and the Playwright Chromium.
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { availableParallelism, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import type { Replay } from "../packages/siegarium/src/index.js";
import { viewerHtml } from "../packages/siegarium/src/viewer.js";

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
if (positionals.length !== 1) throw new Error("usage: siegarium-record.ts <replay.json or session folder> [options]");
const input = resolve(positionals[0]);
const replayFile = statSync(input).isDirectory() ? join(input, "replay.json") : input;
const replay: Replay = JSON.parse(readFileSync(replayFile, "utf8"));
if (!replay.result) throw new Error("this replay has no result yet: the match is still running or was cut short");
const htmlFile = join(dirname(replayFile), "replay.html");
writeFileSync(htmlFile, viewerHtml(replay, { speed: Number(values.speed) }));
console.log(`viewer → ${htmlFile}`);
if (values["html-only"]) process.exit(0);

// Playwright is a global tool here (and on the Mac), not a dependency of this repository.
const { chromium } = createRequire(import.meta.url)("playwright") as { chromium: { launch(): Promise<any> } };
const browser = await chromium.launch();
const openPage = async () => {
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
  page.on("pageerror", (error: Error) => { console.error("viewer error:", error.message); process.exitCode = 1; });
  await page.goto(pathToFileURL(htmlFile).href + "?capture=1");
  await page.waitForFunction("Boolean(window.sg)");
  return page;
};
const jpeg = async (page: any, t: number) =>
  Buffer.from(((await page.evaluate(`window.sg.capture(${t})`)) as string).split(",")[1], "base64");

if (values.still) {
  const page = await openPage();
  const out = resolve(values.out ?? join(dirname(replayFile), `still-${values.still}.jpg`));
  writeFileSync(out, await jpeg(page, Number(values.still)));
  console.log(`still → ${out}`);
  await browser.close();
  process.exit(process.exitCode ?? 0);
}

const fps = Number(values.fps);
const first = await openPage();
const duration: number = await first.evaluate("window.sg.duration");
await first.close();
const total = Math.ceil(duration * fps);
const workers = Math.max(1, Math.min(Number(values.workers ?? Math.min(6, availableParallelism())), total));
const out = resolve(values.out ?? join(dirname(replayFile), "match.mp4"));
const tmp = mkdtempSync(join(tmpdir(), "siegarium-"));
console.log(`rendering ${total} frames (${duration.toFixed(1)} s at ${fps} fps) with ${workers} workers`);
const started = Date.now();
let done = 0;
const parts = await Promise.all(Array.from({ length: workers }, async (_, w) => {
  const from = Math.floor((total * w) / workers), to = Math.floor((total * (w + 1)) / workers);
  const part = join(tmp, `part-${String(w).padStart(2, "0")}.mp4`);
  const page = await openPage();
  const ffmpeg = spawn("ffmpeg", ["-loglevel", "error", "-y", "-f", "image2pipe", "-c:v", "mjpeg", "-framerate", String(fps), "-i", "-",
    "-c:v", "libx264", "-preset", "medium", "-crf", "18", "-pix_fmt", "yuv420p", "-r", String(fps), part], { stdio: ["pipe", "inherit", "inherit"] });
  const closed = new Promise<void>((ok, fail) => ffmpeg.once("close", (code) => (code === 0 ? ok() : fail(new Error(`ffmpeg exited ${code}`)))));
  for (let i = from; i < to; i++) {
    const image = await jpeg(page, i / fps);
    if (!ffmpeg.stdin.write(image)) await new Promise((drain) => ffmpeg.stdin.once("drain", drain));
    if (++done % 600 === 0) console.log(`  ${done}/${total} frames, ${((Date.now() - started) / 1000).toFixed(0)} s`);
  }
  ffmpeg.stdin.end();
  await closed;
  await page.close();
  return part;
}));
await browser.close();
const list = join(tmp, "parts.txt");
writeFileSync(list, parts.map((p) => `file '${p}'`).join("\n") + "\n");
await new Promise<void>((ok, fail) => spawn("ffmpeg", ["-loglevel", "error", "-y", "-f", "concat", "-safe", "0", "-i", list, "-c", "copy", "-movflags", "+faststart", out], { stdio: "inherit" })
  .once("close", (code) => (code === 0 ? ok() : fail(new Error(`ffmpeg concat exited ${code}`)))));
rmSync(tmp, { recursive: true, force: true });
console.log(`video → ${out} (${((Date.now() - started) / 1000).toFixed(0)} s)`);
