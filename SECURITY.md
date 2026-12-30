# Security and privacy

Use trusted local projects, executables and model services. Review each participant's permissions before sending material, especially when loading a team preset or adding a new member to an existing discussion.

## API connections and local model servers

- Confirm the host, protocol and base path **before** entering a key or clicking **获取模型** (Fetch models). Model discovery sends credentials, when configured, to the specified endpoint, even before you save the connection. It sends no discussion content. Saving a connection alone makes no network request.
- Remote services require a public HTTPS endpoint and a key. The client checks resolved addresses and rejects redirects, local network destinations and unsupported routes. Loopback connections to `127.0.0.1`, `localhost` or `[::1]` can use HTTP and may omit the key. Native Ollama is loopback-only. Confirm which process owns the port. A local server or proxy can log requests, forward them to another provider or use a cloud model. Do not infer offline operation from a loopback URL.
- API participants receive a single non-streaming text request for each turn. It includes the current question, explicit quotation if any and discussion instructions, including that participant's assigned role. History, attachment text, shared notes and member notes each require an independent opt-in. With history off, the app omits the original topic on subsequent API turns. With attachment access on, only available text excerpts from the current selection are added. The app does not submit directories, original files, images or tool definitions to an API participant. It rejects responses that request tool calls. A provider can still process data or use its own services outside the app's control.
- The model service may retain requests and charge for inference. Review its privacy, billing and organizational requirements. Cancellation cannot retract a request already delivered or guarantee that billing stops. Choose separate rooms for different disclosure boundaries.

## Saved credentials and records

- Windows DPAPI protects saved API keys in the current user's scope. The application binds protection to the connection ID, protocol and base URL. The bridge passes secrets through redirected pipes. The service receives the key at request time. Processes operating as the same Windows user may be able to access it. Never share the profile directory or place keys in prompts, filenames, roles, URLs, model IDs or issue reports.
- The service database (`history.sqlite.providers.sqlite` under `%LOCALAPPDATA%\DuoDesk`) stores connection metadata and protected keys separately from conversation storage. Metadata such as a connection's display name, base URL, protocol and model is readable. An empty key field when editing retains the saved key unless you explicitly choose to forget it on loopback.
- Removing a connection deletes its saved configuration from the active registry. It does not revoke a provider key, securely erase backups or remove public replies and member notes. Revoke a compromised key with the provider. Names, protocols and service addresses are fixed per connection. A replacement has a new ID, even when the name matches. Recheck role and access settings before adding it.
- API-specific notes are stored separately from CLI-specific and shared notes. As with other local notes, their text is not encrypted by DPAPI. Earlier releases do not understand API identities or permissions. Back up local data before rollback and avoid resuming a 4.2 API discussion on an older version.

## Discussion and task boundaries

- The app stores history and memory in local SQLite files under `%LOCALAPPDATA%\DuoDesk`. WebView preferences and text drafts are local and not separately encrypted. The recycle bin hides conversations without securely erasing them.
- Selecting a participant changes which provider can receive context on later turns. Mentions are not a private channel. Keep discussions with different audiences separate.
- Per-member notes control direct prompt construction. They are visible to the host in the application, stored locally without extra encryption and may affect public answers. Other participants can see public replies through history or explicit quotes. Do not put credentials in roles, presets, memories or prompts.
- The five discussion switches are independent. For CLI participants, turning off project access suppresses automatic file inputs and uses a fresh empty directory. CLI clients still receive the opening topic. Text supplied in the question, roles, explicit quotations, shared memory or conversation history can contain project information. Review excerpts before sending. Redaction cannot identify every sensitive detail.
- Web controls restrict exposed tools. They are not an OS firewall. Antigravity may report a cloud search only after a request has been made. Restricted client calls fail closed when required options are unsupported. Disabling project access can also disable custom provider settings. Do not use a provider for data that must remain offline.
- Earlier versions do not enforce the 4.1 policies. If you roll back, do not use an older version to resume restricted discussions. Individual notes use a separate table so legacy readers do not treat them as shared.
- Only configure official, trusted executables. A custom path is written by the native picker after confirmation, under `%LOCALAPPDATA%\DuoDesk\clients.json`. It applies to that client on the machine, not just one project. The picker never accepts a command string. Claude Code requires Windows signature verification before use and runs with restricted read-only tools. Review organizational policies and managed plugins before use.
- Closing the app or removing memory does not retract requests already sent. Client histories, process arguments and service logs can contain prompt text. Redaction is best effort.
- CLI requests can transmit data to model providers. Optional DOI lookup sends public identifiers to Crossref. Refreshing model choices may contact the CLI provider. Git status uses locally available refs.
- A discussion is designed for read-only analysis. API members cannot perform tasks. Codex can change files in a task after explicit approval. Back up work and check uncommitted changes before approval. Stopping an operation does not undo partial writes.

## Distribution and reporting

- The Windows ZIP is unsigned. Compare its SHA-256 with the published checksum or build from a reviewed checkout. Keep the whole application folder in a trusted location, including its scripts and runtimes.
- The packaged updater trusts stable releases in Wisheez/Resonance on GitHub. It checks the API-provided SHA-256 digest, the checksum file and the per-file manifest. These signals share the same publisher. They detect corruption but do not protect against a compromised publishing account or a local attacker with write access. Set the policy to manual to review updates yourself.
- The original launcher stays in place. Rollback switches program files, not SQLite history or WebView storage. Back up data before any incompatible database change. The maintainer workflow never grants repository write access to the build/test job.

For a suspected vulnerability, use GitHub private vulnerability reporting if available. Otherwise open a minimal issue requesting a private contact channel without disclosing exploit details, transcripts, credentials or private project files.
