import { Types } from "mongoose";
import {
  WebsiteReviewModel,
  WEBSITE_REVIEW_REVIEWER_ROLES,
  WEBSITE_REVIEW_STATUSES,
  type WebsiteReviewDocument,
  type WebsiteReviewReviewerRole,
  type WebsiteReviewStatus,
} from "../models/website-review.model.js";
import { UserModel, type UserDocument } from "../models/user.model.js";
import type { AuthenticatedUser } from "../types/auth.js";
import { AppError } from "../utils/app-error.js";

export const DEFAULT_WEBSITE_REVIEW_PAGE = 1;
export const DEFAULT_WEBSITE_REVIEW_LIMIT = 9;
export const MAX_WEBSITE_REVIEW_LIMIT = 50;
export const WEBSITE_REVIEW_MAX_MESSAGE_LENGTH = 1000;
export const WEBSITE_REVIEW_MIN_MESSAGE_LENGTH = 5;

export const PUBLIC_WEBSITE_REVIEW_SORT_BY_VALUES = [
  "newest",
  "rating",
] as const;
export type PublicWebsiteReviewSortBy =
  (typeof PUBLIC_WEBSITE_REVIEW_SORT_BY_VALUES)[number];

export const ADMIN_WEBSITE_REVIEW_SORT_BY_VALUES = [
  "newest",
  "oldest",
  "rating",
] as const;
export type AdminWebsiteReviewSortBy =
  (typeof ADMIN_WEBSITE_REVIEW_SORT_BY_VALUES)[number];

export const WEBSITE_REVIEW_SORT_ORDER_VALUES = ["asc", "desc"] as const;
export type WebsiteReviewSortOrder =
  (typeof WEBSITE_REVIEW_SORT_ORDER_VALUES)[number];

export const WEBSITE_REVIEW_MODERATION_ACTIONS = [
  "approve",
  "deactivate",
  "reactivate",
] as const;
export type WebsiteReviewModerationAction =
  (typeof WEBSITE_REVIEW_MODERATION_ACTIONS)[number];

/** Public, privacy-safe representation returned by the homepage endpoint. */
export interface PublicWebsiteReviewDto {
  id: string;
  reviewerName: string;
  reviewerRole: WebsiteReviewReviewerRole;
  reviewerImage: string | null;
  rating: number;
  message: string;
  createdAt: string;
}

/** Representation returned after a successful submission. */
export interface SubmittedWebsiteReviewDto {
  id: string;
  status: WebsiteReviewStatus;
  rating: number;
  message: string;
  createdAt: string;
}

/** Full moderation representation. Still omits reviewer email and phone. */
export interface AdminWebsiteReviewDto extends PublicWebsiteReviewDto {
  reviewerId: string;
  status: WebsiteReviewStatus;
  updatedAt: string;
}

