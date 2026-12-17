// Runs one Relay War match: two sides, each played by Claude, Codex or a CPU bot.
//
//   npm run rts:session -- --players balanced,rush     bots only, instant
//   npm run rts:session -- --self-test                 bots through real MCP adapters
//   npm run rts:session                                Ada (Claude) vs Bram (Codex)
//   npm run rts:session -- --players claude,balanced   one model against a bot
//
// Flags: --claude-model id, --codex-model id, --round-timeout seconds, --budget usd (per Claude player), --out dir.
// Writes replay.json (viewer and recorder), calls.jsonl, summary.json and one transcript per model.
import { spawn } from "node:child_process";
import { appendFileSync, createWriteStream, mkdirSync, renameSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { briefing, clock, createBot, eventCaption, RtsMatch, TITLE, type BotKind, type Seat } from "../packages/rts/src/index.js";
import { startSession } from "../packages/rts/src/session.js";
import { characterBrief, lookupCharacter } from "../src/characters.js";

const root = resolve(import.meta.dirname, "..");
const { values: flags } = parseArgs({
  options: {
    players: { type: "string", default: "claude,codex" },
    "self-test": { type: "boolean", default: false },
    "claude-model": { type: "string", default: process.env.RTS_CLAUDE_MODEL ?? "claude-opus-5-5" },
    "codex-model": { type: "string" },
    cast: { type: "string", default: "ada,bram" },
    "round-timeout": { type: "string", default: "120" },
    budget: { type: "string", default: "8" },
    out: { type: "string" },
  },
});
const CAST = flags.cast!.split(",").map((id) => lookupCharacter(id));
const players = flags["self-test"] ? ["self", "self"] : flags.players!.split(",").map((p) => p.trim());
if (players.length !== 2) throw new Error("--players needs two entries: west, east");
const isModel = (p: string) => p === "claude" || p === "codex";
const TEAMS = players.map((p, i) => (p === "claude" ? "Claude" : p === "codex" ? "Codex" : isModel(p) || p === "self" ? ["West", "East"][i] : `CPU ${p}`));
const seats = players.map((p, i) => ({
  name: CAST[i].name, team: TEAMS[i], kind: isModel(p) || p === "self" ? "agent" : (p as BotKind),
  label: p === "claude" ? flags["claude-model"] : p === "codex" ? flags["codex-model"] ?? "codex" : "cpu",
})) as [Seat, Seat];
const out = resolve(flags.out ?? join(root, "data/rts-sessions", new Date().toISOString().replace(/[:.]/g, "-")));
mkdirSync(out, { recursive: true });

const save = (m: RtsMatch) => { const f = join(out, "replay.json"); writeFileSync(f + ".tmp", JSON.stringify(m.replay)); renameSync(f + ".tmp", f); };
let printed = 0;
const match = new RtsMatch({
  seats, roundTimeoutMs: Number(flags["round-timeout"]) * 1000,
  onRound: (m) => {
    for (const e of m.replay.events.slice(printed)) {
      if (e.type === "building_started" || e.type === "building_done") continue;
      const line = eventCaption(e, (t) => seats[t].name);
      if (line) console.log(`  ${clock(e.tick)} ${line}`);
    }
    printed = m.replay.events.length;
    save(m);
  },
});

function goal(seat: number): string {
  const me = CAST[seat], foe = CAST[1 - seat];
  return [
    `You are playing ${TITLE}, a real-time strategy duel, live for a recorded show. You are ${me.name}, commanding the ${seat === 0 ? "west" : "east"} base. Your opponent is ${foe.name}. ` +
    `Use only the agent-world tools; do not run commands or read files.`,
    `## How to play\n\n1. Call orders again and again until the result says status "over". Each call covers the next 10 seconds of game time; its result tells you what happened and shows the new situation. There is no need to call observe between orders.\n` +
    `2. When the match is over, say one closing line and stop.\n\nKeep your thinking brief: time is frozen while you think, but the show waits for you, and after two minutes of silence the round goes ahead without you. ` +
    `Give every orders call a short, lively "say" line for the audience about your plan or what just happened.`,
    `## Rules\n\n${briefing()}`,
    `## Advice\n\nKeep the Spire training Drones early: Ember wins long games. Build Depots before you are supply blocked. Scout: you only see what your units see. ` +
    `Relays decide the Uplink, so a match can be won without ever touching the enemy base, but a big army at the enemy Spire ends it fast. Mix units: Troopers stop Wasps, Lancers shred Troopers, Wardens break buildings, Wasps hunt Lancers and Drones. ` +
    `Save the Orbital Lance for a packed enemy army, and keep your own units out of the circle.`,
    characterBrief(me),
  ].join("\n\n");
}

const startedAt = Date.now();
if (match.agentSeats.length === 0) match.finish();
else {
  const session = await startSession(match, (seat, tool, args, result) => {
    const { view, ...rest } = (result ?? {}) as Record<string, unknown>;
    appendFileSync(join(out, "calls.jsonl"), JSON.stringify({ at: new Date().toISOString(), seat, name: seats[seat].name, tool, args, result: rest }) + "\n");
    const a = args as { say?: string };
    if (a?.say) console.log(`[${seats[seat].name}] ${a.say}`);
  });
  const servers = seats.map((_, seat) => ({ command: process.execPath, args: ["--import", "tsx", join(root, "src/mcp/rts.ts")], cwd: root,
    env: { RTS_SESSION_URL: session.url, RTS_SESSION_TOKEN: session.tokens[seat] } }));
  console.log(`${TITLE} match: ${out}`);
  try {
    if (flags["self-test"]) await playScripted(servers);
    else await playModels(servers);
  } finally {
    if (!match.over && !match.replay.orders.some((o) => o.say)) { console.error("FAIL: no player ever gave orders. See the transcripts in " + out); process.exit(1); }
    if (!match.over) { console.log("players stopped before the end; the match plays out on their last orders"); match.finish(); }
    await session.close();
  }
}
save(match);
const result = match.replay.result!;
writeFileSync(join(out, "summary.json"), JSON.stringify({ players, seats: match.replay.seats, result, clock: clock(result.ticks), rounds: match.round, wallSeconds: Math.round((Date.now() - startedAt) / 1000) }, null, 2) + "\n");
console.log(`${result.winner === null ? "Draw" : `${seats[result.winner].name} wins`} (${result.reason}) at ${clock(result.ticks)} after ${match.round} rounds → ${join(out, "replay.json")}`);
process.exit(0);

type Server = { command: string; args: string[]; cwd: string; env: Record<string, string> };

/** Bots play both sides through real MCP adapter processes: tests the whole path a model uses. */
async function playScripted(servers: Server[]) {
  const check = (ok: unknown, what: string, detail?: unknown) => { console.log(`${ok ? "ok  " : "FAIL"} ${what}${detail === undefined ? "" : " " + JSON.stringify(detail)}`); if (!ok) throw new Error(what); };
  const clients = await Promise.all(servers.map(async (server, seat) => {
    const client = new Client({ name: `self-test-${seat}`, version: "0.0.0" });
    await client.connect(new StdioClientTransport({ ...server, env: { ...(process.env as Record<string, string>), ...server.env } }));
    return { client, call: async (name: string, args: Record<string, unknown> = {}) => {
      const r = await client.callTool({ name, arguments: args }, undefined, { timeout: 170_000 });
      if (r.isError) throw new Error(`${name}: ${(r.content as { text: string }[])[0]?.text}`);
      return JSON.parse((r.content as { text: string }[])[0].text);
    } };
  }));
  check((await clients[0].client.listTools()).tools.length === 2, "adapter lists the tools");
  const first = await clients[0].call("observe");
  check(first.status === "playing" && first.ember === 200, "observe shows the start", { ember: first.ember });
  check(first.enemySeen.length === 0, "the enemy starts hidden by fog");
  const bad = await Promise.all([clients[0].call("orders", { build: [{ structure: "works" }], say: "Straight to heavy works." }), clients[1].call("orders", { say: "Waiting." })]);
  check(bad[0].problems.some((p: string) => p.includes("needs a finished Foundry")), "build order without its prerequisite is refused", bad[0].problems);
  const bots = [createBot("balanced", 0), createBot("air", 1)];
  let rounds = 0;
  while (!match.over) {
    await Promise.all(clients.map((c, seat) => c.call("orders", { ...bots[seat](match.state), say: `${seats[seat].name}, round ${rounds}.` })));
    rounds++;
  }
  const finals = await Promise.all(clients.map((c) => c.call("observe")));
  check(finals.every((f) => f.status === "over"), "both sides see the end", finals.map((f) => f.result));
  check(finals[0].result === "draw" || finals[0].result !== finals[1].result, "sides agree on the result");
  await Promise.all(clients.map((c) => c.client.close()));
}

/** Launches one model per agent seat, each restricted to its own MCP adapter, and waits for both. */
async function playModels(servers: Server[]) {
  const toml = (value: unknown) => JSON.stringify(value);
  await Promise.all(players.map(async (player, seat) => {
    if (!isModel(player)) return;
    const name = seats[seat].name.toLowerCase();
    const cwd = join(out, name);
    mkdirSync(cwd, { recursive: true });
    const server = servers[seat];
    let command: string, args: string[];
    if (player === "claude") {
      const config = join(out, `mcp-${name}.json`);
      writeFileSync(config, JSON.stringify({ mcpServers: { "agent-world": server } }, null, 2), { mode: 0o600 });
      command = "claude";
      // Mirrors scripts/giantwake-session.ts.
      args = ["--restricted", "--setting-sources", "", "--settings", '{"disableAllHooks":true,"autoMemoryEnabled":false,"claudeMdExcludes":["**"]}',
        "--disable-slash-commands", "--no-chrome", "--strict-mcp-config", "--print", "--no-session-persistence", "--permission-mode", "dontAsk", "--tools", "",
        "--mcp-config", config, "--allowedTools", "mcp__agent-world__*", "--output-format", "stream-json", "--verbose",
        "--model", flags["claude-model"]!, "--max-budget-usd", flags.budget!];
    } else {
      command = "codex";
      args = ["exec", "--skip-git-repo-check", "--ephemeral", "--ignore-user-config", "-s", "read-only", "--json",
        ...(flags["codex-model"] ? ["-m", flags["codex-model"]] : []),
        "-c", `mcp_servers.agent-world.command=${toml(server.command)}`,
        "-c", `mcp_servers.agent-world.args=${toml(server.args)}`,
        "-c", `mcp_servers.agent-world.cwd=${toml(server.cwd)}`,
        "-c", `mcp_servers.agent-world.env={${Object.entries(server.env).map(([k, v]) => `${k}=${toml(v)}`).join(",")}}`,
        "-c", "mcp_servers.agent-world.tool_timeout_sec=170",
        "-c", 'mcp_servers.agent-world.default_tools_approval_mode="approve"', "-"];
    }
    writeFileSync(join(cwd, "goal.md"), goal(seat));
    const child = spawn(command, args, { cwd, stdio: ["pipe", "pipe", "pipe"] });
    child.stdin!.end(goal(seat));
    child.stdout!.pipe(createWriteStream(join(out, `${name}.transcript.jsonl`)));
    child.stderr!.pipe(createWriteStream(join(out, `${name}.stderr.log`)));
    const code = await new Promise<number | null>((done, fail) => { child.once("error", fail); child.once("close", done); });
    console.log(`${seats[seat].name} (${player}) exited ${code}; match ${match.over ? "over" : "NOT over"}`);
    match.leave(seat);
  }));
}
