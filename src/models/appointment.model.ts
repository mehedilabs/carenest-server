import mongoose, { Schema, type Types } from "mongoose";
import { SLOT_MODES, type SlotMode } from "./slot.model.js";

export const APPOINTMENT_STATUSES = [
  "PENDING_PAYMENT",
  "PENDING",
  "CONFIRMED",
  "COMPLETED",
  "CANCELLED",
  "EXPIRED",
] as const;

export type AppointmentStatus = (typeof APPOINTMENT_STATUSES)[number];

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
  expiresAt?: Date | null;
  cancelledAt?: Date | null;
  dismissedAt?: Date | null;
  paymentId?: Types.ObjectId | null;
  stripeCheckoutSessionId?: string | null;
  paidAt?: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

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
    expiresAt: { type: Date, default: null },
    cancelledAt: { type: Date, default: null },
    dismissedAt: { type: Date, default: null },
    paymentId: { type: Schema.Types.ObjectId, ref: "Payment", default: null },
    stripeCheckoutSessionId: { type: String, default: null },
    paidAt: { type: Date, default: null },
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
      status: { $in: ["PENDING_PAYMENT", "PENDING", "CONFIRMED", "COMPLETED"] },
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
