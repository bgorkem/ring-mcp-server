# ring-mcp-server

A **read-only** MCP (Model Context Protocol) server for the [Ring Partner API](https://developer.amazon.com/docs/ring/api-documentation.html). Agents can list shared Ring devices, read event history, and fetch the latest recorded camera snapshot over **stdio**.

Nothing in this server changes device settings, starts a live stream, arms devices, or tries to identify people in images. Facial recognition is out of scope and forbidden by Ring Appstore policy.

Built with Node.js 22, strict TypeScript, and the official [`@modelcontextprotocol/sdk`](https://www.npmjs.com/package/@modelcontextprotocol/sdk). See [SPEC.md](SPEC.md) for tools, acceptance criteria, and milestones.

## Requirements

- Node.js **22+** (`engines.node` >= 22)

## Install / build / test

```bash
npm install
npm run build
npm run lint
npm run typecheck
npm test
```

Tests and CI use mock mode only. No Ring account or secrets are required.

## Mock mode

With `RING_MOCK_MODE=1` (or `true`), the server serves fixtures and never calls `api.amazonvision.com` or `oauth.ring.com`.

```bash
RING_MOCK_MODE=1 npm start
# or during development:
RING_MOCK_MODE=1 npm run dev
```

### Cursor `mcp.json` (mock)

Project `.cursor/mcp.json` or Cursor MCP settings — no secrets:

```json
{
  "mcpServers": {
    "ring": {
      "command": "node",
      "args": ["dist/index.js"],
      "env": {
        "RING_MOCK_MODE": "1"
      }
    }
  }
}
```

Build first (`npm run build`) so `dist/index.js` exists, or point `args` at a local `tsx`/`npm run` wrapper if you prefer.

## Auth

Tokens come only from the environment or an untracked token file. Never commit secrets. Variable names (no values) are listed in [`.env.example`](.env.example).

Choose **one** of:

### 1. Playground / short-lived access token

Set `RING_ACCESS_TOKEN`. Ring Developer Playground tokens last about **30 minutes**. Suitable for quick live checks (M5 is human-only).

### 2. Refresh-token set (account linking)

Set all three:

- `RING_REFRESH_TOKEN`
- `RING_CLIENT_ID`
- `RING_CLIENT_SECRET`

The server exchanges them at `https://oauth.ring.com/oauth/token` with `grant_type=refresh_token` (form-urlencoded). Access tokens last about **4 hours**; refresh tokens about **30 days**.

**Do not** put a refresh token in `Authorization: Bearer` — that returns `401`. The server refreshes proactively before expiry and retries once on `401`.

### Refresh-token rotation

Official Ring release notes: **each refresh invalidates the previous refresh token.** When the token response includes a new `refresh_token`, this server writes it to a local untracked file (default `.ring-token.json`, listed in `.gitignore`). On the next start it prefers that file over `RING_REFRESH_TOKEN` in the environment.

Optional override:

```bash
RING_TOKEN_FILE=/path/to/your-token-file.json
```

Never write tokens into the git tree. Keep `.ring-token.json` (or your custom path) out of version control.

### Cursor `mcp.json` (live — access token)

```json
{
  "mcpServers": {
    "ring": {
      "command": "node",
      "args": ["dist/index.js"],
      "env": {
        "RING_ACCESS_TOKEN": "<token>"
      }
    }
  }
}
```

### Cursor `mcp.json` (live — refresh-token set)

```json
{
  "mcpServers": {
    "ring": {
      "command": "node",
      "args": ["dist/index.js"],
      "env": {
        "RING_REFRESH_TOKEN": "<refresh-token>",
        "RING_CLIENT_ID": "<client-id>",
        "RING_CLIENT_SECRET": "<client-secret>"
      }
    }
  }
}
```

After the first successful refresh, a rotated token is persisted under `.ring-token.json` in the process working directory (or `RING_TOKEN_FILE`). You can leave the original env refresh token in place; the file wins when present.

Outside mock mode, startup fails fast if neither an access token nor a complete refresh set is present.

## Privacy

- Event history is **consent-bounded**: Ring only returns events after the user granted the app consent (enforced server-side).
- **No facial recognition** or people identification in snapshots or elsewhere.
- Encrypted cameras (E2EE / TAKE): encryption status is reported; readable media is never requested or returned for encrypted devices.

## CI

GitHub Actions (`.github/workflows/ci.yml`) runs on pull requests and `main`: Node 22, `npm ci`, then `lint`, `typecheck`, and `test`. No Ring secrets in the workflow. CI passes without credentials via mock mode.

## Release

Package version is **0.1.0** (MIT). This milestone is release-ready for a local / git tag; **do not publish to npm** unless the maintainer asks.

Tagging `v0.1.0` (and optionally creating a GitHub Release from that tag) is a maintainer step — for example:

```bash
git tag -a v0.1.0 -m "v0.1.0"
git push origin v0.1.0
```

## Licence

MIT — see [LICENSE](LICENSE).

## References

- [Ring Partner API documentation](https://developer.amazon.com/docs/ring/api-documentation.html) (official)
- [Ring Developers Playground](https://developer.amazon.com/ring/console/playground)
- [Ring Appstore API release notes](https://developer.amazon.com/docs/ring/release-notes.html)
- [SPEC.md](SPEC.md) — tools, acceptance criteria, milestones
