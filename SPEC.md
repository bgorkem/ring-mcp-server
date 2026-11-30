# Ring MCP Server — Specification

A read-only MCP server for the [Ring Partner API](https://developer.amazon.com/docs/ring/api-documentation.html) (the API behind the Ring Appstore). The goal is a TypeScript server that AI agents can use to list shared Ring devices, read event history, and fetch the latest recorded camera snapshot.

This repo is a learning project: original TypeScript, written by Grok Build agents against the acceptance tests below. Use the official Ring docs as the source of truth. Use [inslot2525-ctrl/ring-partner-mcp](https://github.com/inslot2525-ctrl/ring-partner-mcp) as a **behavioural** reference for tool names, errors, and request shapes — do not copy that repo wholesale.

## Scope

Base URL: `https://api.amazonvision.com`. Authenticate with `Authorization: Bearer <access_token>`. Responses follow JSON:API.

| Purpose | Method and path |
|---|---|
| List devices | `GET /v1/devices` (optional `?include=status,capabilities,location,configurations`) |
| One device | `GET /v1/devices/{device_id}` |
| Status | `GET /v1/devices/{device_id}/status` |
| Capabilities | `GET /v1/devices/{device_id}/capabilities` |
| Configurations | `GET /v1/devices/{device_id}/configurations` |
| Event history | `GET /v1/history/devices/{device_id}/events` |
| Image snapshot | `POST /v1/devices/{device_id}/media/image/download` |

Official notes that the implementation must honour:

- Event history only includes events after the user granted the app consent. Ring enforces this server-side. There is no "get consent date" endpoint.
- History is device-level: no `component_id` filter.
- Pagination follows `links.next` until the requested limit is met.
- Snapshot download uses `type: "latest_in_range"` plus a time window (`start_timestamp` / `end_timestamp` in epoch milliseconds). Ring responds `303` with a pre-signed URL. Fetch that URL **without** the Ring bearer token.
- The endpoint returns an existing recorded still; it does not trigger a new capture. Images exist only when the device was recording (motion or a live session).
- Multi-camera devices (e.g. Ring Elite): pass `components: [{ component_id }]` in the snapshot body. History stays device-level.
- End-to-end encryption: configurations include `e2e_encryption.enabled` as a JSON boolean (`true` / `false`, not `"on"` / `"off"`). TAKE devices stay visible but media is unreadable. E2EE devices are not returned by the Partner API at all. Report encryption status; never request or retry media for an encrypted camera.
- Common Ring error codes to surface in plain language: `MEDIA_NOT_FOUND` (nothing recorded in the window; Playground devices often do this), `TIME_RANGE_NOT_AUTHORIZED` (window starts before the token's access / consent boundary), `401` expired or invalid token.

Playground: [Ring Developer Playground](https://developer.amazon.com/ring/console/playground). A one-click access token lasts **30 minutes**. The Playground device streams live video but does not record, so snapshot downloads often return `416 MEDIA_NOT_FOUND`.

## Authentication

Tokens come only from the environment. Never commit secrets. Never log raw tokens.

Either:

1. `RING_ACCESS_TOKEN` — Playground (or other) access token, 30 minutes in the Playground case.
2. `RING_REFRESH_TOKEN` + `RING_CLIENT_ID` + `RING_CLIENT_SECRET` — account-linking credentials. Exchange at:

   ```
   POST https://oauth.ring.com/oauth/token
   Content-Type: application/x-www-form-urlencoded

   grant_type=refresh_token&refresh_token=...&client_id=...&client_secret=...
   ```

   Access tokens last about 4 hours (`expires_in` is typically `14400`). Refresh tokens last about 30 days. **Do not put a refresh token in `Authorization: Bearer`** — that returns `401`. Refresh proactively before expiry and on `401`.

   Official release notes (22 Oct 2026): **each refresh invalidates the previous refresh token.** If the token response includes a new `refresh_token`, persist it to a local untracked file (for example `.ring-token.json`, listed in `.gitignore`) and document how to point the server at it. Never write tokens into the git tree.

Optional: `RING_API_BASE` to override the API host (used by mock mode and tests).

Startup must fail fast with a clear message if neither an access token nor a complete refresh set is present, unless `RING_MOCK_MODE` is on.

## Tools

All four tools are read-only: `readOnlyHint: true`, `destructiveHint: false`, `idempotentHint: true`. Server instructions must tell clients: event history starts at consent; encrypted cameras never return readable media; **do not attempt to identify people in snapshots** (Ring Appstore policy forbids facial recognition).

### `ring_list_devices`

No input. Returns the devices shared with the app. The device list itself does not say what a device is, and unsupported capabilities come back as `null`, not absent — derive a `kind` from capabilities (`camera`, `contact_sensor`, `flood_freeze_sensor`, `sensor`, `other` is fine). Include `id`, `name`, `kind`, `online`, and whether video is end-to-end encrypted.

**AC-LIST-1.** A vitest that starts the server in mock mode, calls `ring_list_devices`, and asserts at least one camera and one non-camera fixture, with `kind` and `e2eEncrypted` (or equivalent) populated. No real network.

### `ring_get_device`

Input: `device_id` (required). Returns status, capabilities, and configuration for that device (battery, motion zones, encryption, sensor state). Missing sub-resources (e.g. a sensor with no camera configuration) must not fail the whole call.

**AC-DEV-1.** Mock mode: a known fixture `device_id` returns status, capabilities, and configurations.
**AC-DEV-2.** Mock mode: an unknown `device_id` returns a tool error, not a crash.

### `ring_get_event_history`

Input:

- `device_id` (required)
- `event_types` (optional string array) — Ring composite filters such as `ding`, `motion`, `motion.human`, `motion.vehicle`, `on_demand`
- `limit` (optional integer, default 20, max 200)

Newest first. Follow `links.next` until `limit` is reached. If there are no accessible events, return a clear empty result, not a failure.

**AC-HIST-1.** Mock mode: default call returns events newest-first and no more than the default limit.
**AC-HIST-2.** Mock mode: `event_types: ["motion.human"]` returns only that subtype.
**AC-HIST-3.** Mock fixtures include a paginated `links.next`; a `limit` larger than the first page still returns the requested number (or all remaining) by following the next link. The mock must be able to show that a second page was requested.

### `ring_get_snapshot`

Input:

- `device_id` (required)
- `within_minutes` (optional, default 15, min 1, max 1440)
- `component_id` (optional, for multi-camera devices)

Returns the most recent recorded JPEG in that window as MCP **image** content (`type: "image"`, base64, `mimeType: "image/jpeg"`). A short text caption is fine alongside it.

Refuse cameras with `e2e_encryption.enabled === true` before calling the media API. Map `MEDIA_NOT_FOUND` and `TIME_RANGE_NOT_AUTHORIZED` to plain-language tool errors.

When following the `303` Location, do not send `Authorization`.

**AC-SNAP-1.** Mock mode: a non-encrypted camera returns MCP image content with JPEG bytes (a tiny fixture is enough).
**AC-SNAP-2.** Mock mode: an encrypted camera is refused with a clear message, and the mock media endpoint is not called.
**AC-SNAP-3.** Mock mode: empty window returns a `MEDIA_NOT_FOUND` (or equivalent) tool error; a window before consent returns `TIME_RANGE_NOT_AUTHORIZED`.
**AC-SNAP-4.** A unit test of the HTTP client asserts that the pre-signed URL fetch is made without an `Authorization` header. Use a mock `303` plus a second request to a pre-signed host.

## Security (non-negotiable)

- Read-only. No tools that change device settings, play chime audio, start or stop live streams, or arm anything.
- No facial recognition, and no helper that tries to identify people in images.
- Never forward the Ring bearer token to a pre-signed media URL.
- Secrets only via environment (or an untracked token file written by the refresh flow). `.gitignore` must include `.env`, `.env.*` (except `.env.example`), and the token file. `.env.example` lists variable names only.
- Do not print tokens in logs, test output, or CI.

**AC-SEC-1.** Tests or a small audit script fail the build if `.env` or a token file is tracked, or if `.gitignore` is missing those entries.
**AC-SEC-2.** AC-SNAP-4 plus a test that tool annotations include `readOnlyHint: true`.

## Stack

- Node.js **22** (`engines.node` >= 22)
- TypeScript, `strict` true
- Official [`@modelcontextprotocol/sdk`](https://www.npmjs.com/package/@modelcontextprotocol/sdk)
- Default transport: **stdio**. Streamable HTTP is optional and out of scope until M1–M4 are done (if added later: bind to localhost by default; require a separate `MCP_HTTP_TOKEN` to listen elsewhere)
- vitest for tests
- A lint script (`npm run lint`; ESLint or Biome — pick one and stick to it)
- `npm run typecheck` and `npm test` must be deterministic and need no Ring account
- ESM (`"type": "module"`)
- MIT licence unless Bulent says otherwise

## Mock mode (milestone 1)

When `RING_MOCK_MODE` is `1` or `true`, the server must not call `api.amazonvision.com` or `oauth.ring.com`. Serve fixtures shaped like real JSON:API Playground responses: at least one camera, one encrypted/TAKE camera, one contact sensor, paginated history, a JPEG snapshot, and the error cases in AC-SNAP-3.

`RING_API_BASE` may point the HTTP client at a local mock server in tests; either a fixture client or an in-process mock is fine. Agents should be able to complete M1–M4 with mock mode alone.

**AC-MOCK-1.** With `RING_MOCK_MODE=1` and no Ring credentials, the server starts and the four tools can be listed and called.
**AC-MOCK-2.** A test spies on network I/O (or uses an injected fetch) and fails if a real Ring/OAuth host is contacted in mock mode.

## CI

GitHub Actions on pull requests and `main`: install with Node 22, then `lint`, `typecheck`, and `test`. No secrets in the workflow. CI must pass without Ring credentials.

**AC-CI-1.** The workflow file exists and runs those three jobs/steps. A dry-reason check (the file is present and invokes the npm scripts) is enough for agents; Bulent confirms it is green on GitHub after the first PR.

## README

Must include:

- What the server does and that it is read-only
- Node 22, install, build, test, and mock-mode run
- Auth: Playground token vs refresh-token set, including refresh-token rotation
- Grok Build / Cursor `mcp.json` stdio example (project `.cursor/mcp.json` or the app MCP settings). Example shape:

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

  Also show a mock-mode config that sets `RING_MOCK_MODE` to `1` and omits secrets.
- Privacy notes (consent-bounded history, no facial recognition, encrypted cameras)
- Link to official Ring Partner API docs

**AC-DOC-1.** README contains the sections above. A test or lint step can check for the headings and the `mcp.json` example; human review still applies.

## Milestones

### M1 — Mock and scaffold

Package layout, TypeScript strict, stdio MCP server that boots, mock mode, fixtures, vitest harness, `.gitignore`, `.env.example`. Acceptance: AC-MOCK-1, AC-MOCK-2, AC-SEC-1.

### M2 — Tools against mocks

Implement the four tools on the mock client. Acceptance: AC-LIST-1, AC-DEV-1, AC-DEV-2, AC-HIST-1, AC-HIST-2, AC-HIST-3, AC-SNAP-1, AC-SNAP-2, AC-SNAP-3, AC-SEC-2.

### M3 — Auth and refresh

Real HTTP client behind the same interface as the mock. Access-token path, refresh-token exchange, proactive refresh, `401` retry, persist rotated refresh token to an untracked file, AC-SNAP-4. Unit-test the OAuth client with a mock token endpoint (no real credentials). Tests must cover: missing env fails outside mock mode; refresh uses form-urlencoded `grant_type=refresh_token`; a new `refresh_token` in the response is persisted off-repo.

### M4 — Docs, CI, release

README as specified (AC-DOC-1), GitHub Actions (AC-CI-1), licence, version `0.1.0`. A GitHub Release or just a tagged `v0.1.0` is enough — do not publish to npm unless Bulent asks.

### M5 — Live test (human only)

Bulent runs the built server with a Playground or account-linking token against real devices. Agents must not be given real credentials and must not attempt M5. If a snapshot or history call fails on a real device in a way the spec did not cover, open an issue rather than stuffing secrets into CI.

## Non-goals

- Write or control APIs: configurations, chime playback, arming, sirens, privacy-zone edits
- Live video (WHEP / RTSP) and MP4 clip download
- Webhooks, partner-app backend, account-linking UI, Ring Appstore certification
- Unofficial consumer Ring APIs or logging in with a Ring username and password
- Facial recognition or people identification
- Streamable HTTP transport (optional later)
- npm publish, hosted deployment, or wiring this server into ByteBot / a snapshot routine (a later, human-led step)

## Definition of done

M1–M4 are complete when every acceptance criterion above has an automated test (or the documented CI-file check) and those tests are green on `main` without Ring credentials. The README is accurate. No secrets are in the repo. M5 is explicitly out of scope for agents and does not block "done".

## References

- [Ring Partner API documentation](https://developer.amazon.com/docs/ring/api-documentation.html)
- [Ring Developers Playground](https://developer.amazon.com/ring/console/playground)
- [Ring Appstore API release notes](https://developer.amazon.com/docs/ring/release-notes.html) (E2EE / TAKE, refresh-token rotation, Playground)
- Behavioural reference: [inslot2525-ctrl/ring-partner-mcp](https://github.com/inslot2525-ctrl/ring-partner-mcp)
