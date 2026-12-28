// Relay War sound effects: every sound is synthesized here from plain maths (no samples or recordings),
// and placed from the replay's events and shots on the same clock the viewer draws.
import type { Replay } from "./match.js";

export const SAMPLE_RATE = 48000;
export const SFX_KINDS = ["rifle", "laser", "mortar", "blast", "bigblast", "lanceCharge", "lanceBoom", "capture", "arrayUp", "beep", "shield", "alarm", "victory"] as const;
export type SfxKind = (typeof SFX_KINDS)[number];
export type Cue = { kind: SfxKind; time: number; gain: number };

const LENGTH: Record<SfxKind, number> = {
  rifle: 0.09, laser: 0.22, mortar: 0.35, blast: 0.9, bigblast: 2.2, lanceCharge: 2.6, lanceBoom: 3.2, capture: 0.9, arrayUp: 2.4, beep: 0.18, shield: 1.4, alarm: 1.3, victory: 3.5,
};
const GAIN: Record<SfxKind, number> = {
  rifle: 0.07, laser: 0.09, mortar: 0.16, blast: 0.22, bigblast: 0.42, lanceCharge: 0.22, lanceBoom: 0.6, capture: 0.2, arrayUp: 0.3, beep: 0.2, shield: 0.22, alarm: 0.22, victory: 0.3,
};

