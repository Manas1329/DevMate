import { describe, expect, it } from 'vitest';
import { extractCode, groundPath, namedFile, writeFile } from '../../src/agent/workflows/proposeFile';
import { LLMProvider } from '../../src/llm/LLMProvider';

const model = (text: string, doneReason = 'stop') => {
  const provider: LLMProvider = {
    listModels: async () => [],
    async *chat() { yield { type: 'text', text }; yield { type: 'done', stats: { doneReason } }; },
  };
  return { provider, model: 'm', numCtx: 4096 };
};
const signal = new AbortController().signal;

describe('file proposals', () => {
  it('grounds paths in the real project', () => {
    const files = ['Library.java', 'src/app.ts'];
    expect(namedFile('Add a method to Library.java.')).toBe('Library.java');
    expect(groundPath('src/main/java/com/example/Library.java', files, false)).toBe('Library.java');
    expect(groundPath('src/main/java/com/example/Average.java', files, false)).toBe('Average.java');
    expect(groundPath('app.ts', files, true)).toBe('src/app.ts');
    expect(groundPath('tools/new.py', files, true)).toBe('tools/new.py');
  });
  it('extracts the whole block', () => {
    expect(extractCode('```md\na\n```sh\nb\n```\nc\n```')).toBe('a\n```sh\nb\n```\nc\n');
  });
  it('rejects cut-off or unfenced replies', async () => {
    await expect(writeFile(model('```\nx\n```', 'length'), 'r', 'a', null, signal)).rejects.toThrow(/cut off/);
    await expect(writeFile(model('class A {}'), 'r', 'a', null, signal)).rejects.toThrow(/code block/);
  });
});
