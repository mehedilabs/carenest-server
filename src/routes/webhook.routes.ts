import express, { Router } from "express";
import { createPaymentController } from "../controllers/payment.controller.js";
import {
  paymentService,
  type PaymentService,
} from "../services/payment.service.js";

export function createWebhookRoutes(service: PaymentService = paymentService) {
  const router = Router();
  const controller = createPaymentController(service);

  router.post(
    "/stripe",
    express.raw({ type: "application/json" }),
    controller.handleStripeWebhook,
  );

  return router;
}

export default createWebhookRoutes();
