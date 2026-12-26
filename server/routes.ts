import type { Express } from "express";
import { createServer, type Server } from "http";
import { storage } from "./storage";
import { checkInternetAccess } from "./services/connectivity";
import {
  GeminiServiceError,
  getGeminiStatus,
  gradeKoraQuiz,
  runKoraAiChat,
  runKoraAiChatStream,
  sanitizeMessageForClient,
} from "./services/geminiService";
import { insertUserPreferencesSchema, progressBatchSchema } from "../shared/schema";
import { z } from "zod";

const updatePreferencesSchema = insertUserPreferencesSchema.partial();

const testResultSubmitSchema = z.object({
  testKey: z.string().min(1).max(120),
  source: z.enum(["3d_test", "ai_quiz"]),
  moduleId: z.string().max(60).nullable().optional(),
  moduleTitle: z.string().max(120).nullable().optional(),
  title: z.string().min(1).max(140),
  mode: z.string().min(1).max(64),
  score: z.number().min(0),
  total: z.number().int().min(1),
  percentage: z.number().int().min(0).max(100),
  durationMs: z.number().min(0).default(0),
  bestStreak: z.number().int().min(0).default(0),
  summary: z.string().max(400).default(""),
  details: z
    .array(
      z.object({
        id: z.string().max(80),
        question: z.string().max(500),
        userAnswer: z.string().max(500),
        correctAnswer: z.string().max(500),
        status: z.enum(["correct", "partial", "incorrect", "unreached"]),
        feedback: z.string().max(500).optional(),
        explanation: z.string().max(1500).optional(),
        moduleSlug: z.string().max(60).optional(),
        structureKey: z.string().max(120).optional(),
      })
    )
    .max(120)
    .default([]),
});

const quizSubmitSchema = z.object({
  messageId: z.string().min(1).max(80),
  exitedEarly: z.boolean().optional(),
  answers: z.record(
    z.object({
      selectedIndex: z.number().int().min(0).max(10).optional(),
      text: z.string().max(4000).optional(),
    })
  ),
});

const aiChatRequestSchema = z.object({
  scopeKey: z.string().min(1).max(80),
  message: z.string().trim().min(1).max(4000),
  studioContext: z
    .object({
      route: z.enum(["home", "study"]),
      moduleId: z.string().optional(),
      moduleTitle: z.string().optional(),
      mode: z.enum(["study", "practice", "test"]).optional(),
      quizActive: z.boolean().optional(),
      sectionLabel: z.string().optional(),
      selectedKey: z.string().optional(),
      selectedName: z.string().optional(),
      xray: z.boolean().optional(),
      peel: z.boolean().optional(),
      layer: z.number().optional(),
      weakStructures: z
        .array(
          z.object({
            key: z.string(),
            name: z.string(),
            wrong: z.number(),
            right: z.number(),
          })
        )
        .optional(),
    })
    .default({ route: "home" }),
  clientHistory: z
    .array(
      z.object({
        role: z.enum(["user", "assistant"]),
        content: z.string().max(12000),
      })
    )
    .max(24)
    .optional(),
});

export async function registerRoutes(app: Express): Promise<Server> {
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
        offlineFeaturesReady: true,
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
      if (error instanceof z.ZodError) {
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
      if (error instanceof z.ZodError) {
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

  /* ---------------- Test Results Routes (Individual per-user, deduplicated by testKey) ---------------- */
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
      if (error instanceof z.ZodError) {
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

  /* ---------------- Gemini Context-Aware AI Routes ---------------- */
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
      if (error instanceof z.ZodError) {
        return res.status(400).json({ error: "Invalid chat payload", details: error.errors });
      }
      if (error instanceof GeminiServiceError) {
        return res.status(error.statusCode).json({ error: error.message, code: error.code, ...(error.meta || {}) });
      }
      console.error("AI chat error:", error);
      res.status(500).json({ error: "Failed to process AI request" });
    }
  });

  app.post("/api/ai/chat/stream", async (req, res) => {
    let parsed: z.infer<typeof aiChatRequestSchema>;
    try {
      parsed = aiChatRequestSchema.parse(req.body);
    } catch (error) {
      if (error instanceof z.ZodError) {
        return res.status(400).json({ error: "Invalid chat payload", details: error.errors });
      }
      return res.status(400).json({ error: "Invalid chat payload" });
    }

    res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("Connection", "keep-alive");
    res.flushHeaders?.();

    const sendEvent = (payload: unknown) => {
      if (!res.writableEnded) {
        res.write(`data: ${JSON.stringify(payload)}\n\n`);
      }
    };

    try {
      await runKoraAiChatStream({ ...parsed, userId: req.koraUserId }, sendEvent);
    } catch (error) {
      if (error instanceof GeminiServiceError) {
        sendEvent({ type: "error", error: error.message, code: error.code, ...(error.meta || {}) });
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
      if (error instanceof z.ZodError) {
        return res.status(400).json({ error: "Invalid quiz answers payload", details: error.errors });
      }
      if (error instanceof GeminiServiceError) {
        return res.status(error.statusCode).json({ error: error.message, code: error.code, ...(error.meta || {}) });
      }
      console.error("Quiz submit error:", error);
      res.status(500).json({ error: "Failed to grade quiz" });
    }
  });

  const httpServer = createServer(app);
  return httpServer;
}
