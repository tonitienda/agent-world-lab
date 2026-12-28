// Runs one Shifting House race: two players in identical houses, each Claude, Codex or a bot.
//
//   npm run rooms:session -- --players bot,bot          bots only, instant
//   npm run rooms:session -- --self-test                bots through real MCP adapters
//   npm run rooms:session                               Ada (Claude) vs Bram (Codex)
//
// Flags: --seed n, --claude-model id, --codex-model id, --budget usd (per Claude player), --out dir, --cast ada,bram.
import { spawn } from "node:child_process";
import { appendFileSync, createWriteStream, mkdirSync, renameSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { botMove, briefing, RoomsMatch, TITLE, type Seat } from "../packages/rooms/src/index.js";
import { startSession } from "../packages/rooms/src/session.js";
import { characterBrief, lookupCharacter } from "../src/characters.js";

const root = resolve(import.meta.dirname, "..");
const { values: flags } = parseArgs({
  options: {
    players: { type: "string", default: "claude,codex" },
    "self-test": { type: "boolean", default: false },
    seed: { type: "string", default: String(Math.floor(Math.random() * 1e6)) },
    "claude-model": { type: "string", default: process.env.ROOMS_CLAUDE_MODEL ?? "claude-opus-5-5" },
    "codex-model": { type: "string" },
    cast: { type: "string", default: "ada,bram" },
    budget: { type: "string", default: "6" },
    out: { type: "string" },
  },
});
const CAST = flags.cast!.split(",").map((id) => lookupCharacter(id));
const players = flags["self-test"] ? ["self", "self"] : flags.players!.split(",").map((p) => p.trim());
if (players.length !== 2) throw new Error("--players needs two entries");
const isModel = (p: string) => p === "claude" || p === "codex";
const seats: Seat[] = players.map((p, i) => ({
  name: CAST[i].name, team: p === "claude" ? "Claude" : p === "codex" ? "Codex" : "CPU", kind: isModel(p) || p === "self" ? "agent" : "bot",
  label: p === "claude" ? flags["claude-model"] : p === "codex" ? flags["codex-model"] ?? "codex" : "cpu",
}));
const out = resolve(flags.out ?? join(root, "data/rooms-sessions", new Date().toISOString().replace(/[:.]/g, "-")));
mkdirSync(out, { recursive: true });
const save = (m: RoomsMatch) => { const f = join(out, "replay.json"); writeFileSync(f + ".tmp", JSON.stringify(m.replay)); renameSync(f + ".tmp", f); };
const match = new RoomsMatch({ seed: Number(flags.seed), seats, onStep: save });

function goal(seat: number): string {
  const me = CAST[seat], rival = CAST[1 - seat];
  return [
    `You are playing ${TITLE}, a room-drafting mystery, live for a recorded show. You are ${me.name}. Your rival ${rival.name} explores an identical house at the same time. Use only the agent-world tools; do not run commands or read files.`,
    `## How to play\n\nCall look once, then keep acting (open_door, choose_room, walk, trade, try_code, end_night) until the result says status "vault opened" or "out of nights". Then say one closing line and stop. ` +
    `Give every action a short, lively "say" line for the audience: what you hope is behind a door, why you pick a room, what a clue tells you. Think about the clues carefully before you try a code.`,
    `## Rules\n\n${briefing()}`,
    characterBrief(me),
  ].join("\n\n");
}

const startedAt = Date.now();
if (players.every((p) => p === "bot")) { match.playBot(0); match.playBot(1, "bold"); }
else {
  const session = await startSession(match, (seat, tool, args, result) => {
    const { view, ...rest } = (result ?? {}) as Record<string, unknown>;
    appendFileSync(join(out, "calls.jsonl"), JSON.stringify({ at: new Date().toISOString(), seat, name: seats[seat].name, tool, args, result: rest }) + "\n");
    const a = args as { say?: string };
    console.log(`[${seats[seat].name}] ${tool}${a?.say ? `: ${a.say}` : ""} -> ${(rest as { message?: string }).message ?? ""}`);
  });
  const servers = seats.map((_, seat) => ({ command: process.execPath, args: ["--import", "tsx", join(root, "src/mcp/rooms.ts")], cwd: root,
    env: { ROOMS_SESSION_URL: session.url, ROOMS_SESSION_TOKEN: session.tokens[seat] } }));
  console.log(`${TITLE} race (seed ${flags.seed}): ${out}`);
  try {
    if (flags["self-test"]) await playScripted(servers);
    else await Promise.all(players.map((p, seat) => (p === "bot" ? Promise.resolve(match.playBot(seat)) : playModel(servers[seat], seat, p))));
  } finally { await session.close(); }
}
save(match);
const r = match.replay.result;
writeFileSync(join(out, "summary.json"), JSON.stringify({ players, seed: Number(flags.seed), seats, result: r, steps: match.replay.steps.length, wallSeconds: Math.round((Date.now() - startedAt) / 1000) }, null, 2) + "\n");
console.log(r ? `${r.winner === null ? "No winner" : `${seats[r.winner].name} wins`} (${r.reason}) ${JSON.stringify(r.scores)}` : "unfinished");
process.exit(0);

type Server = { command: string; args: string[]; cwd: string; env: Record<string, string> };

async function playScripted(servers: Server[]) {
  const check = (ok: unknown, what: string, detail?: unknown) => { console.log(`${ok ? "ok  " : "FAIL"} ${what}${detail === undefined ? "" : " " + JSON.stringify(detail)}`); if (!ok) throw new Error(what); };
  const clients = await Promise.all(servers.map(async (server, seat) => {
    const client = new Client({ name: `self-test-${seat}`, version: "0.0.0" });
    await client.connect(new StdioClientTransport({ ...server, env: { ...(process.env as Record<string, string>), ...server.env } }));
    return { client, call: async (name: string, args: Record<string, unknown> = {}) => {
      const res = await client.callTool({ name, arguments: args });
      if (res.isError) throw new Error(`${name}: ${(res.content as { text: string }[])[0]?.text}`);
      return JSON.parse((res.content as { text: string }[])[0].text);
    } };
  }));
  check((await clients[0].client.listTools()).tools.length === 7, "adapter lists the tools");
  const first = await clients[0].call("look");
  check(first.status === "playing" && first.unopenedDoors.length === 3, "the night starts in the Entrance Hall with three doors", first.unopenedDoors);
  const blocked = await clients[0].call("walk", { route: ["N"], say: "Straight ahead." });
  check(!blocked.ok, "walking into an empty space is refused", blocked.message);
  const opened = await Promise.all(clients.map((c) => c.call("open_door", { dir: "N", say: "North." })));
  check(JSON.stringify(opened[0].view.choose) === JSON.stringify(opened[1].view.choose), "both houses offer the same rooms behind the same door");
  for (const seat of [0, 1]) {
    const h = match.houses[seat];
    let guard = 0;
    while (!h.over && guard++ < 500) {
      const { tool, ...args } = botMove(h);
      await clients[seat].call(tool, { ...args, say: `${seats[seat].name} does ${tool}.` });
    }
  }
  check(match.over && match.replay.result, "both races finish", match.replay.result);
  await Promise.all(clients.map((c) => c.client.close()));
}

async function playModel(server: Server, seat: number, player: string) {
  const toml = (value: unknown) => JSON.stringify(value);
  const name = seats[seat].name.toLowerCase();
  const cwd = join(out, name);
  mkdirSync(cwd, { recursive: true });
  let command: string, args: string[];
  if (player === "claude") {
    const config = join(out, `mcp-${name}.json`);
    writeFileSync(config, JSON.stringify({ mcpServers: { "agent-world": server } }, null, 2), { mode: 0o600 });
    command = "claude";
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
      "-c", 'mcp_servers.agent-world.default_tools_approval_mode="approve"', "-"];
  }
  writeFileSync(join(cwd, "goal.md"), goal(seat));
  const child = spawn(command, args, { cwd, stdio: ["pipe", "pipe", "pipe"] });
  child.stdin!.end(goal(seat));
  child.stdout!.pipe(createWriteStream(join(out, `${name}.transcript.jsonl`)));
  child.stderr!.pipe(createWriteStream(join(out, `${name}.stderr.log`)));
  const code = await new Promise<number | null>((done, fail) => { child.once("error", fail); child.once("close", done); });
  console.log(`${seats[seat].name} (${player}) exited ${code}; house ${match.houses[seat].over ? "finished" : "NOT finished"}`);
}
