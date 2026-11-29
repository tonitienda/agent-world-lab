// MCP adapter for one Freeciv civilization. It holds no game logic: every tool
// call is forwarded to the local session started by scripts/freeciv-session.ts,
// and the token decides which civilization this process plays for.
import {McpServer} from '@modelcontextprotocol/sdk/server/mcp.js';
import {StdioServerTransport} from '@modelcontextprotocol/sdk/server/stdio.js';
import {toolDefinitions} from '../../packages/freeciv/src/tools.js';

const endpoint = process.env.FREECIV_SESSION_URL;
const token = process.env.FREECIV_SESSION_TOKEN;
if (!endpoint?.startsWith('http://127.0.0.1:') || !token) throw new Error('A local trusted Freeciv session is required');
const server = new McpServer({name: 'agent-world-freeciv', version: '0.1.0'});
for (const [name, definition] of Object.entries(toolDefinitions)) {
  server.registerTool(name, {description: definition.description, inputSchema: definition.schema.shape as any}, async (args: any) => {
    const result = await fetch(endpoint, {method: 'POST', headers: {'content-type': 'application/json', authorization: `Bearer ${token}`},
      body: JSON.stringify({tool: name, args}), signal: AbortSignal.timeout(165_000)});
    if (!result.ok) throw new Error(`Session request failed: HTTP ${result.status}`);
    const data = await result.json() as {map?: string[]; legend?: string};
    // The map reads far better as a block of text than as a JSON array of strings.
    const map = data.map?.join('\n');
    const legend = data.legend;
    delete data.map; delete data.legend;
    return {content: [{type: 'text' as const, text: JSON.stringify(data, null, 1)},
      ...(map ? [{type: 'text' as const, text: `Map (${legend})\n${map}`}] : [])]};
  });
}
await server.connect(new StdioServerTransport());
