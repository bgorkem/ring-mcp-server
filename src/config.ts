import { readTokenFile } from "./ring/token-store.js";

export const RING_API_HOST = "api.amazonvision.com";
export const RING_OAUTH_HOST = "oauth.ring.com";
export const DEFAULT_API_BASE = `https://${RING_API_HOST}`;
export const DEFAULT_TOKEN_FILE = ".ring-token.json";

export type AppConfig = {
  mockMode: boolean;
  accessToken: string | undefined;
  refreshToken: string | undefined;
  clientId: string | undefined;
  clientSecret: string | undefined;
  apiBase: string;
  tokenFile: string;
};

function isTruthyFlag(value: string | undefined): boolean {
  if (!value) {
    return false;
  }
  const normalized = value.trim().toLowerCase();
  return normalized === "1" || normalized === "true" || normalized === "yes";
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const mockMode = isTruthyFlag(env.RING_MOCK_MODE);
  const accessToken = env.RING_ACCESS_TOKEN?.trim() || undefined;
  const clientId = env.RING_CLIENT_ID?.trim() || undefined;
  const clientSecret = env.RING_CLIENT_SECRET?.trim() || undefined;
  const apiBase = (env.RING_API_BASE?.trim() || DEFAULT_API_BASE).replace(/\/$/, "");
  const tokenFile = env.RING_TOKEN_FILE?.trim() || DEFAULT_TOKEN_FILE;

  // Prefer a rotated refresh token from the untracked file over the env value.
  const fileRefresh = readTokenFile(tokenFile)?.refresh_token;
  const envRefresh = env.RING_REFRESH_TOKEN?.trim() || undefined;
  const refreshToken = fileRefresh ?? envRefresh;

  const hasRefreshSet = Boolean(refreshToken && clientId && clientSecret);
  if (!mockMode && !accessToken && !hasRefreshSet) {
    throw new Error(
      "Missing Ring credentials. Set RING_ACCESS_TOKEN, or RING_REFRESH_TOKEN + RING_CLIENT_ID + RING_CLIENT_SECRET, or enable RING_MOCK_MODE=1.",
    );
  }

  return {
    mockMode,
    accessToken,
    refreshToken,
    clientId,
    clientSecret,
    apiBase,
    tokenFile,
  };
}

export function isForbiddenRingHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  return (
    host === RING_API_HOST ||
    host === RING_OAUTH_HOST ||
    host.endsWith(`.${RING_API_HOST}`) ||
    host.endsWith(`.${RING_OAUTH_HOST}`)
  );
}
