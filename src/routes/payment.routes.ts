import { Router, type RequestHandler } from "express";
import {
  createCheckoutBodySchema,
  createPaymentController,
} from "../controllers/payment.controller.js";
import { requireAuth, requireRole } from "../middlewares/auth.js";
import validateRequest from "../middlewares/validate-request.js";
import {
  paymentService,
  type PaymentService,
} from "../services/payment.service.js";

export interface PaymentRoutesOptions {
  authMiddleware?: RequestHandler;
  service?: PaymentService;
}

export function createPaymentRoutes(options: PaymentRoutesOptions = {}) {
  const router = Router();
  const authMiddleware = options.authMiddleware ?? requireAuth;
  const service = options.service ?? paymentService;
  const controller = createPaymentController(service);

  router.use(authMiddleware, requireRole("USER"));

  router.post(
    "/checkout",
    validateRequest(createCheckoutBodySchema),
    controller.createCheckoutSession,
  );
  router.get("/my", controller.listMyPayments);
  router.patch("/:paymentId/dismiss", controller.dismissPayment);
  router.get("/appointment/:appointmentId", controller.getAppointmentPayment);

  return router;
}

export default createPaymentRoutes();
