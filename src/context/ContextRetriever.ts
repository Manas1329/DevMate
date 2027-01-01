import { isSensitive, redact } from '../safety/paths';

export interface ProjectSnapshot {
  files: string[];
  active?: { path: string; text: string; selection: string };
  problems: string[];
  read(path: string): string | undefined;
}

const OVERVIEW = /^(readme\.md|package\.json|pom\.xml|build\.gradle(\.kts)?|requirements\.txt|pyproject\.toml|cargo\.toml|go\.mod|manage\.py)$|(^|\/)(main|app|index|extension)\.\w+$/i;
const STOP_WORDS = new Set(['the', 'this', 'that', 'what', 'how', 'does', 'file', 'code', 'project', 'explain', 'with', 'for', 'and', 'are', 'can', 'you', 'in', 'is', 'of', 'to']);

function score(path: string, text: string, question: string, terms: string[]): number {
  const name = path.slice(path.lastIndexOf('/') + 1).toLowerCase();
  const stem = name.replace(/\.[^.]*$/, '');
  let points = question.includes(name) ? 100 : stem.length > 3 && question.includes(stem) ? 60 : 0;
  const lower = text.toLowerCase();
  for (const term of terms) points += (path.toLowerCase().includes(term) ? 10 : 0) + (lower.includes(term) ? 2 : 0);
  if (/project|architecture|structure|overview/.test(question) && OVERVIEW.test(path)) points += 30;
  return points;
}

/** Picks the most relevant excerpts that fit in maxChars. Plain TypeScript, no model involved. */
export function buildContext(question: string, project: ProjectSnapshot, maxChars: number): { text: string; used: string[] } {
  const query = question.toLowerCase();
  const terms = [...new Set(query.match(/[a-z_][a-z0-9_]{2,}/g) ?? [])].filter((t) => !STOP_WORDS.has(t));
  const files = project.files.filter((f) => !isSensitive(f));

  let text = `File list:\n${files.slice(0, 60).join('\n')}${files.length > 60 ? `\n(${files.length - 60} more)` : ''}\n`
    .slice(0, Math.floor(maxChars / 4));
  const used: string[] = [];
  const add = (label: string, body: string, limit: number) => {
    const room = Math.min(limit, maxChars - text.length - label.length - 40);
    if (room < 200) return false;
    const cut = body.length > room;
    text += `\n--- ${label}${cut ? ' (truncated)' : ''} ---\n${redact(body).slice(0, room)}\n`;
    return true;
  };

  if (project.problems.length) add('Problems reported by VS Code (complete list, report no others)', project.problems.join('\n'), 1500);
  const { active } = project;
  if (active && !isSensitive(active.path)) {
    if (active.selection) add(`Selected code in ${active.path}`, active.selection, maxChars / 2);
    else if (add(active.path, active.text, maxChars / 2)) used.push(active.path);
    if (active.selection) used.push(`${active.path} (selection)`);
  }

  // Small projects and project-wide questions also get files with no keyword match.
  const wide = files.length <= 15 || /project|architecture|overview|error|bug/.test(query);
  files
    .filter((f) => f !== active?.path)
    .slice(0, 300)
    .map((path) => {
      const body = project.read(path);
      return { path, body, points: body === undefined ? 0 : score(path, body, query, terms) };
    })
    .filter((f) => f.body !== undefined && (wide || f.points > 0))
    .sort((a, b) => b.points - a.points)
    .slice(0, 8)
    .forEach((f) => { if (add(f.path, f.body!, maxChars / 3)) used.push(f.path); });

  return { text: text.slice(0, maxChars), used };
}
