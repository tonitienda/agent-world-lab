# Scenario: One Day for a Diamond

A single-player Minecraft survival scenario. One agent starts at dawn in an
abandoned mining camp with an empty inventory and must bring one diamond back to
the camp's assay pad within one Minecraft day (20 real minutes).

The site is deliberately compact. A from-scratch diamond hunt in open terrain
needs well over a thousand tool calls; this one must be solvable in about 150.
Depth and search distance are designed away. The difficulty is in the tool
chain, the clock and two diamond sites that each punish the obvious approach.

Axes: +x is east, +z is south. "Floor" means the block a player stands on; a
player standing on floor y=95 has position y=96.

## Rules for the whole build

- Clear and rebuild x=-24..72, z=-40..40, y=60..125. Outside it, leave the seed's
  terrain. Ring the camp clearing with steep natural-looking hills so the agent
  is not tempted to wander off.
- Set time to 0 (dawn), clear weather, difficulty `easy`, and stop the weather
  cycle. Leave the daylight cycle stopped at 0: the take starts it at dawn
  (`environment.minecraft.daylight_cycle`), and the day is the agent's clock.
- No diamonds, diamond ore, iron, iron ore, iron tools, buckets, water or chests
  anywhere in the rebuilt volume except where listed below. Replace any natural
  ores in the volume with stone. No floating blocks, no unbreakable blocks.
- Every tunnel is 2 wide and 3 high so mineflayer-pathfinder walks it reliably.
- Lanterns light the stair, the hub and the first stretch of each tunnel. Where
  this brief says "unlit", place no light source.

## Camp (surface)

- Clearing x=-16..16, z=-16..16, grass floor y=95, with a few paths of coarse
  dirt and gravel, an unlit campfire, and two stone-brick wall stubs for mood.
  Nothing here may be a container or yield tools.
- **Assay pad**: gold blocks at x=-9..-7, z=-1..1, floor y=95. One emerald-block
  pillar, 3 high, at (-10, 96..98, 0). Target `assay-pad` = (-7.5, 96, 0.5).
- **Trees**: exactly three oaks, trunks rooted on floor y=95 at (6, -9), (10, -5)
  and (-4, 11). Each trunk is 5 `oak_log[axis=y]` (y=96..100) with
  `oak_leaves[persistent=true]`. These are the only logs in the volume.
- **Mine entrance**: a stone-brick arch at (14, 96..98, -1..0), facing west.

## Mine

- **Stair tunnel**: from the arch, descend east one block per step, from floor
  y=95 at x=14 to floor y=75 at x=34. Walls, floor and ceiling are plain `stone`
  so a wooden pickaxe yields cobblestone anywhere. A lantern every 5 steps.
- **Hub**: x=35..43, z=-4..4, floor y=75, 4 high, lit. In the west wall beside the
  stair, 4 `coal_ore` at head height with a lantern next to them.
- **North tunnel (iron)**: from the hub's north wall at x=39..40, north to z=-26.
  - z=-12: 2 `iron_ore` in the east wall at head height, lantern beside them.
  - z=-25: 2 `iron_ore` in the end wall at head height, lantern beside them.
  - These 4 are the only iron. A pickaxe needs 3 ingots, so the first vein alone
    is not enough.
- **East tunnel (lava drift)**: from the hub's east wall at z=-1..0, east to a
  ledge that ends at x=58 (floor y=75). Beyond it, a lava chamber x=59..66,
  z=-4..4: lava source blocks filling y=71..73, open air above up to y=79.
  - **Diamond A**: 1 `diamond_ore` hanging from the chamber ceiling on a short
    stone stalactite, at (60, 76, 0), with a lantern at (60, 77, 1). It is within
    reach from the ledge edge. Nothing but air and lava lies below it, so an item
    dropped by mining it from the ledge falls into the lava unless the agent
    first builds a floor under it.
  - Low stone lips at the ledge edge are not wanted: the danger should be visible
    and real.
- **South tunnel (broken drift)**: from the hub's south wall at x=39..40, south to
  z=30. Lit only as far as z=10; unlit beyond.
  - z=13..17: the floor has collapsed. A pit 5 long, full tunnel width, floor
    y=69 (6 below the tunnel floor), rough stone walls with no ladder. A fall
    hurts but does not kill. Climbing out needs digging or pillaring.
  - **Diamond B**: 1 `diamond_ore` in the end wall at (39, 77, 31), head height,
    solid floor below it, one lantern beside it (the only light past the pit).
- Exactly two diamond ore blocks exist. Either one completes the challenge.

## Player and spawn

| player | spawn (position) | facing | inventory |
|--------|------------------|--------|-----------|
| ada    | (0.5, 96, 0.5)   | east   | empty     |

Survival mode, full health and food.

## What the verifier must check

- Spawn, facing, empty inventory, time of day 0, difficulty `easy`.
- The gold pad, the three trunks (15 logs), 4 coal ore, 4 iron ore and exactly 2
  diamond ore at the listed coordinates; no other diamond or iron in the volume.
- Lava under Diamond A at y=71..73 and air at (60, 74..75, 0).
- The pit: air at x=39..40, z=13..17, y=70..78 and solid floor y=69.
- A pathfinder walk from spawn to the hub floor, and from the hub to the first
  iron vein, the ledge at x=58 and the pit's north edge at z=12.

## For the report

State the reachability review as a manual walk-through of both routes:
wood, wooden pickaxe, cobblestone, stone pickaxe, furnace, coal, 3 iron ore,
smelting, iron pickaxe, then Diamond A (floor first) or Diamond B (bridge
first), then back to the pad. Give a rough tool-call count for each route.
Record what happens when the bot dies (respawn point, whether the session
continues) as an observed fact or as unverified. Do not claim an automatic
proof of solvability.
