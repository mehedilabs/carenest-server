import type { NextFunction, Request, Response } from "express";
import { z } from "zod";
import { WEBSITE_REVIEW_STATUSES } from "../models/website-review.model.js";
import {
  ADMIN_WEBSITE_REVIEW_SORT_BY_VALUES,
  DEFAULT_WEBSITE_REVIEW_LIMIT,
  DEFAULT_WEBSITE_REVIEW_PAGE,
  MAX_WEBSITE_REVIEW_LIMIT,
  PUBLIC_WEBSITE_REVIEW_SORT_BY_VALUES,
  WEBSITE_REVIEW_MAX_MESSAGE_LENGTH,
  WEBSITE_REVIEW_MIN_MESSAGE_LENGTH,
  WEBSITE_REVIEW_SORT_ORDER_VALUES,
  type AdminWebsiteReviewQuery,
  type PublicWebsiteReviewQuery,
  type SubmitWebsiteReviewInput,
  type WebsiteReviewService,
} from "../services/website-review.service.js";
import { sendError, sendSuccess } from "../utils/api-response.js";

const optionalTrimmedString = (maxLength: number, label: string) =>
  z.preprocess(
    (value) => {
      if (typeof value !== "string") {
        return value;
      }
      const trimmed = value.trim();
      return trimmed.length === 0 ? undefined : trimmed;
    },
    z
      .string()
      .max(maxLength, `${label} must be ${maxLength} characters or fewer`)
      .optional(),
  );

const positiveIntQuery = (
  defaultValue: number,
  maxValue: number | null,
  label: string,
) =>
  z.preprocess(
    (value) => {
      if (value === undefined || value === "") {
        return defaultValue;
      }
      if (typeof value === "string") {
        if (!/^\d+$/.test(value.trim())) {
          return Number.NaN;
        }
        return Number(value.trim());
      }
      return value;
    },
    maxValue === null
      ? z
          .number()
          .int(`${label} must be a positive integer`)
          .min(1, `${label} must be at least 1`)
      : z
          .number()
          .int(`${label} must be a positive integer`)
          .min(1, `${label} must be at least 1`)
          .max(maxValue, `${label} must be at most ${maxValue}`),
  );

const optionalSortValue = <T extends readonly [string, ...string[]]>(
  values: T,
  label: string,
) =>
  z.preprocess(
    (value) => {
      if (typeof value === "string") {
        const trimmed = value.trim().toLowerCase();
        return trimmed.length === 0 ? undefined : trimmed;
      }
      return value;
    },
    z.enum(values, { error: `${label} is invalid` }).optional(),
  );

const optionalStatusQuery = z.preprocess(
  (value) => {
    if (typeof value === "string") {
      const trimmed = value.trim().toUpperCase();
      return trimmed.length === 0 ? undefined : trimmed;
    }
    return value;
  },
  z.enum(WEBSITE_REVIEW_STATUSES, { error: "Status is invalid" }).optional(),
);

/**
 * Strict submission body. Fields such as `status`, `reviewerName`,
 * `reviewerId`, `reviewerEmail`, or `role` are rejected rather than accepted.
 */
export const submitWebsiteReviewBodySchema = z
  .object({
    rating: z
      .number({ error: "Rating must be a number" })
      .int("Rating must be a whole number")
      .min(1, "Rating must be at least 1")
      .max(5, "Rating must be at most 5"),
    message: z
      .string({ error: "Review message must be a string" })
      .trim()
      .min(
        WEBSITE_REVIEW_MIN_MESSAGE_LENGTH,
        `Review message must be at least ${WEBSITE_REVIEW_MIN_MESSAGE_LENGTH} characters`,
      )
      .max(
        WEBSITE_REVIEW_MAX_MESSAGE_LENGTH,
        `Review message must be at most ${WEBSITE_REVIEW_MAX_MESSAGE_LENGTH} characters`,
      ),
  })
  .strict();

export const listPublicWebsiteReviewsQuerySchema = z.object({
  page: positiveIntQuery(DEFAULT_WEBSITE_REVIEW_PAGE, null, "Page"),
  limit: positiveIntQuery(
    DEFAULT_WEBSITE_REVIEW_LIMIT,
    MAX_WEBSITE_REVIEW_LIMIT,
    "Limit",
  ),
  sortBy: optionalSortValue(
    PUBLIC_WEBSITE_REVIEW_SORT_BY_VALUES,
    "Sort field",
  ),
  sortOrder: optionalSortValue(
    WEBSITE_REVIEW_SORT_ORDER_VALUES,
    "Sort order",
  ),
});

export const listAdminWebsiteReviewsQuerySchema = z.object({
  search: optionalTrimmedString(120, "Search query"),
  status: optionalStatusQuery,
  page: positiveIntQuery(DEFAULT_WEBSITE_REVIEW_PAGE, null, "Page"),
  limit: positiveIntQuery(
    DEFAULT_WEBSITE_REVIEW_LIMIT,
    MAX_WEBSITE_REVIEW_LIMIT,
    "Limit",
  ),
  sortBy: optionalSortValue(ADMIN_WEBSITE_REVIEW_SORT_BY_VALUES, "Sort field"),
  sortOrder: optionalSortValue(
    WEBSITE_REVIEW_SORT_ORDER_VALUES,
    "Sort order",
  ),
});

