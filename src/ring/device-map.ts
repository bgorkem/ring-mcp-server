import type { DeviceKind } from "./types.js";

/**
 * Derive a device kind from Partner API capabilities.
 * Unsupported capabilities are null (not absent). Accept fixture keys and live API keys.
 */
export function deriveKind(capabilities: Record<string, unknown> | undefined | null): DeviceKind {
  if (!capabilities) {
    return "other";
  }
  if ("video" in capabilities || "video_streaming" in capabilities || "snapshot" in capabilities) {
    return "camera";
  }
  if ("contact_detection" in capabilities || "contact_sensor" in capabilities) {
    return "contact_sensor";
  }
  if (
    "flood_detection" in capabilities ||
    "freeze_detection" in capabilities ||
    "flood_freeze_sensor" in capabilities
  ) {
    return "flood_freeze_sensor";
  }
  if (
    "sensor" in capabilities ||
    "battery_status" in capabilities ||
    "tamper_detection" in capabilities
  ) {
    return "sensor";
  }
  return "other";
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
