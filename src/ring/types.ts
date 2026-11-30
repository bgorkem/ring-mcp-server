export type DeviceKind = "camera" | "contact_sensor" | "flood_freeze_sensor" | "sensor" | "other";

export type RingDeviceSummary = {
  id: string;
  name: string;
  kind: DeviceKind;
  online: boolean;
  e2eEncrypted: boolean;
};

export type RingDeviceDetails = {
  id: string;
  name: string;
  kind: DeviceKind;
  status: unknown;
  capabilities: unknown;
  configurations: unknown;
};

export type RingEvent = {
  id: string;
  deviceId: string;
  eventType: string;
  timestamp: string;
  raw: unknown;
};

export type SnapshotResult =
  | { ok: true; jpegBase64: string; mimeType: "image/jpeg"; caption: string }
  | {
      ok: false;
      code: "MEDIA_NOT_FOUND" | "TIME_RANGE_NOT_AUTHORIZED" | "E2EE_REFUSED" | "NOT_FOUND";
      message: string;
    };

export type EventHistoryQuery = {
  deviceId: string;
  eventTypes?: string[];
  limit?: number;
};

export type SnapshotQuery = {
  deviceId: string;
  withinMinutes?: number;
  componentId?: string;
};

export interface RingClient {
  listDevices(): Promise<RingDeviceSummary[]>;
  getDevice(deviceId: string): Promise<RingDeviceDetails | null>;
  getEventHistory(query: EventHistoryQuery): Promise<RingEvent[]>;
  getSnapshot(query: SnapshotQuery): Promise<SnapshotResult>;
}
