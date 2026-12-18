import { Types } from "mongoose";
import {
  AppointmentModel,
  type AppointmentDocument,
} from "../models/appointment.model.js";
import {
  ConsultationNoteModel,
  type ConsultationNoteDocument,
} from "../models/consultation-note.model.js";
import {
  PrescriptionModel,
  type ClinicalStoredFile,
  type PrescriptionDocument,
  type PrescriptionVersionEntry,
} from "../models/prescription.model.js";
import { UserModel } from "../models/user.model.js";
import type { UserRole } from "../types/auth.js";
import { AppError } from "../utils/app-error.js";
import {
  detectMedicalReportMimeType,
  isAcceptedMedicalReportMimeType,
  MEDICAL_REPORT_MAX_BYTES,
  MEDICAL_REPORT_SIGNED_URL_TTL_SECONDS,
  supabaseMedicalReportStorage,
  type MedicalReportMimeType,
  type MedicalReportStorage,
} from "../utils/supabase-storage.js";

export interface PublicClinicalFileDto {
  fileId: string;
  originalName: string;
  mimeType: MedicalReportMimeType;
  sizeBytes: number;
  uploadedAt: string;
}

export interface UploadedClinicalFileDto extends PublicClinicalFileDto {
  storagePath: string;
}

export interface PrescriptionVersionDto {
  version: number;
  writtenText: string | null;
  externalUrl: string | null;
  file: PublicClinicalFileDto | null;
  updatedAt: string;
}

export interface PrescriptionDto {
  id: string;
  appointmentId: string;
  doctorId: string;
  patientId: string;
  doctorName: string;
  patientName: string;
  appointmentDate: string;
  appointmentStartTime: string;
  appointmentEndTime: string;
  writtenText: string | null;
  externalUrl: string | null;
  file: PublicClinicalFileDto | null;
  currentVersion: number;
  versions: PrescriptionVersionDto[];
  createdAt: string;
  updatedAt: string;
}

export interface ConsultationNoteDto {
  id: string;
  appointmentId: string;
  doctorId: string;
  patientId: string;
  doctorName: string;
  patientName: string;
  appointmentDate: string;
  appointmentStartTime: string;
  appointmentEndTime: string;
  writtenText: string | null;
  file: PublicClinicalFileDto | null;
  createdAt: string;
  updatedAt: string;
}

export type ClinicalFileReferenceInput = PublicClinicalFileDto & {
  storagePath?: string;
};

export interface UpsertPrescriptionInput {
  writtenText?: string | null;
  externalUrl?: string | null;
  file?: ClinicalFileReferenceInput | null;
}

export interface UpsertConsultationNoteInput {
  writtenText?: string | null;
  file?: ClinicalFileReferenceInput | null;
}

export interface ClinicalRecordsService {
  uploadClinicalFile(
    doctorId: string,
    kind: "prescriptions" | "consultation-notes",
    file: { buffer: Buffer; originalName: string; mimeType: string },
  ): Promise<UploadedClinicalFileDto>;
  upsertPrescription(
    doctorId: string,
    appointmentId: string,
    input: UpsertPrescriptionInput,
  ): Promise<PrescriptionDto>;
  listDoctorPrescriptions(doctorId: string): Promise<PrescriptionDto[]>;
  listPatientPrescriptions(patientId: string): Promise<PrescriptionDto[]>;
  getPrescriptionFileSignedUrl(
    requesterId: string,
    requesterRole: UserRole,
    prescriptionId: string,
  ): Promise<{
    signedUrl: string;
    expiresInSeconds: number;
    file: PublicClinicalFileDto;
  }>;
  upsertConsultationNote(
    doctorId: string,
    appointmentId: string,
    input: UpsertConsultationNoteInput,
  ): Promise<ConsultationNoteDto>;
  listDoctorConsultationNotes(
    doctorId: string,
  ): Promise<ConsultationNoteDto[]>;
  listPatientConsultationNotes(
    patientId: string,
  ): Promise<ConsultationNoteDto[]>;
  getConsultationNoteFileSignedUrl(
    requesterId: string,
    requesterRole: UserRole,
    noteId: string,
  ): Promise<{
    signedUrl: string;
    expiresInSeconds: number;
    file: PublicClinicalFileDto;
  }>;
}

function parseObjectId(id: string, label: string): Types.ObjectId {
  if (!Types.ObjectId.isValid(id)) {
    throw new AppError(`Invalid ${label}`, 400);
  }
  return new Types.ObjectId(id);
}