/** One effect as mono samples in -1..1. Deterministic: the same kind always sounds the same. */
export function synthesize(kind: SfxKind, variant = 0): Float32Array {
  const sr = SAMPLE_RATE, dur = LENGTH[kind], out = new Float32Array(Math.ceil(dur * sr));
  let seed = 911 + SFX_KINDS.indexOf(kind) * 131 + variant * 17, low = 0, low2 = 0, ph = 0, ph2 = 0, ph3 = 0;
  const noise = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 2147483648 - 1; };
  const lp = (x: number, cutoff: number, state: number) => state + (1 - Math.exp((-2 * Math.PI * cutoff) / sr)) * (x - state);
  const detune = 1 + (variant % 5 - 2) * 0.03;
  for (let i = 0; i < out.length; i++) {
    const t = i / sr, u = t / dur, n = noise();
    const fadeIn = Math.min(1, t / 0.003), fadeOut = Math.min(1, (dur - t) / 0.03);
    let x = 0;
    switch (kind) {
      case "rifle": { // a short metallic crack
        low = lp(n, 5000 * detune, low);
        ph += (2 * Math.PI * 1800 * detune) / sr;
        x = (0.8 * (n - low) + 0.5 * low + 0.25 * Math.sin(ph)) * Math.exp(-t * 55);
        break;
      }
      case "laser": { // a falling zap
        ph += (2 * Math.PI * (2400 * Math.exp(-t * 14) + 300) * detune) / sr;
        x = (0.6 * Math.sign(Math.sin(ph)) * 0.5 + 0.5 * Math.sin(ph)) * Math.exp(-t * 16);
        break;
      }
      case "mortar": { // a hollow launch thump
        ph += (2 * Math.PI * (160 * Math.exp(-t * 9) + 50)) / sr;
        low = lp(n, 900, low);
        x = (0.9 * Math.sin(ph) + 0.5 * low) * Math.exp(-t * 11);
        break;
      }
      case "blast": case "bigblast": case "lanceBoom": { // rumbling explosions of growing size
        const big = kind === "blast" ? 0 : kind === "bigblast" ? 1 : 2;
        const decay = [6, 2.6, 1.6][big];
        low = lp(n, (3000 - big * 600) * (1 - u) ** 2 + 120, low);
        low2 = lp(low, 220, low2);
        ph += (2 * Math.PI * ((60 - big * 12) + 120 * Math.exp(-t * 14))) / sr;
        x = (0.7 * low + (0.6 + big * 0.3) * low2 * 3 + 0.5 * Math.sin(ph)) * Math.exp(-t * decay);
        if (big === 2) x += 0.4 * Math.sin(ph * 0.5) * Math.exp(-t * 1.2);
        break;
      }
      case "lanceCharge": { // rising whine as the orbital beam locks on
        ph += (2 * Math.PI * (220 + 1400 * u * u)) / sr;
        ph2 += (2 * Math.PI * (223 + 1410 * u * u)) / sr;
        x = (0.5 * Math.sin(ph) + 0.4 * Math.sin(ph2) + 0.08 * n) * (0.2 + 0.8 * u) * (1 - 0.5 * Math.abs(Math.sin(t * 40)));
        break;
      }
      case "capture": { // two-note chime
        const f = t < 0.16 ? 784 : 1175;
        ph += (2 * Math.PI * f) / sr;
        x = (0.6 * Math.sin(ph) + 0.2 * Math.sin(2 * ph)) * Math.exp(-(t < 0.16 ? t : t - 0.16) * 6);
        break;
      }
      case "arrayUp": { // a swelling three-tone power-up
        ph += (2 * Math.PI * 261.6) / sr; ph2 += (2 * Math.PI * 392) / sr; ph3 += (2 * Math.PI * (523.3 + 40 * u)) / sr;
        const env = Math.min(1, t / 0.6) * Math.exp(-Math.max(0, t - 1.4) * 3);
        x = (0.4 * Math.sin(ph) + 0.3 * Math.sin(ph2) + 0.3 * Math.sin(ph3)) * env * (0.8 + 0.2 * Math.sin(t * 30));
        break;
      }
      case "beep": {
        ph += (2 * Math.PI * 1320) / sr;
        x = 0.7 * Math.sin(ph) * Math.exp(-t * 18);
        break;
      }
      case "shield": { // a shimmering hum
        ph += (2 * Math.PI * 140) / sr; ph2 += (2 * Math.PI * 141.5) / sr;
        low = lp(n, 2500, low);
        x = (0.5 * Math.sin(ph) + 0.5 * Math.sin(ph2) + 0.15 * low * Math.sin(t * 60)) * Math.min(1, t / 0.15) * Math.exp(-t * 2.2);
        break;
      }
      case "alarm": { // two falling klaxon notes
        const f = (t % 0.6) < 0.3 ? 620 : 470;
        ph += (2 * Math.PI * f) / sr;
        x = 0.5 * Math.sign(Math.sin(ph)) * 0.4 * Math.exp(-t * 1.5) + 0.3 * Math.sin(ph) * Math.exp(-t * 1.5);
        break;
      }
      case "victory": { // a bright major chord swell
        ph += (2 * Math.PI * 392) / sr; ph2 += (2 * Math.PI * 493.9) / sr; ph3 += (2 * Math.PI * 587.3) / sr;
        x = (0.35 * Math.sin(ph) + 0.3 * Math.sin(ph2) + 0.3 * Math.sin(ph3) + 0.1 * Math.sin(2 * ph)) * Math.min(1, t / 0.08) * Math.exp(-t * 0.9);
        break;
      }
    }
    out[i] = x * fadeIn * fadeOut;
  }
  return out;
}

