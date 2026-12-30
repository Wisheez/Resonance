# Resonance

A Windows desktop workspace where you chair a discussion with any combination of Codex, Claude Code and Antigravity. Compare independent replies, then decide what belongs in the project's memory. The interface is in Simplified Chinese.

[Download for Windows x64](https://github.com/Wisheez/Resonance/releases/latest) · [中文](README.md) · [Development](CONTRIBUTING.md) · [MIT](LICENSE)

![Role and permission settings with synthetic data](docs/permissions.png)

## First launch

1. Download the **win-x64.zip** asset from a release, extract the entire directory and open `Resonance.exe`. The package includes Node.js, embedded CPython and a PDF reader. Windows 11 x64, .NET Framework 4.8 and the Microsoft Edge WebView2 Runtime are the target environment.
2. Install and sign in to one or more local clients. Click **发起讨论 → 添加成员** to select Codex, Claude Code, Antigravity or any combination of them. Expand a row to inspect or select the corresponding native executable. Detection does not verify account access.
3. Leave the folder unset for a standalone conversation. Press Ctrl + Enter to submit. Members answer independently in the opening round. By default the app waits after every round. Start with `@Codex`, `@Claude` or `@Antigravity` to address one member. Click **继续一轮** to continue with everyone.
4. Add an existing folder to organize discussions and tasks. Review local Git status, browse supported files, compare answers and export minutes. The app does not fetch remote Git updates. **研究面板** opens the project panel, where you can verify proposed handoff notes before saving.

Only confirmed and enabled memories in the same project directory are selected for future discussions. Pinned notes take precedence. Notes are selected whole within a 3,900-character budget. Earlier turns may be excerpted. **上下文** shows which material was included in requests built by the app. This is not evidence that a model understood every attachment.

## Participants

All seven non-empty combinations of the three supported clients work in discussion mode. Change members between rounds. Older rooms keep their original participants. A mention targets a single turn. Future participants may still see previous public messages and selected materials. For tasks that write files, Codex remains the sole executor after approval. Choose Claude Code or Antigravity to propose and review.

Claude Code requires a current, signed Windows native executable with restricted-mode support. Recent npm installations that ship that binary are detected. Use the unmodified official client and its own authentication flow. See [Anthropic's terms](https://code.claude.com/docs/en/legal-and-compliance).

## Teams and access in 4.1

Use **团队与权限** to set a role title, responsibilities, model and access for each participant. Save and load named presets on this computer. Presets contain the roster and order, models, mode, roles and access switches. They do not copy project files, memory records, transcripts or automatic round counts. Review the changes before applying. A room edit affects that room only.

Memory entries can be shared with the project or addressed to one client in the same folder. The host can see all records. Each client has its own selection budget. Member notes are excluded from task context and the shared memory export. Public answers may reflect the underlying notes, so do not store secrets.

The five independent switches cover project files and attachments, web tools, prior messages, shared memory and individual memory. Without project access the client starts in a separate empty directory. With history off the initial question, current message and deliberate quotation remain visible. The web switch is not network isolation. Antigravity can report a cloud search after it has already started. Review [security boundaries](SECURITY.md).

![Per-member context preview](docs/memory-preview.png)

## Updates

Start the packaged app through the top-level launcher. Since 3.1, **关于与更新** (About & Updates) in the sidebar offers automatic updates, notification only, and manual checks. Automatic mode checks for stable releases on a six-hour schedule. Verified releases are staged in separate directories. A normal restart activates a staged update. After a successful transition you can roll back to the previous app version, which switches the policy to manual. Local data is separate. Source checkouts do not self-update. Users of version 3.0 must first extract a new release.

## Build

Run these commands from PowerShell 7 on Windows x64 with the .NET Framework C# compiler available.

```powershell
git clone https://github.com/Wisheez/Resonance.git
cd Resonance
./build.ps1 -Package
./Resonance.exe
```

The build verifies downloads against pinned SHA-256 digests. Use `-Offline` after the cache has been populated. See [CONTRIBUTING.md](CONTRIBUTING.md) for testing and [THIRD_PARTY.md](THIRD_PARTY.md) for dependencies.

## Privacy

Resonance invokes separate CLI processes. It does not import existing desktop chats. Local storage is under `%LOCALAPPDATA%\DuoDesk` and the WebView profile. It is not separately encrypted. Copies running under the same Windows account can share a profile.

Prompts, selected memories, file content and attached images may be sent to providers and may incur charges. Clients may use tools. Task execution can modify files after explicit approval. Use trusted workspaces and review [security notes](SECURITY.md) before sharing sensitive material. This independent community project is not affiliated with OpenAI or Google.
