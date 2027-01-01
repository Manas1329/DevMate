# DevMate: Architecture (Phase 0)

## 1. Three decisions that shape everything

**A. Native tool calling is not relied on.** There are public reports of Qwen2.5-Coder on Ollama writing tool calls as plain text in `content` instead of `tool_calls`. Library tags saying "tools" do not prove reliability.
- Actions are requested with Ollama's `format` field (a JSON schema), then validated in TypeScript.
- Each model is probed and given an action strategy: `native`, `structured`, `recovered-text` or `none`.
- `none` disables Agent mode with a visible explanation.
- A schema controls the shape of the answer, not whether the choice is correct. Validation and build/test results are still required.

**B. Code is never generated inside JSON.** Escaping long code is error-prone for small models. A JSON step picks the action and path; a second plain-text call produces the code in one fenced block.

**C. TypeScript drives the workflow; the model fills narrow gaps.** A 3B model should not be trusted to run a free-form agent loop. Each workflow (create, edit, debug, master prompt) is a state machine. The model is asked small questions: which files, what plan, what replacement text.

## 2. Layers

    Webview (plain TypeScript + DOM)
        | typed, validated messages
    Extension host
        Controllers -> AgentOrchestrator -> workflows
                          |-- ContextManager
                          |-- MemoryManager
                          |-- ToolRegistry -> PermissionManager -> tools
                          |-- ProviderManager -> OllamaProvider
        Storage (node:sqlite)

Only `tools/` changes files or runs processes, and every call passes through `PermissionManager`. `agent/`, `context/` and `memory/` do not import Ollama code. Logic that does not need `vscode` must not import it, so it can be unit tested.

## 3. Key interfaces (to be written in Phase 1)

```ts
export interface LLMProvider {
  readonly id: string;
  health(signal: AbortSignal): Promise<HealthResult>;
  listModels(signal: AbortSignal): Promise<ModelInfo[]>;
  inspect(model: string, signal: AbortSignal): Promise<ModelCapabilities>;
  chat(request: ChatRequest, signal: AbortSignal): AsyncIterable<ChatChunk>;
}

export interface Tool<I, O> {
  name: string;
  permission: 'read' | 'write' | 'execute' | 'destructive';
  parse(input: unknown): I; // throws on invalid input
  run(input: I, ctx: ToolContext): Promise<ToolResult<O>>;
}
```

## 4. Context budget

Ollama is called on the native `/api/chat` with `options.num_ctx` set on every request. The budget is enforced before sending, so important text is not cut off silently.

| Part | 4K | 8K |
|---|---|---|
| System rules and schema | 500 | 600 |
| Memory | 200 | 400 |
| Task and active requirements | 400 | 900 |
| File excerpts | 1600 | 3800 |
| Conversation summary and recent turns | 300 | 700 |
| Reserved for output | 1096 | 1792 |

Before sending, tokens are **estimated** from characters and labelled as estimates. After each reply, `prompt_eval_count` and `eval_count` give the reported values, which also calibrate the estimate.

About 1,100 output tokens is a short file. Large files are planned as smaller modules. A reply that stops because of length is continued or regenerated, never saved as complete.

## 5. Editing
- New or small files: whole-file generation.
- Existing files: exact search/replace blocks. The search text must match exactly once, otherwise the edit is rejected and retried.
- All edits go to a virtual document, are shown in the VS Code diff view, and are applied with `WorkspaceEdit` only after approval.
- If the file changed after the proposal was made, the proposal is discarded.

## 6. Technology choices

| Need | Choice | Reason |
|---|---|---|
| VS Code | `^1.103.0` | Extension host new enough for `node:sqlite` |
| Database | `node:sqlite` | No native module, so no Electron ABI rebuilds |
| Bundler | esbuild | Small and fast |
| Tests | Vitest, plus `@vscode/test-electron` | Unit and real-host tests |
| UI | No framework | Fewer dependencies, easier to learn |
| File discovery | `workspace.findFiles` | Supported public API |
| Text search | `rg` if on PATH, else TypeScript search | VS Code's bundled ripgrep is not a public API |
| Commands | `child_process` | Reliable exit codes and cancellation |
| User's terminals | Shell integration events | Only sees commands run while DevMate is listening, and only with shell integration on |

For runtime errors from older terminal output, the user pastes the text.

## 7. Folder structure
As in your specification, with two additions: `src/agent/workflows/` and `src/llm/ActionProtocol.ts`. Files are created only when their phase needs them.
