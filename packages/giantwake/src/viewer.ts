import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { Replay } from "./match.js";

/** A self-contained HTML page that plays a replay; nothing is loaded from outside. */
/** A cut maps video seconds to game seconds and lists the spoken lines; see scripts/giantwake-episode.ts. */
export type Cut = {
  duration: number;
  gameStartV: number;
  gameEndV: number;
  segments: { v0: number; v1: number; g0: number; g1: number }[];
  lines: { v0: number; v1: number; who: string; text: string; kind: string; card?: string; highlight?: string[]; context?: string; focus?: string[]; line: number }[];
};

export function viewerHtml(replay: Replay, options: { speed?: number; cut?: Cut; scale?: number } = {}): string {
  const script = readFileSync(resolve(import.meta.dirname, "../viewer/viewer.js"), "utf8");
  const data = JSON.stringify(replay).replace(/</g, "\\u003c");
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Giantwake replay</title>
<style>
  html, body { margin: 0; background: #12110e; color: #f4f1e8; font: 14px system-ui, sans-serif; }
  #stage { display: block; width: 100vw; max-width: calc((100vh - 44px) * 16 / 9); height: auto; margin: 0 auto; }
  .controls { display: flex; gap: 10px; align-items: center; padding: 8px 14px; max-width: 1200px; margin: 0 auto; }
  body.capture .controls { display: none; }
  body.capture #stage { width: 1920px; max-width: none; }
  button { background: #2b2822; color: inherit; border: 0; border-radius: 6px; padding: 6px 14px; font: inherit; cursor: pointer; }
  input[type=range] { flex: 1; accent-color: #e9c46a; }
</style></head>
<body>
<canvas id="stage" width="1920" height="1080"></canvas>
<div class="controls"><button id="play">Play</button><input id="scrub" type="range" min="0" step="0.01" value="0"></div>
<script>window.REPLAY = ${data}; window.SG_SPEED = ${Number(options.speed ?? 1.5)}; window.SG_SCALE = ${Number(options.scale ?? 1)}; window.CUT = ${options.cut ? JSON.stringify(options.cut).replace(/</g, "\\u003c") : "null"}; if (location.search.includes("capture")) document.body.classList.add("capture");</script>
<script>${script.replace(/<\/script/g, "<\\/script")}</script>
</body></html>
`;
}