function mapPublicClinicalFile(
  file?: ClinicalStoredFile | null,
): PublicClinicalFileDto | null {
  if (!file) return null;
  return {
    fileId: file.fileId,
    originalName: file.originalName,
    mimeType: file.mimeType,
    sizeBytes: file.sizeBytes,
    uploadedAt:
      file.uploadedAt instanceof Date
        ? file.uploadedAt.toISOString()
        : new Date(file.uploadedAt).toISOString(),
  };
}

function mapPrescriptionDto(doc: PrescriptionDocument): PrescriptionDto {
  return {
    id: doc._id.toString(),
    appointmentId: doc.appointmentId.toString(),
    doctorId: doc.doctorId.toString(),
    patientId: doc.patientId.toString(),
    doctorName: doc.doctorName,
    patientName: doc.patientName,
    appointmentDate: doc.appointmentDate,
    appointmentStartTime: doc.appointmentStartTime,
    appointmentEndTime: doc.appointmentEndTime,
    writtenText: doc.writtenText ?? null,
    externalUrl: doc.externalUrl ?? null,
    file: mapPublicClinicalFile(doc.file),
    currentVersion: doc.currentVersion,
    versions: (doc.versions ?? []).map((v) => ({
      version: v.version,
      writtenText: v.writtenText ?? null,
      externalUrl: v.externalUrl ?? null,
      file: mapPublicClinicalFile(v.file),
      updatedAt:
        v.updatedAt instanceof Date
          ? v.updatedAt.toISOString()
          : new Date(v.updatedAt).toISOString(),
    })),
    createdAt: doc.createdAt.toISOString(),
    updatedAt: doc.updatedAt.toISOString(),
  };
}

function mapConsultationNoteDto(
  doc: ConsultationNoteDocument,
): ConsultationNoteDto {
  return {
    id: doc._id.toString(),
    appointmentId: doc.appointmentId.toString(),
    doctorId: doc.doctorId.toString(),
    patientId: doc.patientId.toString(),
    doctorName: doc.doctorName,
    patientName: doc.patientName,
    appointmentDate: doc.appointmentDate,
    appointmentStartTime: doc.appointmentStartTime,
    appointmentEndTime: doc.appointmentEndTime,
    writtenText: doc.writtenText ?? null,
    file: mapPublicClinicalFile(doc.file),
    createdAt: doc.createdAt.toISOString(),
    updatedAt: doc.updatedAt.toISOString(),
  };
}

function validateDoctorFileInput(
  doctorId: string,
  kind: "prescriptions" | "consultation-notes",
  file: ClinicalFileReferenceInput | null | undefined,
  existingFiles: Array<ClinicalStoredFile | null | undefined> = [],
): ClinicalStoredFile | null {
  if (!file) return null;

  if (!file.storagePath?.trim()) {
    const matched = existingFiles.find(
      (candidate) => candidate && candidate.fileId === file.fileId.trim(),
    );
    if (!matched) {
      throw new AppError(
        "Invalid or unauthorized clinical file reference",
        400,
        "INVALID_CLINICAL_FILE",
      );
    }
    return matched;
  }

  const expectedPrefix = `clinical/${doctorId}/${kind}/`;
  if (
    !file.fileId.trim() ||
    !file.storagePath.startsWith(expectedPrefix) ||
    !isAcceptedMedicalReportMimeType(file.mimeType)
  ) {
    throw new AppError(
      "Invalid or unauthorized clinical file reference",
      400,
      "INVALID_CLINICAL_FILE",
    );
  }
  if (file.sizeBytes <= 0 || file.sizeBytes > MEDICAL_REPORT_MAX_BYTES) {
    throw new AppError(
      "Clinical file must not exceed 5 MB",
      400,
      "CLINICAL_FILE_TOO_LARGE",
    );
  }
  return {
    fileId: file.fileId.trim(),
    storagePath: file.storagePath.trim(),
    originalName: file.originalName.trim(),
    mimeType: file.mimeType,
    sizeBytes: file.sizeBytes,
    uploadedAt: new Date(file.uploadedAt || Date.now()),
  };
}

async function assertVerifiedDoctor(doctorId: string): Promise<Types.ObjectId> {
  const doctorObjectId = parseObjectId(doctorId, "doctor ID");
  const doctor = await UserModel.findOne(
    { _id: doctorObjectId, role: "OPERATOR", operatorVerified: true },
    { _id: 1 },
  ).lean<{ _id: Types.ObjectId } | null>();

  if (!doctor) {
    throw new AppError(
      "Forbidden: only verified doctors can manage clinical records",
      403,
      "FORBIDDEN_OPERATOR",
    );
  }
  return doctorObjectId;
}

