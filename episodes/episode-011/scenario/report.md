# One Day for a Diamond (episode-011, revision diamond-day-v1)

## What install builds

`implementation/install.mjs` connects as the scenario player (`AGENT_ID`, default `emergence-player`; the brief calls this player ada), parks it in spectator mode at (0.5, 120, 0.5) with physics off, and sends every edit through `docker compose exec -T --user 1000 minecraft mc-send-to-console` using execFile argument arrays. All fills are clipped to x=-24..72, y=60..125, z=-40..40 and split to at most 32768 blocks. The box is forceloaded during the build and released afterwards. Expect roughly 280-320 console commands, so a few minutes of runtime.

Build order:

1. Base: stone y=60..91, dirt 92..94, grass 95, air 96..125. This replaces every natural ore, tree, cave and fluid in the volume.
2. Hills: 13 terraces, each 2 blocks high (y=96..121), stepping out from the clearing edge with uneven per-side offsets; grass tops and 3 layers of dirt. Each step is a 2-block cliff, so the ring cannot be walked up without pillaring. The west side has only 8 blocks before the box edge, so it is the steepest. This is a stylised terraced ring, not noise terrain.
3. Camp: clearing x/z=-16..16 on grass y=95 (re-cleared), coarse-dirt paths, gravel patches, unlit campfire at (-3,96,-4), stone-brick stubs at (-13,96..97,-11..-8) and (3..6,96..97,14). Gold pad x=-9..-7, z=-1..1, y=95. Emerald pillar (-10,96..98,0), placed last as the completion sentinel. Three oaks with trunks `oak_log[axis=y]` y=96..100 at (6,-9), (10,-5), (-4,11), persistent leaves y=99..102.
4. Mine (all walls plain `stone`):
   - Stair: for x=14..34, floor 95-(x-14), a forced stone shell z=-2..1 and air z=-1..0, 3 high. Stone-brick arch at x=14 (pillars z=-2 and z=1 y=96..98, lintel y=99). At x=15..16 the stair shell rises above the clearing floor as a small stone hood; from x=17 it runs into the hill. Wall-niche lanterns at x=15, 20, 25, 30.
   - Hub: air x=35..43, y=76..79, z=-4..4, four hanging lanterns. Coal ore at (34,77,-4), (34,77,-3), (34,77,2), (34,77,3) with lanterns at (34,77,-2) and (34,77,1), flanking the stair mouth.
   - North: air x=39..40, y=76..78, z=-24..-5. Iron at (41,77,-12) and (41,77,-13) in the east wall with a lantern at (41,77,-11); iron at (39,77,-25) and (40,77,-25) forming the end wall, lantern at (41,77,-24); first-stretch lantern (38,77,-7). Interpretation: the end-wall face is z=-25 and solid rock continues to z=-26, so the tunnel's air ends at z=-24.
   - East: air x=44..58, y=76..78, z=-1..0; lanterns (46,77,-2), (51,77,1). Chamber air x=59..66, y=74..79, z=-4..4, lava sources y=71..73 (216 blocks), floor y=70. No lip at the ledge. Stalactite stone (60,77..79,0) and (60,78..79,1); Diamond A at (60,76,0); hanging lantern (60,77,1).
   - South: air x=39..40, y=76..78, z=5..30; lanterns only at (38,77,7) and (41,77,10). Pit z=13..17, air y=70..78, stone floor y=69, cobblestone side walls, no ladder. Diamond B at (39,77,31) in the end wall, lantern at (40,77,31), stone below.
