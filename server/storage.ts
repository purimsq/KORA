import { db, type KoraSqliteDatabase } from './db';
import { randomUUID } from 'crypto';
import type {
  UserPreferences,
  InsertUserPreferences,
  ModuleProgressMap,
  ModuleSummaryRecord,
  AiChatMessageRecord,
  AiCitation,
  AiMemoryRecord,
  AiModelAction,
  AiQuizPayload,
  AiSportsWidget,
  TestResultDetailItem,
  TestResultRecord,
} from '../shared/schema';

function sqlite(): KoraSqliteDatabase {
  if (!db) throw new Error('SQLite database unavailable');
  return db;
}

export interface UpsertTestResultInput {
  testKey: string;
  source: '3d_test' | 'ai_quiz';
  moduleId?: string | null;
  moduleTitle?: string | null;
  title: string;
  mode: string;
  score: number;
  total: number;
  percentage: number;
  durationMs: number;
  bestStreak: number;
  summary: string;
  details: TestResultDetailItem[];
}

export interface IStorage {
  getUserPreferences(userId: string): Promise<UserPreferences | undefined>;
  updateUserPreferences(userId: string, prefs: Partial<InsertUserPreferences>): Promise<UserPreferences>;
  getModuleProgress(userId: string, moduleId: string): Promise<ModuleProgressMap>;
  setModuleProgressEntries(userId: string, moduleId: string, entries: Record<string, unknown>): Promise<void>;
  deleteModuleProgress(userId: string, moduleId: string): Promise<void>;
  getAllModuleSummaries(userId: string): Promise<Record<string, ModuleSummaryRecord>>;
  getModuleNotes(userId: string, moduleId: string): Promise<Record<string, string>>;
  saveStructureNote(userId: string, moduleId: string, unitKey: string, note: string): Promise<void>;
  listAiMessages(userId: string, scopeKey: string, limit?: number): Promise<AiChatMessageRecord[]>;
  getAiMessageById(userId: string, id: string): Promise<AiChatMessageRecord | undefined>;
  saveAiMessage(userId: string, msg: Omit<AiChatMessageRecord, 'id' | 'createdAt'>): Promise<AiChatMessageRecord>;
  updateAiMessageQuiz(userId: string, id: string, quiz: AiQuizPayload): Promise<AiChatMessageRecord | undefined>;
  clearAiMessages(userId: string, scopeKey: string): Promise<void>;
  listAiMemories(userId: string, limit?: number): Promise<AiMemoryRecord[]>;
  upsertAiMemory(userId: string, category: string, fact: string): Promise<AiMemoryRecord>;
  deleteAiMemory(userId: string, id: string): Promise<void>;
  clearAiMemories(userId: string): Promise<void>;
  listTestResults(userId: string, limit?: number): Promise<TestResultRecord[]>;
  getTestResultByKey(userId: string, testKey: string): Promise<TestResultRecord | undefined>;
  upsertTestResult(userId: string, input: UpsertTestResultInput): Promise<TestResultRecord>;
  deleteTestResult(userId: string, id: string): Promise<void>;
}

function safeParseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function mapTestResultRow(r: any): TestResultRecord {
  return {
    id: r.id,
    testKey: r.test_key,
    source: r.source === 'ai_quiz' ? 'ai_quiz' : '3d_test',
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
    summary: String(r.summary || ''),
    details: safeParseJson<TestResultDetailItem[]>(r.details_json, []),
    createdAt: Number(r.created_at),
    updatedAt: Number(r.updated_at),
  };
}

export class SqliteStorage implements IStorage {
  async getUserPreferences(userId: string): Promise<UserPreferences | undefined> {
    const row = sqlite()
      .prepare('SELECT * FROM user_preferences WHERE id = ? LIMIT 1')
      .get(userId) as any;

    if (!row) {
      return this.updateUserPreferences(userId, {
        theme: 'default',
        fontFamily: 'sans',
        soundEnabled: 1,
        preferredLanguage: 'en',
      });
    }

    return {
      id: row.id,
      theme: row.theme,
      fontFamily: row.font_family,
      soundEnabled: row.sound_enabled ?? 1,
      preferredLanguage: row.preferred_language ?? 'en',
      updatedAt: new Date(row.updated_at),
    };
  }