export function createWebsiteReviewController(service: WebsiteReviewService) {
  return {
    /** GET /api/v1/website-reviews — public ACTIVE-only listing. */
    listPublicReviews: async (
      req: Request,
      res: Response,
      next: NextFunction,
    ): Promise<void> => {
      try {
        const parsedQuery = listPublicWebsiteReviewsQuerySchema.safeParse(
          req.query,
        );

        if (!parsedQuery.success) {
          sendError(
            res,
            "Invalid query parameters",
            400,
            parsedQuery.error.issues.map((issue) => ({
              field: issue.path.join(".") || "query",
              message: issue.message,
            })),
          );
          return;
        }

        const data = parsedQuery.data;
        const queryOptions: PublicWebsiteReviewQuery = {
          page: data.page,
          limit: data.limit,
          ...(data.sortBy !== undefined ? { sortBy: data.sortBy } : {}),
          ...(data.sortOrder !== undefined
            ? { sortOrder: data.sortOrder }
            : {}),
        };

        const result = await service.listPublicReviews(queryOptions);
        sendSuccess(res, "Website reviews retrieved successfully", result);
      } catch (error) {
        next(error);
      }
    },

    /** POST /api/v1/website-reviews — authenticated USER or OPERATOR only. */
    submitReview: async (
      req: Request,
      res: Response,
      next: NextFunction,
    ): Promise<void> => {
      try {
        const actor = req.user;
        if (!actor) {
          sendError(res, "Unauthorized: authentication required", 401);
          return;
        }

        const body = req.body as SubmitWebsiteReviewInput;
        const review = await service.submitReview(actor, {
          rating: body.rating,
          message: body.message,
        });

        sendSuccess(
          res,
          "Website review submitted successfully and is awaiting moderation",
          { review },
          201,
        );
      } catch (error) {
        next(error);
      }
    },

    /** GET /api/v1/admin/website-reviews — all statuses, filterable. */
    listAdminReviews: async (
      req: Request,
      res: Response,
      next: NextFunction,
    ): Promise<void> => {
      try {
        const parsedQuery = listAdminWebsiteReviewsQuerySchema.safeParse(
          req.query,
        );

        if (!parsedQuery.success) {
          sendError(
            res,
            "Invalid query parameters",
            400,
            parsedQuery.error.issues.map((issue) => ({
              field: issue.path.join(".") || "query",
              message: issue.message,
            })),
          );
          return;
        }

        const data = parsedQuery.data;
        const queryOptions: AdminWebsiteReviewQuery = {
          page: data.page,
          limit: data.limit,
          ...(data.search !== undefined ? { search: data.search } : {}),
          ...(data.status !== undefined ? { status: data.status } : {}),
          ...(data.sortBy !== undefined ? { sortBy: data.sortBy } : {}),
          ...(data.sortOrder !== undefined
            ? { sortOrder: data.sortOrder }
            : {}),
        };

        const result = await service.listAdminReviews(queryOptions);
        sendSuccess(res, "Website reviews retrieved successfully", result);
      } catch (error) {
        next(error);
      }
    },

    approveReview: async (
      req: Request,
      res: Response,
      next: NextFunction,
    ): Promise<void> => {
      try {
        const reviewId = String(req.params.reviewId ?? "");
        const review = await service.moderateReview(reviewId, "approve");
        sendSuccess(res, "Website review approved successfully", { review });
      } catch (error) {
        next(error);
      }
    },

    deactivateReview: async (
      req: Request,
      res: Response,
      next: NextFunction,
    ): Promise<void> => {
      try {
        const reviewId = String(req.params.reviewId ?? "");
        const review = await service.moderateReview(reviewId, "deactivate");
        sendSuccess(res, "Website review deactivated successfully", {
          review,
        });
      } catch (error) {
        next(error);
      }
    },

    reactivateReview: async (
      req: Request,
      res: Response,
      next: NextFunction,
    ): Promise<void> => {
      try {
        const reviewId = String(req.params.reviewId ?? "");
        const review = await service.moderateReview(reviewId, "reactivate");
        sendSuccess(res, "Website review reactivated successfully", {
          review,
        });
      } catch (error) {
        next(error);
      }
    },

    /** DELETE /api/v1/admin/website-reviews/:reviewId — permanent removal. */
    deleteReview: async (
      req: Request,
      res: Response,
      next: NextFunction,
    ): Promise<void> => {
      try {
        const reviewId = String(req.params.reviewId ?? "");
        const result = await service.deleteReview(reviewId);
        sendSuccess(res, "Website review deleted permanently", result);
      } catch (error) {
        next(error);
      }
    },
  };
}
