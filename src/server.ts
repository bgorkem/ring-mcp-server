import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { AppConfig } from "./config.js";
import { createRingClient } from "./ring/client.js";
import type { RingClient } from "./ring/types.js";
import { registerRingTools } from "./tools/register.js";

export const SERVER_NAME = "ring-mcp-server";
export const SERVER_VERSION = "0.1.0";

export type CreateServerOptions = {
  config: AppConfig;
  client?: RingClient;
};

export function createServer(options: CreateServerOptions): McpServer {
  const client = options.client ?? createRingClient(options.config);
  const server = new McpServer(
    {
      name: SERVER_NAME,
      version: SERVER_VERSION,
    },
    {
      capabilities: {
        tools: {},
      },
      instructions: [
        "Read-only Ring Partner API MCP server.",
        "Event history is consent-bounded.",
        "Encrypted cameras never return readable media.",
        "Do not attempt facial recognition or people identification in snapshots.",
      ].join(" "),
    },
  );

  registerRingTools(server, client);
  return server;
}
