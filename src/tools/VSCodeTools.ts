import { relative, sep, isAbsolute } from 'node:path';
import * as vscode from 'vscode';
import type { ProjectSnapshot } from '../context/ContextRetriever';
import { resolveInside } from '../safety/paths';
import { readText } from './FileTools';

const EXCLUDE = '**/{.git,node_modules,build,dist,out,target,bin,obj,.venv,venv,__pycache__,coverage}/**';

export async function snapshot(): Promise<ProjectSnapshot | undefined> {
  const folder = vscode.workspace.workspaceFolders?.[0];
  if (!folder || folder.uri.scheme !== 'file') return undefined;
  const root = folder.uri.fsPath;
  const local = (uri: vscode.Uri) => {
    const rel = relative(root, uri.fsPath);
    return uri.scheme === 'file' && rel && !rel.startsWith(`..${sep}`) && !isAbsolute(rel) ? rel.split(sep).join('/') : undefined;
  };

  const found = await vscode.workspace.findFiles(new vscode.RelativePattern(folder, '**/*'), EXCLUDE, 2000);
  const files = found.map(local).filter((p): p is string => !!p).sort();

  let active: ProjectSnapshot['active'];
  const editor = vscode.window.activeTextEditor;
  const path = editor && local(editor.document.uri);
  if (editor && path) {
    try {
      resolveInside(root, path);
      // The editor buffer includes unsaved changes.
      active = { path, text: editor.document.getText(), selection: editor.document.getText(editor.selection) };
    } catch { /* sensitive, outside the workspace, or not saved yet */ }
  }

  const problems = vscode.languages.getDiagnostics()
    .flatMap(([uri, list]) => {
      const file = local(uri);
      return file ? list
        .filter((d) => d.severity <= vscode.DiagnosticSeverity.Warning)
        .map((d) => ({ severity: d.severity, line: `${file}:${d.range.start.line + 1} ${d.message}` })) : [];
    })
    .sort((a, b) => a.severity - b.severity)
    .slice(0, 15)
    .map((p) => p.line);

  return { files, active, problems, read: (p) => readText(root, p) };
}
