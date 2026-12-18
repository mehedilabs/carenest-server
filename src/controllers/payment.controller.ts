import type { NextFunction, Request, Response } from "express";
import { z } from "zod";
import type { PaymentService } from "../services/payment.service.js";
import { sendError, sendSuccess } from "../utils/api-response.js";

export const createCheckoutBodySchema = z
  .object({
    appointmentId: z.string().trim().min(1, "Appointment ID is required"),
  })
  .strict();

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
