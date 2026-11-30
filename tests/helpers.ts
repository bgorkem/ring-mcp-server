import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { loadConfig } from "../src/config.js";
import { createServer } from "../src/server.js";

export const EXPECTED_TOOLS = [
  "ring_list_devices",
  "ring_get_device",
  "ring_get_event_history",
  "ring_get_snapshot",
] as const;

export async function startMockServer(): Promise<{
  server: McpServer;
  client: Client;
  close: () => Promise<void>;
}> {
  const config = loadConfig({ RING_MOCK_MODE: "1" });
  const server = createServer({ config });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();

  const client = new Client({ name: "m1-test-client", version: "0.0.0" });
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);

  return {
    server,
    client,
    close: async () => {
      await client.close();
      await server.close();
    },
  };
}
