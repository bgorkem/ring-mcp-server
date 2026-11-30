import type { AppConfig } from "../config.js";
import { asAttributeRecord, deriveKind, isE2eEncrypted } from "./device-map.js";
import {
  type AccessTokenProvider,
  DEFAULT_OAUTH_TOKEN_URL,
  OAuthClient,
  providerCanRefresh,
  StaticAccessTokenAuth,
} from "./oauth.js";
import { readTokenFile } from "./token-store.js";
import type {
  EventHistoryQuery,
  RingClient,
  RingDeviceDetails,
  RingDeviceSummary,
  RingEvent,
  SnapshotQuery,
  SnapshotResult,
} from "./types.js";

type JsonApiResourceIdentifier = {
  type: string;
  id: string;
};

type JsonApiResource = {
  type: string;
  id: string;
  attributes?: Record<string, unknown>;
  relationships?: Record<
    string,
    {
      data?: JsonApiResourceIdentifier | JsonApiResourceIdentifier[] | null;
    }
  >;
};

type JsonApiDoc = {
  data?: JsonApiResource | JsonApiResource[] | null;
  included?: JsonApiResource[];
  links?: { next?: string | null };
  errors?: Array<{ code?: string; detail?: string; title?: string }>;
};

export type HttpRingClientOptions = {
  config: AppConfig;
  fetchImpl?: typeof fetch;
  oauthTokenUrl?: string;
  now?: () => number;
  auth?: AccessTokenProvider;
};

export class RingHttpError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
  ) {
    super(message);
    this.name = "RingHttpError";
  }
}

/**
 * Live Ring Partner API client. Same RingClient interface as MockRingClient.
 * Bearer token is never forwarded to pre-signed media URLs (AC-SNAP-4).
 */
export class HttpRingClient implements RingClient {
  private readonly apiBase: string;
  private readonly fetchImpl: typeof fetch;
  private readonly auth: AccessTokenProvider;
  /** When refresh credentials exist, 401 triggers one forced refresh + retry. */
  private readonly canRefresh: boolean;

  constructor(options: HttpRingClientOptions) {
    this.apiBase = options.config.apiBase.replace(/\/$/, "");
    this.fetchImpl = options.fetchImpl ?? fetch.bind(globalThis);

    if (options.auth) {
      this.auth = options.auth;
      this.canRefresh = providerCanRefresh(options.auth);
      return;
    }

    const built = buildAuth(options.config, {
      fetchImpl: this.fetchImpl,
      ...(options.oauthTokenUrl !== undefined ? { oauthTokenUrl: options.oauthTokenUrl } : {}),
      ...(options.now !== undefined ? { now: options.now } : {}),
    });
    this.auth = built.auth;
    this.canRefresh = built.canRefresh;
  }

  async listDevices(): Promise<RingDeviceSummary[]> {
    const doc = await this.apiJson(
      "/v1/devices?include=status,capabilities,location,configurations",
    );
    const devices = asResourceArray(doc.data);
    return devices.map((device) => {
      // Live compound documents link included resources by relationships.*.data
      // ({ type, id }), which is not type "status" plus the device id. Fixtures
      // still use that older shape, so fall back when the linkage is missing.
      const capabilities = resolveIncluded(
        device,
        doc.included,
        "capabilities",
        "capabilities",
      )?.attributes;
      const configurations = resolveIncluded(
        device,
        doc.included,
        "configurations",
        "configurations",
      )?.attributes;
      const status = resolveIncluded(device, doc.included, "status", "status")?.attributes;
      return {
        id: device.id,
        name: String(device.attributes?.name ?? device.id),
        kind: deriveKind(capabilities),
        online: Boolean(status?.online ?? device.attributes?.online ?? false),
        e2eEncrypted: isE2eEncrypted(configurations),
      };
    });
  }

