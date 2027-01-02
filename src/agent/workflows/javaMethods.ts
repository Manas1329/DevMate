export interface Method { name: string; start: number; end: number }

/** Blanks comments and literals, keeping positions, so their braces are not counted. */
const mask = (code: string) =>
  code.replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'/g, (m) => m.replace(/[^\n]/g, ' '));

/** Methods of the first class in the file, and the position of that class's closing brace. */
export function parseClass(code: string): { methods: Method[]; close: number } | undefined {
  const text = mask(code);
  const declaration = /\b(class|record|enum)\s+\w+[^{;]*\{/.exec(text);
  if (!declaration) return undefined;
  const methods: Method[] = [];
  let depth = 1;
  let boundary = declaration.index + declaration[0].length;
  let open: { name: string; start: number } | undefined;
  for (let i = boundary; i < text.length; i++) {
    const c = text[i];
    if (c === '{') {
      if (depth === 1) {
        const header = text.slice(boundary, i);
        const name = /(\w+)\s*\([^{}]*\)\s*(throws\s+[\w.,\s]+)?$/.exec(header)?.[1];
        if (name && !header.includes('=')) open = { name, start: boundary + header.search(/\S/) };
      }
      depth++;
    } else if (c === '}') {
      depth--;
      if (depth === 0) return { methods, close: i };
      if (depth === 1) {
        if (open) methods.push({ ...open, end: i + 1 });
        open = undefined;
        boundary = i + 1;
      }
    } else if (c === ';' && depth === 1) {
      boundary = i + 1;
    }
  }
  return undefined; // unbalanced
}

/**
 * Puts one method from the model's reply into the file. `target` is the method to replace,
 * or undefined to add a new one. The rest of the file is left byte for byte as it was.
 */
export function spliceMethod(source: string, reply: string, target?: string): string {
  const file = parseClass(source);
  if (!file) throw new Error('Could not find the class in this file. Check that its braces balance.');
  // Models often return the whole class, so accept either form.
  const snippet = /\bclass\s+\w+/.test(mask(reply)) ? reply : `class Wrapper {\n${reply}\n}`;
  const existing = new Set(file.methods.map((m) => m.name));
  const matches = parseClass(snippet)?.methods.filter((m) => (target ? m.name === target : !existing.has(m.name))) ?? [];
  if (matches.length !== 1) {
    throw new Error(target ? `The model did not return the ${target} method.` : 'The model did not return exactly one new method.');
  }
  const eol = source.includes('\r\n') ? '\r\n' : '\n';
  const lineStart = (text: string, at: number) => text.lastIndexOf('\n', at) + 1;
  const indentAt = (text: string, at: number) => /^[ \t]*/.exec(text.slice(lineStart(text, at)))![0];
  const found = matches[0];
  const old = target ? file.methods.find((m) => m.name === target) : undefined;
  const indent = file.methods.length ? indentAt(source, file.methods[0].start) : '    ';

  const lines = snippet.slice(found.start, found.end).split(/\r?\n/);
  const inner = indentAt(snippet, found.start);
  const method = lines.map((line, i) => (i === 0 ? line : indent + (line.startsWith(inner) ? line.slice(inner.length) : line.trimStart()))).join(eol);

  if (old) return source.slice(0, old.start) + method + source.slice(old.end);
  const before = source.slice(0, file.close).replace(/\s*$/, '');
  return `${before}${eol}${eol}${indent}${method}${eol}${source.slice(file.close)}`;
}
