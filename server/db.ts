import { createRequire } from 'node:module';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import os from 'os';
import fs from 'fs';

const require = createRequire(import.meta.url);
const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

// Use KORA_DB_PATH (Electron), /tmp/kora.db on read-only Vercel serverless, else project root kora.db
const isVercel = Boolean(process.env.VERCEL || process.env.VERCEL_ENV);
const dbPath =
  process.env.KORA_DB_PATH ||
  (isVercel ? join(os.tmpdir(), 'kora.db') : join(__dirname, '..', 'kora.db'));
const dbDir = dirname(dbPath);
if (!fs.existsSync(dbDir)) {
  fs.mkdirSync(dbDir, { recursive: true });
}

interface SqliteStatement {
  run(...params: unknown[]): { changes: number | bigint; lastInsertRowid: number | bigint };
  get(...params: unknown[]): unknown;
  all(...params: unknown[]): unknown[];
}

export interface KoraSqliteDatabase {
  exec(sql: string): void;
  pragma(clause: string): void;
  prepare(sql: string): SqliteStatement;
  transaction<T>(fn: () => T): () => T;
}

function openSqliteDatabase(targetPath: string): KoraSqliteDatabase {
  // 1. Prefer better-sqlite3 locally/Electron when prebuilt or compiled binary is available
  try {
    const BetterSqlite3 = require('better-sqlite3') as new (p: string) => KoraSqliteDatabase;
    return new BetterSqlite3(targetPath);
  } catch {
    // Fallback cleanly when native addon was skipped (e.g. Vercel Node 24/26 without node-gyp)
  }

  // 2. Built-in Node.js SQLite (Node >= 22.5, zero native npm build needed)
  const { DatabaseSync } = require('node:sqlite') as {
    DatabaseSync: new (p: string) => {
      exec(sql: string): void;
      prepare(sql: string): SqliteStatement;
    };
  };
  const nativeDb = new DatabaseSync(targetPath);
  return {
    exec: (sql: string) => nativeDb.exec(sql),
    pragma: (clause: string) => {
      nativeDb.exec(`PRAGMA ${clause}`);
    },
    prepare: (sql: string) => nativeDb.prepare(sql),
    transaction: <T,>(fn: () => T) => {
      return () => {
        nativeDb.exec('BEGIN');
        try {
          const out = fn();
          nativeDb.exec('COMMIT');
          return out;
        } catch (err) {
          try {
            nativeDb.exec('ROLLBACK');
          } catch {
            // ignore rollback errors
          }
          throw err;
        }
      };
    },
  };
}

export const db: KoraSqliteDatabase = openSqliteDatabase(dbPath);

try {
  db.pragma('journal_mode = WAL');
} catch {
  // Serverless / tmpfs filesystems may disallow WAL; default rollback journal works fine
}
db.pragma('foreign_keys = ON');

function hasColumn(table: string, column: string): boolean {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  return cols.some((c) => c.name === column);
}