export interface WebsiteReviewPaginationDto {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export interface PublicWebsiteReviewsResult {
  reviews: PublicWebsiteReviewDto[];
  pagination: WebsiteReviewPaginationDto;
}

export interface AdminWebsiteReviewsResult {
  reviews: AdminWebsiteReviewDto[];
  pagination: WebsiteReviewPaginationDto;
}

export interface PublicWebsiteReviewQuery {
  page?: number;
  limit?: number;
  sortBy?: PublicWebsiteReviewSortBy;
  sortOrder?: WebsiteReviewSortOrder;
}

export interface AdminWebsiteReviewQuery {
  status?: WebsiteReviewStatus;
  search?: string;
  page?: number;
  limit?: number;
  sortBy?: AdminWebsiteReviewSortBy;
  sortOrder?: WebsiteReviewSortOrder;
}

export interface SubmitWebsiteReviewInput {
  rating: number;
  message: string;
}

export interface DeletedWebsiteReviewDto {
  id: string;
}

export interface WebsiteReviewService {
  submitReview(
    actor: AuthenticatedUser,
    input: SubmitWebsiteReviewInput,
  ): Promise<SubmittedWebsiteReviewDto>;
  listPublicReviews(
    query?: PublicWebsiteReviewQuery,
  ): Promise<PublicWebsiteReviewsResult>;
  listAdminReviews(
    query?: AdminWebsiteReviewQuery,
  ): Promise<AdminWebsiteReviewsResult>;
  moderateReview(
    reviewId: string,
    action: WebsiteReviewModerationAction,
  ): Promise<AdminWebsiteReviewDto>;
  deleteReview(reviewId: string): Promise<DeletedWebsiteReviewDto>;
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function toIsoString(value: Date | string | null | undefined): string {
  if (!value) {
    return new Date(0).toISOString();
  }

  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

/**
 * Validates and converts a route parameter to a MongoDB ObjectId.
 * Rejects non 24-hex identifiers before any database call.
 */
export function parseWebsiteReviewObjectId(
  id: string,
  label = "review ID",
): Types.ObjectId {
  if (!/^[a-fA-F0-9]{24}$/.test(id) || !Types.ObjectId.isValid(id)) {
    throw new AppError(`Invalid ${label}`, 400, "INVALID_WEBSITE_REVIEW_ID");
  }

  return new Types.ObjectId(id);
}

export function normalizeWebsiteReviewPagination(
  query: Pick<PublicWebsiteReviewQuery, "page" | "limit"> = {},
): { page: number; limit: number } {
  const page = Math.max(
    1,
    Math.floor(query.page ?? DEFAULT_WEBSITE_REVIEW_PAGE),
  );
  const limit = Math.min(
    MAX_WEBSITE_REVIEW_LIMIT,
    Math.max(1, Math.floor(query.limit ?? DEFAULT_WEBSITE_REVIEW_LIMIT)),
  );

  return { page, limit };
}

export function buildWebsiteReviewPagination(
  page: number,
  limit: number,
  total: number,
): WebsiteReviewPaginationDto {
  return {
    page,
    limit,
    total,
    totalPages: total === 0 ? 0 : Math.ceil(total / limit),
  };
}

export function resolveWebsiteReviewSort(
  sortBy: AdminWebsiteReviewSortBy | PublicWebsiteReviewSortBy = "newest",
  sortOrder: WebsiteReviewSortOrder | undefined = undefined,
): Record<string, 1 | -1> {
  if (sortBy === "oldest") {
    return { createdAt: 1, _id: 1 };
  }

  if (sortBy === "rating") {
    return {
      rating: sortOrder === "asc" ? 1 : -1,
      createdAt: -1,
      _id: -1,
    };
  }

  return { createdAt: sortOrder === "asc" ? 1 : -1, _id: -1 };
}

/** Strips every private field before a review is exposed publicly. */
export function buildPublicWebsiteReviewDto(
  review: Pick<
    WebsiteReviewDocument,
    | "_id"
    | "reviewerName"
    | "reviewerRole"
    | "reviewerImage"
    | "rating"
    | "message"
    | "createdAt"
  >,
): PublicWebsiteReviewDto {
  return {
    id: review._id.toString(),
    reviewerName: review.reviewerName,
    reviewerRole: review.reviewerRole,
    reviewerImage: review.reviewerImage ?? null,
    rating: review.rating,
    message: review.message,
    createdAt: toIsoString(review.createdAt),
  };
}

export function buildSubmittedWebsiteReviewDto(
  review: Pick<
    WebsiteReviewDocument,
    "_id" | "status" | "rating" | "message" | "createdAt"
  >,
): SubmittedWebsiteReviewDto {
  return {
    id: review._id.toString(),
    status: review.status,
    rating: review.rating,
    message: review.message,
    createdAt: toIsoString(review.createdAt),
  };
}

export function buildAdminWebsiteReviewDto(
  review: Pick<
    WebsiteReviewDocument,
    | "_id"
    | "reviewerId"
    | "reviewerName"
    | "reviewerRole"
    | "reviewerImage"
    | "rating"
    | "message"
    | "status"
    | "createdAt"
    | "updatedAt"
  >,
): AdminWebsiteReviewDto {
  return {
    ...buildPublicWebsiteReviewDto(review),
    reviewerId: review.reviewerId.toString(),
    status: review.status,
    updatedAt: toIsoString(review.updatedAt),
  };
}

/**
 * Enforces moderation state transitions:
 * PENDING -> ACTIVE (approve), ACTIVE -> INACTIVE (deactivate),
 * INACTIVE -> ACTIVE (reactivate). Deleted reviews cannot reach this point.
 */
export function resolveModerationStatus(
  currentStatus: WebsiteReviewStatus,
  action: WebsiteReviewModerationAction,
): WebsiteReviewStatus {
  if (action === "approve") {
    if (currentStatus !== "PENDING") {
      throw new AppError(
        `Website review cannot be approved because it is already ${currentStatus}`,
        409,
        "WEBSITE_REVIEW_INVALID_TRANSITION",
      );
    }
    return "ACTIVE";
  }

  if (action === "deactivate") {
    if (currentStatus !== "ACTIVE") {
      throw new AppError(
        `Website review cannot be deactivated because it is ${currentStatus}`,
        409,
        "WEBSITE_REVIEW_INVALID_TRANSITION",
      );
    }
    return "INACTIVE";
  }

  if (currentStatus !== "INACTIVE") {
    throw new AppError(
      `Website review cannot be reactivated because it is ${currentStatus}`,
      409,
      "WEBSITE_REVIEW_INVALID_TRANSITION",
    );
  }

  return "ACTIVE";
}

function normalizeReviewerRole(role: string): WebsiteReviewReviewerRole | null {
  return (WEBSITE_REVIEW_REVIEWER_ROLES as readonly string[]).includes(role)
    ? (role as WebsiteReviewReviewerRole)
    : null;
}

function assertValidReviewInput(input: SubmitWebsiteReviewInput): {
  rating: number;
  message: string;
} {
  const ratingValid =
    typeof input.rating === "number" &&
    Number.isInteger(input.rating) &&
    input.rating >= 1 &&
    input.rating <= 5;

  if (!ratingValid) {
    throw new AppError(
      "Rating must be an integer between 1 and 5",
      400,
      "INVALID_WEBSITE_REVIEW_RATING",
    );
  }

  const message = typeof input.message === "string" ? input.message.trim() : "";

  if (message.length < WEBSITE_REVIEW_MIN_MESSAGE_LENGTH) {
    throw new AppError(
      `Review message must be at least ${WEBSITE_REVIEW_MIN_MESSAGE_LENGTH} characters`,
      400,
      "INVALID_WEBSITE_REVIEW_MESSAGE",
    );
  }

  if (message.length > WEBSITE_REVIEW_MAX_MESSAGE_LENGTH) {
    throw new AppError(
      `Review message must be ${WEBSITE_REVIEW_MAX_MESSAGE_LENGTH} characters or fewer`,
      400,
      "INVALID_WEBSITE_REVIEW_MESSAGE",
    );
  }

  return { rating: input.rating, message };
}

function parseWebsiteReviewQueryFilters(query: AdminWebsiteReviewQuery): {
  filter: Record<string, unknown>;
  page: number;
  limit: number;
  sort: Record<string, 1 | -1>;
} {
  const { page, limit } = normalizeWebsiteReviewPagination(query);
  const filter: Record<string, unknown> = {};

  if (query.status) {
    if (!WEBSITE_REVIEW_STATUSES.includes(query.status)) {
      throw new AppError("Invalid review status", 400);
    }
    filter.status = query.status;
  }

  const search = query.search?.trim();
  if (search) {
    const regex = new RegExp(escapeRegex(search), "i");
    filter.$or = [{ reviewerName: regex }, { message: regex }];
  }

  const sort = resolveWebsiteReviewSort(query.sortBy ?? "newest", query.sortOrder);

  return { filter, page, limit, sort };
}

export const websiteReviewService: WebsiteReviewService = {
  async submitReview(
    actor: AuthenticatedUser,
    input: SubmitWebsiteReviewInput,
  ): Promise<SubmittedWebsiteReviewDto> {
    const reviewerId = parseWebsiteReviewObjectId(actor.id, "reviewer ID");
    const { rating, message } = assertValidReviewInput(input);

    // Identity comes from the authenticated account record, never from the
    // request body. This also guards against stale role claims in the token.
    const account = await UserModel.findById(reviewerId, {
      name: 1,
      image: 1,
      role: 1,
      suspended: 1,
    }).lean<
      Pick<UserDocument, "name" | "image" | "role" | "suspended"> | null
    >();

    if (!account) {
      throw new AppError(
        "Unauthorized: reviewer account not found",
        401,
        "REVIEWER_ACCOUNT_NOT_FOUND",
      );
    }

    if (account.suspended === true) {
      throw new AppError(
        "Forbidden: suspended accounts cannot submit website reviews",
        403,
      );
    }

    const reviewerRole = normalizeReviewerRole(account.role);
    if (!reviewerRole) {
      throw new AppError(
        "Forbidden: only patients and doctors can submit website reviews",
        403,
      );
    }

    const fallbackName =
      reviewerRole === "OPERATOR" ? "CareNest Doctor" : "CareNest Patient";
    const reviewerName = (
      account.name?.trim() ||
      actor.name?.trim() ||
      fallbackName
    ).slice(0, 120);

    const created = await WebsiteReviewModel.create({
      reviewerId,
      reviewerName,
      reviewerRole,
      reviewerImage: account.image ?? null,
      rating,
      message,
      status: "PENDING",
    });

    return buildSubmittedWebsiteReviewDto(created);
  },

  async listPublicReviews(
    query: PublicWebsiteReviewQuery = {},
  ): Promise<PublicWebsiteReviewsResult> {
    const { page, limit } = normalizeWebsiteReviewPagination(query);
    const sort = resolveWebsiteReviewSort(
      query.sortBy ?? "newest",
      query.sortOrder,
    );
    const filter = { status: "ACTIVE" as const };

    const [total, reviews] = await Promise.all([
      WebsiteReviewModel.countDocuments(filter),
      WebsiteReviewModel.find(filter)
        .sort(sort)
        .skip((page - 1) * limit)
        .limit(limit)
        .lean<WebsiteReviewDocument[]>(),
    ]);

    return {
      reviews: reviews.map(buildPublicWebsiteReviewDto),
      pagination: buildWebsiteReviewPagination(page, limit, total),
    };
  },

  async listAdminReviews(
    query: AdminWebsiteReviewQuery = {},
  ): Promise<AdminWebsiteReviewsResult> {
    const { filter, page, limit, sort } = parseWebsiteReviewQueryFilters(query);

    const [total, reviews] = await Promise.all([
      WebsiteReviewModel.countDocuments(filter),
      WebsiteReviewModel.find(filter)
        .sort(sort)
        .skip((page - 1) * limit)
        .limit(limit)
        .lean<WebsiteReviewDocument[]>(),
    ]);

    return {
      reviews: reviews.map(buildAdminWebsiteReviewDto),
      pagination: buildWebsiteReviewPagination(page, limit, total),
    };
  },

  async moderateReview(
    reviewId: string,
    action: WebsiteReviewModerationAction,
  ): Promise<AdminWebsiteReviewDto> {
    const reviewObjectId = parseWebsiteReviewObjectId(reviewId);

    const existing = await WebsiteReviewModel.findById(reviewObjectId).lean<
      WebsiteReviewDocument | null
    >();

    if (!existing) {
      throw new AppError(
        "Website review not found",
        404,
        "WEBSITE_REVIEW_NOT_FOUND",
      );
    }

    const nextStatus = resolveModerationStatus(existing.status, action);

    // Guard the update with the status we validated so concurrent moderation
    // requests cannot overwrite each other.
    const updated = await WebsiteReviewModel.findOneAndUpdate(
      { _id: reviewObjectId, status: existing.status },
      { $set: { status: nextStatus } },
      { returnDocument: "after" },
    ).lean<WebsiteReviewDocument | null>();

    if (!updated) {
      throw new AppError(
        "Website review was modified by another request. Please refresh and try again.",
        409,
        "WEBSITE_REVIEW_CONFLICT",
      );
    }

    return buildAdminWebsiteReviewDto(updated);
  },

  async deleteReview(reviewId: string): Promise<DeletedWebsiteReviewDto> {
    const reviewObjectId = parseWebsiteReviewObjectId(reviewId);

    // Physical deletion: removes the document permanently from MongoDB.
    const deleted = await WebsiteReviewModel.findByIdAndDelete(
      reviewObjectId,
    ).lean<WebsiteReviewDocument | null>();

    if (!deleted) {
      throw new AppError(
        "Website review not found",
        404,
        "WEBSITE_REVIEW_NOT_FOUND",
      );
    }

    return { id: deleted._id.toString() };
  },
};
