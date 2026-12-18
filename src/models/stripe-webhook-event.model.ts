import mongoose, { Schema, type Types } from "mongoose";

export const WEBHOOK_EVENT_STATUSES = [
  "PROCESSING",
  "PROCESSED",
  "FAILED",
] as const;

export type WebhookEventStatus = (typeof WEBHOOK_EVENT_STATUSES)[number];

export interface StripeWebhookEventDocument {
  _id: Types.ObjectId;
  eventId: string;
  eventType: string;
  status: WebhookEventStatus;
  lastError?: string | null;
  processedAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

const stripeWebhookEventSchema = new Schema<StripeWebhookEventDocument>(
  {
    eventId: { type: String, required: true, unique: true },
    eventType: { type: String, required: true },
    status: {
      type: String,
      enum: WEBHOOK_EVENT_STATUSES,
      required: true,
      default: "PROCESSING",
    },
    lastError: { type: String, default: null },
    processedAt: { type: Date, required: true, default: Date.now },
  },
  {
    collection: "stripeWebhookEvents",
    timestamps: true,
  },
);

stripeWebhookEventSchema.index({ status: 1, updatedAt: -1 });

export const StripeWebhookEventModel =
  (mongoose.models.StripeWebhookEvent as
    | mongoose.Model<StripeWebhookEventDocument>
    | undefined) ??
  mongoose.model<StripeWebhookEventDocument>(
    "StripeWebhookEvent",
    stripeWebhookEventSchema,
    "stripeWebhookEvents",
  );
