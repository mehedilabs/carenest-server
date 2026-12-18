
import { Router } from "express";
import adminRoutes from "./admin.routes.js";
import appointmentRoutes from "./appointment.routes.js";
import doctorRoutes from "./doctor.routes.js";
import paymentRoutes from "./payment.routes.js";
import slotRoutes from "./slot.routes.js";
import { sendSuccess } from "../utils/api-response.js";

const router = Router();

// API Health Check
router.get("/health", (_req, res) => {
  sendSuccess(res, "CareNest API is healthy!");
});

router.use("/admin", adminRoutes);
router.use("/appointments", appointmentRoutes);
router.use("/doctors", doctorRoutes);
router.use("/payments", paymentRoutes);
router.use("/slots", slotRoutes);

export default router;
