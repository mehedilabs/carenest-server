import { Router, type RequestHandler } from "express";
import {
  createAppointmentBodySchema,
  createAppointmentController,
} from "../controllers/appointment.controller.js";
import { requireAuth, requireRole } from "../middlewares/auth.js";
import validateRequest from "../middlewares/validate-request.js";
import {
  appointmentService,
  type AppointmentService,
} from "../services/appointment.service.js";

export interface AppointmentRoutesOptions {
  authMiddleware?: RequestHandler;
  service?: AppointmentService;
}

export function createAppointmentRoutes(
  options: AppointmentRoutesOptions = {},
) {
  const router = Router();
  const authMiddleware = options.authMiddleware ?? requireAuth;
  const service = options.service ?? appointmentService;
  const controller = createAppointmentController(service);

  router.use(authMiddleware, requireRole("USER"));

  router.post(
    "/",
    validateRequest(createAppointmentBodySchema),
    controller.bookAppointment,
  );
  router.get("/my", controller.listMyAppointments);
  router.patch("/:appointmentId/cancel", controller.cancelAppointment);
  router.patch("/:appointmentId/dismiss", controller.dismissAppointment);

  return router;
}

export default createAppointmentRoutes();
