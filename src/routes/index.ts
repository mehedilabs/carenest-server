
import { Router } from "express";

const router = Router();

// API Health Check
router.get("/health", (_req, res) => {
  res.status(200).json({
    success: true,
    message: "CareNest API is healthy!",
  });
});

export default router;
