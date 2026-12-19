import { Router, type RequestHandler } from "express";
import { createProfileController } from "../controllers/profile.controller.js";
import { requireAuth } from "../middlewares/auth.js";
import {
  profileService,
  type ProfileService,
} from "../services/profile.service.js";

export interface ProfileRoutesOptions {
  authMiddleware?: RequestHandler;
  service?: ProfileService;
}

export function createProfileRoutes(options: ProfileRoutesOptions = {}) {
  const router = Router();
  const authMiddleware = options.authMiddleware ?? requireAuth;
  const service = options.service ?? profileService;
  const controller = createProfileController(service);

  router.get("/", authMiddleware, controller.getProfile);
  router.patch("/", authMiddleware, controller.updateProfile);

  return router;
}

export default createProfileRoutes();
