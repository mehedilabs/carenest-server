import assert from "node:assert/strict";
import http from "node:http";
import { after, before, describe, it } from "node:test";
import express from "express";
import {
  SignJWT,
  createLocalJWKSet,
  exportJWK,
  generateKeyPair,
} from "jose";
import { Types } from "mongoose";
import { createRequireAuth } from "../src/middlewares/auth.js";
import errorHandler from "../src/middlewares/error-handler.js";
import notFound from "../src/middlewares/not-found.js";
import { UserModel } from "../src/models/user.model.js";
import {
  WebsiteReviewModel,
  type WebsiteReviewDocument,
  type WebsiteReviewStatus,
} from "../src/models/website-review.model.js";
import {
  createAdminWebsiteReviewRoutes,
  createWebsiteReviewRoutes,
} from "../src/routes/website-review.routes.js";
import {
  buildAdminWebsiteReviewDto,
  buildPublicWebsiteReviewDto,
  buildSubmittedWebsiteReviewDto,
  buildWebsiteReviewPagination,
  normalizeWebsiteReviewPagination,
  parseWebsiteReviewObjectId,
  resolveModerationStatus,
  websiteReviewService,
  type WebsiteReviewService,
} from "../src/services/website-review.service.js";
import type { AuthenticatedUser } from "../src/types/auth.js";
import { AppError } from "../src/utils/app-error.js";
import { verifyBetterAuthJwt, type JwksResolver } from "../src/utils/jwt.js";

const TEST_ISSUER = "http://localhost:3000";
const TEST_AUDIENCE = "http://localhost:3000";

let server: http.Server;
let baseUrl: string;
let privateKey: CryptoKey;

const patientId = new Types.ObjectId();
const doctorId = new Types.ObjectId();
const adminId = new Types.ObjectId();

async function signTestToken(
  sub: string,
  role: "USER" | "OPERATOR" | "ADMIN",
  operatorVerified = true,
) {
  return new SignJWT({
    sub,
    email: `${role.toLowerCase()}@carenest.test`,
    role,
    operatorVerified,
  })
    .setProtectedHeader({ alg: "EdDSA", kid: "test-key" })
    .setIssuer(TEST_ISSUER)
    .setAudience(TEST_AUDIENCE)
    .setIssuedAt()
    .setExpirationTime("15m")
    .sign(privateKey);
}

