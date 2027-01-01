import * as vscode from 'vscode';
import { groundPath, namedFile, suggestPath, writeFile, Model } from '../agent/workflows/proposeFile';
import { redact, resolveForWrite } from '../safety/paths';
import { snapshot } from './VSCodeTools';

export interface Proposal { uri: vscode.Uri; label: string; base: string | null; content: string }

const previews = new Map<string, string>();
export const previewProvider: vscode.TextDocumentContentProvider = {
  provideTextDocumentContent: (uri) => previews.get(uri.toString()) ?? '',
};

async function currentText(uri: vscode.Uri): Promise<string | null> {
  try {
    await vscode.workspace.fs.stat(uri);
  } catch (error) {
    if (error instanceof vscode.FileSystemError && error.code === 'FileNotFound') return null;
    throw error;
  }
  return (await vscode.workspace.openTextDocument(uri)).getText();
}

export async function closeDiffs(): Promise<void> {
  const tabs = vscode.window.tabGroups.all.flatMap((group) => group.tabs)
    .filter((tab) => tab.input instanceof vscode.TabInputTextDiff && tab.input.modified.scheme === 'devmate');
  if (tabs.length) await vscode.window.tabGroups.close(tabs);
  previews.clear();
}

/** Builds a proposal. Writes nothing. */
export async function propose(model: Model, request: string, signal: AbortSignal, status: (s: string) => void): Promise<Proposal | undefined> {
  if (!vscode.workspace.isTrusted) throw new Error('Trust this workspace before DevMate changes files.');
  const folder = vscode.workspace.workspaceFolders?.[0];
  const editor = vscode.window.activeTextEditor;
  const open = editor?.document.uri.scheme === 'file' && folder ? vscode.workspace.asRelativePath(editor.document.uri, false) : undefined;

  status('Choosing a file name');
  const named = namedFile(request);
  const raw = named ?? await suggestPath(model, request, open, signal);
  const suggested = groundPath(raw, (await snapshot())?.files ?? [], named !== undefined);
  signal.throwIfAborted();

  let uri: vscode.Uri;
  let label: string;
  if (folder) {
    const answer = await vscode.window.showInputBox({ prompt: 'File to create or change', value: suggested, ignoreFocusOut: true });
    if (!answer?.trim()) return undefined;
    label = answer.trim();
    uri = vscode.Uri.file(resolveForWrite(folder.uri.fsPath, label));
  } else {
    const chosen = await vscode.window.showSaveDialog({ title: 'Save new file as', saveLabel: 'Choose' });
    if (!chosen) return undefined;
    uri = chosen;
    label = chosen.fsPath.split(/[\\/]/).pop() ?? 'file';
  }
  signal.throwIfAborted();

  const base = await currentText(uri);
  // Redacted text must never be written back, so such files are refused.
  if (base !== null && redact(base) !== base) throw new Error('This file seems to contain a secret, so DevMate will not rewrite it.');
  status(`Writing ${label}`);
  return { uri, label, base, content: await writeFile(model, request, label, base, signal) };
}

export async function showDiff(p: Proposal): Promise<void> {
  const stamp = Date.now();
  const side = (name: string, text: string) => {
    const uri = vscode.Uri.from({ scheme: 'devmate', path: `/${name}/${p.label}`, query: String(stamp) });
    previews.set(uri.toString(), text);
    return uri;
  };
  await vscode.commands.executeCommand('vscode.diff', side('before', p.base ?? ''), side('after', p.content), `DevMate: ${p.label}`);
}

export async function apply(p: Proposal): Promise<void> {
  if (!vscode.workspace.isTrusted) throw new Error('This workspace is not trusted.');
  if ((await currentText(p.uri)) !== p.base) throw new Error('The file changed after this proposal. Nothing was written; ask again.');
  const edit = new vscode.WorkspaceEdit();
  let wasDirty = false;
  if (p.base === null) {
    edit.createFile(p.uri, { overwrite: false });
    edit.insert(p.uri, new vscode.Position(0, 0), p.content);
  } else {
    const document = await vscode.workspace.openTextDocument(p.uri);
    wasDirty = document.isDirty;
    edit.replace(p.uri, new vscode.Range(0, 0, document.lineCount, 0), p.content);
  }
  if (!(await vscode.workspace.applyEdit(edit))) throw new Error('VS Code could not apply the change.');
  const document = await vscode.workspace.openTextDocument(p.uri);
  // A file with your own unsaved changes is left for you to save.
  if (!wasDirty && !(await document.save())) throw new Error('Applied in the editor, but saving failed.');
  await vscode.window.showTextDocument(document);
}
