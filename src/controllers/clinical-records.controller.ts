import type { NextFunction, Request, Response } from "express";
import { z } from "zod";
import type {
  ClinicalRecordsService,
  UpsertConsultationNoteInput,
  UpsertPrescriptionInput,
} from "../services/clinical-records.service.js";
import { sendError, sendSuccess } from "../utils/api-response.js";
import {
  MEDICAL_REPORT_ACCEPTED_MIME_TYPES,
  MEDICAL_REPORT_MAX_BYTES,
} from "../utils/supabase-storage.js";

const clinicalFileInputSchema = z
  .object({
    fileId: z.string().trim().min(1),
    storagePath: z.string().trim().min(1).optional(),
    originalName: z.string().trim().min(1).max(200),
    mimeType: z.enum(MEDICAL_REPORT_ACCEPTED_MIME_TYPES),
    sizeBytes: z
      .number()
      .int()
      .positive()
      .max(MEDICAL_REPORT_MAX_BYTES, "Clinical file must not exceed 5 MB"),
    uploadedAt: z.string().trim().min(1),
  })
  .strict();

export const upsertPrescriptionBodySchema = z
  .object({
    writtenText: z
      .string()
      .trim()
      .max(8000, "Written prescription must be at most 8000 characters")
      .nullable()
      .optional(),
    externalUrl: z
      .string()
      .trim()
      .max(500, "External link must be at most 500 characters")
      .refine((val) => {
        if (!val) return true;
        try {
          const parsed = new URL(val);
          return parsed.protocol === "http:" || parsed.protocol === "https:";
        } catch {
          return false;
        }
      }, "External link must be a valid http or https URL")
      .nullable()
      .optional(),
    file: clinicalFileInputSchema.nullable().optional(),
  })
  .strict();

export const upsertConsultationNoteBodySchema = z
  .object({
    writtenText: z
      .string()
      .trim()
      .max(8000, "Consultation notes must be at most 8000 characters")
      .nullable()
      .optional(),
    file: clinicalFileInputSchema.nullable().optional(),
  })
  .strict();

export function createClinicalRecordsController(
  service: ClinicalRecordsService,
) {
  return {
    uploadPrescriptionFile: async (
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
        const uploaded = req.file;
        if (!uploaded) {
          sendError(res, "Please attach an image or PDF file", 400);
          return;
        }
        const file = await service.uploadClinicalFile(doctorId, "prescriptions", {
          buffer: uploaded.buffer,
          originalName: uploaded.originalname,
          mimeType: uploaded.mimetype,
        });
        sendSuccess(res, "Prescription file uploaded successfully", { file }, 201);
      } catch (error) {
        next(error);
      }
    },

    upsertPrescription: async (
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
        const appointmentId = String(req.params.appointmentId ?? "");
        const prescription = await service.upsertPrescription(
          doctorId,
          appointmentId,
          req.body as UpsertPrescriptionInput,
        );
        sendSuccess(res, "Prescription saved successfully", { prescription });
      } catch (error) {
        next(error);
      }
    },

    listDoctorPrescriptions: async (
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
        const prescriptions = await service.listDoctorPrescriptions(doctorId);
        sendSuccess(res, "Prescriptions retrieved successfully", {
          prescriptions,
        });
      } catch (error) {
        next(error);
      }
    },

    listPatientPrescriptions: async (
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
        const prescriptions = await service.listPatientPrescriptions(patientId);
        sendSuccess(res, "Prescriptions retrieved successfully", {
          prescriptions,
        });
      } catch (error) {
        next(error);
      }
    },

    getPrescriptionFileSignedUrl: async (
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
        const prescriptionId = String(req.params.prescriptionId ?? "");
        const result = await service.getPrescriptionFileSignedUrl(
          requesterId,
          requesterRole,
          prescriptionId,
        );
        sendSuccess(
          res,
          "Signed prescription file URL generated successfully",
          result,
        );
      } catch (error) {
        next(error);
      }
    },

    uploadConsultationNoteFile: async (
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
        const uploaded = req.file;
        if (!uploaded) {
          sendError(res, "Please attach an image or PDF file", 400);
          return;
        }
        const file = await service.uploadClinicalFile(
          doctorId,
          "consultation-notes",
          {
            buffer: uploaded.buffer,
            originalName: uploaded.originalname,
            mimeType: uploaded.mimetype,
          },
        );
        sendSuccess(
          res,
          "Consultation note file uploaded successfully",
          { file },
          201,
        );
      } catch (error) {
        next(error);
      }
    },

    upsertConsultationNote: async (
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
        const appointmentId = String(req.params.appointmentId ?? "");
        const note = await service.upsertConsultationNote(
          doctorId,
          appointmentId,
          req.body as UpsertConsultationNoteInput,
        );
        sendSuccess(res, "Consultation note saved successfully", { note });
      } catch (error) {
        next(error);
      }
    },

    listDoctorConsultationNotes: async (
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
        const notes = await service.listDoctorConsultationNotes(doctorId);
        sendSuccess(res, "Consultation notes retrieved successfully", { notes });
      } catch (error) {
        next(error);
      }
    },

    listPatientConsultationNotes: async (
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
        const notes = await service.listPatientConsultationNotes(patientId);
        sendSuccess(res, "Consultation notes retrieved successfully", { notes });
      } catch (error) {
        next(error);
      }
    },

    getConsultationNoteFileSignedUrl: async (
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
        const noteId = String(req.params.noteId ?? "");
        const result = await service.getConsultationNoteFileSignedUrl(
          requesterId,
          requesterRole,
          noteId,
        );
        sendSuccess(
          res,
          "Signed consultation note file URL generated successfully",
          result,
        );
      } catch (error) {
        next(error);
      }
    },
  };
}
