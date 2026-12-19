import { Router, type RequestHandler } from "express";
import { createAdminDashboardController } from "../controllers/admin-dashboard.controller.js";
import {
  createAdminDoctorVerificationController,
  rejectDoctorApplicationBodySchema,
} from "../controllers/admin-doctor-verification.controller.js";
import { requireAuth, requireRole } from "../middlewares/auth.js";
import validateRequest from "../middlewares/validate-request.js";
import {
  adminDashboardService,
  type AdminDashboardService,
} from "../services/admin-dashboard.service.js";
import {
  adminDoctorVerificationService,
  type AdminDoctorVerificationService,
} from "../services/admin-doctor-verification.service.js";

export interface AdminRoutesOptions {
  authMiddleware?: RequestHandler;
  service?: AdminDoctorVerificationService;
  dashboardService?: AdminDashboardService;
}

export function createAdminRoutes(options: AdminRoutesOptions = {}) {
  const router = Router();
  const authMiddleware = options.authMiddleware ?? requireAuth;
  const service = options.service ?? adminDoctorVerificationService;
  const dashboardService =
    options.dashboardService ?? adminDashboardService;
  const controller = createAdminDoctorVerificationController(service);
  const dashboardController =
    createAdminDashboardController(dashboardService);

  router.use(authMiddleware, requireRole("ADMIN"));

  router.get("/overview", dashboardController.getOverview);
  router.get("/users", dashboardController.listUsers);
  router.patch("/users/:userId/role", dashboardController.updateUserRole);
  router.patch(
    "/users/:userId/verification",
    dashboardController.setDoctorVerification,
  );
  router.patch(
    "/users/:userId/suspension",
    dashboardController.setUserSuspension,
  );
  router.get("/appointments", dashboardController.listAppointments);
  router.get("/transactions", dashboardController.listTransactions);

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
