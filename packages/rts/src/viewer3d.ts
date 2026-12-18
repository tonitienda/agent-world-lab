import { buildSync } from "esbuild";
import { resolve } from "node:path";
import type { Replay } from "./match.js";
import type { Cut } from "./viewer.js";

/** Seconds before the match starts in the 3D view (title, then how to win), and when each goal appears. */
export const VIEW_INTRO = 13;
export const INTRO_BEATS = [0.2, 4.0, 4.7, 5.6, 6.5];

let bundle: string | null = null;
/** viewer3d/main.js and three.js as one script. */
function script(): string {
  bundle ??= buildSync({ entryPoints: [resolve(import.meta.dirname, "../viewer3d/main.js")], bundle: true, format: "iife", minify: true, write: false, logLevel: "error" }).outputFiles[0].text;
  return bundle;
}

/** A self-contained HTML page with the angled 3D battlefield view; nothing is loaded from outside. */
export function viewer3dHtml(replay: Replay, options: { speed?: number; cut?: Cut; scale?: number } = {}): string {
  const data = JSON.stringify(replay).replace(/</g, "\\u003c");
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${replay.title} replay</title>
<style>
  html, body { margin: 0; background: #0c0d10; color: #f1efe6; font: 14px system-ui, sans-serif; }
  #stage { display: block; width: 100vw; max-width: calc((100vh - 44px) * 16 / 9); height: auto; margin: 0 auto; }
  .controls { display: flex; gap: 10px; align-items: center; padding: 8px 14px; max-width: 1200px; margin: 0 auto; }
  body.capture .controls { display: none; }
  body.capture #stage { width: 1920px; max-width: none; }
  button { background: #24262d; color: inherit; border: 0; border-radius: 6px; padding: 6px 14px; font: inherit; cursor: pointer; }
  input[type=range] { flex: 1; accent-color: #ffb347; }
</style></head>
<body>
<canvas id="stage" width="1920" height="1080"></canvas>
<div class="controls"><button id="play">Play</button><input id="scrub" type="range" min="0" step="0.01" value="0"></div>
<script>window.REPLAY = ${data}; window.SG_SPEED = ${Number(options.speed ?? 4)}; window.SG_SCALE = ${Number(options.scale ?? 1)}; window.CUT = ${options.cut ? JSON.stringify(options.cut).replace(/</g, "\\u003c") : "null"}; if (location.search.includes("capture")) document.body.classList.add("capture");</script>
<script>${script().replace(/<\/script/g, "<\\/script")}</script>
</body></html>
`;
}
