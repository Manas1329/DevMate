import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { LLMProvider } from '../../src/llm/LLMProvider';
import { probeModel } from '../../src/llm/probe';
import { ConversationRepository } from '../../src/storage/ConversationRepository';

const dir = mkdtempSync(join(tmpdir(), 'devmate-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe('history', () => {
  it('survives reopening, stays per workspace and deletes', () => {
    const file = join(dir, 'test.db');
    const turns = [{ role: 'user' as const, content: "it's a test", note: undefined }];
    const first = new ConversationRepository(file);
    first.save('a', 'w1', turns);
    first.save('a', 'w1', turns);
    first.close();
    const repo = new ConversationRepository(file);
    expect(repo.list('w1')).toEqual([{ id: 'a', title: "it's a test" }]);
    expect(repo.list('w2')).toEqual([]);
    expect(repo.load('a')).toEqual(turns);
    repo.delete('a');
    expect(repo.load('a')).toEqual([]);
    repo.close();
  });
});

describe('probe', () => {
  it('fails a model that does not return the requested action', async () => {
    const provider: LLMProvider = {
      listModels: async () => [],
      async *chat() { yield { type: 'text', text: 'Sure! read_file' }; yield { type: 'done', stats: {} }; },
    };
    expect((await probeModel(provider, 'm', 4096, new AbortController().signal)).structured).toBe(false);
  });
});
