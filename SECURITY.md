# Security and privacy

Use trusted local project directories. Review both CLI configurations, including tools, network access and hooks, before a session. CLI restrictions are defense in depth. They do not replace OS-level isolation.

- The app stores history and memory in local SQLite files under `%LOCALAPPDATA%\DuoDesk`. WebView preferences and text drafts are local and not separately encrypted. The recycle bin hides conversations without securely erasing them.
- Closing the app or removing memory does not retract requests already sent. Client histories, process arguments and service logs can contain prompt text. Redaction is best effort.
- CLI requests can transmit data to model providers. Optional DOI lookup sends public identifiers to Crossref. Refreshing model choices may contact the CLI provider. Git status uses locally available refs.
- A discussion is designed for read-only analysis. Approved task execution can change files. Back up work and check uncommitted changes before approval. Stopping an operation does not undo partial writes.
- The Windows ZIP is unsigned. Compare its SHA-256 with the published checksum or build from a reviewed checkout. Keep the whole application folder in a trusted location, including its scripts and runtimes.

For a suspected vulnerability, use GitHub private vulnerability reporting if available. Otherwise open a minimal issue requesting a private contact channel without disclosing exploit details, transcripts, credentials or private project files.
