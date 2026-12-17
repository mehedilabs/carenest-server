
import { Router } from "express";
import { sendSuccess } from "../utils/api-response.js";

const router = Router();

// API Health Check
router.get("/health", (_req, res) => {
  sendSuccess(res, "CareNest API is healthy!");
});

export default router;
