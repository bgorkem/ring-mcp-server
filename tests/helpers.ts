import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { loadConfig } from "../src/config.js";
import { MockRingClient } from "../src/ring/mock-client.js";
import { createServer } from "../src/server.js";

export const EXPECTED_TOOLS = [
  "ring_list_devices",
  "ring_get_device",
  "ring_get_event_history",
  "ring_get_snapshot",
] as const;

export const DEFAULT_HISTORY_LIMIT = 20;

export type MockServerHarness = {
  server: McpServer;
  client: Client;
  ringClient: MockRingClient;
  close: () => Promise<void>;
};

export async function startMockServer(options?: {
  ringClient?: MockRingClient;
}): Promise<MockServerHarness> {
  const config = loadConfig({ RING_MOCK_MODE: "1" });
  const ringClient = options?.ringClient ?? new MockRingClient();
  const server = createServer({ config, client: ringClient });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();

  const client = new Client({ name: "m2-test-client", version: "0.0.0" });
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);

  return {
    server,
    client,
    ringClient,
    close: async () => {
      await client.close();
      await server.close();
    },
  };
}

type TextContentPart = { type: string; text?: string };

function textParts(result: unknown): TextContentPart[] {
  const content = (result as { content?: unknown }).content;
  const parts = (Array.isArray(content) ? content : []) as TextContentPart[];
  return parts.filter((part) => part.type === "text" && typeof part.text === "string");
}

/** Extract concatenated text parts from an MCP tool result. */
export function toolText(result: unknown): string {
  return textParts(result)
    .map((part) => part.text as string)
    .join("\n");
}

/** Parse the first text part of an MCP tool result as JSON. */
export function toolJson<T>(result: unknown): T {
  const first = textParts(result)[0]?.text;
  if (!first) {
    throw new Error("Expected a text content part with JSON");
  }
  return JSON.parse(first) as T;
}
