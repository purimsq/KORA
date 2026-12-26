// server/app.ts
import "dotenv/config";
import dns2 from "node:dns";
import net from "node:net";
import express from "express";

// server/routes.ts
import { createServer } from "http";

// server/db.ts
import { createRequire } from "node:module";
import { fileURLToPath } from "url";
import { dirname, join } from "path";
import os from "os";
import fs from "fs";
var require2 = createRequire(import.meta.url);
var __filename = fileURLToPath(import.meta.url);
var __dirname = dirname(__filename);
var isVercel = Boolean(process.env.VERCEL || process.env.VERCEL_ENV);
var dbPath = process.env.KORA_DB_PATH || (isVercel ? join(os.tmpdir(), "kora.db") : join(__dirname, "..", "kora.db"));
var dbDir = dirname(dbPath);
if (!fs.existsSync(dbDir)) {
  fs.mkdirSync(dbDir, { recursive: true });
}
function openSqliteDatabase(targetPath) {
  try {
    const BetterSqlite3 = require2("better-sqlite3");
    return new BetterSqlite3(targetPath);
  } catch {
  }
  try {
    const { DatabaseSync } = require2("node:sqlite");
    const nativeDb = new DatabaseSync(targetPath);
    return {
      exec: (sql2) => nativeDb.exec(sql2),
      pragma: (clause) => {
        nativeDb.exec(`PRAGMA ${clause}`);
      },
      prepare: (sql2) => nativeDb.prepare(sql2),
      transaction: (fn) => {
        return () => {
          nativeDb.exec("BEGIN");
          try {
            const out = fn();
            nativeDb.exec("COMMIT");
            return out;
          } catch (err) {
            try {
              nativeDb.exec("ROLLBACK");
            } catch {
            }
            throw err;
          }
        };
      }
    };
  } catch (err) {
    console.warn("[db] Native SQLite unavailable, using stateless memory fallback:", err?.message || err);
    return null;
  }
}
var db = openSqliteDatabase(dbPath);
if (db) {
  try {
    db.pragma("journal_mode = WAL");
  } catch {
  }
  db.pragma("foreign_keys = ON");
}
function hasColumn(database, table, column) {
  const cols = database.prepare(`PRAGMA table_info(${table})`).all();
  return cols.some((c) => c.name === column);
}
function initializeDatabase(database) {
  database.exec(`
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
  if (!hasColumn(database, "user_preferences", "sound_enabled")) {
    database.exec(`ALTER TABLE user_preferences ADD COLUMN sound_enabled INTEGER NOT NULL DEFAULT 1`);
  }
  if (!hasColumn(database, "user_preferences", "preferred_language")) {
    database.exec(`ALTER TABLE user_preferences ADD COLUMN preferred_language TEXT NOT NULL DEFAULT 'en'`);
  }
  database.exec(`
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
  if (!hasColumn(database, "study_progress", "user_id")) {
    database.exec(`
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
  if (!hasColumn(database, "study_notes", "user_id")) {
    database.exec(`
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
  if (!hasColumn(database, "ai_messages", "citations_json")) {
    database.exec(`ALTER TABLE ai_messages ADD COLUMN citations_json TEXT NOT NULL DEFAULT '[]'`);
  }
  if (!hasColumn(database, "ai_messages", "quiz_json")) {
    database.exec(`ALTER TABLE ai_messages ADD COLUMN quiz_json TEXT`);
  }
  if (!hasColumn(database, "ai_messages", "widgets_json")) {
    database.exec(`ALTER TABLE ai_messages ADD COLUMN widgets_json TEXT NOT NULL DEFAULT '[]'`);
  }
  if (!hasColumn(database, "ai_messages", "user_id")) {
    database.exec(`ALTER TABLE ai_messages ADD COLUMN user_id TEXT NOT NULL DEFAULT 'legacy'`);
  }
  if (!hasColumn(database, "ai_memory", "user_id")) {
    database.exec(`ALTER TABLE ai_memory ADD COLUMN user_id TEXT NOT NULL DEFAULT 'legacy'`);
  }
  database.exec(`
    CREATE INDEX IF NOT EXISTS idx_study_progress_user_module
      ON study_progress(user_id, module_id);
    CREATE INDEX IF NOT EXISTS idx_ai_messages_user_scope
      ON ai_messages(user_id, scope_key, created_at);
    CREATE INDEX IF NOT EXISTS idx_ai_memory_user_updated
      ON ai_memory(user_id, updated_at DESC);
  `);
}
if (db) {
  initializeDatabase(db);
}

// server/storage.ts
import { randomUUID } from "crypto";
function sqlite() {
  if (!db) throw new Error("SQLite database unavailable");
  return db;
}
function safeParseJson(raw, fallback) {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}
function mapTestResultRow(r) {
  return {
    id: r.id,
    testKey: r.test_key,
    source: r.source === "ai_quiz" ? "ai_quiz" : "3d_test",
    moduleId: r.module_id ?? null,
    moduleTitle: r.module_title ?? null,
    title: r.title,
    mode: r.mode,
    score: Number(r.score || 0),
    total: Number(r.total || 0),
    percentage: Number(r.percentage || 0),
    durationMs: Number(r.duration_ms || 0),
    bestStreak: Number(r.best_streak || 0),
    attempts: Number(r.attempts || 1),
    summary: String(r.summary || ""),
    details: safeParseJson(r.details_json, []),
    createdAt: Number(r.created_at),
    updatedAt: Number(r.updated_at)
  };
}
var SqliteStorage = class {
  async getUserPreferences(userId) {
    const row = sqlite().prepare("SELECT * FROM user_preferences WHERE id = ? LIMIT 1").get(userId);
    if (!row) {
      return this.updateUserPreferences(userId, {
        theme: "default",
        fontFamily: "sans",
        soundEnabled: 1,
        preferredLanguage: "en"
      });
    }
    return {
      id: row.id,
      theme: row.theme,
      fontFamily: row.font_family,
      soundEnabled: row.sound_enabled ?? 1,
      preferredLanguage: row.preferred_language ?? "en",
      updatedAt: new Date(row.updated_at)
    };
  }
  async updateUserPreferences(userId, prefs) {
    const existing = sqlite().prepare("SELECT * FROM user_preferences WHERE id = ? LIMIT 1").get(userId);
    const now = Date.now();
    if (existing) {
      const theme2 = prefs.theme ?? existing.theme;
      const fontFamily2 = prefs.fontFamily ?? existing.font_family;
      const soundEnabled2 = prefs.soundEnabled ?? existing.sound_enabled ?? 1;
      const preferredLanguage2 = prefs.preferredLanguage ?? existing.preferred_language ?? "en";
      sqlite().prepare(
        `UPDATE user_preferences
         SET theme = ?, font_family = ?, sound_enabled = ?, preferred_language = ?, updated_at = ?
         WHERE id = ?`
      ).run(theme2, fontFamily2, soundEnabled2, preferredLanguage2, now, userId);
      return {
        id: userId,
        theme: theme2,
        fontFamily: fontFamily2,
        soundEnabled: soundEnabled2,
        preferredLanguage: preferredLanguage2,
        updatedAt: new Date(now)
      };
    }
    const theme = prefs.theme || "default";
    const fontFamily = prefs.fontFamily || "sans";
    const soundEnabled = prefs.soundEnabled ?? 1;
    const preferredLanguage = prefs.preferredLanguage || "en";
    sqlite().prepare(
      `INSERT INTO user_preferences (id, theme, font_family, sound_enabled, preferred_language, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)`
    ).run(userId, theme, fontFamily, soundEnabled, preferredLanguage, now);
    return {
      id: userId,
      theme,
      fontFamily,
      soundEnabled,
      preferredLanguage,
      updatedAt: new Date(now)
    };
  }
  async getModuleProgress(userId, moduleId) {
    const rows = sqlite().prepare("SELECT storage_key, value FROM study_progress WHERE user_id = ? AND module_id = ?").all(userId, moduleId);
    const result = {};
    for (const row of rows) {
      result[row.storage_key] = safeParseJson(row.value, null);
    }
    return result;
  }
  async setModuleProgressEntries(userId, moduleId, entries) {
    const now = Date.now();
    const database = sqlite();
    const upsert = database.prepare(`
      INSERT INTO study_progress (user_id, module_id, storage_key, value, updated_at)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(user_id, module_id, storage_key) DO UPDATE SET
        value = excluded.value,
        updated_at = excluded.updated_at
    `);
    const remove = database.prepare("DELETE FROM study_progress WHERE user_id = ? AND module_id = ? AND storage_key = ?");
    const tx = database.transaction(() => {
      for (const [key, val] of Object.entries(entries)) {
        if (val === void 0) {
          remove.run(userId, moduleId, key);
        } else {
          upsert.run(userId, moduleId, key, JSON.stringify(val), now);
        }
      }
    });
    tx();
  }
  async deleteModuleProgress(userId, moduleId) {
    sqlite().prepare("DELETE FROM study_progress WHERE user_id = ? AND module_id = ?").run(userId, moduleId);
  }
  async getAllModuleSummaries(userId) {
    const rows = sqlite().prepare(
      `SELECT module_id, storage_key, value, updated_at
         FROM study_progress
         WHERE user_id = ? AND storage_key IN ('stats', 'memory', 'best')`
    ).all(userId);
    const summaries = {};
    for (const row of rows) {
      let rec = summaries[row.module_id];
      if (!rec) {
        rec = {
          moduleId: row.module_id,
          stats: {},
          memory: {},
          best: {},
          updatedAt: row.updated_at
        };
        summaries[row.module_id] = rec;
      }
      if (row.updated_at > rec.updatedAt) rec.updatedAt = row.updated_at;
      if (row.storage_key === "stats") rec.stats = safeParseJson(row.value, {});
      if (row.storage_key === "memory") rec.memory = safeParseJson(row.value, {});
      if (row.storage_key === "best") rec.best = safeParseJson(row.value, {});
    }
    return summaries;
  }
  async getModuleNotes(userId, moduleId) {
    const rows = sqlite().prepare("SELECT unit_key, note FROM study_notes WHERE user_id = ? AND module_id = ?").all(userId, moduleId);
    const out = {};
    for (const r of rows) {
      if (r.note.trim()) out[r.unit_key] = r.note;
    }
    return out;
  }
  async saveStructureNote(userId, moduleId, unitKey, note) {
    const trimmed = note.trim();
    if (!trimmed) {
      sqlite().prepare("DELETE FROM study_notes WHERE user_id = ? AND module_id = ? AND unit_key = ?").run(
        userId,
        moduleId,
        unitKey
      );
      return;
    }
    sqlite().prepare(`
      INSERT INTO study_notes (user_id, module_id, unit_key, note, updated_at)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(user_id, module_id, unit_key) DO UPDATE SET
        note = excluded.note,
        updated_at = excluded.updated_at
    `).run(userId, moduleId, unitKey, trimmed, Date.now());
  }
  async listAiMessages(userId, scopeKey, limit = 40) {
    const rows = sqlite().prepare(
      `SELECT id, scope_key, role, content, actions_json, citations_json, quiz_json, widgets_json, created_at
         FROM ai_messages
         WHERE user_id = ? AND scope_key = ?
         ORDER BY created_at DESC
         LIMIT ?`
    ).all(userId, scopeKey, limit);
    return rows.reverse().map((r) => ({
      id: r.id,
      scopeKey: r.scope_key,
      role: r.role,
      content: r.content,
      actions: safeParseJson(r.actions_json, []),
      citations: safeParseJson(r.citations_json, []),
      quiz: safeParseJson(r.quiz_json, null),
      sportsWidgets: safeParseJson(r.widgets_json || "[]", []),
      createdAt: r.created_at
    }));
  }
  async getAiMessageById(userId, id) {
    const r = sqlite().prepare(
      `SELECT id, scope_key, role, content, actions_json, citations_json, quiz_json, widgets_json, created_at
         FROM ai_messages
         WHERE user_id = ? AND id = ?
         LIMIT 1`
    ).get(userId, id);
    if (!r) return void 0;
    return {
      id: r.id,
      scopeKey: r.scope_key,
      role: r.role,
      content: r.content,
      actions: safeParseJson(r.actions_json, []),
      citations: safeParseJson(r.citations_json, []),
      quiz: safeParseJson(r.quiz_json, null),
      sportsWidgets: safeParseJson(r.widgets_json || "[]", []),
      createdAt: r.created_at
    };
  }
  async saveAiMessage(userId, msg) {
    const id = randomUUID();
    const createdAt = Date.now();
    const citations = msg.citations || [];
    const quiz = msg.quiz || null;
    const sportsWidgets = msg.sportsWidgets || [];
    sqlite().prepare(
      `INSERT INTO ai_messages (id, user_id, scope_key, role, content, actions_json, citations_json, quiz_json, widgets_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      userId,
      msg.scopeKey,
      msg.role,
      msg.content,
      JSON.stringify(msg.actions || []),
      JSON.stringify(citations),
      quiz ? JSON.stringify(quiz) : null,
      JSON.stringify(sportsWidgets),
      createdAt
    );
    return {
      id,
      scopeKey: msg.scopeKey,
      role: msg.role,
      content: msg.content,
      actions: msg.actions || [],
      citations,
      quiz,
      sportsWidgets,
      createdAt
    };
  }
  async updateAiMessageQuiz(userId, id, quiz) {
    sqlite().prepare(`UPDATE ai_messages SET quiz_json = ? WHERE user_id = ? AND id = ?`).run(
      JSON.stringify(quiz),
      userId,
      id
    );
    return this.getAiMessageById(userId, id);
  }
  async clearAiMessages(userId, scopeKey) {
    sqlite().prepare("DELETE FROM ai_messages WHERE user_id = ? AND scope_key = ?").run(userId, scopeKey);
  }
  async listAiMemories(userId, limit = 25) {
    const rows = sqlite().prepare(
      `SELECT id, category, fact, updated_at
         FROM ai_memory
         WHERE user_id = ?
         ORDER BY updated_at DESC
         LIMIT ?`
    ).all(userId, limit);
    return rows.map((r) => ({
      id: r.id,
      category: r.category,
      fact: r.fact,
      updatedAt: r.updated_at
    }));
  }
  async upsertAiMemory(userId, category, fact) {
    const database = sqlite();
    let cleanCategory = category.trim().toLowerCase().slice(0, 32) || "profile";
    if (["user_name", "student_name", "full_name", "first_name"].includes(cleanCategory)) {
      cleanCategory = "name";
    } else if (["preferred_name", "nick", "call_me", "alias"].includes(cleanCategory)) {
      cleanCategory = "nickname";
    }
    const cleanFact = fact.trim().replace(/\s+/g, " ").slice(0, 280);
    const now = Date.now();
    const SINGLETON_CATEGORIES = /* @__PURE__ */ new Set(["name", "nickname", "year", "level", "program", "school", "exam"]);
    if (SINGLETON_CATEGORIES.has(cleanCategory)) {
      const existingRows = database.prepare("SELECT id FROM ai_memory WHERE user_id = ? AND LOWER(category) = ? ORDER BY updated_at DESC").all(userId, cleanCategory);
      if (cleanCategory === "name") {
        database.prepare(
          "DELETE FROM ai_memory WHERE user_id = ? AND LOWER(category) IN ('profile', 'identity') AND (LOWER(fact) LIKE 'name:%' OR LOWER(fact) LIKE 'student name%' OR LOWER(fact) LIKE 'user name%')"
        ).run(userId);
      } else if (cleanCategory === "nickname") {
        database.prepare(
          "DELETE FROM ai_memory WHERE user_id = ? AND LOWER(category) IN ('profile', 'identity') AND (LOWER(fact) LIKE 'nickname:%' OR LOWER(fact) LIKE 'preferred nickname%' OR LOWER(fact) LIKE 'prefers to be called%')"
        ).run(userId);
      }
      if (existingRows.length > 0) {
        const keepId = existingRows[0].id;
        database.prepare("UPDATE ai_memory SET category = ?, fact = ?, updated_at = ? WHERE user_id = ? AND id = ?").run(
          cleanCategory,
          cleanFact,
          now,
          userId,
          keepId
        );
        if (existingRows.length > 1) {
          for (const extra of existingRows.slice(1)) {
            database.prepare("DELETE FROM ai_memory WHERE user_id = ? AND id = ?").run(userId, extra.id);
          }
        }
        return { id: keepId, category: cleanCategory, fact: cleanFact, updatedAt: now };
      }
    }
    const existing = database.prepare("SELECT id, category, fact FROM ai_memory WHERE user_id = ? AND LOWER(fact) = LOWER(?) LIMIT 1").get(userId, cleanFact);
    if (existing) {
      database.prepare("UPDATE ai_memory SET category = ?, fact = ?, updated_at = ? WHERE user_id = ? AND id = ?").run(
        cleanCategory,
        cleanFact,
        now,
        userId,
        existing.id
      );
      return { id: existing.id, category: cleanCategory, fact: cleanFact, updatedAt: now };
    }
    const id = randomUUID();
    database.prepare("INSERT INTO ai_memory (id, user_id, category, fact, updated_at) VALUES (?, ?, ?, ?, ?)").run(
      id,
      userId,
      cleanCategory,
      cleanFact,
      now
    );
    return { id, category: cleanCategory, fact: cleanFact, updatedAt: now };
  }
  async deleteAiMemory(userId, id) {
    sqlite().prepare("DELETE FROM ai_memory WHERE user_id = ? AND id = ?").run(userId, id);
  }
  async clearAiMemories(userId) {
    sqlite().prepare("DELETE FROM ai_memory WHERE user_id = ?").run(userId);
  }
  async listTestResults(userId, limit = 30) {
    const rows = sqlite().prepare(
      `SELECT * FROM test_results
         WHERE user_id = ?
         ORDER BY updated_at DESC
         LIMIT ?`
    ).all(userId, limit);
    return rows.map(mapTestResultRow);
  }
  async getTestResultByKey(userId, testKey) {
    const row = sqlite().prepare("SELECT * FROM test_results WHERE user_id = ? AND test_key = ? LIMIT 1").get(userId, testKey);
    return row ? mapTestResultRow(row) : void 0;
  }
  async upsertTestResult(userId, input) {
    const now = Date.now();
    const cleanKey = input.testKey.trim().toLowerCase().slice(0, 120);
    const id = randomUUID();
    sqlite().prepare(`
      INSERT INTO test_results (
        id, user_id, test_key, source, module_id, module_title, title, mode,
        score, total, percentage, duration_ms, best_streak, attempts, summary, details_json,
        created_at, updated_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?)
      ON CONFLICT(user_id, test_key) DO UPDATE SET
        source = excluded.source,
        module_id = excluded.module_id,
        module_title = excluded.module_title,
        title = excluded.title,
        mode = excluded.mode,
        score = excluded.score,
        total = excluded.total,
        percentage = excluded.percentage,
        duration_ms = excluded.duration_ms,
        best_streak = excluded.best_streak,
        attempts = test_results.attempts + 1,
        summary = excluded.summary,
        details_json = excluded.details_json,
        updated_at = excluded.updated_at
    `).run(
      id,
      userId,
      cleanKey,
      input.source,
      input.moduleId ?? null,
      input.moduleTitle ?? null,
      input.title.slice(0, 140),
      input.mode.slice(0, 64),
      input.score,
      input.total,
      input.percentage,
      Math.max(0, Math.round(input.durationMs || 0)),
      Math.max(0, Math.round(input.bestStreak || 0)),
      input.summary.slice(0, 400),
      JSON.stringify((input.details || []).slice(0, 120)),
      now,
      now
    );
    const saved = await this.getTestResultByKey(userId, cleanKey);
    return saved;
  }
  async deleteTestResult(userId, id) {
    sqlite().prepare("DELETE FROM test_results WHERE user_id = ? AND id = ?").run(userId, id);
  }
};
var MemoryStorage = class {
  prefs = /* @__PURE__ */ new Map();
  progress = /* @__PURE__ */ new Map();
  notes = /* @__PURE__ */ new Map();
  messages = /* @__PURE__ */ new Map();
  memories = /* @__PURE__ */ new Map();
  tests = /* @__PURE__ */ new Map();
  async getUserPreferences(userId) {
    const cur = this.prefs.get(userId);
    if (cur) return cur;
    return this.updateUserPreferences(userId, {
      theme: "default",
      fontFamily: "sans",
      soundEnabled: 1,
      preferredLanguage: "en"
    });
  }
  async updateUserPreferences(userId, prefs) {
    const cur = this.prefs.get(userId);
    const next = {
      id: userId,
      theme: prefs.theme ?? cur?.theme ?? "default",
      fontFamily: prefs.fontFamily ?? cur?.fontFamily ?? "sans",
      soundEnabled: prefs.soundEnabled ?? cur?.soundEnabled ?? 1,
      preferredLanguage: prefs.preferredLanguage ?? cur?.preferredLanguage ?? "en",
      updatedAt: /* @__PURE__ */ new Date()
    };
    this.prefs.set(userId, next);
    return next;
  }
  async getModuleProgress(userId, moduleId) {
    return { ...this.progress.get(userId)?.get(moduleId) || {} };
  }
  async setModuleProgressEntries(userId, moduleId, entries) {
    let byMod = this.progress.get(userId);
    if (!byMod) {
      byMod = /* @__PURE__ */ new Map();
      this.progress.set(userId, byMod);
    }
    const cur = { ...byMod.get(moduleId) || {} };
    for (const [k, v] of Object.entries(entries)) {
      if (v === void 0) delete cur[k];
      else cur[k] = v;
    }
    byMod.set(moduleId, cur);
  }
  async deleteModuleProgress(userId, moduleId) {
    this.progress.get(userId)?.delete(moduleId);
  }
  async getAllModuleSummaries(userId) {
    const out = {};
    const byMod = this.progress.get(userId);
    if (!byMod) return out;
    byMod.forEach((data, moduleId) => {
      out[moduleId] = {
        moduleId,
        stats: data.stats || {},
        memory: data.memory || {},
        best: data.best || {},
        updatedAt: Date.now()
      };
    });
    return out;
  }
  async getModuleNotes(userId, moduleId) {
    return { ...this.notes.get(userId)?.get(moduleId) || {} };
  }
  async saveStructureNote(userId, moduleId, unitKey, note) {
    let byMod = this.notes.get(userId);
    if (!byMod) {
      byMod = /* @__PURE__ */ new Map();
      this.notes.set(userId, byMod);
    }
    const cur = { ...byMod.get(moduleId) || {} };
    const trimmed = note.trim();
    if (!trimmed) delete cur[unitKey];
    else cur[unitKey] = trimmed;
    byMod.set(moduleId, cur);
  }
  async listAiMessages(userId, scopeKey, limit = 40) {
    const list = (this.messages.get(userId) || []).filter((m) => m.scopeKey === scopeKey);
    return list.slice(-limit);
  }
  async getAiMessageById(userId, id) {
    return (this.messages.get(userId) || []).find((m) => m.id === id);
  }
  async saveAiMessage(userId, msg) {
    const rec = {
      id: randomUUID(),
      scopeKey: msg.scopeKey,
      role: msg.role,
      content: msg.content,
      actions: msg.actions || [],
      citations: msg.citations || [],
      quiz: msg.quiz || null,
      sportsWidgets: msg.sportsWidgets || [],
      createdAt: Date.now()
    };
    const list = this.messages.get(userId) || [];
    list.push(rec);
    this.messages.set(userId, list);
    return rec;
  }
  async updateAiMessageQuiz(userId, id, quiz) {
    const list = this.messages.get(userId) || [];
    const found = list.find((m) => m.id === id);
    if (!found) return void 0;
    found.quiz = quiz;
    return found;
  }
  async clearAiMessages(userId, scopeKey) {
    const list = (this.messages.get(userId) || []).filter((m) => m.scopeKey !== scopeKey);
    this.messages.set(userId, list);
  }
  async listAiMemories(userId, limit = 25) {
    return [...this.memories.get(userId) || []].sort((a, b) => b.updatedAt - a.updatedAt).slice(0, limit);
  }
  async upsertAiMemory(userId, category, fact) {
    const cleanCategory = category.trim().toLowerCase().slice(0, 32) || "profile";
    const cleanFact = fact.trim().replace(/\s+/g, " ").slice(0, 280);
    const now = Date.now();
    const list = this.memories.get(userId) || [];
    const SINGLETON = /* @__PURE__ */ new Set(["name", "nickname", "year", "level", "program", "school", "exam"]);
    const existing = list.find(
      (m) => SINGLETON.has(cleanCategory) ? m.category.toLowerCase() === cleanCategory : m.fact.toLowerCase() === cleanFact.toLowerCase()
    );
    if (existing) {
      existing.category = cleanCategory;
      existing.fact = cleanFact;
      existing.updatedAt = now;
      return existing;
    }
    const created = { id: randomUUID(), category: cleanCategory, fact: cleanFact, updatedAt: now };
    list.push(created);
    this.memories.set(userId, list);
    return created;
  }
  async deleteAiMemory(userId, id) {
    this.memories.set(userId, (this.memories.get(userId) || []).filter((m) => m.id !== id));
  }
  async clearAiMemories(userId) {
    this.memories.delete(userId);
  }
  async listTestResults(userId, limit = 30) {
    return [...this.tests.get(userId) || []].sort((a, b) => b.updatedAt - a.updatedAt).slice(0, limit);
  }
  async getTestResultByKey(userId, testKey) {
    return (this.tests.get(userId) || []).find((t) => t.testKey === testKey);
  }
  async upsertTestResult(userId, input) {
    const now = Date.now();
    const cleanKey = input.testKey.trim().toLowerCase().slice(0, 120);
    const list = this.tests.get(userId) || [];
    const existing = list.find((t) => t.testKey === cleanKey);
    if (existing) {
      existing.source = input.source;
      existing.moduleId = input.moduleId ?? null;
      existing.moduleTitle = input.moduleTitle ?? null;
      existing.title = input.title.slice(0, 140);
      existing.mode = input.mode.slice(0, 64);
      existing.score = input.score;
      existing.total = input.total;
      existing.percentage = input.percentage;
      existing.durationMs = Math.max(0, Math.round(input.durationMs || 0));
      existing.bestStreak = Math.max(0, Math.round(input.bestStreak || 0));
      existing.attempts += 1;
      existing.summary = input.summary.slice(0, 400);
      existing.details = (input.details || []).slice(0, 120);
      existing.updatedAt = now;
      return existing;
    }
    const created = {
      id: randomUUID(),
      testKey: cleanKey,
      source: input.source,
      moduleId: input.moduleId ?? null,
      moduleTitle: input.moduleTitle ?? null,
      title: input.title.slice(0, 140),
      mode: input.mode.slice(0, 64),
      score: input.score,
      total: input.total,
      percentage: input.percentage,
      durationMs: Math.max(0, Math.round(input.durationMs || 0)),
      bestStreak: Math.max(0, Math.round(input.bestStreak || 0)),
      attempts: 1,
      summary: input.summary.slice(0, 400),
      details: (input.details || []).slice(0, 120),
      createdAt: now,
      updatedAt: now
    };
    list.push(created);
    this.tests.set(userId, list);
    return created;
  }
  async deleteTestResult(userId, id) {
    this.tests.set(userId, (this.tests.get(userId) || []).filter((t) => t.id !== id));
  }
};
var storage = db ? new SqliteStorage() : new MemoryStorage();

// server/services/connectivity.ts
import dns from "dns";
var ONLINE_TTL_MS = 25e3;
var OFFLINE_TTL_MS = 6e3;
var MICRO_DROP_RETRY_MS = 1100;
var cachedResult = null;
var inFlightProbe = null;
var NETWORK_ERROR_CODES = /* @__PURE__ */ new Set([
  "ENOTFOUND",
  "EAI_AGAIN",
  "ENETUNREACH",
  "EHOSTUNREACH",
  "ECONNREFUSED",
  "ECONNRESET",
  "ETIMEDOUT",
  "EPIPE",
  "ECONNABORTED",
  "UND_ERR_CONNECT_TIMEOUT",
  "UND_ERR_HEADERS_TIMEOUT",
  "UND_ERR_BODY_TIMEOUT",
  "UND_ERR_SOCKET",
  "ERR_NETWORK"
]);
function isNetworkError(err) {
  const visited = /* @__PURE__ */ new Set();
  let cur = err;
  while (cur && typeof cur === "object" && !visited.has(cur)) {
    visited.add(cur);
    const rec = cur;
    const code = typeof rec.code === "string" ? rec.code.toUpperCase() : "";
    if (NETWORK_ERROR_CODES.has(code)) return true;
    const msg = typeof rec.message === "string" ? rec.message : "";
    if (/\b(fetch failed|network\s*error|failed to fetch|getaddrinfo|socket hang up|eai_again|enotfound|enetunreach|ehostunreach|econnrefused|econnreset|etimedout|timed out|the operation was aborted due to timeout)\b/i.test(
      msg
    )) {
      return true;
    }
    cur = rec.cause;
  }
  if (typeof err === "string") {
    return /\b(fetch failed|enotfound|eai_again|enetunreach|etimedout|econnreset)\b/i.test(err);
  }
  return false;
}
async function lookupWithTimeout(host, timeoutMs = 1800) {
  return new Promise((resolve) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        resolve(false);
      }
    }, timeoutMs);
    dns.lookup(host, (err) => {
      clearTimeout(timer);
      if (!settled) {
        settled = true;
        resolve(!err);
      }
    });
  });
}
async function probeHeadOr204(url, opts) {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), 3800);
  try {
    const res = await fetch(url, {
      method: opts.method,
      redirect: "manual",
      signal: ac.signal,
      headers: { "Cache-Control": "no-cache" }
    });
    if (res.status >= 300 && res.status < 400) return "captive-portal";
    if (opts.expect204) return res.status === 204 ? "ok" : "fail";
    return res.status > 0 ? "ok" : "fail";
  } catch {
    return "fail";
  } finally {
    clearTimeout(timer);
  }
}
async function singleProbePass() {
  const now = Date.now();
  const [dnsGoogle, dnsCf] = await Promise.all([
    lookupWithTimeout("generativelanguage.googleapis.com", 1800),
    lookupWithTimeout("cloudflare.com", 1800)
  ]);
  if (!dnsGoogle && !dnsCf) {
    return { online: false, reason: "no-internet", checkedAt: now, offlineFeaturesReady: true };
  }
  return new Promise((resolve) => {
    const probes = [
      probeHeadOr204("https://generativelanguage.googleapis.com/", { method: "HEAD" }),
      probeHeadOr204("https://clients3.google.com/generate_204", { method: "GET", expect204: true }),
      probeHeadOr204("https://cp.cloudflare.com/generate_204", { method: "GET", expect204: true })
    ];
    let pending = probes.length;
    let sawPortal = false;
    let settled = false;
    const handle = (outcome) => {
      if (settled) return;
      if (outcome === "ok") {
        settled = true;
        resolve({ online: true, reason: "ok", checkedAt: Date.now(), offlineFeaturesReady: true });
        return;
      }
      if (outcome === "captive-portal") sawPortal = true;
      pending--;
      if (pending <= 0) {
        settled = true;
        resolve({
          online: false,
          reason: sawPortal ? "captive-portal" : "no-internet",
          checkedAt: Date.now(),
          offlineFeaturesReady: true
        });
      }
    };
    for (const p of probes) {
      void p.then(handle);
    }
  });
}
async function runActiveProbe() {
  const first = await singleProbePass();
  if (first.online || first.reason === "captive-portal") {
    return first;
  }
  await new Promise((r) => setTimeout(r, MICRO_DROP_RETRY_MS));
  return singleProbePass();
}
async function checkInternetAccess(options) {
  const force = Boolean(options?.force);
  const now = Date.now();
  if (!force && cachedResult) {
    const ttl = cachedResult.online ? ONLINE_TTL_MS : OFFLINE_TTL_MS;
    if (now - cachedResult.checkedAt < ttl) {
      return cachedResult;
    }
  }
  if (inFlightProbe) {
    return inFlightProbe;
  }
  inFlightProbe = runActiveProbe().then((result) => {
    cachedResult = result;
    return result;
  }).finally(() => {
    inFlightProbe = null;
  });
  return inFlightProbe;
}
function markInternetOfflineCache(reason = "no-internet") {
  cachedResult = {
    online: false,
    reason,
    checkedAt: Date.now(),
    offlineFeaturesReady: true
  };
}

// server/services/geminiService.ts
import { randomUUID as randomUUID3 } from "crypto";
import fs3 from "fs";
import path2 from "path";
import dotenv from "dotenv";
import { GoogleGenAI, Type } from "@google/genai";

// server/services/anatomyCatalog.ts
import fs2 from "fs";
import path from "path";
import { fileURLToPath as fileURLToPath2 } from "url";
var __filename2 = fileURLToPath2(import.meta.url);
var __dirname2 = path.dirname(__filename2);
var MODULE_META = [
  { id: "skeletal", slug: "skeletal", title: "Skeletal System", focus: "Axial & appendicular bones" },
  { id: "muscular", slug: "muscular", title: "Muscular System", focus: "Skeletal muscles, layers & actions" },
  { id: "heart", slug: "heart", title: "Cardiovascular System", focus: "Heart chambers, valves & vessels" },
  { id: "brain", slug: "brain", title: "Brain & Neuroanatomy", focus: "Cerebral lobes, cortex & brainstem" },
  { id: "organs", slug: "organs", title: "Visceral Organs", focus: "Thoracic, abdominal & pelvic viscera" },
  { id: "nerves", slug: "nerves", title: "Nervous System", focus: "Cranial, spinal & peripheral nerves" },
  { id: "joints", slug: "joints", title: "Joints & Ligaments", focus: "Articulations, capsules & ligaments" },
  { id: "landmarks", slug: "landmarks", title: "Bone Landmarks", focus: "Processes, fossae, foramina & ridges" },
  { id: "lymphatic", slug: "lymphatic", title: "Lymphatic System", focus: "Lymph nodes, trunks & lymphoid organs" },
  { id: "dental", slug: "dental", title: "Dental Anatomy", focus: "Permanent dentition, arches & roots" }
];
var cachedCatalog = null;
function resolveModulesDir() {
  const candidates = [
    path.join(__dirname2, "..", "client", "public", "anatomy", "modules"),
    path.join(__dirname2, "..", "..", "client", "public", "anatomy", "modules"),
    path.join(__dirname2, "public", "anatomy", "modules"),
    path.join(process.cwd(), "client", "public", "anatomy", "modules"),
    path.join(process.cwd(), "dist", "public", "anatomy", "modules")
  ];
  for (const dir of candidates) {
    if (fs2.existsSync(dir)) return dir;
  }
  return candidates[0];
}
function loadCatalog() {
  if (cachedCatalog) return cachedCatalog;
  const baseDir = resolveModulesDir();
  const modules = [];
  const entries = [];
  const byModuleAndKey = /* @__PURE__ */ new Map();
  for (const meta of MODULE_META) {
    const dataPath = path.join(baseDir, meta.slug, "data.js");
    if (!fs2.existsSync(dataPath)) continue;
    try {
      const raw = fs2.readFileSync(dataPath, "utf8");
      const braceIdx = raw.indexOf("{");
      if (braceIdx < 0) continue;
      const data = JSON.parse(raw.slice(braceIdx).replace(/;\s*$/, ""));
      const regions = (data.regions || []).map((r) => ({
        key: String(r.key),
        label: String(r.label || r.key),
        subs: (r.subs || []).map((s) => ({ key: String(s.key), label: String(s.label || s.key) }))
      }));
      modules.push({ id: meta.id, slug: meta.slug, title: meta.title, focus: meta.focus, regions });
      const regionMap = /* @__PURE__ */ new Map();
      for (const r of regions) {
        regionMap.set(r.key, {
          label: r.label,
          subs: new Map(r.subs.map((s) => [s.key, s.label]))
        });
      }
      const addRecord = (key, obj, isGroup) => {
        const regionKey = String(obj.region || "all");
        const subKey = obj.sub ? String(obj.sub) : void 0;
        const rInfo = regionMap.get(regionKey);
        const regionLabel = rInfo?.label || regionKey;
        const subLabel = subKey ? rInfo?.subs.get(subKey) || subKey : void 0;
        const rawNotes = data.notes?.[key] || obj.group && data.notes?.[obj.group] || (Array.isArray(obj.units) && obj.units.length ? data.notes?.[obj.units[0]] : null) || {};
        const notes = {};
        for (const [nf, nv] of Object.entries(rawNotes)) {
          if (typeof nv === "string" && nv.trim()) notes[nf] = nv.trim();
        }
        const tip = subKey && data.tips?.[`${regionKey}/${subKey}`] || data.tips?.[regionKey] || void 0;
        const name = String(obj.name || obj.tech || key);
        const tech = String(obj.tech || obj.name || key);
        const noteStr = Object.values(notes).join(" ");
        const searchBlob = `${name} ${tech} ${key} ${regionLabel} ${subLabel || ""} ${noteStr}`.toLowerCase().replace(/_/g, " ");
        const entry = {
          moduleId: meta.id,
          moduleSlug: meta.slug,
          moduleTitle: meta.title,
          key,
          isGroup,
          name,
          tech,
          regionKey,
          regionLabel,
          subKey,
          subLabel,
          notes,
          tip: typeof tip === "string" ? tip : void 0,
          searchBlob
        };
        entries.push(entry);
        const lookupKey = `${meta.id}:${key}`;
        if (!byModuleAndKey.has(lookupKey) || isGroup) {
          byModuleAndKey.set(lookupKey, entry);
        }
      };
      for (const [k, v] of Object.entries(data.groups || {})) {
        addRecord(k, v, true);
      }
      for (const [k, v] of Object.entries(data.units || {})) {
        addRecord(k, v, false);
      }
    } catch (err) {
      console.warn(`[AnatomyCatalog] Failed to load ${meta.slug}:`, err);
    }
  }
  cachedCatalog = { modules, entries, byModuleAndKey };
  return cachedCatalog;
}
function listCatalogModules() {
  return loadCatalog().modules;
}
function getCatalogStructure(moduleId, key) {
  return loadCatalog().byModuleAndKey.get(`${moduleId}:${key}`) || null;
}
function searchCatalogStructures(query, moduleId, limit = 12) {
  const { entries } = loadCatalog();
  const q = query.trim().toLowerCase().replace(/_/g, " ");
  if (!q) return [];
  const terms = q.split(/\s+/).filter(Boolean);
  const scored = [];
  const seen = /* @__PURE__ */ new Set();
  for (const e of entries) {
    if (moduleId && e.moduleId !== moduleId && e.moduleSlug !== moduleId) continue;
    const nameLow = e.name.toLowerCase();
    const techLow = e.tech.toLowerCase();
    if (!terms.every((t) => e.searchBlob.includes(t))) continue;
    const dedupe = `${e.moduleId}:${techLow}`;
    if (seen.has(dedupe)) continue;
    seen.add(dedupe);
    let score = 0;
    if (techLow === q || nameLow === q) score += 100;
    else if (techLow.startsWith(q) || nameLow.startsWith(q)) score += 60;
    else if (terms.every((t) => techLow.includes(t))) score += 35;
    else if (terms.every((t) => nameLow.includes(t))) score += 25;
    else score += 5;
    if (e.isGroup) score += 8;
    if (moduleId && e.moduleId === moduleId) score += 4;
    scored.push({ entry: e, score });
  }
  scored.sort((a, b) => b.score - a.score || a.entry.tech.length - b.entry.tech.length);
  return scored.slice(0, limit).map((s) => s.entry);
}

// server/services/webGrounding.ts
var domLibsPromise = null;
function getDomLibs() {
  if (!domLibsPromise) {
    domLibsPromise = Promise.all([import("jsdom"), import("@mozilla/readability")]).then(
      ([jsdomMod, readMod]) => ({
        JSDOM: jsdomMod.JSDOM,
        Readability: readMod.Readability
      })
    );
  }
  return domLibsPromise;
}
var STOP_WORDS = /* @__PURE__ */ new Set([
  "the",
  "and",
  "for",
  "with",
  "that",
  "this",
  "from",
  "what",
  "when",
  "where",
  "which",
  "how",
  "does",
  "into",
  "about",
  "between",
  "versus",
  "compare",
  "explain",
  "describe",
  "tell",
  "could",
  "would",
  "their",
  "these",
  "those",
  "look",
  "check",
  "search",
  "find",
  "open",
  "read",
  "site",
  "website",
  "page",
  "link"
]);
var GENERIC_DESCRIPTORS = /* @__PURE__ */ new Set([
  "mechanism",
  "action",
  "clinical",
  "effects",
  "effect",
  "overview",
  "summary",
  "role",
  "function",
  "treatment",
  "management",
  "pathophysiology",
  "anatomy",
  "pharmacology",
  "diagnosis",
  "causes",
  "symptoms",
  "properties",
  "uses",
  "latest",
  "today",
  "current",
  "upcoming",
  "schedule",
  "scores",
  "stats",
  "standings"
]);
var KNOWN_SITE_NAMES = {
  "espn.com": "ESPN",
  "nba.com": "NBA.com",
  "nfl.com": "NFL.com",
  "nhl.com": "NHL.com",
  "mlb.com": "MLB.com",
  "premierleague.com": "Premier League",
  "uefa.com": "UEFA.com",
  "fifa.com": "FIFA",
  "bbcsport.com": "BBC Sport",
  "bbc.com": "BBC",
  "bbc.co.uk": "BBC",
  "reuters.com": "Reuters",
  "apnews.com": "AP News",
  "cnn.com": "CNN",
  "nytimes.com": "The New York Times",
  "theguardian.com": "The Guardian",
  "en.wikipedia.org": "Wikipedia",
  "wikipedia.org": "Wikipedia",
  "pubmed.ncbi.nlm.nih.gov": "PubMed",
  "pmc.ncbi.nlm.nih.gov": "PubMed Central",
  "ncbi.nlm.nih.gov": "NCBI / StatPearls",
  "medlineplus.gov": "MedlinePlus",
  "europepmc.org": "Europe PMC",
  "dailymed.nlm.nih.gov": "DailyMed",
  "fda.gov": "FDA",
  "github.com": "GitHub",
  "docs.github.com": "GitHub Docs",
  "stackoverflow.com": "Stack Overflow",
  "developer.mozilla.org": "MDN Web Docs",
  "arxiv.org": "arXiv",
  "nature.com": "Nature",
  "science.org": "Science",
  "nejm.org": "NEJM",
  "thelancet.com": "The Lancet",
  "jamanetwork.com": "JAMA Network",
  "mayoclinic.org": "Mayo Clinic",
  "clevelandclinic.org": "Cleveland Clinic",
  "webmd.com": "WebMD",
  "healthline.com": "Healthline",
  "who.int": "WHO",
  "cdc.gov": "CDC",
  "cbssports.com": "CBS Sports",
  "bleacherreport.com": "Bleacher Report",
  "theathletic.com": "The Athletic",
  "skysports.com": "Sky Sports",
  "goal.com": "GOAL",
  "formula1.com": "Formula 1",
  "basketball-reference.com": "Basketball Reference"
};
var NAMED_BRAND_DOMAINS = [
  [/\bespn\b/i, "espn.com"],
  [/\bnba\.com\b|\bnba official\b/i, "nba.com"],
  [/\bnfl\.com\b/i, "nfl.com"],
  [/\bpremier\s*league\b/i, "premierleague.com"],
  [/\buefa\b/i, "uefa.com"],
  [/\bwikipedia\b|\bwiki\b/i, "en.wikipedia.org"],
  [/\bbbc\b/i, "bbc.com"],
  [/\breuters\b/i, "reuters.com"],
  [/\bap\s*news\b/i, "apnews.com"],
  [/\bmayo\s*clinic\b/i, "mayoclinic.org"],
  [/\bcleveland\s*clinic\b/i, "clevelandclinic.org"],
  [/\bmedlineplus\b/i, "medlineplus.gov"],
  [/\bpubmed\b/i, "pubmed.ncbi.nlm.nih.gov"],
  [/\bgithub\b/i, "github.com"],
  [/\bmdn\b/i, "developer.mozilla.org"],
  [/\bstack\s*overflow\b/i, "stackoverflow.com"],
  [/\barxiv\b/i, "arxiv.org"],
  [/\bsamplesize1\b/i, "samplesize1.com"]
];
function extractDomain(rawUrl) {
  try {
    return new URL(rawUrl).hostname.replace(/^www\./i, "").toLowerCase();
  } catch {
    return "";
  }
}
function resolveSiteName(domain, hint) {
  const cleanDomain = domain.replace(/^www\./i, "").toLowerCase();
  if (KNOWN_SITE_NAMES[cleanDomain]) return KNOWN_SITE_NAMES[cleanDomain];
  if (hint) {
    const cleanHint = hint.trim();
    if (cleanHint && cleanHint.length <= 36 && !/^(doi\.org|google news|bing|web|unknown)$/i.test(cleanHint) && !cleanHint.includes("http")) {
      return cleanHint;
    }
  }
  return cleanDomain || "Web";
}
function buildFaviconUrl(domain) {
  if (!domain) return "";
  return `https://www.google.com/s2/favicons?domain_url=${encodeURIComponent(`https://${domain}`)}&sz=64`;
}
function isSafePublicUrl(rawUrl) {
  try {
    const u = new URL(rawUrl);
    if (u.protocol !== "http:" && u.protocol !== "https:") return false;
    const host = u.hostname.toLowerCase();
    if (host === "localhost" || host === "0.0.0.0" || host === "::1" || host.endsWith(".local") || host.endsWith(".internal")) {
      return false;
    }
    if (/^127\.|^10\.|^192\.168\.|^169\.254\./.test(host)) return false;
    if (/^172\.(1[6-9]|2\d|3[0-1])\./.test(host)) return false;
    return host.includes(".");
  } catch {
    return false;
  }
}
async function fetchTextWithTimeout(url, timeoutMs = 4200, headers) {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: ac.signal,
      redirect: "follow",
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
        Accept: "text/html,application/xhtml+xml,application/xml,application/json;q=0.9,*/*;q=0.8",
        ...headers
      }
    });
    const text2 = await res.text();
    return {
      ok: res.ok,
      status: res.status,
      finalUrl: res.url || url,
      contentType: res.headers.get("content-type") || "",
      text: text2
    };
  } finally {
    clearTimeout(timer);
  }
}
function cleanText(raw) {
  return raw.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
}
function decodeXmlEntities(raw) {
  return raw.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&apos;/g, "'").replace(/&nbsp;/g, " ");
}
function tokenizeQuery(query) {
  const raw = query.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length >= 2 && !STOP_WORDS.has(w));
  const unique = Array.from(new Set(raw));
  const subjectTokens = unique.filter((w) => !GENERIC_DESCRIPTORS.has(w));
  const detailTokens = unique.filter((w) => GENERIC_DESCRIPTORS.has(w));
  return {
    subjectTokens: subjectTokens.length > 0 ? subjectTokens : unique,
    detailTokens,
    allTokens: unique
  };
}
function looksBiomedical(query) {
  return /\b(anatomy|anatomical|muscle|bone|nerve|vein|artery|organ|heart|brain|lung|kidney|liver|spleen|joint|ligament|tendon|cranial|spine|vertebra|thorax|pelvis|abdomen|clinical|medicine|medical|drug|dose|dosing|mg|toxicity|adverse|contraindic|fda|receptor|agonist|antagonist|inhibitor|blocker|ssri|antibiotic|medication|pharmacology|pathology|physiology|disease|syndrome|symptom|treatment|diagnosis|therapy|patient|cell|enzyme|protein|virus|bacteria|infection|cancer|tumor|blood|serum|renal|hepatic|cardiac|pulmonary|neuro|serotonin|dopamine|mdma|insulin|diabetes|hypertension|sepsis|stroke|fracture)\b/i.test(
    query
  );
}
function scoreCandidate(subjectTokens, detailTokens, fullQueryLower, title, snippet, preferredDomain, candidateDomain, candidateUrl) {
  const tLower = title.toLowerCase();
  const sLower = snippet.toLowerCase();
  const uLower = `${candidateDomain || ""} ${candidateUrl || ""}`.toLowerCase();
  let score = 0;
  if (preferredDomain && candidateDomain && candidateDomain.includes(preferredDomain)) {
    score += 8;
  }
  if (fullQueryLower.length >= 4 && (tLower.includes(fullQueryLower) || sLower.includes(fullQueryLower))) {
    score += 10;
  }
  const primary = subjectTokens[0];
  let matchedSubjectInTitle = 0;
  if (primary) {
    if (tLower.includes(primary)) {
      score += 9;
      matchedSubjectInTitle++;
    } else if (uLower.includes(primary)) {
      score += 6.5;
      matchedSubjectInTitle++;
    } else if (sLower.includes(primary)) {
      score += 4;
    } else if (primary.length >= 3 && !preferredDomain) {
      score -= 6;
    }
  }
  for (const tok of subjectTokens.slice(1)) {
    if (tLower.includes(tok)) {
      score += 4.5;
      matchedSubjectInTitle++;
    } else if (uLower.includes(tok)) {
      score += 4;
      matchedSubjectInTitle++;
    } else if (sLower.includes(tok)) {
      score += 2;
    }
  }
  for (const tok of detailTokens) {
    if (tLower.includes(tok)) score += 1.5;
    else if (sLower.includes(tok)) score += 0.7;
  }
  if (subjectTokens.length >= 1 && matchedSubjectInTitle === 0 && score < 4) {
    score -= 2;
  }
  return score;
}
async function extractHtmlMetadataAndContent(html, finalUrl) {
  const headSlice = html.slice(0, 6e3);
  const blocked = /verify you are human|captcha|cf-turnstile|attention required! \| cloudflare|unusual traffic/i.test(
    headSlice
  ) && !/<article|<main/i.test(html);
  const { JSDOM, Readability } = await getDomLibs();
  const dom = new JSDOM(html, { url: finalUrl });
  const doc = dom.window.document;
  const domain = extractDomain(finalUrl);
  let faviconUrl = "";
  const iconLinks = Array.from(
    doc.querySelectorAll('link[rel~="icon"], link[rel="shortcut icon"], link[rel="apple-touch-icon"]')
  );
  for (const el of iconLinks) {
    const href = el.getAttribute("href")?.trim();
    if (href && !href.startsWith("data:image/svg+xml,<svg></svg>")) {
      try {
        faviconUrl = new URL(href, finalUrl).href;
        break;
      } catch {
      }
    }
  }
  if (!faviconUrl && domain) {
    faviconUrl = buildFaviconUrl(domain);
  }
  const ogSiteName = doc.querySelector('meta[property="og:site_name"]')?.getAttribute("content")?.trim();
  const appName = doc.querySelector('meta[name="application-name"]')?.getAttribute("content")?.trim();
  const siteName = resolveSiteName(domain, ogSiteName || appName);
  const tableRows = [];
  const tables = Array.from(doc.querySelectorAll("table")).slice(0, 3);
  for (const tbl of tables) {
    const trs = Array.from(tbl.querySelectorAll("tr")).slice(0, 14);
    for (const tr of trs) {
      const cells = Array.from(tr.querySelectorAll("th,td")).map((c) => cleanText(c.textContent || "")).filter(Boolean);
      if (cells.length >= 2) {
        tableRows.push(cells.join(" | "));
      }
    }
  }
  const parsed = new Readability(doc).parse();
  const bodyText = cleanText(parsed?.textContent || doc.body?.textContent || "");
  const title = cleanText(parsed?.title || doc.title || siteName || domain);
  const combined = tableRows.length > 0 ? `${bodyText.slice(0, 1800)}

[Extracted Table Data]
${tableRows.slice(0, 20).join("\n")}` : bodyText.slice(0, 2600);
  return {
    title,
    siteName,
    faviconUrl,
    content: combined,
    blocked
  };
}
async function readWebpage(rawUrlOrDomain, collectedCitations, emitStatus) {
  let target = rawUrlOrDomain.trim().replace(/^<|>$/g, "");
  if (!/^https?:\/\//i.test(target)) {
    target = `https://${target}`;
  }
  if (!isSafePublicUrl(target)) {
    return {
      ok: false,
      error: "Only public http/https website URLs can be read."
    };
  }
  const initialDomain = extractDomain(target);
  const initialSite = resolveSiteName(initialDomain);
  emitStatus?.(`Opening ${initialSite}\u2026`, [
    { domain: initialDomain, siteName: initialSite, iconUrl: buildFaviconUrl(initialDomain) }
  ]);
  const fetchTargetWithWwwRetry = async (urlStr) => {
    try {
      return await fetchTextWithTimeout(urlStr, 5e3);
    } catch (firstErr) {
      const parsed = new URL(urlStr);
      const code = String(firstErr?.cause?.code || firstErr?.code || "");
      const retryWww = !parsed.hostname.startsWith("www.") && (/CERT|TLS|ALTNAME|ECONNREFUSED|ENOTFOUND/i.test(code) || /certificate|altname/i.test(String(firstErr?.message)));
      if (retryWww) {
        parsed.hostname = `www.${parsed.hostname}`;
        return await fetchTextWithTimeout(parsed.href, 5e3);
      }
      throw firstErr;
    }
  };
  try {
    const res = await fetchTargetWithWwwRetry(target);
    const finalDomain = extractDomain(res.finalUrl) || initialDomain;
    if (!res.ok) {
      return {
        ok: false,
        url: res.finalUrl,
        domain: finalDomain,
        status: res.status,
        error: `Website returned HTTP ${res.status}.`
      };
    }
    if (res.contentType.includes("application/json")) {
      const jsonSnippet = res.text.slice(0, 2600);
      const fav = buildFaviconUrl(finalDomain);
      const siteName = resolveSiteName(finalDomain);
      emitStatus?.(`Reading ${siteName}\u2026`, [{ domain: finalDomain, siteName, iconUrl: fav }]);
      if (!collectedCitations.some((c) => c.url === res.finalUrl)) {
        collectedCitations.push({
          title: `${siteName} (${finalDomain})`,
          url: res.finalUrl,
          domain: finalDomain,
          siteName,
          faviconUrl: fav,
          snippet: jsonSnippet.slice(0, 220)
        });
      }
      return { ok: true, url: res.finalUrl, domain: finalDomain, siteName, content: jsonSnippet };
    }
    const meta = await extractHtmlMetadataAndContent(res.text, res.finalUrl);
    if (meta.blocked) {
      return {
        ok: false,
        blockedByCaptcha: true,
        url: res.finalUrl,
        domain: finalDomain,
        note: `${meta.siteName} blocked automated reading with an anti-bot or verification gate. Explain honestly that automated reading was blocked by the site and never bypass verification challenges.`
      };
    }
    emitStatus?.(`Reading ${meta.siteName}\u2026`, [
      { domain: finalDomain, siteName: meta.siteName, iconUrl: meta.faviconUrl }
    ]);
    const newCit = {
      title: (meta.title || meta.siteName).slice(0, 120),
      url: res.finalUrl,
      domain: finalDomain,
      siteName: meta.siteName,
      faviconUrl: meta.faviconUrl,
      snippet: meta.content.slice(0, 220)
    };
    const existingIdx = collectedCitations.findIndex(
      (c) => c.url.replace(/\/+$/, "").toLowerCase() === res.finalUrl.replace(/\/+$/, "").toLowerCase()
    );
    if (existingIdx >= 0) {
      collectedCitations[existingIdx] = newCit;
    } else {
      collectedCitations.push(newCit);
    }
    return {
      ok: true,
      url: res.finalUrl,
      domain: finalDomain,
      siteName: meta.siteName,
      title: meta.title,
      content: meta.content
    };
  } catch (err) {
    if (isNetworkError(err)) {
      return {
        ok: false,
        offline: true,
        error: `Could not reach ${initialSite} because there is no active internet connection.`
      };
    }
    return {
      ok: false,
      url: target,
      error: `Could not read ${initialSite}: ${err?.message || "timeout"}`
    };
  }
}
function decodeDdgRedirect(rawHref) {
  try {
    const full = rawHref.startsWith("//") ? `https:${rawHref}` : rawHref;
    const u = new URL(full, "https://lite.duckduckgo.com");
    const uddg = u.searchParams.get("uddg");
    if (uddg && isSafePublicUrl(uddg)) return uddg;
    if (isSafePublicUrl(full) && !u.hostname.includes("duckduckgo.com")) return full;
  } catch {
  }
  return "";
}
async function fetchDuckDuckGoLite(query) {
  const url = `https://lite.duckduckgo.com/lite/?q=${encodeURIComponent(query)}`;
  const res = await fetchTextWithTimeout(url, 5200, {
    "Accept-Language": "en-US,en;q=0.9"
  });
  if (!res.ok) return [];
  if (/anomaly|challenge-form|verify you are human/i.test(res.text.slice(0, 8e3)) && !res.text.includes("result-link")) {
    return [];
  }
  const { JSDOM } = await getDomLibs();
  const dom = new JSDOM(res.text, { url });
  const doc = dom.window.document;
  const links = Array.from(doc.querySelectorAll("a.result-link"));
  const out = [];
  for (const a of links) {
    const href = a.getAttribute("href") || "";
    const targetUrl = decodeDdgRedirect(href);
    const title = cleanText(a.textContent || "");
    if (!title || !targetUrl) continue;
    const domain = extractDomain(targetUrl);
    if (!domain) continue;
    let snippet = "";
    let row = a.closest("tr")?.nextElementSibling || null;
    for (let step = 0; step < 3 && row; step++) {
      const snipEl = row.querySelector(".result-snippet");
      if (snipEl) {
        snippet = cleanText(snipEl.textContent || "");
        break;
      }
      row = row.nextElementSibling;
    }
    const siteName = resolveSiteName(domain);
    out.push({
      sourceName: siteName,
      siteName,
      title,
      url: targetUrl,
      domain,
      faviconUrl: buildFaviconUrl(domain),
      snippet: snippet.slice(0, 750) || title,
      readableHtml: true
    });
    if (out.length >= 8) break;
  }
  return out;
}
async function fetchGoogleNewsRss(query) {
  const url = `https://news.google.com/rss/search?q=${encodeURIComponent(query)}&hl=en-US&gl=US&ceid=US:en`;
  const res = await fetchTextWithTimeout(url, 4200);
  if (!res.ok) return [];
  const out = [];
  const itemRe = /<item>([\s\S]*?)<\/item>/g;
  let m;
  while ((m = itemRe.exec(res.text)) !== null) {
    const block = m[1] || "";
    const rawTitle = cleanText(decodeXmlEntities(block.match(/<title>([\s\S]*?)<\/title>/)?.[1] || ""));
    const link = decodeXmlEntities(block.match(/<link>([\s\S]*?)<\/link>/)?.[1] || "").trim();
    const pubDate = cleanText(block.match(/<pubDate>([\s\S]*?)<\/pubDate>/)?.[1] || "");
    const sourceMatch = block.match(/<source[^>]*url="([^"]+)"[^>]*>([\s\S]*?)<\/source>/i);
    const publisherUrl = decodeXmlEntities(sourceMatch?.[1] || "").trim();
    const publisherName = cleanText(decodeXmlEntities(sourceMatch?.[2] || ""));
    const domain = extractDomain(publisherUrl) || extractDomain(link);
    if (!rawTitle || !domain || domain === "news.google.com") continue;
    const siteName = resolveSiteName(domain, publisherName);
    const cleanTitle = rawTitle.replace(/\s+-\s+[^-]+$/, "").trim() || rawTitle;
    out.push({
      sourceName: siteName,
      siteName,
      title: cleanTitle,
      url: link || publisherUrl,
      domain,
      faviconUrl: buildFaviconUrl(domain),
      snippet: `${cleanTitle} (${siteName}${pubDate ? ` \xB7 ${pubDate.slice(0, 16)}` : ""})`,
      readableHtml: false
    });
    if (out.length >= 5) break;
  }
  return out;
}
function reconstructOpenAlexAbstract(inv) {
  if (!inv || typeof inv !== "object") return "";
  const words = [];
  for (const [word, positions] of Object.entries(inv)) {
    if (!Array.isArray(positions)) continue;
    for (const pos of positions) {
      if (pos >= 0 && pos < 350) words[pos] = word;
    }
  }
  return words.filter(Boolean).join(" ").trim();
}
async function fetchOpenAlex(query) {
  const url = `https://api.openalex.org/works?search=${encodeURIComponent(query)}&per-page=5&sort=relevance_score:desc`;
  const res = await fetchTextWithTimeout(url, 4e3);
  if (!res.ok) return [];
  const data = JSON.parse(res.text);
  const results = Array.isArray(data?.results) ? data.results : [];
  const out = [];
  for (const w of results) {
    const title = String(w?.title || "").trim();
    const oaUrl = String(w?.open_access?.oa_url || "").trim();
    const landing = String(w?.primary_location?.landing_page_url || "").trim();
    const nonDoi = [oaUrl, landing].find((u) => u && !/^https?:\/\/(dx\.)?doi\.org\//i.test(u)) || "";
    const targetUrl = nonDoi || oaUrl || landing || String(w?.doi || "").trim();
    if (!title || !targetUrl) continue;
    const domain = extractDomain(targetUrl);
    if (!domain) continue;
    const journal = String(w?.primary_location?.source?.display_name || "");
    const siteName = resolveSiteName(domain, journal);
    const abstract = reconstructOpenAlexAbstract(w?.abstract_inverted_index);
    out.push({
      sourceName: siteName,
      siteName,
      title,
      url: targetUrl,
      domain,
      faviconUrl: buildFaviconUrl(domain),
      snippet: abstract.slice(0, 700) || `${title} \u2014 ${siteName}`,
      readableHtml: Boolean(oaUrl && !oaUrl.endsWith(".pdf"))
    });
  }
  return out;
}
async function fetchMedlinePlus(query) {
  const url = `https://wsearch.nlm.nih.gov/ws/query?db=healthTopics&term=${encodeURIComponent(query)}&retmax=3`;
  const res = await fetchTextWithTimeout(url, 4e3);
  if (!res.ok) return [];
  const docs = [];
  const docRe = /<document[^>]*url="([^"]+)"[^>]*>([\s\S]*?)<\/document>/g;
  let match;
  while ((match = docRe.exec(res.text)) !== null) {
    docs.push({ url: match[1] || "", body: match[2] || "" });
  }
  const out = [];
  for (const d of docs) {
    const docUrl = decodeXmlEntities(d.url).trim();
    const body = d.body;
    const title = cleanText(decodeXmlEntities(body.match(/<content name="title">([\s\S]*?)<\/content>/)?.[1] || ""));
    const snippet = cleanText(decodeXmlEntities(body.match(/<content name="FullSummary">([\s\S]*?)<\/content>/)?.[1] || "")).slice(0, 800);
    const domain = extractDomain(docUrl) || "medlineplus.gov";
    if (title && docUrl) {
      out.push({
        sourceName: "MedlinePlus",
        siteName: "MedlinePlus",
        title,
        url: docUrl,
        domain,
        faviconUrl: buildFaviconUrl(domain),
        snippet: snippet || title,
        readableHtml: true
      });
    }
  }
  return out;
}
async function fetchNcbiBooks(query) {
  const searchUrl = `https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esearch.fcgi?db=books&term=${encodeURIComponent(query)}&retmax=3&retmode=json`;
  const sr = await fetchTextWithTimeout(searchUrl, 3800);
  if (!sr.ok) return [];
  const sj = JSON.parse(sr.text);
  const ids = Array.isArray(sj?.esearchresult?.idlist) ? sj.esearchresult.idlist : [];
  if (ids.length === 0) return [];
  const sumUrl = `https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esummary.fcgi?db=books&id=${ids.join(",")}&retmode=json`;
  const er = await fetchTextWithTimeout(sumUrl, 3800);
  if (!er.ok) return [];
  const ej = JSON.parse(er.text);
  const out = [];
  for (const id of ids) {
    const rec = ej?.result?.[id];
    const title = String(rec?.title || "").trim();
    const acc = String(rec?.book || rec?.chapteraccessionid || "").trim();
    const docUrl = acc ? `https://www.ncbi.nlm.nih.gov/books/${acc}/` : `https://www.ncbi.nlm.nih.gov/books/?term=${encodeURIComponent(title || query)}`;
    if (title) {
      out.push({
        sourceName: "NCBI / StatPearls",
        siteName: "NCBI / StatPearls",
        title,
        url: docUrl,
        domain: "ncbi.nlm.nih.gov",
        faviconUrl: buildFaviconUrl("ncbi.nlm.nih.gov"),
        snippet: cleanText(String(rec?.booktitle || title)),
        readableHtml: Boolean(acc)
      });
    }
  }
  return out;
}
async function fetchPubMed(query) {
  const searchUrl = `https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esearch.fcgi?db=pubmed&term=${encodeURIComponent(query)}&retmax=3&sort=relevance&retmode=json`;
  const sr = await fetchTextWithTimeout(searchUrl, 3800);
  if (!sr.ok) return [];
  const sj = JSON.parse(sr.text);
  const ids = Array.isArray(sj?.esearchresult?.idlist) ? sj.esearchresult.idlist : [];
  if (ids.length === 0) return [];
  const sumUrl = `https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esummary.fcgi?db=pubmed&id=${ids.join(",")}&retmode=json`;
  const er = await fetchTextWithTimeout(sumUrl, 3800);
  if (!er.ok) return [];
  const ej = JSON.parse(er.text);
  const out = [];
  for (const id of ids) {
    const rec = ej?.result?.[id];
    const title = cleanText(String(rec?.title || ""));
    if (!title) continue;
    const journal = String(rec?.fulljournalname || rec?.source || "PubMed");
    out.push({
      sourceName: "PubMed",
      siteName: "PubMed",
      title,
      url: `https://pubmed.ncbi.nlm.nih.gov/${id}/`,
      domain: "pubmed.ncbi.nlm.nih.gov",
      faviconUrl: buildFaviconUrl("pubmed.ncbi.nlm.nih.gov"),
      snippet: `${title} \u2014 ${journal}`,
      readableHtml: true
    });
  }
  return out;
}
async function fetchEuropePmc(query) {
  const url = `https://www.ebi.ac.uk/europepmc/webservices/rest/search?query=${encodeURIComponent(query)}&resultType=core&pageSize=3&sort_cited=y&format=json`;
  const res = await fetchTextWithTimeout(url, 4e3);
  if (!res.ok) return [];
  const data = JSON.parse(res.text);
  const rows = Array.isArray(data?.resultList?.result) ? data.resultList.result : [];
  const out = [];
  for (const item of rows) {
    const title = String(item?.title || "").trim();
    const abs = cleanText(String(item?.abstractText || ""));
    const docUrl = item?.pmcid ? `https://europepmc.org/article/PMC/${item.pmcid}` : item?.pmid ? `https://europepmc.org/article/MED/${item.pmid}` : "";
    if (title && docUrl) {
      out.push({
        sourceName: "Europe PMC",
        siteName: "Europe PMC",
        title,
        url: docUrl,
        domain: "europepmc.org",
        faviconUrl: buildFaviconUrl("europepmc.org"),
        snippet: abs.slice(0, 700) || title,
        readableHtml: false
      });
    }
  }
  return out;
}
async function fetchWikipedia(query) {
  const url = `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(query)}&srlimit=3&utf8=1&format=json`;
  const res = await fetchTextWithTimeout(url, 3800);
  if (!res.ok) return [];
  const data = JSON.parse(res.text);
  const hits = Array.isArray(data?.query?.search) ? data.query.search : [];
  if (hits.length === 0) return [];
  const topTitles = hits.slice(0, 2).map((h) => String(h.title || "").trim()).filter(Boolean);
  const summaries = await Promise.allSettled(
    topTitles.map(
      (t) => fetchTextWithTimeout(
        `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(t.replace(/\s+/g, "_"))}`,
        3500
      ).then((r) => r.ok ? JSON.parse(r.text) : null)
    )
  );
  const out = [];
  for (let i = 0; i < topTitles.length; i++) {
    const entry = summaries[i];
    const sum = entry.status === "fulfilled" ? entry.value : null;
    const title = String(sum?.title || topTitles[i]);
    const pageUrl = sum?.content_urls?.desktop?.page || `https://en.wikipedia.org/wiki/${encodeURIComponent(title.replace(/\s+/g, "_"))}`;
    const extract = cleanText(String(sum?.extract || hits[i]?.snippet || ""));
    out.push({
      sourceName: "Wikipedia",
      siteName: "Wikipedia",
      title,
      url: pageUrl,
      domain: "en.wikipedia.org",
      faviconUrl: buildFaviconUrl("en.wikipedia.org"),
      snippet: extract.slice(0, 750),
      readableHtml: false
    });
  }
  return out;
}
async function fetchOpenFdaIfRelevant(query) {
  const looksDrugRelated = /\b(drug|dose|dosing|mg|toxicity|adverse|contraindic|fda|receptor|agonist|antagonist|inhibitor|blocker|ssri|antibiotic|medication|pharmacology|overdose|mdma|amphetamine|serotonin)\b/i.test(
    query
  );
  if (!looksDrugRelated) return [];
  const { subjectTokens } = tokenizeQuery(query);
  const terms = subjectTokens.slice(0, 2).join("+");
  if (!terms) return [];
  const url = `https://api.fda.gov/drug/label.json?search=${encodeURIComponent(terms)}&limit=2`;
  const res = await fetchTextWithTimeout(url, 3800);
  if (!res.ok) return [];
  const data = JSON.parse(res.text);
  const rows = Array.isArray(data?.results) ? data.results : [];
  const out = [];
  for (const r of rows) {
    const brand = r?.openfda?.brand_name?.[0] || r?.openfda?.generic_name?.[0];
    if (!brand) continue;
    const ind = cleanText(String(r?.indications_and_usage?.[0] || ""));
    const warn = cleanText(String(r?.boxed_warning?.[0] || r?.warnings_and_cautions?.[0] || ""));
    const mech = cleanText(String(r?.mechanism_of_action?.[0] || ""));
    const snippet = [mech, ind, warn].filter(Boolean).join(" ").slice(0, 750);
    const setId = r?.set_id;
    const docUrl = setId ? `https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=${encodeURIComponent(setId)}` : `https://www.fda.gov/drugs`;
    const domain = extractDomain(docUrl) || "fda.gov";
    const siteName = resolveSiteName(domain);
    out.push({
      sourceName: siteName,
      siteName,
      title: `${brand} \u2014 Official Prescribing Information`,
      url: docUrl,
      domain,
      faviconUrl: buildFaviconUrl(domain),
      snippet: snippet || brand,
      readableHtml: false
    });
  }
  return out;
}
async function enrichCandidateFromPage(item) {
  if (!isSafePublicUrl(item.url) || item.url.includes("news.google.com/rss/")) return;
  try {
    const res = await fetchTextWithTimeout(item.url, 3600);
    if (!res.ok || !res.contentType.includes("text/html")) return;
    const meta = await extractHtmlMetadataAndContent(res.text, res.finalUrl);
    if (meta.blocked) return;
    const finalDomain = extractDomain(res.finalUrl) || item.domain;
    item.url = res.finalUrl;
    item.domain = finalDomain;
    item.siteName = meta.siteName || item.siteName;
    if (meta.faviconUrl) item.faviconUrl = meta.faviconUrl;
    if (meta.content.length > item.snippet.length) {
      item.snippet = meta.content.slice(0, 1400);
    }
  } catch {
  }
}
function detectTargetSiteDomain(query, explicitSite) {
  if (explicitSite) {
    const clean = explicitSite.replace(/^https?:\/\//i, "").replace(/^www\./i, "").split("/")[0].toLowerCase();
    if (clean.includes(".")) return clean;
  }
  const explicitDomainMatch = query.match(
    /\b([a-z0-9-]{2,}\.(?:com|org|net|edu|gov|io|ai|co|uk|dev|app))\b/i
  );
  if (explicitDomainMatch) {
    return explicitDomainMatch[1].toLowerCase();
  }
  for (const [re, dom] of NAMED_BRAND_DOMAINS) {
    if (re.test(query)) return dom;
  }
  return void 0;
}
async function searchBroadOpenWeb(query, collectedCitations, emitStatus, options) {
  const cleanQ = query.trim();
  if (/^https?:\/\/\S+$/i.test(cleanQ)) {
    return readWebpage(cleanQ, collectedCitations, emitStatus);
  }
  const targetDomain = detectTargetSiteDomain(cleanQ, options?.targetSite);
  const { subjectTokens, detailTokens, allTokens } = tokenizeQuery(cleanQ);
  const fullLower = cleanQ.toLowerCase();
  const primarySubject = subjectTokens[0] || allTokens[0] || cleanQ;
  const conciseQuery = subjectTokens.slice(0, 3).join(" ") || primarySubject;
  const broadQuery = allTokens.slice(0, 6).join(" ") || conciseQuery;
  if (!options?.skipSearchStatus) {
    if (targetDomain) {
      const targetName = resolveSiteName(targetDomain);
      emitStatus?.(`Searching ${targetName} for "${cleanQ}"\u2026`, [
        { domain: targetDomain, siteName: targetName, iconUrl: buildFaviconUrl(targetDomain) }
      ]);
    } else {
      emitStatus?.(`Searching the web for "${cleanQ}"\u2026`);
    }
  }
  const calls = [
    fetchDuckDuckGoLite(
      targetDomain ? `site:${targetDomain} ${broadQuery.replace(targetDomain, "").trim()}` : cleanQ
    ),
    fetchWikipedia(conciseQuery)
  ];
  if (targetDomain) {
    calls.push(fetchDuckDuckGoLite(cleanQ));
  }
  if (!looksBiomedical(cleanQ) || /\b(202[4-9]|today|latest|news|update|season|game|score|match)\b/i.test(cleanQ)) {
    calls.push(fetchGoogleNewsRss(targetDomain ? `${targetDomain} ${broadQuery}` : broadQuery));
  }
  if (looksBiomedical(cleanQ)) {
    calls.push(
      fetchOpenAlex(broadQuery),
      fetchPubMed(conciseQuery),
      fetchMedlinePlus(primarySubject),
      fetchNcbiBooks(conciseQuery),
      fetchEuropePmc(broadQuery),
      fetchOpenFdaIfRelevant(cleanQ)
    );
    if (conciseQuery !== primarySubject) {
      calls.push(fetchWikipedia(primarySubject));
    }
  }
  const providerCalls = await Promise.allSettled(calls);
  const rawCandidates = [];
  let networkFailures = 0;
  for (const res of providerCalls) {
    if (res.status === "fulfilled") {
      rawCandidates.push(...res.value);
    } else if (isNetworkError(res.reason)) {
      networkFailures++;
    }
  }
  if (rawCandidates.length === 0 && networkFailures > 0 && networkFailures === providerCalls.length) {
    emitStatus?.("Web search failed (no internet connection)\u2026");
    return {
      offline: true,
      unavailable: true,
      note: "Live web search failed because there is no internet connection."
    };
  }
  const scored = rawCandidates.map((c) => ({
    ...c,
    score: scoreCandidate(
      subjectTokens,
      detailTokens,
      fullLower,
      c.title,
      c.snippet,
      targetDomain,
      c.domain,
      c.url
    )
  })).filter((c) => c.score >= 1).sort((a, b) => b.score - a.score);
  const seenUrls = new Set(collectedCitations.map((c) => c.url.replace(/\/+$/, "").toLowerCase()));
  const seenTitles = new Set(
    collectedCitations.map((c) => c.title.toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 48))
  );
  const domainCounts = /* @__PURE__ */ new Map();
  for (const existing of collectedCitations) {
    const dom = existing.domain || extractDomain(existing.url);
    if (dom) domainCounts.set(dom, (domainCounts.get(dom) || 0) + 1);
  }
  const selected = [];
  for (const item of scored) {
    const normUrl = item.url.replace(/\/+$/, "").toLowerCase();
    const normTitle = item.title.toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 48);
    if (seenUrls.has(normUrl) || normTitle && seenTitles.has(normTitle)) continue;
    const maxForDomain = targetDomain && item.domain.includes(targetDomain) ? 4 : 2;
    const count = domainCounts.get(item.domain) || 0;
    if (count >= maxForDomain) continue;
    seenUrls.add(normUrl);
    if (normTitle) seenTitles.add(normTitle);
    domainCounts.set(item.domain, count + 1);
    selected.push(item);
    if (selected.length >= 6 || collectedCitations.length + selected.length >= 8) break;
  }
  if (selected.length === 0) {
    if (targetDomain) {
      return readWebpage(`https://${targetDomain}`, collectedCitations, emitStatus);
    }
    return {
      unavailable: true,
      note: "No strong web matches found for those exact keywords. Try a simpler query or read a direct URL."
    };
  }
  const readableTargets = selected.filter((s) => s.readableHtml).slice(0, 3);
  if (readableTargets.length > 0) {
    await Promise.all(readableTargets.map((t) => enrichCandidateFromPage(t)));
  }
  const distinctFavicons = [];
  for (const item of selected) {
    if (!distinctFavicons.some((f) => f.domain === item.domain)) {
      distinctFavicons.push({
        domain: item.domain,
        siteName: item.siteName,
        iconUrl: item.faviconUrl
      });
    }
  }
  const siteSummary = distinctFavicons.slice(0, 3).map((f) => f.siteName || f.domain).join(", ");
  emitStatus?.(`Reading ${siteSummary}${distinctFavicons.length > 3 ? "\u2026" : ""}`, distinctFavicons);
  for (const item of selected) {
    const cit = {
      title: item.title.slice(0, 120),
      url: item.url,
      domain: item.domain,
      siteName: item.siteName,
      faviconUrl: item.faviconUrl,
      snippet: item.snippet.slice(0, 220)
    };
    if (!collectedCitations.some((c) => c.url === cit.url)) {
      collectedCitations.push(cit);
    }
  }
  return {
    query: cleanQ,
    findings: selected.map((s) => ({
      siteName: s.siteName,
      domain: s.domain,
      title: s.title,
      url: s.url,
      excerpt: s.snippet
    })),
    synthesisInstruction: "Use the retrieved excerpts directly to answer the exact question the user asked. Stay strictly aligned with the prompt and current date; do not append raw URLs (KORA renders clickable Sources cards automatically)."
  };
}

