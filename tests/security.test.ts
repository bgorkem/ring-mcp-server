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

describe("AC-DOC-1", () => {
  const readme = readFileSync(resolve(ROOT, "README.md"), "utf8");

  it("README covers required sections and mcp.json examples", () => {
    expect(readme).toMatch(/^#\s+ring-mcp-server/m);
    expect(readme).toMatch(/##\s+Requirements/i);
    expect(readme).toMatch(/##\s+Install \/ build \/ test/i);
    expect(readme).toMatch(/##\s+Mock mode/i);
    expect(readme).toMatch(/##\s+Auth/i);
    expect(readme).toMatch(/##\s+Privacy/i);
    expect(readme).toMatch(/##\s+Licence/i);

    expect(readme.toLowerCase()).toContain("read-only");
    expect(readme).toMatch(/Node\.js\s+\*?\*?22/i);
    expect(readme).toContain("RING_MOCK_MODE");
    expect(readme).toContain("RING_ACCESS_TOKEN");
    expect(readme).toContain("RING_REFRESH_TOKEN");
    expect(readme).toContain("RING_CLIENT_ID");
    expect(readme).toContain("RING_CLIENT_SECRET");
    expect(readme.toLowerCase()).toMatch(
      /refresh-token rotation|refresh token rotation|each refresh invalidates/i,
    );
    expect(readme).toContain(".ring-token.json");
    expect(readme.toLowerCase()).toContain("facial recognition");
    expect(readme.toLowerCase()).toContain("consent");
    expect(readme).toContain("https://developer.amazon.com/docs/ring/api-documentation.html");

    // Live + mock mcp.json stdio shapes (SPEC.md AC-DOC-1).
    expect(readme).toContain('"mcpServers"');
    expect(readme).toContain('"command": "node"');
    expect(readme).toContain('"args": ["dist/index.js"]');
    expect(readme).toMatch(/"RING_MOCK_MODE"\s*:\s*"1"/);
    expect(readme).toMatch(/"RING_ACCESS_TOKEN"\s*:\s*"<token>"/);
  });

  it("package is MIT 0.1.0 and LICENSE is present", () => {
    const pkg = JSON.parse(readFileSync(resolve(ROOT, "package.json"), "utf8")) as {
      version: string;
      license: string;
    };
    expect(pkg.version).toBe("0.1.0");
    expect(pkg.license).toBe("MIT");
    const license = readFileSync(resolve(ROOT, "LICENSE"), "utf8");
    expect(license).toMatch(/MIT License/);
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
