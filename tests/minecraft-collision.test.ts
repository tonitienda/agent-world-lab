import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { tolerateFloatingPointCollisions } from "../src/environments/minecraft/collision.js";

const AABB = createRequire(import.meta.url)("prismarine-physics/lib/aabb.js");

// Take 002 of episode 011 froze for good flush against the stair step at x=32:
// a player at x=32.3 has its edge at 32.3-0.3 = 31.999999999999996, so the step
// face (maxX 32) never stopped it and the server rejected every move.
test("a player flush against a block face at x=32.3 is stopped by it", () => {
  const step = new AABB(31, 78, 0, 32, 79, 1);
  const player = new AABB(32.3 - 0.3, 78.42, 0.2, 32.3 + 0.3, 80.22, 0.8);
  assert.ok(player.minX < 32, "fixture must reproduce the rounding");
  tolerateFloatingPointCollisions(AABB);
  assert.equal(step.computeOffsetX(player, -0.0196), 32 - player.minX);
  assert.ok(player.minX + step.computeOffsetX(player, -0.0196) >= 32 - 1e-12);
});

test("tolerance keeps ordinary collisions and misses as they were", () => {
  tolerateFloatingPointCollisions(AABB);
  const wall = new AABB(10, 64, 0, 11, 65, 1);
  // Moving toward a face that is 0.5 away clips to the gap.
  assert.equal(wall.computeOffsetX(new AABB(11.5, 64, 0.2, 12.1, 65.8, 0.8), -1), -0.5);
  // A player standing on top of the block does not collide with it sideways.
  assert.equal(wall.computeOffsetX(new AABB(11.5, 65, 0.2, 12.1, 66.8, 0.8), -1), -1);
  // Falling onto it lands on it.
  assert.equal(wall.computeOffsetY(new AABB(10.2, 65.5, 0.2, 10.8, 67.3, 0.8), -1), -0.5);
  // A player in the next lane along z passes by.
  assert.equal(wall.computeOffsetX(new AABB(11.5, 64, 1, 12.1, 65.8, 1.6), -1), -1);
});
