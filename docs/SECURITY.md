# DevMate: Security model

## Threats
Model output is untrusted. Repository files, terminal output and memories can contain text that tries to steer the model (prompt injection). Permissions are therefore enforced in TypeScript, never by asking the model to behave.

## Modes

| Operation | Ask | Edit | Agent |
|---|---|---|---|
| Read and search workspace | Yes | Yes | Yes |
| Create or edit files | No | Approve diff | Approve plan; new files listed in it are allowed, existing files need diff approval unless you opt in |
| Run commands | No | Only the verification command, with approval | Approval, or allowlisted exact commands |
| Delete, install, Git history changes | No | Explicit approval each time | Explicit approval each time |

New conversations start in Ask. Only a UI action by you changes the mode.

## Rules
- **Paths:** resolve to real paths (including symlinks and junctions) and require them to be inside a workspace folder or a folder you picked. Reject UNC paths, device names (`CON`, `NUL`) and alternate data streams.
- **Secrets:** `.env*`, `*.pem`, `*.key`, SSH keys and credential files are not indexed, sent to the model or stored. Obvious tokens are redacted from logs and memory. Pattern matching can miss secrets.
- **Commands:** executable and argument list, no shell by default. Windows `.cmd` wrappers such as `npm` need special handling with strictly validated arguments. Timeouts and process-tree kill apply.
- **Builds and tests run project code.** Approval is not a sandbox. Do not run commands in a project you do not trust.
- **Workspace Trust:** in untrusted workspaces, writing and execution are disabled, and workspace settings cannot change the endpoint or allowlist.
- **Network:** only loopback endpoints by default (`127.0.0.1`, `localhost`, `::1`); redirects refused. Ollama also offers cloud-hosted models, which DevMate must detect and refuse, because a local endpoint alone does not guarantee local inference.
- **Webview:** strict Content Security Policy with nonce, no remote resources, raw HTML disabled in Markdown, every message validated.
- **No telemetry.**
- **Git:** checkpoints are stored without touching your branch, index or stash. Restore shows what will change and asks first. Untracked and ignored files need separate file backups.

## Limits
DevMate is not an operating-system sandbox. The database is not encrypted.
