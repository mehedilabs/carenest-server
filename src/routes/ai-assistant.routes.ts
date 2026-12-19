import { Router } from "express";

import { createAiAssistantController } from "../controllers/ai-assistant.controller.js";
import { requireAuth, requireRole } from "../middlewares/auth.js";
import { aiAssistantService } from "../services/ai-assistant.service.js";

export function createAiAssistantRoutes() {
  const router = Router();
  const controller = createAiAssistantController(aiAssistantService);
  const requests = new Map<string, { count: number; resetAt: number }>();

  router.post(
    "/chat",
    requireAuth,
    requireRole("USER"),
    (req, res, next) => {
      const now = Date.now();
      const key = req.user?.id ?? "unknown";
      const current = requests.get(key);
      if (!current || current.resetAt <= now) {
        requests.set(key, { count: 1, resetAt: now + 60_000 });
        next();
        return;
      }
      if (current.count >= 10) {
        res.setHeader("Retry-After", String(Math.ceil((current.resetAt - now) / 1000)));
        res.status(429).json({
          success: false,
          message: "Too many AI requests. Please wait and try again.",
          code: "AI_RATE_LIMITED",
        });
        return;
      }
      current.count += 1;
      next();
    },
    controller.chat,
  );

  return router;
}

export default createAiAssistantRoutes();
