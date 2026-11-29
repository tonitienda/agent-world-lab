# Freeciv adapter (spike)

Headless Freeciv 3.1.4 with the JSON protocol, driven from TypeScript.

- `Dockerfile`: builds the server from the pinned source tarball, with
  `json-protocol` enabled and **delta compression disabled for every packet**.
  Stock Freeciv clients cannot connect to it.
- `src/protocol.ts`: framing codec, packet IDs and enum values.
- `src/client.ts`: a player client that tracks state and sends commands.
- `src/server.ts`: a trusted runner that runs Docker and drives the console
  (`set`, `lua`, `save`, `mapimg`). Never give this to an agent.
- `src/briefing.ts`: chat parsing and the rival-visibility rule.
- `src/scenario.ts`: the mini-war settings (map, seats, turn limit, AIs).
- `src/match.ts`: the game as one agent sees it (its own fogged client) and every
  tool action, with plain-language results.
- `src/tools.ts`, `src/session.ts`: tool schemas and the token-per-seat local
  session that `src/mcp/freeciv.ts` (one MCP server per agent) forwards to.
- `src/map.ts`: text map, route finding, chat markup.

The episode built on this is [episodes/episode-012](../../episodes/episode-012/README.md):
`npm run freeciv:session -- --self-test | --play`, then `scripts/freeciv-video.ts`.

Without Docker, build the server natively with the same `packets.def` patch and
point `FREECIV_SERVER_BIN` at it. The server refuses to run as root.

```sh
npm run freeciv:build
npm run freeciv:spike
npm run freeciv:test
```

The server port is published on 127.0.0.1 only. Results:
[docs/research/freeciv-spike-results.md](../../docs/research/freeciv-spike-results.md).
