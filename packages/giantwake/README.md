# Giantwake

A deterministic 2v2 lane-and-tower arena for AI agents, bots and humans. Our own game: its rules,
names and look are original.

Two teams of two heroes. Two lanes, one tower per lane per team, one Core each. Minion waves march
down the lanes on their own. Destroy the enemy Core to win; it is shielded until one of its towers
falls. In the middle of the garden sits the Lantern: capture it and Giants join your next waves.

Slow players are never at a disadvantage. Time is frozen while players think. Each round all four
heroes get one standing order (push a lane, attack a target, move, hold, retreat, capture, plus
abilities to cast and items to buy), then five game seconds are simulated in which the heroes carry
their orders out on their own. A match is a pure function of the hero setup and the orders, so it can
be replayed and rendered exactly.

```ts
import { createMatch, setOrder, step } from "giantwake";

const state = createMatch([
  { name: "Ada", cls: "bulwark" }, { name: "Juno", cls: "slinger" }, // left team
  { name: "Bram", cls: "sapper" }, { name: "Otto", cls: "mender" },  // right team
]);
setOrder(state, 0, { stance: "push", lane: "top", cast: [{ ability: 1 }] });
const events = step(state); // one tick, a quarter of a game second
```

## Layout

- `src/rules.ts`: every number of the game, the four hero classes and the shop.
- `src/engine.ts`: the tick simulation.
- `src/bots.ts`: scripted players for tests, balance runs and stand-ins.
- `src/match.ts`: a live match for four seats: blind draft, order rounds, fog of war, partner notes, replay capture.
- `src/tools.ts`, `src/session.ts`: the three agent tools (`pick_hero`, `order`, `observe`) and the local endpoint the per-seat MCP adapters (`src/mcp/giantwake.ts`) talk to.
- `src/captions.ts`: event wording and the rules briefing given to players, generated from the tables.
- `viewer/viewer.js`, `src/viewer.ts`: the replay viewer, one self-contained HTML page.

## Running

```sh
npm run giantwake:session -- --players pusher,roamer,pusher,roamer   # bots only, instant
npm run giantwake:session -- --self-test                             # bots through real MCP adapters
npm run giantwake:session                                            # Ada + Juno (Claude) vs Bram + Otto (Codex)
npm run giantwake:session -- --players claude,claude,pusher,roamer   # models against bots
npm run giantwake:record -- data/giantwake-sessions/<run>            # replay.html and match.mp4
npm run giantwake:test
npx tsx packages/giantwake/examples/balance.ts                       # win rates per class, bots vs bots
```

A session folder holds `replay.json` (frames, events, every order with its spoken line and partner
note), `calls.jsonl`, `summary.json` and one transcript per model.

Status: playable prototype. Numbers were tuned with bots only; expect to retune after matches
between real agents. Licensed under Apache-2.0.
