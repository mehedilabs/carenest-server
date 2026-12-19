import type { NextFunction, Request, Response } from "express";
import { z } from "zod";

import {
  type AiAssistantService,
  aiAssistantService,
} from "../services/ai-assistant.service.js";
import { sendError, sendSuccess } from "../utils/api-response.js";

const messageSchema = z.object({
  role: z.enum(["user", "assistant"]),
  content: z.string().trim().min(1).max(2000),
});

export const aiAssistantChatSchema = z.object({
  message: z.string().trim().min(1).max(2000),
  history: z.array(messageSchema).max(8).optional(),
});

export function createAiAssistantController(
  service: AiAssistantService = aiAssistantService,
) {
  return {
    chat: async (
      req: Request,
      res: Response,
      next: NextFunction,
    ): Promise<void> => {
      try {
        const parsed = aiAssistantChatSchema.safeParse(req.body);
        if (!parsed.success) {
          sendError(
            res,
            "Validation failed",
            400,
            parsed.error.issues.map((issue) => ({
              field: issue.path.join("."),
              message: issue.message,
            })),
          );
          return;
        }

        if (!req.user) {
          sendError(res, "Unauthorized", 401);
          return;
        }

        const input =
          parsed.data.history === undefined
            ? { message: parsed.data.message }
            : {
                message: parsed.data.message,
                history: parsed.data.history,
              };
        const result = await service.chat(req.user.id, input);
        sendSuccess(res, "AI assistant response generated", result);
      } catch (error) {
        next(error);
      }
    },
  };
}
