import { describe, expect, it } from "vitest";
import { MockRingClient } from "../src/ring/mock-client.js";

describe("mock snapshot error fixtures (M2 AC-SNAP-3 hooks)", () => {
  const client = new MockRingClient();

  it("camera-no-media returns MEDIA_NOT_FOUND within the tool within_minutes range", async () => {
    const result = await client.getSnapshot({
      deviceId: "camera-no-media",
      withinMinutes: 15,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe("MEDIA_NOT_FOUND");
    }
  });

  it("camera-pre-consent returns TIME_RANGE_NOT_AUTHORIZED within the tool within_minutes range", async () => {
    const result = await client.getSnapshot({
      deviceId: "camera-pre-consent",
      withinMinutes: 60,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe("TIME_RANGE_NOT_AUTHORIZED");
    }
  });
});
