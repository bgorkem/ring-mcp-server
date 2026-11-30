import type { AppConfig } from "../config.js";
import { HttpRingClient } from "./http-client.js";
import { MockRingClient } from "./mock-client.js";
import type { RingClient } from "./types.js";

/**
 * Build the Ring client for the current config.
 * Mock fixtures when RING_MOCK_MODE is on; otherwise the live HTTP client (M3).
 */
export function createRingClient(config: AppConfig): RingClient {
  if (config.mockMode) {
    return new MockRingClient();
  }

  return new HttpRingClient({ config });
}
