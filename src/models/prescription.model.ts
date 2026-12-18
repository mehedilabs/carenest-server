import mongoose, { Schema, type Types } from "mongoose";
import type { MedicalReportMimeType } from "../utils/supabase-storage.js";

export interface ClinicalStoredFile {
  fileId: string;
  storagePath: string;
  originalName: string;
  mimeType: MedicalReportMimeType;
  sizeBytes: number;
  uploadedAt: Date;
}

export interface PrescriptionVersionEntry {
  version: number;
  writtenText?: string | null;
  externalUrl?: string | null;
  file?: ClinicalStoredFile | null;
  updatedAt: Date;
  updatedBy: Types.ObjectId;
}

export interface PrescriptionDocument {
  _id: Types.ObjectId;
  appointmentId: Types.ObjectId;
  doctorId: Types.ObjectId;
  patientId: Types.ObjectId;
  doctorName: string;
  patientName: string;
  appointmentDate: string;
  appointmentStartTime: string;
  appointmentEndTime: string;
  writtenText?: string | null;
  externalUrl?: string | null;
  file?: ClinicalStoredFile | null;
  currentVersion: number;
  versions: PrescriptionVersionEntry[];
  createdAt: Date;
  updatedAt: Date;
}

export const clinicalFileSchema = new Schema<ClinicalStoredFile>(
  {
    fileId: { type: String, required: true },
    storagePath: { type: String, required: true },
    originalName: { type: String, required: true },
    mimeType: {
      type: String,
      enum: ["image/jpeg", "image/png", "image/webp", "application/pdf"],
      required: true,
    },
    sizeBytes: { type: Number, required: true },
    uploadedAt: { type: Date, required: true },
  },
  { _id: false },
);

const prescriptionVersionSchema = new Schema<PrescriptionVersionEntry>(
  {
    version: { type: Number, required: true },
    writtenText: { type: String, default: null },
    externalUrl: { type: String, default: null },
    file: { type: clinicalFileSchema, default: null },
    updatedAt: { type: Date, required: true },
    updatedBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
  },
  { _id: false },
);

const prescriptionSchema = new Schema<PrescriptionDocument>(
  {
    appointmentId: {
      type: Schema.Types.ObjectId,
      ref: "Appointment",
      required: true,
      unique: true,
    },
    doctorId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    patientId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    doctorName: { type: String, required: true },
    patientName: { type: String, required: true },
    appointmentDate: { type: String, required: true },
    appointmentStartTime: { type: String, required: true },
    appointmentEndTime: { type: String, required: true },
    writtenText: { type: String, default: null },
    externalUrl: { type: String, default: null },
    file: { type: clinicalFileSchema, default: null },
    currentVersion: { type: Number, required: true, default: 1 },
    versions: { type: [prescriptionVersionSchema], default: [] },
  },
  {
    collection: "prescriptions",
    timestamps: true,
  },
);

prescriptionSchema.index({ doctorId: 1, updatedAt: -1 });
prescriptionSchema.index({ patientId: 1, updatedAt: -1 });

export const PrescriptionModel =
  (mongoose.models.Prescription as mongoose.Model<PrescriptionDocument> | undefined) ??
  mongoose.model<PrescriptionDocument>(
    "Prescription",
    prescriptionSchema,
    "prescriptions",
  );
