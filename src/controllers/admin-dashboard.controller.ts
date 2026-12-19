import type { NextFunction, Request, Response } from "express";
import { z } from "zod";
import { APPOINTMENT_STATUSES } from "../models/appointment.model.js";
import { PAYMENT_STATUSES } from "../models/payment.model.js";
import {
  ADMIN_ACCOUNT_STATUSES,
  type AdminDashboardService,
} from "../services/admin-dashboard.service.js";
import { USER_ROLES } from "../types/auth.js";
import { sendError, sendSuccess } from "../utils/api-response.js";

const optionalQueryString = (maxLength: number) =>
  z.preprocess(
    (value) => {
      if (typeof value !== "string") {
        return value;
      }
      const trimmed = value.trim();
      return trimmed.length > 0 ? trimmed : undefined;
    },
    z.string().max(maxLength).optional(),
  );

const pageQuery = z.preprocess(
  (value) => (value === undefined || value === "" ? 1 : Number(value)),
  z.number().int().min(1).default(1),
);

const limitQuery = z.preprocess(
  (value) => (value === undefined || value === "" ? 20 : Number(value)),
  z.number().int().min(1).max(50).default(20),
);

export const listAdminUsersQuerySchema = z.object({
  search: optionalQueryString(120),
  role: z.preprocess(
    (value) => {
      if (typeof value !== "string") {
        return value;
      }
      const trimmed = value.trim().toUpperCase();
      return trimmed.length > 0 ? trimmed : undefined;
    },
    z.enum(USER_ROLES).optional(),
  ),
  accountStatus: z.preprocess(
    (value) => {
      if (typeof value !== "string") {
        return value;
      }
      const trimmed = value.trim().toUpperCase();
      return trimmed.length > 0 ? trimmed : undefined;
    },
    z.enum(ADMIN_ACCOUNT_STATUSES).optional(),
  ),
  page: pageQuery,
  limit: limitQuery,
});

export const listAdminTransactionsQuerySchema = z.object({
  search: optionalQueryString(120),
  status: z.preprocess(
    (value) => {
      if (typeof value !== "string") {
        return value;
      }
      const trimmed = value.trim().toUpperCase();
      return trimmed.length > 0 ? trimmed : undefined;
    },
    z.enum(PAYMENT_STATUSES).optional(),
  ),
  page: pageQuery,
  limit: limitQuery,
});

export const listAdminAppointmentsQuerySchema = z.object({
  search: optionalQueryString(120),
  status: z.preprocess(
    (value) => {
      if (typeof value !== "string") {
        return value;
      }
      const trimmed = value.trim().toUpperCase();
      return trimmed.length > 0 ? trimmed : undefined;
    },
    z.enum(APPOINTMENT_STATUSES).optional(),
  ),
  page: pageQuery,
  limit: limitQuery,
});

export const updateAdminUserRoleBodySchema = z
  .object({
    role: z.enum(USER_ROLES),
  })
  .strict();

export const setAdminDoctorVerificationBodySchema = z
  .object({
    operatorVerified: z.boolean(),
  })
  .strict();

export const setAdminUserSuspensionBodySchema = z
  .object({
    suspended: z.boolean(),
  })
  .strict();

export function createAdminDashboardController(
  service: AdminDashboardService,
) {
  return {
    getOverview: async (
      _req: Request,
      res: Response,
      next: NextFunction,
    ): Promise<void> => {
      try {
        const overview = await service.getOverview();
        sendSuccess(res, "Admin overview analytics retrieved successfully", {
          overview,
        });
      } catch (error) {
        next(error);
      }
    },

    listAppointments: async (
      req: Request,
      res: Response,
      next: NextFunction,
    ): Promise<void> => {
      try {
        const parsedQuery = listAdminAppointmentsQuerySchema.safeParse(
          req.query,
        );

        if (!parsedQuery.success) {
          sendError(
            res,
            "Invalid appointment query parameters",
            400,
            parsedQuery.error.issues.map((issue) => ({
              field: issue.path.join(".") || "query",
              message: issue.message,
            })),
          );
          return;
        }

        const result = await service.listAppointments(parsedQuery.data);
        sendSuccess(res, "Appointments retrieved successfully", result);
      } catch (error) {
        next(error);
      }
    },

    listUsers: async (
      req: Request,
      res: Response,
      next: NextFunction,
    ): Promise<void> => {
      try {
        const parsedQuery = listAdminUsersQuerySchema.safeParse(req.query);

        if (!parsedQuery.success) {
          sendError(
            res,
            "Invalid user query parameters",
            400,
            parsedQuery.error.issues.map((issue) => ({
              field: issue.path.join(".") || "query",
              message: issue.message,
            })),
          );
          return;
        }

        const result = await service.listUsers(parsedQuery.data);
        sendSuccess(res, "Users retrieved successfully", result);
      } catch (error) {
        next(error);
      }
    },

    updateUserRole: async (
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

        const parsedBody = updateAdminUserRoleBodySchema.safeParse(req.body);
        if (!parsedBody.success) {
          sendError(
            res,
            "Invalid role update payload",
            400,
            parsedBody.error.issues.map((issue) => ({
              field: issue.path.join(".") || "role",
              message: issue.message,
            })),
          );
          return;
        }

        const user = await service.updateUserRole(
          String(req.params.userId ?? ""),
          parsedBody.data.role,
          adminId,
        );

        sendSuccess(res, "User role updated successfully", { user });
      } catch (error) {
        next(error);
      }
    },

    setDoctorVerification: async (
      req: Request,
      res: Response,
      next: NextFunction,
    ): Promise<void> => {
      try {
        const parsedBody = setAdminDoctorVerificationBodySchema.safeParse(
          req.body,
        );
        if (!parsedBody.success) {
          sendError(
            res,
            "Invalid verification update payload",
            400,
            parsedBody.error.issues.map((issue) => ({
              field: issue.path.join(".") || "operatorVerified",
              message: issue.message,
            })),
          );
          return;
        }

        const user = await service.setDoctorVerification(
          String(req.params.userId ?? ""),
          parsedBody.data.operatorVerified,
        );

        sendSuccess(res, "Doctor verification updated successfully", { user });
      } catch (error) {
        next(error);
      }
    },

    setUserSuspension: async (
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

        const parsedBody = setAdminUserSuspensionBodySchema.safeParse(
          req.body,
        );
        if (!parsedBody.success) {
          sendError(
            res,
            "Invalid suspension update payload",
            400,
            parsedBody.error.issues.map((issue) => ({
              field: issue.path.join(".") || "suspended",
              message: issue.message,
            })),
          );
          return;
        }

        const user = await service.setUserSuspension(
          String(req.params.userId ?? ""),
          parsedBody.data.suspended,
          adminId,
        );

        sendSuccess(
          res,
          parsedBody.data.suspended
            ? "User account suspended successfully"
            : "User account reactivated successfully",
          { user },
        );
      } catch (error) {
        next(error);
      }
    },

    listTransactions: async (
      req: Request,
      res: Response,
      next: NextFunction,
    ): Promise<void> => {
      try {
        const parsedQuery = listAdminTransactionsQuerySchema.safeParse(
          req.query,
        );

        if (!parsedQuery.success) {
          sendError(
            res,
            "Invalid transaction query parameters",
            400,
            parsedQuery.error.issues.map((issue) => ({
              field: issue.path.join(".") || "query",
              message: issue.message,
            })),
          );
          return;
        }

        const result = await service.listTransactions(parsedQuery.data);
        sendSuccess(res, "Transactions retrieved successfully", result);
      } catch (error) {
        next(error);
      }
    },
  };
}