  async updateUserPreferences(userId: string, prefs: Partial<InsertUserPreferences>): Promise<UserPreferences> {
    const existing = sqlite()
      .prepare('SELECT * FROM user_preferences WHERE id = ? LIMIT 1')
      .get(userId) as any;
    const now = Date.now();

    if (existing) {
      const theme = prefs.theme ?? existing.theme;
      const fontFamily = prefs.fontFamily ?? existing.font_family;
      const soundEnabled = prefs.soundEnabled ?? existing.sound_enabled ?? 1;
      const preferredLanguage = prefs.preferredLanguage ?? existing.preferred_language ?? 'en';
      sqlite().prepare(
        `UPDATE user_preferences
         SET theme = ?, font_family = ?, sound_enabled = ?, preferred_language = ?, updated_at = ?
         WHERE id = ?`
      ).run(theme, fontFamily, soundEnabled, preferredLanguage, now, userId);

      return {
        id: userId,
        theme,
        fontFamily,
        soundEnabled,
        preferredLanguage,
        updatedAt: new Date(now),
      };
    }

    const theme = prefs.theme || 'default';
    const fontFamily = prefs.fontFamily || 'sans';
    const soundEnabled = prefs.soundEnabled ?? 1;
    const preferredLanguage = prefs.preferredLanguage || 'en';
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
      updatedAt: new Date(now),
    };
  }

  async getModuleProgress(userId: string, moduleId: string): Promise<ModuleProgressMap> {
    const rows = sqlite()
      .prepare('SELECT storage_key, value FROM study_progress WHERE user_id = ? AND module_id = ?')
      .all(userId, moduleId) as Array<{ storage_key: string; value: string }>;

    const result: ModuleProgressMap = {};
    for (const row of rows) {
      result[row.storage_key] = safeParseJson(row.value, null);
    }
    return result;
  }

  async setModuleProgressEntries(userId: string, moduleId: string, entries: Record<string, unknown>): Promise<void> {
    const now = Date.now();
    const database = sqlite();
    const upsert = database.prepare(`
      INSERT INTO study_progress (user_id, module_id, storage_key, value, updated_at)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(user_id, module_id, storage_key) DO UPDATE SET
        value = excluded.value,
        updated_at = excluded.updated_at
    `);
    const remove = database.prepare('DELETE FROM study_progress WHERE user_id = ? AND module_id = ? AND storage_key = ?');

    const tx = database.transaction(() => {
      for (const [key, val] of Object.entries(entries)) {
        if (val === undefined) {
          remove.run(userId, moduleId, key);
        } else {
          upsert.run(userId, moduleId, key, JSON.stringify(val), now);
        }
      }
    });

    tx();
  }

  async deleteModuleProgress(userId: string, moduleId: string): Promise<void> {
    sqlite().prepare('DELETE FROM study_progress WHERE user_id = ? AND module_id = ?').run(userId, moduleId);
  }

  async getAllModuleSummaries(userId: string): Promise<Record<string, ModuleSummaryRecord>> {
    const rows = sqlite()
      .prepare(
        `SELECT module_id, storage_key, value, updated_at
         FROM study_progress
         WHERE user_id = ? AND storage_key IN ('stats', 'memory', 'best')`
      )
      .all(userId) as Array<{
        module_id: string;
        storage_key: string;
        value: string;
        updated_at: number;
      }>;

    const summaries: Record<string, ModuleSummaryRecord> = {};
    for (const row of rows) {
      let rec = summaries[row.module_id];
      if (!rec) {
        rec = {
          moduleId: row.module_id,
          stats: {},
          memory: {},
          best: {},
          updatedAt: row.updated_at,
        };
        summaries[row.module_id] = rec;
      }
      if (row.updated_at > rec.updatedAt) rec.updatedAt = row.updated_at;
      if (row.storage_key === 'stats') rec.stats = safeParseJson(row.value, {});
      if (row.storage_key === 'memory') rec.memory = safeParseJson(row.value, {});
      if (row.storage_key === 'best') rec.best = safeParseJson(row.value, {});
    }
    return summaries;
  }

  async getModuleNotes(userId: string, moduleId: string): Promise<Record<string, string>> {
    const rows = sqlite()
      .prepare('SELECT unit_key, note FROM study_notes WHERE user_id = ? AND module_id = ?')
      .all(userId, moduleId) as Array<{ unit_key: string; note: string }>;

    const out: Record<string, string> = {};
    for (const r of rows) {
      if (r.note.trim()) out[r.unit_key] = r.note;
    }
    return out;
  }

  async saveStructureNote(userId: string, moduleId: string, unitKey: string, note: string): Promise<void> {
    const trimmed = note.trim();
    if (!trimmed) {
      sqlite().prepare('DELETE FROM study_notes WHERE user_id = ? AND module_id = ? AND unit_key = ?').run(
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

  async listAiMessages(userId: string, scopeKey: string, limit = 40): Promise<AiChatMessageRecord[]> {
    const rows = sqlite()
      .prepare(
        `SELECT id, scope_key, role, content, actions_json, citations_json, quiz_json, widgets_json, created_at
         FROM ai_messages
         WHERE user_id = ? AND scope_key = ?
         ORDER BY created_at DESC
         LIMIT ?`
      )
      .all(userId, scopeKey, limit) as Array<{
        id: string;
        scope_key: string;
        role: 'user' | 'assistant';
        content: string;
        actions_json: string;
        citations_json: string;
        quiz_json: string | null;
        widgets_json: string | null;
        created_at: number;
      }>;

    return rows
      .reverse()
      .map((r) => ({
        id: r.id,
        scopeKey: r.scope_key,
        role: r.role,
        content: r.content,
        actions: safeParseJson<AiModelAction[]>(r.actions_json, []),
        citations: safeParseJson<AiCitation[]>(r.citations_json, []),
        quiz: safeParseJson<AiQuizPayload | null>(r.quiz_json, null),
        sportsWidgets: safeParseJson<AiSportsWidget[]>(r.widgets_json || '[]', []),
        createdAt: r.created_at,
      }));
  }

  async getAiMessageById(userId: string, id: string): Promise<AiChatMessageRecord | undefined> {
    const r = sqlite()
      .prepare(
        `SELECT id, scope_key, role, content, actions_json, citations_json, quiz_json, widgets_json, created_at
         FROM ai_messages
         WHERE user_id = ? AND id = ?
         LIMIT 1`
      )
      .get(userId, id) as
      | {
          id: string;
          scope_key: string;
          role: 'user' | 'assistant';
          content: string;
          actions_json: string;
          citations_json: string;
          quiz_json: string | null;
          widgets_json: string | null;
          created_at: number;
        }
      | undefined;

    if (!r) return undefined;
    return {
      id: r.id,
      scopeKey: r.scope_key,
      role: r.role,
      content: r.content,
      actions: safeParseJson<AiModelAction[]>(r.actions_json, []),
      citations: safeParseJson<AiCitation[]>(r.citations_json, []),
      quiz: safeParseJson<AiQuizPayload | null>(r.quiz_json, null),
      sportsWidgets: safeParseJson<AiSportsWidget[]>(r.widgets_json || '[]', []),
      createdAt: r.created_at,
    };
  }

  async saveAiMessage(userId: string, msg: Omit<AiChatMessageRecord, 'id' | 'createdAt'>): Promise<AiChatMessageRecord> {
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
      createdAt,
    };
  }

  async updateAiMessageQuiz(userId: string, id: string, quiz: AiQuizPayload): Promise<AiChatMessageRecord | undefined> {
    sqlite().prepare(`UPDATE ai_messages SET quiz_json = ? WHERE user_id = ? AND id = ?`).run(
      JSON.stringify(quiz),
      userId,
      id
    );
    return this.getAiMessageById(userId, id);
  }

  async clearAiMessages(userId: string, scopeKey: string): Promise<void> {
    sqlite().prepare('DELETE FROM ai_messages WHERE user_id = ? AND scope_key = ?').run(userId, scopeKey);
  }

  async listAiMemories(userId: string, limit = 25): Promise<AiMemoryRecord[]> {
    const rows = sqlite()
      .prepare(
        `SELECT id, category, fact, updated_at
         FROM ai_memory
         WHERE user_id = ?
         ORDER BY updated_at DESC
         LIMIT ?`
      )
      .all(userId, limit) as Array<{
        id: string;
        category: string;
        fact: string;
        updated_at: number;
      }>;

    return rows.map((r) => ({
      id: r.id,
      category: r.category,
      fact: r.fact,
      updatedAt: r.updated_at,
    }));
  }

  async upsertAiMemory(userId: string, category: string, fact: string): Promise<AiMemoryRecord> {
    const database = sqlite();
    let cleanCategory = category.trim().toLowerCase().slice(0, 32) || 'profile';
    if (['user_name', 'student_name', 'full_name', 'first_name'].includes(cleanCategory)) {
      cleanCategory = 'name';
    } else if (['preferred_name', 'nick', 'call_me', 'alias'].includes(cleanCategory)) {
      cleanCategory = 'nickname';
    }

    const cleanFact = fact.trim().replace(/\s+/g, ' ').slice(0, 280);
    const now = Date.now();
    const SINGLETON_CATEGORIES = new Set(['name', 'nickname', 'year', 'level', 'program', 'school', 'exam']);

    if (SINGLETON_CATEGORIES.has(cleanCategory)) {
      const existingRows = database
        .prepare('SELECT id FROM ai_memory WHERE user_id = ? AND LOWER(category) = ? ORDER BY updated_at DESC')
        .all(userId, cleanCategory) as Array<{ id: string }>;

      if (cleanCategory === 'name') {
        database.prepare(
          "DELETE FROM ai_memory WHERE user_id = ? AND LOWER(category) IN ('profile', 'identity') AND (LOWER(fact) LIKE 'name:%' OR LOWER(fact) LIKE 'student name%' OR LOWER(fact) LIKE 'user name%')"
        ).run(userId);
      } else if (cleanCategory === 'nickname') {
        database.prepare(
          "DELETE FROM ai_memory WHERE user_id = ? AND LOWER(category) IN ('profile', 'identity') AND (LOWER(fact) LIKE 'nickname:%' OR LOWER(fact) LIKE 'preferred nickname%' OR LOWER(fact) LIKE 'prefers to be called%')"
        ).run(userId);
      }

      if (existingRows.length > 0) {
        const keepId = existingRows[0].id;
        database.prepare('UPDATE ai_memory SET category = ?, fact = ?, updated_at = ? WHERE user_id = ? AND id = ?').run(
          cleanCategory,
          cleanFact,
          now,
          userId,
          keepId
        );
        if (existingRows.length > 1) {
          for (const extra of existingRows.slice(1)) {
            database.prepare('DELETE FROM ai_memory WHERE user_id = ? AND id = ?').run(userId, extra.id);
          }
        }
        return { id: keepId, category: cleanCategory, fact: cleanFact, updatedAt: now };
      }
    }

    const existing = database
      .prepare('SELECT id, category, fact FROM ai_memory WHERE user_id = ? AND LOWER(fact) = LOWER(?) LIMIT 1')
      .get(userId, cleanFact) as { id: string; category: string; fact: string } | undefined;

    if (existing) {
      database.prepare('UPDATE ai_memory SET category = ?, fact = ?, updated_at = ? WHERE user_id = ? AND id = ?').run(
        cleanCategory,
        cleanFact,
        now,
        userId,
        existing.id
      );
      return { id: existing.id, category: cleanCategory, fact: cleanFact, updatedAt: now };
    }

    const id = randomUUID();
    database.prepare('INSERT INTO ai_memory (id, user_id, category, fact, updated_at) VALUES (?, ?, ?, ?, ?)').run(
      id,
      userId,
      cleanCategory,
      cleanFact,
      now
    );
    return { id, category: cleanCategory, fact: cleanFact, updatedAt: now };
  }

  async deleteAiMemory(userId: string, id: string): Promise<void> {
    sqlite().prepare('DELETE FROM ai_memory WHERE user_id = ? AND id = ?').run(userId, id);
  }

  async clearAiMemories(userId: string): Promise<void> {
    sqlite().prepare('DELETE FROM ai_memory WHERE user_id = ?').run(userId);
  }

  async listTestResults(userId: string, limit = 30): Promise<TestResultRecord[]> {
    const rows = sqlite()
      .prepare(
        `SELECT * FROM test_results
         WHERE user_id = ?
         ORDER BY updated_at DESC
         LIMIT ?`
      )
      .all(userId, limit) as any[];

    return rows.map(mapTestResultRow);
  }

  async getTestResultByKey(userId: string, testKey: string): Promise<TestResultRecord | undefined> {
    const row = sqlite()
      .prepare('SELECT * FROM test_results WHERE user_id = ? AND test_key = ? LIMIT 1')
      .get(userId, testKey) as any;
    return row ? mapTestResultRow(row) : undefined;
  }

  async upsertTestResult(userId: string, input: UpsertTestResultInput): Promise<TestResultRecord> {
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
    return saved!;
  }

  async deleteTestResult(userId: string, id: string): Promise<void> {
    sqlite().prepare('DELETE FROM test_results WHERE user_id = ? AND id = ?').run(userId, id);
  }
}

export class MemoryStorage implements IStorage {
  private prefs = new Map<string, UserPreferences>();
  private progress = new Map<string, Map<string, ModuleProgressMap>>();
  private notes = new Map<string, Map<string, Record<string, string>>>();
  private messages = new Map<string, AiChatMessageRecord[]>();
  private memories = new Map<string, AiMemoryRecord[]>();
  private tests = new Map<string, TestResultRecord[]>();

  async getUserPreferences(userId: string): Promise<UserPreferences | undefined> {
    const cur = this.prefs.get(userId);
    if (cur) return cur;
    return this.updateUserPreferences(userId, {
      theme: 'default',
      fontFamily: 'sans',
      soundEnabled: 1,
      preferredLanguage: 'en',
    });
  }

  async updateUserPreferences(userId: string, prefs: Partial<InsertUserPreferences>): Promise<UserPreferences> {
    const cur = this.prefs.get(userId);
    const next: UserPreferences = {
      id: userId,
      theme: prefs.theme ?? cur?.theme ?? 'default',
      fontFamily: prefs.fontFamily ?? cur?.fontFamily ?? 'sans',
      soundEnabled: prefs.soundEnabled ?? cur?.soundEnabled ?? 1,
      preferredLanguage: prefs.preferredLanguage ?? cur?.preferredLanguage ?? 'en',
      updatedAt: new Date(),
    };
    this.prefs.set(userId, next);
    return next;
  }

  async getModuleProgress(userId: string, moduleId: string): Promise<ModuleProgressMap> {
    return { ...(this.progress.get(userId)?.get(moduleId) || {}) };
  }

  async setModuleProgressEntries(userId: string, moduleId: string, entries: Record<string, unknown>): Promise<void> {
    let byMod = this.progress.get(userId);
    if (!byMod) {
      byMod = new Map();
      this.progress.set(userId, byMod);
    }
    const cur = { ...(byMod.get(moduleId) || {}) };
    for (const [k, v] of Object.entries(entries)) {
      if (v === undefined) delete cur[k];
      else cur[k] = v;
    }
    byMod.set(moduleId, cur);
  }

  async deleteModuleProgress(userId: string, moduleId: string): Promise<void> {
    this.progress.get(userId)?.delete(moduleId);
  }

  async getAllModuleSummaries(userId: string): Promise<Record<string, ModuleSummaryRecord>> {
    const out: Record<string, ModuleSummaryRecord> = {};
    const byMod = this.progress.get(userId);
    if (!byMod) return out;
    byMod.forEach((data, moduleId) => {
      out[moduleId] = {
        moduleId,
        stats: (data.stats as any) || {},
        memory: (data.memory as any) || {},
        best: (data.best as any) || {},
        updatedAt: Date.now(),
      };
    });
    return out;
  }

  async getModuleNotes(userId: string, moduleId: string): Promise<Record<string, string>> {
    return { ...(this.notes.get(userId)?.get(moduleId) || {}) };
  }

  async saveStructureNote(userId: string, moduleId: string, unitKey: string, note: string): Promise<void> {
    let byMod = this.notes.get(userId);
    if (!byMod) {
      byMod = new Map();
      this.notes.set(userId, byMod);
    }
    const cur = { ...(byMod.get(moduleId) || {}) };
    const trimmed = note.trim();
    if (!trimmed) delete cur[unitKey];
    else cur[unitKey] = trimmed;
    byMod.set(moduleId, cur);
  }

  async listAiMessages(userId: string, scopeKey: string, limit = 40): Promise<AiChatMessageRecord[]> {
    const list = (this.messages.get(userId) || []).filter((m) => m.scopeKey === scopeKey);
    return list.slice(-limit);
  }

  async getAiMessageById(userId: string, id: string): Promise<AiChatMessageRecord | undefined> {
    return (this.messages.get(userId) || []).find((m) => m.id === id);
  }

  async saveAiMessage(userId: string, msg: Omit<AiChatMessageRecord, 'id' | 'createdAt'>): Promise<AiChatMessageRecord> {
    const rec: AiChatMessageRecord = {
      id: randomUUID(),
      scopeKey: msg.scopeKey,
      role: msg.role,
      content: msg.content,
      actions: msg.actions || [],
      citations: msg.citations || [],
      quiz: msg.quiz || null,
      sportsWidgets: msg.sportsWidgets || [],
      createdAt: Date.now(),
    };
    const list = this.messages.get(userId) || [];
    list.push(rec);
    this.messages.set(userId, list);
    return rec;
  }

  async updateAiMessageQuiz(userId: string, id: string, quiz: AiQuizPayload): Promise<AiChatMessageRecord | undefined> {
    const list = this.messages.get(userId) || [];
    const found = list.find((m) => m.id === id);
    if (!found) return undefined;
    found.quiz = quiz;
    return found;
  }

  async clearAiMessages(userId: string, scopeKey: string): Promise<void> {
    const list = (this.messages.get(userId) || []).filter((m) => m.scopeKey !== scopeKey);
    this.messages.set(userId, list);
  }

  async listAiMemories(userId: string, limit = 25): Promise<AiMemoryRecord[]> {
    return [...(this.memories.get(userId) || [])]
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, limit);
  }

  async upsertAiMemory(userId: string, category: string, fact: string): Promise<AiMemoryRecord> {
    const cleanCategory = category.trim().toLowerCase().slice(0, 32) || 'profile';
    const cleanFact = fact.trim().replace(/\s+/g, ' ').slice(0, 280);
    const now = Date.now();
    const list = this.memories.get(userId) || [];
    const SINGLETON = new Set(['name', 'nickname', 'year', 'level', 'program', 'school', 'exam']);
    const existing = list.find((m) =>
      SINGLETON.has(cleanCategory)
        ? m.category.toLowerCase() === cleanCategory
        : m.fact.toLowerCase() === cleanFact.toLowerCase()
    );
    if (existing) {
      existing.category = cleanCategory;
      existing.fact = cleanFact;
      existing.updatedAt = now;
      return existing;
    }
    const created: AiMemoryRecord = { id: randomUUID(), category: cleanCategory, fact: cleanFact, updatedAt: now };
    list.push(created);
    this.memories.set(userId, list);
    return created;
  }

  async deleteAiMemory(userId: string, id: string): Promise<void> {
    this.memories.set(userId, (this.memories.get(userId) || []).filter((m) => m.id !== id));
  }

  async clearAiMemories(userId: string): Promise<void> {
    this.memories.delete(userId);
  }

  async listTestResults(userId: string, limit = 30): Promise<TestResultRecord[]> {
    return [...(this.tests.get(userId) || [])]
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, limit);
  }

  async getTestResultByKey(userId: string, testKey: string): Promise<TestResultRecord | undefined> {
    return (this.tests.get(userId) || []).find((t) => t.testKey === testKey);
  }

  async upsertTestResult(userId: string, input: UpsertTestResultInput): Promise<TestResultRecord> {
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
    const created: TestResultRecord = {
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
      updatedAt: now,
    };
    list.push(created);
    this.tests.set(userId, list);
    return created;
  }

  async deleteTestResult(userId: string, id: string): Promise<void> {
    this.tests.set(userId, (this.tests.get(userId) || []).filter((t) => t.id !== id));
  }
}

export const storage: IStorage = db ? new SqliteStorage() : new MemoryStorage();
