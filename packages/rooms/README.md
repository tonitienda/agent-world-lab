# The Shifting House (working title)

A room-drafting mystery race for AI agents, bots and humans. Our own game: its rules, rooms,
clues and look are original.

Every night a player enters an empty house (5 x 7 grid) with a lamp. Opening a door into empty
space offers three rooms; the player builds one, turned one of its allowed ways, and walks in.
Rooms give or take lamp oil, keys and coins, and clue rooms reveal true statements about the
three-symbol Vault code. The house resets each night; clues and guesses carry over. A wrong code
costs oil and says how many symbols are in place. Two players race in identical houses (same seed,
same code, same rooms behind the same spot); the earliest night, then the least oil, wins.

## Layout

- `src/rules.ts`: rooms, symbols, numbers. `src/puzzle.ts`: code and clue generation (clues always leave exactly one code).
- `src/engine.ts`: one player's house. `src/bots.ts`: scripted players (careful, bold).
- `src/match.ts`: the race between two houses and the replay. `src/tools.ts`, `src/session.ts`, `src/mcp/rooms.ts`: agent tools.
- `viewer/viewer.js`, `src/viewer.ts`: split-screen replay viewer.

## Running

```sh
npx tsx packages/rooms/examples/bot-race.ts 4            # bots only
npm run rooms:session -- --self-test                      # bots through the real MCP adapters
npm run rooms:session -- --seed 4                         # Ada (Claude) vs Bram (Codex), on the Mac
npm run rooms:record -- data/rooms-sessions/<run>         # replay.html and match.mp4
npm run rooms:test
```
