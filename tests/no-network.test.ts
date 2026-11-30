import { afterEach, describe, expect, it, vi } from "vitest";
import { isForbiddenRingHost } from "../src/config.js";
import { EXPECTED_TOOLS, startMockServer } from "./helpers.js";

describe("AC-MOCK-2", () => {
  let close: (() => Promise<void>) | undefined;

  afterEach(async () => {
    vi.unstubAllGlobals();
    if (close) {
      await close();
      close = undefined;
    }
  });

  it("treats Ring API and OAuth hosts plus their subdomains as forbidden", () => {
    expect(isForbiddenRingHost("api.amazonvision.com")).toBe(true);
    expect(isForbiddenRingHost("cdn.api.amazonvision.com")).toBe(true);
    expect(isForbiddenRingHost("oauth.ring.com")).toBe(true);
    expect(isForbiddenRingHost("auth.oauth.ring.com")).toBe(true);
    expect(isForbiddenRingHost("example.com")).toBe(false);
    expect(isForbiddenRingHost("ring.com")).toBe(false);
  });

  it("fails if mock mode contacts a real Ring or OAuth host", async () => {
    const contacted: string[] = [];
    const originalFetch = globalThis.fetch.bind(globalThis);

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        const url =
          typeof input === "string"
            ? new URL(input)
            : input instanceof URL
              ? input
              : new URL(input.url);
        contacted.push(url.hostname);
        if (isForbiddenRingHost(url.hostname)) {
          throw new Error(`Mock mode must not contact ${url.hostname}`);
        }
        return originalFetch(input, init);
      }),
    );

    const harness = await startMockServer();
    close = harness.close;

    for (const name of EXPECTED_TOOLS) {
      const args =
        name === "ring_list_devices"
          ? {}
          : name === "ring_get_event_history"
            ? { device_id: "camera-front-door", limit: 5 }
            : name === "ring_get_snapshot"
              ? { device_id: "camera-front-door", within_minutes: 15 }
              : { device_id: "camera-front-door" };

      const result = await harness.client.callTool({ name, arguments: args });
      expect(result.isError).not.toBe(true);
    }

    const forbidden = contacted.filter((host) => isForbiddenRingHost(host));
    expect(forbidden).toEqual([]);
  });
});
