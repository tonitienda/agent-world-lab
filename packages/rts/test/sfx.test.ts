import assert from "node:assert/strict";
import test from "node:test";
import { RtsMatch } from "../src/index.js";
import { INTRO_BEATS, VIEW_INTRO } from "../src/viewer3d.js";
import { mixEffects, SFX_KINDS, soundCues, synthesizeEffect } from "../src/sfx.js";

test("sound cues follow the replay on the 3D viewer's clock and the mix never clips", () => {
  const m = new RtsMatch({ seats: [{ name: "A", team: "A", kind: "balanced" }, { name: "B", team: "B", kind: "air" }] });
  m.finish();
  const replay = m.replay, speed = 4;
  const cues = soundCues(replay, { speed, intro: VIEW_INTRO, beats: INTRO_BEATS });
  const end = VIEW_INTRO + replay.result!.ticks / replay.rules.tps / speed;
  assert.ok(cues.some((c) => c.kind === "victory" && Math.abs(c.time - end) < 1e-9));
  assert.ok(cues.some((c) => c.kind === "pop") && cues.some((c) => c.kind === "zap" || c.kind === "laser"));
  assert.ok(cues.every((c, i) => i === 0 || c.time >= cues[i - 1].time));
  const mix = mixEffects(cues, end + 8);
  assert.ok(mix.every((x) => Number.isFinite(x) && Math.abs(x) < 0.63));
  for (const k of SFX_KINDS) assert.deepEqual(synthesizeEffect(k), synthesizeEffect(k));
});
