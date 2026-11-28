import { createRequire } from "node:module";

// Vanilla collides with a 1e-7 tolerance; prismarine-physics compares exactly.
// A bot the server parks flush against a block face at x = n + 0.3 computes its
// edge as (n + 0.3) - 0.3, which for some n (32, for one) rounds to just under n.
// The face then never clips, the client walks 4e-15 into it, the server rejects
// every move and the bot freezes in place. Episode 011 lost a take to this at the
// x = 32 step of its stair.
const EPSILON = 1e-7;

type Box = { minX: number; minY: number; minZ: number; maxX: number; maxY: number; maxZ: number };
type AABB = {
  prototype: {
    computeOffsetX(this: Box, other: Box, offset: number): number;
    computeOffsetY(this: Box, other: Box, offset: number): number;
    computeOffsetZ(this: Box, other: Box, offset: number): number;
    __emergenceTolerance?: boolean;
  };
};

const overlaps = (aMin: number, aMax: number, bMin: number, bMax: number) =>
  bMax > aMin + EPSILON && bMin < aMax - EPSILON;

// `this` is the block, `other` the moving entity, as in prismarine-physics.
function clip(offset: number, blockMin: number, blockMax: number, entityMin: number, entityMax: number) {
  if (offset > 0 && entityMax <= blockMin + EPSILON) return Math.min(blockMin - entityMax, offset);
  if (offset < 0 && entityMin >= blockMax - EPSILON) return Math.max(blockMax - entityMin, offset);
  return offset;
}

export function tolerateFloatingPointCollisions(aabb?: AABB) {
  const AABB = aabb ?? (createRequire(import.meta.url)("prismarine-physics/lib/aabb.js") as AABB);
  const p = AABB.prototype;
  if (p.__emergenceTolerance) return;
  p.computeOffsetX = function (other, offset) {
    if (!overlaps(this.minY, this.maxY, other.minY, other.maxY) || !overlaps(this.minZ, this.maxZ, other.minZ, other.maxZ)) return offset;
    return clip(offset, this.minX, this.maxX, other.minX, other.maxX);
  };
  p.computeOffsetY = function (other, offset) {
    if (!overlaps(this.minX, this.maxX, other.minX, other.maxX) || !overlaps(this.minZ, this.maxZ, other.minZ, other.maxZ)) return offset;
    return clip(offset, this.minY, this.maxY, other.minY, other.maxY);
  };
  p.computeOffsetZ = function (other, offset) {
    if (!overlaps(this.minX, this.maxX, other.minX, other.maxX) || !overlaps(this.minY, this.maxY, other.minY, other.maxY)) return offset;
    return clip(offset, this.minZ, this.maxZ, other.minZ, other.maxZ);
  };
  p.__emergenceTolerance = true;
}
