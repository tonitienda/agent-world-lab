// Play one game between two agents (Claude vs Codex by default) on one board, then record it.
// Each agent gets only its own MCP seat (src/mcp/chess-duel.ts); the board lives in this process.
// Usage: tsx scripts/chess-duel.ts [--white SEAT] [--black SEAT] [--out dir] [--no-record] [--budget usd]
//          [--start standard|shuffle|<back rank, e.g. RQNBKNBR>] [--prompt episodes/<x>/goal.md] [--series "Codex leads 2-1"]
//   SEAT is claude[:model] or codex[:model]. Without --white/--black a coin toss seats Claude and Codex.
//   For a cloud test without Codex: --white claude:claude-opus-5-5 --black claude:claude-sonnet-5-5
import { spawn, execFileSync, type ChildProcess } from "node:child_process";
import { createWriteStream, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import {
  describeBackRank, drawShuffledStart, DuelReferee, shuffledStartFen, type ChessReplay, type Side,
} from "../packages/chess/src/index.js";
import { withRationales } from "./chess-rationale.js";

const { values } = parseArgs({
  options: {
    white: { type: "string" },
    black: { type: "string" },
    out: { type: "string" },
    budget: { type: "string", default: "15" },
    start: { type: "string", default: "standard" },
    prompt: { type: "string", default: "episodes/chess-duel/goal.md" },
    series: { type: "string", default: "" },
    "no-record": { type: "boolean", default: false },
  },
});
const root = resolve(import.meta.dirname, "..");
const out = resolve(values.out ?? `data/chess-sessions/duel-${new Date().toISOString().replace(/[:.]/g, "-")}`);
mkdirSync(out, { recursive: true });

type Seat = { kind: "claude" | "codex"; model?: string; label: string; id: string };
function seat(spec: string): Seat {
  const [kind, model] = spec.split(":");
  if (kind !== "claude" && kind !== "codex") throw Error(`Unknown seat ${spec}: use claude[:model] or codex[:model]`);
  if (kind === "codex") return { kind, model, label: "Codex", id: "codex" };
  const m = model ?? "claude-opus-5-5";
  const label = m.replace(/^claude-/, "Claude ").replace(/-(\d+)-(\d+)$/, " $1.$2").replace(/\b(opus|sonnet|haiku|fable)\b/, (w) => w[0].toUpperCase() + w.slice(1));
  return { kind, model: m, label, id: "claude" };
}
const toss = !values.white && !values.black ? (Math.random() < 0.5 ? "claude-white" : "codex-white") : null;
const seats: Record<Side, Seat> = {
  white: seat(values.white ?? (toss === "codex-white" ? "codex" : "claude")),
  black: seat(values.black ?? (toss === "codex-white" ? "claude" : "codex")),
};
// Two seats of one kind (a stand-in test) need distinct ids and labels.
if (seats.white.id === seats.black.id) {
  seats.white.id += "-white";
  seats.black.id += "-black";
  if (seats.white.label === seats.black.label) (seats.white.label += " (white)", seats.black.label += " (black)");
}

// A shuffled start is one of the Chess960 back ranks that keep king and rooks home (packages/chess/src/shuffle.ts).
const start = values.start === "standard" ? null
  : values.start === "shuffle" ? drawShuffledStart()
  : { backRank: values.start!, fen: shuffledStartFen(values.start!) };

const referee = new DuelReferee({
  startFen: start?.fen,
  white: { id: seats.white.id, kind: "agent", label: seats.white.label },
  black: { id: seats.black.id, kind: "agent", label: seats.black.label },
  onChange: (replay) => {
    const file = resolve(out, "session/replay.json");
    writeFileSync(file + ".tmp", JSON.stringify(replay, null, 2) + "\n");
    renameSync(file + ".tmp", file);
  },
});
mkdirSync(resolve(out, "session"), { recursive: true });
const server = await referee.listen();
const port = (server.address() as { port: number }).port;

const template = readFileSync(resolve(root, values.prompt!), "utf8");
writeFileSync(resolve(out, "match-config.json"), JSON.stringify({
  white: seats.white, black: seats.black, toss, maxIllegalStreak: 5, maxPlies: 200,
  start: start ?? "standard", series: values.series || null,
  promptFile: values.prompt, startedAt: new Date().toISOString(),
}, null, 2) + "\n");
console.log(`${seats.white.label} (white) vs ${seats.black.label} (black)${toss ? " — coin toss" : ""}${start ? `, start ${start.backRank}` : ""} → ${out}`);

function mcpServer(side: Side) {
  return {
    command: process.execPath,
    args: ["--import", "tsx", resolve(root, "src/mcp/chess-duel.ts")],
    cwd: root,
    env: { CHESS_REFEREE_URL: `http://127.0.0.1:${port}`, CHESS_SIDE: side, SESSION_LOG_DIR: resolve(out, side, "session"), AGENT_ID: seats[side].id },
  };
}

function launch(side: Side): { command: string; args: string[] } {
  const s = seats[side];
  const dir = resolve(out, side);
  mkdirSync(dir, { recursive: true });
  const server = mcpServer(side);
  if (s.kind === "claude") {
    const config = resolve(dir, "mcp-config.json");
    writeFileSync(config, JSON.stringify({ mcpServers: { "agent-world": server } }, null, 2));
    // Mirrors internal/harness ClaudeIsolationArgs + player flags.
    return { command: "claude", args: [
      "--restricted", "--setting-sources", "", "--settings", `{"disableAllHooks":true,"autoMemoryEnabled":false,"claudeMdExcludes":["**"]}`,
      "--disable-slash-commands", "--no-chrome", "--strict-mcp-config",
      "--print", "--no-session-persistence", "--permission-mode", "dontAsk", "--tools", "",
      "--mcp-config", config, "--allowedTools", "mcp__agent-world__*",
      "--output-format", "stream-json", "--verbose", "--model", s.model!, "--max-budget-usd", values.budget,
    ] };
  }
  const toml = (value: unknown) => JSON.stringify(value);
  return { command: "codex", args: [
    "exec", "--skip-git-repo-check", "--ephemeral", "--ignore-user-config", "-s", "read-only", "--json",
    ...(s.model ? ["-m", s.model] : []),
    "-c", `mcp_servers.agent-world.command=${toml(server.command)}`,
    "-c", `mcp_servers.agent-world.args=${toml(server.args)}`,
    "-c", `mcp_servers.agent-world.cwd=${toml(server.cwd)}`,
    "-c", `mcp_servers.agent-world.env={${Object.entries(server.env).map(([k, v]) => `${k}=${toml(v)}`).join(",")}}`,
    "-c", "mcp_servers.agent-world.tool_timeout_sec=170",
    // codex exec never asks, so without this every MCP call is refused.
    "-c", 'mcp_servers.agent-world.default_tools_approval_mode="approve"', "-",
  ] };
}

const children: ChildProcess[] = [];
const exits = await Promise.all((["white", "black"] as const).map(async (side) => {
  const { command, args } = launch(side);
  const prompt = template.replaceAll("{{SIDE}}", side).replaceAll("{{OPPONENT}}", seats[side === "white" ? "black" : "white"].label)
    .replaceAll("{{BACK_RANK}}", start ? `${start.backRank} (${describeBackRank(start.backRank)}; black mirrors it on rank 8)` : "the standard start")
    .replaceAll("{{SERIES}}", values.series ?? "");
  writeFileSync(resolve(out, side, "prompt.txt"), prompt);
  const child = spawn(command, args, { cwd: resolve(out, side), stdio: ["pipe", "pipe", "pipe"] });
  children.push(child);
  child.stdin.end(prompt);
  child.stdout.pipe(createWriteStream(resolve(out, side, "transcript.jsonl")));
  child.stderr.pipe(createWriteStream(resolve(out, side, "stderr.log")));
  const code = await new Promise<number | null>((done, fail) => (child.once("error", fail), child.once("close", done)));
  console.log(`${seats[side].label} (${side}) exited ${code}; game ${referee.over ? "over" : "NOT over"}`);
  // One player gone mid-game leaves the other waiting forever: stop it too.
  if (!referee.over) for (const other of children) if (other !== child) other.kill();
  return code;
}));
server.close();

// The recorder gets an enriched copy: each Claude seat's free text attached to its own moves.
let replay: ChessReplay = JSON.parse(readFileSync(resolve(out, "session/replay.json"), "utf8"));
for (const side of ["white", "black"] as const)
  if (seats[side].kind === "claude") replay = withRationales(replay, readFileSync(resolve(out, side, "transcript.jsonl"), "utf8"), side);
const replayPath = resolve(out, "replay.json");
writeFileSync(replayPath, JSON.stringify(replay, null, 2));
console.log(`${replay.moves.length} plies, ${replay.illegal.length} illegal attempts, result ${JSON.stringify(replay.result)} (exit codes ${exits.join(", ")})`);
if (!replay.result) throw Error(`The game is unfinished; preserved the replay in ${out}. No video was generated.`);
if (!values["no-record"])
  execFileSync(process.execPath, ["--import", "tsx", resolve(root, "packages/chess/examples/record.ts"), out, replayPath], {
    stdio: "inherit", cwd: root, env: { ...process.env, CHESS_TITLE: process.env.CHESS_TITLE ?? `${seats.white.label} vs ${seats.black.label}` },
  });
