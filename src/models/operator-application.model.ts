import mongoose, { Schema, type Types } from "mongoose";

export const OPERATOR_APPLICATION_STATUSES = [
  "PENDING",
  "APPROVED",
  "REJECTED",
] as const;

export type OperatorApplicationStatus =
  (typeof OPERATOR_APPLICATION_STATUSES)[number];

export interface OperatorApplicationDocument {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  status: OperatorApplicationStatus;
  department: string;
  specialtyTitle: string;
  bmdcLicenseNumber: string;
  consultationFee: number;
  clinicAffiliation: string;
  city: string;
  licenseDocumentUrl: string;
  reviewedBy?: Types.ObjectId | null;
  reviewedAt?: Date | null;
  rejectionReason?: string | null;
  lastSlotMutationAt?: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

const operatorApplicationSchema = new Schema<OperatorApplicationDocument>(
  {
    userId: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
      unique: true,
    },
    status: {
      type: String,
      enum: OPERATOR_APPLICATION_STATUSES,
      required: true,
      default: "PENDING",
    },
    department: { type: String, required: true },
    specialtyTitle: { type: String, required: true },
    bmdcLicenseNumber: { type: String, required: true },
    consultationFee: { type: Number, required: true },
    clinicAffiliation: { type: String, required: true },
    city: { type: String, required: true },
    licenseDocumentUrl: { type: String, required: true },
    reviewedBy: { type: Schema.Types.ObjectId, ref: "User", default: null },
    reviewedAt: { type: Date, default: null },
    rejectionReason: { type: String, default: null },
    lastSlotMutationAt: { type: Date, default: null },
  },
  {
    collection: "operatorApplications",
    timestamps: true,
  },
);

operatorApplicationSchema.index({
  status: 1,
  department: 1,
  city: 1,
  updatedAt: -1,
});

export const OperatorApplicationModel =
  (mongoose.models.OperatorApplication as
    | mongoose.Model<OperatorApplicationDocument>
    | undefined) ??
  mongoose.model<OperatorApplicationDocument>(
    "OperatorApplication",
    operatorApplicationSchema,
    "operatorApplications",
  );
