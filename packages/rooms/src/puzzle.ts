// The Vault code and the clues that pin it down. Every clue is true; together they leave one code.
import { RULES, SYMBOLS, type Symbol } from "./rules.js";

export type Code = Symbol[];
export type Clue = { text: string; test: (c: Code) => boolean };

/** Small deterministic generator (mulberry32). */
export function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export const hashSeed = (...parts: (number | string)[]) => {
  let h = 2166136261;
  for (const ch of parts.join("|")) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return h >>> 0;
};

export function allCodes(): Code[] {
  const out: Code[] = [];
  const pick = (prefix: Symbol[]) => {
    if (prefix.length === RULES.codeLength) { out.push(prefix); return; }
    for (const s of SYMBOLS) if (!prefix.includes(s)) pick([...prefix, s]);
  };
  pick([]);
  return out;
}

const POS = ["first", "second", "third"];

function trueClues(secret: Code): Clue[] {
  const clues: Clue[] = [];
  for (const a of SYMBOLS) {
    const inA = secret.includes(a);
    clues.push(inA ? { text: `The ${a} is in the code.`, test: (c) => c.includes(a) } : { text: `The ${a} is not in the code.`, test: (c) => !c.includes(a) });
    for (let p = 0; p < 3; p++) {
      if (secret[p] === a) clues.push({ text: `The ${a} is ${POS[p]}.`, test: (c) => c[p] === a });
      else if (inA) clues.push({ text: `The ${a} is not ${POS[p]}.`, test: (c) => c[p] !== a });
    }
    for (const b of SYMBOLS) {
      if (a >= b) continue;
      const inB = secret.includes(b);
      if (inA && inB) {
        const [x, y] = secret.indexOf(a) < secret.indexOf(b) ? [a, b] : [b, a];
        clues.push({ text: `The ${x} comes before the ${y}.`, test: (c) => c.includes(x) && c.includes(y) && c.indexOf(x) < c.indexOf(y) });
        clues.push({ text: `The ${a} and the ${b} are both in the code.`, test: (c) => c.includes(a) && c.includes(b) });
      } else if (inA !== inB) clues.push({ text: `Exactly one of the ${a} and the ${b} is in the code.`, test: (c) => c.includes(a) !== c.includes(b) });
      else clues.push({ text: `Neither the ${a} nor the ${b} is in the code.`, test: (c) => !c.includes(a) && !c.includes(b) });
    }
  }
  return clues;
}

/**
 * A secret and an ordered list of clues: each clue rules out something the earlier ones did not,
 * and all of them together leave exactly one code. Gentle clues come first.
 */
export function makePuzzle(seed: number): { secret: Code; clues: Clue[] } {
  const r = rng(seed);
  const codes = allCodes();
  const secret = codes[Math.floor(r() * codes.length)];
  const pool = trueClues(secret);
  for (let i = pool.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [pool[i], pool[j]] = [pool[j], pool[i]]; }
  // Weak clues (that rule out few codes on their own) early, strong ones late.
  const power = (c: Clue) => codes.filter((x) => !c.test(x)).length;
  pool.sort((a, b) => power(a) - power(b));
  let left = codes;
  const chosen: Clue[] = [];
  // Walk from weak to strong, keeping clues that still narrow the field, with a little randomness.
  for (const clue of pool) {
    if (left.length === 1) break;
    const next = left.filter(clue.test);
    if (next.length === left.length) continue;
    if (next.length > 1 && left.length - next.length < left.length / 6 && r() < 0.5) continue;
    if (next.length === 1 && chosen.length < 5) continue; // not too fast
    chosen.push(clue);
    left = next;
  }
  if (left.length !== 1) {
    // Fallback: finish with the strongest clues.
    for (const clue of [...pool].reverse()) { const next = left.filter(clue.test); if (next.length < left.length) { chosen.push(clue); left = next; } if (left.length === 1) break; }
  }
  return { secret, clues: chosen };
}

/** How many symbols of a guess are in the right place. */
export const placed = (guess: Code, secret: Code) => guess.filter((s, i) => secret[i] === s).length;
