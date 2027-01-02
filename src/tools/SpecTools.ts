import { randomUUID } from 'node:crypto';
import * as vscode from 'vscode';
import { extractRequirements, parseReview, Section, splitSections, toReview } from '../agent/workflows/requirements';
import { LLMProvider } from '../llm/LLMProvider';
import type { ConversationRepository, Spec } from '../storage/ConversationRepository';

const reviewUri = (storage: vscode.Uri, id: string) => vscode.Uri.joinPath(storage, 'specs', `${id}.md`);

export async function pickSpecFile(): Promise<{ name: string; text: string } | undefined> {
  const uri = (await vscode.window.showOpenDialog({ title: 'Import specification', filters: { 'Text or Markdown': ['md', 'txt'] } }))?.[0];
  if (!uri) return undefined;
  const bytes = await vscode.workspace.fs.readFile(uri);
  if (bytes.length > 200_000) throw new Error('The specification is larger than 200 KB. Split it first.');
  return { name: uri.path.split('/').pop() ?? 'spec', text: new TextDecoder().decode(bytes) };
}

export async function createSpec(repo: ConversationRepository, storage: vscode.Uri, workspace: string, name: string, original: string,
  model: { provider: LLMProvider; model: string; numCtx: number }): Promise<Spec | undefined> {
  const controller = new AbortController();
  const sections = splitSections(original);
  if (!sections.length) throw new Error('The specification is empty.');
  try {
    return await vscode.window.withProgress(
      { location: vscode.ProgressLocation.Notification, title: 'Extracting requirements', cancellable: true },
      async (progress, token) => {
        token.onCancellationRequested(() => controller.abort());
        const ask = async (section: Section) => {
          progress.report({ message: section.title });
          let reply = '';
          const format = { type: 'object', properties: { requirements: { type: 'array', items: { type: 'string' } } }, required: ['requirements'] };
          const content = 'List what this section requires to be built, one short item each. Use an empty list if it requires nothing. ' +
            `Reply in JSON.\n# ${section.title}\n${section.text.slice(0, 6000)}`;
          for await (const chunk of model.provider.chat({ model: model.model, numCtx: model.numCtx, maxTokens: 800, format,
            messages: [{ role: 'user', content }] }, controller.signal)) {
            if (chunk.type === 'text') reply += chunk.text;
          }
          try {
            const items = (JSON.parse(reply) as { requirements?: unknown }).requirements;
            return Array.isArray(items) ? items.filter((i): i is string => typeof i === 'string' && !!i.trim()).map((i) => i.replace(/\s+/g, ' ')) : [];
          } catch {
            return []; // reported to you as a section with no requirements
          }
        };
        const { requirements, empty } = await extractRequirements(sections, ask);
        const spec: Spec = { id: randomUUID(), name, original, requirements, approved: false };
        await vscode.workspace.fs.createDirectory(vscode.Uri.joinPath(storage, 'specs'));
        await vscode.workspace.fs.writeFile(reviewUri(storage, spec.id), Buffer.from(toReview(name, sections, requirements, empty)));
        repo.saveSpec(workspace, spec);
        return spec;
      });
  } catch (error) {
    if (controller.signal.aborted) return undefined;
    throw error;
  }
}

export async function openReview(storage: vscode.Uri, id: string): Promise<void> {
  await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(reviewUri(storage, id)), { preview: false });
}

export async function approveSpec(repo: ConversationRepository, storage: vscode.Uri, workspace: string, id: string): Promise<void> {
  const spec = repo.getSpec(id);
  if (!spec) return;
  // The open document includes edits you have not saved yet.
  spec.requirements = parseReview((await vscode.workspace.openTextDocument(reviewUri(storage, id))).getText());
  spec.approved = true;
  repo.saveSpec(workspace, spec);
  void vscode.window.showInformationMessage(`Approved ${spec.requirements.length} requirements.`);
}
