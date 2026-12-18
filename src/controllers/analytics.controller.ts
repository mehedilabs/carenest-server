import type { NextFunction, Request, Response } from "express";
import type { AnalyticsService } from "../services/analytics.service.js";
import { sendError, sendSuccess } from "../utils/api-response.js";

export function createAnalyticsController(service: AnalyticsService) {
  return {
    getOperatorAnalytics: async (
      req: Request,
      res: Response,
      next: NextFunction,
    ): Promise<void> => {
      try {
        const doctorId = req.user?.id;
        if (!doctorId) {
          sendError(res, "Unauthorized: authentication required", 401);
          return;
        }
        const analytics = await service.getOperatorAnalytics(doctorId);
        sendSuccess(
          res,
          "Operator analytics retrieved successfully",
          { analytics },
        );
      } catch (error) {
        next(error);
      }
    },
  };
}
