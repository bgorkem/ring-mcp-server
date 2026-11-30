import { readFileSync, writeFileSync } from "node:fs";

export type TokenFileContents = {
  refresh_token: string;
  updated_at: string;
};

/**
 * Read a previously rotated refresh token from an untracked local file.
 * Missing file (ENOENT) and malformed JSON return undefined.
 * Other filesystem errors (EACCES, EISDIR, …) are rethrown with a clear message.
 */
export function readTokenFile(path: string): TokenFileContents | undefined {
  let raw: string;
  try {
    raw = readFileSync(path, "utf8");
  } catch (error: unknown) {
    const code =
      error && typeof error === "object" && "code" in error
        ? String((error as { code: unknown }).code)
        : undefined;
    if (code === "ENOENT") {
      return undefined;
    }
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(
      `Unable to read Ring token file at ${path}${code ? ` (${code})` : ""}: ${detail}`,
      { cause: error },
    );
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return undefined;
  }

  if (!parsed || typeof parsed !== "object") {
    return undefined;
  }
  const refresh = (parsed as { refresh_token?: unknown }).refresh_token;
  if (typeof refresh !== "string" || refresh.trim() === "") {
    return undefined;
  }
  const updatedAt = (parsed as { updated_at?: unknown }).updated_at;
  return {
    refresh_token: refresh.trim(),
    updated_at: typeof updatedAt === "string" ? updatedAt : new Date(0).toISOString(),
  };
}

/** Persist a rotated refresh token. The path must stay gitignored. */
export function writeTokenFile(path: string, refreshToken: string, now = new Date()): void {
  const payload: TokenFileContents = {
    refresh_token: refreshToken,
    updated_at: now.toISOString(),
  };
  writeFileSync(path, `${JSON.stringify(payload, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
}
