import * as vscode from 'vscode';
import { checkRemovals, completePlan, groundPath, isProjectRequest, namedFile, planProject, suggestPath, writeFile, Model } from '../agent/workflows/proposeFile';
import { redact, resolveForWrite } from '../safety/paths';
import { detectCheck, failingFile, rankFiles, Check } from '../agent/workflows/debug';
import { runCommand } from './CommandRunner';
import { snapshot } from './VSCodeTools';

export interface Change { uri: vscode.Uri; path: string; base: string | null; content: string }
export interface DebugRun { root: string; check: Check; attempt: number; description: string }
export interface Proposal { label: string; isNew: boolean; files: Change[]; debug?: DebugRun }

/** Asks once before DevMate runs anything. The approval covers this debugging run only. */
export async function startDebug(description: string, maxAttempts: number): Promise<DebugRun | undefined> {
  if (!vscode.workspace.isTrusted) throw new Error('Trust this workspace before DevMate runs commands.');
  const root = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
  const check = detectCheck((await snapshot())?.files ?? []);
  if (!root || !check) throw new Error('Debug currently needs a folder containing Java or Python files.');
  if (vscode.workspace.textDocuments.some((d) => d.isDirty)) throw new Error('Save your files first, so the check sees your latest code.');
  const answer = await vscode.window.showWarningMessage(`Run ${check.label} in this folder?`,
    { modal: true, detail: `${check.command} ${check.args.join(' ')}\n\nIt reruns after each fix you apply, up to ${maxAttempts} attempts.` }, 'Run');
  return answer === 'Run' ? { root, check, attempt: 1, description } : undefined;
}

/** Compiles, then either reports the outcome or proposes a fix. */
export async function debugStep(model: Model, run: DebugRun, maxAttempts: number, signal: AbortSignal,
  status: (s: string) => void): Promise<{ message: string; proposal?: Proposal }> {
  status(`Running ${run.check.label}`);
  const { code, output } = await runCommand(run.check.command, run.check.args, run.root, signal);
  const fixing = run.attempt > 1;
  if (code === 0 && (fixing || !run.description)) {
    // A successful compile says nothing about a behaviour you reported.
    const message = run.description
      ? `It compiles after the change (${run.check.label}). DevMate cannot tell whether the problem is fixed, so run the program and check.`
      : `${fixing ? 'Compile error fixed' : 'No compile errors'}: ${run.check.label} succeeded. Runtime behaviour was not tested.`;
    return { message };
  }
  if (run.attempt > maxAttempts) return { message: `Not fixed after ${maxAttempts} attempts. Latest output:\n${output.slice(0, 1500)}` };

  const project = await snapshot();
  const files = project?.files ?? [];
  const problem = code === 0 ? run.description : `${output.slice(0, 2500)}\n${run.description}`;
  let path = failingFile(problem, files);
  if (!path) {
    // A behaviour report names no file, so suggest one and let you decide.
    const sources = files.filter((f) => run.check.args.includes(`./${f}`));
    const ranked = rankFiles(run.description, sources.map((f) => ({ path: f, text: project!.read(f) ?? '' })));
    path = await vscode.window.showQuickPick(ranked,
      { title: 'Which file should DevMate fix? The closest match is first.', ignoreFocusOut: true });
    if (!path) return { message: 'Cancelled. Nothing was changed.' };
  }
  if (!files.includes(path)) return { message: `Could not tell which file to fix. Output:\n${problem.slice(0, 1500)}` };

  const uri = vscode.Uri.file(resolveForWrite(run.root, path));
  const base = await currentText(uri);
  if (base === null || redact(base) !== base) throw new Error(`DevMate will not rewrite ${path}.`);
  const extension = path.slice(path.lastIndexOf('.'));
  const related = files.filter((f) => f !== path && f.endsWith(extension))
    .map((f) => `// ${f}\n${redact(project!.read(f) ?? '')}`).join('\n').slice(0, 5000);
  status(`Fixing ${path} (attempt ${run.attempt} of ${maxAttempts})`);
  const content = await writeFile(model, `Fix this error with the smallest change.\n${problem}\n\nOther files, for reference:\n${related}`,
    path, base, signal);
  checkRemovals(base, content, run.description);
  if (content.trim() === base.trim()) return { message: `The model proposed no change to ${path}. Output:\n${output.slice(0, 1500)}` };
  return {
    message: `${code === 0 ? 'Reported problem' : `Compile failed:\n${output.slice(0, 800)}`}\n\nProposed fix for ${path} (attempt ${run.attempt}). It is not verified until you apply it.`,
    proposal: { label: path, isNew: false, files: [{ uri, path, base, content }], debug: run },
  };
}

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
  const content = await writeFile(model, prompt, label, base, signal, request);
  if (base !== null) checkRemovals(base, content, request);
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

const sameText = (a: string | null, b: string | null) => a?.replace(/\r\n/g, '\n') === b?.replace(/\r\n/g, '\n');

/** Restores the files of one applied change, only if nobody has edited them since. */
export async function undo(p: Proposal): Promise<boolean> {
  for (const file of p.files) {
    if (!sameText(await currentText(file.uri), file.content)) {
      throw new Error(`${file.path} was edited after DevMate changed it, so Undo will not overwrite it.`);
    }
  }
  const names = p.files.map((f) => `${f.base === null ? 'Delete' : 'Restore'} ${f.path}`).join('\n');
  const answer = await vscode.window.showWarningMessage('Undo the last DevMate change?', { modal: true, detail: names }, 'Undo');
  if (answer !== 'Undo') return false;
  const edit = new vscode.WorkspaceEdit();
  for (const file of p.files) {
    if (file.base === null) edit.deleteFile(file.uri);
    else edit.replace(file.uri, new vscode.Range(0, 0, (await vscode.workspace.openTextDocument(file.uri)).lineCount, 0), file.base);
  }
  if (!(await vscode.workspace.applyEdit(edit))) throw new Error('VS Code could not undo the change.');
  for (const file of p.files) {
    if (file.base !== null) await (await vscode.workspace.openTextDocument(file.uri)).save();
  }
  return true;
}

/** A copy of the originals on disk, written before anything changes. */
export async function backup(p: Proposal, storage: vscode.Uri): Promise<void> {
  const folder = vscode.Uri.joinPath(storage, 'backups');
  await vscode.workspace.fs.createDirectory(folder);
  const data = p.files.map((f) => ({ path: f.uri.fsPath, before: f.base }));
  await vscode.workspace.fs.writeFile(vscode.Uri.joinPath(folder, `${Date.now()}.json`), Buffer.from(JSON.stringify(data, null, 2)));
}
