import mongoose, { Schema, type Types } from "mongoose";

export const WEBSITE_REVIEW_STATUSES = [
  "PENDING",
  "ACTIVE",
  "INACTIVE",
] as const;

export type WebsiteReviewStatus = (typeof WEBSITE_REVIEW_STATUSES)[number];

export const WEBSITE_REVIEW_REVIEWER_ROLES = ["USER", "OPERATOR"] as const;

export type WebsiteReviewReviewerRole =
  (typeof WEBSITE_REVIEW_REVIEWER_ROLES)[number];

export interface WebsiteReviewDocument {
  _id: Types.ObjectId;
  reviewerId: Types.ObjectId;
  reviewerName: string;
  reviewerRole: WebsiteReviewReviewerRole;
  reviewerImage: string | null;
  rating: number;
  message: string;
  status: WebsiteReviewStatus;
  createdAt: Date;
  updatedAt: Date;
}

const websiteReviewSchema = new Schema<WebsiteReviewDocument>(
  {
    reviewerId: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    reviewerName: {
      type: String,
      required: true,
      trim: true,
      maxlength: 120,
    },
    reviewerRole: {
      type: String,
      enum: WEBSITE_REVIEW_REVIEWER_ROLES,
      required: true,
    },
    reviewerImage: {
      type: String,
      default: null,
    },
    rating: {
      type: Number,
      required: true,
      min: 1,
      max: 5,
    },
    message: {
      type: String,
      required: true,
      trim: true,
      maxlength: 1000,
    },
    status: {
      type: String,
      enum: WEBSITE_REVIEW_STATUSES,
      required: true,
      default: "PENDING",
    },
  },
  {
    collection: "website_reviews",
    timestamps: true,
  },
);

// Multiple reviews per reviewer are allowed, so reviewerId is intentionally
// non-unique. Moderation and public listing queries filter by status.
websiteReviewSchema.index({ status: 1, createdAt: -1 });
websiteReviewSchema.index({ status: 1, rating: -1, createdAt: -1 });
websiteReviewSchema.index({ reviewerId: 1, createdAt: -1 });

export const WebsiteReviewModel =
  (mongoose.models.WebsiteReview as
    | mongoose.Model<WebsiteReviewDocument>
    | undefined) ??
  mongoose.model<WebsiteReviewDocument>(
    "WebsiteReview",
    websiteReviewSchema,
    "website_reviews",
  );
