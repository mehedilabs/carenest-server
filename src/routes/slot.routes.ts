import { Router, type RequestHandler } from "express";
import {
  createSlotBodySchema,
  createSlotController,
  updateSlotBodySchema,
} from "../controllers/slot.controller.js";
import {
  requireAuth,
  requireRole,
  requireVerifiedOperator,
} from "../middlewares/auth.js";
import validateRequest from "../middlewares/validate-request.js";
import { slotService, type SlotService } from "../services/slot.service.js";

export interface SlotRoutesOptions {
  authMiddleware?: RequestHandler;
  service?: SlotService;
}

export function createSlotRoutes(options: SlotRoutesOptions = {}) {
  const router = Router();
  const authMiddleware = options.authMiddleware ?? requireAuth;
  const service = options.service ?? slotService;
  const controller = createSlotController(service);

  router.use(authMiddleware, requireRole("OPERATOR"), requireVerifiedOperator);

  router.post(
    "/",
    validateRequest(createSlotBodySchema),
    controller.createSlot,
  );
  router.get("/my", controller.listMySlots);
  router.patch(
    "/:slotId",
    validateRequest(updateSlotBodySchema),
    controller.updateSlot,
  );
  router.delete("/:slotId", controller.deleteSlot);

  return router;
}

export default createSlotRoutes();
