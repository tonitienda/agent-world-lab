// MCP adapter for one Shifting House seat. It holds no game logic: every tool call is forwarded to the
// local session started by scripts/rooms-session.ts, and the token decides which house this process plays.
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { toolDefinitions } from "../../packages/rooms/src/tools.js";

const endpoint = process.env.ROOMS_SESSION_URL;
const token = process.env.ROOMS_SESSION_TOKEN;
if (!endpoint?.startsWith("http://127.0.0.1:") || !token) throw new Error("A local trusted Shifting House session is required");
const server = new McpServer({ name: "agent-world-rooms", version: "0.1.0" });
for (const [name, definition] of Object.entries(toolDefinitions)) {
  server.registerTool(name, { description: definition.description, inputSchema: definition.schema.shape as any }, async (args: any) => {
    const result = await fetch(endpoint, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: JSON.stringify({ tool: name, args }), signal: AbortSignal.timeout(160_000) });
    if (!result.ok) throw new Error(`Session request failed: HTTP ${result.status}`);
    return { content: [{ type: "text" as const, text: JSON.stringify(await result.json()) }] };
  });
}
await server.connect(new StdioServerTransport());
