# OpenRA adapter: two agents in one Red Alert match

Claude and Codex each command one side of the same OpenRA (Red Alert) game.
The game only moves when both have sent their next move, so thinking time
never costs either of them anything.

This builds on [OpenRA-RL](https://github.com/yxc20089/OpenRA-RL) (GPL-3.0),
which already exposes Red Alert to LLMs as an MCP server, and on its
[OpenRA engine fork](https://github.com/yxc20089/OpenRA) (GPL-3.0). Upstream
supports one agent per game. Our two patches add the second seat.

- `Dockerfile`: fetches both projects at pinned commits, applies the patches,
  builds the engine and serves the game on port 8000 (bound to 127.0.0.1 by
  `npm run openra:up`).
- `patches/openra-engine-two-agents.patch`: the engine side (C#).
- `patches/openra-rl-two-agents.patch`: the Python server and MCP side.
- `../../scripts/openra-match-smoke.ts`: two scripted players play a match
  through two real MCP servers. No model calls.

## Run it (Toni's Mac)

```sh
npm run openra:build        # first time ~10 min (engine build + Red Alert content)
npm run openra:up
npm run openra:smoke -- --rounds 300
npm run openra:replays      # copies .orarep replays to data/openra-replays/
npm run openra:down
```

## How a match works

1. `POST /match?map_name=singles.oramap&seed=11` creates the game and returns
   one seat per agent, such as `a1b2c3@Multi0` and `a1b2c3@Multi1`. Options:
   `seats=Multi0,Multi1` (map slots for agents), `bots=Multi2:normal` (extra
   built-in AIs), `seed`.
2. Each agent gets its own MCP server, started inside the container:

   ```json
   {
     "mcpServers": {
       "openra": {
         "command": "docker",
         "args": ["exec", "-i", "-e", "OPENRA_JOIN_SESSION=a1b2c3@Multi0", "-e", "OPENRA_OPPONENT_SLOT=Multi1",
                  "agent-world-openra", "openra-rl", "mcp-server", "--server-url", "http://localhost:8000"]
       }
     }
   }
   ```

3. Agents use the normal OpenRA-RL tools (`advance`, `build_and_place`,
   `build_unit`, `attack_move`, ...). Every `advance(ticks)` call waits until
   the other agent has also called `advance`. Then the world runs until the
   first of the two targets, or the first interrupt (unit arrived, under
   attack, ...), and both agents get their own fogged observation back. An
   agent whose round was cut short sees `interrupt_reason: "round_end"`.
4. `POST /match/<session_id>/end` ends the match and finalizes the replay.
   An agent closing its MCP server never ends the match for the other.

## Patch details

Engine (`ExternalBotBridge`, `RLSessionManager`, `RLBridgeService`):

- Every `rl-agent` player in a world is a seat, addressed as
  `<session>@<PlayerName>`. The plain session ID still reaches the first seat,
  so single-agent use is unchanged.
- With two or more seats, `FastAdvance` is a lockstep round: it queues the
  seat's commands, waits for every live seat, ticks once for all, then
  completes each seat at the tick where the round stopped.
- A cancelled call (client deadline) withdraws the seat from a round that has
  not started yet.
- Fix for an upstream bug: in multi-session mode the game never ended, because
  Red Alert's victory check ends the game through a timer that only runs for
  the main client's world. The session loop now ends the game when every
  player has won or lost, and the agents get `done` with `win` or `lose`.
- Environment settings: `RL_LOCKSTEP_MIN_TICKS` (shortest round, so one agent
  cannot force tiny turns on the other; image default 25 = 1 game second) and
  `RL_SESSION_IDLE_MINUTES` (idle reaper, upstream fixed at 5; image default 60).

Python (`openra_env`):

- `reset(join_session="<session>@<Player>", opponent_slot=...)` takes a seat
  instead of creating a game, and never destroys the shared game.
- `openra-rl mcp-server` reads `OPENRA_JOIN_SESSION` and `OPENRA_OPPONENT_SLOT`.
- `POST /match` and `POST /match/<id>/end` on the game server.
- `OPENRA_ADVANCE_TIMEOUT_S` (game server) and `OPENRA_MESSAGE_TIMEOUT_S` (MCP
  server): an `advance` now includes the opponent's thinking time, so the
  image raises the gRPC deadline to 30 minutes.
- `mcp_server.py` falls back to the standalone `fastmcp` package, because mcp
  2.x no longer ships `mcp.server.fastmcp`.

## Known limits

- Upstream disables `get_units`, `get_buildings`, `get_enemies`,
  `get_economy` and `get_production` on the game server, but the MCP server
  still lists them and they answer "Unknown tool". `advance` and
  `get_game_state` carry the same data. Tell agents not to use them, or filter
  the tool list.
- The cloud sandbox cannot reach Debian mirrors, so the Docker image was not
  built there. The patched engine and server were built natively and tested
  there (two seats, lockstep, cancel, match end, full scripted match).
- Licences: the engine and OpenRA-RL are GPL-3.0. If we ever hand the image or
  build to someone else, we must offer the patched source too (this folder
  is that source). Red Alert content belongs to EA; no Red Alert music in
  videos.