/** Cues from a replay, on the viewer's clock: video time = intro + tick / tps / speed. */
export function cuesFor(replay: Replay, { speed = 4, intro = 16, timeOf, introCues }: { speed?: number; intro?: number; timeOf?: (tick: number) => number; introCues?: number[] } = {}): Cue[] {
  const tps = replay.rules.tps, at = timeOf ?? ((tick: number) => intro + tick / tps / speed);
  const cues: Cue[] = [];
  const add = (kind: SfxKind, tick: number, gain = 1) => cues.push({ kind, time: at(tick), gain: GAIN[kind] * gain });
  // Intro: a swell under the title and a chime as each way-to-win card appears (times match the viewer's BEATS).
  if (introCues ?? intro >= 10) {
    cues.push({ kind: "arrayUp", time: 0.2, gain: GAIN.arrayUp * 0.8 });
    for (const time of introCues ?? [5.6, 7.9, 10.2]) cues.push({ kind: "capture", time, gain: GAIN.capture * 0.9 });
  }
  // Shots: many per second in a big fight, so they are bucketed: one sound per kind per 60 ms, louder when busier.
  const buckets = new Map<string, { kind: SfxKind; tick: number; n: number }>();
  replay.frames.forEach((f, i) => {
    const prev = i ? replay.frames[i - 1].t : 0, span = Math.max(1, f.t - prev);
    f.s.forEach(([, , , k], j) => {
      const tick = prev + ((j * 7919) % span) + 0.5;
      const kind: SfxKind = k === 0 ? "rifle" : k === 1 ? "mortar" : "laser";
      const key = `${kind}:${Math.floor(at(tick) / 0.06)}`;
      const b = buckets.get(key);
      if (b) b.n++; else buckets.set(key, { kind, tick, n: 1 });
      if (k === 1) add("blast", tick + 4, 0.45);
    });
  });
  for (const b of buckets.values()) add(b.kind, b.tick, Math.min(2, 1 + 0.2 * (b.n - 1)));
  for (const e of replay.events) {
    switch (e.type) {
      case "unit_lost": add(e.unit === "warden" || e.unit === "commander" ? "bigblast" : "blast", e.tick, e.unit === "drone" ? 0.5 : 1); break;
      case "building_destroyed": add("bigblast", e.tick, 1.2); break;
      case "lance_fired": add("lanceCharge", e.tick); break;
      case "lance_hit": add("lanceBoom", e.tick); break;
      case "relay_captured": add("capture", e.tick); break;
      case "array_online": add("arrayUp", e.tick); break;
      case "array_countdown": add("beep", e.tick); add("beep", e.tick + 4, 0.8); break;
      case "shield_up": add("shield", e.tick); break;
      case "commander_down": add("alarm", e.tick); break;
      case "commander_back": add("capture", e.tick, 0.7); break;
      case "match_over": add("victory", e.tick + 4); break;
    }
  }
  // The last 10 s of a standing Signal Array tick every second.
  const online = new Map<string, number>();
  for (const e of replay.events) if (e.type === "array_online") online.set(e.id, e.tick);
  for (const [id, start] of online) {
    const lost = replay.events.find((e) => e.type === "building_destroyed" && e.id === id)?.tick ?? Infinity;
    const end = replay.result?.ticks ?? Infinity;
    const hold = replay.rules.array.holdSeconds * tps;
    for (let s = 10; s >= 1; s--) { const tick = start + hold - s * tps; if (tick < lost && tick <= end) add("beep", tick, 0.7); }
  }
  return cues.sort((a, b) => a.time - b.time);
}

/** Mixes cues into one mono track; a soft limiter keeps dense battles from clipping. */
export function mix(cues: Cue[], seconds: number): Float32Array {
  const out = new Float32Array(Math.ceil(seconds * SAMPLE_RATE));
  const bank = new Map<string, Float32Array>();
  cues.forEach((c, i) => {
    const variant = ["rifle", "laser", "blast"].includes(c.kind) ? i % 5 : 0;
    const key = `${c.kind}:${variant}`;
    if (!bank.has(key)) bank.set(key, synthesize(c.kind, variant));
    const clip = bank.get(key)!, start = Math.round(c.time * SAMPLE_RATE);
    for (let k = 0; k < clip.length && start + k < out.length; k++) if (start + k >= 0) out[start + k] += clip[k] * c.gain;
  });
  for (let i = 0; i < out.length; i++) out[i] = Math.tanh(out[i] * 1.2) * 0.8;
  return out;
}

export function wav(samples: Float32Array, sampleRate = SAMPLE_RATE): Buffer {
  const buf = Buffer.alloc(44 + samples.length * 2);
  buf.write("RIFF", 0); buf.writeUInt32LE(buf.length - 8, 4); buf.write("WAVEfmt ", 8);
  buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(sampleRate, 24); buf.writeUInt32LE(sampleRate * 2, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34);
  buf.write("data", 36); buf.writeUInt32LE(samples.length * 2, 40);
  for (let i = 0; i < samples.length; i++) buf.writeInt16LE(Math.round(Math.max(-1, Math.min(1, samples[i])) * 32767), 44 + i * 2);
  return buf;
}
