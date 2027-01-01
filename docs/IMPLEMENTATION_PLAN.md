# DevMate: Implementation plan

Each batch ends with commands for you to run. The next phase starts after you report the results.

| Phase | Batches | Gate to pass |
|---|---|---|
| 1 Foundation | 1a scaffold, build, sidebar. 1b Ollama provider, streaming, Stop. 1c storage, settings, model picker, capability probe, benchmark | Streams a reply from your Ollama; Stop works; history survives restart |
| 2 Project intelligence | 2a safe file tools, search. 2b context budget, retrieval, diagnostics | Explains a fixture project; path escape and secret tests pass |
| 3 Generation and editing | 3a permissions, approvals, diff view. 3b single file. 3c multi-file, edits, Git checkpoint | Java average program and library app compile |
| 4 Debugging | 4a command runner, output parsing. 4b fix, verify, retry | Fixes a planted compile error; never reports success on a failed build |
| 5 Master Prompt | 5a import, chunked requirement extraction, approval. 5b execution, pause/resume | Small spec completed with every requirement accounted for |
| 6 Memory | 6a stores and controls. 6b learning from verified outcomes | Preference reused across projects; project facts isolated |
| 7 Integration | 7a model manager UI, token display. 7b docs, VSIX, full test run | All ten scenarios recorded with real results |

Moved earlier than your outline: capability probe and token budget (the design depends on them), storage, and the permission manager (required before any write).

## Test mapping
T1, T2: phase 3. T4, T9: phase 4. T3: phase 4. T6: phases 2 and 5. T5: phase 5. T7: phase 6. T8, T10: phase 7.

## Risks

| Risk | Effect | Response |
|---|---|---|
| 3B model quality | Multi-file features and large specs may fail | Small steps, verification, honest Blocked status, swappable model |
| Qwen2.5-Coder **3B** licence | Qwen Research licence, non-commercial. Other sizes are reported as Apache 2.0 | Read the licence and decide; the model name is a setting |
| 4K context | Small files only, frequent summarising | Benchmark 8K in 1c |
| 4 GB VRAM | 8K or larger models may spill to CPU and slow down | Check `ollama ps` for CPU/GPU split |
| Text tool calls | Agent actions silently not executed | Structured output and probe |
| `node:sqlite` status differs by runtime | Experimental warning or missing feature | Check at activation, isolate in `Database.ts`, test in real VS Code |
| Requirement extraction misses items | Incomplete project reported as done | Keep original spec, map every section to requirements, you approve the list |
