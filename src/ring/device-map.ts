import type { DeviceKind } from "./types.js";

/**
 * Derive a device kind from Partner API capabilities.
 * Live responses keep unsupported capabilities as keys whose value is null, false,
 * or `{ supported: false }` — key presence alone is not support. Fixture keys stay valid
 * when their value is a non-null object.
 */
export function deriveKind(capabilities: Record<string, unknown> | undefined | null): DeviceKind {
  if (!capabilities) {
    return "other";
  }
  if (hasSupportedCapability(capabilities, ["video", "video_streaming", "snapshot"])) {
    return "camera";
  }
  if (hasSupportedCapability(capabilities, ["contact_detection", "contact_sensor"])) {
    return "contact_sensor";
  }
  if (
    hasSupportedCapability(capabilities, [
      "flood_detection",
      "freeze_detection",
      "flood_freeze_sensor",
    ])
  ) {
    return "flood_freeze_sensor";
  }
  if (hasSupportedCapability(capabilities, ["sensor", "battery_status", "tamper_detection"])) {
    return "sensor";
  }
  return "other";
}

/** A capability counts only when the value says the device actually supports it. */
function isSupportedCapability(value: unknown): boolean {
  if (value === null || value === undefined || value === false) {
    return false;
  }
  if (typeof value === "object" && "supported" in value && value.supported === false) {
    return false;
  }
  return true;
}

function hasSupportedCapability(
  capabilities: Record<string, unknown>,
  keys: readonly string[],
): boolean {
  return keys.some((key) => key in capabilities && isSupportedCapability(capabilities[key]));
}

export function isE2eEncrypted(
  configurations: Record<string, unknown> | undefined | null,
): boolean {
  if (!configurations) {
    return false;
  }
  const encryption = configurations.e2e_encryption;
  if (!encryption || typeof encryption !== "object") {
    return false;
  }
  return (encryption as { enabled?: boolean }).enabled === true;
}

export function asAttributeRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object") {
    return null;
  }
  return value as Record<string, unknown>;
}
