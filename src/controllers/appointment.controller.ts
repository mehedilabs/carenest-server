import type { NextFunction, Request, Response } from "express";
import { z } from "zod";
import type { AppointmentService } from "../services/appointment.service.js";
import { sendError, sendSuccess } from "../utils/api-response.js";

export const createAppointmentBodySchema = z
  .object({
    slotId: z.string().trim().min(1, "Slot ID is required"),
  })
  .strict();

export function createAppointmentController(service: AppointmentService) {
  return {
    bookAppointment: async (
      req: Request,
      res: Response,
      next: NextFunction,
    ): Promise<void> => {
      try {
        const patientId = req.user?.id;
        if (!patientId) {
          sendError(res, "Unauthorized: authentication required", 401);
          return;
        }

        const { slotId } = req.body as { slotId: string };
        const appointment = await service.bookAppointment(patientId, slotId);

        sendSuccess(
          res,
          "Appointment booked successfully",
          { appointment },
          201,
        );
      } catch (error) {
        next(error);
      }
    },

    listMyAppointments: async (
      req: Request,
      res: Response,
      next: NextFunction,
    ): Promise<void> => {
      try {
        const patientId = req.user?.id;
        if (!patientId) {
          sendError(res, "Unauthorized: authentication required", 401);
          return;
        }

        const appointments = await service.listMyAppointments(patientId);

        sendSuccess(res, "Appointments retrieved successfully", {
          appointments,
        });
      } catch (error) {
        next(error);
      }
    },

    cancelAppointment: async (
      req: Request,
      res: Response,
      next: NextFunction,
    ): Promise<void> => {
      try {
        const patientId = req.user?.id;
        if (!patientId) {
          sendError(res, "Unauthorized: authentication required", 401);
          return;
        }

        const appointmentId = String(req.params.appointmentId ?? "");
        const appointment = await service.cancelAppointment(
          patientId,
          appointmentId,
        );

        sendSuccess(res, "Appointment cancelled successfully", {
          appointment,
        });
      } catch (error) {
        next(error);
      }
    },

    dismissAppointment: async (
      req: Request,
      res: Response,
      next: NextFunction,
    ): Promise<void> => {
      try {
        const patientId = req.user?.id;
        if (!patientId) {
          sendError(res, "Unauthorized: authentication required", 401);
          return;
        }

        const appointmentId = String(req.params.appointmentId ?? "");
        const appointment = await service.dismissAppointment(
          patientId,
          appointmentId,
        );

        sendSuccess(res, "Appointment dismissed successfully", {
          appointment,
        });
      } catch (error) {
        next(error);
      }
    },
  };
}