function initializeDatabase() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      created_at INTEGER NOT NULL,
      last_seen_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS user_preferences (
      id TEXT PRIMARY KEY,
      theme TEXT NOT NULL DEFAULT 'default',
      font_family TEXT NOT NULL DEFAULT 'sans',
      sound_enabled INTEGER NOT NULL DEFAULT 1,
      preferred_language TEXT NOT NULL DEFAULT 'en',
      updated_at INTEGER NOT NULL
    );
  `);

  if (!hasColumn('user_preferences', 'sound_enabled')) {
    db.exec(`ALTER TABLE user_preferences ADD COLUMN sound_enabled INTEGER NOT NULL DEFAULT 1`);
  }
  if (!hasColumn('user_preferences', 'preferred_language')) {
    db.exec(`ALTER TABLE user_preferences ADD COLUMN preferred_language TEXT NOT NULL DEFAULT 'en'`);
  }

  db.exec(`
    CREATE TABLE IF NOT EXISTS study_progress (
      user_id TEXT NOT NULL DEFAULT 'legacy',
      module_id TEXT NOT NULL,
      storage_key TEXT NOT NULL,
      value TEXT NOT NULL,
      updated_at INTEGER NOT NULL,
      PRIMARY KEY (user_id, module_id, storage_key)
    );

    CREATE TABLE IF NOT EXISTS study_notes (
      user_id TEXT NOT NULL DEFAULT 'legacy',
      module_id TEXT NOT NULL,
      unit_key TEXT NOT NULL,
      note TEXT NOT NULL,
      updated_at INTEGER NOT NULL,
      PRIMARY KEY (user_id, module_id, unit_key)
    );

    CREATE TABLE IF NOT EXISTS ai_messages (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL DEFAULT 'legacy',
      scope_key TEXT NOT NULL,
      role TEXT NOT NULL,
      content TEXT NOT NULL,
      actions_json TEXT NOT NULL,
      citations_json TEXT NOT NULL DEFAULT '[]',
      quiz_json TEXT,
      widgets_json TEXT NOT NULL DEFAULT '[]',
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS ai_memory (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL DEFAULT 'legacy',
      category TEXT NOT NULL,
      fact TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS test_results (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      test_key TEXT NOT NULL,
      source TEXT NOT NULL,
      module_id TEXT,
      module_title TEXT,
      title TEXT NOT NULL,
      mode TEXT NOT NULL,
      score REAL NOT NULL,
      total INTEGER NOT NULL,
      percentage INTEGER NOT NULL,
      duration_ms INTEGER NOT NULL DEFAULT 0,
      best_streak INTEGER NOT NULL DEFAULT 0,
      attempts INTEGER NOT NULL DEFAULT 1,
      summary TEXT NOT NULL DEFAULT '',
      details_json TEXT NOT NULL DEFAULT '[]',
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      UNIQUE(user_id, test_key)
    );

    CREATE INDEX IF NOT EXISTS idx_test_results_user_updated
      ON test_results(user_id, updated_at DESC);
  `);

  // Safe table migrations from earlier single-user schemas -> user-scoped primary keys
  if (!hasColumn('study_progress', 'user_id')) {
    db.exec(`
      BEGIN;
      CREATE TABLE study_progress_new (
        user_id TEXT NOT NULL DEFAULT 'legacy',
        module_id TEXT NOT NULL,
        storage_key TEXT NOT NULL,
        value TEXT NOT NULL,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (user_id, module_id, storage_key)
      );
      INSERT INTO study_progress_new (user_id, module_id, storage_key, value, updated_at)
      SELECT 'legacy', module_id, storage_key, value, updated_at FROM study_progress;
      DROP TABLE study_progress;
      ALTER TABLE study_progress_new RENAME TO study_progress;
      CREATE INDEX IF NOT EXISTS idx_study_progress_user_module ON study_progress(user_id, module_id);
      COMMIT;
    `);
  }

  if (!hasColumn('study_notes', 'user_id')) {
    db.exec(`
      BEGIN;
      CREATE TABLE study_notes_new (
        user_id TEXT NOT NULL DEFAULT 'legacy',
        module_id TEXT NOT NULL,
        unit_key TEXT NOT NULL,
        note TEXT NOT NULL,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (user_id, module_id, unit_key)
      );
      INSERT INTO study_notes_new (user_id, module_id, unit_key, note, updated_at)
      SELECT 'legacy', module_id, unit_key, note, updated_at FROM study_notes;
      DROP TABLE study_notes;
      ALTER TABLE study_notes_new RENAME TO study_notes;
      COMMIT;
    `);
  }

  if (!hasColumn('ai_messages', 'citations_json')) {
    db.exec(`ALTER TABLE ai_messages ADD COLUMN citations_json TEXT NOT NULL DEFAULT '[]'`);
  }
  if (!hasColumn('ai_messages', 'quiz_json')) {
    db.exec(`ALTER TABLE ai_messages ADD COLUMN quiz_json TEXT`);
  }
  if (!hasColumn('ai_messages', 'widgets_json')) {
    db.exec(`ALTER TABLE ai_messages ADD COLUMN widgets_json TEXT NOT NULL DEFAULT '[]'`);
  }
  if (!hasColumn('ai_messages', 'user_id')) {
    db.exec(`ALTER TABLE ai_messages ADD COLUMN user_id TEXT NOT NULL DEFAULT 'legacy'`);
  }
  if (!hasColumn('ai_memory', 'user_id')) {
    db.exec(`ALTER TABLE ai_memory ADD COLUMN user_id TEXT NOT NULL DEFAULT 'legacy'`);
  }

  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_study_progress_user_module
      ON study_progress(user_id, module_id);
    CREATE INDEX IF NOT EXISTS idx_ai_messages_user_scope
      ON ai_messages(user_id, scope_key, created_at);
    CREATE INDEX IF NOT EXISTS idx_ai_memory_user_updated
      ON ai_memory(user_id, updated_at DESC);
  `);
}

initializeDatabase();
