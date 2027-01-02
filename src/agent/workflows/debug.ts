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

/** Orders files by how well the method names they declare match a behaviour report. */
export function rankFiles(description: string, sources: { path: string; text: string }[]): string[] {
  const words = (description.toLowerCase().match(/[a-z]{3,}/g) ?? [])
    .filter((w) => !['the', 'not', 'does', 'doesn', 'work', 'working', 'works', 'when', 'and', 'wrong'].includes(w))
    .map((w) => w.replace(/(ing|ed|s)$/, ''));
  const score = (text: string) => {
    // Declarations, not calls: a return type or "def" comes before the name.
    const names = [...text.matchAll(/\b(?:def|void|boolean|int|String|double|public|static)\s+(\w+)\s*\(/g)].map((m) => m[1].toLowerCase());
    // Rarer matches count for more, so "return" outweighs a word every method shares.
    return words.reduce((sum, w) => {
      const hits = names.filter((n) => n.includes(w)).length;
      return sum + (hits ? 1 / hits : 0);
    }, 0);
  };
  return sources.map((f) => ({ path: f.path, points: score(f.text) })).sort((a, b) => b.points - a.points).map((f) => f.path);
}
