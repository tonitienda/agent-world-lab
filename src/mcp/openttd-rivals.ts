// MCP adapter for one Rival Lines seat. It holds no game logic: every tool call is forwarded to the
// local session started by scripts/openttd-rivals.ts, and the bearer token decides which company it plays.
import {McpServer} from '@modelcontextprotocol/sdk/server/mcp.js';
import {StdioServerTransport} from '@modelcontextprotocol/sdk/server/stdio.js';
import {rivalsTools} from '../../packages/openttd/src/rivals-session.js';

const endpoint = process.env.RIVALS_SESSION_URL;
const token = process.env.RIVALS_SESSION_TOKEN;
if (!endpoint?.startsWith('http://127.0.0.1:') || !token) throw new Error('A local trusted Rival Lines session is required');
const server = new McpServer({name: 'agent-world-openttd-rivals', version: '0.1.0'});
for (const [name, definition] of Object.entries(rivalsTools)) {
  server.registerTool(name, {description: definition.description, inputSchema: definition.schema.shape as any}, async (args: any) => {
    // end_turn waits for the rival (up to the turn timeout) and then for 15 game days to run.
    const result = await fetch(endpoint, {method: 'POST', headers: {'content-type': 'application/json', authorization: `Bearer ${token}`},
      body: JSON.stringify({tool: name, args}), signal: AbortSignal.timeout(590_000)});
    if (!result.ok) throw new Error(`Session request failed: HTTP ${result.status}`);
    return {content: [{type: 'text' as const, text: JSON.stringify(await result.json())}]};
  });
}
await server.connect(new StdioServerTransport());
