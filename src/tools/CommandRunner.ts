import { spawn } from 'node:child_process';

export interface CommandResult { code: number; output: string }

/** No shell, so file names are never interpreted as commands. */
export function runCommand(command: string, args: string[], cwd: string, signal: AbortSignal, timeoutMs = 60_000): Promise<CommandResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd, shell: false, windowsHide: true, signal: AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]) });
    let output = '';
    const collect = (data: Buffer) => { output = (output + data.toString()).slice(-8000); };
    child.stdout.on('data', collect);
    child.stderr.on('data', collect);
    child.on('error', (error: NodeJS.ErrnoException) => reject(
      error.code === 'ENOENT' ? new Error(`"${command}" was not found on PATH.`)
        : error.name === 'AbortError' ? new Error(signal.aborted ? 'Stopped.' : 'The command timed out.') : error));
    child.on('close', (code) => resolve({ code: code ?? 1, output: output.trim() }));
  });
}
