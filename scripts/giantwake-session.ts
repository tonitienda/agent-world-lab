// Runs one Giantwake match: four seats, two per team, each played by Claude, Codex or a CPU bot.
//
//   npm run giantwake:session -- --players pusher,roamer,pusher,roamer   bots only, instant
//   npm run giantwake:session -- --self-test                             bots through real MCP adapters
//   npm run giantwake:session                                            Ada+Juno (Claude) vs Bram+Otto (Codex)
//   npm run giantwake:session -- --players claude,pusher,roamer,pusher   one model, three bots
//
// Flags: --claude-model id, --codex-model id, --classes a,b,c,d (for bots), --round-timeout seconds,
// --budget usd (per Claude player), --out dir. Writes replay.json (for the viewer and the recorder),
// calls.jsonl and one transcript per model into the output folder.
import { spawn, type ChildProcess } from "node:child_process";
import { appendFileSync, createWriteStream, mkdirSync, renameSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { briefing, clock, createBot, eventCaption, GiantwakeMatch, type BotKind, type HeroClass, type Order, type Seat } from "../packages/giantwake/src/index.js";
import { startSession } from "../packages/giantwake/src/session.js";
import { characterBrief, lookupCharacter } from "../src/characters.js";

const root = resolve(import.meta.dirname, "..");
const { values: flags } = parseArgs({
  options: {
    players: { type: "string", default: "claude,claude,codex,codex" },
    "self-test": { type: "boolean", default: false },
    "claude-model": { type: "string", default: process.env.GIANTWAKE_CLAUDE_MODEL ?? "claude-opus-5-5" },
    "codex-model": { type: "string" },
    classes: { type: "string", default: "bulwark,slinger,sapper,mender" },
    "round-timeout": { type: "string", default: "120" },
    budget: { type: "string", default: "6" },
    out: { type: "string" },
  },
});
const CAST = ["ada", "juno", "bram", "otto"].map((id) => lookupCharacter(id));
const TEAMS = ["Claude", "Codex"];
const players = flags["self-test"] ? ["self", "self", "self", "self"] : flags.players!.split(",").map((p) => p.trim());
if (players.length !== 4) throw new Error("--players needs four entries: seats 0,1 are the left team, 2,3 the right team");
const isModel = (p: string) => p === "claude" || p === "codex";
const seats: Seat[] = players.map((p, i) => ({
  name: CAST[i].name, team: TEAMS[i < 2 ? 0 : 1], kind: isModel(p) || p === "self" ? "agent" : (p as BotKind),
  label: p === "claude" ? flags["claude-model"] : p === "codex" ? flags["codex-model"] ?? "codex" : "cpu",
}));
const out = resolve(flags.out ?? join(root, "data/giantwake-sessions", new Date().toISOString().replace(/[:.]/g, "-")));
mkdirSync(out, { recursive: true });

const save = (match: GiantwakeMatch) => {
  const file = join(out, "replay.json");
  writeFileSync(file + ".tmp", JSON.stringify(match.replay));
  renameSync(file + ".tmp", file);
};
let printed = 0;
const match = new GiantwakeMatch({
  seats,
  defaultClasses: flags.classes!.split(",") as HeroClass[],
  roundTimeoutMs: Number(flags["round-timeout"]) * 1000,
  onRound: (m) => {
    for (const e of m.replay.events.slice(printed)) {
      const line = ["cast", "bought", "level_up", "respawned", "bomb_exploded"].includes(e.type) ? null : eventCaption(e, m.naming);
      if (line) console.log(`  ${clock(e.tick)} ${line}`);
    }
    printed = m.replay.events.length;
    save(m);
  },
});

function goal(seat: number): string {
  const me = CAST[seat], partner = CAST[seat ^ 1], foes = seat < 2 ? [CAST[2], CAST[3]] : [CAST[0], CAST[1]];
  return [
    `You are playing Giantwake, a 2v2 lane-and-tower arena, live for a recorded show. You are ${me.name}. Your partner is ${partner.name}; together you are the ${seat < 2 ? "left" : "right"} team. ` +
    `Your opponents are ${foes[0].name} and ${foes[1].name}. Use only the agent-world tools; do not run commands or read files.`,
    `## How to play\n\n1. Call pick_hero once to choose your class.\n2. Then call order again and again until the result says status "over". Each order covers the next 5 seconds; its result tells you what happened and shows the new situation. ` +
    `There is no need to call observe between orders.\n3. When the match is over, say one closing line and stop.\n\n` +
    `Keep your thinking brief: the match waits for the slowest player, and after two minutes of silence your hero just repeats its last order. ` +
    `Give every order a short, lively "say" line for the audience, and use "note" to plan with your partner: you win or lose together. Read the notes your partner sends you (partner.noteToYou).`,
    `## Rules\n\n${briefing()}`,
    `## Advice\n\nGold and levels decide fights, so stay near dying enemy minions early. Never fight under an enemy tower without your minions. Go home to heal and shop before you are taken down, not after. ` +
    `A tower falls fastest when a wave, a Giant or both heroes arrive together. Giants are how towers and Cores fall, so do not let the enemy take the Lantern for free: contest it, or punish them elsewhere while they stand on it. An exposed Core needs defenders at home. Watch the clock: if no Core falls, towers standing decide the match.`,
    characterBrief(me),
  ].join("\n\n");
}

const startedAt = Date.now();
if (match.agentSeats.length === 0) {
  match.finish();
} else {
  const session = await startSession(match, (seat, tool, args, result) => {
    const { view, ...rest } = (result ?? {}) as Record<string, unknown>;
    appendFileSync(join(out, "calls.jsonl"), JSON.stringify({ at: new Date().toISOString(), seat, hero: seats[seat].name, tool, args, result: rest }) + "\n");
    const a = args as { say?: string; note?: string; stance?: string; class?: string };
    if (a?.say) console.log(`[${seats[seat].name}] ${tool} ${a.class ?? a.stance ?? ""}: ${a.say}${a.note ? `  (note: ${a.note})` : ""}`);
  });
  const servers = seats.map((_, seat) => ({ command: process.execPath, args: ["--import", "tsx", join(root, "src/mcp/giantwake.ts")], cwd: root,
    env: { GIANTWAKE_SESSION_URL: session.url, GIANTWAKE_SESSION_TOKEN: session.tokens[seat] } }));
  console.log(`Giantwake match: ${out}`);
  try {
    if (flags["self-test"]) await playScripted(servers);
    else await playModels(servers);
  } finally {
    if (!match.over && !match.replay.orders.some((o) => o.say)) {
      console.error("FAIL: no player ever gave an order. See the transcripts and stderr logs in " + out);
      process.exit(1);
    }
    if (!match.over) { console.log("players stopped before the end; heroes finish on their last orders"); match.begin(); match.finish(); }
    await session.close();
  }
}
save(match);
const result = match.replay.result!;
writeFileSync(join(out, "summary.json"), JSON.stringify({ players, seats: match.replay.seats, result, clock: clock(result.ticks), rounds: match.round, wallSeconds: Math.round((Date.now() - startedAt) / 1000) }, null, 2) + "\n");
console.log(`${result.winner === null ? "Draw" : `${TEAMS[result.winner]} wins`} (${result.reason}) at ${clock(result.ticks)} after ${match.round} rounds → ${join(out, "replay.json")}`);
process.exit(0);

type Server = { command: string; args: string[]; cwd: string; env: Record<string, string> };

/** Bots play every seat through real MCP adapter processes: tests the whole path a model uses. */
async function playScripted(servers: Server[]): Promise<void> {
  const check = (ok: unknown, what: string, detail?: unknown) => {
    console.log(`${ok ? "ok  " : "FAIL"} ${what}${detail === undefined ? "" : " " + JSON.stringify(detail)}`);
    if (!ok) throw new Error(what);
  };
  const clients = await Promise.all(servers.map(async (server, seat) => {
    const client = new Client({ name: `self-test-${seat}`, version: "0.0.0" });
    await client.connect(new StdioClientTransport({ ...server, env: { ...(process.env as Record<string, string>), ...server.env } }));
    return { client, call: async (name: string, args: Record<string, unknown> = {}) => {
      const r = await client.callTool({ name, arguments: args }, undefined, { timeout: 170_000 });
      if (r.isError) throw new Error(`${name}: ${(r.content as { text: string }[])[0]?.text}`);
      return JSON.parse((r.content as { text: string }[])[0].text);
    } };
  }));
  check((await clients[0].client.listTools()).tools.length === 3, "adapter lists the tools");
  check((await clients[0].call("order", { stance: "hold", say: "Too early." })).ok === false, "orders are refused during the draft");
  const classes = flags.classes!.split(",");
  const picks = await Promise.all(clients.map((c, seat) => c.call("pick_hero", { class: classes[seat], say: `${seats[seat].name} takes the ${classes[seat]}.` })));
  check(picks.every((p) => p.ok && p.view.status === "playing"), "blind draft resolves for all four seats");
  const bots = seats.map((_, seat) => createBot(seat % 2 === 0 ? "pusher" : "roamer", seat));
  let rounds = 0;
  while (!match.over) {
    const results = await Promise.all(clients.map((c, seat) => {
      const order: Order = rounds === 0 && seat === 0 ? { stance: "attack", target: "bram" } : bots[seat](match.state!);
      return c.call("order", { ...order, say: `${seats[seat].name}: ${order.stance}.`, ...(rounds === 1 ? { note: `note from ${seats[seat].name}` } : {}) });
    }));
    if (rounds === 0) check(results[0].problems.some((p: string) => p.includes("cannot see")), "attacking an unseen enemy is refused", results[0].problems);
    if (rounds === 1) check(results[0].view.partner.noteToYou === "note from Juno", "partner notes are delivered");
    if (rounds === 0) check(results[0].view.enemies.every((e: { visible?: boolean }) => e.visible === false), "enemy heroes start hidden by fog");
    rounds++;
  }
  const finals = await Promise.all(clients.map((c) => c.call("observe")));
  check(finals.every((f) => f.status === "over"), "all seats see the end", finals.map((f) => f.result));
  check(new Set([finals[0].result, finals[1].result]).size === 1 && (finals[0].result === "draw" || finals[0].result !== finals[2].result), "teams agree on the result");
  await Promise.all(clients.map((c) => c.client.close()));
}

/** Launches one model per agent seat, each restricted to its own MCP adapter, and waits for all of them. */
async function playModels(servers: Server[]): Promise<void> {
  const toml = (value: unknown) => JSON.stringify(value);
  const children: ChildProcess[] = [];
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
      // Mirrors internal/harness ClaudeIsolationArgs (see scripts/hedgewars-session.ts).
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
        // codex exec never asks, so without this every MCP call is refused.
        "-c", 'mcp_servers.agent-world.default_tools_approval_mode="approve"', "-"];
    }
    writeFileSync(join(cwd, "goal.md"), goal(seat));
    const child = spawn(command, args, { cwd, stdio: ["pipe", "pipe", "pipe"] });
    children.push(child);
    child.stdin!.end(goal(seat));
    child.stdout!.pipe(createWriteStream(join(out, `${name}.transcript.jsonl`)));
    child.stderr!.pipe(createWriteStream(join(out, `${name}.stderr.log`)));
    const code = await new Promise<number | null>((done, fail) => { child.once("error", fail); child.once("close", done); });
    console.log(`${seats[seat].name} (${player}) exited ${code}; match ${match.over ? "over" : "NOT over"}`);
    match.leave(seat);
  }));
}
