import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { extractRequirements, parseReview, splitSections, toReview } from '../../src/agent/workflows/requirements';
import { ConversationRepository } from '../../src/storage/ConversationRepository';

const spec = readFileSync('docs/sample-spec.md', 'utf8');

describe('requirements', () => {
  it('keeps every listed item and asks the model only about other prose', async () => {
    const asked: string[] = [];
    const sections = splitSections(spec);
    const { requirements, empty } = await extractRequirements(sections, async (s) => {
      asked.push(s.title);
      return s.title === 'Menu' ? ['Numbered menu'] : [];
    });
    expect(asked).toEqual(['Student Grade Tracker', 'Menu']);
    expect(empty).toEqual(['Student Grade Tracker']);
    expect(requirements).toHaveLength(7);
    expect(requirements.at(-1)?.priority).toBe('could');
    const review = toReview('x', sections, requirements, empty);
    expect(parseReview(review)).toEqual(requirements);
    expect(parseReview(`${review}\n- (should) Extra`).at(-1)?.id).toBe('REQ-008');
    expect(() => parseReview(`${review}\n- [REQ-001] (must) copy`)).toThrow(/twice/);
  });
  it('upgrades an old database without losing history', () => {
    const dir = mkdtempSync(join(tmpdir(), 'devmate-'));
    const file = join(dir, 'v1.db');
    const { DatabaseSync } = process.getBuiltinModule('node:sqlite');
    const old = new DatabaseSync(file);
    old.exec(`CREATE TABLE conversations (id TEXT PRIMARY KEY, workspace TEXT NOT NULL, title TEXT NOT NULL, updated_at TEXT NOT NULL);
      INSERT INTO conversations VALUES ('a','w','kept','now'); PRAGMA user_version = 1;`);
    old.close();
    const repo = new ConversationRepository(file);
    repo.saveSpec('w', { id: 's', name: 'n', original: 'o', requirements: [], approved: false });
    expect(repo.list('w')).toHaveLength(1);
    expect(repo.listSpecs('w')).toHaveLength(1);
    repo.close();
    rmSync(dir, { recursive: true, force: true });
  });
});
