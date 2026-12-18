import express, { Router } from "express";
import { createPaymentController } from "../controllers/payment.controller.js";
import {
  paymentService,
  type PaymentService,
} from "../services/payment.service.js";

export function createStripeWebhookMiddleware(
  service: PaymentService = paymentService,
) {
  const controller = createPaymentController(service);
  return [
    express.raw({ type: "application/json" }),
    controller.handleStripeWebhook,
  ] as const;
}

export function createWebhookRoutes(service: PaymentService = paymentService) {
  const router = Router();
  const [rawBodyMiddleware, handler] = createStripeWebhookMiddleware(service);

  router.post("/stripe", rawBodyMiddleware, handler);

  return router;
}

export default createWebhookRoutes();