  async getDevice(deviceId: string): Promise<RingDeviceDetails | null> {
    let name = deviceId;
    let found = false;

    try {
      const deviceDoc = await this.apiJson(`/v1/devices/${encodeURIComponent(deviceId)}`);
      const resource = asSingleResource(deviceDoc.data);
      if (resource) {
        found = true;
        name = String(resource.attributes?.name ?? deviceId);
      }
    } catch (error: unknown) {
      if (error instanceof RingHttpError && error.status === 404) {
        return null;
      }
      throw error;
    }

    if (!found) {
      return null;
    }

    const [statusResult, capsResult, configResult] = await Promise.allSettled([
      this.apiJson(`/v1/devices/${encodeURIComponent(deviceId)}/status`),
      this.apiJson(`/v1/devices/${encodeURIComponent(deviceId)}/capabilities`),
      this.apiJson(`/v1/devices/${encodeURIComponent(deviceId)}/configurations`),
    ]);

    const status = settledAttributes(statusResult);
    const capabilities = settledAttributes(capsResult);
    const configurations = settledAttributes(configResult);

    return {
      id: deviceId,
      name,
      kind: deriveKind(capabilities ?? undefined),
      status,
      capabilities,
      configurations,
    };
  }

  async getEventHistory(query: EventHistoryQuery): Promise<RingEvent[]> {
    const limit = Math.min(Math.max(query.limit ?? 20, 1), 200);
    const collected: RingEvent[] = [];
    const params = new URLSearchParams();
    if (query.eventTypes && query.eventTypes.length > 0) {
      params.set("event_types", query.eventTypes.join(","));
    }
    const qs = params.toString();
    let path: string | null =
      `/v1/history/devices/${encodeURIComponent(query.deviceId)}/events${qs ? `?${qs}` : ""}`;

    while (path && collected.length < limit) {
      const doc = await this.apiJson(path);
      for (const resource of asResourceArray(doc.data)) {
        const event = mapEvent(resource);
        if (query.deviceId && event.deviceId && event.deviceId !== query.deviceId) {
          continue;
        }
        collected.push(event);
        if (collected.length >= limit) {
          break;
        }
      }
      if (collected.length >= limit) {
        break;
      }
      path = normalizeNextLink(doc.links?.next, this.apiBase);
    }

    return collected
      .sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp))
      .slice(0, limit);
  }

  async getSnapshot(query: SnapshotQuery): Promise<SnapshotResult> {
    const device = await this.getDevice(query.deviceId);
    if (!device) {
      return { ok: false, code: "NOT_FOUND", message: `Unknown device_id: ${query.deviceId}` };
    }

    const configurations = asAttributeRecord(device.configurations);
    if (isE2eEncrypted(configurations)) {
      return {
        ok: false,
        code: "E2EE_REFUSED",
        message:
          "This camera has end-to-end encryption enabled. Readable snapshots are not available.",
      };
    }

    if (device.kind !== "camera") {
      return {
        ok: false,
        code: "MEDIA_NOT_FOUND",
        message: `Device ${query.deviceId} is not a camera with snapshot media.`,
      };
    }

    const withinMinutes = query.withinMinutes ?? 15;
    const end = Date.now();
    const start = end - withinMinutes * 60_000;
    const body: Record<string, unknown> = {
      type: "latest_in_range",
      start_timestamp: start,
      end_timestamp: end,
      image_options: { format: "jpeg" },
    };
    if (query.componentId) {
      body.components = [{ component_id: query.componentId }];
    }

    const mediaPath = `/v1/devices/${encodeURIComponent(query.deviceId)}/media/image/download`;
    const response = await this.apiRequest(mediaPath, {
      method: "POST",
      redirect: "manual",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(body),
    });

    if (response.status === 303 || response.status === 302) {
      const location = response.headers.get("location");
      if (!location) {
        return {
          ok: false,
          code: "MEDIA_NOT_FOUND",
          message: "Snapshot redirect missing Location header.",
        };
      }
      // AC-SNAP-4: pre-signed URL fetch must NOT include Authorization.
      const media = await this.fetchImpl(location, { method: "GET", redirect: "follow" });
      if (!media.ok) {
        return mapMediaFailure(media.status, await readErrorCode(media));
      }
      const bytes = Buffer.from(await media.arrayBuffer());
      return {
        ok: true,
        jpegBase64: bytes.toString("base64"),
        mimeType: "image/jpeg",
        caption: snapshotCaption(device.name, withinMinutes, query.componentId),
      };
    }

    if (!response.ok) {
      return mapMediaFailure(response.status, await readErrorCode(response));
    }

    // Some environments may return the image body directly.
    const contentType = response.headers.get("content-type") ?? "";
    if (contentType.includes("image/jpeg") || contentType.includes("octet-stream")) {
      const bytes = Buffer.from(await response.arrayBuffer());
      return {
        ok: true,
        jpegBase64: bytes.toString("base64"),
        mimeType: "image/jpeg",
        caption: snapshotCaption(device.name, withinMinutes, query.componentId),
      };
    }

    return {
      ok: false,
      code: "MEDIA_NOT_FOUND",
      message: `Unexpected snapshot response (HTTP ${response.status}, content-type ${contentType || "unknown"}).`,
    };
  }

  private async apiJson(path: string): Promise<JsonApiDoc> {
    const response = await this.apiRequest(path, {
      method: "GET",
      headers: { Accept: "application/vnd.api+json, application/json" },
    });
    if (!response.ok) {
      throw await httpErrorFrom(response, `GET ${path.split("?")[0]}`);
    }
    return (await response.json()) as JsonApiDoc;
  }

  private async apiRequest(path: string, init: RequestInit, retried = false): Promise<Response> {
    const url =
      path.startsWith("http://") || path.startsWith("https://") ? path : `${this.apiBase}${path}`;
    const token = await this.auth.getAccessToken(false);
    const headers = new Headers(init.headers);
    headers.set("Authorization", `Bearer ${token}`);

    const response = await this.fetchImpl(url, { ...init, headers });

    if (response.status === 401 && this.canRefresh && !retried) {
      await this.auth.getAccessToken(true);
      return this.apiRequest(path, init, true);
    }

    return response;
  }
}

