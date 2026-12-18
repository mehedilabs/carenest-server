import mongoose, { Schema, type Types } from "mongoose";

export const PAYMENT_STATUSES = [
  "PENDING",
  "PAID",
  "FAILED",
  "EXPIRED",
  "REFUNDED",
] as const;

export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

export const REFUND_STATUSES = [
  "NONE",
  "PENDING",
  "SUCCEEDED",
  "FAILED",
] as const;

export type RefundStatus = (typeof REFUND_STATUSES)[number];

export interface PaymentDocument {
  _id: Types.ObjectId;
  appointmentId: Types.ObjectId;
  patientId: Types.ObjectId;
  doctorId: Types.ObjectId;
  amount: number;
  currency: string;
  stripeCheckoutSessionId: string;
  stripeCheckoutUrl: string;
  stripePaymentIntentId?: string | null;
  status: PaymentStatus;
  refundStatus: RefundStatus;
  stripeRefundId?: string | null;
  refundReason?: string | null;
  transactionRef?: string | null;
  paidAt?: Date | null;
  refundedAt?: Date | null;
  dismissedAt?: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

const paymentSchema = new Schema<PaymentDocument>(
  {
    appointmentId: {
      type: Schema.Types.ObjectId,
      ref: "Appointment",
      required: true,
    },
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
    amount: { type: Number, required: true },
    currency: { type: String, required: true, lowercase: true },
    stripeCheckoutSessionId: { type: String, required: true, unique: true },
    stripeCheckoutUrl: { type: String, required: true },
    stripePaymentIntentId: { type: String, default: null },
    status: {
      type: String,
      enum: PAYMENT_STATUSES,
      required: true,
      default: "PENDING",
    },
    refundStatus: {
      type: String,
      enum: REFUND_STATUSES,
      required: true,
      default: "NONE",
    },
    stripeRefundId: { type: String, default: null },
    refundReason: { type: String, default: null },
    transactionRef: { type: String, default: null },
    paidAt: { type: Date, default: null },
    refundedAt: { type: Date, default: null },
    dismissedAt: { type: Date, default: null },
  },
  {
    collection: "payments",
    timestamps: true,
  },
);

paymentSchema.index({ patientId: 1, createdAt: -1 });
paymentSchema.index({ appointmentId: 1, status: 1 });
paymentSchema.index(
  { appointmentId: 1 },
  {
    name: "unique_paid_payment_per_appointment",
    unique: true,
    partialFilterExpression: { status: "PAID" },
  },
);
paymentSchema.index(
  { appointmentId: 1 },
  {
    name: "unique_pending_payment_per_appointment",
    unique: true,
    partialFilterExpression: { status: "PENDING" },
  },
);

export const PaymentModel =
  (mongoose.models.Payment as mongoose.Model<PaymentDocument> | undefined) ??
  mongoose.model<PaymentDocument>("Payment", paymentSchema, "payments");
