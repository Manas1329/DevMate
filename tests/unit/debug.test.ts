import { describe, expect, it } from 'vitest';
import { detectCheck, failingFile } from '../../src/agent/workflows/debug';
import { runCommand } from '../../src/tools/CommandRunner';

const signal = new AbortController().signal;

describe('debugging helpers', () => {
  it('picks a fixed check and the failing file', () => {
    expect(detectCheck(['Main.java', 'a.txt'])).toMatchObject({ command: 'javac', args: ['./Main.java'] });
    expect(detectCheck(['a.txt'])).toBeUndefined();
    expect(failingFile(".\\Library.java:3: error: ';' expected", ['Main.java', 'Library.java'])).toBe('Library.java');
  });
  it('reports exit code and output, and times out', async () => {
    const failed = await runCommand(process.execPath, ['-e', 'console.error("boom"); process.exit(2)'], '.', signal);
    expect(failed).toEqual({ code: 2, output: 'boom' });
    await expect(runCommand(process.execPath, ['-e', 'setInterval(()=>{},1000)'], '.', signal, 200)).rejects.toThrow(/timed out/);
    await expect(runCommand('no-such-tool-xyz', [], '.', signal)).rejects.toThrow(/not found/);
  });
});
