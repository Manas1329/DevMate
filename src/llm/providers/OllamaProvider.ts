import { IncomingMessage, request as httpRequest } from 'node:http';
import { ChatChunk, ChatRequest, LLMProvider } from '../LLMProvider';

interface TagEntry { name: string; remote_host?: string; remote_model?: string }
interface ChatLine {
  message?: { content?: string }; error?: string; done?: boolean; done_reason?: string;
  prompt_eval_count?: number; eval_count?: number; eval_duration?: number;
}

export function localEndpoint(value: string): string {
  const url = new URL(value);
  if (url.protocol !== 'http:' || !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)) {
    throw new Error('The Ollama endpoint must be a local http address, such as http://127.0.0.1:11434.');
  }
  return url.origin;
}

export class OllamaProvider implements LLMProvider {
  private readonly base: string;

  constructor(endpoint: string) {
    this.base = localEndpoint(endpoint);
  }

  async listModels(signal: AbortSignal): Promise<string[]> {
    const response = await this.request('/api/tags', signal);
    let text = '';
    for await (const part of response) text += part;
    const body = JSON.parse(text) as { models?: TagEntry[] };
    return (body.models ?? [])
      .filter((m) => !m.remote_host && !m.remote_model && !/[:-]cloud$/.test(m.name))
      .map((m) => m.name);
  }

  /** Share of the loaded model held in GPU memory. */
  async gpuPercent(model: string, signal: AbortSignal): Promise<number | undefined> {
    let text = '';
    for await (const part of await this.request('/api/ps', signal)) text += part;
    const body = JSON.parse(text) as { models?: { name: string; size?: number; size_vram?: number }[] };
    const found = body.models?.find((m) => m.name === model);
    return found?.size ? Math.round(((found.size_vram ?? 0) / found.size) * 100) : undefined;
  }

  async *chat(request: ChatRequest, signal: AbortSignal): AsyncIterable<ChatChunk> {
    const response = await this.request('/api/chat', signal, JSON.stringify({
        model: request.model,
        messages: request.messages,
        stream: true,
      format: request.format,
        options: { num_ctx: request.numCtx, num_predict: request.maxTokens, temperature: 0.2 },
    }));

    const decoder = new TextDecoder();
    let buffer = '';
    for await (const bytes of response) {
      buffer += decoder.decode(bytes, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';
      for (const line of lines.filter((l) => l.trim())) {
        const data = JSON.parse(line) as ChatLine;
        if (data.error) throw new Error(`Ollama: ${data.error}`);
        if (data.message?.content) yield { type: 'text', text: data.message.content };
        if (data.done) {
          yield {
            type: 'done',
            stats: {
              promptTokens: data.prompt_eval_count,
              outputTokens: data.eval_count,
              tokensPerSecond: data.eval_count && data.eval_duration ? data.eval_count / (data.eval_duration / 1e9) : undefined,
              doneReason: data.done_reason,
            },
          };
          return;
        }
      }
    }
    throw new Error('The reply ended before Ollama said it was complete.');
  }

  // node:http rather than fetch: destroying the request is a direct, reliable cancel.
  private request(path: string, signal: AbortSignal, body?: string): Promise<IncomingMessage> {
    return new Promise((resolve, reject) => {
      const req = httpRequest(this.base + path, { method: body ? 'POST' : 'GET', signal }, (res) => {
        const status = res.statusCode ?? 0;
        if (status >= 200 && status < 300) return resolve(res);
        let text = '';
        res.on('data', (d) => (text += d));
        res.on('end', () => reject(new Error(`Ollama error ${status}: ${text.slice(0, 300)}`)));
        res.on('error', reject);
      });
      req.on('error', (error) => {
        reject(signal.aborted ? error : new Error(`Cannot reach Ollama at ${this.base} (${error.message}). Start the Ollama app, then try again.`));
      });
      req.end(body);
    });
  }
}
