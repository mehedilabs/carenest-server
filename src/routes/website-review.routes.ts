import { Router, type RequestHandler } from "express";
import {
  createWebsiteReviewController,
  submitWebsiteReviewBodySchema,
} from "../controllers/website-review.controller.js";
import { requireAuth, requireRole } from "../middlewares/auth.js";
import validateRequest from "../middlewares/validate-request.js";
import {
  websiteReviewService,
  type WebsiteReviewService,
} from "../services/website-review.service.js";

export interface WebsiteReviewRoutesOptions {
  authMiddleware?: RequestHandler;
  service?: WebsiteReviewService;
}

/**
 * Public + reviewer routes mounted at `/api/v1/website-reviews`.
 *
 * - `GET /`  Public listing of ACTIVE reviews only (pagination + sorting).
 * - `POST /` Submit a review as an authenticated USER (patient) or
 *   OPERATOR (doctor). New reviews always start as PENDING; ADMIN, guests,
 *   and client-supplied identity/moderation fields are rejected.
 */
export function createWebsiteReviewRoutes(
  options: WebsiteReviewRoutesOptions = {},
) {
  const router = Router();
  const authMiddleware = options.authMiddleware ?? requireAuth;
  const service = options.service ?? websiteReviewService;
  const controller = createWebsiteReviewController(service);

  router.get("/", controller.listPublicReviews);
  router.post(
    "/",
    authMiddleware,
    requireRole("USER", "OPERATOR"),
    validateRequest(submitWebsiteReviewBodySchema),
    controller.submitReview,
  );

  return router;
}

/**
 * Admin moderation routes mounted at `/api/v1/admin/website-reviews`.
 * Every route requires an authenticated ADMIN account.
 *
 * - `GET /`                       List all reviews; filter by status and search
 *                                 reviewer name or message.
 * - `PATCH /:reviewId/approve`    PENDING -> ACTIVE.
 * - `PATCH /:reviewId/deactivate` ACTIVE -> INACTIVE.
 * - `PATCH /:reviewId/reactivate` INACTIVE -> ACTIVE.
 * - `DELETE /:reviewId`           Permanently remove the document.
 */
export function createAdminWebsiteReviewRoutes(
  options: WebsiteReviewRoutesOptions = {},
) {
  const router = Router();
  const authMiddleware = options.authMiddleware ?? requireAuth;
  const service = options.service ?? websiteReviewService;
  const controller = createWebsiteReviewController(service);

  router.use(authMiddleware, requireRole("ADMIN"));

  router.get("/", controller.listAdminReviews);
  router.patch("/:reviewId/approve", controller.approveReview);
  router.patch("/:reviewId/deactivate", controller.deactivateReview);
  router.patch("/:reviewId/reactivate", controller.reactivateReview);
  router.delete("/:reviewId", controller.deleteReview);

  return router;
}
