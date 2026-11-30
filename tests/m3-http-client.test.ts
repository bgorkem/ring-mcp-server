import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { loadConfig } from "../src/config.js";
import { TINY_JPEG_BASE64 } from "../src/fixtures/snapshot.js";
import { HttpRingClient } from "../src/ring/http-client.js";

const JPEG_BYTES = Buffer.from(TINY_JPEG_BASE64, "base64");

describe("AC-SNAP-4", () => {
  const dirs: string[] = [];

  afterEach(() => {
    vi.unstubAllGlobals();
    for (const dir of dirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("fetches the pre-signed snapshot URL without an Authorization header", async () => {
    const dir = mkdtempSync(join(tmpdir(), "ring-m3-snap4-"));
    dirs.push(dir);

    const apiBase = "https://api.example.test";
    const presigned = "https://presigned.example.test/snapshot.jpg?sig=abc";
    const requests: Array<{ url: string; authorization: string | null }> = [];

    const fetchImpl = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      const headers = new Headers(init?.headers);
      requests.push({ url, authorization: headers.get("authorization") });

      if (url === `${apiBase}/v1/devices/camera-1`) {
        return jsonResponse({
          data: {
            type: "device",
            id: "camera-1",
            attributes: { name: "Front" },
          },
        });
      }
      if (url === `${apiBase}/v1/devices/camera-1/status`) {
        return jsonResponse({
          data: { type: "status", id: "camera-1", attributes: { online: true } },
        });
      }
      if (url === `${apiBase}/v1/devices/camera-1/capabilities`) {
        return jsonResponse({
          data: {
            type: "capabilities",
            id: "camera-1",
            attributes: { video_streaming: {}, snapshot: {} },
          },
        });
      }
      if (url === `${apiBase}/v1/devices/camera-1/configurations`) {
        return jsonResponse({
          data: {
            type: "configurations",
            id: "camera-1",
            attributes: { e2e_encryption: { enabled: false } },
          },
        });
      }
      if (url === `${apiBase}/v1/devices/camera-1/media/image/download`) {
        expect(headers.get("authorization")).toBe("Bearer access-token-for-api");
        return new Response(null, {
          status: 303,
          headers: { Location: presigned },
        });
      }
      if (url === presigned) {
        return new Response(JPEG_BYTES, {
          status: 200,
          headers: { "Content-Type": "image/jpeg" },
        });
      }
      return new Response("not found", { status: 404 });
    });

    const config = loadConfig({
      RING_ACCESS_TOKEN: "access-token-for-api",
      RING_API_BASE: apiBase,
      RING_TOKEN_FILE: join(dir, ".ring-token.json"),
    });

    const client = new HttpRingClient({
      config,
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });

    const result = await client.getSnapshot({ deviceId: "camera-1", withinMinutes: 15 });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.mimeType).toBe("image/jpeg");
      expect(result.jpegBase64).toBe(TINY_JPEG_BASE64);
    }

    const mediaPost = requests.find((r) => r.url.endsWith("/media/image/download"));
    const presignedGet = requests.find((r) => r.url === presigned);
    expect(mediaPost?.authorization).toBe("Bearer access-token-for-api");
    expect(presignedGet).toBeDefined();
    expect(presignedGet?.authorization).toBeNull();
  });
});

describe("M3 HTTP client auth retry", () => {
  const dirs: string[] = [];

  afterEach(() => {
    for (const dir of dirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("refreshes on 401 and retries the API request once", async () => {
    const dir = mkdtempSync(join(tmpdir(), "ring-m3-401-"));
    dirs.push(dir);
    const tokenFile = join(dir, ".ring-token.json");
    const apiBase = "https://api.example.test";
    const oauthUrl = "https://oauth.example.test/oauth/token";

    let listCalls = 0;
    const fetchImpl = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      const headers = new Headers(init?.headers);

      if (url === oauthUrl) {
        return jsonResponse({
          access_token: "fresh-access",
          expires_in: 14400,
          refresh_token: "refresh-rotated-401",
        });
      }

      if (url.startsWith(`${apiBase}/v1/devices`)) {
        listCalls += 1;
        const auth = headers.get("authorization");
        if (listCalls === 1) {
          expect(auth).toBe("Bearer stale-access");
          return new Response(JSON.stringify({ errors: [{ code: "UNAUTHORIZED" }] }), {
            status: 401,
            headers: { "Content-Type": "application/json" },
          });
        }
        expect(auth).toBe("Bearer fresh-access");
        return jsonResponse({
          data: [
            {
              type: "device",
              id: "camera-1",
              attributes: { name: "Front", online: true },
            },
          ],
          included: [
            {
              type: "capabilities",
              id: "camera-1",
              attributes: { video_streaming: {} },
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
        });
      }

      return new Response("unexpected", { status: 500 });
    });

    const config = loadConfig({
      RING_ACCESS_TOKEN: "stale-access",
      RING_REFRESH_TOKEN: "refresh-old",
      RING_CLIENT_ID: "cid",
      RING_CLIENT_SECRET: "csecret",
      RING_API_BASE: apiBase,
      RING_TOKEN_FILE: tokenFile,
    });

    const client = new HttpRingClient({
      config,
      fetchImpl: fetchImpl as unknown as typeof fetch,
      oauthTokenUrl: oauthUrl,
    });

    const devices = await client.listDevices();
    expect(devices).toHaveLength(1);
    expect(devices[0]?.id).toBe("camera-1");
    expect(listCalls).toBe(2);
  });

  it("401-retries when a duck-typed AccessTokenProvider sets canRefresh", async () => {
    const dir = mkdtempSync(join(tmpdir(), "ring-m3-duck-"));
    dirs.push(dir);
    const apiBase = "https://api.example.test";

    let token = "stale-access";
    let forceRefreshCalls = 0;
    const auth = {
      canRefresh: true as const,
      async getAccessToken(forceRefresh = false): Promise<string> {
        if (forceRefresh) {
          forceRefreshCalls += 1;
          token = "fresh-from-double";
        }
        return token;
      },
    };

    let listCalls = 0;
    const fetchImpl = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      const headers = new Headers(init?.headers);
      if (!url.startsWith(`${apiBase}/v1/devices`)) {
        return new Response("unexpected", { status: 500 });
      }
      listCalls += 1;
      if (listCalls === 1) {
        expect(headers.get("authorization")).toBe("Bearer stale-access");
        return new Response("{}", { status: 401 });
      }
      expect(headers.get("authorization")).toBe("Bearer fresh-from-double");
      return jsonResponse({
        data: [{ type: "device", id: "camera-1", attributes: { name: "Front" } }],
        included: [
          { type: "capabilities", id: "camera-1", attributes: { video_streaming: {} } },
          {
            type: "configurations",
            id: "camera-1",
            attributes: { e2e_encryption: { enabled: false } },
          },
          { type: "status", id: "camera-1", attributes: { online: true } },
        ],
      });
    });

    const config = loadConfig({
      RING_ACCESS_TOKEN: "unused-when-auth-injected",
      RING_API_BASE: apiBase,
      RING_TOKEN_FILE: join(dir, ".ring-token.json"),
    });

    const client = new HttpRingClient({
      config,
      fetchImpl: fetchImpl as unknown as typeof fetch,
      auth,
    });

    const devices = await client.listDevices();
    expect(devices).toHaveLength(1);
    expect(forceRefreshCalls).toBe(1);
    expect(listCalls).toBe(2);
  });
});

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}
