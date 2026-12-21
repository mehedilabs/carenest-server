import { Router, type RequestHandler } from "express";

import {
  createSupportTicketController,
  createSupportTicketSchema,
  markSupportTicketReadSchema,
  replySupportTicketSchema,
  updateSupportTicketStatusSchema,
} from "../controllers/support-ticket.controller.js";
import { requireAuth, requireRole } from "../middlewares/auth.js";
import validateRequest from "../middlewares/validate-request.js";
import {
  supportTicketService,
  type SupportTicketService,
} from "../services/support-ticket.service.js";

export interface SupportTicketRoutesOptions {
  authMiddleware?: RequestHandler;
  service?: SupportTicketService;
}

export function createSupportTicketRoutes(
  options: SupportTicketRoutesOptions = {},
) {
  const router = Router();
  const authMiddleware = options.authMiddleware ?? requireAuth;
  const service = options.service ?? supportTicketService;
  const controller = createSupportTicketController(service);

  router.use(authMiddleware);
  router.post(
    "/",
    requireRole("USER", "OPERATOR"),
    validateRequest(createSupportTicketSchema),
    controller.create,
  );
  router.get("/", controller.list);
  router.get("/summary", controller.summary);
  router.get("/:ticketId", controller.get);
  router.post(
    "/:ticketId/reply",
    validateRequest(replySupportTicketSchema),
    controller.reply,
  );
  router.patch(
    "/:ticketId/status",
    requireRole("ADMIN"),
    validateRequest(updateSupportTicketStatusSchema),
    controller.updateStatus,
  );
  router.delete(
    "/:ticketId/conversation",
    requireRole("ADMIN"),
    controller.deleteConversation,
  );
  router.post(
    "/:ticketId/read",
    validateRequest(markSupportTicketReadSchema),
    controller.markRead,
  );

  return router;
}

export default createSupportTicketRoutes();
