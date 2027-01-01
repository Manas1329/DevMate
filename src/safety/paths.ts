import { existsSync, lstatSync, realpathSync } from 'node:fs';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';

const SENSITIVE = [
  /(^|\/)(\.git|\.ssh|\.aws|\.gnupg)(\/|$)/i,
  /(^|\/)\.env[^/]*$/i,
  /\.(pem|key|pfx|p12|jks|keystore)$/i,
  /(^|\/)(id_(rsa|ed25519|ecdsa)[^/]*|\.npmrc|\.pypirc|\.netrc|\.git-credentials)$/i,
  /(^|\/)(credentials|secrets?)(\.(json|ya?ml|txt|ini|properties|xml|toml))?$/i,
];

export const isSensitive = (path: string): boolean => SENSITIVE.some((p) => p.test(path.replace(/\\/g, '/')));

const outside = (rel: string) => rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel);

const unsafe = (path: string) =>
  path.includes(':') || /^[\\/]{2}/.test(path) || /(^|[\\/])(con|nul|prn|aux|com\d|lpt\d)(\.|[\\/]|$)/i.test(path);

const isLink = (path: string) => { try { return lstatSync(path).isSymbolicLink(); } catch { return false; } };

/** A path inside root that may not exist yet, safe to write to. */
export function resolveForWrite(root: string, path: string): string {
  const realRoot = realpathSync(root);
  const target = resolve(realRoot, path);
  if (unsafe(path) || isAbsolute(path) || outside(relative(realRoot, target)) || isSensitive(path) || target === realRoot) {
    throw new Error(`Path not allowed: ${path}`);
  }
  // Check the closest part that already exists, so a link cannot redirect the write.
  let existing = target;
  while (!existsSync(existing) && !isLink(existing)) existing = dirname(existing);
  const rel = relative(realRoot, realpathSync(existing));
  if (outside(rel) || isSensitive(rel)) throw new Error(`Path not allowed: ${path}`);
  return target;
}

/** Returns the real path of an existing file inside root, or throws. */
export function resolveInside(root: string, path: string): string {
  if (unsafe(path)) {
    throw new Error(`Path not allowed: ${path}`);
  }
  const realRoot = realpathSync(root);
  // realpath follows symlinks and junctions, so a link cannot lead outside.
  const real = realpathSync(resolve(realRoot, path));
  const rel = relative(realRoot, real);
  if (outside(rel)) throw new Error(`Path is outside the workspace: ${path}`);
  if (isSensitive(rel) || isSensitive(path)) throw new Error(`Sensitive file, not read: ${path}`);
  return real;
}

/** Best effort only: pattern matching cannot find every secret. */
export function redact(text: string): string {
  return text
    .replace(/-----BEGIN [^-]*PRIVATE KEY-----[\s\S]*?(-----END [^-]*PRIVATE KEY-----|$)/g, '[private key removed]')
    .replace(/((?:api[_-]?key|secret|passw(?:or)?d|token)["']?\s*[:=]\s*)(["'])[^"'\n]{6,}\2/gi, '$1$2[removed]$2');
}
