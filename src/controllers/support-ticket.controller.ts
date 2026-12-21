import type { NextFunction, Request, Response } from "express";
import { z } from "zod";

import { SUPPORT_TICKET_STATUSES } from "../models/support-ticket.model.js";
import {
  type SupportTicketService,
  supportTicketService,
} from "../services/support-ticket.service.js";
import { sendError, sendSuccess } from "../utils/api-response.js";

export const createSupportTicketSchema = z
  .object({
    subject: z.string().trim().min(3).max(180),
    message: z.string().trim().min(10).max(3000),
    requestId: z.string().uuid("Request identifier must be a valid UUID"),
  })
  .strict();

export const replySupportTicketSchema = z
  .object({ message: z.string().trim().min(1).max(3000) })
  .strict();

export const updateSupportTicketStatusSchema = z
  .object({
    status: z.enum(SUPPORT_TICKET_STATUSES),
  })
  .strict();

export const markSupportTicketReadSchema = z
  .object({
    observedAt: z.string().datetime("Observed activity time is invalid"),
  })
  .strict();

export function createSupportTicketController(
  service: SupportTicketService = supportTicketService,
) {
  return {
    create: async (req: Request, res: Response, next: NextFunction) => {
      try {
        if (!req.user) return sendError(res, "Unauthorized", 401);
        const ticket = await service.create(req.user, req.body);
        sendSuccess(res, "Support ticket created", { ticket }, 201);
      } catch (error) {
        next(error);
      }
    },
    list: async (req: Request, res: Response, next: NextFunction) => {
      try {
        if (!req.user) return sendError(res, "Unauthorized", 401);
        const result =
          req.user.role === "ADMIN"
            ? await service.listForAdmin({
                ...(typeof req.query.search === "string"
                  ? { search: req.query.search }
                  : {}),
                ...(typeof req.query.status === "string" &&
                SUPPORT_TICKET_STATUSES.includes(
                  req.query.status as (typeof SUPPORT_TICKET_STATUSES)[number],
                )
                  ? {
                      status: req.query.status as
                        (typeof SUPPORT_TICKET_STATUSES)[number],
                    }
                  : {}),
                ...(req.query.role === "USER" || req.query.role === "OPERATOR"
                  ? { role: req.query.role }
                  : {}),
              })
            : await service.listForCreator(req.user);
        sendSuccess(res, "Support tickets retrieved", result);
      } catch (error) {
        next(error);
      }
    },
    summary: async (req: Request, res: Response, next: NextFunction) => {
      try {
        if (!req.user) return sendError(res, "Unauthorized", 401);
        const result = await service.getSummary(req.user, {
          ...(typeof req.query.search === "string"
            ? { search: req.query.search }
            : {}),
          ...(typeof req.query.status === "string" &&
          SUPPORT_TICKET_STATUSES.includes(
            req.query.status as (typeof SUPPORT_TICKET_STATUSES)[number],
          )
            ? {
                status: req.query.status as
                  (typeof SUPPORT_TICKET_STATUSES)[number],
              }
            : {}),
          ...(req.query.role === "USER" || req.query.role === "OPERATOR"
            ? { role: req.query.role }
            : {}),
        });
        sendSuccess(res, "Support ticket summary retrieved", result);
      } catch (error) {
        next(error);
      }
    },
    get: async (req: Request, res: Response, next: NextFunction) => {
      try {
        if (!req.user) return sendError(res, "Unauthorized", 401);
        const ticket = await service.get(
          req.user,
          String(req.params.ticketId ?? ""),
        );
        sendSuccess(res, "Support ticket retrieved", { ticket });
      } catch (error) {
        next(error);
      }
    },
    reply: async (req: Request, res: Response, next: NextFunction) => {
      try {
        if (!req.user) return sendError(res, "Unauthorized", 401);
        const ticket = await service.reply(
          req.user,
          String(req.params.ticketId ?? ""),
          req.body.message,
        );
        sendSuccess(res, "Support ticket reply added", { ticket });
      } catch (error) {
        next(error);
      }
    },
    updateStatus: async (req: Request, res: Response, next: NextFunction) => {
      try {
        if (!req.user) return sendError(res, "Unauthorized", 401);
        const ticket = await service.updateStatus(
          req.user,
          String(req.params.ticketId ?? ""),
          req.body.status,
        );
        sendSuccess(res, "Support ticket status updated", { ticket });
      } catch (error) {
        next(error);
      }
    },
    deleteConversation: async (
      req: Request,
      res: Response,
      next: NextFunction,
    ) => {
      try {
        if (!req.user) return sendError(res, "Unauthorized", 401);
        const ticket = await service.deleteConversation(
          req.user,
          String(req.params.ticketId ?? ""),
        );
        sendSuccess(res, "Support ticket conversation deleted", { ticket });
      } catch (error) {
        next(error);
      }
    },
    markRead: async (req: Request, res: Response, next: NextFunction) => {
      try {
        if (!req.user) return sendError(res, "Unauthorized", 401);
        const ticket = await service.markRead(
          req.user,
          String(req.params.ticketId ?? ""),
          req.body.observedAt,
        );
        sendSuccess(res, "Support ticket marked read", { ticket });
      } catch (error) {
        next(error);
      }
    },
  };
}