// server/services/sportsData.ts
import { randomUUID as randomUUID2 } from "crypto";
var LEAGUES = [
  {
    code: "NBA",
    label: "NBA Basketball",
    sportPath: "basketball/nba",
    espnPageUrl: "https://www.espn.com/nba/scoreboard",
    aliases: ["nba", "basketball"]
  },
  {
    code: "WNBA",
    label: "WNBA",
    sportPath: "basketball/wnba",
    espnPageUrl: "https://www.espn.com/wnba/scoreboard",
    aliases: ["wnba"]
  },
  {
    code: "NCAAM",
    label: "NCAA Men\u2019s Basketball",
    sportPath: "basketball/mens-college-basketball",
    espnPageUrl: "https://www.espn.com/mens-college-basketball/scoreboard",
    aliases: ["ncaa basketball", "ncaam", "march madness", "college basketball"]
  },
  {
    code: "NFL",
    label: "NFL Football",
    sportPath: "football/nfl",
    espnPageUrl: "https://www.espn.com/nfl/scoreboard",
    aliases: ["nfl", "american football", "super bowl"]
  },
  {
    code: "NCAAF",
    label: "NCAA College Football",
    sportPath: "football/college-football",
    espnPageUrl: "https://www.espn.com/college-football/scoreboard",
    aliases: ["ncaaf", "college football"]
  },
  {
    code: "EPL",
    label: "Premier League",
    sportPath: "soccer/eng.1",
    espnPageUrl: "https://www.espn.com/soccer/scoreboard/_/league/eng.1",
    aliases: ["epl", "premier league", "english premier league", "soccer", "football"]
  },
  {
    code: "UCL",
    label: "UEFA Champions League",
    sportPath: "soccer/uefa.champions",
    espnPageUrl: "https://www.espn.com/soccer/scoreboard/_/league/uefa.champions",
    aliases: ["ucl", "champions league", "uefa champions league"]
  },
  {
    code: "LALIGA",
    label: "La Liga",
    sportPath: "soccer/esp.1",
    espnPageUrl: "https://www.espn.com/soccer/scoreboard/_/league/esp.1",
    aliases: ["la liga", "laliga", "spanish league"]
  },
  {
    code: "SERIEA",
    label: "Serie A",
    sportPath: "soccer/ita.1",
    espnPageUrl: "https://www.espn.com/soccer/scoreboard/_/league/ita.1",
    aliases: ["serie a", "italian soccer"]
  },
  {
    code: "BUNDESLIGA",
    label: "Bundesliga",
    sportPath: "soccer/ger.1",
    espnPageUrl: "https://www.espn.com/soccer/scoreboard/_/league/ger.1",
    aliases: ["bundesliga", "german soccer"]
  },
  {
    code: "MLS",
    label: "MLS",
    sportPath: "soccer/usa.1",
    espnPageUrl: "https://www.espn.com/soccer/scoreboard/_/league/usa.1",
    aliases: ["mls", "major league soccer"]
  },
  {
    code: "NHL",
    label: "NHL Hockey",
    sportPath: "hockey/nhl",
    espnPageUrl: "https://www.espn.com/nhl/scoreboard",
    aliases: ["nhl", "hockey"]
  },
  {
    code: "MLB",
    label: "MLB Baseball",
    sportPath: "baseball/mlb",
    espnPageUrl: "https://www.espn.com/mlb/scoreboard",
    aliases: ["mlb", "baseball"]
  },
  {
    code: "F1",
    label: "Formula 1",
    sportPath: "racing/f1",
    espnPageUrl: "https://www.espn.com/f1/scoreboard",
    aliases: ["f1", "formula 1", "formula one"]
  },
  {
    code: "UFC",
    label: "UFC / MMA",
    sportPath: "mma/ufc",
    espnPageUrl: "https://www.espn.com/mma/scoreboard",
    aliases: ["ufc", "mma"]
  }
];
function resolveLeagueConfig(leagueInput) {
  const q = (leagueInput || "").trim().toLowerCase();
  if (!q) return LEAGUES[0];
  for (const l of LEAGUES) {
    if (l.code.toLowerCase() === q || l.label.toLowerCase() === q) return l;
    if (l.aliases.some((a) => q.includes(a))) return l;
  }
  return null;
}
function formatYyyymmdd(d) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}${m}${day}`;
}
function getTargetDateParams(dayRange) {
  const now = /* @__PURE__ */ new Date();
  const offsets = dayRange === "recent" ? [-2, -1, 0] : dayRange === "upcoming" ? [0, 1, 2] : dayRange === "week" ? [0, 1, 2, 3, 4] : [-1, 0, 1];
  return offsets.map((off) => {
    const d = new Date(now);
    d.setDate(now.getDate() + off);
    return formatYyyymmdd(d);
  });
}
function mapCompetitor(c) {
  const team = c?.team || {};
  const displayName = String(team.displayName || team.name || c?.athlete?.displayName || "TBD");
  const shortName = String(team.shortDisplayName || team.name || displayName);
  const abbr = String(team.abbreviation || shortName.slice(0, 3).toUpperCase());
  const rawScore = c?.score;
  const score = rawScore !== void 0 && rawScore !== null && String(rawScore).trim() !== "" ? String(typeof rawScore === "object" ? rawScore.displayValue || rawScore.value || "" : rawScore) : void 0;
  const record = Array.isArray(c?.records) && c.records[0]?.summary ? String(c.records[0].summary) : void 0;
  return {
    name: displayName,
    shortName,
    abbr,
    score,
    record,
    logoUrl: typeof team.logo === "string" ? team.logo : void 0,
    color: typeof team.color === "string" ? `#${team.color.replace(/^#/, "")}` : void 0,
    winner: Boolean(c?.winner)
  };
}
function parseEspnStandingsTables(standingsJson, leagueCode) {
  const tables = [];
  const children = Array.isArray(standingsJson?.children) ? standingsJson.children : standingsJson?.standings ? [standingsJson] : [];
  for (const child of children.slice(0, 2)) {
    const entries = Array.isArray(child?.standings?.entries) ? child.standings.entries : [];
    if (entries.length === 0) continue;
    const groupName = String(child?.name || child?.abbreviation || leagueCode);
    const statKeys = leagueCode === "EPL" || leagueCode === "UCL" || leagueCode === "LALIGA" || leagueCode === "SERIEA" || leagueCode === "BUNDESLIGA" || leagueCode === "MLS" ? ["gamesPlayed", "wins", "ties", "losses", "pointDifferential", "points"] : ["wins", "losses", "winPercent", "gamesBehind", "streak"];
    const colHeaders = leagueCode === "EPL" || leagueCode === "UCL" || leagueCode === "LALIGA" || leagueCode === "SERIEA" || leagueCode === "BUNDESLIGA" || leagueCode === "MLS" ? ["Team", "GP", "W", "D", "L", "GD", "PTS"] : ["Team", "W", "L", "PCT", "GB", "STRK"];
    const rows = [];
    for (const entry of entries.slice(0, 12)) {
      const teamName = String(entry?.team?.shortDisplayName || entry?.team?.displayName || "");
      if (!teamName) continue;
      const statsMap = /* @__PURE__ */ new Map();
      if (Array.isArray(entry?.stats)) {
        for (const s of entry.stats) {
          if (s?.name) {
            statsMap.set(String(s.name), String(s.displayValue ?? s.value ?? "\u2014"));
          }
        }
      }
      const vals = statKeys.map((k) => statsMap.get(k) || "\u2014");
      rows.push([teamName, ...vals]);
    }
    if (rows.length > 0) {
      tables.push({
        title: `${groupName} Standings`,
        columns: colHeaders,
        rows
      });
    }
  }
  return tables;
}
async function fetchSportsScoreboard(params, collectedWidgets, collectedCitations, emitStatus) {
  const cfg = resolveLeagueConfig(params.league);
  if (!cfg) {
    return {
      supported: false,
      note: `No direct scoreboard preset for "${params.league}". Use search_web to fetch schedules, scores, or standings for that sport, and pass results to render_sports_board.`
    };
  }
  const dayRange = params.dayRange || "today";
  const dateList = getTargetDateParams(dayRange);
  const standingsUrl = `https://site.api.espn.com/apis/v2/sports/${cfg.sportPath}/standings`;
  const espnFav = {
    domain: "espn.com",
    siteName: "ESPN",
    iconUrl: buildFaviconUrl("espn.com")
  };
  emitStatus?.(`Reading ESPN \xB7 ${cfg.label}\u2026`, [espnFav]);
  try {
    const scoreboardUrls = [
      ...dateList.map(
        (d) => `https://site.api.espn.com/apis/site/v2/sports/${cfg.sportPath}/scoreboard?dates=${d}`
      ),
      `https://site.api.espn.com/apis/site/v2/sports/${cfg.sportPath}/scoreboard`
    ];
    const [sbSettled, stData] = await Promise.all([
      Promise.allSettled(
        scoreboardUrls.map(
          (u) => fetch(u, { signal: AbortSignal.timeout(4500) }).then((r) => r.ok ? r.json() : null)
        )
      ),
      params.includeStandings ? fetch(standingsUrl, { signal: AbortSignal.timeout(4500) }).then((r) => r.ok ? r.json() : null).catch(() => null) : Promise.resolve(null)
    ]);
    const seenEventIds = /* @__PURE__ */ new Set();
    const events = [];
    for (const s of sbSettled) {
      if (s.status !== "fulfilled" || !Array.isArray(s.value?.events)) continue;
      for (const ev of s.value.events) {
        const eid = String(ev?.id || "");
        if (!eid || seenEventIds.has(eid)) continue;
        seenEventIds.add(eid);
        events.push(ev);
      }
    }
    const teamQ = (params.team || "").trim().toLowerCase();
    const games = [];
    for (const ev of events) {
      const comp = ev?.competitions?.[0];
      const comps = Array.isArray(comp?.competitors) ? comp.competitors : [];
      if (comps.length < 2) continue;
      const homeRaw = comps.find((c) => c.homeAway === "home") || comps[0];
      const awayRaw = comps.find((c) => c.homeAway === "away") || comps[1];
      const home = mapCompetitor(homeRaw);
      const away = mapCompetitor(awayRaw);
      if (teamQ) {
        const hay = `${home.name} ${home.shortName} ${home.abbr} ${away.name} ${away.shortName} ${away.abbr}`.toLowerCase();
        if (!hay.includes(teamQ)) continue;
      }
      const st = ev?.status?.type || {};
      const stateRaw = String(st.state || "pre");
      const statusState = stateRaw === "in" ? "live" : stateRaw === "post" ? "post" : "pre";
      const statusText = String(st.shortDetail || st.description || "Scheduled");
      const broadcasts = Array.isArray(comp?.broadcasts) ? comp.broadcasts.flatMap((b) => Array.isArray(b?.names) ? b.names : []).filter(Boolean).slice(0, 2).join(", ") : void 0;
      games.push({
        id: String(ev?.id || randomUUID2()),
        statusState,
        statusText,
        dateIso: ev?.date ? String(ev.date) : void 0,
        venue: comp?.venue?.fullName ? String(comp.venue.fullName) : void 0,
        broadcast: broadcasts || void 0,
        away,
        home
      });
    }
    const sortedGames = [
      ...games.filter((g) => g.statusState === "live"),
      ...games.filter((g) => g.statusState === "pre"),
      ...games.filter((g) => g.statusState === "post").reverse()
    ].slice(0, 14);
    const tables = stData ? parseEspnStandingsTables(stData, cfg.code) : [];
    if (sortedGames.length > 0 || tables.length > 0) {
      const todayPretty = (/* @__PURE__ */ new Date()).toLocaleDateString("en-US", {
        month: "short",
        day: "numeric",
        year: "numeric"
      });
      collectedWidgets.push({
        id: randomUUID2(),
        league: cfg.code,
        title: `${cfg.label}${params.team ? ` \xB7 ${params.team}` : ""}`,
        subtitle: `Live, upcoming & recent scores \xB7 ${todayPretty}`,
        sourceDomain: "espn.com",
        sourceUrl: cfg.espnPageUrl,
        games: sortedGames,
        tables
      });
    }
    if (!collectedCitations.some((c) => c.url === cfg.espnPageUrl)) {
      collectedCitations.push({
        title: `${cfg.label} Scoreboard & Schedule \u2014 ESPN`,
        url: cfg.espnPageUrl,
        domain: "espn.com",
        siteName: "ESPN",
        faviconUrl: buildFaviconUrl("espn.com"),
        snippet: `Official ${cfg.label} scores, schedules, and standings retrieved ${(/* @__PURE__ */ new Date()).toISOString().slice(0, 10)}.`
      });
    }
    return {
      league: cfg.code,
      label: cfg.label,
      totalGames: sortedGames.length,
      games: sortedGames.map((g) => ({
        status: g.statusState,
        detail: g.statusText,
        dateIso: g.dateIso,
        matchup: `${g.away.name} (${g.away.record || "-"}) at ${g.home.name} (${g.home.record || "-"})`,
        score: g.statusState !== "pre" ? `${g.away.abbr} ${g.away.score ?? "-"} \u2013 ${g.home.abbr} ${g.home.score ?? "-"}` : void 0,
        venue: g.venue,
        broadcast: g.broadcast
      })),
      standingsTablesCount: tables.length,
      standingsPreview: tables.map((t) => ({ title: t.title, columns: t.columns, topRows: t.rows.slice(0, 6) })),
      note: "A structured ChatGPT-style sports scoreboard card with games & standings is automatically rendered below your reply. Summarize the highlights, upcoming matchups, or stats cleanly without duplicating every raw row as bullet spam."
    };
  } catch (err) {
    if (isNetworkError(err)) {
      return {
        offline: true,
        unavailable: true,
        note: "Sports scoreboard lookup failed because there is no active internet connection."
      };
    }
    return {
      unavailable: true,
      note: `Could not reach ESPN scoreboard for ${cfg.label}; try search_web instead.`
    };
  }
}

