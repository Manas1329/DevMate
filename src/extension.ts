import { mkdirSync } from 'node:fs';
import * as vscode from 'vscode';
import { previewProvider } from './tools/ProposalTools';
import { ConversationRepository } from './storage/ConversationRepository';
import { WebviewProvider } from './webview/WebviewProvider';

export function activate(context: vscode.ExtensionContext): void {
  const log = vscode.window.createOutputChannel('DevMate', { log: true });
  let history: ConversationRepository | undefined;
  try {
    mkdirSync(context.globalStorageUri.fsPath, { recursive: true });
    history = new ConversationRepository(vscode.Uri.joinPath(context.globalStorageUri, 'devmate.db').fsPath);
    context.subscriptions.push({ dispose: () => history?.close() });
  } catch (error) {
    log.error(String(error));
    void vscode.window.showWarningMessage('DevMate cannot save chat history. See the DevMate output log.');
  }
  const provider = new WebviewProvider(context.extensionUri, log, history, context.globalStorageUri);
  context.subscriptions.push(
    log,
    vscode.workspace.registerTextDocumentContentProvider('devmate', previewProvider),
    vscode.window.registerWebviewViewProvider(WebviewProvider.viewId, provider),
    vscode.workspace.onDidChangeWorkspaceFolders(() => provider.sendState()),
  );
}

export function deactivate(): void {}
