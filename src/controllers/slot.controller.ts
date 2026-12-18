import type { NextFunction, Request, Response } from "express";
import { z } from "zod";
import { SLOT_MODES } from "../models/slot.model.js";
import type {
  CreateSlotInput,
  SlotService,
  UpdateSlotInput,
} from "../services/slot.service.js";
import { sendError, sendSuccess } from "../utils/api-response.js";

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;

export const createSlotBodySchema = z
  .object({
    date: z
      .string()
      .trim()
      .regex(DATE_PATTERN, "Date must be in YYYY-MM-DD format"),
    startTime: z
      .string()
      .trim()
      .regex(TIME_PATTERN, "Start time must be in HH:mm 24-hour format"),
    endTime: z
      .string()
      .trim()
      .regex(TIME_PATTERN, "End time must be in HH:mm 24-hour format"),
    consultationFee: z
      .number({ error: "Consultation fee must be a number" })
      .finite("Consultation fee must be a finite number")
      .positive("Consultation fee must be greater than 0")
      .max(1_000_000, "Consultation fee exceeds maximum limit"),
    mode: z.enum(SLOT_MODES, {
      error: "Mode must be IN_PERSON or ONLINE",
    }),
  })
  .strict();

export const updateSlotBodySchema = z
  .object({
    date: z
      .string()
      .trim()
      .regex(DATE_PATTERN, "Date must be in YYYY-MM-DD format")
      .optional(),
    startTime: z
      .string()
      .trim()
      .regex(TIME_PATTERN, "Start time must be in HH:mm 24-hour format")
      .optional(),
    endTime: z
      .string()
      .trim()
      .regex(TIME_PATTERN, "End time must be in HH:mm 24-hour format")
      .optional(),
    consultationFee: z
      .number({ error: "Consultation fee must be a number" })
      .finite("Consultation fee must be a finite number")
      .positive("Consultation fee must be greater than 0")
      .max(1_000_000, "Consultation fee exceeds maximum limit")
      .optional(),
    mode: z
      .enum(SLOT_MODES, {
        error: "Mode must be IN_PERSON or ONLINE",
      })
      .optional(),
  })
  .strict()
  .refine((data) => Object.keys(data).length > 0, {
    message: "At least one field must be provided to update",
  });

export function createSlotController(service: SlotService) {
  return {
    createSlot: async (
      req: Request,
      res: Response,
      next: NextFunction,
    ): Promise<void> => {
      try {
        const doctorId = req.user?.id;
        if (!doctorId) {
          sendError(res, "Unauthorized: authentication required", 401);
          return;
        }

        const slot = await service.createSlot(
          doctorId,
          req.body as CreateSlotInput,
        );

        sendSuccess(res, "Consultation slot created successfully", { slot }, 201);
      } catch (error) {
        next(error);
      }
    },

    listMySlots: async (
      req: Request,
      res: Response,
      next: NextFunction,
    ): Promise<void> => {
      try {
        const doctorId = req.user?.id;
        if (!doctorId) {
          sendError(res, "Unauthorized: authentication required", 401);
          return;
        }

        const slots = await service.listMySlots(doctorId);

        sendSuccess(res, "Consultation slots retrieved successfully", {
          slots,
        });
      } catch (error) {
        next(error);
      }
    },

    updateSlot: async (
      req: Request,
      res: Response,
      next: NextFunction,
    ): Promise<void> => {
      try {
        const doctorId = req.user?.id;
        if (!doctorId) {
          sendError(res, "Unauthorized: authentication required", 401);
          return;
        }

        const slotId = String(req.params.slotId ?? "");
        const slot = await service.updateSlot(
          doctorId,
          slotId,
          req.body as UpdateSlotInput,
        );

        sendSuccess(res, "Consultation slot updated successfully", { slot });
      } catch (error) {
        next(error);
      }
    },

    deleteSlot: async (
      req: Request,
      res: Response,
      next: NextFunction,
    ): Promise<void> => {
      try {
        const doctorId = req.user?.id;
        if (!doctorId) {
          sendError(res, "Unauthorized: authentication required", 401);
          return;
        }

        const slotId = String(req.params.slotId ?? "");
        const result = await service.deleteSlot(doctorId, slotId);

        sendSuccess(res, "Consultation slot deleted successfully", result);
      } catch (error) {
        next(error);
      }
    },
  };
}
