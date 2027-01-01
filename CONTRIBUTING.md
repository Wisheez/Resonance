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

## Testing workspace changes

From the checkout after building, run the focused checks with the temporary directory outside the test project.

```powershell
node --no-warnings --test tests/file-store.test.mjs tests/file-stage.test.mjs tests/workspace.test.mjs
node --no-warnings tests/workspace-ui.cjs
node --no-warnings tests/workspace-flow-ui.cjs
```

- Use disposable directories and private test databases. Keep real project files, backups, task previews and temporary copies out of the repository.
- Check folder switching, relative paths, hidden and credential-like files, hard links, junctions, alternate data streams, case collisions and unsupported output. A file excluded from the original copy must never become an implicit deletion or replacement.
- Exercise create, edit, move, delete and whole-batch undo. Check UTF-8 BOM and line endings, binary fingerprints, unchanged bytes, stale previews, conflicts between preview and application, write interruption and recovery. Never restore over later edits.
- The manual editor is limited to 1 MiB. File operations allow up to 8 MiB per file and batches of 100 paths with at most 32 MiB of combined original and proposed content. Keep the UI, host checks and documentation aligned.
- Verify an execution attempt uses a different root and rewrites paths in the prompt. Stop before application, restart with a queued preview, select a subset, and verify only applied paths enter the review manifest. Check that cancellation and discard do not create a new write approval. The working copy is not an operating-system sandbox.

## Testing parallel tasks locally

The offline parallel task tests use simulated CLIs, disposable projects, a local SQLite database and isolated Edge pages. Run these checks after the offline build with the existing test dependencies in place. No model sign-in or release step is needed.

```powershell
node --no-warnings --test "tests/parallel*.test.mjs"
node --no-warnings tests/parallel-ui.cjs
node --no-warnings tests/parallel-flow-ui.cjs
```

Check that the workers overlap in different copies. Test a stopped worker alongside a successful one, a failed save, and recovery after restart. No planner response or retry can authorize a writeback. Check conflicting versions and skipped paths, reviewer independence, stale baselines and a full batch undo. Retain the standard task checks below.

## Testing standard task teams

Run the role and adapter checks from a Windows checkout. They use synthetic fixtures and mock client processes.

```powershell
node --no-warnings --test tests/task-team.test.mjs tests/execution-clients.test.mjs tests/workflow.test.mjs tests/adapters.test.mjs tests/claude.test.mjs
```

- Test both the legacy two-client format and the new immutable task roster. Reject an executor who is also the planner or a reviewer. Check one and two reviewers, up to four text consultants and six distinct participants at most. Changing the new-task form must never reassign existing work.
- Capture outbound consultant prompts with mocks. Require consent for the goal and named recipients before the first plan and again for retries. Check that the goal may already contain a discussion handoff. No additional client context, history, consultant replies, project files, memory or approval data should reach consultants. Replanning skips outstanding consultations.
- Verify the transition from read-only planning and response to approved execution in a copy, then separate application of selected files. Check the executor, canonical roots, a stale workspace, interrupted writes, repeated approval and an unsupported client option. Do not relax a policy and retry automatically. Claude Code and Antigravity are file editors in this flow. Test forbidden tool events and failed writes without touching a real project.
- Verify each review independently. Do not include a same-round verdict or evidence warning in the next review. A retry after reviewer two fails must resume there, without repeating reviewer one or running the executor. Check that shell text, searches and incomplete coverage still produce evidence warnings.
- Use disposable histories for downgrade tests. Do not continue a task in a release older than its recorded workflow or use old binaries to apply a pending preview. A passing mock suite does not verify live client enforcement. Any live write test needs separate authorization, a disposable project and a reviewed plan.

## Maintaining an upstream release

The development checkout and the running application must be separate directories. Do not add credentials to Git configuration or the working tree. The maintainer can optionally point the checkout at a previously extracted release using `git config --local resonance.installRoot "C:\Apps\Resonance"`. This local setting is never committed. It must contain the **top-level** launcher and `Resonance.install`, not a source checkout.

