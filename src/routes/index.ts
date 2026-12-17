
import { Router } from "express";
import adminRoutes from "./admin.routes.js";
import doctorRoutes from "./doctor.routes.js";
import { sendSuccess } from "../utils/api-response.js";

const router = Router();

// API Health Check
router.get("/health", (_req, res) => {
  sendSuccess(res, "CareNest API is healthy!");
});

router.use("/admin", adminRoutes);
router.use("/doctors", doctorRoutes);

export default router;
