import { randomBytes } from 'node:crypto';
import * as vscode from 'vscode';
import { ChatSession } from '../agent/ChatSession';
import { buildContext } from '../context/ContextRetriever';
import { snapshot } from '../tools/VSCodeTools';
import { apply, backup, closeDiffs, undo, debugStep, DebugRun, startDebug, Proposal, propose, showDiff } from '../tools/ProposalTools';
import { approveSpec, createSpec, openReview, pickSpecFile } from '../tools/SpecTools';
import { probeModel } from '../llm/probe';
import { OllamaProvider } from '../llm/providers/OllamaProvider';
import type { ConversationRepository } from '../storage/ConversationRepository';
import { CONTEXT_SIZES, FromWebview, Mode, parseWebviewMessage, ToWebview } from './messages/protocol';

export class WebviewProvider implements vscode.WebviewViewProvider {
  static readonly viewId = 'devmate.sidebar';
  private view?: vscode.WebviewView;
  private mode: Mode = 'ask';
  private readonly session = new ChatSession();
  private models: string[] = [];
  private report = '';
  private testing = false;
  private proposal?: Proposal;
  private lastApplied?: Proposal;

  constructor(
    private readonly extensionUri: vscode.Uri,
    private readonly log: vscode.LogOutputChannel,
    private readonly history?: ConversationRepository,
    private readonly storage?: vscode.Uri,
  ) {}

  resolveWebviewView(view: vscode.WebviewView): void {
    this.view = view;
    view.webview.options = {
      enableScripts: true,
      localResourceRoots: [vscode.Uri.joinPath(this.extensionUri, 'dist')],
    };
    view.webview.onDidReceiveMessage((raw: unknown) => {
      const message = parseWebviewMessage(raw);
      if (!message) return;
      this.handle(message).catch((error: unknown) => {
        const text = error instanceof Error ? error.message : String(error);
        this.log.error(text);
        void vscode.window.showErrorMessage(`DevMate: ${text}`);
        this.sendState();
      });
    });
    view.onDidDispose(() => (this.view = undefined));
    view.webview.html = this.html(view.webview);
  }

  sendState(): void {
    this.post({
      type: 'state',
      mode: this.mode,
      workspace: vscode.workspace.name ?? null,
      busy: this.session.busy,
      turns: this.session.turns,
      model: this.model(),
      models: this.models,
      numCtx: this.numCtx(),
      report: this.report,
      chats: this.history?.list(this.workspaceKey()) ?? [],
      chatId: this.session.id,
      specs: this.history?.listSpecs(this.workspaceKey()) ?? [],
      canUndo: this.lastApplied !== undefined,
      proposal: this.proposal ? { label: this.proposal.label, isNew: this.proposal.isNew } : null,
    });
  }