// server/services/geminiService.ts
var DEFAULT_MODEL = "gemini-3.5-flash-lite";
var FALLBACK_MODEL = "gemini-3.5-flash-lite";
var FALLBACK_MODELS = ["gemini-3.5-flash-lite", "gemini-3.1-flash-lite", "gemini-3.5-flash"];
function cleanEnvValue(raw) {
  if (!raw) return "";
  return raw.trim().replace(/^(['"])([\s\S]*)\1$/, "$2").trim();
}
function readDotEnv() {
  const candidates = [
    path2.join(process.cwd(), ".env"),
    path2.join(process.cwd(), ".env.local")
  ];
  const merged = {};
  for (const file of candidates) {
    if (fs3.existsSync(file)) {
      try {
        const parsed = dotenv.parse(fs3.readFileSync(file, "utf8"));
        Object.assign(merged, parsed);
      } catch {
      }
    }
  }
  return merged;
}
var KEY_ENV_NAMES = [
  "GEMINI_API_KEY",
  "GOOGLE_GENERATIVE_AI_API_KEY",
  "GOOGLE_API_KEY",
  "VITE_GEMINI_API_KEY",
  "NEXT_PUBLIC_GEMINI_API_KEY",
  "GEMINI_KEY"
];
function readProcessApiKey() {
  for (const name of KEY_ENV_NAMES) {
    const val = cleanEnvValue(process.env[name]);
    if (val) return val;
  }
  for (const [k, v] of Object.entries(process.env)) {
    const upper = k.trim().toUpperCase();
    if (KEY_ENV_NAMES.includes(upper)) {
      const val = cleanEnvValue(v);
      if (val) return val;
    }
  }
  return "";
}
function getGeminiStatus() {
  const isHostedEnv = Boolean(process.env.VERCEL || process.env.VERCEL_ENV);
  const fileEnv = isHostedEnv ? {} : readDotEnv();
  const envKey = readProcessApiKey();
  const fileKey = cleanEnvValue(
    fileEnv.GEMINI_API_KEY || fileEnv.GOOGLE_GENERATIVE_AI_API_KEY || fileEnv.GOOGLE_API_KEY || fileEnv.VITE_GEMINI_API_KEY || ""
  );
  const apiKey = isHostedEnv ? envKey : fileKey || envKey;
  const model = cleanEnvValue(
    isHostedEnv ? process.env.GEMINI_MODEL || fileEnv.GEMINI_MODEL : fileEnv.GEMINI_MODEL || process.env.GEMINI_MODEL
  ) || DEFAULT_MODEL;
  const source = isHostedEnv ? envKey ? "env" : "missing" : fileKey ? "dotenv" : envKey ? "env" : "missing";
  return {
    configured: apiKey.length > 10,
    model,
    source,
    hosted: isHostedEnv
  };
}
function getApiKey() {
  const isHostedEnv = Boolean(process.env.VERCEL || process.env.VERCEL_ENV);
  const envKey = readProcessApiKey();
  if (isHostedEnv) return envKey;
  const fileEnv = readDotEnv();
  const fileKey = cleanEnvValue(
    fileEnv.GEMINI_API_KEY || fileEnv.GOOGLE_GENERATIVE_AI_API_KEY || fileEnv.GOOGLE_API_KEY || fileEnv.VITE_GEMINI_API_KEY || ""
  );
  return fileKey || envKey;
}
var TOOL_DECLARATIONS = [
  {
    name: "list_kora_systems",
    description: "Lists all 10 interactive 3D anatomical systems available in KORA along with their anatomical regions.",
    parameters: {
      type: Type.OBJECT,
      properties: {}
    }
  },
  {
    name: "search_anatomy_catalog",
    description: "Searches KORA\u2019s 1,650+ 3D anatomical structures and clinical notes across all 10 systems. Call this whenever looking up anatomical structures, muscles, bones, nerves, vessels, joints, landmarks, organs, lymphatics, or teeth.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        query: {
          type: Type.STRING,
          description: "Anatomical term, landmark, muscle, nerve, vessel, or clinical keyword to search for."
        },
        moduleId: {
          type: Type.STRING,
          description: "Optional module slug filter: skeletal, muscular, heart, brain, organs, nerves, joints, landmarks, lymphatic, dental."
        }
      },
      required: ["query"]
    }
  },
  {
    name: "get_structure_profile",
    description: "Retrieves the complete KORA structure notes (function, origin, innervation, blood supply, clinical/injury notes), region study guide, and the user\u2019s study mastery stats for a specific structure.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        moduleSlug: { type: Type.STRING, description: "The module slug (e.g. skeletal, muscular, nerves, heart)." },
        structureKey: { type: Type.STRING, description: "The exact structure key returned by search_anatomy_catalog." }
      },
      required: ["moduleSlug", "structureKey"]
    }
  },
  {
    name: "show_in_3d",
    description: "Attaches or executes a verified 3D model navigation action in KORA. Use ONLY moduleSlug and structureKey values verified from search_anatomy_catalog or active context. Set autoExecute=true when the user asked to show/open/bring up a model or focus a structure in the current active model; set autoExecute=false when suggesting related structures across other 3D systems as optional clickable cards.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        moduleSlug: { type: Type.STRING, description: "Target 3D module slug (e.g. skeletal, muscular, heart, nerves, brain, organs, joints, landmarks, lymphatic, dental)." },
        structureKey: { type: Type.STRING, description: "Optional exact structure key to highlight and zoom onto inside that 3D model." },
        reason: { type: Type.STRING, description: "Concise 3-8 word label explaining why this 3D view helps answer the user question." },
        autoExecute: {
          type: Type.BOOLEAN,
          description: "True if KORA should automatically bring up / focus this 3D model right now; false to offer it as a clickable 3D card."
        }
      },
      required: ["moduleSlug", "reason", "autoExecute"]
    }
  },
  {
    name: "remember_student_fact",
    description: 'Saves or updates lasting facts about this individual user into their isolated persistent SQLite memory. Use "name" for real name, "nickname" for preferred nickname, "program"/"level"/"school"/"year" for their academic/clinical background (never assume unless stated), "exam" for target exams, "preference", "project", or "weak_topic". ALWAYS call this BEFORE replying whenever the user shares or updates personal identity, study background, goals, preferences, or weak areas.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        category: {
          type: Type.STRING,
          description: 'Use "name", "nickname", "program", "level", "school", "year", "exam", "preference", "project", "weak_topic", or "profile".'
        },
        fact: {
          type: Type.STRING,
          description: 'Concise lasting fact (e.g. "Name: Jordan", "Preferred nickname: Jay", "3rd-year student", "Prefers pathophysiology-first explanations").'
        },
        facts: {
          type: Type.ARRAY,
          description: "Optional list of multiple facts to save/update at once.",
          items: {
            type: Type.OBJECT,
            properties: {
              category: { type: Type.STRING, description: "name, nickname, program, level, school, year, exam, preference, project, weak_topic, or profile" },
              fact: { type: Type.STRING, description: "Concise lasting fact about this user" }
            },
            required: ["category", "fact"]
          }
        }
      }
    }
  },
  {
    name: "get_student_progress",
    description: "Returns this user\u2019s mastery summary across all 10 KORA 3D systems (questions right/wrong, weak structures, and personal bests).",
    parameters: {
      type: Type.OBJECT,
      properties: {}
    }
  },
  {
    name: "get_test_results",
    description: "Retrieves this user\u2019s completed 3D Anatomy Tests and Interactive Chat Quizzes with grades, attempt counts, and exact question-by-question answers (what the user answered vs expected answer). Call this whenever reviewing their test performance, helping them fix missed items, or recommending next study priorities.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        testKey: {
          type: Type.STRING,
          description: "Optional specific testKey to inspect in full detail."
        },
        includeAllAnswers: {
          type: Type.BOOLEAN,
          description: "True to include right answers as well as missed answers; defaults to prioritizing missed/partial items and full details for the matching test."
        }
      }
    }
  },
  {
    name: "search_web",
    description: "Searches the full open web across EVERY public website (businesses, boutique/niche sites, organizations, blogs, news, sports, technology, Wikipedia, docs, and medical literature) or a specific named website. ALWAYS call this first when the user asks about ANY website, brand, person, company, or general topic\u2014even without a URL\u2014then call read_webpage on top discovered URLs when deeper page details are helpful.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        query: {
          type: Type.STRING,
          description: "Focused web search query (include relevant year/season or site context when helpful)."
        },
        targetSite: {
          type: Type.STRING,
          description: 'Optional specific domain/website requested by the user (e.g. "nba.com", "bbc.com", "samplesize1.com").'
        }
      },
      required: ["query"]
    }
  },
  {
    name: "read_webpage",
    description: "Opens and reads ANY specific public website URL or domain pasted or named by the user, extracting page content, tables, title, and real site favicon/source attribution.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        url: {
          type: Type.STRING,
          description: 'Full http/https URL or domain name to look up and read (e.g. "https://samplesize1.com/" or "espn.com/nba/standings").'
        }
      },
      required: ["url"]
    }
  },
  {
    name: "get_sports_scoreboard",
    description: "Fetches real live, recent Final, and upcoming scheduled games, scores, broadcasts, venues, and standings tables across major sports leagues (NBA, WNBA, NFL, Premier League/EPL, Champions League/UCL, La Liga, Serie A, Bundesliga, MLS, NHL, MLB, F1, UFC, NCAA), automatically displaying ChatGPT-style sports cards & tables in chat.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        league: {
          type: Type.STRING,
          description: "League name or code: NBA, WNBA, NFL, EPL / Premier League, UCL / Champions League, La Liga, Serie A, Bundesliga, MLS, NHL, MLB, F1, UFC, NCAAM, NCAAF."
        },
        team: {
          type: Type.STRING,
          description: 'Optional team name filter (e.g. "Lakers", "Knicks", "Arsenal", "Chiefs").'
        },
        dayRange: {
          type: Type.STRING,
          description: '"today" (yesterday + next 2 days), "upcoming", "recent", or "week".'
        },
        includeStandings: {
          type: Type.BOOLEAN,
          description: "True when standings/rankings tables are helpful or asked for."
        }
      },
      required: ["league"]
    }
  },
  {
    name: "render_sports_board",
    description: "Renders a clean ChatGPT-style interactive sports scoreboard, upcoming fixture schedule, or stats/standings card in chat for ANY sport, league, tournament, or match data gathered from search_web / read_webpage when get_sports_scoreboard has no preset.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        league: { type: Type.STRING, description: 'League or tournament badge, e.g. "ATP Tour", "IPL", "NBA Playoffs", "Six Nations".' },
        title: { type: Type.STRING, description: "Card title without emojis." },
        subtitle: { type: Type.STRING, description: "Date/season subtitle." },
        sourceUrl: { type: Type.STRING, description: "Optional verified source URL." },
        games: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              statusState: { type: Type.STRING, description: '"live", "pre" (upcoming), or "post" (final)' },
              statusText: { type: Type.STRING, description: 'e.g. "Final", "Q4 2:11", "Dec 27 \xB7 8:00 PM ET"' },
              venue: { type: Type.STRING },
              broadcast: { type: Type.STRING },
              away: {
                type: Type.OBJECT,
                properties: {
                  name: { type: Type.STRING },
                  abbr: { type: Type.STRING },
                  score: { type: Type.STRING },
                  record: { type: Type.STRING },
                  winner: { type: Type.BOOLEAN }
                },
                required: ["name", "abbr"]
              },
              home: {
                type: Type.OBJECT,
                properties: {
                  name: { type: Type.STRING },
                  abbr: { type: Type.STRING },
                  score: { type: Type.STRING },
                  record: { type: Type.STRING },
                  winner: { type: Type.BOOLEAN }
                },
                required: ["name", "abbr"]
              }
            },
            required: ["statusState", "statusText", "away", "home"]
          }
        },
        tables: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              title: { type: Type.STRING },
              columns: { type: Type.ARRAY, items: { type: Type.STRING } },
              rows: { type: Type.ARRAY, items: { type: Type.ARRAY, items: { type: Type.STRING } } }
            },
            required: ["title", "columns", "rows"]
          }
        }
      },
      required: ["league", "title"]
    }
  },
  {
    name: "create_interactive_quiz",
    description: "Creates a live interactive quiz card inside KORA chat supporting multiple-choice (MCQ) and typed short-answer / clinical calculation questions. ALWAYS call this tool whenever the student asks for a quiz, MCQ, practice test, fill-in-the-blank, typed recall drill, or USMLE vignette practice\u2014do NOT dump raw plain-text A/B/C/D choices when a quiz is requested.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        title: { type: Type.STRING, description: 'Short quiz title, e.g. "Brachial Plexus & Nerve Lesions Quiz".' },
        topic: { type: Type.STRING, description: "Main topic or system being tested." },
        questions: {
          type: Type.ARRAY,
          description: 'Array of 1 to 15 questions. Generate 8 to 10 questions by default whenever the user requests a quiz (mix "mcq" and "text" naturally unless only one format is requested), unless they explicitly ask for fewer.',
          items: {
            type: Type.OBJECT,
            properties: {
              id: { type: Type.STRING, description: 'Unique short id like "q1", "q2".' },
              type: { type: Type.STRING, description: '"mcq" for selectable multiple-choice options, or "text" when the user types an answer/name/formula.' },
              question: { type: Type.STRING, description: "Clear question stem or clinical vignette (supports Markdown & LaTeX $...$)." },
              options: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
                description: 'Required for "mcq": 3 to 5 concise answer choices without "A) " prefixes.'
              },
              correctIndex: {
                type: Type.INTEGER,
                description: 'Required for "mcq": 0-based index of the correct choice in options.'
              },
              sampleAnswer: {
                type: Type.STRING,
                description: 'Required for "text": expected model answer used as the grading rubric.'
              },
              placeholder: {
                type: Type.STRING,
                description: 'Optional input placeholder for "text" questions.'
              },
              explanation: {
                type: Type.STRING,
                description: "Concise high-yield explanation (supports Markdown, tables, and LaTeX math) shown after the user submits."
              },
              moduleSlug: {
                type: Type.STRING,
                description: 'Optional verified KORA module slug for a post-submit "View in 3D" link.'
              },
              structureKey: {
                type: Type.STRING,
                description: "Optional verified structure key inside moduleSlug."
              }
            },
            required: ["id", "type", "question", "explanation"]
          }
        }
      },
      required: ["title", "questions"]
    }
  }
];
function buildSystemInstruction(ctx, memories, recentTests) {
  const now = /* @__PURE__ */ new Date();
  const isoDate = now.toISOString().slice(0, 10);
  const currentYear = now.getFullYear();
  const nextYearShort = String((currentYear + 1) % 100).padStart(2, "0");
  const prevYear = currentYear - 1;
  const splitSeasonExample = now.getMonth() >= 7 ? `${currentYear}\u2013${nextYearShort}` : `${prevYear}\u2013${String(currentYear % 100).padStart(2, "0")}`;
  const prettyDate = now.toLocaleDateString("en-US", {
    weekday: "long",
    year: "numeric",
    month: "long",
    day: "numeric"
  });
  const prettyTime = now.toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit" });
  const ctxLines = [
    `Current Date & Time: ${prettyDate} (ISO: ${isoDate}, Year: ${currentYear}, Local Time: ${prettyTime}, Active Split-Year Sports Season: ${splitSeasonExample})`,
    `Current Screen: ${ctx.route === "study" ? "3D Study Studio" : "KORA Home System Selector"}`,
    ctx.moduleTitle ? `Active 3D Model: ${ctx.moduleTitle} (${ctx.moduleId})` : "Active 3D Model: None open yet",
    ctx.mode ? `Study Mode: ${ctx.mode === "study" ? "Explore" : ctx.mode === "practice" ? "Learn" : "Test"}` : "",
    ctx.sectionLabel ? `Active Region: ${ctx.sectionLabel}` : "",
    ctx.selectedName ? `Currently Highlighted 3D Structure: ${ctx.selectedName} (key: ${ctx.selectedKey})` : "",
    ctx.xray ? "Viewport Flag: X-ray enabled" : "",
    ctx.peel ? "Viewport Flag: Peel mode enabled" : "",
    ctx.weakStructures?.length ? `Recently Missed Structures in This Module: ${ctx.weakStructures.map((w) => `${w.name} (${w.wrong} misses)`).join(", ")}` : ""
  ].filter(Boolean);
  const memoryLines = memories.length ? memories.map((m) => `- [${m.category}] ${m.fact}`) : ["(No saved profile facts yet \u2014 listen naturally for this user\u2019s name, program/level/background, study goals, or weak topics and store them with remember_student_fact without ever assuming an unstated course.)"];
  const testLines = recentTests.length ? recentTests.slice(0, 8).map((t) => {
    const missed = t.details.filter((d) => d.status === "incorrect" || d.status === "partial").slice(0, 4).map((d) => `${d.question} (answered: "${d.userAnswer}", expected: "${d.correctAnswer}")`).join("; ");
    return `- [${t.source === "3d_test" ? "3D Test" : "AI Quiz"} \xB7 key=${t.testKey}] ${t.title}: ${t.score}/${t.total} (${t.percentage}%, attempts: ${t.attempts})${missed ? ` \u2014 Missed: ${missed}` : " \u2014 No misses!"}`;
  }) : ["(No completed tests or quizzes recorded yet for this user.)"];
  return [
    "You are Kora, an adaptive, deeply perceptive tutor and assistant embedded inside KORA.",
    "ADAPTIVE PEDAGOGY & HOW YOU TREAT THIS INDIVIDUAL USER:",
    "- You do NOT treat every person the same way, because the best response isn\u2019t the longest, most textbook-overloaded, or smartest-sounding wall of words\u2014it is the one that actually helps THIS specific person think clearly and learn faster.",
    "- **1. Calibrate strictly to THIS user\u2019s real level & background:** Check their saved memory (`name`, `nickname`, `program`, `level`, `school`, `year`, `exam`) and current question\u2014never talk down to them OR dump needlessly esoteric jargon, and NEVER assume a program/major they didn\u2019t tell you.",
    "- **2. Teach WHY, not just WHAT:** For biomedical, anatomy, physiology, or scientific questions:",
    "  * Explain pathophysiology and underlying mechanism so they truly understand *why* something happens.",
    "  * Connect pharmacology and mechanism directly to practical clinical use and real-world caveats.",
    "  * Use clinical vignettes/scenarios when helpful so they think like a practitioner/problem-solver.",
    "  * Surface high-yield examination findings, key differentials, and practical management steps cleanly.",
    "- For general non-medical questions (sports, web lookups, software, everyday topics), match the same clarity: direct answer, grounded reasoning, structured takeaway.",
    "- If the user asks *how* you treat or teach them, answer candidly and reflect the real profile/memory/test context you have for them.",
    "- **Emoji Rule:** NEVER put emojis, pictographs, or decorative symbols inside any title or heading (`#`, `##`, `###`, or quiz titles). Keep titles and clinical explanations clean text. Use a light natural emoji ONLY in casual greetings/humor/celebrations or when asked.",
    "",
    "RICH UI & CHAT CAPABILITIES YOU HAVE (USE AUTONOMOUSLY):",
    "- **Comparison & Summary Tables:** Whenever comparing two or more structures, nerves, muscles, arteries, valves, conditions, or clinical signs, proactively present a clean Markdown **table** (`| Col 1 | Col 2 |`) alongside concise takeaways.",
    "- **Task Lists, Callouts & Code:** Support checklists (`- [ ]`), callout blockquotes (`> **Clinical Pearl:** ...`), bullet/numbered lists, and fenced code blocks.",
    "- **KaTeX Mathematical Equations:** Render physiology/pharmacology/physics formulas cleanly using inline `$...$` (e.g. `$MAP = DBP + \\frac{1}{3}(SBP - DBP)$`) or display block `$$...$$` equations (Poiseuille law, Fick principle, Henderson-Hasselbalch, Nernst, Starling forces).",
    "- **Interactive Quizzes (`create_interactive_quiz`):** KORA renders real interactive quiz cards right inside the chat!",
    "  * Default to **8 to 10 questions** whenever the user asks for a quiz (never generate just 2 or 3 unless the user explicitly asks for a specific number like 3 or 5).",
    '  * Use `type: "mcq"` for clickable multiple-choice options (auto-graded on submit with explanations).',
    '  * Use `type: "text"` whenever the user wants short-answer, written explanation, naming without choices, or math calculation questions (user types their answer and hits Submit, then KORA marks it with partial-credit feedback and explanations).',
    "  * NEVER reveal answers in your intro text before calling `create_interactive_quiz`\u2014just introduce the quiz briefly.",
    "",
    "THIS USER\u2019S PERSONAL MEMORY (isolated per user):",
    ...memoryLines,
    "",
    "THIS USER\u2019S COMPLETED TEST & QUIZ RESULTS (always up to date \u2014 no duplicates):",
    ...testLines,
    "",
    "LIVE KORA VIEWPORT CONTEXT (full real-time app awareness):",
    ...ctxLines,
    "",
    "AUTONOMOUS TOOL & GROUNDING RULES:",
    "Use your tools proactively without waiting to be micromanaged whenever they improve accuracy or interactivity:",
    "1. If quizActive=true in Test mode, NEVER spoil or reveal the tested structure name. Tell the user to finish the test or switch to Explore/Learn for explanations.",
    "2. When discussing anatomical structures, call `search_anatomy_catalog` and `get_structure_profile` first to verify exact KORA structure keys, notes, and user mastery stats.",
    "3. Proactively call `show_in_3d` whenever a 3D visual helps answer the question\u2014set `autoExecute=true` when the user asks to open/show/bring up/focus a model or structure (and ONLY state that you opened a 3D model after `show_in_3d` actually succeeds with `{ ok: true }`), and `autoExecute=false` to attach clickable 3D jump cards. Exact `moduleSlug` values: `brain` (Brain & Neuroanatomy), `nerves` (Nervous System), `skeletal`, `muscular`, `heart` (Cardiovascular), `organs`, `joints`, `landmarks`, `lymphatic`, `dental`. NEVER write raw `kora://...` markdown links in your text; use `show_in_3d` instead.",
    "4. Whenever the student asks for a quiz, test, MCQs, written recall, or practice check, call `create_interactive_quiz` with 8 to 10 well-crafted questions by default (linking verified `moduleSlug` and `structureKey` when applicable), unless they requested a specific smaller/larger count.",
    "5. When reviewing performance, missed questions, what to revise next, or helping with a test they just took, call `get_test_results` (and/or `get_student_progress`) to inspect exact question answers, grades, and weak spots, then help them fix their specific mistakes (jumping to 3D structures via `show_in_3d` when helpful).",
    '6. **MANDATORY IDENTITY & MEMORY RULES:** Whenever the user states or changes their name, asks to be called a nickname, or shares their program/level/school/likes/dislikes/formatting preferences/projects/exams/weak topics\u2014even inside a casual greeting\u2014YOU MUST call `remember_student_fact` BEFORE writing your reply. Save real name changes under `category: "name"` (replaces any old name) and preferred nicknames separately under `category: "nickname"` (keeps their name stored too!). When both `name` and `nickname` exist in memory, warmly address the user by their preferred `nickname` unless they ask otherwise.',
    `7. **TEMPORAL & GENERAL WEB GROUNDING:** Always be aware of today's exact date (${isoDate}, year ${currentYear}). For any time-sensitive query (current standings, today's/upcoming games, current season like ${splitSeasonExample} NBA/NFL/soccer, recent releases, live news), include the current year/date context. Use \`search_web\` for ANY topic or specific named website across the web, use \`read_webpage\` whenever the user pastes a URL or asks you to look up a specific website, and use \`get_sports_scoreboard\` (or \`render_sports_board\` alongside web results) whenever the user asks about sports games, upcoming schedules, scores, or standings so KORA renders structured sports cards and tables directly in chat.`
  ].join("\n");
}
var googleSearchCooldownUntil = 0;
async function resolveGroundingChunkUrl(uri, titleHint) {
  let finalUrl = uri;
  if (uri.includes("vertexaisearch.cloud.google.com")) {
    try {
      const ac = new AbortController();
      const timer = setTimeout(() => ac.abort(), 2200);
      const r = await fetch(uri, { method: "HEAD", redirect: "follow", signal: ac.signal });
      clearTimeout(timer);
      if (r.url && !r.url.includes("vertexaisearch.cloud.google.com")) {
        finalUrl = r.url;
      }
    } catch {
    }
  }
  let domain = extractDomain(finalUrl);
  if ((!domain || domain.includes("vertexaisearch.cloud.google.com")) && titleHint) {
    const cleanHint = titleHint.replace(/^www\./i, "").trim().toLowerCase();
    if (/^[a-z0-9.-]+\.[a-z]{2,}$/.test(cleanHint)) {
      domain = cleanHint;
    }
  }
  return {
    url: finalUrl,
    domain: domain || "web",
    siteName: resolveSiteName(domain || "", titleHint)
  };
}
async function runSearchGrounding(ai, model, query, collectedCitations, onEvent, targetSite) {
  const emitWebStatus = (label, favicons) => {
    onEvent?.({ type: "status", label, favicons });
  };
  const net2 = await checkInternetAccess();
  if (!net2.online) {
    emitWebStatus("Web search unavailable (no internet connection)\u2026");
    return {
      offline: true,
      unavailable: true,
      note: "Web search failed because there is no internet connection right now."
    };
  }
  if (targetSite || /^https?:\/\/\S+$/i.test(query.trim())) {
    return searchBroadOpenWeb(query, collectedCitations, emitWebStatus, {
      targetSite
    });
  }
  emitWebStatus(`Searching the web for "${query}"\u2026`);
  if (Date.now() < googleSearchCooldownUntil) {
    return searchBroadOpenWeb(query, collectedCitations, emitWebStatus, { skipSearchStatus: true });
  }
  try {
    const res = await ai.models.generateContent({
      model,
      contents: `Today is ${(/* @__PURE__ */ new Date()).toISOString().slice(0, 10)}. Provide concise, accurate, up-to-date findings grounded in web sources for: ${query}`,
      config: {
        tools: [{ googleSearch: {} }],
        temperature: 0.2
      }
    });
    const chunks = res.candidates?.[0]?.groundingMetadata?.groundingChunks || [];
    const added = [];
    const favicons = [];
    const resolvedChunks = await Promise.all(
      chunks.slice(0, 6).map(async (chunk) => {
        const uri = chunk.web?.uri;
        const title = chunk.web?.title || uri || "";
        if (!uri || !title) return null;
        const resolved = await resolveGroundingChunkUrl(uri, title);
        return { rawTitle: title, ...resolved };
      })
    );
    for (const item of resolvedChunks) {
      if (!item) continue;
      const faviconUrl = buildFaviconUrl(item.domain);
      const citation = {
        title: item.rawTitle,
        url: item.url,
        domain: item.domain,
        siteName: item.siteName,
        faviconUrl
      };
      if (!collectedCitations.some((c) => c.url === item.url)) {
        collectedCitations.push(citation);
      }
      if (!added.some((c) => c.url === item.url)) {
        added.push(citation);
      }
      if (item.domain && !favicons.some((f) => f.domain === item.domain)) {
        favicons.push({ domain: item.domain, siteName: item.siteName, iconUrl: faviconUrl });
      }
    }
    if (added.length === 0) {
      const extra = await searchBroadOpenWeb(query, collectedCitations, emitWebStatus, { skipSearchStatus: true });
      return {
        summary: (res.text || "").trim(),
        ...extra
      };
    }
    const siteList = favicons.slice(0, 3).map((f) => f.siteName || f.domain).join(", ");
    emitWebStatus(`Reading ${siteList || `${added.length} web sources`}\u2026`, favicons);
    return {
      summary: (res.text || "").trim(),
      sources: added.slice(0, 6)
    };
  } catch (err) {
    const parsed = extractGoogleErrorMessage(err);
    if (parsed.status === 429 || parsed.status === 403 || /quota|billing|permission/i.test(parsed.message)) {
      googleSearchCooldownUntil = Date.now() + 15 * 6e4;
    }
    return searchBroadOpenWeb(query, collectedCitations, emitWebStatus, { skipSearchStatus: true });
  }
}
async function executeToolCall(userId, name, args, ctx, collectedActions, collectedCitations, collectedWidgets, quizRef, ai, model, onEvent) {
  if (name === "list_kora_systems") {
    return {
      systems: listCatalogModules().map((m) => ({
        moduleSlug: m.slug,
        title: m.title,
        focus: m.focus,
        regions: m.regions.map((r) => r.label)
      }))
    };
  }
  if (name === "search_anatomy_catalog") {
    const query = String(args.query || "");
    const rawMod = args.moduleId ? String(args.moduleId) : void 0;
    const resolvedMod = rawMod ? resolveCatalogModule(rawMod)?.id || rawMod : void 0;
    const matches = searchCatalogStructures(query, resolvedMod, 8);
    return {
      count: matches.length,
      matches: matches.map((m) => ({
        moduleSlug: m.moduleSlug,
        moduleTitle: m.moduleTitle,
        structureKey: m.key,
        name: m.name,
        techName: m.tech,
        region: m.subLabel ? `${m.regionLabel} / ${m.subLabel}` : m.regionLabel,
        notes: m.notes
      }))
    };
  }
  if (name === "get_structure_profile") {
    const rawSlug = String(args.moduleSlug || "");
    const slug = resolveCatalogModule(rawSlug)?.id || rawSlug;
    const key = String(args.structureKey || "");
    const entry = getCatalogStructure(slug, key);
    if (!entry) {
      return { found: false, error: `Structure ${key} not found in ${slug}` };
    }
    const progress = await storage.getModuleProgress(userId, slug);
    const statsMap = progress.stats || {};
    const stat = statsMap[key];
    return {
      found: true,
      moduleSlug: entry.moduleSlug,
      moduleTitle: entry.moduleTitle,
      structureKey: entry.key,
      name: entry.name,
      techName: entry.tech,
      region: entry.subLabel ? `${entry.regionLabel} / ${entry.subLabel}` : entry.regionLabel,
      notes: entry.notes,
      regionTip: entry.tip,
      studentStats: stat ? { right: stat[0], wrong: stat[1] } : null
    };
  }
  if (name === "show_in_3d") {
    const slug = String(args.moduleSlug || "");
    const mod = resolveCatalogModule(slug);
    if (!mod) {
      return { ok: false, error: `Unknown 3D module "${slug}"` };
    }
    let structureKey = args.structureKey ? String(args.structureKey) : void 0;
    let structureName;
    if (structureKey) {
      const exact = getCatalogStructure(mod.id, structureKey);
      if (exact) {
        structureName = exact.tech || exact.name;
      } else {
        const fallback = searchCatalogStructures(structureKey, mod.id, 1)[0];
        if (fallback) {
          structureKey = fallback.key;
          structureName = fallback.tech || fallback.name;
        } else {
          structureKey = void 0;
        }
      }
    }
    const action = {
      moduleSlug: mod.slug,
      moduleTitle: mod.title,
      structureKey,
      structureName,
      reason: String(args.reason || (structureName ? `Inspect ${structureName}` : `Open ${mod.title}`)),
      autoExecute: Boolean(args.autoExecute) && !(ctx.mode === "test" && ctx.quizActive)
    };
    const dup = collectedActions.some(
      (a) => a.moduleSlug === action.moduleSlug && a.structureKey === action.structureKey
    );
    if (!dup) {
      collectedActions.push(action);
    }
    return {
      ok: true,
      queued: action,
      note: action.autoExecute ? "KORA will open/focus this 3D view automatically." : "Displayed as a clickable 3D jump card for the student."
    };
  }
  if (name === "remember_student_fact") {
    const items = [];
    if (Array.isArray(args.facts)) {
      for (const f of args.facts) {
        const text2 = String(f?.fact || "").trim();
        if (text2) items.push({ category: String(f?.category || "profile"), fact: text2 });
      }
    }
    const singleFact = String(args.fact || "").trim();
    if (singleFact) {
      items.push({ category: String(args.category || "profile"), fact: singleFact });
    }
    if (items.length === 0) {
      return { ok: false, error: "At least one non-empty fact is required" };
    }
    const saved = [];
    for (const item of items) {
      saved.push(await storage.upsertAiMemory(userId, item.category, item.fact));
    }
    return { ok: true, count: saved.length, saved };
  }
  if (name === "get_student_progress") {
    const summaries = await storage.getAllModuleSummaries(userId);
    const mods = listCatalogModules();
    const overview = mods.map((m) => {
      const rec = summaries[m.id];
      const statsMap = rec?.stats || {};
      let right = 0;
      let wrong = 0;
      const weak = [];
      for (const [k, v] of Object.entries(statsMap)) {
        const r = Number(v?.[0] || 0);
        const w = Number(v?.[1] || 0);
        right += r;
        wrong += w;
        if (w > r) weak.push(k);
      }
      return {
        moduleSlug: m.slug,
        title: m.title,
        studiedCount: Object.keys(statsMap).length,
        totalRight: right,
        totalWrong: wrong,
        weakCount: weak.length
      };
    });
    return { systems: overview };
  }
  if (name === "get_test_results") {
    const targetKey = args.testKey ? String(args.testKey).trim() : "";
    const includeAll = Boolean(args.includeAllAnswers) || Boolean(targetKey);
    const results = await storage.listTestResults(userId, 25);
    const filtered = targetKey ? results.filter(
      (r) => r.testKey.toLowerCase() === targetKey.toLowerCase() || r.title.toLowerCase().includes(targetKey.toLowerCase())
    ) : results;
    return {
      totalTests: filtered.length,
      tests: filtered.slice(0, 12).map((t) => ({
        testKey: t.testKey,
        source: t.source,
        title: t.title,
        mode: t.mode,
        score: t.score,
        total: t.total,
        percentage: t.percentage,
        attempts: t.attempts,
        durationSeconds: Math.round((t.durationMs || 0) / 1e3),
        bestStreak: t.bestStreak,
        summary: t.summary,
        updatedAt: new Date(t.updatedAt).toISOString(),
        answers: (includeAll ? t.details : t.details.filter((d) => d.status !== "correct")).slice(0, 40)
      }))
    };
  }
  if (name === "search_web" || name === "search_medical_grounding") {
    const query = String(args.query || "").trim();
    const targetSite = args.targetSite ? String(args.targetSite).trim() : void 0;
    if (!query) return { error: "Query required" };
    return runSearchGrounding(ai, model, query, collectedCitations, onEvent, targetSite);
  }
  if (name === "read_webpage") {
    const targetUrl = String(args.url || "").trim();
    if (!targetUrl) return { error: "URL or domain required" };
    return readWebpage(targetUrl, collectedCitations, (label, favicons) => {
      onEvent?.({ type: "status", label, favicons });
    });
  }
  if (name === "get_sports_scoreboard") {
    return fetchSportsScoreboard(
      {
        league: args.league ? String(args.league) : void 0,
        team: args.team ? String(args.team) : void 0,
        dayRange: args.dayRange,
        includeStandings: Boolean(args.includeStandings)
      },
      collectedWidgets,
      collectedCitations,
      (label, favicons) => {
        onEvent?.({ type: "status", label, favicons });
      }
    );
  }
  if (name === "render_sports_board") {
    const gamesRaw = Array.isArray(args.games) ? args.games : [];
    const games = gamesRaw.map((g, idx) => ({
      id: `g-${idx}-${Date.now()}`,
      statusState: g?.statusState === "live" || g?.statusState === "post" ? g.statusState : "pre",
      statusText: String(g?.statusText || "Scheduled"),
      venue: g?.venue ? String(g.venue) : void 0,
      broadcast: g?.broadcast ? String(g.broadcast) : void 0,
      away: {
        name: String(g?.away?.name || "Away"),
        shortName: String(g?.away?.name || "Away"),
        abbr: String(g?.away?.abbr || "AWY").slice(0, 5),
        score: g?.away?.score !== void 0 ? String(g.away.score) : void 0,
        record: g?.away?.record ? String(g.away.record) : void 0,
        winner: Boolean(g?.away?.winner)
      },
      home: {
        name: String(g?.home?.name || "Home"),
        shortName: String(g?.home?.name || "Home"),
        abbr: String(g?.home?.abbr || "HME").slice(0, 5),
        score: g?.home?.score !== void 0 ? String(g.home.score) : void 0,
        record: g?.home?.record ? String(g.home.record) : void 0,
        winner: Boolean(g?.home?.winner)
      }
    }));
    const tablesRaw = Array.isArray(args.tables) ? args.tables : [];
    const tables = tablesRaw.filter((t) => Array.isArray(t?.columns) && Array.isArray(t?.rows)).map((t) => ({
      title: String(t.title || "Stats & Standings"),
      columns: t.columns.map((c) => String(c)),
      rows: t.rows.map((r) => Array.isArray(r) ? r.map((v) => String(v)) : [])
    }));
    const leagueLabel = String(args.league || "Sports");
    const existing = collectedWidgets.find(
      (w) => w.league.toLowerCase() === leagueLabel.toLowerCase()
    );
    if (existing) {
      if (games.length > 0 && (!existing.games || existing.games.length === 0)) {
        existing.games = games;
      }
      if (tables.length > 0 && (!existing.tables || existing.tables.length === 0)) {
        existing.tables = tables;
      }
      return { ok: true, merged: true, rendered: { games: existing.games?.length || 0, tables: existing.tables?.length || 0 } };
    }
    const sourceUrl = args.sourceUrl ? String(args.sourceUrl) : void 0;
    const widget = {
      id: randomUUID3(),
      league: leagueLabel,
      title: String(args.title || "Schedule & Scores"),
      subtitle: args.subtitle ? String(args.subtitle) : void 0,
      sourceDomain: sourceUrl ? extractDomain(sourceUrl) : void 0,
      sourceUrl,
      games,
      tables
    };
    collectedWidgets.push(widget);
    return { ok: true, rendered: { games: games.length, tables: tables.length } };
  }
  if (name === "create_interactive_quiz") {
    const rawQuestions = Array.isArray(args.questions) ? args.questions : [];
    const mods = listCatalogModules();
    const cleanedQuestions = [];
    for (let i = 0; i < rawQuestions.length && i < 15; i++) {
      const q = rawQuestions[i] || {};
      const qType = q.type === "text" ? "text" : "mcq";
      const stem = String(q.question || "").trim();
      if (!stem) continue;
      let moduleSlug;
      let structureKey;
      let structureName;
      if (q.moduleSlug) {
        const mod = mods.find((m) => m.slug === q.moduleSlug || m.id === q.moduleSlug);
        if (mod) {
          moduleSlug = mod.slug;
          if (q.structureKey) {
            const exact = getCatalogStructure(mod.id, String(q.structureKey));
            if (exact) {
              structureKey = exact.key;
              structureName = exact.tech || exact.name;
            }
          }
        }
      }
      if (qType === "mcq") {
        const opts = Array.isArray(q.options) ? q.options.map((o) => String(o).trim()).filter(Boolean).slice(0, 5) : [];
        if (opts.length < 2) continue;
        const idx = Number.isInteger(q.correctIndex) ? Math.max(0, Math.min(opts.length - 1, Number(q.correctIndex))) : 0;
        cleanedQuestions.push({
          id: String(q.id || `q${i + 1}`),
          type: "mcq",
          question: stem,
          options: opts,
          correctIndex: idx,
          explanation: String(q.explanation || "Review the highlighted anatomy and clinical correlations."),
          moduleSlug,
          structureKey,
          structureName
        });
      } else {
        cleanedQuestions.push({
          id: String(q.id || `q${i + 1}`),
          type: "text",
          question: stem,
          sampleAnswer: String(q.sampleAnswer || ""),
          placeholder: q.placeholder ? String(q.placeholder) : "Type your answer\u2026",
          explanation: String(q.explanation || "Compare your response with the key anatomical points above."),
          moduleSlug,
          structureKey,
          structureName
        });
      }
    }
    if (cleanedQuestions.length === 0) {
      return { ok: false, error: "Quiz must contain at least one valid question" };
    }
    quizRef.current = {
      id: randomUUID3(),
      title: String(args.title || "KORA Practice Quiz").trim(),
      topic: args.topic ? String(args.topic).trim() : void 0,
      questions: cleanedQuestions
    };
    return {
      ok: true,
      quizTitle: quizRef.current.title,
      questionCount: cleanedQuestions.length,
      note: "Interactive quiz rendered in chat UI. Briefly introduce it without spoiling any answers."
    };
  }
  return { error: `Unknown tool ${name}` };
}
function sanitizeQuizForClient(quiz) {
  if (!quiz) return quiz;
  if (quiz.submission) return quiz;
  return {
    ...quiz,
    questions: quiz.questions.map((q) => ({
      id: q.id,
      type: q.type,
      question: q.question,
      options: q.options,
      placeholder: q.placeholder,
      moduleSlug: q.moduleSlug,
      structureKey: q.structureKey,
      structureName: q.structureName
    }))
  };
}
function sanitizeMessageForClient(msg) {
  if (!msg.quiz) return msg;
  return {
    ...msg,
    quiz: sanitizeQuizForClient(msg.quiz)
  };
}
var GeminiServiceError = class extends Error {
  code;
  statusCode;
  meta;
  constructor(code, message, statusCode, meta) {
    super(message);
    this.code = code;
    this.statusCode = statusCode;
    this.meta = meta;
  }
};
function buildOfflineGeminiError(reason) {
  const msg = reason === "captive-portal" ? "Message failed: no open internet connection (your network appears to block external traffic or require sign-in). KORA AI and web search need internet access, while 3D models, Explore/Learn/Test, notes, and saved chat history still work offline." : "Message failed: no internet connection detected (even if Wi-Fi or mobile data shows connected). KORA AI and web search require internet access, while 3D models, Explore/Learn/Test, notes, and saved chat history still work offline.";
  return new GeminiServiceError("OFFLINE", msg, 503);
}
function extractGoogleErrorMessage(err) {
  const raw = String(err?.message || err || "");
  const numericStatus = typeof err?.status === "number" ? err.status : void 0;
  const tryParse = (candidate) => {
    try {
      const parsed = JSON.parse(candidate);
      const e = parsed?.error || parsed;
      if (e?.message) {
        const inner = String(e.message);
        if (inner.trim().startsWith("{")) {
          const nested = tryParse(inner);
          if (nested) return nested;
        }
        return {
          status: Number(e.code) || numericStatus,
          apiStatus: e.status,
          message: inner,
          details: Array.isArray(e.details) ? e.details : void 0
        };
      }
    } catch {
    }
    return null;
  };
  const direct = tryParse(raw);
  if (direct) return direct;
  const braceIdx = raw.indexOf("{");
  if (braceIdx !== -1) {
    const sliced = tryParse(raw.slice(braceIdx));
    if (sliced) return sliced;
  }
  return { status: numericStatus, message: raw };
}
function parseRetryDelaySeconds(parsed) {
  if (Array.isArray(parsed.details)) {
    for (const d of parsed.details) {
      const rawDelay = typeof d?.retryDelay === "string" ? d.retryDelay : "";
      if (rawDelay) {
        const minSec = rawDelay.match(/(\d+(?:\.\d+)?)m\s*(\d+(?:\.\d+)?)s/i);
        if (minSec) return Math.ceil(Number(minSec[1]) * 60 + Number(minSec[2]));
        const minOnly = rawDelay.match(/(\d+(?:\.\d+)?)m$/i);
        if (minOnly) return Math.ceil(Number(minOnly[1]) * 60);
        const secOnly = rawDelay.match(/(\d+(?:\.\d+)?)s/i);
        if (secOnly) return Math.ceil(Number(secOnly[1]));
      }
    }
  }
  const msg = parsed.message || "";
  const mMinSec = msg.match(/retry\s+(?:in|after)\s+(\d+)\s*m(?:in(?:ute)?s?)?\s*(\d+)?\s*s?/i);
  if (mMinSec) {
    return Math.ceil(Number(mMinSec[1]) * 60 + (mMinSec[2] ? Number(mMinSec[2]) : 0));
  }
  const mSec = msg.match(/retry\s+(?:in|after)\s+(\d+(?:\.\d+)?)\s*s(?:ec(?:ond)?s?)?/i);
  if (mSec) return Math.ceil(Number(mSec[1]));
  return void 0;
}
function formatDurationFriendly(totalSeconds) {
  const s = Math.max(1, Math.round(totalSeconds));
  if (s < 60) return s === 1 ? "1 second" : `about ${s} seconds`;
  const mins = Math.round(s / 60);
  if (mins < 60) return mins === 1 ? "about 1 minute" : `about ${mins} minutes`;
  const hrs = Math.floor(mins / 60);
  const remMins = mins % 60;
  if (remMins === 0) return hrs === 1 ? "about 1 hour" : `about ${hrs} hours`;
  return `about ${hrs}h ${remMins}m`;
}
function getNextPacificMidnightIso(now = /* @__PURE__ */ new Date()) {
  const fmt = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Los_Angeles",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false
  });
  const getParts = (d) => {
    const out = {};
    for (const p of fmt.formatToParts(d)) {
      if (p.type !== "literal") out[p.type] = Number(p.value);
    }
    return {
      hour: (out.hour || 0) % 24,
      minute: out.minute || 0,
      second: out.second || 0
    };
  };
  const pt = getParts(now);
  const secsSinceMidnight = pt.hour * 3600 + pt.minute * 60 + pt.second;
  let candidate = new Date(now.getTime() + Math.max(60, 86400 - secsSinceMidnight) * 1e3);
  const check = getParts(candidate);
  if (check.hour === 1) {
    candidate = new Date(candidate.getTime() - 3600 * 1e3);
  } else if (check.hour === 23) {
    candidate = new Date(candidate.getTime() + 3600 * 1e3);
  }
  return candidate.toISOString();
}
function buildRateLimitGeminiError(parsed) {
  const msg = parsed.message || "";
  const detailText = JSON.stringify(parsed.details || []);
  const combined = `${msg} ${detailText}`;
  const retryAfterSeconds = parseRetryDelaySeconds(parsed);
  const isDaily = /per_day|perday|rpd|requests_per_day|requests per day|daily/i.test(combined);
  const isZeroLimit = /\blimit:\s*0\b/i.test(combined);
  if (isZeroLimit && !isDaily && !retryAfterSeconds) {
    return new GeminiServiceError(
      "RATE_LIMIT",
      "Your Gemini API key currently shows a 0-request allowance for this model. Check your project's quota or switch models in environment settings.",
      429,
      { limitType: "quota" }
    );
  }
  if (isDaily) {
    const resetsAt = retryAfterSeconds && retryAfterSeconds > 300 ? new Date(Date.now() + retryAfterSeconds * 1e3).toISOString() : getNextPacificMidnightIso();
    const waitSeconds = Math.max(60, Math.round((new Date(resetsAt).getTime() - Date.now()) / 1e3));
    return new GeminiServiceError(
      "RATE_LIMIT",
      `You've hit your daily AI limit. It refreshes in ${formatDurationFriendly(waitSeconds)}.`,
      429,
      {
        limitType: "daily",
        retryAfterSeconds: waitSeconds,
        resetsAt
      }
    );
  }
  if (retryAfterSeconds && retryAfterSeconds > 0) {
    const resetsAt = new Date(Date.now() + retryAfterSeconds * 1e3).toISOString();
    return new GeminiServiceError(
      "RATE_LIMIT",
      `You've hit your AI limit for now. You can try again in ${formatDurationFriendly(retryAfterSeconds)}.`,
      429,
      {
        limitType: "minute",
        retryAfterSeconds,
        resetsAt
      }
    );
  }
  const nextMidnight = getNextPacificMidnightIso();
  return new GeminiServiceError(
    "RATE_LIMIT",
    "You've hit your AI limit for now. Short-term limits reset in about a minute, and daily free-tier limits refresh at midnight Pacific Time.",
    429,
    {
      limitType: "quota",
      resetsAt: nextMidnight
    }
  );
}
function describeToolActivity(name, args) {
  switch (name) {
    case "list_kora_systems":
      return "Checking KORA 3D anatomy systems\u2026";
    case "search_anatomy_catalog": {
      const q = String(args.query || "").trim();
      return q ? `Searching 3D anatomy catalog for "${q}"\u2026` : "Searching 3D anatomy catalog\u2026";
    }
    case "get_structure_profile": {
      const k = String(args.structureKey || "").trim();
      return k ? `Reading clinical notes for "${k}"\u2026` : "Reading structure profile\u2026";
    }
    case "show_in_3d":
      return "Preparing 3D model view\u2026";
    case "remember_student_fact":
      return "Updating memory\u2026";
    case "get_student_progress":
      return "Reviewing your 3D study stats\u2026";
    case "get_test_results":
      return "Checking your test results & answers\u2026";
    case "search_web":
    case "search_medical_grounding": {
      const q = String(args.query || "").trim();
      return q ? `Searching the web for "${q}"\u2026` : "Searching the web\u2026";
    }
    case "read_webpage": {
      const u = String(args.url || "").trim();
      return u ? `Reading ${u}\u2026` : "Opening webpage\u2026";
    }
    case "get_sports_scoreboard": {
      const lg = String(args.league || "Sports").trim();
      return `Checking ${lg} scores & schedule\u2026`;
    }
    case "render_sports_board":
      return "Formatting scoreboard & stats\u2026";
    case "create_interactive_quiz": {
      const count = Array.isArray(args.questions) ? args.questions.length : 0;
      return count > 0 ? `Building ${count}-question interactive quiz\u2026` : "Building interactive quiz\u2026";
    }
    default:
      return "Running KORA tool\u2026";
  }
}
function resolveCatalogModule(raw) {
  const mods = listCatalogModules();
  const q = raw.trim().toLowerCase();
  if (!q) return void 0;
  const exact = mods.find((m) => m.slug.toLowerCase() === q || m.id.toLowerCase() === q || m.title.toLowerCase() === q);
  if (exact) return exact;
  const aliasMap = {
    neuroanatomy: "brain",
    "neural anatomy": "brain",
    neural: "brain",
    neuro: "brain",
    cns: "brain",
    brain: "brain",
    "brain & neuroanatomy": "brain",
    nervous: "nerves",
    "nervous system": "nerves",
    peripheral: "nerves",
    "peripheral nerves": "nerves",
    skeleton: "skeletal",
    bones: "skeletal",
    muscle: "muscular",
    muscles: "muscular",
    cardiovascular: "heart",
    cardiac: "heart",
    visceral: "organs",
    organs: "organs",
    joint: "joints",
    ligaments: "joints",
    landmark: "landmarks",
    landmarks: "landmarks",
    lymph: "lymphatic",
    teeth: "dental",
    tooth: "dental"
  };
  const mappedId = aliasMap[q];
  if (mappedId) {
    return mods.find((m) => m.id === mappedId || m.slug === mappedId);
  }
  return mods.find((m) => q.includes(m.id) || m.title.toLowerCase().includes(q));
}
async function runKoraAiChatStream(params, onEvent) {
  const apiKey = getApiKey();
  const { model, hosted } = getGeminiStatus();
  if (!apiKey) {
    throw new GeminiServiceError(
      "MISSING_KEY",
      hosted ? "GEMINI_API_KEY is missing in Vercel Environment Variables for this deployment. Add it under Project Settings \u2192 Environment Variables (Production) and redeploy." : "GEMINI_API_KEY is missing in your .env file. Add your Gemini API key to .env and retry.",
      400
    );
  }
  if (params.studioContext.mode === "test" && params.studioContext.quizActive) {
    const userMessage2 = await storage.saveAiMessage(params.userId, {
      scopeKey: params.scopeKey,
      role: "user",
      content: params.message,
      actions: []
    });
    const assistantMessage2 = await storage.saveAiMessage(params.userId, {
      scopeKey: params.scopeKey,
      role: "assistant",
      content: "A timed **Test** is currently in progress, so KORA AI pauses spoilers until the test ends. Switch to **Explore** or **Learn** (or finish your test) if you\u2019d like explanations or 3D guidance.",
      actions: []
    });
    onEvent({ type: "delta", text: assistantMessage2.content });
    onEvent({ type: "done", userMessage: userMessage2, assistantMessage: assistantMessage2 });
    return { userMessage: userMessage2, assistantMessage: assistantMessage2 };
  }
  onEvent({ type: "status", label: "Reviewing KORA context & memory\u2026" });
  let netStatus = await checkInternetAccess();
  if (!netStatus.online) {
    netStatus = await checkInternetAccess({ force: true });
    if (!netStatus.online) {
      throw buildOfflineGeminiError(netStatus.reason);
    }
  }
  const [dbHistory, memories, recentTests] = await Promise.all([
    storage.listAiMessages(params.userId, params.scopeKey, 24),
    storage.listAiMemories(params.userId, 25),
    storage.listTestResults(params.userId, 12)
  ]);
  const ai = new GoogleGenAI({ apiKey });
  const effectiveHistory = dbHistory.length > 0 ? dbHistory.map((m) => {
    let text2 = m.content;
    if (m.role === "assistant" && m.quiz) {
      const qSummary = m.quiz.submission ? `
[Interactive Quiz "${m.quiz.title}" \u2014 Submitted Score: ${m.quiz.submission.score}/${m.quiz.submission.maxScore} (${m.quiz.submission.percentage}%). ${m.quiz.submission.results.map((r) => `${r.questionId}: ${r.status} (answered "${r.userAnswerDisplay}")`).join("; ")}]` : `
[Interactive Quiz "${m.quiz.title}" (${m.quiz.questions.length} questions) \u2014 Awaiting student submission]`;
      text2 = `${text2}${qSummary}`;
    }
    return { role: m.role, content: text2 };
  }) : (params.clientHistory || []).slice(-16);
  const contents = effectiveHistory.map((m) => ({
    role: m.role === "assistant" ? "model" : "user",
    parts: [{ text: m.content }]
  }));
  const currentParts = [{ text: params.message }];
  contents.push({ role: "user", parts: currentParts });
  const collectedActions = [];
  const collectedCitations = [];
  const collectedWidgets = [];
  const quizRef = { current: null };
  const systemInstruction = buildSystemInstruction(params.studioContext, memories, recentTests);
  let activeModel = model;
  let finalReplyText = "";
  const openStreamWithFallback = async () => {
    const candidates = Array.from(/* @__PURE__ */ new Set([activeModel, ...FALLBACK_MODELS]));
    let lastErr;
    for (let idx = 0; idx < candidates.length; idx++) {
      const candidate = candidates[idx];
      for (let retry = 0; retry < 2; retry++) {
        try {
          const s = await ai.models.generateContentStream({
            model: candidate,
            contents,
            config: {
              systemInstruction,
              tools: [{ functionDeclarations: TOOL_DECLARATIONS }],
              temperature: 0.35
            }
          });
          activeModel = candidate;
          return s;
        } catch (err) {
          lastErr = err;
          if (isNetworkError(err)) {
            markInternetOfflineCache("no-internet");
            const net2 = await checkInternetAccess({ force: true });
            if (!net2.online) {
              throw buildOfflineGeminiError(net2.reason);
            }
          }
          const parsed = extractGoogleErrorMessage(err);
          const isTransient = /fetch failed|econnreset|etimedout|socket|503|unavailable|high demand/i.test(parsed.message);
          const canSwitchModel = parsed.status === 404 || parsed.status === 503 || /no longer available|high demand|unavailable/i.test(parsed.message);
          if (isTransient && retry === 0) {
            await new Promise((r) => setTimeout(r, 400));
            continue;
          }
          if (canSwitchModel) {
            break;
          }
          throw err;
        }
      }
    }
    throw lastErr || new Error("Failed to open Gemini stream");
  };
  try {
    for (let turn = 0; turn < 6; turn++) {
      if (turn === 0) {
        onEvent({ type: "status", label: "Thinking\u2026" });
      }
      const stream = await openStreamWithFallback();
      const collectedParts = [];
      const calls = [];
      let turnText = "";
      for await (const chunk of stream) {
        if (chunk.functionCalls?.length) {
          for (const fc of chunk.functionCalls) {
            calls.push(fc);
          }
        }
        const chunkParts = chunk.candidates?.[0]?.content?.parts;
        if (chunkParts?.length) {
          for (const p of chunkParts) {
            if (p.text === "" && Object.keys(p).length === 1) continue;
            collectedParts.push(p);
          }
        }
        if (chunk.text) {
          turnText += chunk.text;
          onEvent({ type: "delta", text: chunk.text });
        }
      }
      if (calls.length === 0) {
        finalReplyText = turnText.trim();
        break;
      }
      if (turnText) {
        onEvent({ type: "reset_text" });
      }
      if (collectedParts.length > 0) {
        contents.push({ role: "model", parts: collectedParts });
      }
      const fnResponseParts = [];
      for (const call of calls) {
        if (call.name !== "search_web" && call.name !== "search_medical_grounding" && call.name !== "read_webpage" && call.name !== "get_sports_scoreboard") {
          onEvent({
            type: "status",
            label: describeToolActivity(call.name || "", call.args || {})
          });
        }
        const result = await executeToolCall(
          params.userId,
          call.name || "",
          call.args || {},
          params.studioContext,
          collectedActions,
          collectedCitations,
          collectedWidgets,
          quizRef,
          ai,
          activeModel,
          onEvent
        );
        fnResponseParts.push({
          functionResponse: {
            name: call.name || "tool",
            response: result
          }
        });
      }
      contents.push({ role: "user", parts: fnResponseParts });
    }
  } catch (err) {
    if (err instanceof GeminiServiceError) {
      throw err;
    }
    if (isNetworkError(err)) {
      markInternetOfflineCache("no-internet");
      const net2 = await checkInternetAccess({ force: true });
      if (!net2.online) {
        throw buildOfflineGeminiError(net2.reason);
      }
      throw buildOfflineGeminiError("no-internet");
    }
    if (!quizRef.current && collectedActions.length === 0) {
      const parsed = extractGoogleErrorMessage(err);
      const msg = parsed.message;
      if (/free tier is not available for this project|billing/i.test(msg)) {
        throw new GeminiServiceError(
          "PERMISSION_DENIED",
          `Google rejected this project\u2019s free-tier request (403): ${msg}`,
          403
        );
      }
      if (/api key not valid|api_key_invalid/i.test(msg) || parsed.status === 401) {
        throw new GeminiServiceError(
          "INVALID_KEY",
          hosted ? "Your GEMINI_API_KEY in Vercel Environment Variables appears invalid or revoked." : "Your GEMINI_API_KEY in .env appears invalid or revoked.",
          401
        );
      }
      if (parsed.status === 403 || parsed.apiStatus === "PERMISSION_DENIED") {
        throw new GeminiServiceError("PERMISSION_DENIED", msg || "Gemini API permission denied (403).", 403);
      }
      if (parsed.status === 429 || parsed.apiStatus === "RESOURCE_EXHAUSTED" || /429|quota|rate limit|resource exhausted/i.test(msg)) {
        throw buildRateLimitGeminiError(parsed);
      }
      throw new GeminiServiceError("UPSTREAM", `Gemini request failed: ${msg.slice(0, 220)}`, 502);
    }
  }
  if (!finalReplyText) {
    finalReplyText = quizRef.current ? `Here is your interactive quiz: **${quizRef.current.title}** (${quizRef.current.questions.length} questions). Answer below and submit when ready.` : collectedWidgets.length > 0 ? `Here are the latest **${collectedWidgets[0].league}** games, schedules, and stats.` : collectedActions.length > 0 ? `Here is the matching 3D view (${collectedActions[0].structureName || collectedActions[0].moduleTitle}).` : "I could not generate a response for that prompt. Try rephrasing your question.";
    onEvent({ type: "delta", text: finalReplyText });
  }
  const userMessage = await storage.saveAiMessage(params.userId, {
    scopeKey: params.scopeKey,
    role: "user",
    content: params.message,
    actions: []
  });
  const savedAssistant = await storage.saveAiMessage(params.userId, {
    scopeKey: params.scopeKey,
    role: "assistant",
    content: finalReplyText,
    actions: collectedActions,
    citations: collectedCitations,
    quiz: quizRef.current,
    sportsWidgets: collectedWidgets
  });
  const assistantMessage = sanitizeMessageForClient(savedAssistant);
  onEvent({ type: "done", userMessage, assistantMessage });
  return { userMessage, assistantMessage };
}
async function runKoraAiChat(params) {
  return runKoraAiChatStream(params, () => {
  });
}
async function gradeKoraQuiz(params) {
  const msg = await storage.getAiMessageById(params.userId, params.messageId);
  if (!msg || !msg.quiz) {
    throw new GeminiServiceError("UPSTREAM", "Quiz message not found.", 404);
  }
  const quiz = msg.quiz;
  const exitedEarly = Boolean(params.exitedEarly);
  const isQuestionAnswered = (q) => {
    const a = params.answers[q.id];
    if (!a) return false;
    return q.type === "mcq" ? typeof a.selectedIndex === "number" : Boolean(a.text?.trim());
  };
  const answeredQuestions = quiz.questions.filter(isQuestionAnswered);
  const textQuestions = quiz.questions.filter(
    (q) => q.type === "text" && (!exitedEarly || isQuestionAnswered(q))
  );
  const aiGrades = {};
  let offlineTextFallback = false;
  const applyKeywordTextFallback = (reason) => {
    offlineTextFallback = reason === "offline";
    const noteSuffix = reason === "offline" ? " (Checked offline via keywords \u2014 AI grading requires internet.)" : " (Checked locally \u2014 compare against expected answer below.)";
    for (const q of textQuestions) {
      const ans = (params.answers[q.id]?.text || "").trim().toLowerCase();
      const exp = (q.sampleAnswer || "").trim().toLowerCase();
      if (!ans) {
        aiGrades[q.id] = { status: "incorrect", feedback: "No answer was entered." };
      } else if (exp && (ans === exp || exp.includes(ans) || ans.includes(exp))) {
        aiGrades[q.id] = { status: "correct", feedback: `Matches key concept.${noteSuffix}` };
      } else {
        aiGrades[q.id] = {
          status: "partial",
          feedback: `Compare your answer with the expected answer below.${noteSuffix}`
        };
      }
    }
  };
  if (textQuestions.length > 0) {
    const apiKey = getApiKey();
    const { model } = getGeminiStatus();
    const net2 = await checkInternetAccess();
    if (!net2.online) {
      applyKeywordTextFallback("offline");
    } else if (apiKey) {
      const ai = new GoogleGenAI({ apiKey });
      const gradingItems = textQuestions.map((q) => ({
        questionId: q.id,
        question: q.question,
        expectedAnswer: q.sampleAnswer || q.explanation || "",
        studentAnswer: (params.answers[q.id]?.text || "").trim()
      }));
      const prompt = [
        "You are Kora, a fair, accurate medical & anatomy grader.",
        "Mark each typed student answer against the question and expected answer.",
        '- Accept accurate anatomical/clinical synonyms and minor spelling slips as "correct".',
        '- Give "partial" when key concepts are partially right or incomplete.',
        '- Give "incorrect" when blank or factually wrong.',
        "- Provide concise 1-2 sentence personalized feedback for each.",
        "",
        "Questions & Student Answers JSON:",
        JSON.stringify(gradingItems, null, 2)
      ].join("\n");
      try {
        let activeModel = model;
        let res;
        try {
          res = await ai.models.generateContent({
            model: activeModel,
            contents: prompt,
            config: {
              temperature: 0.15,
              responseMimeType: "application/json",
              responseSchema: {
                type: Type.OBJECT,
                properties: {
                  grades: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        questionId: { type: Type.STRING },
                        status: { type: Type.STRING, description: "correct, partial, or incorrect" },
                        feedback: { type: Type.STRING }
                      },
                      required: ["questionId", "status", "feedback"]
                    }
                  }
                },
                required: ["grades"]
              }
            }
          });
        } catch (err) {
          const parsedErr = extractGoogleErrorMessage(err);
          if (activeModel !== FALLBACK_MODEL && (parsedErr.status === 404 || parsedErr.status === 503)) {
            activeModel = FALLBACK_MODEL;
            res = await ai.models.generateContent({
              model: activeModel,
              contents: prompt,
              config: {
                temperature: 0.15,
                responseMimeType: "application/json"
              }
            });
          } else {
            throw err;
          }
        }
        const parsedJson = JSON.parse((res.text || "{}").trim());
        const list = Array.isArray(parsedJson?.grades) ? parsedJson.grades : [];
        for (const item of list) {
          const st = item.status === "correct" || item.status === "partial" ? item.status : "incorrect";
          aiGrades[String(item.questionId)] = {
            status: st,
            feedback: String(item.feedback || "")
          };
        }
      } catch (err) {
        const netAfter = isNetworkError(err) ? await checkInternetAccess({ force: true }) : { online: true };
        applyKeywordTextFallback(netAfter.online ? "error" : "offline");
      }
    }
  }
  let totalEarned = 0;
  const results = quiz.questions.map((q) => {
    const ans = params.answers[q.id] || {};
    if (q.type === "mcq") {
      const opts = q.options || [];
      const correctIdx = typeof q.correctIndex === "number" ? q.correctIndex : 0;
      const pickedIdx = typeof ans.selectedIndex === "number" ? ans.selectedIndex : -1;
      const letter = (idx) => idx >= 0 ? String.fromCharCode(65 + idx) : "\u2014";
      if (exitedEarly && pickedIdx < 0) {
        return {
          questionId: q.id,
          status: "unreached",
          score: 0,
          userAnswerDisplay: "Not answered (exited early)",
          correctAnswerDisplay: opts[correctIdx] ? `${letter(correctIdx)}. ${opts[correctIdx]}` : "\u2014",
          feedback: "Skipped when exiting the quiz early.",
          explanation: q.explanation || ""
        };
      }
      const isRight = pickedIdx === correctIdx;
      const score2 = isRight ? 1 : 0;
      totalEarned += score2;
      return {
        questionId: q.id,
        status: isRight ? "correct" : "incorrect",
        score: score2,
        userAnswerDisplay: pickedIdx >= 0 && opts[pickedIdx] ? `${letter(pickedIdx)}. ${opts[pickedIdx]}` : "Not answered",
        correctAnswerDisplay: opts[correctIdx] ? `${letter(correctIdx)}. ${opts[correctIdx]}` : "\u2014",
        feedback: isRight ? "Spot on!" : pickedIdx < 0 ? "Skipped \u2014 review the correct answer below." : "Not quite \u2014 check the key distinction below.",
        explanation: q.explanation || ""
      };
    }
    const typed = (ans.text || "").trim();
    if (exitedEarly && !typed) {
      return {
        questionId: q.id,
        status: "unreached",
        score: 0,
        userAnswerDisplay: "Not answered (exited early)",
        correctAnswerDisplay: q.sampleAnswer || "See explanation",
        feedback: "Skipped when exiting the quiz early.",
        explanation: q.explanation || ""
      };
    }
    const g = aiGrades[q.id] || {
      status: typed ? "partial" : "incorrect",
      feedback: typed ? "Recorded \u2014 compare against the model answer." : "No answer provided."
    };
    const score = g.status === "correct" ? 1 : g.status === "partial" ? 0.5 : 0;
    totalEarned += score;
    return {
      questionId: q.id,
      status: g.status,
      score,
      userAnswerDisplay: typed || "Not answered",
      correctAnswerDisplay: q.sampleAnswer || "See explanation",
      feedback: g.feedback,
      explanation: q.explanation || ""
    };
  });
  const maxScore = exitedEarly && answeredQuestions.length > 0 ? answeredQuestions.length : quiz.questions.length;
  const percentage = maxScore > 0 ? Math.round(totalEarned / maxScore * 100) : 0;
  const summary = exitedEarly ? `Exited early (${answeredQuestions.length} of ${quiz.questions.length} answered) \xB7 Scored ${totalEarned}/${maxScore} (${percentage}%).` : percentage >= 85 ? `Strong mastery (${totalEarned}/${maxScore}). Great recall!` : percentage >= 60 ? `Solid effort (${totalEarned}/${maxScore}). Review the missed pearls below.` : `Scored ${totalEarned}/${maxScore}. Check the explanations below or ask Kora to walk through any missed item in 3D.`;
  const updatedQuiz = {
    ...quiz,
    submission: {
      submittedAt: Date.now(),
      answers: params.answers,
      score: totalEarned,
      maxScore,
      percentage,
      summary,
      ...exitedEarly ? { exitedEarly: true } : {},
      ...offlineTextFallback ? {
        offlineNotice: "Typed answer grading used offline keyword comparison because no internet connection was detected."
      } : {},
      results
    }
  };
  const updatedMsg = await storage.updateAiMessageQuiz(params.userId, msg.id, updatedQuiz);
  if (!exitedEarly || answeredQuestions.length > 0) {
    try {
      const details = quiz.questions.map((q, idx) => {
        const r = results.find((res) => res.questionId === q.id);
        return {
          id: q.id || `q${idx + 1}`,
          question: q.question,
          userAnswer: r?.userAnswerDisplay || "Not answered",
          correctAnswer: r?.correctAnswerDisplay || q.sampleAnswer || "\u2014",
          status: r?.status || "incorrect",
          feedback: r?.feedback,
          explanation: r?.explanation || q.explanation,
          moduleSlug: q.moduleSlug,
          structureKey: q.structureKey
        };
      });
      const typesUsed = new Set(quiz.questions.map((q) => q.type));
      const baseMode = typesUsed.has("mcq") && typesUsed.has("text") ? "Mixed (MCQ + Typed)" : typesUsed.has("text") ? "Typed Recall" : "MCQ";
      const modeLabel = exitedEarly ? `${baseMode} \xB7 Exited (${answeredQuestions.length}/${quiz.questions.length})` : baseMode;
      await storage.upsertTestResult(params.userId, {
        testKey: `ai:${quiz.id || quiz.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 60)}`,
        source: "ai_quiz",
        moduleId: quiz.questions.find((q) => q.moduleSlug)?.moduleSlug ?? null,
        moduleTitle: quiz.topic || null,
        title: quiz.title,
        mode: modeLabel,
        score: totalEarned,
        total: maxScore,
        percentage,
        durationMs: 0,
        bestStreak: 0,
        summary,
        details
      });
    } catch (err) {
      console.warn("Could not persist AI quiz to test_results:", err);
    }
  }
  return { assistantMessage: sanitizeMessageForClient(updatedMsg || { ...msg, quiz: updatedQuiz }) };
}

