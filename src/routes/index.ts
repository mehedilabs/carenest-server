
import { Router } from "express";
import adminRoutes from "./admin.routes.js";
import analyticsRoutes from "./analytics.routes.js";
import appointmentRoutes from "./appointment.routes.js";
import {
  createConsultationNoteRoutes,
  createPrescriptionRoutes,
} from "./clinical-records.routes.js";
import doctorRoutes from "./doctor.routes.js";
import aiAssistantRoutes from "./ai-assistant.routes.js";
import paymentRoutes from "./payment.routes.js";
import profileRoutes from "./profile.routes.js";
import slotRoutes from "./slot.routes.js";
import supportTicketRoutes from "./support-ticket.routes.js";
import {
  createAdminWebsiteReviewRoutes,
  createWebsiteReviewRoutes,
} from "./website-review.routes.js";
import { sendSuccess } from "../utils/api-response.js";

const router = Router();

// API Health Check
router.get("/health", (_req, res) => {
  sendSuccess(res, "CareNest API is healthy!");
});

router.use("/admin/website-reviews", createAdminWebsiteReviewRoutes());
router.use("/admin", adminRoutes);
router.use("/analytics", analyticsRoutes);
router.use("/appointments", appointmentRoutes);
router.use("/prescriptions", createPrescriptionRoutes());
router.use("/consultation-notes", createConsultationNoteRoutes());
router.use("/doctors", doctorRoutes);
router.use("/ai-assistant", aiAssistantRoutes);
router.use("/payments", paymentRoutes);
router.use("/profile", profileRoutes);
router.use("/slots", slotRoutes);
router.use("/support-tickets", supportTicketRoutes);
router.use("/website-reviews", createWebsiteReviewRoutes());

export default router;
