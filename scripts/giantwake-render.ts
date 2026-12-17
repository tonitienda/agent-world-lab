// Renders a Giantwake viewer page (replay, optionally with a cut) to a silent MP4, frame by frame,
// in headless Chromium. Shared by giantwake-record.ts and giantwake-episode.ts.
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { availableParallelism, tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

// Playwright is a global tool here (and on the Mac), not a dependency of this repository.
const { chromium } = createRequire(import.meta.url)("playwright") as { chromium: { launch(options?: object): Promise<any> } };
// Pages that draw local image files (e.g. OpenTTD screenshots) onto their canvas need file URLs to count as one origin.
const LAUNCH = { args: ["--allow-file-access-from-files"] };

export type RenderOptions = { fps?: number; workers?: number; width?: number; height?: number; crf?: number; quality?: number };

async function open(browser: any, htmlFile: string, width: number, height: number) {
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
  page.on("pageerror", (error: Error) => { console.error("viewer error:", error.message); process.exitCode = 1; });
  await page.goto(pathToFileURL(htmlFile).href + "?capture=1");
  await page.waitForFunction("Boolean(window.sg)");
  return page;
}
const jpeg = async (page: any, t: number, quality: number) =>
  Buffer.from(((await page.evaluate(`window.sg.capture(${t}, ${quality})`)) as string).split(",")[1], "base64");

/** One frame of the page at a video time, as JPEG. */
export async function renderStill(htmlFile: string, seconds: number, options: RenderOptions = {}): Promise<Buffer> {
  const browser = await chromium.launch(LAUNCH);
  try { return await jpeg(await open(browser, htmlFile, options.width ?? 1920, options.height ?? 1080), seconds, options.quality ?? 0.92); }
  finally { await browser.close(); }
}

/** The whole page as video. Returns its duration in seconds. */
export async function renderVideo(htmlFile: string, out: string, options: RenderOptions = {}): Promise<number> {
  const fps = options.fps ?? 30, width = options.width ?? 1920, height = options.height ?? 1080, quality = options.quality ?? 0.92;
  const browser = await chromium.launch(LAUNCH);
  const first = await open(browser, htmlFile, width, height);
  const duration: number = await first.evaluate("window.sg.duration");
  await first.close();
  const total = Math.ceil(duration * fps);
  const workers = Math.max(1, Math.min(options.workers ?? Math.min(6, availableParallelism()), total));
  const tmp = mkdtempSync(join(tmpdir(), "giantwake-"));
  console.log(`rendering ${total} frames (${duration.toFixed(1)} s at ${fps} fps, ${width}x${height}) with ${workers} workers`);
  const started = Date.now();
  let done = 0;
  const parts = await Promise.all(Array.from({ length: workers }, async (_, w) => {
    const from = Math.floor((total * w) / workers), to = Math.floor((total * (w + 1)) / workers);
    const part = join(tmp, `part-${String(w).padStart(2, "0")}.mp4`);
    const page = await open(browser, htmlFile, width, height);
    const ffmpeg = spawn("ffmpeg", ["-loglevel", "error", "-y", "-f", "image2pipe", "-c:v", "mjpeg", "-framerate", String(fps), "-i", "-",
      "-c:v", "libx264", "-preset", "medium", "-crf", String(options.crf ?? 18), "-pix_fmt", "yuv420p", "-r", String(fps), part], { stdio: ["pipe", "inherit", "inherit"] });
    const closed = new Promise<void>((ok, fail) => ffmpeg.once("close", (code) => (code === 0 ? ok() : fail(new Error(`ffmpeg exited ${code}`)))));
    for (let i = from; i < to; i++) {
      const image = await jpeg(page, i / fps, quality);
      if (!ffmpeg.stdin.write(image)) await new Promise((drain) => ffmpeg.stdin.once("drain", drain));
      if (++done % 1200 === 0) console.log(`  ${done}/${total} frames, ${((Date.now() - started) / 1000).toFixed(0)} s`);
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
  return duration;
}