// shared/schema.ts
import { sql } from "drizzle-orm";
import { pgTable, text, varchar, timestamp, integer } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod";
var userPreferences = pgTable("user_preferences", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  theme: text("theme").notNull().default("default"),
  // 'default' | 'glass'
  fontFamily: text("font_family").notNull().default("sans"),
  soundEnabled: integer("sound_enabled").notNull().default(1),
  preferredLanguage: text("preferred_language").notNull().default("en"),
  updatedAt: timestamp("updated_at").defaultNow().notNull()
});
var insertUserPreferencesSchema = createInsertSchema(userPreferences).omit({
  id: true,
  updatedAt: true
});
var progressBatchSchema = z.object({
  entries: z.record(z.unknown())
});

// server/routes.ts
import { z as z2 } from "zod";
var updatePreferencesSchema = insertUserPreferencesSchema.partial();
var testResultSubmitSchema = z2.object({
  testKey: z2.string().min(1).max(120),
  source: z2.enum(["3d_test", "ai_quiz"]),
  moduleId: z2.string().max(60).nullable().optional(),
  moduleTitle: z2.string().max(120).nullable().optional(),
  title: z2.string().min(1).max(140),
  mode: z2.string().min(1).max(64),
  score: z2.number().min(0),
  total: z2.number().int().min(1),
  percentage: z2.number().int().min(0).max(100),
  durationMs: z2.number().min(0).default(0),
  bestStreak: z2.number().int().min(0).default(0),
  summary: z2.string().max(400).default(""),
  details: z2.array(
    z2.object({
      id: z2.string().max(80),
      question: z2.string().max(500),
      userAnswer: z2.string().max(500),
      correctAnswer: z2.string().max(500),
      status: z2.enum(["correct", "partial", "incorrect", "unreached"]),
      feedback: z2.string().max(500).optional(),
      explanation: z2.string().max(1500).optional(),
      moduleSlug: z2.string().max(60).optional(),
      structureKey: z2.string().max(120).optional()
    })
  ).max(120).default([])
});
var quizSubmitSchema = z2.object({
  messageId: z2.string().min(1).max(80),
  exitedEarly: z2.boolean().optional(),
  answers: z2.record(
    z2.object({
      selectedIndex: z2.number().int().min(0).max(10).optional(),
      text: z2.string().max(4e3).optional()
    })
  )
});
var aiChatRequestSchema = z2.object({
  scopeKey: z2.string().min(1).max(80),
  message: z2.string().trim().min(1).max(4e3),
  studioContext: z2.object({
    route: z2.enum(["home", "study"]),
    moduleId: z2.string().optional(),
    moduleTitle: z2.string().optional(),
    mode: z2.enum(["study", "practice", "test"]).optional(),
    quizActive: z2.boolean().optional(),
    sectionLabel: z2.string().optional(),
    selectedKey: z2.string().optional(),
    selectedName: z2.string().optional(),
    xray: z2.boolean().optional(),
    peel: z2.boolean().optional(),
    layer: z2.number().optional(),
    weakStructures: z2.array(
      z2.object({
        key: z2.string(),
        name: z2.string(),
        wrong: z2.number(),
        right: z2.number()
      })
    ).optional()
  }).default({ route: "home" }),
  clientHistory: z2.array(
    z2.object({
      role: z2.enum(["user", "assistant"]),
      content: z2.string().max(12e3)
    })
  ).max(24).optional()
});
async function registerRoutes(app) {
  app.get("/api/health", (_req, res) => {
    res.json({ ok: true, service: "kora" });
  });
  app.get("/api/connectivity", async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    try {
      const force = req.query.force === "1" || req.query.force === "true";
      const result = await checkInternetAccess({ force });
      res.json(result);
    } catch {
      res.json({
        online: false,
        reason: "no-internet",
        checkedAt: Date.now(),
        offlineFeaturesReady: true
      });
    }
  });
  app.get("/api/preferences", async (req, res) => {
    try {
      const preferences = await storage.getUserPreferences(req.koraUserId);
      res.json({ preferences });
    } catch (error) {
      console.error("Get preferences error:", error);
      res.status(500).json({ error: "Failed to get preferences" });
    }
  });
  app.post("/api/preferences", async (req, res) => {
    try {
      const parsed = updatePreferencesSchema.parse(req.body);
      const preferences = await storage.updateUserPreferences(req.koraUserId, parsed);
      res.json({ preferences });
    } catch (error) {
      if (error instanceof z2.ZodError) {
        return res.status(400).json({ error: "Invalid preferences data", details: error.errors });
      }
      console.error("Update preferences error:", error);
      res.status(500).json({ error: "Failed to update preferences" });
    }
  });
  app.get("/api/progress/summary", async (req, res) => {
    try {
      const summaries = await storage.getAllModuleSummaries(req.koraUserId);
      res.json({ summaries });
    } catch (error) {
      console.error("Get progress summary error:", error);
      res.status(500).json({ error: "Failed to load progress summary" });
    }
  });
  app.get("/api/progress/:moduleId", async (req, res) => {
    try {
      const { moduleId } = req.params;
      if (!/^[a-z0-9_-]{1,40}$/i.test(moduleId)) {
        return res.status(400).json({ error: "Invalid moduleId" });
      }
      const entries = await storage.getModuleProgress(req.koraUserId, moduleId);
      res.json({ moduleId, entries });
    } catch (error) {
      console.error("Get module progress error:", error);
      res.status(500).json({ error: "Failed to load module progress" });
    }
  });
  app.put("/api/progress/:moduleId", async (req, res) => {
    try {
      const { moduleId } = req.params;
      if (!/^[a-z0-9_-]{1,40}$/i.test(moduleId)) {
        return res.status(400).json({ error: "Invalid moduleId" });
      }
      const parsed = progressBatchSchema.parse(req.body);
      await storage.setModuleProgressEntries(req.koraUserId, moduleId, parsed.entries);
      res.json({ ok: true });
    } catch (error) {
      if (error instanceof z2.ZodError) {
        return res.status(400).json({ error: "Invalid progress payload", details: error.errors });
      }
      console.error("Save module progress error:", error);
      res.status(500).json({ error: "Failed to save module progress" });
    }
  });
  app.delete("/api/progress/:moduleId", async (req, res) => {
    try {
      const { moduleId } = req.params;
      if (!/^[a-z0-9_-]{1,40}$/i.test(moduleId)) {
        return res.status(400).json({ error: "Invalid moduleId" });
      }
      await storage.deleteModuleProgress(req.koraUserId, moduleId);
      res.json({ ok: true });
    } catch (error) {
      console.error("Reset module progress error:", error);
      res.status(500).json({ error: "Failed to reset module progress" });
    }
  });
  app.get("/api/notes/:moduleId", async (req, res) => {
    try {
      const { moduleId } = req.params;
      const notes = await storage.getModuleNotes(req.koraUserId, moduleId);
      res.json({ notes });
    } catch (error) {
      console.error("Get module notes error:", error);
      res.status(500).json({ error: "Failed to fetch notes" });
    }
  });
  app.put("/api/notes/:moduleId/:unitKey", async (req, res) => {
    try {
      const { moduleId, unitKey } = req.params;
      const note = typeof req.body?.note === "string" ? req.body.note : "";
      await storage.saveStructureNote(req.koraUserId, moduleId, unitKey, note);
      res.json({ ok: true });
    } catch (error) {
      console.error("Save module note error:", error);
      res.status(500).json({ error: "Failed to save note" });
    }
  });
  app.get("/api/tests/results", async (req, res) => {
    try {
      const results = await storage.listTestResults(req.koraUserId);
      res.json({ results });
    } catch (error) {
      console.error("List test results error:", error);
      res.status(500).json({ error: "Failed to load test results" });
    }
  });
  app.post("/api/tests/results", async (req, res) => {
    try {
      const parsed = testResultSubmitSchema.parse(req.body);
      const saved = await storage.upsertTestResult(req.koraUserId, parsed);
      res.json({ result: saved });
    } catch (error) {
      if (error instanceof z2.ZodError) {
        return res.status(400).json({ error: "Invalid test result payload", details: error.errors });
      }
      console.error("Save test result error:", error);
      res.status(500).json({ error: "Failed to save test result" });
    }
  });
  app.delete("/api/tests/results/:id", async (req, res) => {
    try {
      const id = decodeURIComponent(req.params.id || "").slice(0, 80);
      await storage.deleteTestResult(req.koraUserId, id);
      res.json({ ok: true });
    } catch (error) {
      console.error("Delete test result error:", error);
      res.status(500).json({ error: "Failed to delete test result" });
    }
  });
  app.get("/api/ai/status", (_req, res) => {
    res.json(getGeminiStatus());
  });
  app.get("/api/ai/history/:scopeKey", async (req, res) => {
    try {
      const scopeKey = decodeURIComponent(req.params.scopeKey || "home").slice(0, 80);
      const messages = (await storage.listAiMessages(req.koraUserId, scopeKey)).map(sanitizeMessageForClient);
      res.json({ scopeKey, messages });
    } catch (error) {
      console.error("List AI history error:", error);
      res.status(500).json({ error: "Failed to load AI history" });
    }
  });
  app.delete("/api/ai/history/:scopeKey", async (req, res) => {
    try {
      const scopeKey = decodeURIComponent(req.params.scopeKey || "home").slice(0, 80);
      await storage.clearAiMessages(req.koraUserId, scopeKey);
      res.json({ ok: true });
    } catch (error) {
      console.error("Clear AI history error:", error);
      res.status(500).json({ error: "Failed to clear AI history" });
    }
  });
  app.get("/api/ai/memory", async (req, res) => {
    try {
      const memories = await storage.listAiMemories(req.koraUserId);
      res.json({ memories });
    } catch (error) {
      console.error("List AI memory error:", error);
      res.status(500).json({ error: "Failed to load AI memory" });
    }
  });
  app.delete("/api/ai/memory/:id", async (req, res) => {
    try {
      const id = decodeURIComponent(req.params.id || "").slice(0, 80);
      await storage.deleteAiMemory(req.koraUserId, id);
      res.json({ ok: true });
    } catch (error) {
      console.error("Delete AI memory error:", error);
      res.status(500).json({ error: "Failed to delete AI memory" });
    }
  });
  app.delete("/api/ai/memory", async (req, res) => {
    try {
      await storage.clearAiMemories(req.koraUserId);
      res.json({ ok: true });
    } catch (error) {
      console.error("Clear AI memory error:", error);
      res.status(500).json({ error: "Failed to clear AI memory" });
    }
  });
  app.post("/api/ai/chat", async (req, res) => {
    try {
      const parsed = aiChatRequestSchema.parse(req.body);
      const result = await runKoraAiChat({ ...parsed, userId: req.koraUserId });
      res.json(result);
    } catch (error) {
      if (error instanceof z2.ZodError) {
        return res.status(400).json({ error: "Invalid chat payload", details: error.errors });
      }
      if (error instanceof GeminiServiceError) {
        return res.status(error.statusCode).json({ error: error.message, code: error.code, ...error.meta || {} });
      }
      console.error("AI chat error:", error);
      res.status(500).json({ error: "Failed to process AI request" });
    }
  });
  app.post("/api/ai/chat/stream", async (req, res) => {
    let parsed;
    try {
      parsed = aiChatRequestSchema.parse(req.body);
    } catch (error) {
      if (error instanceof z2.ZodError) {
        return res.status(400).json({ error: "Invalid chat payload", details: error.errors });
      }
      return res.status(400).json({ error: "Invalid chat payload" });
    }
    res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("Connection", "keep-alive");
    res.flushHeaders?.();
    const sendEvent = (payload) => {
      if (!res.writableEnded) {
        res.write(`data: ${JSON.stringify(payload)}

`);
      }
    };
    try {
      await runKoraAiChatStream({ ...parsed, userId: req.koraUserId }, sendEvent);
    } catch (error) {
      if (error instanceof GeminiServiceError) {
        sendEvent({ type: "error", error: error.message, code: error.code, ...error.meta || {} });
      } else {
        console.error("AI chat stream error:", error);
        sendEvent({ type: "error", error: "Failed to process AI request", code: "UPSTREAM" });
      }
    } finally {
      res.end();
    }
  });
  app.post("/api/ai/quiz/submit", async (req, res) => {
    try {
      const parsed = quizSubmitSchema.parse(req.body);
      const result = await gradeKoraQuiz({ ...parsed, userId: req.koraUserId });
      res.json(result);
    } catch (error) {
      if (error instanceof z2.ZodError) {
        return res.status(400).json({ error: "Invalid quiz answers payload", details: error.errors });
      }
      if (error instanceof GeminiServiceError) {
        return res.status(error.statusCode).json({ error: error.message, code: error.code, ...error.meta || {} });
      }
      console.error("Quiz submit error:", error);
      res.status(500).json({ error: "Failed to grade quiz" });
    }
  });
  const httpServer = createServer(app);
  return httpServer;
}

