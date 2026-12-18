// Sound effects for a Relay War replay: cues from the recorded frames and events, synthesized
// procedurally (original, deterministic; no recordings or third-party samples).
import type { Replay } from "./match.js";

export const SFX_SAMPLE_RATE = 48000;
export const SFX_KINDS = ["zap", "laser", "shell", "pop", "boom", "build", "capture", "shield", "commander-down", "commander-back", "lance-charge", "lance-hit", "array-online", "countdown", "victory", "stinger"] as const;
export type SfxKind = typeof SFX_KINDS[number];
export type SoundCue = { kind: SfxKind; time: number; tick: number; gain: number };

const GAIN: Record<SfxKind, number> = {
  zap: 0.07, laser: 0.11, shell: 0.16, pop: 0.16, boom: 0.42, build: 0.16, capture: 0.26, shield: 0.24, "commander-down": 0.42, "commander-back": 0.28,
  "lance-charge": 0.3, "lance-hit": 0.55, "array-online": 0.3, countdown: 0.24, victory: 0.38, stinger: 0.3,
};
const LENGTH: Record<SfxKind, number> = {
  zap: 0.09, laser: 0.16, shell: 0.5, pop: 0.3, boom: 1.0, build: 0.32, capture: 0.5, shield: 0.8, "commander-down": 1.4, "commander-back": 0.7,
  "lance-charge": 1.0, "lance-hit": 1.8, "array-online": 1.2, countdown: 0.35, victory: 2.6, stinger: 1.2,
};

/** The same timeline as the 3D viewer without a cut: `intro` seconds of title cards, then the match at `speed`. */
export function soundCues(replay: Replay, options: { speed: number; intro: number; beats?: number[] }): SoundCue[] {
  const tps = replay.rules.tps, intro = options.intro;
  const at = (tick: number) => intro + tick / tps / options.speed;
  // Intro beats: a stinger on the title, a swell on the how-to-win card, a chime for each goal.
  const [title, card, ...goals] = options.beats ?? [0.2];
  const cues: SoundCue[] = [{ kind: "stinger", time: title, tick: 0, gain: GAIN.stinger }];
  if (card !== undefined) cues.push({ kind: "shield", time: card, tick: 0, gain: GAIN.shield * 0.7 });
  for (const g of goals) cues.push({ kind: "build", time: g, tick: 0, gain: GAIN.build * 1.2 });
  const push = (kind: SfxKind, tick: number, scale = 1) => cues.push({ kind, tick, time: at(tick), gain: GAIN[kind] * scale });
  for (const f of replay.frames as { t: number; s: [string, number, number, number][] }[]) {
    const counts = [0, 0, 0];
    for (const s of f.s) counts[s[3]] = (counts[s[3]] ?? 0) + 1;
    if (counts[0]) push("zap", f.t, Math.min(2, Math.sqrt(counts[0])));
    if (counts[2]) push("laser", f.t, Math.min(2, Math.sqrt(counts[2])));
    if (counts[1]) push("shell", f.t + 4, Math.min(1.6, Math.sqrt(counts[1])));
  }
  for (const e of replay.events as { tick: number; type: string; secondsLeft?: number }[]) {
    switch (e.type) {
      case "unit_lost": push("pop", e.tick); break;
      case "building_destroyed": push("boom", e.tick); break;
      case "building_done": push("build", e.tick); break;
      case "relay_captured": push("capture", e.tick); break;
      case "shield_up": push("shield", e.tick); break;
      case "commander_down": push("commander-down", e.tick); break;
      case "commander_back": push("commander-back", e.tick); break;
      case "lance_fired": push("lance-charge", e.tick); break;
      case "lance_hit": push("lance-hit", e.tick); break;
      case "array_online": push("array-online", e.tick); break;
      case "array_countdown": push("countdown", e.tick, (e.secondsLeft ?? 60) <= 10 ? 1.4 : 1); break;
      case "match_over": push("victory", e.tick); break;
    }
  }
  // Same-kind sounds closer than 70 ms become one, a little louder.
  const out: SoundCue[] = [], last = new Map<SfxKind, SoundCue>();
  for (const c of cues.sort((a, b) => a.time - b.time || a.kind.localeCompare(b.kind))) {
    const prev = last.get(c.kind);
    if (prev && c.time - prev.time < 0.07) { prev.gain = Math.min(prev.gain * 1.25, GAIN[c.kind] * 2.2); continue; }
    out.push(c); last.set(c.kind, c);
  }
  return out;
}

