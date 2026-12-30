# Contributing

Use Windows x64, PowerShell 7, Git, Node.js 24.16 or newer, .NET Framework 4.8, Microsoft Edge and the WebView2 Runtime. Work from a short local checkout path. Keep personal research data outside the repository.

## Build and test

```powershell
./build.ps1 -Package
npm ci --ignore-scripts
npm test
npm run test:ui
./tests/host.test.ps1
./tests/desktop.test.ps1
```

The seven headless UI suites use Playwright with an installed Edge. To use a different installation, set `RESONANCE_EDGE` to the absolute path of its `msedge.exe`. The desktop smoke test uses a temporary WebView profile and SQLite databases. The regular suites use mock clients. **Do not run live-smoke.mjs in CI**. That opt-in script contacts actual model services and can consume account quota.

## Architecture

- `Host.cs` hosts WebView2, native file pickers and the process bridge. `engine.mjs` handles line-delimited messages using the bundled Node runtime.
- `workflow.mjs` gates task execution. `rooms.mjs`, `discussion.mjs`, `modes.mjs` and `knowledge.mjs` control rounds, context and project memory.
- `adapters.mjs` launches the local CLIs. `library.mjs`, `materials.mjs`, `office.mjs` and `pdf-preview.mjs` limit file access and previews.
- `public/` is a local-only WebView UI. Keep model output and imported content untrusted. Avoid inline scripts, remote assets and automatic execution.

## Pull requests

Describe the user-visible effect and include relevant checks. Keep the first round independent, require explicit approval for task execution, and preserve old histories. Add synthetic fixtures for project isolation or export changes. Do not include credentials, application profiles, generated bundles or screenshots of private conversations. Add new runtime assets to the explicit packaging list in `build.ps1`.
