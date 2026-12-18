import mongoose, { Schema, type Types } from "mongoose";
import { SLOT_MODES, type SlotMode } from "./slot.model.js";
import type { MedicalReportMimeType } from "../utils/supabase-storage.js";

export interface AppointmentMedicalReportFile {
  fileId: string;
  storagePath: string;
  originalName: string;
  mimeType: MedicalReportMimeType;
  sizeBytes: number;
  uploadedAt: Date;
}

export interface AppointmentMedicalReports {
  notes?: string | null;
  reportUrl?: string | null;
  files: AppointmentMedicalReportFile[];
}

export interface AppointmentMedicalDetails {
  patientPhone?: string | null;
  reasonForVisit: string;
  symptomsDescription: string;
  symptomDuration?: string | null;
  medicalHistory?: string | null;
  currentMedications?: string | null;
  allergies?: string | null;
  medicalReports?: AppointmentMedicalReports | null;
}

export const APPOINTMENT_STATUSES = [
  "PENDING_PAYMENT",
  "PENDING",
  "CONFIRMED",
  "IN_PROGRESS",
  "COMPLETED",
  "CANCELLED",
  "EXPIRED",
] as const;

export type AppointmentStatus = (typeof APPOINTMENT_STATUSES)[number];

export const ATTENDANCE_STATUSES = [
  "NOT_MARKED",
  "PRESENT",
  "ABSENT",
] as const;

export type AttendanceStatus = (typeof ATTENDANCE_STATUSES)[number];

export interface AppointmentDocument {
  _id: Types.ObjectId;
  patientId: Types.ObjectId;
  doctorId: Types.ObjectId;
  slotId: Types.ObjectId;
  doctorName: string;
  patientName: string;
  date: string;
  startTime: string;
  endTime: string;
  consultationFee: number;
  mode: SlotMode;
  status: AppointmentStatus;
  attendanceStatus?: AttendanceStatus;
  attendanceMarkedAt?: Date | null;
  startedAt?: Date | null;
  completedAt?: Date | null;
  patientRating?: number | null;
  patientReview?: string | null;
  reviewedAt?: Date | null;
  expiresAt?: Date | null;
  cancelledAt?: Date | null;
  dismissedAt?: Date | null;
  paymentId?: Types.ObjectId | null;
  stripeCheckoutSessionId?: string | null;
  paidAt?: Date | null;
  medicalDetails?: AppointmentMedicalDetails | null;
  createdAt: Date;
  updatedAt: Date;
}

const medicalReportFileSchema = new Schema<AppointmentMedicalReportFile>(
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

const medicalReportsSchema = new Schema<AppointmentMedicalReports>(
  {
    notes: { type: String, default: null },
    reportUrl: { type: String, default: null },
    files: { type: [medicalReportFileSchema], default: [] },
  },
  { _id: false },
);

const medicalDetailsSchema = new Schema<AppointmentMedicalDetails>(
  {
    patientPhone: { type: String, default: null },
    reasonForVisit: { type: String, required: true },
    symptomsDescription: { type: String, required: true },
    symptomDuration: { type: String, default: null },
    medicalHistory: { type: String, default: null },
    currentMedications: { type: String, default: null },
    allergies: { type: String, default: null },
    medicalReports: { type: medicalReportsSchema, default: null },
  },
  { _id: false },
);

const appointmentSchema = new Schema<AppointmentDocument>(
  {
    patientId: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    doctorId: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    slotId: {
      type: Schema.Types.ObjectId,
      ref: "Slot",
      required: true,
    },
    doctorName: { type: String, required: true },
    patientName: { type: String, required: true },
    date: { type: String, required: true },
    startTime: { type: String, required: true },
    endTime: { type: String, required: true },
    consultationFee: { type: Number, required: true },
    mode: { type: String, enum: SLOT_MODES, required: true },
    status: {
      type: String,
      enum: APPOINTMENT_STATUSES,
      required: true,
      default: "PENDING_PAYMENT",
    },
    attendanceStatus: {
      type: String,
      enum: ATTENDANCE_STATUSES,
      required: true,
      default: "NOT_MARKED",
    },
    attendanceMarkedAt: { type: Date, default: null },
    startedAt: { type: Date, default: null },
    completedAt: { type: Date, default: null },
    patientRating: { type: Number, min: 1, max: 5, default: null },
    patientReview: { type: String, maxlength: 1000, default: null },
    reviewedAt: { type: Date, default: null },
    expiresAt: { type: Date, default: null },
    cancelledAt: { type: Date, default: null },
    dismissedAt: { type: Date, default: null },
    paymentId: { type: Schema.Types.ObjectId, ref: "Payment", default: null },
    stripeCheckoutSessionId: { type: String, default: null },
    paidAt: { type: Date, default: null },
    medicalDetails: { type: medicalDetailsSchema, default: null },
  },
  {
    collection: "appointments",
    timestamps: true,
  },
);

appointmentSchema.index({ patientId: 1, createdAt: -1 });
appointmentSchema.index({ doctorId: 1, date: 1, startTime: 1 });
appointmentSchema.index({ status: 1, expiresAt: 1 });
appointmentSchema.index(
  { slotId: 1 },
  {
    unique: true,
    partialFilterExpression: {
      status: {
        $in: [
          "PENDING_PAYMENT",
          "PENDING",
          "CONFIRMED",
          "IN_PROGRESS",
          "COMPLETED",
        ],
      },
    },
  },
);

export const AppointmentModel =
  (mongoose.models.Appointment as mongoose.Model<AppointmentDocument> | undefined) ??
  mongoose.model<AppointmentDocument>(
    "Appointment",
    appointmentSchema,
    "appointments",
  );
