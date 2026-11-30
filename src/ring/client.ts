import type { AppConfig } from "../config.js";
import { MockRingClient } from "./mock-client.js";
import type { RingClient } from "./types.js";

/**
 * Build the Ring client for the current config.
 * Live HTTP client arrives in M3; mock mode is required for M1.
 */
export function createRingClient(config: AppConfig): RingClient {
  if (config.mockMode) {
    return new MockRingClient();
  }

  throw new Error(
    "Live Ring HTTP client is not implemented yet (milestone M3). Run with RING_MOCK_MODE=1.",
  );
}
