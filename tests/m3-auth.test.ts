import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { loadConfig } from "../src/config.js";
import { OAuthClient } from "../src/ring/oauth.js";
import { readTokenFile } from "../src/ring/token-store.js";

describe("M3 auth config", () => {
  it("fails fast when credentials are missing outside mock mode", () => {
    expect(() =>
      loadConfig({
        RING_MOCK_MODE: undefined,
        RING_ACCESS_TOKEN: undefined,
        RING_REFRESH_TOKEN: undefined,
        RING_CLIENT_ID: undefined,
        RING_CLIENT_SECRET: undefined,
      }),
    ).toThrow(/Missing Ring credentials/);
  });

  it("accepts RING_ACCESS_TOKEN without refresh credentials", () => {
    const config = loadConfig({
      RING_ACCESS_TOKEN: "playground-access-token",
      RING_MOCK_MODE: undefined,
    });
    expect(config.mockMode).toBe(false);
    expect(config.accessToken).toBe("playground-access-token");
  });

  it("accepts a complete refresh set", () => {
    const config = loadConfig({
      RING_REFRESH_TOKEN: "refresh-from-env",
      RING_CLIENT_ID: "client-id",
      RING_CLIENT_SECRET: "client-secret",
    });
    expect(config.refreshToken).toBe("refresh-from-env");
    expect(config.clientId).toBe("client-id");
  });

  it("prefers a rotated refresh token from the untracked token file", () => {
    const dir = mkdtempSync(join(tmpdir(), "ring-m3-config-"));
    const tokenFile = join(dir, ".ring-token.json");
    try {
      writeFileSync(
        tokenFile,
        JSON.stringify({
          refresh_token: "rotated-from-file",
          updated_at: "2026-11-30T00:00:00.000Z",
        }),
        "utf8",
      );
      const config = loadConfig({
        RING_REFRESH_TOKEN: "stale-env-token",
        RING_CLIENT_ID: "client-id",
        RING_CLIENT_SECRET: "client-secret",
        RING_TOKEN_FILE: tokenFile,
      });
      expect(config.refreshToken).toBe("rotated-from-file");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("M3 OAuth client", () => {
  const dirs: string[] = [];

  afterEach(() => {
    vi.unstubAllGlobals();
    for (const dir of dirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("POSTs application/x-www-form-urlencoded grant_type=refresh_token", async () => {
    const dir = mkdtempSync(join(tmpdir(), "ring-m3-oauth-"));
    dirs.push(dir);
    const tokenFile = join(dir, ".ring-token.json");

    let captured: { contentType: string | null; body: string } | undefined;
    const fetchImpl = vi.fn(async (_input: string | URL | Request, init?: RequestInit) => {
      const headers = new Headers(init?.headers);
      captured = {
        contentType: headers.get("content-type"),
        body: String(init?.body ?? ""),
      };
      return new Response(
        JSON.stringify({
          access_token: "access-1",
          expires_in: 14400,
          refresh_token: "refresh-1",
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    });

    const client = new OAuthClient({
      credentials: {
        refreshToken: "refresh-0",
        clientId: "cid",
        clientSecret: "csecret",
      },
      tokenFile,
      tokenUrl: "https://oauth.ring.com/oauth/token",
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });

    const token = await client.getAccessToken();
    expect(token).toBe("access-1");
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(captured?.contentType).toBe("application/x-www-form-urlencoded");
    const params = new URLSearchParams(captured?.body ?? "");
    expect(params.get("grant_type")).toBe("refresh_token");
    expect(params.get("refresh_token")).toBe("refresh-0");
    expect(params.get("client_id")).toBe("cid");
    expect(params.get("client_secret")).toBe("csecret");
  });

  it("persists a rotated refresh_token to the untracked token file", async () => {
    const dir = mkdtempSync(join(tmpdir(), "ring-m3-rotate-"));
    dirs.push(dir);
    const tokenFile = join(dir, ".ring-token.json");

    const fetchImpl = vi.fn(async () => {
      return new Response(
        JSON.stringify({
          access_token: "access-2",
          expires_in: 14400,
          refresh_token: "refresh-rotated",
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    });

    const client = new OAuthClient({
      credentials: {
        refreshToken: "refresh-old",
        clientId: "cid",
        clientSecret: "csecret",
      },
      tokenFile,
      tokenUrl: "https://oauth.example.test/oauth/token",
      fetchImpl: fetchImpl as unknown as typeof fetch,
      now: () => Date.parse("2026-11-30T12:00:00.000Z"),
    });

    await client.getAccessToken();
    expect(client.getRefreshToken()).toBe("refresh-rotated");

    const onDisk = readTokenFile(tokenFile);
    expect(onDisk?.refresh_token).toBe("refresh-rotated");
    const raw = readFileSync(tokenFile, "utf8");
    expect(raw).toContain("refresh-rotated");
    expect(raw).not.toContain("access-2");
  });

  it("refreshes proactively before expiry", async () => {
    const dir = mkdtempSync(join(tmpdir(), "ring-m3-proactive-"));
    dirs.push(dir);
    const tokenFile = join(dir, ".ring-token.json");

    let now = Date.parse("2026-11-30T12:00:00.000Z");
    const fetchImpl = vi.fn(async () => {
      return new Response(
        JSON.stringify({
          access_token: `access-${fetchImpl.mock.calls.length}`,
          expires_in: 120,
          refresh_token: "refresh-same",
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    });

    const client = new OAuthClient({
      credentials: {
        refreshToken: "refresh-same",
        clientId: "cid",
        clientSecret: "csecret",
      },
      tokenFile,
      tokenUrl: "https://oauth.example.test/oauth/token",
      fetchImpl: fetchImpl as unknown as typeof fetch,
      now: () => now,
      skewMs: 60_000,
    });

    const first = await client.getAccessToken();
    expect(first).toBe("access-1");
    expect(fetchImpl).toHaveBeenCalledTimes(1);

    // Still outside the skew window — reuse cached token.
    now += 30_000;
    expect(await client.getAccessToken()).toBe("access-1");
    expect(fetchImpl).toHaveBeenCalledTimes(1);

    // Inside the skew window — refresh again.
    now += 40_000;
    expect(await client.getAccessToken()).toBe("access-2");
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it("OAuth errors report status only and never echo response bodies", async () => {
    const dir = mkdtempSync(join(tmpdir(), "ring-m3-oauth-err-"));
    dirs.push(dir);
    const tokenFile = join(dir, ".ring-token.json");
    const secretBody =
      "error=invalid_client&client_id=leaked-id&client_secret=leaked-secret&refresh_token=leaked-rt";

    const fetchImpl = vi.fn(async () => {
      return new Response(secretBody, {
        status: 401,
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
      });
    });

    const client = new OAuthClient({
      credentials: {
        refreshToken: "refresh-0",
        clientId: "cid",
        clientSecret: "csecret",
      },
      tokenFile,
      tokenUrl: "https://oauth.example.test/oauth/token",
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });

    await expect(client.getAccessToken()).rejects.toSatisfy((error: unknown) => {
      const message = error instanceof Error ? error.message : String(error);
      return (
        message === "Token refresh failed: HTTP 401" &&
        !/leaked|client_secret|refresh_token=/.test(message)
      );
    });
  });
});

describe("M3 token file errors", () => {
  const dirs: string[] = [];

  afterEach(() => {
    for (const dir of dirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("returns undefined for ENOENT and malformed JSON", () => {
    const dir = mkdtempSync(join(tmpdir(), "ring-m3-token-ok-"));
    dirs.push(dir);
    expect(readTokenFile(join(dir, "missing.json"))).toBeUndefined();

    const bad = join(dir, "bad.json");
    writeFileSync(bad, "{not-json", "utf8");
    expect(readTokenFile(bad)).toBeUndefined();
  });

  it("rethrows non-ENOENT filesystem errors with a clear message", () => {
    const dir = mkdtempSync(join(tmpdir(), "ring-m3-token-err-"));
    dirs.push(dir);
    // Point at a directory path so readFileSync fails with EISDIR.
    expect(() => readTokenFile(dir)).toThrow(/Unable to read Ring token file/);
    expect(() => readTokenFile(dir)).toThrow(/EISDIR/);
  });
});
