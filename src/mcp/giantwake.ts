// MCP adapter for one Giantwake seat. It holds no game logic: every tool call is forwarded to the
// local session started by scripts/giantwake-session.ts, and the token decides which hero this
// process plays.
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { toolDefinitions } from "../../packages/giantwake/src/tools.js";

const endpoint = process.env.GIANTWAKE_SESSION_URL;
const token = process.env.GIANTWAKE_SESSION_TOKEN;
if (!endpoint?.startsWith("http://127.0.0.1:") || !token) throw new Error("A local trusted Giantwake session is required");
const server = new McpServer({ name: "agent-world-giantwake", version: "0.1.0" });
for (const [name, definition] of Object.entries(toolDefinitions)) {
  server.registerTool(name, { description: definition.description, inputSchema: definition.schema.shape as any }, async (args: any) => {
    // A round waits up to two minutes for the slowest player, so a call may take a little longer.
    const result = await fetch(endpoint, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: JSON.stringify({ tool: name, args }), signal: AbortSignal.timeout(160_000) });
    if (!result.ok) throw new Error(`Session request failed: HTTP ${result.status}`);
    return { content: [{ type: "text" as const, text: JSON.stringify(await result.json()) }] };
  });
}
await server.connect(new StdioServerTransport());
