export interface Section { title: string; text: string }
export interface Requirement {
  id: string; section: number; priority: 'must' | 'should' | 'could'; text: string;
  status: 'pending' | 'in progress' | 'implemented' | 'verified' | 'blocked';
}

/** One section per Markdown heading outside code fences. */
export function splitSections(spec: string): Section[] {
  const sections: Section[] = [{ title: 'Introduction', text: '' }];
  let fenced = false;
  for (const line of spec.replace(/\r\n/g, '\n').split('\n')) {
    if (line.startsWith('```')) fenced = !fenced;
    const heading = fenced ? null : /^#{1,6}\s+(.*)/.exec(line);
    if (heading) sections.push({ title: heading[1].trim(), text: '' });
    else sections[sections.length - 1].text += `${line}\n`;
  }
  return sections.filter((s) => s.text.trim());
}

const priorityOf = (text: string): Requirement['priority'] =>
  /\b(optional(ly)?|could|may|nice to have)\b/i.test(text) ? 'could' : /\bshould\b/i.test(text) ? 'should' : 'must';

/** List items and "must/should" paragraphs, copied word for word so none are lost in rewording. */
export function listedRequirements(text: string): string[] {
  const found: string[] = [];
  let item: string | undefined;
  let paragraph: string[] = [];
  const flush = () => {
    const joined = paragraph.join(' ');
    if (item) found.push(item);
    else if (/\b(must|should|shall|needs? to|required?)\b/i.test(joined)) found.push(joined);
    item = undefined;
    paragraph = [];
  };
  for (const line of text.replace(/```[\s\S]*?(```|$)/g, '\n').split('\n')) {
    const bullet = /^\s*(?:[-*+]|\d+[.)])\s+(.*)/.exec(line);
    if (bullet) { flush(); item = bullet[1].trim(); }
    else if (!line.trim()) flush();
    else if (item) item += ` ${line.trim()}`;
    else paragraph.push(line.trim());
  }
  flush();
  return found;
}

/** The model is used only for sections where plain rules find nothing. */
export async function extractRequirements(
  sections: Section[], askModel: (section: Section) => Promise<string[]>,
): Promise<{ requirements: Requirement[]; empty: string[] }> {
  const requirements: Requirement[] = [];
  const empty: string[] = [];
  for (const [index, section] of sections.entries()) {
    let items = listedRequirements(section.text);
    if (!items.length) items = await askModel(section);
    if (!items.length) empty.push(section.title);
    for (const text of items) {
      requirements.push({ id: `REQ-${String(requirements.length + 1).padStart(3, '0')}`, section: index, priority: priorityOf(text), text, status: 'pending' });
    }
  }
  return { requirements, empty };
}

export function toReview(name: string, sections: Section[], requirements: Requirement[], empty: string[]): string {
  const body = sections.map((s, i) => {
    const own = requirements.filter((r) => r.section === i).map((r) => `- [${r.id}] (${r.priority}) ${r.text}`);
    return `## ${i + 1}. ${s.title}\n${own.join('\n')}\n`;
  }).join('\n');
  return `# Requirements: ${name}\n\nEdit, delete or add lines, save, then click Approve. New line: "- (must) text". Keep the section headings.\n` +
    (empty.length ? `\nNo requirements found in: ${empty.join(', ')}. Check these.\n` : '') + `\n${body}`;
}

export function parseReview(review: string): Requirement[] {
  let section = -1;
  let next = Math.max(0, ...[...review.matchAll(/\[REQ-(\d+)\]/g)].map((m) => Number(m[1])));
  const result: Requirement[] = [];
  for (const line of review.split(/\r?\n/)) {
    const heading = /^## (\d+)\./.exec(line);
    if (heading) section = Number(heading[1]) - 1;
    const item = /^- (?:\[(REQ-\d+)\] )?\((must|should|could)\) (.+)/.exec(line);
    if (!item || section < 0) continue;
    const id = item[1] ?? `REQ-${String(++next).padStart(3, '0')}`;
    if (result.some((r) => r.id === id)) throw new Error(`${id} appears twice. Remove the ID from the copied line.`);
    result.push({ id, section, priority: item[2] as Requirement['priority'], text: item[3].trim(), status: 'pending' });
  }
  if (!result.length) throw new Error('No requirement lines found.');
  return result;
}
