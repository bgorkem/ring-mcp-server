import type { ToolAnnotations } from "@modelcontextprotocol/sdk/types.js";

/** All Ring tools are read-only; never mutate device state. */
export const READ_ONLY_ANNOTATIONS = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: true,
} as const satisfies ToolAnnotations;