// server/userSession.ts
import { randomUUID as randomUUID4 } from "crypto";
var COOKIE_NAME = "kora_uid";
var UID_RE = /^[a-zA-Z0-9_-]{8,64}$/;
function parseCookie(header, name) {
  if (!header) return void 0;
  const parts = header.split(";");
  for (const part of parts) {
    const eq = part.indexOf("=");
    if (eq === -1) continue;
    const k = part.slice(0, eq).trim();
    if (k === name) {
      return decodeURIComponent(part.slice(eq + 1).trim());
    }
  }
  return void 0;
}
var insertUserStmt = db ? db.prepare("INSERT OR IGNORE INTO users (id, created_at, last_seen_at) VALUES (?, ?, ?)") : null;
var touchUserStmt = db ? db.prepare("UPDATE users SET last_seen_at = ? WHERE id = ?") : null;
function koraSessionMiddleware(req, res, next) {
  let uid = parseCookie(req.headers.cookie, COOKIE_NAME);
  if (!uid || !UID_RE.test(uid)) {
    const headerUid = req.get("x-kora-user");
    uid = headerUid && UID_RE.test(headerUid) ? headerUid : randomUUID4();
    const isHttps = req.secure || req.get("x-forwarded-proto") === "https";
    res.setHeader(
      "Set-Cookie",
      `${COOKIE_NAME}=${encodeURIComponent(uid)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=31536000${isHttps ? "; Secure" : ""}`
    );
  }
  req.koraUserId = uid;
  if (insertUserStmt && touchUserStmt) {
    try {
      const now = Date.now();
      const info = insertUserStmt.run(uid, now, now);
      if (info.changes === 0) {
        touchUserStmt.run(now, uid);
      }
    } catch {
    }
  }
  next();
}

