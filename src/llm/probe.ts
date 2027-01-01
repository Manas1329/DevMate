import { ChatRequest, LLMProvider } from './LLMProvider';

const SCHEMA = {
  type: 'object',
  properties: { action: { type: 'string', enum: ['read_file', 'list_files'] }, path: { type: 'string' } },
  required: ['action', 'path'],
};

async function run(provider: LLMProvider, request: ChatRequest, signal: AbortSignal) {
  let text = '';
  let speed: number | undefined;
  for await (const chunk of provider.chat(request, signal)) {
    if (chunk.type === 'text') text += chunk.text;
    else speed = chunk.stats.tokensPerSecond;
  }
  return { text, speed };
}

/** One structured-output check and one speed sample. A pass is evidence, not a guarantee. */
export async function probeModel(provider: LLMProvider, model: string, numCtx: number, signal: AbortSignal) {
  const ask = (content: string, format?: object) =>
    run(provider, { model, numCtx, maxTokens: 150, format, messages: [{ role: 'user', content }] }, signal);
  const action = await ask('Choose the action that reads the file Main.java. Reply in JSON.', SCHEMA);
  let structured = false;
  try {
    const value = JSON.parse(action.text) as { action?: unknown; path?: unknown };
    structured = value.action === 'read_file' && value.path === 'Main.java';
  } catch { /* invalid JSON is a failed check */ }
  const sample = await ask('List 10 Java keywords with a short explanation of each.');
  return { structured, speed: sample.speed };
}
