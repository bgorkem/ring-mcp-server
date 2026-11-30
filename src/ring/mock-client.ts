import devicesFixture from "../fixtures/devices.json" with { type: "json" };
import eventsPage1 from "../fixtures/events-page1.json" with { type: "json" };
import eventsPage2 from "../fixtures/events-page2.json" with { type: "json" };
import { TINY_JPEG_BASE64 } from "../fixtures/snapshot.js";
import type {
  DeviceKind,
  EventHistoryQuery,
  RingClient,
  RingDeviceDetails,
  RingDeviceSummary,
  RingEvent,
  SnapshotQuery,
  SnapshotResult,
} from "./types.js";

type JsonApiResource = {
  type: string;
  id: string;
  attributes?: Record<string, unknown>;
};

type DevicesDoc = {
  data: JsonApiResource[];
  included: JsonApiResource[];
};

type EventsDoc = {
  data: JsonApiResource[];
  links?: { next?: string };
};

const devicesDoc = devicesFixture as DevicesDoc;
const page1 = eventsPage1 as EventsDoc;
const page2 = eventsPage2 as EventsDoc;

/** Fixture pages keyed by the JSON:API path (including links.next targets). */
const HISTORY_PAGES: Record<string, EventsDoc> = {
  "/v1/history/devices/camera-front-door/events": page1,
  "/v1/history/devices/camera-front-door/events?page=2": page2,
};

function includedById(type: string, id: string): JsonApiResource | undefined {
  return devicesDoc.included.find((item) => item.type === type && item.id === id);
}

function deriveKind(capabilities: Record<string, unknown> | undefined): DeviceKind {
  if (!capabilities) {
    return "other";
  }
  if ("video_streaming" in capabilities || "snapshot" in capabilities) {
    return "camera";
  }
  if ("contact_sensor" in capabilities) {
    return "contact_sensor";
  }
  if ("flood_freeze_sensor" in capabilities) {
    return "flood_freeze_sensor";
  }
  if ("sensor" in capabilities) {
    return "sensor";
  }
  return "other";
}

function isE2eEncrypted(configurations: Record<string, unknown> | undefined): boolean {
  const encryption = configurations?.e2e_encryption;
  if (!encryption || typeof encryption !== "object") {
    return false;
  }
  return (encryption as { enabled?: boolean }).enabled === true;
}

function mapEvent(resource: JsonApiResource): RingEvent {
  const attributes = resource.attributes ?? {};
  return {
    id: resource.id,
    deviceId: String(attributes.device_id ?? ""),
    eventType: String(attributes.event_type ?? ""),
    timestamp: String(attributes.timestamp ?? ""),
    raw: resource,
  };
}

function historyStartPath(deviceId: string): string {
  return `/v1/history/devices/${deviceId}/events`;
}

/**
 * Fixture-backed Ring client. Never performs network I/O.
 * Used when RING_MOCK_MODE is enabled.
 */
export class MockRingClient implements RingClient {
  /** History page paths fetched during getEventHistory (for AC-HIST-3). */
  historyPagesFetched: string[] = [];

  /**
   * Increments only when the mock media download endpoint would be called.
   * E2EE refusal must leave this at 0 (AC-SNAP-2).
   */
  mediaDownloadCalls = 0;

  resetInstrumentation(): void {
    this.historyPagesFetched = [];
    this.mediaDownloadCalls = 0;
  }

  async listDevices(): Promise<RingDeviceSummary[]> {
    return devicesDoc.data.map((device) => {
      const capabilities = includedById("capabilities", device.id)?.attributes;
      const configurations = includedById("configurations", device.id)?.attributes;
      const status = includedById("status", device.id)?.attributes;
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
    const device = devicesDoc.data.find((item) => item.id === deviceId);
    if (!device) {
      return null;
    }
    const capabilities = includedById("capabilities", deviceId)?.attributes ?? null;
    const configurations = includedById("configurations", deviceId)?.attributes ?? null;
    const status = includedById("status", deviceId)?.attributes ?? null;
    return {
      id: device.id,
      name: String(device.attributes?.name ?? device.id),
      kind: deriveKind(capabilities ?? undefined),
      status,
      capabilities,
      configurations,
    };
  }

  async getEventHistory(query: EventHistoryQuery): Promise<RingEvent[]> {
    const limit = Math.min(Math.max(query.limit ?? 20, 1), 200);
    const collected: RingEvent[] = [];
    let path: string | null = historyStartPath(query.deviceId);

    while (path && collected.length < limit) {
      this.historyPagesFetched.push(path);
      const page: EventsDoc | undefined = HISTORY_PAGES[path];

      if (!page) {
        break;
      }

      for (const resource of page.data) {
        const event = mapEvent(resource);
        if (event.deviceId !== query.deviceId) {
          continue;
        }
        if (query.eventTypes && query.eventTypes.length > 0) {
          if (!query.eventTypes.includes(event.eventType)) {
            continue;
          }
        }
        collected.push(event);
        if (collected.length >= limit) {
          break;
        }
      }

      if (collected.length >= limit) {
        break;
      }
      path = page.links?.next ?? null;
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

    const configurations =
      device.configurations && typeof device.configurations === "object"
        ? (device.configurations as Record<string, unknown>)
        : undefined;

    // Refuse before any media endpoint call (AC-SNAP-2).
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

    // Dedicated fixture devices for AC-SNAP-3 (tool schema keeps within_minutes in 1..1440).
    if (query.deviceId === "camera-no-media") {
      this.mediaDownloadCalls += 1;
      return {
        ok: false,
        code: "MEDIA_NOT_FOUND",
        message:
          "No recorded still exists in the requested window (MEDIA_NOT_FOUND). Try a wider window, or check ring_get_event_history.",
      };
    }
    if (query.deviceId === "camera-pre-consent") {
      this.mediaDownloadCalls += 1;
      return {
        ok: false,
        code: "TIME_RANGE_NOT_AUTHORIZED",
        message:
          "Requested time window starts before the token consent boundary (TIME_RANGE_NOT_AUTHORIZED). Use a shorter window ending now.",
      };
    }

    this.mediaDownloadCalls += 1;

    const withinMinutes = query.withinMinutes ?? 15;
    const captionParts = [`Latest snapshot for ${device.name}`];
    if (query.componentId) {
      captionParts.push(`(component ${query.componentId})`);
    }
    captionParts.push(`within ${withinMinutes} minutes.`);

    return {
      ok: true,
      jpegBase64: TINY_JPEG_BASE64,
      mimeType: "image/jpeg",
      caption: captionParts.join(" "),
    };
  }
}
