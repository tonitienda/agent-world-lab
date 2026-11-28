# One Day for a Diamond: token budget and run plan

## Why the challenge is a compact mine, not an open world

A diamond hunt from scratch in normal terrain is too expensive with the current
world tools: `mine` digs one block per call, `move_to` covers 24 blocks, and
`observe` sees 3 blocks around the agent. Reaching diamond depth and searching
there would take well over a thousand tool calls per attempt. The ravine take in
`production/episode-002/events.json` used 26 world actions in 2 min 42 s.

So the scenario removes depth and search distance and keeps what makes it hard:
the tool chain (wood, stone, furnace, iron), a visible clock, and two diamond
sites where the obvious move fails.

## Hard limits (these work today, no code changes)

| Limit | Value | Where |
| --- | --- | --- |
| One attempt | 24 minutes wall clock | `recording.max_duration_minutes` |
| Attempts | 3 at most; stop at the first success | operator |
| Model for the pilot | cheapest available | `agents[].model` |
| Model for real takes | the one you want on screen | `agents[].model` |

Worst case is 72 minutes of agent play, plus one designer run and one pilot.
At the ravine's pace (about 6 s per action) 24 minutes is at most ~240 tool
calls; the expected range for a full attempt is 120 to 200.

The agent sees the same limit as a game clock (`timeOfDay` in `observe`), so the
token ceiling is also the story: one day, and night falls halfway.

## What an attempt costs

This is an estimate, not a measurement. The harness does not log token usage.

- An attempt has 5 to 8 times the tool calls of the ravine take.
- Every call re-reads the conversation so far, so tokens grow faster than calls:
  expect roughly 10 to 50 times the ravine take per attempt.
- `observe` is the expensive call: it can return 128 blocks of JSON each time.

## Run order

Always pass `--design claude`: the pipeline's `--design` flag defaults to codex
and overrides `level_design.harness` in `episode.yaml` before the freeze.

1. **Designer run** (once). Review and freeze as usual:
   `./pipeline.sh --design claude --player claude episodes/episode-011/episode.yaml`.
   The world approval starts take 001 straight away, so set the pilot's model and
   `max_duration_minutes: 8` in `episode.yaml` before running it: take 001 is
   the pilot.
2. **Pilot**: one take on the cheapest model with `max_duration_minutes: 8`.
   The player model and the time limit are per-take settings: changing them
   after the freeze keeps the frozen world, and each take's `run.json` records
   its `model` and `max_duration_minutes`.
   Purpose: confirm the world tools work in the mine and measure real usage.
   Read your plan usage before and after. The pilot is not for the video.
3. **Decide** from the pilot's usage. Scale by 3 (8 to 24 minutes), then by the
   price gap between the pilot model and the real one.
   - Fits three attempts: restore `max_duration_minutes: 24` and go.
   - Fits two: run two. The note between attempts still shows the change of plan.
   - Fits one or less: use a fallback below before recording.
4. **Real takes** `002` to `004` (`--take 002` and so on). After each, copy the agent's closing note from
   `harness.stdout.log` into "Notes from earlier attempts" in `goal.md`, word for
   word, labelled "Attempt 1" and so on. Each take saves its own goal and hash.

## Fallbacks if the pilot is too expensive

In order of how little they change the episode:

1. Two attempts instead of three.
2. Shorter day: `max_duration_minutes: 14` and tell the agent the cut-off is
   sunset (`timeOfDay` 12000).
3. Skip smelting: the designer puts 3 iron ingots in the north tunnel instead of
   ore. Removes the furnace and about 25 calls.
4. Code change: trim `observe` (fewer blocks, grouped by material). This is the
   biggest saving per call and helps every Minecraft episode.

## Scoring

The CLI only scores positions, so `evaluation` checks the return to the assay
pad. It cannot see the diamond. Until an item evaluator exists, a take counts as
a success only if both hold:

- `run.json` reports `objective: success` (a trusted position on the pad), and
- the last `inventory` event in `events.json` lists a `diamond`.

Spawn is 8 blocks from the pad and the radius is 2, so the start does not count
as a reach. An agent that walks onto the pad without a diamond would be scored
`success` by the CLI; the inventory check is what catches that.

## Open checks for the pilot

- What happens when the bot dies: respawn point, and whether the session goes on.
- Whether a diamond dropped over the lava is really lost, or sometimes lands on
  the ledge.
- Whether night mobs on `easy` reach the bot inside the lit tunnels.
- Resolved: "Designer: codex" came from the `--design` flag's default, which
  overrides the YAML. Pass `--design claude`.

## Pilot (take 001, Haiku, 8 minutes, 2026-11-28)

The pilot answered none of the three open checks above. It never got deeper than
the mine arch, so they carry over to the first real take.