async function assertAssignedAppointment(
  doctorObjectId: Types.ObjectId,
  appointmentId: string,
): Promise<AppointmentDocument> {
  const appointmentObjectId = parseObjectId(appointmentId, "appointment ID");
  const appointment = await AppointmentModel.findById(
    appointmentObjectId,
  ).lean<AppointmentDocument | null>();

  if (!appointment) {
    throw new AppError("Appointment not found", 404, "APPOINTMENT_NOT_FOUND");
  }

  if (appointment.doctorId.toString() !== doctorObjectId.toString()) {
    throw new AppError(
      "Forbidden: only the assigned doctor can manage records for this appointment",
      403,
      "FORBIDDEN_DOCTOR_APPOINTMENT",
    );
  }

  return appointment;
}

export function createClinicalRecordsService(
  storage: MedicalReportStorage = supabaseMedicalReportStorage,
): ClinicalRecordsService {
  return {
    async uploadClinicalFile(doctorId, kind, file) {
      const doctorObjectId = await assertVerifiedDoctor(doctorId);

      if (!file.buffer || file.buffer.length === 0) {
        throw new AppError("Uploaded file is empty", 400);
      }

      if (file.buffer.length > MEDICAL_REPORT_MAX_BYTES) {
        throw new AppError(
          "Clinical file must not exceed 5 MB",
          400,
          "CLINICAL_FILE_TOO_LARGE",
        );
      }

      const detectedMime = detectMedicalReportMimeType(file.buffer);
      if (!detectedMime) {
        throw new AppError(
          "Only JPG, PNG, WebP images and PDF files are allowed",
          400,
          "INVALID_CLINICAL_FILE_TYPE",
        );
      }

      const stored = await storage.uploadFile({
        buffer: file.buffer,
        originalName: file.originalName,
        mimeType: detectedMime,
        uploadedBy: doctorObjectId.toString(),
        folderPrefix: `clinical/${doctorObjectId.toString()}/${kind}`,
      });

      return {
        fileId: stored.fileId,
        storagePath: stored.storagePath,
        originalName: stored.originalName,
        mimeType: stored.mimeType,
        sizeBytes: stored.sizeBytes,
        uploadedAt: stored.uploadedAt,
      };
    },

    async upsertPrescription(doctorId, appointmentId, input) {
      const uploadedStoragePath = input.file?.storagePath?.trim() || null;

      try {
        const doctorObjectId = await assertVerifiedDoctor(doctorId);
        const appointment = await assertAssignedAppointment(
          doctorObjectId,
          appointmentId,
        );

        if (appointment.status !== "COMPLETED") {
          throw new AppError(
            "Prescriptions can only be issued after the appointment is marked COMPLETED",
            409,
            "APPOINTMENT_NOT_COMPLETED",
          );
        }

        const existing = await PrescriptionModel.findOne({
          appointmentId: appointment._id,
        }).lean<PrescriptionDocument | null>();

        const writtenText = input.writtenText?.trim() || null;
        const externalUrl = input.externalUrl?.trim() || null;
        const validatedFile = validateDoctorFileInput(
          doctorObjectId.toString(),
          "prescriptions",
          input.file,
          existing
            ? [existing.file, ...(existing.versions ?? []).map((v) => v.file)]
            : [],
        );

        if (!writtenText && !externalUrl && !validatedFile) {
          throw new AppError(
            "Please provide written prescription text, an external link, or an uploaded file",
            400,
            "EMPTY_PRESCRIPTION",
          );
        }

        const now = new Date();

        if (existing) {
          if (existing.doctorId.toString() !== doctorObjectId.toString()) {
            throw new AppError(
              "Forbidden: you do not own this prescription",
              403,
              "FORBIDDEN_DOCTOR_APPOINTMENT",
            );
          }

          const nextVersion = existing.currentVersion + 1;
          const nextEntry: PrescriptionVersionEntry = {
            version: nextVersion,
            writtenText,
            externalUrl,
            file: validatedFile,
            updatedAt: now,
            updatedBy: doctorObjectId,
          };

          const updated = await PrescriptionModel.findOneAndUpdate(
            { _id: existing._id, doctorId: doctorObjectId },
            {
              $set: {
                writtenText,
                externalUrl,
                file: validatedFile,
                currentVersion: nextVersion,
              },
              $push: { versions: nextEntry },
            },
            { returnDocument: "after" },
          ).lean<PrescriptionDocument | null>();

          if (!updated) {
            throw new AppError("Failed to update prescription", 500);
          }
          return mapPrescriptionDto(updated);
        }

        const initialVersion: PrescriptionVersionEntry = {
          version: 1,
          writtenText,
          externalUrl,
          file: validatedFile,
          updatedAt: now,
          updatedBy: doctorObjectId,
        };

        const created = await PrescriptionModel.create({
          appointmentId: appointment._id,
          doctorId: doctorObjectId,
          patientId: appointment.patientId,
          doctorName: appointment.doctorName,
          patientName: appointment.patientName,
          appointmentDate: appointment.date,
          appointmentStartTime: appointment.startTime,
          appointmentEndTime: appointment.endTime,
          writtenText,
          externalUrl,
          file: validatedFile,
          currentVersion: 1,
          versions: [initialVersion],
        });

        return mapPrescriptionDto(created.toObject());
      } catch (error) {
        if (uploadedStoragePath) {
          await storage.deleteFile?.(uploadedStoragePath).catch(() => {});
        }
        throw error;
      }
    },

    async listDoctorPrescriptions(doctorId) {
      const doctorObjectId = await assertVerifiedDoctor(doctorId);
      const docs = await PrescriptionModel.find({ doctorId: doctorObjectId })
        .sort({ updatedAt: -1 })
        .lean<PrescriptionDocument[]>();
      return docs.map(mapPrescriptionDto);
    },

    async listPatientPrescriptions(patientId) {
      const patientObjectId = parseObjectId(patientId, "patient ID");
      const patient = await UserModel.findOne(
        { _id: patientObjectId, role: "USER" },
        { _id: 1 },
      ).lean<{ _id: Types.ObjectId } | null>();
      if (!patient) {
        throw new AppError("Forbidden: patient role required", 403, "FORBIDDEN_ROLE");
      }

      const docs = await PrescriptionModel.find({ patientId: patientObjectId })
        .sort({ updatedAt: -1 })
        .lean<PrescriptionDocument[]>();
      return docs.map(mapPrescriptionDto);
    },

    async getPrescriptionFileSignedUrl(
      requesterId,
      requesterRole,
      prescriptionId,
    ) {
      const requesterObjectId = parseObjectId(requesterId, "user ID");
      const prescriptionObjectId = parseObjectId(
        prescriptionId,
        "prescription ID",
      );

      if (requesterRole !== "USER" && requesterRole !== "OPERATOR") {
        throw new AppError("Forbidden", 403, "FORBIDDEN_ROLE");
      }

      const doc = await PrescriptionModel.findById(
        prescriptionObjectId,
      ).lean<PrescriptionDocument | null>();
      if (!doc) {
        throw new AppError("Prescription not found", 404);
      }

      const isPatient =
        requesterRole === "USER" &&
        doc.patientId.toString() === requesterObjectId.toString();
      const isDoctor =
        requesterRole === "OPERATOR" &&
        doc.doctorId.toString() === requesterObjectId.toString();

      if (!isPatient && !isDoctor) {
        throw new AppError(
          "Forbidden: only the patient or assigned doctor can access this prescription file",
          403,
          "FORBIDDEN_CLINICAL_FILE_ACCESS",
        );
      }

      if (!doc.file) {
        throw new AppError("No file attached to this prescription", 404);
      }

      const signedUrl = await storage.createSignedUrl(
        doc.file.storagePath,
        MEDICAL_REPORT_SIGNED_URL_TTL_SECONDS,
      );

      return {
        signedUrl,
        expiresInSeconds: MEDICAL_REPORT_SIGNED_URL_TTL_SECONDS,
        file: mapPublicClinicalFile(doc.file)!,
      };
    },

    async upsertConsultationNote(doctorId, appointmentId, input) {
      const uploadedStoragePath = input.file?.storagePath?.trim() || null;

      try {
        const doctorObjectId = await assertVerifiedDoctor(doctorId);
        const appointment = await assertAssignedAppointment(
          doctorObjectId,
          appointmentId,
        );

        const existing = await ConsultationNoteModel.findOne({
          appointmentId: appointment._id,
        }).lean<ConsultationNoteDocument | null>();

        const writtenText = input.writtenText?.trim() || null;
        const validatedFile = validateDoctorFileInput(
          doctorObjectId.toString(),
          "consultation-notes",
          input.file,
          existing ? [existing.file] : [],
        );

        if (!writtenText && !validatedFile) {
          throw new AppError(
            "Please provide written consultation notes or an uploaded file",
            400,
            "EMPTY_CONSULTATION_NOTE",
          );
        }

        if (existing) {
          if (existing.doctorId.toString() !== doctorObjectId.toString()) {
            throw new AppError(
              "Forbidden: you do not own this consultation note",
              403,
              "FORBIDDEN_DOCTOR_APPOINTMENT",
            );
          }

          const updated = await ConsultationNoteModel.findOneAndUpdate(
            { _id: existing._id, doctorId: doctorObjectId },
            {
              $set: {
                writtenText,
                file: validatedFile,
              },
            },
            { returnDocument: "after" },
          ).lean<ConsultationNoteDocument | null>();

          if (!updated) {
            throw new AppError("Failed to update consultation note", 500);
          }

          if (
            existing.file?.storagePath &&
            existing.file.storagePath !== validatedFile?.storagePath
          ) {
            await storage.deleteFile?.(existing.file.storagePath).catch(() => {});
          }

          return mapConsultationNoteDto(updated);
        }

        const created = await ConsultationNoteModel.create({
          appointmentId: appointment._id,
          doctorId: doctorObjectId,
          patientId: appointment.patientId,
          doctorName: appointment.doctorName,
          patientName: appointment.patientName,
          appointmentDate: appointment.date,
          appointmentStartTime: appointment.startTime,
          appointmentEndTime: appointment.endTime,
          writtenText,
          file: validatedFile,
        });

        return mapConsultationNoteDto(created.toObject());
      } catch (error) {
        if (uploadedStoragePath) {
          await storage.deleteFile?.(uploadedStoragePath).catch(() => {});
        }
        throw error;
      }
    },

    async listDoctorConsultationNotes(doctorId) {
      const doctorObjectId = await assertVerifiedDoctor(doctorId);
      const docs = await ConsultationNoteModel.find({
        doctorId: doctorObjectId,
      })
        .sort({ updatedAt: -1 })
        .lean<ConsultationNoteDocument[]>();
      return docs.map(mapConsultationNoteDto);
    },

    async listPatientConsultationNotes(patientId) {
      const patientObjectId = parseObjectId(patientId, "patient ID");
      const patient = await UserModel.findOne(
        { _id: patientObjectId, role: "USER" },
        { _id: 1 },
      ).lean<{ _id: Types.ObjectId } | null>();
      if (!patient) {
        throw new AppError("Forbidden: patient role required", 403, "FORBIDDEN_ROLE");
      }

      const docs = await ConsultationNoteModel.find({
        patientId: patientObjectId,
      })
        .sort({ updatedAt: -1 })
        .lean<ConsultationNoteDocument[]>();
      return docs.map(mapConsultationNoteDto);
    },

    async getConsultationNoteFileSignedUrl(
      requesterId,
      requesterRole,
      noteId,
    ) {
      const requesterObjectId = parseObjectId(requesterId, "user ID");
      const noteObjectId = parseObjectId(noteId, "consultation note ID");

      if (requesterRole !== "USER" && requesterRole !== "OPERATOR") {
        throw new AppError("Forbidden", 403, "FORBIDDEN_ROLE");
      }

      const doc = await ConsultationNoteModel.findById(
        noteObjectId,
      ).lean<ConsultationNoteDocument | null>();
      if (!doc) {
        throw new AppError("Consultation note not found", 404);
      }

      const isPatient =
        requesterRole === "USER" &&
        doc.patientId.toString() === requesterObjectId.toString();
      const isDoctor =
        requesterRole === "OPERATOR" &&
        doc.doctorId.toString() === requesterObjectId.toString();

      if (!isPatient && !isDoctor) {
        throw new AppError(
          "Forbidden: only the patient or assigned doctor can access this consultation note file",
          403,
          "FORBIDDEN_CLINICAL_FILE_ACCESS",
        );
      }

      if (!doc.file) {
        throw new AppError("No file attached to this consultation note", 404);
      }

      const signedUrl = await storage.createSignedUrl(
        doc.file.storagePath,
        MEDICAL_REPORT_SIGNED_URL_TTL_SECONDS,
      );

      return {
        signedUrl,
        expiresInSeconds: MEDICAL_REPORT_SIGNED_URL_TTL_SECONDS,
        file: mapPublicClinicalFile(doc.file)!,
      };
    },
  };
}

export const clinicalRecordsService: ClinicalRecordsService =
  createClinicalRecordsService();