describe("Website Reviews System endpoints and service", () => {
  const store = new Map<string, WebsiteReviewDocument>();

  before(async () => {
    const pair = await generateKeyPair("EdDSA");
    privateKey = pair.privateKey;
    const publicJwk = await exportJWK(pair.publicKey);
    const jwks: JwksResolver = createLocalJWKSet({
      keys: [{ ...publicJwk, kid: "test-key", use: "sig", alg: "EdDSA" }],
    });

    const requireAuth = createRequireAuth((token) =>
      verifyBetterAuthJwt(token, {
        jwks,
        issuer: TEST_ISSUER,
        audience: TEST_AUDIENCE,
      }),
    );

    const inMemoryService: WebsiteReviewService = {
      async submitReview(actor: AuthenticatedUser, input) {
        const reviewerObjectId = parseWebsiteReviewObjectId(actor.id);
        const now = new Date();
        const doc: WebsiteReviewDocument = {
          _id: new Types.ObjectId(),
          reviewerId: reviewerObjectId,
          reviewerName: actor.role === "OPERATOR" ? "Dr. Nusrat Jahan" : "Amina Rahman",
          reviewerRole: actor.role === "OPERATOR" ? "OPERATOR" : "USER",
          reviewerImage: null,
          rating: input.rating,
          message: input.message.trim(),
          status: "PENDING",
          createdAt: now,
          updatedAt: now,
        };
        store.set(doc._id.toString(), doc);
        return buildSubmittedWebsiteReviewDto(doc);
      },

      async listPublicReviews(query = {}) {
        const { page, limit } = normalizeWebsiteReviewPagination(query);
        const active = Array.from(store.values())
          .filter((r) => r.status === "ACTIVE")
          .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
        const start = (page - 1) * limit;
        return {
          reviews: active.slice(start, start + limit).map(buildPublicWebsiteReviewDto),
          pagination: buildWebsiteReviewPagination(page, limit, active.length),
        };
      },

      async listAdminReviews(query = {}) {
        const { page, limit } = normalizeWebsiteReviewPagination(query);
        const search = query.search?.trim().toLowerCase();
        const filtered = Array.from(store.values()).filter((r) => {
          if (query.status && r.status !== query.status) return false;
          if (
            search &&
            !r.reviewerName.toLowerCase().includes(search) &&
            !r.message.toLowerCase().includes(search)
          ) {
            return false;
          }
          return true;
        });
        const start = (page - 1) * limit;
        return {
          reviews: filtered.slice(start, start + limit).map(buildAdminWebsiteReviewDto),
          pagination: buildWebsiteReviewPagination(page, limit, filtered.length),
        };
      },

      async moderateReview(reviewId, action) {
        const id = parseWebsiteReviewObjectId(reviewId).toString();
        const existing = store.get(id);
        if (!existing) {
          throw new AppError(
            "Website review not found",
            404,
            "WEBSITE_REVIEW_NOT_FOUND",
          );
        }
        const nextStatus: WebsiteReviewStatus = resolveModerationStatus(
          existing.status,
          action,
        );
        const updated: WebsiteReviewDocument = {
          ...existing,
          status: nextStatus,
          updatedAt: new Date(),
        };
        store.set(id, updated);
        return buildAdminWebsiteReviewDto(updated);
      },

      async deleteReview(reviewId) {
        const id = parseWebsiteReviewObjectId(reviewId).toString();
        if (!store.has(id)) {
          throw new AppError(
            "Website review not found",
            404,
            "WEBSITE_REVIEW_NOT_FOUND",
          );
        }
        store.delete(id);
        return { id };
      },
    };

    const app = express();
    app.use(express.json());
    app.use(
      "/api/v1/website-reviews",
      createWebsiteReviewRoutes({
        authMiddleware: requireAuth,
        service: inMemoryService,
      }),
    );
    app.use(
      "/api/v1/admin/website-reviews",
      createAdminWebsiteReviewRoutes({
        authMiddleware: requireAuth,
        service: inMemoryService,
      }),
    );
    app.use(notFound);
    app.use(errorHandler);

    await new Promise<void>((resolve) => {
      server = app.listen(0, () => {
        const addr = server.address();
        if (addr && typeof addr === "object") {
          baseUrl = `http://127.0.0.1:${addr.port}`;
        }
        resolve();
      });
    });
  });

  after(async () => {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  });

  it("rejects guest and ADMIN submissions and rejects invalid ratings/messages or spoofed fields", async () => {
    const guestRes = await fetch(`${baseUrl}/api/v1/website-reviews`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ rating: 5, message: "Great platform!" }),
    });
    assert.equal(guestRes.status, 401);

    const adminToken = await signTestToken(adminId.toString(), "ADMIN");
    const adminRes = await fetch(`${baseUrl}/api/v1/website-reviews`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${adminToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ rating: 5, message: "Great platform!" }),
    });
    assert.equal(adminRes.status, 403);

    const userToken = await signTestToken(patientId.toString(), "USER");
    const badRating = await fetch(`${baseUrl}/api/v1/website-reviews`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${userToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ rating: 6, message: "Rating out of range" }),
    });
    assert.equal(badRating.status, 400);

    const shortMsg = await fetch(`${baseUrl}/api/v1/website-reviews`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${userToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ rating: 5, message: "Ok" }),
    });
    assert.equal(shortMsg.status, 400);

    const spoofed = await fetch(`${baseUrl}/api/v1/website-reviews`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${userToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        rating: 5,
        message: "Trying to spoof status",
        status: "ACTIVE",
      }),
    });
    assert.equal(spoofed.status, 400);
  });

  it("allows patient and doctor submissions, allows multiple reviews per user, and exposes only ACTIVE reviews publicly", async () => {
    const userToken = await signTestToken(patientId.toString(), "USER");
    const docToken = await signTestToken(doctorId.toString(), "OPERATOR");

    const r1 = await fetch(`${baseUrl}/api/v1/website-reviews`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${userToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        rating: 5,
        message: "Booking a specialist was effortless and fast.",
      }),
    });
    assert.equal(r1.status, 201);
    const b1 = (await r1.json()) as {
      data: { review: { id: string; status: string } };
    };
    assert.equal(b1.data.review.status, "PENDING");

    // Second review from the same patient is allowed
    const r2 = await fetch(`${baseUrl}/api/v1/website-reviews`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${userToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        rating: 4,
        message: "Follow-up experience was smooth as well.",
      }),
    });
    assert.equal(r2.status, 201);

    // Doctor submission
    const r3 = await fetch(`${baseUrl}/api/v1/website-reviews`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${docToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        rating: 5,
        message: "Great digital clinic workflow for Bangladeshi specialists.",
      }),
    });
    assert.equal(r3.status, 201);

    // Public list must be empty while all reviews are PENDING
    const pubBefore = await fetch(`${baseUrl}/api/v1/website-reviews`);
    assert.equal(pubBefore.status, 200);
    const pubBeforeBody = (await pubBefore.json()) as {
      data: { reviews: unknown[] };
    };
    assert.equal(pubBeforeBody.data.reviews.length, 0);
  });

  it("enforces admin-only moderation, supports approve/deactivate/reactivate/search/filter, and permanently deletes reviews", async () => {
    const userToken = await signTestToken(patientId.toString(), "USER");
    const docToken = await signTestToken(doctorId.toString(), "OPERATOR");
    const adminToken = await signTestToken(adminId.toString(), "ADMIN");

    assert.equal(
      (
        await fetch(`${baseUrl}/api/v1/admin/website-reviews`, {
          headers: { Authorization: `Bearer ${userToken}` },
        })
      ).status,
      403,
    );
    assert.equal(
      (
        await fetch(`${baseUrl}/api/v1/admin/website-reviews`, {
          headers: { Authorization: `Bearer ${docToken}` },
        })
      ).status,
      403,
    );

    const listRes = await fetch(
      `${baseUrl}/api/v1/admin/website-reviews?status=PENDING&search=specialists`,
      { headers: { Authorization: `Bearer ${adminToken}` } },
    );
    assert.equal(listRes.status, 200);
    const listBody = (await listRes.json()) as {
      data: { reviews: Array<{ id: string; status: string; reviewerRole: string }> };
    };
    assert.equal(listBody.data.reviews.length, 1);
    const targetId = listBody.data.reviews[0]!.id;
    assert.equal(listBody.data.reviews[0]!.reviewerRole, "OPERATOR");

    // Approve PENDING -> ACTIVE
    const approveRes = await fetch(
      `${baseUrl}/api/v1/admin/website-reviews/${targetId}/approve`,
      { method: "PATCH", headers: { Authorization: `Bearer ${adminToken}` } },
    );
    assert.equal(approveRes.status, 200);

    // Invalid transition: cannot approve ACTIVE again
    const dupApprove = await fetch(
      `${baseUrl}/api/v1/admin/website-reviews/${targetId}/approve`,
      { method: "PATCH", headers: { Authorization: `Bearer ${adminToken}` } },
    );
    assert.equal(dupApprove.status, 409);

    // Public list now returns only the ACTIVE review without private fields
    const pubRes = await fetch(`${baseUrl}/api/v1/website-reviews`);
    assert.equal(pubRes.status, 200);
    const pubBody = (await pubRes.json()) as {
      data: { reviews: Array<Record<string, unknown>> };
    };
    assert.equal(pubBody.data.reviews.length, 1);
    assert.equal("reviewerId" in pubBody.data.reviews[0]!, false);
    assert.equal("email" in pubBody.data.reviews[0]!, false);

    // Deactivate ACTIVE -> INACTIVE
    const deactivateRes = await fetch(
      `${baseUrl}/api/v1/admin/website-reviews/${targetId}/deactivate`,
      { method: "PATCH", headers: { Authorization: `Bearer ${adminToken}` } },
    );
    assert.equal(deactivateRes.status, 200);

    // Reactivate INACTIVE -> ACTIVE
    const reactivateRes = await fetch(
      `${baseUrl}/api/v1/admin/website-reviews/${targetId}/reactivate`,
      { method: "PATCH", headers: { Authorization: `Bearer ${adminToken}` } },
    );
    assert.equal(reactivateRes.status, 200);

    // Invalid and nonexistent review IDs
    const badIdRes = await fetch(
      `${baseUrl}/api/v1/admin/website-reviews/not-an-id/approve`,
      { method: "PATCH", headers: { Authorization: `Bearer ${adminToken}` } },
    );
    assert.equal(badIdRes.status, 400);

    const missingId = new Types.ObjectId().toString();
    const missingRes = await fetch(
      `${baseUrl}/api/v1/admin/website-reviews/${missingId}`,
      { method: "DELETE", headers: { Authorization: `Bearer ${adminToken}` } },
    );
    assert.equal(missingRes.status, 404);

    // Permanent delete removes record
    const delRes = await fetch(
      `${baseUrl}/api/v1/admin/website-reviews/${targetId}`,
      { method: "DELETE", headers: { Authorization: `Bearer ${adminToken}` } },
    );
    assert.equal(delRes.status, 200);

    const pubAfterDel = await fetch(`${baseUrl}/api/v1/website-reviews`);
    const pubAfterDelBody = (await pubAfterDel.json()) as {
      data: { reviews: unknown[] };
    };
    assert.equal(pubAfterDelBody.data.reviews.length, 0);
  });

  it("verifies WebsiteReviewModel non-unique reviewerId index and real service permanent deletion", async () => {
    const uniqueReviewerIndex = WebsiteReviewModel.schema
      .indexes()
      .find(([fields, opts]) => Boolean(fields.reviewerId && opts.unique));
    assert.equal(uniqueReviewerIndex, undefined);

    const originalFindById = UserModel.findById;
    const originalCreate = WebsiteReviewModel.create;
    const originalFindByIdAndDelete = WebsiteReviewModel.findByIdAndDelete;

    let deletedIdCalled: string | null = null;

    try {
      (UserModel as unknown as { findById: unknown }).findById = () => ({
        lean: async () => ({
          name: "Dr. Farzana Rahman",
          image: null,
          role: "OPERATOR",
          suspended: false,
        }),
      });
      (WebsiteReviewModel as unknown as { create: unknown }).create = async (
        payload: Record<string, unknown>,
      ) => ({
        _id: new Types.ObjectId(),
        ...payload,
        createdAt: new Date(),
        updatedAt: new Date(),
      });

      const created = await websiteReviewService.submitReview(
        {
          id: doctorId.toString(),
          email: "farzana@carenest.test",
          role: "OPERATOR",
          operatorVerified: true,
        },
        { rating: 5, message: "Reliable telehealth experience." },
      );
      assert.equal(created.status, "PENDING");

      (
        WebsiteReviewModel as unknown as { findByIdAndDelete: unknown }
      ).findByIdAndDelete = (id: Types.ObjectId) => {
        deletedIdCalled = id.toString();
        return {
          lean: async () => ({
            _id: id,
          }),
        };
      };

      const deleted = await websiteReviewService.deleteReview(created.id);
      assert.equal(deleted.id, created.id);
      assert.equal(deletedIdCalled, created.id);
    } finally {
      (UserModel as unknown as { findById: unknown }).findById =
        originalFindById;
      (WebsiteReviewModel as unknown as { create: unknown }).create =
        originalCreate;
      (
        WebsiteReviewModel as unknown as { findByIdAndDelete: unknown }
      ).findByIdAndDelete = originalFindByIdAndDelete;
    }
  });
});