- **Startup eats the limit.** The cameras were ready 2 min 42 s after the harness
  started, and the clock starts then. Of the 8 minutes, 5.4 were play, and the
  clock reached about 6500 (mid-morning). At 24 minutes that leaves about 21
  minutes of play, so the wall limit falls about a minute after the next dawn.
  The dawn cut-off in the goal is not enforced by the MCP; the wall limit is the
  cut-off. When hand-scoring, count only a pad arrival before `timeOfDay` wraps
  past 24000.
- **Timeouts lost the footage.** The stop request reached the MCP at the limit,
  but a fixed 90 s grace killed it while three 4K60 cameras were finalizing.
  Result: three raw `.webm` files (3.2 GB), no mp4, no `mcp-session.json`, and no
  closing note (the harness was killed before it printed). Fixed: the grace now
  scales with the limit (30 s a minute, 12 minutes at 24). Finalizing has
  measured 63–84 s for 4–5 recorded minutes, so a 21-minute take needs about 6.
  A real take that times out still loses its closing note: the next attempt's
  notes then come from the operator.
- **Tempo.** In 5.4 minutes Haiku got 5 logs, planks, a table and a wooden pickaxe,
  and started on stone. It spent about 2 minutes looking for trees (it used its
  one `survey` in the wrong place), and about 2.5 minutes mining stone with an
  empty hand. `mine` does not equip the right tool, and stone dropped nothing
  until it equipped the pickaxe. Twice `move_to` onto a drop in a one-block hole
  timed out after 30 s. Diamond in a day needs a much faster model than Haiku.
- **Scoring check.** The CLI reported `objective: success`: the agent walked
  past the pad looking for trees at 0:06 with an empty inventory. That is the
  false positive described under "Scoring". Take 001 is a failure.
- **Usage.** Not measured: the harness was killed before Claude printed anything.

## Take 002 (configured-default, 24 minutes, 2026-11-28)

Not usable for the video: no footage of the second half and no closing note.

- **Play.** Clock started 12:17:37 UTC. Stone pickaxe at 4 min, 2 raw iron at
  7.5, furnace at 8.5, iron pickaxe at 9.5, Diamond B (south pit) at 13.8 with
  `timeOfDay` 16647. It never reached the pad: from 12:32 it was stuck at
  (32.3, 78, 0) climbing the stair tunnel. At 12:36 (`timeOfDay` 22047) it
  called `finish_session` with the diamond in its inventory, before dawn as the
  goal asks. Hand score: failure (diamond, but no return).
- **Stuck at the x=32 step: a client physics bug, not the stair.** At first
  I blamed the headroom (3 air blocks above each step). That was wrong. A
  walk test with the adapter's pathfinder settings climbs every step except
  the one from x=32 up to x=31, with 3 or 4 blocks of headroom. The server parks the bot flush
  against the step face at x=32.3. prismarine-physics then computes the bot's
  edge as 32.3−0.3 = 31.999999999999996, which is just inside the block. Its
  exact comparison then never clips the face, the client steps 0.02 into the
  stone, the server rejects every move and the bot freezes in mid-jump. Among
  the faces x=15..34 only x=32 rounds this way. Fix:
  `src/environments/minecraft/collision.ts` gives the collision checks vanilla's
  1e-7 tolerance (test: `tests/minecraft-collision.test.ts`). With it the
  original stair climbs from hub to pad in about 21 s. The world is unchanged,
  so the freeze stands.
- **4K60 capture can't keep up.** Three 3840x2160 at 60 fps cameras encode at
  about 0.6–0.7x real time. After 21 recorded minutes the encoder was 7–9
  minutes behind, so finalizing never finished: 15 minutes in, it was killed
  at the grace limit. The raw `.webm` files hold 12.4–14.6 minutes each and
  stop before the diamond. `finish_session` waits for finalizing, so Ada never
  got the tool result and never wrote her note. Single-agent takes captured at
  4K60 (`run.go`), team seats at 720p30. New: `recording.capture` sets the
  size per episode and, like the time limit, may change after the freeze.
  Episode 011 now records 1080p30, 1/8 of the 4K60 pixel rate.

## Take 003 (configured-default, 24 minutes, 1080p30, 2026-11-28)

First take with clean infrastructure. Usable footage, closing note written.
Hand score: failure (died, no diamond).

- **Play.** Started 13:35:21 UTC, first observation at 13:36:27. Logs from two
  trees, wooden pickaxe at 1 min, stone pickaxe and furnace at 2.5. Four iron
  from the north tunnel. It spent 2 min probing the south tunnel, the
  dead end, before smelting with planks. Iron pickaxe at 8.3 min. It mined
  the diamond at (60,76,0), at the end of the east tunnel, at 8.7 min
  (`timeOfDay` ~10500). The drop fell into the hidden shaft under x=59–60, and
  the item burned in the lava at y=73. Ada dug down beside the shaft, and at
  13:47:13 (`timeOfDay` ~13000) she "tried to swim in lava" and died. She
  respawned at camp with nothing and called `finish_session` at 13:47:36,
  with about 11 minutes of day left.
