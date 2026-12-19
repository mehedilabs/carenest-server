import type { NextFunction, Request, Response } from "express";
import { z } from "zod";
import { PAYMENT_STATUSES, type PaymentStatus } from "../models/payment.model.js";
import type { PaymentService } from "../services/payment.service.js";
import { sendError, sendSuccess } from "../utils/api-response.js";

export const createCheckoutBodySchema = z
  .object({
    appointmentId: z.string().trim().min(1, "Appointment ID is required"),
  })
  .strict();

export const listDoctorPaymentsQuerySchema = z.object({
  page: z.preprocess(
    (v) => (v === undefined || v === "" ? 1 : Number(v)),
    z.number().int().min(1).default(1),
  ),
  limit: z.preprocess(
    (v) => (v === undefined || v === "" ? 20 : Number(v)),
    z.number().int().min(1).max(50).default(20),
  ),
  status: z.preprocess(
    (v) =>
      typeof v === "string" && v.trim() ? v.trim().toUpperCase() : undefined,
    z.enum(PAYMENT_STATUSES).optional(),
  ),
});

export function createPaymentController(service: PaymentService) {
  return {
    createCheckoutSession: async (
      req: Request,
      res: Response,
      next: NextFunction,
    ): Promise<void> => {
      try {
        const patientId = req.user?.id;
        if (!patientId) {
          sendError(res, "Unauthorized: authentication required", 401);
          return;
        }

        const { appointmentId } = req.body as { appointmentId: string };
        const result = await service.createCheckoutSession(
          patientId,
          appointmentId,
        );

        sendSuccess(
          res,
          "Stripe Checkout Session created successfully",
          result,
          201,
        );
      } catch (error) {
        next(error);
      }
    },

    listMyPayments: async (
      req: Request,
      res: Response,
      next: NextFunction,
    ): Promise<void> => {
      try {
        const patientId = req.user?.id;
        if (!patientId) {
          sendError(res, "Unauthorized: authentication required", 401);
          return;
        }

        const payments = await service.listMyPayments(patientId);
        sendSuccess(res, "Payments retrieved successfully", { payments });
      } catch (error) {
        next(error);
      }
    },

    listDoctorPayments: async (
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

        const parsed = listDoctorPaymentsQuerySchema.safeParse(req.query);
        if (!parsed.success) {
          sendError(
            res,
            "Invalid query parameters",
            400,
            parsed.error.issues.map((issue) => ({
              field: issue.path.join(".") || "query",
              message: issue.message,
            })),
          );
          return;
        }

        const result = await service.listDoctorPayments(doctorId, {
          page: parsed.data.page,
          limit: parsed.data.limit,
          ...(parsed.data.status
            ? { status: parsed.data.status as PaymentStatus }
            : {}),
        });
        sendSuccess(res, "Doctor payments retrieved successfully", result);
      } catch (error) {
        next(error);
      }
    },

    dismissPayment: async (
      req: Request,
      res: Response,
      next: NextFunction,
    ): Promise<void> => {
      try {
        const patientId = req.user?.id;
        if (!patientId) {
          sendError(res, "Unauthorized: authentication required", 401);
          return;
        }

        const paymentId = String(req.params.paymentId ?? "");
        const payment = await service.dismissPayment(patientId, paymentId);
        sendSuccess(res, "Payment record dismissed successfully", { payment });
      } catch (error) {
        next(error);
      }
    },

    getAppointmentPayment: async (
      req: Request,
      res: Response,
      next: NextFunction,
    ): Promise<void> => {
      try {
        const patientId = req.user?.id;
        if (!patientId) {
          sendError(res, "Unauthorized: authentication required", 401);
          return;
        }

        const appointmentId = String(req.params.appointmentId ?? "");
        const payment = await service.getAppointmentPayment(
          patientId,
          appointmentId,
        );

        sendSuccess(res, "Payment status retrieved successfully", { payment });
      } catch (error) {
        next(error);
      }
    },

    getPaymentResult: async (
      req: Request,
      res: Response,
      next: NextFunction,
    ): Promise<void> => {
      try {
        const patientId = req.user?.id;
        if (!patientId) {
          sendError(res, "Unauthorized: authentication required", 401);
          return;
        }

        const appointmentId = String(req.params.appointmentId ?? "");
        const result = await service.getPaymentResult(
          patientId,
          appointmentId,
        );
        sendSuccess(res, "Payment result retrieved successfully", result);
      } catch (error) {
        next(error);
      }
    },

    handleStripeWebhook: async (
      req: Request,
      res: Response,
      next: NextFunction,
    ): Promise<void> => {
      try {
        const rawBody = Buffer.isBuffer(req.body)
          ? req.body
          : Buffer.from(typeof req.body === "string" ? req.body : "");
        const signatureHeader = req.headers["stripe-signature"];
        const signature = Array.isArray(signatureHeader)
          ? signatureHeader[0] ?? ""
          : signatureHeader ?? "";

        const result = await service.handleStripeWebhook(rawBody, signature);
        sendSuccess(res, "Webhook processed", result);
      } catch (error) {
        next(error);
      }
    },
  };
}
