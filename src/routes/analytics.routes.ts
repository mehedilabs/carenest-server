import { Router, type RequestHandler } from "express";
import { createAnalyticsController } from "../controllers/analytics.controller.js";
import {
  requireAuth,
  requireRole,
  requireVerifiedOperator,
} from "../middlewares/auth.js";
import {
  analyticsService,
  type AnalyticsService,
} from "../services/analytics.service.js";

export interface AnalyticsRoutesOptions {
  authMiddleware?: RequestHandler;
  service?: AnalyticsService;
}

export function createAnalyticsRoutes(options: AnalyticsRoutesOptions = {}) {
  const router = Router();
  const authMiddleware = options.authMiddleware ?? requireAuth;
  const service = options.service ?? analyticsService;
  const controller = createAnalyticsController(service);

  router.get(
    "/operator",
    authMiddleware,
    requireRole("OPERATOR"),
    requireVerifiedOperator,
    controller.getOperatorAnalytics,
  );

  return router;
}

export default createAnalyticsRoutes();
