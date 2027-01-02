import { describe, expect, it } from 'vitest';
import { detectCheck, failingFile, rankFiles } from '../../src/agent/workflows/debug';
import { checkRemovals } from '../../src/agent/workflows/proposeFile';
import { runCommand } from '../../src/tools/CommandRunner';

const signal = new AbortController().signal;

describe('debugging helpers', () => {
  it('picks a fixed check and the failing file', () => {
    expect(detectCheck(['Main.java', 'a.txt'])).toMatchObject({ command: 'javac', args: ['./Main.java'] });
    expect(detectCheck(['a.txt'])).toBeUndefined();
    expect(failingFile(".\\Library.java:3: error: ';' expected", ['Main.java', 'Library.java'])).toBe('Library.java');
  });
  it('ranks the file declaring the matching method first', () => {
    const files = [
      { path: 'Main.java', text: 'public static void main(String[] a) { library.returnBook(1); }' },
      { path: 'Library.java', text: 'public void addBook(Book b) {} public void returnBook(int id) {}' },
    ];
    expect(rankFiles("Returning a book doesn't work", files)[0]).toBe('Library.java');
  });
  it('refuses unrequested removals', () => {
    const before = Array.from({ length: 30 }, (_, i) => `// line ${i}`).join('\n');
    expect(() => checkRemovals(before, 'int count() {}', 'Add a method')).toThrow(/removed 30/);
    expect(() => checkRemovals(before, `${before}\nint x;`, 'Add a field')).not.toThrow();
    expect(() => checkRemovals(before, '', 'Delete the comments')).not.toThrow();
  });
  it('reports exit code and output, and times out', async () => {
    const failed = await runCommand(process.execPath, ['-e', 'console.error("boom"); process.exit(2)'], '.', signal);
    expect(failed).toEqual({ code: 2, output: 'boom' });
    await expect(runCommand(process.execPath, ['-e', 'setInterval(()=>{},1000)'], '.', signal, 200)).rejects.toThrow(/timed out/);
    await expect(runCommand('no-such-tool-xyz', [], '.', signal)).rejects.toThrow(/not found/);
  });
});
