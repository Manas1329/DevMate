import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ChatSession, fitContext } from '../../src/agent/ChatSession';
import { localEndpoint, OllamaProvider } from '../../src/llm/providers/OllamaProvider';

// A stand-in Ollama, so tests need no model.
const server = createServer((req, res) => {
  if (req.url === '/api/tags') {
    return res.end(JSON.stringify({ models: [{ name: 'test:1' }, { name: 'big:cloud' }, { name: 'r', remote_host: 'x' }] }));
  }
  let body = '';
  req.on('data', (d) => (body += d));
  req.on('end', () => {
    res.write('{"message":{"content":"Hel"}}\n{"message":{"con');
    if (body.includes('STALL_HERE')) return;
    res.end('tent":"lo"}}\n{"done":true,"prompt_eval_count":5,"eval_count":2}\n');
  });
});
let provider: OllamaProvider;
beforeAll(async () => {
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  provider = new OllamaProvider(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
});
afterAll(() => { server.closeAllConnections(); server.close(); });

const settings = () => ({ provider, model: 'test:1', numCtx: 4096 });

describe('local only', () => {
  it('rejects remote endpoints', () => {
    for (const url of ['https://example.com', 'http://192.168.1.5:11434', 'http://localhost.evil.com']) {
      expect(() => localEndpoint(url)).toThrow();
    }
  });
  it('hides cloud models', async () => {
    expect(await provider.listModels(new AbortController().signal)).toEqual(['test:1']);
  });
});

describe('chat', () => {
  it('assembles a reply split across packets', async () => {
    const session = new ChatSession();
    await session.send('hi', settings(), () => {}, () => {});
    expect(session.turns[1].content).toBe('Hello');
    expect(session.turns[1].note).toContain('Prompt 5, reply 2');
  });
  it('stops and keeps the partial reply', async () => {
    const session = new ChatSession();
    await session.send('STALL_HERE', settings(), () => {}, () => session.stop());
    expect(session.turns[1]).toMatchObject({ content: 'Hel', note: 'Stopped.' });
    expect(session.busy).toBe(false);
  });
  it('stops even if the provider ignores cancellation', async () => {
    const never = new Promise<never>(() => {});
    const stuck = { listModels: () => never, chat: () => { throw new Error('unused'); } };
    const session = new ChatSession();
    const run = session.send('hi', { ...settings(), provider: stuck }, () => {}, () => {});
    session.stop();
    await run;
    expect(session.turns[1].note).toBe('Stopped.');
    expect(session.busy).toBe(false);
  });
  it('drops old turns but refuses to cut the newest', () => {
    const long = 'x'.repeat(7000);
    const turns = [{ role: 'user' as const, content: long }, { role: 'user' as const, content: long }];
    expect(fitContext(turns, 3000).dropped).toBe(1);
    expect(() => fitContext(turns, 500)).toThrow(/too long/);
  });
});
