import { sql } from "drizzle-orm";
import { pgTable, text, varchar, timestamp, integer } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod";

export const userPreferences = pgTable("user_preferences", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  theme: text("theme").notNull().default("default"), // 'default' | 'glass'
  fontFamily: text("font_family").notNull().default("sans"),
  soundEnabled: integer("sound_enabled").notNull().default(1),
  preferredLanguage: text("preferred_language").notNull().default("en"),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

export const insertUserPreferencesSchema = createInsertSchema(userPreferences).omit({
  id: true,
  updatedAt: true,
});

export type UserPreferences = typeof userPreferences.$inferSelect;
export type InsertUserPreferences = z.infer<typeof insertUserPreferencesSchema>;

export const progressBatchSchema = z.object({
  entries: z.record(z.unknown()),
});

export type ModuleProgressMap = Record<string, unknown>;

export type ModuleSummaryRecord = {
  moduleId: string;
  stats: Record<string, [number, number, number?]>;
  memory: Record<string, number[]>;
  best: Record<string, { score: number; total: number; ms: number }>;
  updatedAt: number;
};

export interface AiModelAction {
  moduleSlug: string;
  moduleTitle: string;
  structureKey?: string;
  structureName?: string;
  reason: string;
  autoExecute: boolean;
}

export interface StudioAiContext {
  route: 'home' | 'study';
  moduleId?: string;
  moduleTitle?: string;
  mode?: 'study' | 'practice' | 'test';
  quizActive?: boolean;
  sectionLabel?: string;
  selectedKey?: string;
  selectedName?: string;
  xray?: boolean;
  peel?: boolean;
  layer?: number;
  weakStructures?: Array<{ key: string; name: string; wrong: number; right: number }>;
}

export interface AiCitation {
  title: string;
  url: string;
  domain?: string;
  siteName?: string;
  snippet?: string;
  faviconUrl?: string;
}

export interface AiSportsTeam {
  name: string;
  shortName: string;
  abbr: string;
  score?: string;
  record?: string;
  logoUrl?: string;
  color?: string;
  winner?: boolean;
}

export interface AiSportsGame {
  id: string;
  statusState: 'live' | 'pre' | 'post';
  statusText: string;
  dateIso?: string;
  venue?: string;
  broadcast?: string;
  away: AiSportsTeam;
  home: AiSportsTeam;
  note?: string;
}

export interface AiSportsTable {
  title: string;
  columns: string[];
  rows: string[][];
}

export interface AiSportsWidget {
  id: string;
  league: string;
  title: string;
  subtitle?: string;
  sourceDomain?: string;
  sourceUrl?: string;
  games?: AiSportsGame[];
  tables?: AiSportsTable[];
}

export interface AiQuizQuestion {
  id: string;
  type: 'mcq' | 'text';
  question: string;
  options?: string[];
  correctIndex?: number;
  sampleAnswer?: string;
  placeholder?: string;
  explanation?: string;
  moduleSlug?: string;
  structureKey?: string;
  structureName?: string;
}

export interface AiQuizQuestionResult {
  questionId: string;
  status: 'correct' | 'partial' | 'incorrect' | 'unreached';
  score: number;
  userAnswerDisplay: string;
  correctAnswerDisplay: string;
  feedback: string;
  explanation: string;
}

export interface AiQuizSubmission {
  submittedAt: number;
  answers: Record<string, { selectedIndex?: number; text?: string }>;
  score: number;
  maxScore: number;
  percentage: number;
  summary: string;
  exitedEarly?: boolean;
  offlineNotice?: string;
  results: AiQuizQuestionResult[];
}

export interface AiQuizPayload {
  id: string;
  title: string;
  topic?: string;
  questions: AiQuizQuestion[];
  submission?: AiQuizSubmission;
}

export interface AiChatMessageRecord {
  id: string;
  scopeKey: string;
  role: 'user' | 'assistant';
  content: string;
  actions: AiModelAction[];
  citations?: AiCitation[];
  quiz?: AiQuizPayload | null;
  sportsWidgets?: AiSportsWidget[];
  createdAt: number;
}

export interface AiMemoryRecord {
  id: string;
  category: string;
  fact: string;
  updatedAt: number;
}

export interface TestResultDetailItem {
  id: string;
  question: string;
  userAnswer: string;
  correctAnswer: string;
  status: 'correct' | 'partial' | 'incorrect' | 'unreached';
  feedback?: string;
  explanation?: string;
  moduleSlug?: string;
  structureKey?: string;
}

export interface TestResultRecord {
  id: string;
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
  attempts: number;
  summary: string;
  details: TestResultDetailItem[];
  createdAt: number;
  updatedAt: number;
}
