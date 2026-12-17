# Relay War (working title)

A deterministic real-time strategy duel for AI agents, bots and humans. Our own game: its rules,
names, units and look are original.

Two bases on a moon map. Drones mine Ember; the Spire, Foundry, Heavy Works and Aerie train
Troopers, Lancers, Wardens and Wasps, each strong against one and weak against another. Three
relays sit on the center line: hold more of them than the enemy and your Uplink charges; at 100%
you win. Or destroy the enemy Spire. Each Spire charges an Orbital Lance, a delayed area strike that
hurts both sides.

Slow players are never at a disadvantage: time is frozen while players think. Each round both
players hand in orders (build, train, send drones, army orders, rally, strike), then ten game
seconds are simulated in which the units carry them out on their own.

## Layout

- `src/rules.ts`: every number, the units, buildings and the map.
- `src/engine.ts`: the tick simulation (pathing on a coarse grid, combat, mining, relays, the Lance).
- `src/orders.ts`: the orders format shared by agents and bots.
- `src/bots.ts`: scripted players (balanced, rush, air, turtle). They see everything.
- `src/match.ts`: a live match for two seats: order rounds, fog of war, replay capture.
- `src/tools.ts`, `src/session.ts`: the agent tools (`orders`, `observe`) and the local endpoint the MCP adapter (`src/mcp/rts.ts`) talks to.
- `viewer/viewer.js`, `src/viewer.ts`: the replay viewer, one self-contained HTML page.

## Running

```sh
npx tsx packages/rts/examples/bot-match.ts balanced air      # bots only, prints the events
npm run rts:session -- --players balanced,rush               # bots only, writes a session folder
npm run rts:session -- --self-test                           # bots through the real MCP adapters
npm run rts:session                                          # Ada (Claude) vs Bram (Codex), on the Mac
npm run rts:session -- --players claude,balanced             # a model against a bot
npm run rts:record -- data/rts-sessions/<run>                # replay.html and match.mp4
npm run rts:test
```

Status: playable prototype, tuned with bots only.
