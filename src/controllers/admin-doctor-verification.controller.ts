import type { NextFunction, Request, Response } from "express";
import { z } from "zod";
import { OPERATOR_APPLICATION_STATUSES } from "../models/operator-application.model.js";
import type { AdminDoctorVerificationService } from "../services/admin-doctor-verification.service.js";
import { sendError, sendSuccess } from "../utils/api-response.js";

export const listDoctorApplicationsQuerySchema = z.object({
  status: z.enum(OPERATOR_APPLICATION_STATUSES).optional(),
});

export const rejectDoctorApplicationBodySchema = z.object({
  reason: z
    .string()
    .trim()
    .max(500, "Rejection reason must be 500 characters or fewer")
    .optional(),
});

export function createAdminDoctorVerificationController(
  service: AdminDoctorVerificationService,
) {
  return {
    listApplications: async (
      req: Request,
      res: Response,
      next: NextFunction,
    ): Promise<void> => {
      try {
        const parsedQuery = listDoctorApplicationsQuerySchema.safeParse(
          req.query,
        );

        if (!parsedQuery.success) {
          sendError(
            res,
            "Invalid status filter",
            400,
            parsedQuery.error.issues.map((issue) => ({
              field: issue.path.join(".") || "status",
              message: issue.message,
            })),
          );
          return;
        }

        const applications = await service.listDoctorApplications(
          parsedQuery.data.status,
        );

        sendSuccess(res, "Doctor applications retrieved successfully", {
          applications,
        });
      } catch (error) {
        next(error);
      }
    },

    approveApplication: async (
      req: Request,
      res: Response,
      next: NextFunction,
    ): Promise<void> => {
      try {
        const adminId = req.user?.id;
        if (!adminId) {
          sendError(res, "Unauthorized: authentication required", 401);
          return;
        }

        const applicationId = String(req.params.applicationId ?? "");
        const application = await service.approveDoctorApplication(
          applicationId,
          adminId,
        );

        sendSuccess(res, "Doctor application approved successfully", {
          application,
        });
      } catch (error) {
        next(error);
      }
    },

    rejectApplication: async (
      req: Request,
      res: Response,
      next: NextFunction,
    ): Promise<void> => {
      try {
        const adminId = req.user?.id;
        if (!adminId) {
          sendError(res, "Unauthorized: authentication required", 401);
          return;
        }

        const applicationId = String(req.params.applicationId ?? "");
        const body = req.body as { reason?: string } | undefined;

        const application = await service.rejectDoctorApplication(
          applicationId,
          adminId,
          body?.reason,
        );

        sendSuccess(res, "Doctor application rejected successfully", {
          application,
        });
      } catch (error) {
        next(error);
      }
    },
  };
}
