import { Router, type RequestHandler } from "express";
import {
  createAdminDoctorVerificationController,
  rejectDoctorApplicationBodySchema,
} from "../controllers/admin-doctor-verification.controller.js";
import { requireAuth, requireRole } from "../middlewares/auth.js";
import validateRequest from "../middlewares/validate-request.js";
import {
  adminDoctorVerificationService,
  type AdminDoctorVerificationService,
} from "../services/admin-doctor-verification.service.js";

export interface AdminRoutesOptions {
  authMiddleware?: RequestHandler;
  service?: AdminDoctorVerificationService;
}

export function createAdminRoutes(options: AdminRoutesOptions = {}) {
  const router = Router();
  const authMiddleware = options.authMiddleware ?? requireAuth;
  const service = options.service ?? adminDoctorVerificationService;
  const controller = createAdminDoctorVerificationController(service);

  router.use(authMiddleware, requireRole("ADMIN"));

  router.get("/doctor-applications", controller.listApplications);
  router.patch(
    "/doctor-applications/:applicationId/approve",
    controller.approveApplication,
  );
  router.patch(
    "/doctor-applications/:applicationId/reject",
    validateRequest(rejectDoctorApplicationBodySchema),
    controller.rejectApplication,
  );

  return router;
}

export default createAdminRoutes();
