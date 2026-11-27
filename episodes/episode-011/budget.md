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

1. **Designer run** (once). Review and freeze as usual.
2. **Pilot**: one take on the cheapest model with `max_duration_minutes: 8`.
   Purpose: confirm the world tools work in the mine and measure real usage.
   Read your plan usage before and after. The pilot is not for the video.
3. **Decide** from the pilot's usage. Scale by 3 (8 to 24 minutes), then by the
   price gap between the pilot model and the real one.
   - Fits three attempts: restore `max_duration_minutes: 24` and go.
   - Fits two: run two. The note between attempts still shows the change of plan.
   - Fits one or less: use a fallback below before recording.
4. **Real takes** `001` to `003`. After each, copy the agent's closing note from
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
- `pipeline --dry-run` prints "Designer: codex" although `episode.yaml` says
  `claude`. Check which one actually runs.
