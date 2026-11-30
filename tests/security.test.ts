import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = resolve(import.meta.dirname, "..");
const GITIGNORE = readFileSync(resolve(ROOT, ".gitignore"), "utf8");

function trackedFiles(): string[] {
  const output = execFileSync("git", ["ls-files"], { cwd: ROOT, encoding: "utf8" });
  return output
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
}

describe("AC-SEC-1", () => {
  it("keeps .env and the token file out of the git index", () => {
    const tracked = trackedFiles();
    const forbidden = tracked.filter(
      (path) =>
        path === ".env" ||
        path === ".ring-token.json" ||
        (/^\.env\./.test(path) && path !== ".env.example"),
    );
    expect(forbidden).toEqual([]);
  });

  it("requires .gitignore entries for secrets and the token file", () => {
    const lines = GITIGNORE.split("\n").map((line) => line.trim());
    expect(lines).toContain(".env");
    expect(lines).toContain(".env.*");
    expect(lines).toContain("!.env.example");
    expect(lines).toContain(".ring-token.json");
  });
});

describe("AC-CI-1", () => {
  it("workflow runs install, lint, typecheck, and test on Node 22 without secrets", () => {
    const workflow = readFileSync(resolve(ROOT, ".github/workflows/ci.yml"), "utf8");
    expect(workflow).toMatch(/node-version:\s*["']?22["']?/);
    expect(workflow).toContain("npm ci");
    expect(workflow).toContain("npm run lint");
    expect(workflow).toContain("npm run typecheck");
    expect(workflow).toContain("npm test");
    expect(workflow).not.toMatch(/RING_ACCESS_TOKEN|RING_REFRESH_TOKEN|RING_CLIENT_SECRET/);
    expect(workflow).not.toMatch(/secrets\./);
  });
});

describe("AC-SEC-2 (annotations)", () => {
  it("READ_ONLY_ANNOTATIONS include readOnlyHint and related hints", async () => {
    const { READ_ONLY_ANNOTATIONS } = await import("../src/tools/annotations.js");
    expect(READ_ONLY_ANNOTATIONS.readOnlyHint).toBe(true);
    expect(READ_ONLY_ANNOTATIONS.destructiveHint).toBe(false);
    expect(READ_ONLY_ANNOTATIONS.idempotentHint).toBe(true);
  });
});