  private async handle(message: FromWebview): Promise<void> {
    switch (message.type) {
      case 'copy':
        return void (await vscode.env.clipboard.writeText(message.text));
      case 'ready':
        this.sendState();
        this.models = await this.provider().listModels(AbortSignal.timeout(5000)).catch(() => []);
        break;
      case 'setMode':
        this.mode = message.mode;
        if (this.mode !== 'edit') await this.discard();
        break;
      case 'stop': this.session.stop(); break;
      case 'newChat':
      case 'loadChat':
        this.save();
        await this.discard();
        this.session.clear();
        if (message.type === 'loadChat' && this.history) {
          const turns = this.history.load(message.text);
          if (turns.length) this.session.load(message.text, turns);
        }
        this.mode = 'ask';
        break;
      case 'deleteChat': {
        const answer = await vscode.window.showWarningMessage('Delete this conversation?', { modal: true }, 'Delete');
        if (answer !== 'Delete') break;
        this.history?.delete(message.text);
        if (message.text === this.session.id) this.session.clear();
        break;
      }
      case 'setModel':
        if (this.models.includes(message.text)) await this.setConfig('model', message.text);
        break;
      case 'setContext': await this.setConfig('contextWindow', message.size); break;
      case 'testModel': await this.test(); break;
      case 'diff':
        if (this.proposal) await showDiff(this.proposal);
        break;
      case 'reject': await this.discard(); break;
      case 'apply': {
        const proposal = this.proposal;
        if (!proposal || this.mode === 'ask') break;
        this.proposal = undefined; // one click, one write
        await closeDiffs();
        if (this.storage) await backup(proposal, this.storage);
        await apply(proposal);
        this.lastApplied = proposal;
        this.session.turns.push({ role: 'assistant', content: `Applied changes to ${proposal.label}. ${proposal.debug ? 'Checking it now.' : 'Not compiled or tested.'}` });
        this.save();
        if (proposal.debug) await this.debug({ ...proposal.debug, attempt: proposal.debug.attempt + 1 }, 'Check the fix');
        break;
      }
      case 'specImport':
      case 'specText': {
        if (!this.history || !this.storage) throw new Error('Specifications need the history database.');
        const source = message.type === 'specText' ? { name: message.text.trim().split('\n')[0].replace(/^#+\s*/, '').slice(0, 50), text: message.text }
          : await pickSpecFile();
        if (!source) break;
        const model = { provider: this.provider(), model: this.model(), numCtx: this.numCtx() };
        const spec = await createSpec(this.history, this.storage, this.workspaceKey(), source.name, source.text, model);
        if (spec) await openReview(this.storage, spec.id);
        break;
      }
      case 'specReview':
        if (this.storage && this.history?.getSpec(message.text)) await openReview(this.storage, message.text);
        break;
      case 'specApprove':
        if (this.storage && this.history) await approveSpec(this.history, this.storage, this.workspaceKey(), message.text);
        break;
      case 'undo': {
        const last = this.lastApplied;
        if (!last || this.session.busy || !(await undo(last))) break;
        this.lastApplied = undefined;
        this.session.turns.push({ role: 'assistant', content: `Undid the change to ${last.label}.` });
        this.save();
        break;
      }
      case 'debug': {
        if (this.session.busy) break;
        if (this.mode !== 'edit') {
          void vscode.window.showInformationMessage('Switch DevMate to Edit mode to use Debug.');
          break;
        }
        await this.discard();
        const run = await startDebug(message.text.trim(), this.retries());
        if (run) await this.debug(run, message.text.trim() || 'Debug this project');
        break;
      }
      case 'send':
        if (this.session.busy) break;
        await this.discard(); // a pending proposal never outlives the next message
        if (this.mode === 'agent') {
          await this.session.task(message.text,
            async () => 'Agent mode is not built yet, so nothing was done. Use Edit or Ask.', () => this.sendState());
          this.save();
          break;
        }
        if (this.mode === 'edit') {
          await this.session.task(message.text, async (signal) => {
            const model = { provider: this.provider(), model: this.model(), numCtx: this.numCtx() };
            const proposal = await propose(model, message.text, signal,
              (text) => { this.log.info(text); this.post({ type: 'status', text }); });
            signal.throwIfAborted();
            if (!proposal) return 'Cancelled. Nothing was changed.';
            this.proposal = proposal;
            await showDiff(proposal);
            return `Proposed ${proposal.isNew ? '' : 'changes to '}${proposal.label}. Review the diff, then Apply or Reject.`;
          }, () => this.sendState());
          this.save();
          break;
        }
        await this.session.send(message.text,
          {
            provider: this.provider(), model: this.model(), numCtx: this.numCtx(),
            context: async (question, maxChars) => {
              if (!this.config().get('includeProjectContext', true)) return undefined;
              try {
                const project = await snapshot();
                return project && buildContext(question, project, maxChars);
              } catch (error) {
                this.log.error(`Project context unavailable: ${String(error)}`);
                return undefined;
              }
            },
          },
          () => { this.save(); this.sendState(); },
          (text) => this.post({ type: 'delta', text }),
          (text) => { this.log.info(text); this.post({ type: 'status', text }); });
        this.save();
        break;
    }
    this.sendState();
  }

  private async debug(run: DebugRun, label: string): Promise<void> {
    await this.session.task(label, async (signal) => {
      const model = { provider: this.provider(), model: this.model(), numCtx: this.numCtx() };
      const result = await debugStep(model, run, this.retries(), signal,
        (text) => { this.log.info(text); this.post({ type: 'status', text }); });
      signal.throwIfAborted();
      this.proposal = result.proposal;
      if (result.proposal) await showDiff(result.proposal);
      return result.message;
    }, () => this.sendState());
    this.save();
  }

  private retries(): number { return this.config().get('debugRetries', 3); }

  private async discard(): Promise<void> {
    this.proposal = undefined;
    await closeDiffs();
  }

  private async test(): Promise<void> {
    if (this.testing) return;
    this.testing = true;
    const model = this.model();
    const controller = new AbortController();
    try {
      await vscode.window.withProgress(
        { location: vscode.ProgressLocation.Notification, title: `Testing ${model}`, cancellable: true },
        async (progress, token) => {
          token.onCancellationRequested(() => controller.abort());
          const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(600_000)]);
          const provider = this.provider();
          const lines = [`Model: ${model}`];
          for (const size of CONTEXT_SIZES) {
            progress.report({ message: `context ${size}` });
            const { structured, speed } = await probeModel(provider, model, size, signal);
            const gpu = await provider.gpuPercent(model, signal);
            lines.push(`Context ${size}: JSON action ${structured ? 'passed' : 'FAILED'}, ` +
              `${speed?.toFixed(1) ?? 'n/a'} tokens/sec, ${gpu === undefined ? 'GPU share n/a' : `${gpu}% in GPU memory`}`);
            this.report = lines.join('\n');
            this.log.info(lines[lines.length - 1]);
            this.sendState();
          }
        });
    } catch (error) {
      if (!controller.signal.aborted) throw error;
    } finally {
      this.testing = false;
    }
  }

  private save(): void {
    this.history?.save(this.session.id, this.workspaceKey(), this.session.turns);
  }

  private workspaceKey(): string {
    return vscode.workspace.workspaceFolders?.[0]?.uri.toString() ?? '';
  }

  private config(): vscode.WorkspaceConfiguration { return vscode.workspace.getConfiguration('devmate'); }
  private model(): string { return this.config().get('model', 'qwen2.5-coder:3b'); }
  private numCtx(): number { return this.config().get('contextWindow', 4096); }
  private provider(): OllamaProvider {
    return new OllamaProvider(this.config().get('ollama.endpoint', 'http://127.0.0.1:11434'));
  }
  private async setConfig(key: string, value: unknown): Promise<void> {
    await this.config().update(key, value, vscode.ConfigurationTarget.Global);
  }

  private post(message: ToWebview): void {
    void this.view?.webview.postMessage(message);
  }

  private html(webview: vscode.Webview): string {
    const asset = (name: string) =>
      webview.asWebviewUri(vscode.Uri.joinPath(this.extensionUri, 'dist', name)).toString();
    const nonce = randomBytes(16).toString('base64');
    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource}; script-src 'nonce-${nonce}';">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <link rel="stylesheet" href="${asset('webview.css')}">
</head>
<body>
  <nav aria-label="DevMate sections"></nav>
  <main></main>
  <script nonce="${nonce}" src="${asset('webview.js')}"></script>
</body>
</html>`;
  }
}
