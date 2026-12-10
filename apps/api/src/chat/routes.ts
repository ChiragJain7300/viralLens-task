import { Router } from "express";
import type Database from "better-sqlite3";
import { z } from "zod";
import { requireUser } from "../auth/middleware.js";
import type { EmbeddingProvider } from "../providers/embeddings.js";
import type { LLMProvider } from "../providers/llm.js";
import {
  askQuestion,
  ChatError,
  deleteConversation,
  getConversationWithMessages,
  listConversations,
} from "./service.js";

const chatBodySchema = z.object({
  question: z
    .string()
    .trim()
    .min(1, "Please enter a question.")
    .max(2000, "Question is too long (max 2000 characters)."),
  conversationId: z.string().uuid().optional(),
});

export function createChatRouter(
  db: Database.Database,
  embeddingProvider: EmbeddingProvider,
  llmProvider: LLMProvider,
): Router {
  const router = Router();
  router.use(requireUser(db));

  router.post("/", async (req, res) => {
    const parsed = chatBodySchema.safeParse(req.body);
    if (!parsed.success) {
      res
        .status(400)
        .json({ error: parsed.error.issues[0]?.message ?? "Invalid request." });
      return;
    }

    try {
      const result = await askQuestion(db, embeddingProvider, llmProvider, {
        userId: req.userId!,
        question: parsed.data.question,
        conversationId: parsed.data.conversationId,
      });
      res.status(200).json(result);
    } catch (err) {
      if (err instanceof ChatError) {
        res.status(err.status).json({ error: err.message });
        return;
      }
      throw err;
    }
  });

  router.get("/conversations", (req, res) => {
    const conversations = listConversations(db, req.userId!);
    res.status(200).json({ conversations });
  });

  router.get("/conversations/:id", (req, res) => {
    const data = getConversationWithMessages(
      db,
      req.userId!,
      String(req.params.id),
    );
    if (!data) {
      res.status(404).json({ error: "Conversation not found." });
      return;
    }
    res.status(200).json(data);
  });

  router.delete("/conversations/:id", (req, res) => {
    const deleted = deleteConversation(
      db,
      req.userId!,
      String(req.params.id),
    );
    if (!deleted) {
      res.status(404).json({ error: "Conversation not found." });
      return;
    }
    res.status(200).json({ ok: true });
  });

  return router;
}
