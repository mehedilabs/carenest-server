import type { NextFunction, Request, Response } from "express";
import { z } from "zod";
import type {
  AppointmentService,
  CreateMedicalDetailsInput,
} from "../services/appointment.service.js";
import { sendError, sendSuccess } from "../utils/api-response.js";
import {
  MEDICAL_REPORT_ACCEPTED_MIME_TYPES,
  MEDICAL_REPORT_MAX_BYTES,
} from "../utils/supabase-storage.js";

const optionalTrimmedString = (max: number, label: string) =>
  z
    .string()
    .trim()
    .max(max, `${label} must be at most ${max} characters`)
    .nullable()
    .optional();

const medicalReportFileInputSchema = z
  .object({
    fileId: z.string().trim().min(1, "File ID is required"),
    storagePath: z.string().trim().min(1, "Storage path is required"),
    originalName: z.string().trim().min(1).max(200),
    mimeType: z.enum(MEDICAL_REPORT_ACCEPTED_MIME_TYPES),
    sizeBytes: z
      .number()
      .int()
      .positive()
      .max(
        MEDICAL_REPORT_MAX_BYTES,
        "Medical report file must not exceed 5 MB",
      ),
    uploadedAt: z.string().trim().min(1),
  })
  .strict();

const medicalReportsInputSchema = z
  .object({
    notes: optionalTrimmedString(2000, "Written report details"),
    reportUrl: z
      .string()
      .trim()
      .max(500, "Report link must be at most 500 characters")
      .refine((val) => {
        if (!val) return true;
        try {
          const parsed = new URL(val);
          return parsed.protocol === "http:" || parsed.protocol === "https:";
        } catch {
          return false;
        }
      }, "Report link must be a valid http or https URL")
      .nullable()
      .optional(),
    files: z
      .array(medicalReportFileInputSchema)
      .max(1, "Maximum 1 medical report file is allowed per appointment")
      .optional(),
  })
  .strict()
  .nullable()
  .optional();

export const createMedicalDetailsSchema = z
  .object({
    patientPhone: optionalTrimmedString(40, "Phone number"),
    reasonForVisit: z
      .string()
      .trim()
      .min(1, "Reason for visit is required")
      .max(200, "Reason for visit must be at most 200 characters"),
    symptomsDescription: z
      .string()
      .trim()
      .min(1, "Describe symptoms is required")
      .max(2000, "Symptoms description must be at most 2000 characters"),
    symptomDuration: optionalTrimmedString(120, "Symptom duration"),
    medicalHistory: optionalTrimmedString(2000, "Medical history"),
    currentMedications: optionalTrimmedString(2000, "Current medications"),
    allergies: optionalTrimmedString(1000, "Allergies"),
    medicalReports: medicalReportsInputSchema,
  })
  .strict();

export const createAppointmentBodySchema = z
  .object({
    slotId: z.string().trim().min(1, "Slot ID is required"),
    medicalDetails: createMedicalDetailsSchema,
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

        const { slotId, medicalDetails } = req.body as {
          slotId: string;
          medicalDetails: CreateMedicalDetailsInput;
        };
        const appointment = await service.bookAppointment(
          patientId,
          slotId,
          medicalDetails,
        );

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

    uploadMedicalReportFile: async (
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

        const uploaded = req.file;
        if (!uploaded) {
          sendError(res, "Please attach an image or PDF medical report file", 400);
          return;
        }

        const file = await service.uploadMedicalReportFile(patientId, {
          buffer: uploaded.buffer,
          originalName: uploaded.originalname,
          mimeType: uploaded.mimetype,
        });

        sendSuccess(
          res,
          "Medical report uploaded successfully",
          { file },
          201,
        );
      } catch (error) {
        next(error);
      }
    },

    getMedicalReportSignedUrl: async (
      req: Request,
      res: Response,
      next: NextFunction,
    ): Promise<void> => {
      try {
        const requesterId = req.user?.id;
        const requesterRole = req.user?.role;
        if (!requesterId || !requesterRole) {
          sendError(res, "Unauthorized: authentication required", 401);
          return;
        }

        const appointmentId = String(req.params.appointmentId ?? "");
        const fileId = String(req.params.fileId ?? "");

        const result = await service.getMedicalReportSignedUrl(
          requesterId,
          requesterRole,
          appointmentId,
          fileId,
        );

        sendSuccess(
          res,
          "Signed medical report URL generated successfully",
          result,
        );
      } catch (error) {
        next(error);
      }
    },
  };
}
