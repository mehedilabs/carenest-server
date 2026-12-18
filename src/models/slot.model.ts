import mongoose, { Schema, type Types } from "mongoose";

export const SLOT_MODES = ["IN_PERSON", "ONLINE"] as const;

export type SlotMode = (typeof SLOT_MODES)[number];

export interface SlotDocument {
  _id: Types.ObjectId;
  doctorId: Types.ObjectId;
  doctorName: string;
  clinicAffiliation: string;
  date: string;
  startTime: string;
  endTime: string;
  startMinutes: number;
  endMinutes: number;
  consultationFee: number;
  mode: SlotMode;
  isBooked: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const slotSchema = new Schema<SlotDocument>(
  {
    doctorId: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    doctorName: { type: String, required: true },
    clinicAffiliation: { type: String, required: true },
    date: { type: String, required: true },
    startTime: { type: String, required: true },
    endTime: { type: String, required: true },
    startMinutes: { type: Number, required: true },
    endMinutes: { type: Number, required: true },
    consultationFee: { type: Number, required: true },
    mode: { type: String, enum: SLOT_MODES, required: true },
    isBooked: { type: Boolean, required: true, default: false },
  },
  {
    collection: "slots",
    timestamps: true,
  },
);

slotSchema.index({ doctorId: 1, date: 1, startMinutes: 1 });
slotSchema.index(
  { doctorId: 1, date: 1, startTime: 1, endTime: 1 },
  { unique: true },
);

export const SlotModel =
  (mongoose.models.Slot as mongoose.Model<SlotDocument> | undefined) ??
  mongoose.model<SlotDocument>("Slot", slotSchema, "slots");