export function buildAuth(
  config: AppConfig,
  options?: {
    fetchImpl?: typeof fetch;
    oauthTokenUrl?: string;
    now?: () => number;
  },
): { auth: AccessTokenProvider; canRefresh: boolean } {
  const fileToken = readTokenFile(config.tokenFile)?.refresh_token;
  const refreshToken = fileToken ?? config.refreshToken;
  const hasRefreshSet = Boolean(refreshToken && config.clientId && config.clientSecret);

  if (hasRefreshSet && refreshToken && config.clientId && config.clientSecret) {
    return {
      auth: new OAuthClient({
        credentials: {
          refreshToken,
          clientId: config.clientId,
          clientSecret: config.clientSecret,
        },
        tokenFile: config.tokenFile,
        tokenUrl: options?.oauthTokenUrl ?? DEFAULT_OAUTH_TOKEN_URL,
        ...(options?.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
        ...(options?.now ? { now: options.now } : {}),
        ...(config.accessToken ? { initialAccessToken: config.accessToken } : {}),
      }),
      canRefresh: true,
    };
  }

  if (config.accessToken) {
    return { auth: new StaticAccessTokenAuth(config.accessToken), canRefresh: false };
  }

  throw new Error(
    "Missing Ring credentials. Set RING_ACCESS_TOKEN, or RING_REFRESH_TOKEN + RING_CLIENT_ID + RING_CLIENT_SECRET, or enable RING_MOCK_MODE=1.",
  );
}

function asResourceArray(data: JsonApiDoc["data"]): JsonApiResource[] {
  if (!data) {
    return [];
  }
  return Array.isArray(data) ? data : [data];
}

function asSingleResource(data: JsonApiDoc["data"]): JsonApiResource | null {
  if (!data) {
    return null;
  }
  return Array.isArray(data) ? (data[0] ?? null) : data;
}

function findIncluded(
  included: JsonApiResource[] | undefined,
  type: string,
  id: string,
): JsonApiResource | undefined {
  return included?.find((item) => item.type === type && item.id === id);
}

function resolveIncluded(
  device: JsonApiResource,
  included: JsonApiResource[] | undefined,
  relName: string,
  fallbackType: string,
): JsonApiResource | undefined {
  const data = device.relationships?.[relName]?.data;
  const refs = Array.isArray(data) ? data : data ? [data] : [];
  for (const ref of refs) {
    const match = included?.find((item) => item.type === ref.type && item.id === ref.id);
    if (match) {
      return match;
    }
  }
  return findIncluded(included, fallbackType, device.id);
}

function settledAttributes(
  result: PromiseSettledResult<JsonApiDoc>,
): Record<string, unknown> | null {
  if (result.status !== "fulfilled") {
    return null;
  }
  const resource = asSingleResource(result.value.data);
  return resource?.attributes ?? null;
}

function mapEvent(resource: JsonApiResource): RingEvent {
  const attributes = resource.attributes ?? {};
  const deviceId = String(attributes.device_id ?? "");
  const eventType = String(attributes.event_type ?? attributes.type ?? "");
  return {
    id: resource.id,
    deviceId,
    eventType,
    timestamp: eventTimestamp(attributes),
    raw: resource,
  };
}

function eventTimestamp(attributes: Record<string, unknown>): string {
  if (typeof attributes.timestamp === "string" && attributes.timestamp) {
    return attributes.timestamp;
  }
  if (attributes.start != null) {
    const numeric = Number(attributes.start);
    if (Number.isFinite(numeric)) {
      return new Date(numeric).toISOString();
    }
    return String(attributes.start);
  }
  return "";
}

function normalizeNextLink(next: string | null | undefined, apiBase: string): string | null {
  if (!next) {
    return null;
  }
  if (next.startsWith("http://") || next.startsWith("https://")) {
    const url = new URL(next);
    const base = new URL(apiBase);
    if (url.origin === base.origin) {
      return `${url.pathname}${url.search}`;
    }
    return next;
  }
  return next.startsWith("/") ? next : `/${next}`;
}

function snapshotCaption(name: string, withinMinutes: number, componentId?: string): string {
  const parts = [`Latest snapshot for ${name}`];
  if (componentId) {
    parts.push(`(component ${componentId})`);
  }
  parts.push(`within ${withinMinutes} minutes.`);
  return parts.join(" ");
}

async function readErrorCode(response: Response): Promise<string | undefined> {
  try {
    const doc = (await response.clone().json()) as JsonApiDoc;
    return doc.errors?.[0]?.code;
  } catch {
    return undefined;
  }
}

function mapMediaFailure(status: number, code: string | undefined): SnapshotResult {
  if (code === "TIME_RANGE_NOT_AUTHORIZED" || status === 403) {
    return {
      ok: false,
      code: "TIME_RANGE_NOT_AUTHORIZED",
      message:
        "Requested time window starts before the token consent boundary (TIME_RANGE_NOT_AUTHORIZED). Use a shorter window ending now.",
    };
  }
  if (code === "MEDIA_NOT_FOUND" || status === 416 || status === 404) {
    return {
      ok: false,
      code: "MEDIA_NOT_FOUND",
      message:
        "No recorded still exists in the requested window (MEDIA_NOT_FOUND). Try a wider window, or check ring_get_event_history.",
    };
  }
  return {
    ok: false,
    code: "MEDIA_NOT_FOUND",
    message: `Snapshot download failed (HTTP ${status}${code ? ` ${code}` : ""}).`,
  };
}

async function httpErrorFrom(response: Response, what: string): Promise<RingHttpError> {
  let code: string | undefined;
  let detail = "";
  try {
    const doc = (await response.clone().json()) as JsonApiDoc;
    const first = doc.errors?.[0];
    code = first?.code;
    detail = first?.detail ?? first?.title ?? "";
  } catch {
    try {
      detail = (await response.text()).slice(0, 120);
    } catch {
      detail = "";
    }
  }
  const suffix = code ? `: ${code}` : `: HTTP ${response.status}`;
  const message = detail ? `${what}${suffix} ${detail}`.trim() : `${what}${suffix}`;
  return new RingHttpError(message, response.status, code);
}
