# Template Server

[中文](./README.md)

`vscode-extension-server-template` is a VSCode/Cursor extension starter with an embedded Node worker.

## Template reset (required reading)

When renaming the extension, changing the default port, command/config section ID, or `publisher`, **use `reset-template`. Do not hand-edit names across the repo.**  
Manual search-and-replace often misses `src/`, `examples/`, or docs, and can corrupt values when one string is a substring of another.

```bash
# Interactive (recommended; prints uniqueness warnings)
npm run reset-template

# CLI mode
npm run reset-template -- \
  --name vscode-extension-server-template \
  --display-name "Template Server" \
  --publisher local \
  --command-prefix nodeServerExtension \
  --port 3610
```

Notes:

- **Package name and display name must not be substrings of each other**
- **`commandPrefix` is the full section ID** (e.g. `nodeServerExtension`); nothing is auto-appended
- Keep **`commandPrefix` unique** on the machine to avoid clashes with other extensions
- **Port** is synced into config and docs; **`publisher` is written to `package.json` only**
- Omitted CLI flags keep the current `package.json` values
- Re-run `npm run compile` after reset, then verify commands/port in the Extension Development Host

## Features

- Starts a local Node service when extension activates
- Includes one base endpoint: `GET /api/health`
- Supports restart / probe-check / open-log commands
- Reuses one service instance across multiple editor windows

## Configuration

- `nodeServerExtension.port`: extension setting for service port (default `3510`)
- Optional environment variables:
  - `VSCE_SERVER_LOG_LEVEL`: `info` / `warn` / `error`
  - `VSCE_SERVER_STARTUP_TIMEOUT_MS`
  - `VSCE_SERVER_STARTUP_INTERVAL_MS`

## Development

```bash
npm install
npm run lint
npm run format:check
npm run test:run
npm run compile
```

## Quick Validation

```bash
npm run lint
npm run format:check
npm run test:run
npm run compile
npm run example:health
```

## Scripts

- `npm run reset-template`: reset name / displayName / publisher / commandPrefix / port (prefer this over manual edits)
- `npm run example:health`: run minimal health check example
- `npm run package:vsix`: package extension
- `npm run changeset`: create release change records
- `npm run commit`: interactive commit with Commitizen + cz-git

## Testing

Vitest includes baseline cases:

- `/api/health` returns 200
- error middleware fallback returns 500 payload

## Add New Route

1. Create a new route file under `src/server/routes`
2. Register it in `src/server/routes/index.ts`
3. Keep health check endpoint unchanged for extension-side readiness checks
