#!/usr/bin/env node
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { loadConfig } from "./config.js";
import { createServer } from "./server.js";

async function main(): Promise<void> {
  const config = loadConfig();
  const server = createServer({ config });
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error(`ring-mcp-server listening on stdio (mockMode=${config.mockMode ? "1" : "0"})`);
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`ring-mcp-server failed to start: ${message}`);
  process.exit(1);
});
