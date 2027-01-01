export interface Check { command: string; args: string[]; label: string }

/** Only fixed, known compile checks. The model never chooses a command. */
export function detectCheck(files: string[]): Check | undefined {
  // The ./ prefix stops a file name being read as an option.
  const of = (ext: string) => files.filter((f) => f.endsWith(ext)).map((f) => `./${f}`);
  const java = of('.java');
  if (java.length) return { command: 'javac', args: java, label: `javac (${java.length} files)` };
  const python = of('.py');
  if (python.length) return { command: 'python', args: ['-m', 'py_compile', ...python], label: `python -m py_compile (${python.length} files)` };
  return undefined;
}

/** The first project file named in compiler output or a pasted stack trace. */
export function failingFile(text: string, files: string[]): string | undefined {
  for (const [match] of text.replace(/\\/g, '/').matchAll(/[\w./-]+\.(?:java|py)/g)) {
    const name = match.replace(/^\.\//, '');
    const found = files.find((f) => f === name) ?? files.find((f) => name.endsWith(`/${f}`) || f.endsWith(`/${name}`));
    if (found) return found;
  }
  return undefined;
}
