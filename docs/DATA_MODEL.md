# DevMate: Data model

Location: the extension's `globalStorageUri`. Nothing is written into your repository unless you ask.

    <globalStorage>/
      devmate.db
      specs/<specId>.md        original master prompts, never edited
      backups/<taskId>/        file backups

## Conventions
IDs are UUID text. Times are UTC ISO-8601. `*_json` columns are validated on read. Schema version is `PRAGMA user_version`; migrations run in order inside a transaction, after a database backup. A newer unknown version opens nothing and reports why.

## Schema v1 (each table arrives in the phase that uses it)

| Table | Columns | Phase |
|---|---|---|
| projects | id, root_uri (unique), name, description, created_at | 1 |
| conversations | id, project_id?, title, mode, summary, created_at | 1 |
| messages | id, conversation_id, role, content, model, prompt_tokens?, output_tokens?, created_at | 1 |
| model_configs | id, provider, name, endpoint, num_ctx, params_json, capabilities_json, probed_at | 1 |
| settings | key, value_json | 1 |
| tasks | id, project_id?, kind, state, plan_json, retry_count, created_at, updated_at | 3 |
| task_events | id, task_id, type, payload_json, created_at | 3 |
| specs | id, project_id?, file_path, sha256, created_at | 5 |
| requirements | id, spec_id, code, source_excerpt, description, priority, files_json, impl_status, verify_status, evidence, notes | 5 |
| memories | id, scope (global/project), project_id?, kind, content, source_type, source_id, confidence, enabled, created_at, last_used_at | 6 |
| lessons | id, memory_id, problem, attempt, result, root_cause?, fix?, verified, applies_when | 6 |

## Rules
- `scope = 'project'` requires `project_id`; global requires it to be null (database CHECK).
- Every query for project memory filters by `project_id`.
- Promotion to global copies the lesson and records where it came from.
- Full-text search uses FTS5 when available, checked at startup, with a `LIKE` fallback.
- A requirement becomes Verified only with recorded evidence (test, build or your confirmation).

## Implemented so far (v1)
`conversations(id, workspace, title, updated_at)` and `messages(conversation_id, seq, role, content, note)`. Model and context size are VS Code settings. The other tables above are planned and arrive by migration.

v2 adds `specs(id, workspace, name, original, requirements_json, approved, updated_at)`. Requirements are stored as JSON instead of the separate table planned above.
