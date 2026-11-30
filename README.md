# ring-mcp-server

A read-only MCP server for the [Ring Partner API](https://developer.amazon.com/docs/ring/api-documentation.html). Agents can list shared Ring devices, read event history, and fetch the latest recorded camera snapshot. Nothing in this server changes device settings, starts a live stream, or tries to identify people in images.

It is written in TypeScript with the official [`@modelcontextprotocol/sdk`](https://www.npmjs.com/package/@modelcontextprotocol/sdk). Authentication uses an OAuth refresh token from Ring account linking (or a short-lived access token). Tests run in mock mode, and CI installs, lints, typechecks, and tests with no Ring credentials.

**Status: pre-implementation.** This repository is built autonomously by Grok Build agents from [SPEC.md](SPEC.md).

## Goals

- Read-only tools: list devices, event history, and the latest snapshot.
- Official MCP TypeScript SDK, with OAuth refresh-token auth via account linking.
- Mock mode as the first milestone, so tests need no live account.
- CI on pull requests and `main`, with one acceptance test per goal.
- A human-only final milestone for live credentials. Agents never receive real tokens.

See [SPEC.md](SPEC.md) for tools, acceptance criteria, and milestones.