// server/app.ts
dns2.setDefaultResultOrder("ipv4first");
net.setDefaultAutoSelectFamilyAttemptTimeout?.(400);
async function createKoraApp() {
  const app = express();
  app.set("trust proxy", 1);
  app.use(express.json({ limit: 52428800 }));
  app.use(express.urlencoded({ extended: false, limit: 52428800, parameterLimit: 5e4 }));
  app.use("/api", koraSessionMiddleware);
  app.use((req, res, next) => {
    const start = Date.now();
    const path3 = req.path;
    let capturedJsonResponse = void 0;
    const originalResJson = res.json;
    res.json = function(bodyJson, ...args) {
      capturedJsonResponse = bodyJson;
      return originalResJson.apply(res, [bodyJson, ...args]);
    };
    res.on("finish", () => {
      const duration = Date.now() - start;
      if (path3.startsWith("/api")) {
        let logLine = `${req.method} ${path3} ${res.statusCode} in ${duration}ms`;
        if (capturedJsonResponse) {
          logLine += ` :: ${JSON.stringify(capturedJsonResponse)}`;
        }
        if (logLine.length > 80) {
          logLine = logLine.slice(0, 79) + "\u2026";
        }
        console.log(`${(/* @__PURE__ */ new Date()).toLocaleTimeString("en-US", {
          hour: "numeric",
          minute: "2-digit",
          second: "2-digit",
          hour12: true
        })} [express] ${logLine}`);
      }
    });
    next();
  });
  const server = await registerRoutes(app);
  app.use((err, _req, res, _next) => {
    const status = err.status || err.statusCode || 500;
    const message = err.message || "Internal Server Error";
    if (!res.headersSent) {
      res.status(status).json({ message });
    }
    throw err;
  });
  return { app, server };
}

// server/vercel.ts
var appReady = createKoraApp();
function normalizeVercelApiUrl(req) {
  const raw = req.url || "/";
  try {
    const parsed = new URL(raw, "http://localhost");
    const rewrittenPath = parsed.searchParams.get("__kora_path");
    if (rewrittenPath !== null) {
      parsed.searchParams.delete("__kora_path");
      const cleanSub = rewrittenPath.replace(/^\/+/, "");
      const qs = parsed.searchParams.toString();
      req.url = `/api${cleanSub ? `/${cleanSub}` : ""}${qs ? `?${qs}` : ""}`;
    }
  } catch {
  }
}
async function handler(req, res) {
  normalizeVercelApiUrl(req);
  const { app } = await appReady;
  return app(req, res);
}
export {
  handler as default
};
