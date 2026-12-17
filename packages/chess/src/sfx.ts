/**
 * Synthesised sound effects for chess videos: no samples, so nothing to license. Mono, 48 kHz.
 * A piece landing is a short wooden knock; a capture knocks twice; a check rings a small bell;
 * checkmate and the result card get a low sting; a rejected move buzzes; a title card whooshes.
 */
export const CHESS_SFX_RATE = 48000;
export type ChessSfx = "move" | "capture" | "check" | "mate" | "illegal" | "whoosh" | "result";
export type ChessSfxCue = { at: number; kind: ChessSfx; gain?: number };

const GAIN: Record<ChessSfx, number> = { move: 0.5, capture: 0.6, check: 0.22, mate: 0.4, illegal: 0.16, whoosh: 0.22, result: 0.35 };

function noise(seed: number) {
  let x = seed >>> 0;
  return () => ((x = (Math.imul(x, 1664525) + 1013904223) >>> 0) / 2 ** 31 - 1);
}

function knock(out: Float32Array, offset: number, pitch: number, level: number, seed: number) {
  const rand = noise(seed);
  let low = 0;
  for (let i = 0; i < CHESS_SFX_RATE * 0.12 && offset + i < out.length; i++) {
    const t = i / CHESS_SFX_RATE;
    low += 0.35 * (rand() - low); // a softened click for the contact
    const click = low * Math.exp(-t / 0.004);
    const body = Math.sin(2 * Math.PI * pitch * t) * Math.exp(-t / 0.035) + 0.5 * Math.sin(2 * Math.PI * pitch * 2.7 * t) * Math.exp(-t / 0.015);
    out[offset + i] += level * (0.9 * click + 0.6 * body);
  }
}

function bell(out: Float32Array, offset: number, base: number, seconds: number, level: number) {
  const partials = [[1, 1], [2.01, 0.45], [2.76, 0.3], [4.1, 0.15]];
  for (let i = 0; i < CHESS_SFX_RATE * seconds && offset + i < out.length; i++) {
    const t = i / CHESS_SFX_RATE;
    const attack = Math.min(1, t / 0.003);
    let v = 0;
    for (const [ratio, amp] of partials) v += amp * Math.sin(2 * Math.PI * base * ratio * t) * Math.exp(-t * ratio / (seconds / 3));
    out[offset + i] += level * attack * v;
  }
}

export function synthesizeChessSfx(kind: ChessSfx): Float32Array {
  const length = { move: 0.15, capture: 0.2, check: 0.7, mate: 2.4, illegal: 0.35, whoosh: 0.7, result: 2.4 }[kind];
  const out = new Float32Array(Math.ceil(length * CHESS_SFX_RATE));
  if (kind === "move") knock(out, 0, 210, 1, 7);
  else if (kind === "capture") (knock(out, 0, 170, 1, 11), knock(out, Math.round(0.05 * CHESS_SFX_RATE), 240, 0.7, 13));
  else if (kind === "check") bell(out, 0, 1320, 0.7, 1);
  else if (kind === "mate" || kind === "result") {
    // A low minor chord that swells and fades, topped by a soft bell.
    const chord = kind === "mate" ? [110, 130.8, 164.8] : [98, 146.8, 196];
    for (let i = 0; i < out.length; i++) {
      const t = i / CHESS_SFX_RATE;
      const env = Math.min(1, t / 0.08) * Math.exp(-t / 0.8);
      let v = 0;
      for (const f of chord) v += Math.sin(2 * Math.PI * f * t) + 0.3 * Math.sin(2 * Math.PI * f * 2 * t);
      out[i] += 0.3 * env * v;
    }
    bell(out, 0, kind === "mate" ? 880 : 784, 1.6, 0.5);
  } else if (kind === "illegal") {
    for (let i = 0; i < out.length; i++) {
      const t = i / CHESS_SFX_RATE;
      const env = Math.min(1, t / 0.01) * (t < 0.12 || (t > 0.17 && t < 0.3) ? 1 : 0) * Math.exp(-t / 0.4);
      out[i] += env * Math.tanh(3 * Math.sin(2 * Math.PI * 150 * t)) * 0.6;
    }
  } else {
    // Whoosh: noise through a one-pole low-pass whose cutoff sweeps up and back down.
    const rand = noise(29);
    let y = 0;
    for (let i = 0; i < out.length; i++) {
      const p = i / out.length;
      const a = 0.02 + 0.25 * Math.sin(Math.PI * p);
      y += a * (rand() - y);
      out[i] = 2.2 * y * Math.sin(Math.PI * p) ** 2;
    }
  }
  return out;
}

/** Picks the sounds for one played move from its SAN. */
export function moveSfx(san: string): ChessSfx[] {
  if (san.endsWith("#")) return ["capture", "mate"].filter((k, i) => i === 1 || san.includes("x")) as ChessSfx[];
  const land: ChessSfx = san.includes("x") ? "capture" : "move";
  return san.endsWith("+") ? [land, "check"] : [land];
}

/** Mixes cues into one stem `seconds` long, kept under -6 dBFS. */
export function mixChessSfx(cues: ChessSfxCue[], seconds: number): Float32Array {
  const out = new Float32Array(Math.ceil(seconds * CHESS_SFX_RATE));
  const bank = new Map<ChessSfx, Float32Array>();
  for (const cue of cues) {
    if (!bank.has(cue.kind)) bank.set(cue.kind, synthesizeChessSfx(cue.kind));
    const clip = bank.get(cue.kind)!, start = Math.round(cue.at * CHESS_SFX_RATE), gain = cue.gain ?? GAIN[cue.kind];
    for (let i = 0; i < clip.length && start + i < out.length; i++) if (start + i >= 0) out[start + i] += clip[i] * gain;
  }
  let peak = 0;
  for (const s of out) peak = Math.max(peak, Math.abs(s));
  if (peak > 0.5) for (let i = 0; i < out.length; i++) out[i] *= 0.5 / peak;
  return out;
}
