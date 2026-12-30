# Resonance

A Windows desktop workspace where you chair a discussion between Codex and Antigravity. Ask both clients the same question, compare independent replies, then decide what belongs in the project's memory. The interface is in Simplified Chinese.

[Download for Windows x64](https://github.com/Wisheez/Resonance/releases/latest) · [中文](README.md) · [Development](CONTRIBUTING.md) · [MIT](LICENSE)

![Discussion with the project panel open, using synthetic data](docs/overview.png)

## First launch

1. Download the **win-x64.zip** asset from a release, extract the entire directory and open `Resonance.exe`. The package includes Node.js, embedded CPython and a PDF reader. Windows 11 x64, .NET Framework 4.8 and the Microsoft Edge WebView2 Runtime are the target environment.
2. Install and sign in to **both** local clients, `codex.exe` and `agy.exe`. Each sidebar member can check its executable path. A detected executable does not establish authentication. Model compatibility and quotas depend on your provider.
3. Click **发起讨论** (new discussion). Leave the folder unset for a standalone conversation. Press Ctrl + Enter to submit. The first two answers are independent. By default the app waits for you after every round. Mention `@Codex` or `@Antigravity` to ask one member, or choose **继续一轮** to continue with both.
4. Add an existing folder to organize discussions and tasks. Review local Git status, browse supported files, compare answers and export minutes. The app does not fetch remote Git updates. **研究面板** opens the project panel, where you can verify proposed handoff notes before saving.

Only confirmed and enabled memories in the same project directory are selected for future discussions. Pinned notes take precedence. Notes are selected whole within a 3,900-character budget. Earlier turns may be excerpted. **上下文** shows which material was included in requests built by the app. This is not evidence that a model understood every attachment.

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
