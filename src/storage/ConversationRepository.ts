import type { DatabaseSync } from 'node:sqlite';
import type { Turn } from '../agent/ChatSession';

import type { Requirement } from '../agent/workflows/requirements';

const SCHEMA_VERSION = 2;
export interface Spec { id: string; name: string; original: string; requirements: Requirement[]; approved: boolean }
export interface SpecSummary { id: string; name: string; total: number; approved: boolean }
export interface ConversationSummary { id: string; title: string }

export class ConversationRepository {
  private readonly db: DatabaseSync;

  constructor(file: string) {
    // Looked up at run time so a host without node:sqlite fails here, not at activation.
    const { DatabaseSync } = process.getBuiltinModule('node:sqlite');
    this.db = new DatabaseSync(file);
    this.db.exec('PRAGMA busy_timeout = 3000; PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
    const { user_version } = this.db.prepare('PRAGMA user_version').get() as { user_version: number };
    if (user_version > SCHEMA_VERSION) {
      this.db.close();
      throw new Error('The history database was made by a newer DevMate.');
    }
    if (user_version === 0) {
      this.transaction(() => this.db.exec(`
        CREATE TABLE conversations (id TEXT PRIMARY KEY, workspace TEXT NOT NULL, title TEXT NOT NULL, updated_at TEXT NOT NULL);
        CREATE TABLE messages (conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
          seq INTEGER NOT NULL, role TEXT NOT NULL CHECK (role IN ('user','assistant')), content TEXT NOT NULL, note TEXT,
          PRIMARY KEY (conversation_id, seq));
        PRAGMA user_version = 1;`));
    }
    if (user_version < 2) {
      this.transaction(() => this.db.exec(`
        CREATE TABLE specs (id TEXT PRIMARY KEY, workspace TEXT NOT NULL, name TEXT NOT NULL, original TEXT NOT NULL,
          requirements_json TEXT NOT NULL, approved INTEGER NOT NULL, updated_at TEXT NOT NULL);
        PRAGMA user_version = 2;`));
    }
  }

  save(id: string, workspace: string, turns: Turn[]): void {
    if (!turns.length) return;
    this.transaction(() => {
      this.db.prepare(`INSERT INTO conversations VALUES (?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET updated_at = excluded.updated_at`)
        .run(id, workspace, turns[0].content.trim().slice(0, 60), new Date().toISOString());
      this.db.prepare('DELETE FROM messages WHERE conversation_id = ?').run(id);
      const insert = this.db.prepare('INSERT INTO messages VALUES (?, ?, ?, ?, ?)');
      turns.forEach((t, i) => insert.run(id, i, t.role, t.content, t.note ?? null));
    });
  }

  list(workspace: string): ConversationSummary[] {
    return this.db.prepare('SELECT id, title FROM conversations WHERE workspace = ? ORDER BY updated_at DESC LIMIT 50')
      .all(workspace).map((r) => ({ id: String(r.id), title: String(r.title) }));
  }

  load(id: string): Turn[] {
    return this.db.prepare('SELECT role, content, note FROM messages WHERE conversation_id = ? ORDER BY seq')
      .all(id).map((r) => ({ role: r.role as Turn['role'], content: String(r.content), note: r.note ? String(r.note) : undefined }));
  }

  delete(id: string): void { this.db.prepare('DELETE FROM conversations WHERE id = ?').run(id); }

  /** The original text is written once and never updated. */
  saveSpec(workspace: string, s: Spec): void {
    this.db.prepare(`INSERT INTO specs VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET
      requirements_json = excluded.requirements_json, approved = excluded.approved, updated_at = excluded.updated_at`)
      .run(s.id, workspace, s.name, s.original, JSON.stringify(s.requirements), Number(s.approved), new Date().toISOString());
  }

  getSpec(id: string): Spec | undefined {
    const r = this.db.prepare('SELECT * FROM specs WHERE id = ?').get(id);
    return r && { id, name: String(r.name), original: String(r.original),
      requirements: JSON.parse(String(r.requirements_json)) as Requirement[], approved: r.approved === 1 };
  }

  listSpecs(workspace: string): SpecSummary[] {
    return this.db.prepare('SELECT id FROM specs WHERE workspace = ? ORDER BY updated_at DESC').all(workspace)
      .map((row) => this.getSpec(String(row.id))!)
      .map((s) => ({ id: s.id, name: s.name, total: s.requirements.length, approved: s.approved }));
  }

  close(): void { this.db.close(); }

  private transaction(work: () => void): void {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      work();
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }
}