function rng(seed: number) { return () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2147483648 - 1); }

export function synthesizeEffect(kind: SfxKind): Float32Array {
  const sr = SFX_SAMPLE_RATE, d = LENGTH[kind], out = new Float32Array(Math.ceil(d * sr));
  const noise = rng(911 + SFX_KINDS.indexOf(kind));
  let ph = 0, ph2 = 0, low = 0, low2 = 0;
  const tone = (f: number) => { ph += (2 * Math.PI * f) / sr; return Math.sin(ph); };
  const tone2 = (f: number) => { ph2 += (2 * Math.PI * f) / sr; return Math.sin(ph2); };
  const lp = (x: number, cutoff: number) => (low += (1 - Math.exp((-2 * Math.PI * cutoff) / sr)) * (x - low));
  const lp2 = (x: number, cutoff: number) => (low2 += (1 - Math.exp((-2 * Math.PI * cutoff) / sr)) * (x - low2));
  const notes = (t: number, seq: number[], step: number, decay: number) => { const k = Math.min(seq.length - 1, Math.floor(t / step)), tt = t - k * step; return { f: seq[k], env: Math.min(1, tt / 0.006) * Math.exp(-tt * decay) }; };
  for (let i = 0; i < out.length; i++) {
    const t = i / sr, u = t / d, n = noise();
    let s = 0;
    switch (kind) {
      case "zap": s = (0.6 * Math.sign(tone(1900 * Math.exp(-t * 30) + 500)) * 0.5 + 0.3 * n) * Math.exp(-t * 45); break;
      case "laser": s = (0.7 * tone(2600 * Math.exp(-t * 18) + 300) + 0.25 * tone2(1300 * Math.exp(-t * 18) + 150)) * Math.exp(-t * 20); break;
      case "shell": s = (0.9 * lp(n, 900 * (1 - u) + 120) + 0.5 * tone(70 + 60 * Math.exp(-t * 20))) * Math.exp(-t * 9); break;
      case "pop": s = (0.8 * lp(n, 2000 * Math.exp(-t * 12) + 200) + 0.35 * tone(240 * Math.exp(-t * 8) + 50)) * Math.exp(-t * 14); break;
      case "boom": s = (1.0 * lp(n, 1800 * (1 - u) ** 2 + 90) + 0.6 * tone(38 + 80 * Math.exp(-t * 10)) + 0.25 * lp2(n, 5000) * Math.exp(-t * 30)) * Math.exp(-t * 4); break;
      case "build": { const a = notes(t, [520, 780], 0.09, 22); s = (0.6 * tone(a.f) + 0.2 * tone2(a.f * 2)) * a.env + 0.25 * lp(n, 400) * Math.exp(-t * 60); break; }
      case "capture": { const a = notes(t, [660, 880, 1320], 0.1, 10); s = (0.55 * tone(a.f) + 0.2 * tone2(a.f * 1.5)) * a.env; break; }
      case "shield": s = (0.45 * tone(180 + 520 * u) + 0.3 * tone2(360 + 1040 * u) + 0.2 * lp(n, 3000 * u + 200)) * Math.sin(Math.PI * u) ** 0.7; break;
      case "commander-down": s = (0.6 * tone(700 * Math.exp(-t * 2.2) + 40) + 0.25 * tone2(705 * Math.exp(-t * 2.2) + 42) + 0.6 * lp(n, 1400 * Math.exp(-t * 3) + 80) * Math.exp(-t * 3)) * Math.exp(-t * 1.8); break;
      case "commander-back": { const a = notes(t, [440, 554, 659, 880], 0.12, 7); s = (0.5 * tone(a.f) + 0.25 * tone2(a.f * 2)) * a.env; break; }
      case "lance-charge": s = (0.45 * tone(200 + 1800 * u ** 2) + 0.3 * tone2(203 + 1810 * u ** 2) + 0.15 * n * u) * u ** 1.4; break;
      case "lance-hit": s = (1.0 * lp(n, 3500 * (1 - u) ** 3 + 70) + 0.8 * tone(30 + 90 * Math.exp(-t * 6)) + 0.4 * lp2(n, 8000) * Math.exp(-t * 20)) * Math.exp(-t * 2.4); break;
      case "array-online": s = 0.45 * Math.sign(tone(t % 0.3 < 0.15 ? 880 : 660)) * 0.6 * (t % 0.3 < 0.25 ? 1 : 0) * (1 - u) ** 0.5; break;
      case "countdown": s = (0.55 * tone(1046) + 0.2 * tone2(2093)) * Math.min(1, t / 0.004) * Math.exp(-t * 12); break;
      case "victory": {
        // A major chord swelling from the root, then held.
        const chord = [261.63, 329.63, 392, 523.25];
        let acc = 0; for (let k = 0; k < chord.length; k++) { const on = t - k * 0.12; if (on > 0) acc += Math.sin(2 * Math.PI * chord[k] * on) * (0.6 + 0.4 * Math.sin(2 * Math.PI * 5 * on) * 0.1) * Math.min(1, on / 0.03); }
        s = 0.28 * acc * Math.exp(-Math.max(0, t - 0.6) * 1.1); break;
      }
      case "stinger": s = (0.5 * lp(n, 300 + 2500 * Math.sin(Math.PI * u)) + 0.4 * tone(55)) * Math.sin(Math.PI * Math.min(1, u * 1.4)) ** 1.2 * (1 - u); break;
    }
    const edge = Math.min(1, t / 0.003, (d - t) / 0.02);
    out[i] = Math.tanh(s * 1.5) * Math.max(0, edge) * 0.8;
  }
  return out;
}

