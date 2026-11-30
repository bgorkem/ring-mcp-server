import { writeTokenFile } from "./token-store.js";

export const DEFAULT_OAUTH_TOKEN_URL = "https://oauth.ring.com/oauth/token";

/** Refresh a minute before expires_in elapses. */
export const DEFAULT_REFRESH_SKEW_MS = 60_000;

export type OAuthCredentials = {
  refreshToken: string;
  clientId: string;
  clientSecret: string;
};

export type TokenResponse = {
  access_token: string;
  token_type?: string;
  expires_in: number;
  refresh_token?: string;
};

export type OAuthClientOptions = {
  credentials: OAuthCredentials;
  tokenFile: string;
  tokenUrl?: string;
  fetchImpl?: typeof fetch;
  now?: () => number;
  skewMs?: number;
  /** Optional seed access token (e.g. RING_ACCESS_TOKEN) until refresh is needed. */
  initialAccessToken?: string;
};

export class OAuthError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = "OAuthError";
  }
}

export type AccessTokenProvider = {
  getAccessToken(forceRefresh?: boolean): Promise<string>;
  /**
   * When true, HttpRingClient may force-refresh and retry once on 401.
   * Prefer this capability flag over `instanceof` so test doubles work too.
   */
  readonly canRefresh?: boolean;
};

/** Duck-type check: any provider that opts into refresh gets the 401 retry path. */
export function providerCanRefresh(auth: AccessTokenProvider): boolean {
  return auth.canRefresh === true;
}

/**
 * Manages Ring OAuth access tokens: proactive refresh before expiry, forced refresh on 401,
 * and persistence of rotated refresh tokens to an untracked file.
 */
export class OAuthClient implements AccessTokenProvider {
  /** OAuth refresh credentials are available — 401 may force-refresh and retry. */
  readonly canRefresh = true as const;

  private accessToken: string | undefined;
  private refreshToken: string;
  private readonly clientId: string;
  private readonly clientSecret: string;
  private readonly tokenFile: string;
  private readonly tokenUrl: string;
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => number;
  private readonly skewMs: number;
  /** 0 means unknown expiry (static access token until a refresh runs). */
  private expiresAtMs = 0;
  private refreshInFlight: Promise<string> | null = null;

  constructor(options: OAuthClientOptions) {
    this.refreshToken = options.credentials.refreshToken;
    this.clientId = options.credentials.clientId;
    this.clientSecret = options.credentials.clientSecret;
    this.tokenFile = options.tokenFile;
    this.tokenUrl = options.tokenUrl ?? DEFAULT_OAUTH_TOKEN_URL;
    this.fetchImpl = options.fetchImpl ?? fetch.bind(globalThis);
    this.now = options.now ?? Date.now;
    this.skewMs = options.skewMs ?? DEFAULT_REFRESH_SKEW_MS;
    this.accessToken = options.initialAccessToken;
  }

  /** Current refresh token (may have been rotated and persisted). */
  getRefreshToken(): string {
    return this.refreshToken;
  }

  getAccessTokenExpiryMs(): number {
    return this.expiresAtMs;
  }

  private needsProactiveRefresh(): boolean {
    if (!this.accessToken) {
      return true;
    }
    if (this.expiresAtMs === 0) {
      return false;
    }
    return this.now() >= this.expiresAtMs - this.skewMs;
  }

  /**
   * Return a usable access token, refreshing when missing, near expiry, or forceRefresh is set.
   */
  async getAccessToken(forceRefresh = false): Promise<string> {
    if (!forceRefresh && this.accessToken && !this.needsProactiveRefresh()) {
      return this.accessToken;
    }
    return this.refresh(forceRefresh);
  }

  private async refresh(_force: boolean): Promise<string> {
    if (this.refreshInFlight) {
      return this.refreshInFlight;
    }
    this.refreshInFlight = this.doRefresh().finally(() => {
      this.refreshInFlight = null;
    });
    return this.refreshInFlight;
  }

  private async doRefresh(): Promise<string> {
    const body = new URLSearchParams({
      grant_type: "refresh_token",
      refresh_token: this.refreshToken,
      client_id: this.clientId,
      client_secret: this.clientSecret,
    });

    const response = await this.fetchImpl(this.tokenUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Accept: "application/json",
      },
      body: body.toString(),
    });

    if (!response.ok) {
      // Never echo OAuth response bodies — they can contain client_id/secret/refresh_token.
      throw new OAuthError(`Token refresh failed: HTTP ${response.status}`, response.status);
    }

    const data = (await response.json()) as TokenResponse;
    if (typeof data.access_token !== "string" || data.access_token.length === 0) {
      throw new OAuthError("Token refresh response missing access_token");
    }
    if (typeof data.expires_in !== "number" || !Number.isFinite(data.expires_in)) {
      throw new OAuthError("Token refresh response missing expires_in");
    }

    this.accessToken = data.access_token;
    this.expiresAtMs = this.now() + data.expires_in * 1000;

    if (typeof data.refresh_token === "string" && data.refresh_token.length > 0) {
      if (data.refresh_token !== this.refreshToken) {
        this.refreshToken = data.refresh_token;
        writeTokenFile(this.tokenFile, data.refresh_token, new Date(this.now()));
      }
    }

    return this.accessToken;
  }
}

/**
 * Access-token-only auth (Playground). No OAuth exchange; 401 cannot be recovered.
 */
export class StaticAccessTokenAuth implements AccessTokenProvider {
  /** Static tokens cannot recover from 401. */
  readonly canRefresh = false as const;

  constructor(private readonly accessToken: string) {}

  async getAccessToken(_forceRefresh = false): Promise<string> {
    return this.accessToken;
  }
}
