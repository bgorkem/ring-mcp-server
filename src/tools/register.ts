import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { RingClient } from "../ring/types.js";
import { READ_ONLY_ANNOTATIONS } from "./annotations.js";

export function registerRingTools(server: McpServer, client: RingClient): void {
  server.registerTool(
    "ring_list_devices",
    {
      title: "List Ring devices",
      description:
        "List devices shared with the Ring Partner app. Returns id, name, kind, online, and e2eEncrypted.",
      inputSchema: z.object({}),
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async () => {
      const devices = await client.listDevices();
      return {
        content: [{ type: "text", text: JSON.stringify({ devices }, null, 2) }],
      };
    },
  );

  server.registerTool(
    "ring_get_device",
    {
      title: "Get Ring device details",
      description:
        "Return status, capabilities, and configurations for a device. Missing sub-resources do not fail the call.",
      inputSchema: z.object({
        device_id: z.string().min(1).describe("Ring device id"),
      }),
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ device_id }) => {
      const device = await client.getDevice(device_id);
      if (!device) {
        return {
          isError: true,
          content: [{ type: "text", text: `Unknown device_id: ${device_id}` }],
        };
      }
      return {
        content: [{ type: "text", text: JSON.stringify(device, null, 2) }],
      };
    },
  );

  server.registerTool(
    "ring_get_event_history",
    {
      title: "Get Ring event history",
      description:
        "Return device event history newest-first. Optional event_types filter and limit (default 20, max 200).",
      inputSchema: z.object({
        device_id: z.string().min(1).describe("Ring device id"),
        event_types: z
          .array(z.string())
          .optional()
          .describe("Optional composite filters such as ding, motion, motion.human"),
        limit: z.number().int().min(1).max(200).optional().describe("Max events to return"),
      }),
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ device_id, event_types, limit }) => {
      const events = await client.getEventHistory({
        deviceId: device_id,
        ...(event_types !== undefined ? { eventTypes: event_types } : {}),
        ...(limit !== undefined ? { limit } : {}),
      });
      return {
        content: [{ type: "text", text: JSON.stringify({ events }, null, 2) }],
      };
    },
  );

  server.registerTool(
    "ring_get_snapshot",
    {
      title: "Get Ring camera snapshot",
      description:
        "Return the latest recorded JPEG in a time window as MCP image content. Refuses E2EE cameras.",
      inputSchema: z.object({
        device_id: z.string().min(1).describe("Ring device id"),
        within_minutes: z
          .number()
          .int()
          .min(1)
          .max(1440)
          .optional()
          .describe("Look-back window in minutes (default 15)"),
        component_id: z
          .string()
          .optional()
          .describe("Optional component id for multi-camera devices"),
      }),
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ device_id, within_minutes, component_id }) => {
      const result = await client.getSnapshot({
        deviceId: device_id,
        ...(within_minutes !== undefined ? { withinMinutes: within_minutes } : {}),
        ...(component_id !== undefined ? { componentId: component_id } : {}),
      });

      if (!result.ok) {
        return {
          isError: true,
          content: [{ type: "text", text: `${result.code}: ${result.message}` }],
        };
      }

      return {
        content: [
          { type: "text", text: result.caption },
          {
            type: "image",
            data: result.jpegBase64,
            mimeType: result.mimeType,
          },
        ],
      };
    },
  );
}
