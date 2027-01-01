import { readFileSync, statSync } from 'node:fs';
import { resolveInside } from '../safety/paths';

const MAX_BYTES = 100_000;

/** Text of a safe, small, non-binary workspace file; otherwise undefined. */
export function readText(root: string, path: string): string | undefined {
  try {
    const real = resolveInside(root, path);
    const info = statSync(real);
    if (!info.isFile() || info.size > MAX_BYTES) return undefined;
    const text = readFileSync(real, 'utf8');
    return text.includes('\0') ? undefined : text;
  } catch {
    return undefined;
  }
}