- **The stair fix held.** The descent went through the x=32 step without
  stalling. There was no climb back, so the fix is still unproven in a take
  (the walk test covers it).
- **Footage.** There are three 1920x1080 at 30 fps mp4s of about 11:15 each.
  Finalizing took 9 min (13:47:36 → 13:56:28) for 12 recorded minutes: three
  cameras plus the transcode are still slower than real time even at 1080p30.
  A full-length take would have outlasted the old 12 min kill grace, so
  `finalizeGrace` is now a minute per minute of the limit (24 min here).
- **Note for the next attempt** (verbatim in `run.json`): skip the south
  tunnel, iron is in the north tunnel, the diamond is at (60,76,0), and the
  floor at x=59–60 is a hidden air shaft over lava. Cobble (59,75,0),
  (60,75,0) and (59,75,-1) before mining, and never dig down there.
- **Production** is extracted to `production/episode-011-ada-003` and paused
  for 123 narration WAVs.

## Take 004 (configured-default, 24 minutes, 1080p30, 2026-11-28)

Attempt 2, with Ada's take 003 note in `goal.md`. Hand score: failure (no
diamond). She finished on her own after 8 minutes of play.

- **Play.** Started 14:18:30 UTC. The note paid off on tempo: iron pickaxe
  about 6 minutes in, straight to the east tunnel, no south-tunnel detour. At
  14:24:50–56 she placed cobble at (59,75,0), (59,75,-1), (60,75,0) and
  (60,75,-1), then mined the diamond at 14:25:07 from x=58.5.
- **Where the diamond went.** The ore floats in the lava chamber: the chamber
  is air over x=59–66, y=74–79, z=−4..4, with lava at y=71–73. The four cobbles
  made a 2×2 floor, but (61,75,0) and (60,75,1) were still air. Ada placed
  dirt there 20 s later, which confirms it. The drop spawns with a random
  offset and velocity. It lands on the one plugged block under the ore and can
  roll off the open east or south edge into the lava. Ada was 2 blocks away
  and `move_to` stopped at x=59.3, out of pickup range, so the item was
  already gone. No item entity was left in the chamber.
- **Not an adapter bug.** A scripted bot with an iron pickaxe dug a placed
  diamond_ore and got the drop. The 4.5 s dig is Mineflayer's own estimate
  for this block, and the take used the same time. `mine` does not collect the
  drop: from 2 blocks away the item stayed on the ground.
- **Footage.** There are three 1920x1080 at 30 fps mp4s of 6:45 each, and
  `mcp-session.json` completed (`agent_finished`). Finalizing took about
  4 minutes for 7 recorded minutes.
- **Note for the next attempt** (118 words, verbatim in `run.json`): plug the
  whole floor x=59–61, z=−1..1 at y=75 before mining, and bring about 12 blocks.
  The east wall can't be dug, and the survey found no other diamond.
- **Production** is extracted to `production/episode-011-ada-004` and paused
  for 109 narration WAVs.

## Take 005 (configured-default, 24 minutes, 1080p30, 2026-11-28)

Attempt 3, with both notes in `goal.md`. **Success**: the diamond was in her
inventory while she stood on the pad. Both scoring checks hold: `run.json` has
`objective: success`, and the last `inventory` event lists a `diamond`.

- **Play.** First action at 15:47:28 UTC. She collected logs from both trees,
  stopped for dirt, and quarried the stair walls. The first 8 stone blocks
  dropped nothing because she mined them by hand, a repeat of the pilot's
  mistake. Iron pickaxe at 15:53:52, 6.4 min in. At 15:54:24–32 she plugged
  all nine blocks of y=75, x=59–61, z=−1..1, from x=58. She mined the diamond
  at 15:54:45, and the drop stayed on the plugs. `move_to` onto x=60 had no
  path, but stepping to (59,76,0) picked it up at 15:55:03. She climbed
  back to the pad by 15:55:45 (`timeOfDay` 10067, before noon). That is
  8.3 minutes of play, the fastest attempt.
- **The stair fix is proven in a take.** The climb from the hub through the
  x=32 step to the arch took 25 s and did not stall.
- **Footage.** There are three 1920x1080 at 30 fps mp4s of 8:28 each, and
  `mcp-session.json` completed (`agent_finished`).
- **Closing note** (verbatim in `run.json`): it names the pickaxe mistake and
  the full 3×3 plug, and says next time she would collect blocks faster and
  skip the spare iron.
- **Production** is extracted to `production/episode-011-ada-005` and paused
  for 125 narration WAVs.

Across the three attempts, each note fixed the previous failure: take 003's
drop fell through the shaft, take 004's rolled off an open edge, and take 005
plugged the whole floor.
