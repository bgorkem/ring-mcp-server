import { afterEach, describe, expect, it } from "vitest";
import { TINY_JPEG_BASE64 } from "../src/fixtures/snapshot.js";
import {
  DEFAULT_HISTORY_LIMIT,
  EXPECTED_TOOLS,
  type MockServerHarness,
  startMockServer,
  toolJson,
  toolText,
} from "./helpers.js";

describe("M2 tools against mocks", () => {
  let harness: MockServerHarness | undefined;

  afterEach(async () => {
    if (harness) {
      await harness.close();
      harness = undefined;
    }
  });

  describe("AC-LIST-1", () => {
    it("lists at least one camera and one non-camera with kind and e2eEncrypted", async () => {
      harness = await startMockServer();
      const result = await harness.client.callTool({ name: "ring_list_devices", arguments: {} });
      expect(result.isError).not.toBe(true);

      const payload = toolJson<{
        devices: Array<{
          id: string;
          name: string;
          kind: string;
          online: boolean;
          e2eEncrypted: boolean;
        }>;
      }>(result);

      expect(payload.devices.length).toBeGreaterThanOrEqual(2);

      const frontDoor = payload.devices.find((device) => device.id === "camera-front-door");
      const encrypted = payload.devices.find((device) => device.id === "camera-encrypted");
      const nonCamera = payload.devices.find((device) => device.kind !== "camera");

      expect(frontDoor).toMatchObject({
        kind: "camera",
        e2eEncrypted: false,
      });
      expect(encrypted).toMatchObject({
        kind: "camera",
        e2eEncrypted: true,
      });
      expect(nonCamera).toBeDefined();
      expect(nonCamera?.kind).not.toBe("camera");

      for (const device of payload.devices) {
        expect(device.id).toBeTruthy();
        expect(device.name).toBeTruthy();
        expect(device.kind).toBeTruthy();
        expect(typeof device.e2eEncrypted).toBe("boolean");
        expect(typeof device.online).toBe("boolean");
      }
    });
  });

  describe("AC-DEV-1", () => {
    it("returns status, capabilities, and configurations for a known device_id", async () => {
      harness = await startMockServer();
      const result = await harness.client.callTool({
        name: "ring_get_device",
        arguments: { device_id: "camera-front-door" },
      });
      expect(result.isError).not.toBe(true);

      const device = toolJson<{
        id: string;
        name: string;
        status: { battery_percentage: number; online: boolean };
        capabilities: Record<string, unknown>;
        configurations: { e2e_encryption: { enabled: boolean } };
      }>(result);

      expect(device.id).toBe("camera-front-door");
      expect(device.name).toBe("Front Door");
      expect(device.status).toMatchObject({ battery_percentage: 87, online: true });
      expect(device.capabilities).toHaveProperty("snapshot");
      expect(device.configurations.e2e_encryption.enabled).toBe(false);
    });
  });

  describe("AC-DEV-2", () => {
    it("returns a tool error for an unknown device_id without crashing", async () => {
      harness = await startMockServer();
      const result = await harness.client.callTool({
        name: "ring_get_device",
        arguments: { device_id: "does-not-exist" },
      });
      expect(result.isError).toBe(true);
      expect(toolText(result)).toMatch(/Unknown device_id/i);
    });
  });

  describe("AC-HIST-1", () => {
    it("returns events newest-first and no more than the default limit", async () => {
      harness = await startMockServer();
      const result = await harness.client.callTool({
        name: "ring_get_event_history",
        arguments: { device_id: "camera-front-door" },
      });
      expect(result.isError).not.toBe(true);

      const payload = toolJson<{
        events: Array<{ id: string; eventType: string; timestamp: string }>;
      }>(result);

      expect(payload.events.length).toBeGreaterThan(0);
      expect(payload.events.length).toBeLessThanOrEqual(DEFAULT_HISTORY_LIMIT);

      const timestamps = payload.events.map((event) => Date.parse(event.timestamp));
      const sorted = [...timestamps].sort((a, b) => b - a);
      expect(timestamps).toEqual(sorted);
      expect(payload.events[0]?.id).toBe("evt-100");
    });
  });

  describe("AC-HIST-2", () => {
    it('filters to event_types ["motion.human"] only', async () => {
      harness = await startMockServer();
      const result = await harness.client.callTool({
        name: "ring_get_event_history",
        arguments: {
          device_id: "camera-front-door",
          event_types: ["motion.human"],
        },
      });
      expect(result.isError).not.toBe(true);

      const payload = toolJson<{
        events: Array<{ id: string; eventType: string }>;
      }>(result);

      expect(payload.events.length).toBeGreaterThan(0);
      expect(payload.events.every((event) => event.eventType === "motion.human")).toBe(true);
      expect(payload.events.map((event) => event.id).sort()).toEqual(["evt-095", "evt-100"]);
    });
  });

  describe("AC-HIST-3", () => {
    it("follows links.next when limit exceeds the first page and records the second page", async () => {
      harness = await startMockServer();
      harness.ringClient.resetInstrumentation();

      const result = await harness.client.callTool({
        name: "ring_get_event_history",
        arguments: {
          device_id: "camera-front-door",
          limit: 5,
        },
      });
      expect(result.isError).not.toBe(true);

      const payload = toolJson<{
        events: Array<{ id: string }>;
      }>(result);

      // Page 1 has 3 events; limit 5 requires following links.next onto page 2.
      expect(payload.events).toHaveLength(5);
      expect(payload.events.map((event) => event.id)).toEqual([
        "evt-100",
        "evt-099",
        "evt-098",
        "evt-097",
        "evt-096",
      ]);

      expect(harness.ringClient.historyPagesFetched).toEqual([
        "/v1/history/devices/camera-front-door/events",
        "/v1/history/devices/camera-front-door/events?page=2",
      ]);
    });
  });

  describe("AC-SNAP-1", () => {
    it("returns MCP image JPEG content for a non-encrypted camera", async () => {
      harness = await startMockServer();
      const result = await harness.client.callTool({
        name: "ring_get_snapshot",
        arguments: { device_id: "camera-front-door" },
      });
      expect(result.isError).not.toBe(true);

      const parts = result.content as Array<{
        type: string;
        data?: string;
        mimeType?: string;
        text?: string;
      }>;
      const image = parts.find((part) => part.type === "image");
      expect(image).toBeDefined();
      expect(image?.mimeType).toBe("image/jpeg");
      expect(image?.data).toBe(TINY_JPEG_BASE64);
      expect(Buffer.from(image?.data ?? "", "base64").subarray(0, 2)).toEqual(
        Buffer.from([0xff, 0xd8]),
      );
    });
  });

  describe("AC-SNAP-2", () => {
    it("refuses an encrypted camera and does not call the mock media endpoint", async () => {
      harness = await startMockServer();
      harness.ringClient.resetInstrumentation();

      const result = await harness.client.callTool({
        name: "ring_get_snapshot",
        arguments: { device_id: "camera-encrypted" },
      });
      expect(result.isError).toBe(true);
      expect(toolText(result)).toMatch(/end-to-end encryption/i);
      expect(harness.ringClient.mediaDownloadCalls).toBe(0);
    });
  });

  describe("AC-SNAP-3", () => {
    it("maps empty window to MEDIA_NOT_FOUND via camera-no-media", async () => {
      harness = await startMockServer();
      const result = await harness.client.callTool({
        name: "ring_get_snapshot",
        arguments: { device_id: "camera-no-media", within_minutes: 15 },
      });
      expect(result.isError).toBe(true);
      expect(toolText(result)).toMatch(/MEDIA_NOT_FOUND/);
    });

    it("maps pre-consent window to TIME_RANGE_NOT_AUTHORIZED via camera-pre-consent", async () => {
      harness = await startMockServer();
      const result = await harness.client.callTool({
        name: "ring_get_snapshot",
        arguments: { device_id: "camera-pre-consent", within_minutes: 60 },
      });
      expect(result.isError).toBe(true);
      expect(toolText(result)).toMatch(/TIME_RANGE_NOT_AUTHORIZED/);
    });
  });

  describe("AC-SEC-2", () => {
    it("advertises readOnlyHint and related annotations on every tool", async () => {
      harness = await startMockServer();
      const listed = await harness.client.listTools();
      const names = listed.tools.map((tool) => tool.name).sort();
      expect(names).toEqual([...EXPECTED_TOOLS].sort());

      for (const tool of listed.tools) {
        expect(tool.annotations?.readOnlyHint).toBe(true);
        expect(tool.annotations?.destructiveHint).toBe(false);
        expect(tool.annotations?.idempotentHint).toBe(true);
      }
    });
  });
});
