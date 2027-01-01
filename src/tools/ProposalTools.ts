import * as vscode from 'vscode';
import { completePlan, groundPath, isProjectRequest, namedFile, planProject, suggestPath, writeFile, Model } from '../agent/workflows/proposeFile';
import { redact, resolveForWrite } from '../safety/paths';
import { snapshot } from './VSCodeTools';

export interface Change { uri: vscode.Uri; path: string; base: string | null; content: string }
export interface Proposal { label: string; isNew: boolean; files: Change[] }

async function proposeProject(model: Model, request: string, signal: AbortSignal, status: (s: string) => void): Promise<Proposal | undefined> {
  const root = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ??
    (await vscode.window.showOpenDialog({ title: 'Folder for the new project', canSelectFolders: true, canSelectFiles: false }))?.[0]?.fsPath;
  if (!root) return undefined;
  status('Planning the project');
  const plan = completePlan(await planProject(model, request, signal), request);
  const targets = plan.map((f) => ({ ...f, uri: vscode.Uri.file(resolveForWrite(root, f.path)) }));
  for (const t of targets) {
    if ((await currentText(t.uri)) !== null) throw new Error(`${t.path} already exists. Use an empty folder for a new project.`);
  }
  const outline = plan.map((f) => `- ${f.path}: ${f.purpose}. ${f.api}`).join('\n');
  const answer = await vscode.window.showInformationMessage(`Generate these ${plan.length} files?`, { modal: true, detail: plan.map((f) => `${f.path}: ${f.purpose}`).join('\n') }, 'Generate');
  signal.throwIfAborted();
  if (answer !== 'Generate') return undefined;

  const files: Change[] = [];
  for (const [i, t] of targets.entries()) {
    status(`Writing ${t.path} (${i + 1} of ${targets.length})`);
    const written = files.map((f) => `// ${f.path}\n${f.content}`).join('\n').slice(-7000);
    const prompt = `${request}\n\nProject plan:\n${outline}\n\nWrite only ${t.path}. Use the names and signatures exactly as in these files:\n${written}`;
    files.push({ uri: t.uri, path: t.path, base: null, content: await writeFile(model, prompt, t.path, null, signal) });
    signal.throwIfAborted();
  }
  return { label: `${files.length} new files: ${files.map((f) => f.path).join(', ')}`, isNew: true, files };
}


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
  if (isProjectRequest(request)) return proposeProject(model, request, signal, status);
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
  // Show the model neighbouring code so it uses the real class and method names.
  const project = folder ? await snapshot() : undefined;
  const extension = label.slice(label.lastIndexOf('.'));
  const related = (project?.files ?? [])
    .filter((f) => f !== label && f.endsWith(extension))
    .map((f) => { const text = project!.read(f); return text ? `// ${f}\n${redact(text)}` : ''; })
    .join('\n').slice(0, 6000);
  const prompt = related ? `${request}\n\nOther project files, for reference only. Use their exact names and signatures:\n${related}` : request;
  const content = await writeFile(model, prompt, label, base, signal);
  return { label, isNew: base === null, files: [{ uri, path: label, base, content }] };
}

export async function showDiff(p: Proposal): Promise<void> {
  const stamp = Date.now();
  for (const file of p.files) {
    const side = (name: string, text: string) => {
      const uri = vscode.Uri.from({ scheme: 'devmate', path: `/${name}/${file.path}`, query: String(stamp) });
      previews.set(uri.toString(), text);
      return uri;
    };
    await vscode.commands.executeCommand('vscode.diff', side('before', file.base ?? ''), side('after', file.content),
      `DevMate: ${file.path}`, { preview: false });
  }
}

export async function apply(p: Proposal): Promise<void> {
  if (!vscode.workspace.isTrusted) throw new Error('This workspace is not trusted.');
  const edit = new vscode.WorkspaceEdit();
  const dirty = new Set<string>();
  // Check every file before changing any of them.
  for (const file of p.files) {
    if ((await currentText(file.uri)) !== file.base) {
      throw new Error(`${file.path} changed after this proposal. Nothing was written; ask again.`);
    }
    if (file.base === null) {
      edit.createFile(file.uri, { overwrite: false });
      edit.insert(file.uri, new vscode.Position(0, 0), file.content);
    } else {
      const document = await vscode.workspace.openTextDocument(file.uri);
      if (document.isDirty) dirty.add(file.uri.toString());
      edit.replace(file.uri, new vscode.Range(0, 0, document.lineCount, 0), file.content);
    }
  }
  if (!(await vscode.workspace.applyEdit(edit))) throw new Error('VS Code could not apply the change.');
  for (const file of p.files) {
    const document = await vscode.workspace.openTextDocument(file.uri);
    // A file with your own unsaved changes is left for you to save.
    if (!dirty.has(file.uri.toString()) && !(await document.save())) throw new Error(`Saving ${file.path} failed.`);
  }
  await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(p.files[0].uri));
}
