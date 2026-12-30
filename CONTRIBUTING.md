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

The headless UI suites use Playwright with an installed Edge. To use a different installation, set `RESONANCE_EDGE` to the absolute path of its `msedge.exe`. The desktop smoke test uses a temporary WebView profile and SQLite databases. The regular suites use mock clients. **Never run the live scripts in CI**. The opt-in `tests/live-three.mjs --synthetic-live` requests one synthetic round from all three clients. The older `tests/live-smoke.mjs` uses the original pair. Both can consume account quota.

## Testing API participants

Use synthetic inputs, mocked registries and disposable loopback fixtures. These checks require no live model account or production credentials. From the checkout root, run the focused tests after building and restoring test dependencies.

```powershell
node --no-warnings --test tests/provider-http.test.mjs tests/providers.test.mjs tests/provider-rooms.test.mjs
node --no-warnings tests/providers-ui.cjs
node --no-warnings tests/provider-teams-ui.cjs
```

- Keep ordinary CI independent of vendor services. Exercise successful and malformed text responses, cancellation, credential redaction, redirect rejection, address validation and tool-call rejection. Network fixtures must use synthetic data.
- Check API-only rooms and mixed teams. A room accepts one to six participants. The registry stores up to twelve API connections. Keep the three built-in CLI IDs distinct from dynamic IDs. A deleted connection must never silently resolve to another endpoint.
- Verify that API history, attachment excerpts, shared notes and member notes start off and remain independently controlled. Cover retries, re-answering an opening message, moving a conversation to a new project, and exports after provider removal. The API transport must never receive a project directory, raw file path, image or local tool.
- Test key handling with a throwaway value. Never print secrets or commit a registry, real prompt, account details, profile database or screenshot containing private endpoint metadata. Saved keys use current-user DPAPI on Windows. Keep CI fixtures separate from normal user data.

## Maintaining an upstream release

The development checkout and the running application must be separate directories. Do not add credentials to Git configuration or the working tree. The maintainer can optionally point the checkout at a previously extracted release using `git config --local resonance.installRoot "C:\Apps\Resonance"`. This local setting is never committed. It must contain the **top-level** launcher and `Resonance.install`, not a source checkout.

1. On upstream main run `./tools/ship.ps1 -SyncOnly` before editing. It fetches and fast-forwards only. Divergence requires manual reconciliation.
2. Edit, review and stage the intended files by name. Review `git diff --cached`, including screenshots. For an independent test pass use `./tools/check.ps1`. The offline flag requires a complete dependency cache and restored test dependencies.
3. Run `./tools/ship.ps1 -Message "Describe the change"`. It advances the patch number unless a new version was already prepared. Add `-Bump minor` or `-Bump major` for larger changes. The script checks for unexpected local changes, runs tests, validates the package and pushes the tested commit. It never force-pushes.
4. The read-only Windows job runs tests before packaging. A separate job with repository write permission publishes an upstream stable release only if the version is new, assets verify and main still points to the tested commit. Pull requests and forks cannot publish. Rerunning a completed release never overwrites a tag. Inspect any conflicting draft before retrying.
5. The local script waits for that commit's public tag. With an installation configured and automatic updates enabled it stages the verified **published** package for the next start. Use `./tools/ship.ps1 -Resume` after a network interruption while monitoring a successful push.

The launcher stays at the installation root and versions live under `versions/<x.y.z>`. The root marker records the original version. An atomic state file tracks the active, pending and previous versions. A new host must complete the app/engine handshake to become active. A failed trial reverts to the last working version and disables automatic updates. Rollback never rewrites user databases. Keep future schema changes backward compatible. Changes to the launcher protocol itself may require a fresh extraction.

## Architecture

- `Host.cs` hosts WebView2, native file pickers and the process bridge. `engine.mjs` handles line-delimited messages using the bundled Node runtime.
- `workflow.mjs` gates task execution. `rooms.mjs`, `discussion.mjs`, `modes.mjs` and `knowledge.mjs` control rounds, context and project memory.
- `adapters.mjs` launches the local CLIs. `library.mjs`, `materials.mjs`, `office.mjs` and `pdf-preview.mjs` limit file access and previews.
- `providers.mjs` owns the local connection registry. `ProviderVault.cs` builds into `runtime/ProviderVault.exe` and protects keys with Windows DPAPI. `provider-http.mjs` implements the four text protocols. Keep decrypted keys out of the WebView response, command line, logs and discussion history.
- `access.mjs` applies per-member permissions. For a historical reply the current policy can narrow the original input scope. `public/providers.js` handles connection setup, and `public/teams.js` handles team and permission previews.
- `public/` is a local-only WebView UI. Keep model output and imported content untrusted. Avoid inline scripts, remote assets and automatic execution.

## Pull requests

Describe the user-visible effect and include relevant checks. Keep the first round independent, require explicit approval for task execution, and preserve old histories. Add synthetic fixtures for project isolation or export changes. Do not include credentials, application profiles, generated bundles or screenshots of private conversations. Add new runtime assets to the explicit packaging list in `build.ps1`.
