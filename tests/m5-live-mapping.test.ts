import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { loadConfig } from "../src/config.js";
import { deriveKind } from "../src/ring/device-map.js";
import { HttpRingClient } from "../src/ring/http-client.js";

/**
 * Live Ring camera capabilities: supported features are objects, and shared
 * sensor keys are present with value null (Partner API /capabilities).
 */
const LIVE_CAMERA_CAPABILITIES = {
  button_press: { supported: true },
  video: {
    configurations: ["resolution_mode"],
    codecs: ["AVC"],
    ratio: "16:9",
    max_resolution: 1080,
    supported_resolutions: [1080],
  },
  motion_detection: {
    configurations: ["enabled", "motion_zones"],
  },
  image_enhancements: {
    configurations: ["color_night_vision", "hdr", "ir_led_night_vision", "privacy_zones"],
  },
  contact_detection: null,
  flood_detection: null,
  freeze_detection: null,
  battery_status: null,
  tamper_detection: null,
};

/** Contact sensor: video is null, contact_detection is the supported signal. */
const LIVE_CONTACT_SENSOR_CAPABILITIES = {
  video: null,
  motion_detection: null,
  image_enhancements: null,
  contact_detection: { supported: true },
  flood_detection: null,
  freeze_detection: null,
  battery_status: { supported: true },
  tamper_detection: { supported: true },
};

describe("M5 listDevices JSON:API relationships", () => {
  const dirs: string[] = [];

  afterEach(() => {
    for (const dir of dirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("reads online, kind, and e2eEncrypted through relationship type and id", async () => {
    const apiBase = "https://api.example.test";
    const fetchImpl = vi.fn(async (input: string | URL | Request) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url !== `${apiBase}/v1/devices?include=status,capabilities,location,configurations`) {
        return new Response("unexpected", { status: 500 });
      }
      return jsonResponse(liveDevicesDocument());
    });

    const client = new HttpRingClient({
      config: testConfig(apiBase, dirs),
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });

    const devices = await client.listDevices();
    expect(devices).toEqual([
      {
        id: "ava1.ring.device.front",
        name: "Front Door",
        kind: "camera",
        online: true,
        e2eEncrypted: true,
      },
      {
        id: "ava1.ring.device.gate",
        name: "Side Gate",
        kind: "contact_sensor",
        online: false,
        e2eEncrypted: false,
      },
    ]);
  });

  it("falls back to included type plus device id when relationships are absent", async () => {
    const apiBase = "https://api.example.test";
    const fetchImpl = vi.fn(async () =>
      jsonResponse({
        data: [
          {
            type: "device",
            id: "camera-1",
            attributes: { name: "Front" },
          },
        ],
        included: [
          {
            type: "capabilities",
            id: "camera-1",
            attributes: { video_streaming: {}, snapshot: {} },
          },
          {
            type: "configurations",
            id: "camera-1",
            attributes: { e2e_encryption: { enabled: false } },
          },
          {
            type: "status",
            id: "camera-1",
            attributes: { online: true },
          },
        ],
      }),
    );

    const client = new HttpRingClient({
      config: testConfig(apiBase, dirs),
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });

    const devices = await client.listDevices();
    expect(devices).toEqual([
      {
        id: "camera-1",
        name: "Front",
        kind: "camera",
        online: true,
        e2eEncrypted: false,
      },
    ]);
  });
});

describe("M5 deriveKind null-valued capabilities", () => {
  it("classifies a live camera when sensor keys are null and video is an object", () => {
    expect(deriveKind(LIVE_CAMERA_CAPABILITIES)).toBe("camera");
  });

  it("classifies a contact sensor when video is null and contact_detection is set", () => {
    expect(deriveKind(LIVE_CONTACT_SENSOR_CAPABILITIES)).toBe("contact_sensor");
  });

  it("ignores false and { supported: false } capability values", () => {
    expect(deriveKind({ video: false, contact_detection: { supported: true } })).toBe(
      "contact_sensor",
    );
    expect(
      deriveKind({
        video: { supported: false },
        contact_detection: null,
        flood_detection: { supported: true },
        freeze_detection: null,
      }),
    ).toBe("flood_freeze_sensor");
    expect(
      deriveKind({
        video: { supported: false },
        contact_detection: null,
        flood_detection: null,
        freeze_detection: null,
        battery_status: { supported: false },
        tamper_detection: null,
        sensor: false,
      }),
    ).toBe("other");
  });

  it("still recognizes fixture capability keys when their values are present", () => {
    expect(deriveKind({ video_streaming: {}, snapshot: {} })).toBe("camera");
    expect(deriveKind({ contact_sensor: {} })).toBe("contact_sensor");
    expect(deriveKind({ flood_freeze_sensor: {} })).toBe("flood_freeze_sensor");
    expect(deriveKind({ sensor: {} })).toBe("sensor");
    expect(deriveKind(null)).toBe("other");
    expect(deriveKind(undefined)).toBe("other");
  });
});

function liveDevicesDocument(): unknown {
  return {
    meta: { time: "2026-02-14T22:57:16Z" },
    data: [
      {
        type: "devices",
        id: "ava1.ring.device.front",
        attributes: { name: "Front Door" },
        relationships: {
          status: {
            data: { type: "device-status", id: "ava1.ring.device.status.front" },
          },
          capabilities: {
            data: {
              type: "device-capabilities",
              id: "ava1.ring.device.capabilities.front",
            },
          },
          configurations: {
            data: {
              type: "device-configurations",
              id: "ava1.ring.device.configurations.front",
            },
          },
          location: {
            data: { type: "locations", id: "ava1.ring.device.location.front" },
          },
        },
      },
      {
        type: "devices",
        id: "ava1.ring.device.gate",
        attributes: { name: "Side Gate" },
        relationships: {
          status: {
            data: { type: "device-status", id: "ava1.ring.device.status.gate" },
          },
          capabilities: {
            data: [
              {
                type: "device-capabilities",
                id: "ava1.ring.device.capabilities.gate",
              },
            ],
          },
          configurations: {
            data: {
              type: "device-configurations",
              id: "ava1.ring.device.configurations.gate",
            },
          },
        },
      },
    ],
    included: [
      {
        type: "device-status",
        id: "ava1.ring.device.status.front",
        attributes: { online: true },
      },
      {
        type: "device-capabilities",
        id: "ava1.ring.device.capabilities.front",
        attributes: LIVE_CAMERA_CAPABILITIES,
      },
      {
        type: "device-configurations",
        id: "ava1.ring.device.configurations.front",
        attributes: {
          e2e_encryption: { enabled: true },
          motion_detection: { enabled: "on", motion_zones: [] },
        },
      },
      {
        type: "locations",
        id: "ava1.ring.device.location.front",
        attributes: { country: "US", state: "WA" },
      },
      {
        type: "device-status",
        id: "ava1.ring.device.status.gate",
        attributes: { online: false },
      },
      {
        type: "device-capabilities",
        id: "ava1.ring.device.capabilities.gate",
        attributes: LIVE_CONTACT_SENSOR_CAPABILITIES,
      },
      {
        type: "device-configurations",
        id: "ava1.ring.device.configurations.gate",
        attributes: { e2e_encryption: { enabled: false } },
      },
    ],
  };
}

function testConfig(apiBase: string, dirs: string[]) {
  const dir = mkdtempSync(join(tmpdir(), "ring-m5-"));
  dirs.push(dir);
  return loadConfig({
    RING_ACCESS_TOKEN: "test-access-token",
    RING_API_BASE: apiBase,
    RING_TOKEN_FILE: join(dir, ".ring-token.json"),
  });
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}
