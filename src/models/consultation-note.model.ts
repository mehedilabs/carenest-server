import mongoose, { Schema, type Types } from "mongoose";
import {
  clinicalFileSchema,
  type ClinicalStoredFile,
} from "./prescription.model.js";

export interface ConsultationNoteDocument {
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
  file?: ClinicalStoredFile | null;
  createdAt: Date;
  updatedAt: Date;
}

const consultationNoteSchema = new Schema<ConsultationNoteDocument>(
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
    file: { type: clinicalFileSchema, default: null },
  },
  {
    collection: "consultation_notes",
    timestamps: true,
  },
);

consultationNoteSchema.index({ doctorId: 1, updatedAt: -1 });
consultationNoteSchema.index({ patientId: 1, updatedAt: -1 });

export const ConsultationNoteModel =
  (mongoose.models
    .ConsultationNote as mongoose.Model<ConsultationNoteDocument> | undefined) ??
  mongoose.model<ConsultationNoteDocument>(
    "ConsultationNote",
    consultationNoteSchema,
    "consultation_notes",
  );