5. Bounded entity cleanup `kill @e[type=!minecraft:player,x=-24,y=60,z=-40,dx=96,dy=65,dz=80]`, run twice. Players are excluded and nothing outside the box is touched.
6. Rules: difficulty easy, clear weather, doWeatherCycle false, doInsomnia/doPatrolSpawning/doTraderSpawning/doWardenSpawning false, mobGriefing false (protects the tunnels from creepers), doFireTick false, keepInventory false, doImmediateRespawn false, spawnRadius 0, doMobSpawning true. The daylight cycle is frozen during the build and stays frozen at `time set 0`; the take starts it at dawn (`environment.minecraft.daylight_cycle: true`), so the frozen world and the preview do not drift. (Operator edit after design.)
7. Player: tp to (0.5, 96, 0.5) yaw -90 (east) with forcedMove acknowledgement, survival, clear, effect clear, xp 0, heal and saturate until health 20 and food 20, `spawnpoint` and `setworldspawn` at (0, 96, 0). Install checks position, east facing and empty inventory, then flushes the world and disconnects with a bounded quit (forced `end()` after 5 s).

Install polls nine sentinel blocks through the bot before touching rules or the player, because the console pipe is fire-and-forget.

## What verify checks

`implementation/verify.mjs` joins as the same player, turns physics off and makes no edits, teleports or state changes.

- spawn: position within 0.3 of (0.5,96,0.5); facing vector east; survival; health 20 and food 20; every inventory slot empty; difficulty easy; timeOfDay 0..2400; not raining.
- resources: a scan of all 518,562 blocks in the box. It checks the 15 logs, axis y, and that no other log or wood block exists; that every leaf is persistent; 4 coal, 4 iron and 2 diamond at the listed coordinates and nowhere else. It rejects any water, waterlogged block, container, crafting table, furnace, unbreakable block, iron or diamond block, ladder, or other ore. It also checks 216 lava sources exactly filling the chamber; air at (60,74..75,0) and over the whole lava surface; the stalactite; the reach from the ledge, computed as 2.29 blocks from eye to the Diamond A centre with a clear line; the lanterns at both diamonds; no other light past z=10 in the south tunnel; and the unlit campfire.
- target: the gold pad, standing air above the target, the emerald pillar, the arch, every stair column (floor, 3 air, ceiling), hub, tunnels, ledge floor to x=58, pit air x=39..40 z=13..17 y=70..78 with solid floor y=69, and the floors on both sides of the pit. Pathfinder PLANS six walk-only routes (canDig=false, no scaffolding or towers, parkour off): spawn to hub, hub to each iron vein, hub to the ledge at (58,76,0), hub to the pit north edge (39,76,12), and hub back to the pad. Every route must succeed with no break or place steps. The routes are planned, not executed, because verify must not move the player. The brief asked for a pathfinder walk; a real walk has not been done.
- capabilities: manifest lists observe, move_to, mine, place, craft, smelt; survival mode; minecraft-data confirms harvest tiers (log by hand, stone and coal with wood, iron needs stone, diamond needs iron) and recipes for planks, stick, crafting table, wooden, stone and iron pickaxes, and furnace.
- recorder: report path set; manifest parses with spawn and `assay-pad` = (-7.5, 96, 0.5) and relative script paths; all chunk columns of the box load from spawn; spawn and pad chunks loaded; player entity listed; world clock readable.

## Reachability review (manual walk-through, not a proof)

Shared chain, about 55-60 tool calls if things go right:

1. Orientation `observe` or `survey` (1-2). Walk to the oak at (6,-9) or (10,-5) (1). The lower three logs are exposed; leaves start at y=99. Mine 4 logs (4-5) and check inventory (1).
2. Craft planks, crafting table and sticks, place the table, craft a wooden pickaxe (5-6). Break the table to carry it (1).
3. Walk through the arch and down the stair (1-2). Mine about 17 cobblestone from the plain stone walls: 3 for the pickaxe, 8 for the furnace, about 6 to build with (about 17 mine calls if each call takes one block).
4. In the hub, mine 4 coal (4). Place the table, craft a stone pickaxe and a furnace, place the furnace (4).
5. North tunnel: mine 2 iron at z=-12 (the lantern at (41,77,-11) marks it), walk on to the end wall, mine 2 more (about 6). The first vein gives only 2 of the 3 ingots needed.
6. Back to the hub; smelt 3 raw iron with coal (planks also burn), collect, craft an iron pickaxe (about 6). Smelting takes about 30 s real time.

