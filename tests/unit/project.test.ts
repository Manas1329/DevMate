import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { buildContext } from '../../src/context/ContextRetriever';
import { redact, resolveForWrite, resolveInside } from '../../src/safety/paths';
import { readText } from '../../src/tools/FileTools';

const base = mkdtempSync(join(tmpdir(), 'devmate-'));
const root = join(base, 'project');
mkdirSync(root);
mkdirSync(join(base, 'outside'));
writeFileSync(join(base, 'outside', 'private.txt'), 'x');
writeFileSync(join(root, '.env'), 'KEY=abc');
writeFileSync(join(root, 'Library.java'), 'class Library { void lendBook() {} }');
writeFileSync(join(root, 'Other.java'), 'class Other {}');
symlinkSync(join(base, 'outside'), join(root, 'link'), 'junction');
afterAll(() => rmSync(base, { recursive: true, force: true }));

describe('safety', () => {
  it('blocks escapes and secrets', () => {
    for (const bad of ['../outside/private.txt', 'link/private.txt', '.env', '//server/share', 'a.txt:stream', 'NUL']) {
      expect(() => resolveInside(root, bad), bad).toThrow();
    }
    expect(readText(root, '.env')).toBeUndefined();
    expect(readText(root, 'Library.java')).toContain('lendBook');
  });
  it('guards new files', () => {
    for (const bad of ['../x.txt', 'link/new.txt', '.env', '.git/config', '.']) {
      expect(() => resolveForWrite(root, bad), bad).toThrow();
    }
    expect(resolveForWrite(root, 'src/New.java')).toContain('New.java');
  });
  it('redacts obvious secrets', () => {
    expect(redact('password = "hunter22222"')).toBe('password = "[removed]"');
  });
});

describe('retrieval', () => {
  const project = { files: ['.env', 'Library.java', 'Other.java'], problems: [], read: (p: string) => readText(root, p) };
  it('picks the relevant file and respects the limit', () => {
    const result = buildContext('How does lendBook work?', project, 2000);
    expect(result.used).toEqual(['Library.java', 'Other.java']);
    expect(result.text).not.toContain('.env');
    expect(result.text.length).toBeLessThanOrEqual(2000);
  });
});