export function mixEffects(cues: SoundCue[], seconds: number): Float32Array {
  const out = new Float32Array(Math.ceil(seconds * SFX_SAMPLE_RATE));
  const bank = new Map(SFX_KINDS.map((k) => [k, synthesizeEffect(k)]));
  for (const c of cues) {
    const clip = bank.get(c.kind)!, start = Math.round(c.time * SFX_SAMPLE_RATE);
    for (let i = 0; i < clip.length && start + i < out.length; i++) if (start + i >= 0) out[start + i] += clip[i] * c.gain;
  }
  // Soft limit so a busy fight never clips: the stem stays under about -4 dBFS.
  for (let i = 0; i < out.length; i++) out[i] = 0.62 * Math.tanh(out[i] / 0.62);
  return out;
}

export function pcmWav(samples: Float32Array, sampleRate = SFX_SAMPLE_RATE): Buffer {
  const out = Buffer.alloc(44 + samples.length * 2);
  out.write("RIFF", 0); out.writeUInt32LE(out.length - 8, 4); out.write("WAVEfmt ", 8);
  out.writeUInt32LE(16, 16); out.writeUInt16LE(1, 20); out.writeUInt16LE(1, 22);
  out.writeUInt32LE(sampleRate, 24); out.writeUInt32LE(sampleRate * 2, 28); out.writeUInt16LE(2, 32); out.writeUInt16LE(16, 34);
  out.write("data", 36); out.writeUInt32LE(samples.length * 2, 40);
  for (let i = 0; i < samples.length; i++) out.writeInt16LE(Math.round(Math.max(-1, Math.min(1, samples[i])) * 32767), 44 + i * 2);
  return out;
}
