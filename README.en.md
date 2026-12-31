# Resonance

Chair a discussion with one to six participants on Windows. Mix Codex, Claude Code and Antigravity with custom APIs and local models. Compare independent replies, then decide what belongs in the project's memory. The interface is in Simplified Chinese.

[Download for Windows x64](https://github.com/Wisheez/Resonance/releases/latest) · [中文](README.md) · [Development](CONTRIBUTING.md) · [MIT](LICENSE)

![Role and permission settings with synthetic data](docs/permissions.png)

## First launch

1. Download the **win-x64.zip** asset from a release, extract the entire directory and open `Resonance.exe`. The package includes Node.js, embedded CPython and a PDF reader. Windows 11 x64, .NET Framework 4.8 and the Microsoft Edge WebView2 Runtime are the target environment.
2. Choose a connection type. For a command-line client, install and sign in to that client, then click **发起讨论 → 添加成员** (Start discussion → Add participants). For an API or local model server, follow the connection steps below. An API-only discussion needs no CLI installation.
3. Leave the folder unset for a standalone conversation. Press Ctrl + Enter to submit. Members answer independently in the opening round. By default the app waits after every round. Start with `@Codex`, `@Claude` or `@Antigravity` to address one member. Click **继续一轮** to continue with everyone.
4. Add an existing folder to organize discussions and tasks. Review local Git status, browse supported files, compare answers and export minutes. The app does not fetch remote Git updates. **研究面板** opens the project panel, where you can verify proposed handoff notes before saving.

Only confirmed and enabled memories in the same project directory are selected for future discussions. Pinned notes take precedence. Notes are selected whole within a 3,900-character budget. Earlier turns may be excerpted. **上下文** shows which material was included in requests built by the app. This is not evidence that a model understood every attachment.

## 4.3 task assignments

![Task roles with simulated consultants](docs/task-team.png)

Choose **新建任务 → 自定义分工** (New task → Customize roles). Use two or three installed, signed-in command-line clients. Pick one planner, one executor and one or two reviewers. The planner may also review. The executor must be distinct from both the planner and each reviewer. **使用此分工** applies the form without calling a model. The roster is fixed when the task starts. Create a new task to change it.

| Setup | Planner | Reviews the plan, then executes after approval | Reviewers |
| --- | --- | --- | --- |
| Default pair | Antigravity | Codex | Antigravity |
| Three-client shortcut | Antigravity | Codex | Claude Code |
| Example custom team | Codex | Claude Code | Codex and Antigravity |

1. **Check recipients.** Optionally add up to four saved API or local model connections as text consultants, with at most six distinct participants overall. Before the first plan, verify each service address, model and the entire original goal. The goal can include excerpts copied from a discussion. Remove confidential text before confirming. Each consultant receives that goal and instructions for offering advice. Resonance supplies no separate project files, directory, notes, later exchanges, tools or approval rights. Retrying unfinished consultations requires fresh confirmation. **再讨论一轮** skips remaining consultations and asks for a new plan.
2. **Authorize a single attempt.** Planning, the executor's response to the plan and review are read-only stages. Verify the folder, executor and scope before choosing **批准本次执行**. Codex can edit files and run commands in its workspace. Claude Code and Antigravity are limited to file edits. Check separately anything requiring a command. Stopping can leave partial changes. A retry of the write or a new revision requires fresh approval.
3. **Check each review.** Reviewers run in sequence. Each receives the task context without the other review or its evidence warnings from this round. They share the same project and may see earlier rounds. Retrying an interrupted review resumes at the unfinished reviewer without another execution. You decide whether to accept the result.

Choose a trusted local project folder and back it up. Avoid a drive root or home directory. Clients enforce tool and path restrictions. A violation may be reported after an operation has started. Single-file edits and reviews were exercised with all three live clients in disposable folders. Client versions, policies and file types can still affect behavior. See [Security](SECURITY.md) and the [4.3.1 release notes](docs/releases/4.3.1.md).

## 4.3.1 review consistency

![Invalidated review with synthetic data](docs/review-invalid.png)

Before and after every reviewer, Resonance compares the directory, Git branch, commit and scanned file metadata with the post-execution snapshot. A mismatch or missing snapshot stops the review. Invalidated responses remain labeled in history and exports and are excluded from subsequent prompts. Use **重新规划** to plan with the changed files, or restore the recorded version and choose **全部重新验收** to repeat all reviews without running the writer again. Missing baselines require a new plan. Changes to the status timestamp alone are reported separately for inspection and still count toward version checks.

## Approval and evidence

Review the recipients when restoring a draft or changing the roster. An @mention still belongs to the public conversation. Project drafts track memory preferences. If the branch or scanned workspace changes before execution, review the files and request a new planning round. Older plans may need a fresh approval baseline too. Check the review evidence against the actual changes. Metadata scans cannot guarantee that every edit is detected.

An evidence warning means successful direct reads were missing, some changed files were unaccounted for, or paths were omitted. Searches, directory listings and shell text do not count. For Codex review, an individual successful Get-Content read can count when its complete output matches a nonempty UTF-8 project file of at most 2 MiB. Combined commands, truncated output, restricted paths and unsupported files leave the warning in place. Inspect the files yourself or choose **仅重新验收** to repeat review without writing.

Minutes preserve explicit quotations after a public reply is replaced. Summaries require history permission. Nonempty keys must be at least eight visible ASCII characters. Replace older short keys, or clear them on local services that need no authentication.

## Connect an API or a local model

![Example connection for a local Ollama service](docs/providers.png)

1. From a new discussion or while the room is waiting for you, choose **API 与本地模型 → 添加连接** (APIs & local models → Add connection) in the sidebar. The first visit opens the form directly. Give the connection a unique name such as `Reviewer`. Use 1–20 English letters, Han characters or digits. Periods, underscores and hyphens are allowed after the first character.
2. Select the protocol and enter the service's **base URL**, including a version prefix such as `/v1` if required. Resonance appends the routes below. Omit credentials, query strings and the final request route.
3. Public endpoints require HTTPS and a key in the dedicated field. Keys are optional on loopback. Enter a model ID manually or click **获取模型** (Fetch models). This sends an authenticated request when a key is configured and includes no conversation. Enter the ID manually if model discovery is unavailable.
4. Click **保存连接 → 加入讨论** (Save connection → Join discussion). For an API-only discussion, uncheck any CLI clients. Confirm with **使用所选成员** in a new room or **保存成员** in an existing room. Saving alone makes no network request and does not test model access. You can store up to 12 API connections. A discussion can include up to six participants in total, including CLI clients.
5. Review **团队与权限** (Team & permissions) before sending. Try `@Reviewer Suggest a way to compare two measurements.` with a non-sensitive example.

| Protocol | Discussion route | Model list |
| --- | --- | --- |
| OpenAI-compatible Chat Completions | `/chat/completions` | `/models` |
| OpenAI Responses | `/responses` | `/models` |
| Anthropic Messages | `/messages` | `/models` |
| Native Ollama, loopback only | `/api/chat` | `/api/tags` |

Start the server and prepare the model first. For an Ollama instance listening at `http://127.0.0.1:11434`, select Ollama and enter that root URL. For a local OpenAI-compatible server, use its configured port and prefix, for example `http://127.0.0.1:1234/v1`. The allowed loopback hosts are `127.0.0.1`, `localhost` and `[::1]`. The app rejects LAN endpoints and redirects. A loopback server can forward content beyond the device. Verify its configuration before sending sensitive data.

You can update the key or default model. A change of name, protocol or address requires a new connection. Removing a connection preserves historical speaker names. Reusing a name does not transfer the old identity or its member notes. Select the replacement explicitly in affected rooms and presets.

## Participants

Each CLI or saved connection can join once. Change members between rounds. Older rooms keep their original participants. A mention targets a single turn. Future participants may still see public messages through history or quotations. API and local model connections can contribute text to discussions and provide separate advice before task planning. Only local CLI clients can plan, execute or review a task.

Claude Code requires a current, signed Windows native executable with restricted-mode support. Recent npm installations that ship that binary are detected. Use the unmodified official client and its own authentication flow. See [Anthropic's terms](https://code.claude.com/docs/en/legal-and-compliance).

When choosing a custom executable, use a trusted local binary with the expected filename (`codex.exe`, `claude.exe` or `agy.exe`). The setting applies across the current user's projects. Check organization policy, plugins and hooks before use. Terminal sandboxing does not cover every file operation.

## Teams and access

Use **团队与权限** to set a role title, responsibilities, model and access for each participant. Save and load named presets on this computer. Presets contain the roster and order, models, mode, roles and access switches. They do not copy project files, memory records, transcripts or automatic round counts. Review the changes before applying. A room edit affects that room only.

Memory entries can be shared with the project or addressed to one participant in the same folder. The host can see all records. Each participant has its own selection budget. Changing a model within the same connection preserves that identity. Member notes are excluded from task context and the shared memory export. Public answers may reflect these notes, so keep secrets out of them.

**New API connections start with all five discussion permissions off.** In a discussion the service receives the current message, an explicit quote if selected, and the role and discussion instructions for that turn. Check each switch separately. Tasks have their own assignments and consultation consent.

| Permission | What it controls |
| --- | --- |
| Project files / attachment excerpts | A restricted CLI runs in an empty directory. For APIs, enabling **附件文本摘录** sends available text excerpts from explicitly selected attachments on the current turn. The service gets no directory access, original files, images or automatic local paths. |
| Web tools | Always off for API participants and Claude Code. Antigravity may report a cloud search after it has already started. |
| History | When off, earlier exchanges are omitted. CLI clients still receive the opening topic. API participants do not automatically receive that topic again on later turns. Explicit quotes still go through. |
| Shared memory | Enables eligible project-wide notes, subject to the room's memory switch. |
| Member memory | Enables eligible notes addressed to this participant in the same folder. |

When a standalone conversation is copied into a project, API permissions reset to off. Review the [security boundaries](SECURITY.md) before enabling any source.

![Per-member context preview](docs/memory-preview.png)

## Updates

Start the packaged app through the top-level launcher. Since 3.1, **关于与更新** (About & Updates) in the sidebar offers automatic updates, notification only, and manual checks. Automatic mode checks for stable releases on a six-hour schedule. Verified releases are staged in separate directories. A normal restart activates a staged update. After a successful transition you can roll back to the previous app version, which switches the policy to manual. Local data is separate. Source checkouts do not self-update. Users of version 3.0 must first extract a new release.

Legacy tasks retain Codex as executor and their selected Antigravity or Claude Code planner and reviewer. Back up local data before rollback. **Do not resume, approve or retry tasks with 4.3 assignments on an earlier release.** Older clients can interpret the record as a two-client task. Reopen it with a compatible release to continue.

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

Resonance uses separate CLI processes or direct HTTP requests. It does not import existing desktop chats. History, memories, connection metadata and preferences under `%LOCALAPPDATA%\DuoDesk` and the WebView profile have no additional application-level encryption. Saved API keys are protected separately by Windows DPAPI for the current user and bound to the connection identity, protocol and base URL. Copies running under the same Windows account can share a profile.

Third-party services may retain prompts or charge for usage. API responses are non-streaming text. Resonance does not give API participants tools or send them images. CLI clients may use permitted tools or receive images. Selecting a loopback server leaves other network features, including updates and optional DOI lookups, available. Use trusted workspaces and review the [security notes](SECURITY.md). This is an independent community project.