1. On upstream main run `./tools/ship.ps1 -SyncOnly` before editing. It fetches and fast-forwards only. Divergence requires manual reconciliation.
2. Edit, review and stage the intended files by name. Review `git diff --cached`, including screenshots. For an independent test pass use `./tools/check.ps1`. The offline flag requires a complete dependency cache and restored test dependencies.
3. Run `./tools/ship.ps1 -Message "Describe the change"`. It advances the patch number unless a new version was already prepared. Add `-Bump minor` or `-Bump major` for larger changes. The script checks for unexpected local changes, runs tests, validates the package and pushes the tested commit. It never force-pushes.
4. The read-only Windows job runs tests before packaging. A separate job with repository write permission publishes an upstream stable release only if the version is new, assets verify and main still points to the tested commit. Pull requests and forks cannot publish. Rerunning a completed release never overwrites a tag. Inspect any conflicting draft before retrying.
5. The local script waits for that commit's public tag. With an installation configured and automatic updates enabled it stages the verified **published** package for the next start. Use `./tools/ship.ps1 -Resume` after a network interruption while monitoring a successful push.

The launcher stays at the installation root and versions live under `versions/<x.y.z>`. The root marker records the original version. An atomic state file tracks the active, pending and previous versions. A new host must complete the app/engine handshake to become active. A failed trial reverts to the last working version and disables automatic updates. Rollback switches program versions without restoring earlier databases or user files. Keep future schema changes backward compatible. Changes to the launcher protocol itself may require a fresh extraction.

If Windows checks fail before publication, fix the cause, stage the reviewed files and use the same ship command with `-RetryUnreleased`. This option requires a failed push workflow for the current main commit and no remote version tag. It repeats the full checks and preserves the unreleased version. Use `-Resume` to monitor a successful push without creating a commit.

When anonymous GitHub API requests are rate limited, maintainers can pass a PowerShell SecureString to `-StatusToken` for status checks. The script uses it only for requests to the fixed GitHub repository API with redirects disabled. Keep credentials outside the command line, files, logs and build environment. The application updater continues to use public downloads.

## Architecture

- `parallel.mjs` coordinates planning and task state. `parallel-runner.mjs` runs workers, `parallel-files.mjs` tracks candidate versions and conflicts, and `parallel-review.mjs` routes reviews. `public/parallel.js` presents the board and file choices. Final application and undo reuse the workspace file controls.
- `Host.cs` hosts WebView2, native file pickers and the process bridge. `engine.mjs` handles line-delimited messages using the bundled Node runtime.
- `public/task-team.js` collects assignments and consent. `task-team.mjs` validates the stored roster and resolves the current participant. `workflow.mjs` gates execution and tracks consultant and reviewer progress. `rooms.mjs`, `discussion.mjs`, `modes.mjs` and `knowledge.mjs` control rounds, context and project memory.
- `adapters.mjs` launches the local CLIs. `library.mjs`, `materials.mjs`, `office.mjs` and `pdf-preview.mjs` limit file access and previews.
- `public/workspace.js` handles manual edits and task preview selection. `file-workspace.mjs` coordinates candidate bytes, consent and writeback. `file-stage.mjs` builds short-lived copies and compares content hashes. `file-store.mjs` handles path checks, file operations, local backup and recovery.
- `providers.mjs` owns the local connection registry. `ProviderVault.cs` builds into `runtime/ProviderVault.exe` and protects keys with Windows DPAPI. `provider-http.mjs` implements the four text protocols. Keep decrypted keys out of the WebView response, command line, logs and discussion history.
- `access.mjs` applies per-member permissions. For a historical reply the current policy can narrow the original input scope. `public/providers.js` handles connection setup, and `public/teams.js` handles team and permission previews.
- `public/` is a local-only WebView UI. Keep model output and imported content untrusted. Avoid inline scripts, remote assets and automatic execution.

## Pull requests

Describe the user-visible effect and include relevant checks. Keep the first round independent, require explicit approval for task execution, and preserve old histories. Add synthetic fixtures for project isolation or export changes. Do not include credentials, application profiles, generated bundles or screenshots of private conversations. Add new runtime assets to the explicit packaging list in `build.ps1`.
