# DevMate progress record
Paste this file at the start of a new conversation, with docs/ARCHITECTURE.md and docs/IMPLEMENTATION_PLAN.md.

## Status
- Phase 0: accepted (work continued)
- Phase 1, batch 1a (scaffold, sidebar): PASSED on user machine
- Phase 1, batch 1b (Ollama chat, streaming, Stop): PASSED after fix 1b.1 (original cause not identified)
- Phase 1, batch 1c (history, model picker, model test): PASSED on user machine (8192 context: 41 tok/s, 100% GPU)
- Phase 1: COMPLETE
- Phase 2 (2a+2b: safe reading, search, retrieval, diagnostics): PASSED (retrieval missed files on small project; fixed in next batch)
- Phase 3a/3b (Edit mode: one file, diff, Apply/Reject): PASSED after fix 3a.1 (javac compiled, programs ran)
- 3c part 1 (new multi-file project): PASSED after fix (library app works)
- Phase 4 (Debug button: Java/Python compile check, fix, verify, retry): compile-error fixes PASSED on user machine
- Behaviour-bug file choice fixed; user test: wrong file ranked first, edit deleted lines, misleading 'verified'. Ranking fix PASSED. Search/replace edits failed with the 3B model; replaced by Java method-level editing: adding PASSED; changing hit the constructor by mistake (PASSED on user machine)
- Phases 1 to 4: working in user tests
- Phase 5a (import, requirement extraction, approval): delivered, awaiting your test
- 5b (execution, pause/resume, verification): not started
- Git checkpoint: planned with Agent mode. Phase 5 onward: not started
- 3c part 2 (targeted edits, Git checkpoint): not started
- Tool registry arrives with permissions in Phase 3. Only the first workspace folder is read
- History is in memory only; storage arrives in 1c
- Batch 1c and phases 2 to 7: not started

## User machine
Windows, Node 22.18.0, npm 10.9.3, Git 2.52, Java 24, VS Code 1.151.1, Ollama 0.40.26, RTX 2050 4 GB
- qwen2.5-coder:3b: 100% GPU at 4K, 49.7 tok/s plain, 48.2 tok/s with JSON schema (150 tokens)
- Structured output test returned a correct action

## Checked in Claude's Linux sandbox only
- Batches 1a and 1b: typecheck, build, unit tests with a fake Ollama server
