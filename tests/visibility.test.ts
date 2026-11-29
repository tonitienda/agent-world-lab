import test from "node:test";
import assert from "node:assert/strict";
import { Vec3 } from "vec3";
import type { Bot } from "mineflayer";
import { canSee } from "../src/environments/minecraft/visibility.js";

// Episode 011's north tunnel: air at x=39..40, a stone wall at x=41 with iron
// ore at (41,77,-13). From (39.5003, 76, -14.5), where attempt 1 stood, the ray to the ore's centre
// grazes the corner of the stone at (41,77,-14), so a centre-only check misses it.
function tunnel(x: number) {
  const solid = new Set<string>();
  for (let y = 74; y <= 79; y++) for (let z = -30; z <= 0; z++) {
    for (const wx of [38, 41]) solid.add(`${wx},${y},${z}`);
    if (y < 76 || y > 78) for (const wx of [39, 40]) solid.add(`${wx},${y},${z}`);
  }
  const key = (p: Vec3) => `${p.x},${p.y},${p.z}`;
  const blockAt = (p: Vec3) => solid.has(key(p.floored()))
    ? { position: p.floored(), boundingBox: "block", transparent: false, shapes: [] }
    : { position: p.floored(), boundingBox: "empty", transparent: true, shapes: [] };
  const raycast = (from: Vec3, dir: Vec3, range: number) => {
    for (let t = 0; t <= range; t += 0.00002) {
      const p = from.plus(dir.scaled(t)).floored();
      if (solid.has(key(p))) return blockAt(p);
    }
    return null;
  };
  const entity = { position: new Vec3(x, 76, -14.5), eyeHeight: 1.62 };
  const canSeeBlock = (b: { position: Vec3 }) => {
    const eye = entity.position.offset(0, entity.eyeHeight, 0);
    const d = b.position.offset(0.5, 0.5, 0.5).minus(eye);
    const range = d.norm();
    const hit = raycast(eye, d.normalize(), range);
    return Boolean(hit && hit.position.equals(b.position));
  };
  return { entity, blockAt, canSeeBlock, world: { raycast } } as unknown as Bot;
}

test("a wall ore stays visible when the centre ray grazes a neighbouring corner", () => {
  const ore = { position: new Vec3(41, 77, -13) };
  const bot = tunnel(39.5003);
  assert.equal(bot.canSeeBlock(ore as never), false, "fixture reproduces the centre-only miss");
  assert.equal(canSee(bot, ore), true);
  assert.equal(tunnel(39.4998).canSeeBlock(ore as never), true, "half a millimetre west, the centre ray gets through");
});

test("a block buried inside the wall stays hidden", () => {
  const buried = tunnel(39.5);
  (buried as unknown as { blockAt: (p: Vec3) => unknown }).blockAt = () => ({ boundingBox: "block", transparent: false });
  assert.equal(canSee(buried, { position: new Vec3(42, 77, -13) }), false);
});
