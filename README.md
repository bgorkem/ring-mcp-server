# ring-mcp-server

A read-only MCP server for the [Ring Partner API](https://developer.amazon.com/docs/ring/api-documentation.html). Agents can list shared Ring devices, read event history, and fetch the latest recorded camera snapshot. Nothing in this server changes device settings, starts a live stream, or tries to identify people in images.

It is written in TypeScript with the official [`@modelcontextprotocol/sdk`](https://www.npmjs.com/package/@modelcontextprotocol/sdk). Authentication uses an OAuth refresh token from Ring account linking (or a short-lived access token). Tests run in mock mode, and CI installs, lints, typechecks, and tests with no Ring credentials.

See [SPEC.md](SPEC.md) for tools, acceptance criteria, and milestones.

## Requirements

- Node.js 22+

## Install / build / test

```bash
npm install
npm run build
npm run lint
npm run typecheck
npm test
```

## Mock mode (no credentials)

```bash
RING_MOCK_MODE=1 npm start
# or during development:
RING_MOCK_MODE=1 npm run dev
```

Example Cursor `mcp.json` for mock mode:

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

## Auth (live — later milestones)

Tokens come only from the environment or an untracked token file (`.ring-token.json`). Never commit secrets. See `.env.example`.

Playground-style access token:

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

## Privacy

- Event history is consent-bounded (Ring enforces this server-side).
- No facial recognition or people identification.
- Encrypted (E2EE / TAKE) cameras never return readable media.

## Licence

MIT
