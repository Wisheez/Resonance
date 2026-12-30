# Maintaining Resonance

Use this checkout for product changes. The portable installation, app data and release archives are outputs, not sources. Keep research documents and local account state outside this public repository.

1. For an authorized upgrade on the upstream maintainer checkout, run `./tools/ship.ps1 -SyncOnly` before editing. It fetches main and can fast-forward a clean checkout. Never discard another person's changes or force push.
2. Implement and test the change. Keep first answers independent, preserve conversation data, and require explicit task authorization. Review the public diff, including any screenshots. Stage only the intended source, tests and documentation by name.
3. When the request includes publication, use `./tools/ship.ps1 -Message "..." -Bump patch` from PowerShell 7. Use minor for features or major for breaking changes. If package.json and the root lockfile version were already advanced together, the prepared version wins. Add release notes to `docs/releases/<version>.md` where helpful.
4. Wait for the exact main commit to pass GitHub checks and for the public tag, package and checksum. The script uses the local-only Git setting `resonance.installRoot` to stage the same release on this computer when automatic updates are enabled. A running app need not be interrupted. Reopen through the top-level launcher when idle, then verify the displayed version. Use `-Resume` for a published push that is still processing.
5. If the user requests a local-only change, work locally. For forks, untrusted branches and pull requests, use `./tools/check.ps1` without publishing. Never include a credential, local path, project archive, or private conversation in a commit, log or release note.