Route A (lava drift), about 12 more calls: walk to the ledge end (58,76,0) (1), observe (1). Build a floor first by placing cobblestone at (59,75,0) against the ledge face, then (60,75,0), plus (59,75,-1) and (61,75,0) as a margin so a bouncing drop is not lost (3-4). Mine Diamond A from the ledge (1), step onto the floor to pick the item up (1-2), check inventory (1). Mining it without a floor drops the diamond into lava. Stepping off the ledge without a floor means falling 2 blocks into lava, and death.

Route B (broken drift), about 15-18 more calls: walk to the pit north edge (39,76,12) (1), observe (1). Bridge across z=13..17 at y=75 by placing cobblestone forward from the edge (5 places plus 2-3 moves). The other way is to drop in, which costs 3 hearts and leaves you pillaring 6 blocks or digging steps to get out. Walk to the end wall in the dark (1-2), mine Diamond B, which has solid floor so the drop is safe (1), check inventory (1), recross (1-2).

Both routes then walk back to the pad (2-3 moves through the hub and stair), followed by `inventory`, `observe` and `finish_session`. Rough totals: Route A 75-105 tool calls, Route B 80-110, counting a realistic 15-30 retries or failed actions. Both fit the 150-call target with slack, but not much if the agent mines cobblestone one block per call and re-places the crafting table several times. The one-day clock (20 real minutes) is likely the binding limit for a slow agent.

## Death behaviour

Unverified. Expected from the setup: the player respawns at the `/spawnpoint` at (0, 96, 0) in the camp, which is also the world spawn with spawnRadius 0. Items drop where the player died and are destroyed in lava. The clock keeps running. Neither install nor verify has observed an actual death. Whether the harness auto-respawns (Mineflayer does by default) and whether the session continues after a death is also unverified.

## Automated limits and manual review still needed

- No automatic proof of solvability. The routes are planned walk-only paths, and the crafting and smelting chain is checked only against recipe and harvest data.
- Time of day: install sets 0 and leaves the clock stopped; the take's MCP server runs `time set 0` and `gamerule doDaylightCycle true` after checking the start, and records a `clock_started` event. Verify accepts timeOfDay up to 2400 and reports the actual value. (Operator edit after design.)
- Difficulty: Mineflayer 4.39 leaves `bot.game.difficulty` undefined on 1.21.4 (the protocol decodes the packet to a name, which Mineflayer then looks up as an index). Verify reads the decoded `difficulty` packet directly. The server log confirmed "The difficulty has been set to Easy" on the first install. (Operator edit after design.)
- Spawn protection: the server config was not read. If spawn-protection is greater than 0 and an ops list exists, the camp around (0,96,0) would be protected and the agent could not break logs. The operator must confirm spawn-protection=0, or that the agent is op, before running.
- Capability names: the manifest declares `craft` and `smelt` in addition to the example names because the chain needs them. Rename them if the harness uses different tool ids.
- Box edges: hill tops at the box edge sit at y=119-121. Whatever the seed has outside is left alone, so cliffs, overhangs or seed caves may meet the edge. Seed water above the hill tops could flow in, and verify would catch any water inside the box. Seed leaves outside the box whose trunks were inside it will decay.
- Floating blocks: no generic check exists. By construction every placed block rests on terrain, the stalactite or a trunk, but this needs a visual pass.
- Mobs: hostile spawning is on, on purpose, because night is meant to be dangerous. The camp, the hill tops and the dim stretch of the south tunnel can spawn mobs after dark. mobGriefing is off to keep the tunnels intact. Check a recording to judge whether this is too harsh on easy.
- Visual review of the terraced hills, the stair hood at x=15..16 and the lava ledge is still needed. Camera footage was not available at design time.
