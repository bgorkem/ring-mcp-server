import { afterEach, describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.js";
import { EXPECTED_TOOLS, startMockServer } from "./helpers.js";

describe("AC-MOCK-1", () => {
  let close: (() => Promise<void>) | undefined;

  afterEach(async () => {
    if (close) {
      await close();
      close = undefined;
    }
  });

  it("starts with RING_MOCK_MODE=1 and no Ring credentials", () => {
    const config = loadConfig({
      RING_MOCK_MODE: "1",
      RING_ACCESS_TOKEN: undefined,
      RING_REFRESH_TOKEN: undefined,
      RING_CLIENT_ID: undefined,
      RING_CLIENT_SECRET: undefined,
    });
    expect(config.mockMode).toBe(true);
  });

  it("lists and calls all four tools under mock mode", async () => {
    const harness = await startMockServer();
    close = harness.close;

    const listed = await harness.client.listTools();
    const names = listed.tools.map((tool) => tool.name).sort();
    expect(names).toEqual([...EXPECTED_TOOLS].sort());

    for (const tool of listed.tools) {
      expect(tool.annotations?.readOnlyHint).toBe(true);
      expect(tool.annotations?.destructiveHint).toBe(false);
      expect(tool.annotations?.idempotentHint).toBe(true);
    }

    const listDevices = await harness.client.callTool({ name: "ring_list_devices", arguments: {} });
    expect(listDevices.isError).not.toBe(true);
    expect(JSON.stringify(listDevices.content)).toContain("camera-front-door");

    const getDevice = await harness.client.callTool({
      name: "ring_get_device",
      arguments: { device_id: "camera-front-door" },
    });
    expect(getDevice.isError).not.toBe(true);
    expect(JSON.stringify(getDevice.content)).toContain("Front Door");

    const history = await harness.client.callTool({
      name: "ring_get_event_history",
      arguments: { device_id: "camera-front-door", limit: 2 },
    });
    expect(history.isError).not.toBe(true);
    expect(JSON.stringify(history.content)).toContain("evt-100");

    const snapshot = await harness.client.callTool({
      name: "ring_get_snapshot",
      arguments: { device_id: "camera-front-door" },
    });
    expect(snapshot.isError).not.toBe(true);
    const image = (snapshot.content as Array<{ type: string }>).find(
      (part) => part.type === "image",
    );
    expect(image).toBeDefined();
  });
});
