import { Vec3 } from "vec3";
import type { Bot } from "mineflayer";

type Seen = { position: Vec3 };

// Inset points on a face: its centre and four near its corners.
const SPOTS = [[0.5, 0.5], [0.2, 0.2], [0.2, 0.8], [0.8, 0.2], [0.8, 0.8]];
const FACES = [
  { normal: new Vec3(1, 0, 0), at: (a: number, b: number) => new Vec3(1, a, b) },
  { normal: new Vec3(-1, 0, 0), at: (a: number, b: number) => new Vec3(0, a, b) },
  { normal: new Vec3(0, 1, 0), at: (a: number, b: number) => new Vec3(a, 1, b) },
  { normal: new Vec3(0, -1, 0), at: (a: number, b: number) => new Vec3(a, 0, b) },
  { normal: new Vec3(0, 0, 1), at: (a: number, b: number) => new Vec3(a, b, 1) },
  { normal: new Vec3(0, 0, -1), at: (a: number, b: number) => new Vec3(a, b, 0) },
];

// A block is visible when a ray from the eye reaches any point of a face turned
// toward the eye. Mineflayer's canSeeBlock aims only at the centre, so a block
// flush with a tunnel wall flickers in and out of sight with sub-millimetre
// moves: in episode 011 one attempt saw the wall iron from a spot where another,
// standing within a millimetre of it, saw only stone.
export function canSee(bot: Bot, block: Seen): boolean {
  if (bot.canSeeBlock(block as never)) return true;
  const world = (bot as { world?: Bot["world"] }).world;
  if (!world?.raycast || !block.position) return false;
  // A face against a full solid block cannot be seen; enclosed blocks cast no
  // rays at all, which keeps the survey's thousands of checks cheap.
  const open = FACES.filter(({ normal }) => {
    const n = bot.blockAt(block.position.plus(normal));
    return !n || n.boundingBox !== "block" || n.transparent;
  });
  const eye = bot.entity.position.offset(0, (bot.entity as { eyeHeight?: number }).eyeHeight ?? 1.62, 0);
  const target = block.position;
  const match = (b: { shapes: unknown; position: Vec3 }, iter: { intersect: (s: unknown, p: Vec3) => unknown }) =>
    Boolean(iter.intersect(b.shapes, b.position)) || b.position.equals(target);
  for (const face of open)
    for (const [a, b] of SPOTS) {
      const point = target.plus(face.at(a, b));
      const toEye = eye.minus(point);
      if (toEye.dot(face.normal) <= 0) continue;
      const delta = toEye.scaled(-1), range = delta.norm() + 0.01; // normalize() mutates
      const hit = world.raycast(eye, delta.normalize(), range, match as never) as { position: Vec3 } | null;
      if (hit && hit.position.equals(target)) return true;
    }
  return false;
}
