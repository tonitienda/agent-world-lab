// Original chess sound effects, synthesized here (no samples): a wooden tock for a move, a heavier
// thud for a capture, a double tock for castling, a bell for check, a low bell for mate, a soft
// bonk for a rejected move, a whoosh for a game's title card and a chord for its result card.
// effectsStem() lays them on one mono WAV the length of the edit (the pipeline's `effects` track).
// Preview every sound: tsx scripts/chess-sfx.ts <dir>
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import type { SoundCue, SoundKind } from "../packages/chess/src/index.js";

const RATE = 48000;

// Deterministic noise, so a rebuild gives the same stem.
function noise(seed: number) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32) * 2 - 1;
}

function render(seconds: number, sample: (t: number, n: () => number) => number, seed = 1): Float32Array {
  const out = new Float32Array(Math.round(seconds * RATE));
  const rnd = noise(seed);
  for (let i = 0; i < out.length; i++) out[i] = sample(i / RATE, rnd);
  return out;
}

const sine = (f: number, t: number) => Math.sin(2 * Math.PI * f * t);
const decay = (t: number, tau: number) => Math.exp(-t / tau);
const attack = (t: number, a: number) => Math.min(1, t / a);

/** A piece set down on a wooden board: a short pitched knock plus a click of noise. */
function tock(pitch: number, weight = 1, seed = 1): Float32Array {
  let low = 0;
  return render(0.12 + 0.08 * weight, (t, n) => {
    low += 0.35 * (n() - low);
    return attack(t, 0.0008) * (
      0.55 * sine(pitch, t) * decay(t, 0.02 + 0.025 * weight) +
      0.18 * sine(pitch * 2.3, t) * decay(t, 0.01) +
      0.3 * weight * sine(pitch / 2, t) * decay(t, 0.03 * weight) +
      0.45 * low * decay(t, 0.005 + 0.004 * weight));
  }, seed);
}

function bell(pitch: number, length: number, level: number): Float32Array {
  return render(length, (t) => attack(t, 0.002) * level * decay(t, length / 4) *
    (sine(pitch, t) + 0.4 * sine(pitch * 2.76, t) * decay(t, length / 10) + 0.25 * sine(pitch * 5.4, t) * decay(t, length / 20)));
}

function mix(...parts: [Float32Array, number][]): Float32Array {
  const out = new Float32Array(Math.max(...parts.map(([p, at]) => p.length + Math.round(at * RATE))));
  for (const [p, at] of parts) p.forEach((v, i) => (out[i + Math.round(at * RATE)] += v));
  return out;
}

export const SOUNDS: Record<SoundKind, Float32Array> = {
  move: tock(820, 0.6, 1),
  capture: mix([tock(560, 1.3, 2), 0], [tock(430, 1, 3), 0.035]),
  castle: mix([tock(780, 0.6, 4), 0], [tock(700, 0.7, 5), 0.11]),
  check: mix([tock(820, 0.7, 6), 0], [bell(1318.5, 0.6, 0.22), 0.02]),
  mate: mix([tock(520, 1.4, 7), 0], [bell(659.3, 2.2, 0.28), 0.03], [bell(987.8, 2.2, 0.16), 0.03]),
  illegal: mix(...[0, 0.13].map((at): [Float32Array, number] =>
    [render(0.16, (t) => 0.32 * decay(t, 0.05) * attack(t, 0.004) * (sine(196, t) + 0.33 * sine(588, t))), at])),
  card: (() => {
    let low = 0;
    return render(0.9, (t, n) => {
      const sweep = 0.02 + 0.25 * Math.sin(Math.PI * Math.min(1, t / 0.9));
      low += sweep * (n() - low);
      return 0.5 * low * Math.sin(Math.PI * Math.min(1, t / 0.9)) ** 2;
    }, 8);
  })(),
  outro: render(2.4, (t) => 0.13 * attack(t, 0.08) * decay(t, 0.9) *
    [392, 493.9, 587.3, 784].reduce((sum, f, i) => sum + sine(f, t + i * 0.0007) / (1 + i * 0.3), 0)),
};

/** Per-kind level in the stem: moves stay in the background, the rare moments stand out. */
const GAIN: Record<SoundKind, number> = { move: 0.55, capture: 0.8, castle: 0.6, check: 0.85, mate: 1, illegal: 0.8, card: 0.6, outro: 0.8 };

function wav(samples: Float32Array): Buffer {
  const data = Buffer.alloc(samples.length * 2);
  // Soft clip, so a capture landing on a card's whoosh can't crack.
  samples.forEach((v, i) => data.writeInt16LE(Math.round(Math.tanh(v) * 32000), i * 2));
  const head = Buffer.alloc(44);
  head.write("RIFF", 0); head.writeUInt32LE(36 + data.length, 4); head.write("WAVE", 8);
  head.write("fmt ", 12); head.writeUInt32LE(16, 16); head.writeUInt16LE(1, 20); head.writeUInt16LE(1, 22);
  head.writeUInt32LE(RATE, 24); head.writeUInt32LE(RATE * 2, 28); head.writeUInt16LE(2, 32); head.writeUInt16LE(16, 34);
  head.write("data", 36); head.writeUInt32LE(data.length, 40);
  return Buffer.concat([head, data]);
}

/** One mono WAV exactly `duration` seconds long with every cue placed at its time. */
export function effectsStem(cues: SoundCue[], duration: number, file: string) {
  const out = new Float32Array(Math.round(duration * RATE));
  for (const cue of cues) {
    const sound = SOUNDS[cue.kind], start = Math.round(cue.at * RATE);
    for (let i = 0; i < sound.length && start + i < out.length; i++) if (start + i >= 0) out[start + i] += GAIN[cue.kind] * sound[i];
  }
  writeFileSync(file, wav(out));
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const dir = process.argv[2] ?? "data/chess-sfx";
  mkdirSync(dir, { recursive: true });
  for (const [kind, sound] of Object.entries(SOUNDS)) writeFileSync(join(dir, `${kind}.wav`), wav(sound));
  console.log(`${Object.keys(SOUNDS).length} sounds → ${dir}`);
}
