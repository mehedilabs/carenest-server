import assert from "node:assert/strict";
import http from "node:http";
import { after, before, describe, it } from "node:test";
import express, {
  type NextFunction,
  type Request,
  type Response,
} from "express";
import errorHandler from "../src/middlewares/error-handler.js";
import {
  STRIPE_CANCEL_URL,
  STRIPE_SUCCESS_URL,
} from "../src/config/env.js";
import { createPaymentRoutes } from "../src/routes/payment.routes.js";
import type {
  PaymentResultDto,
  PaymentService,
} from "../src/services/payment.service.js";
import {
  appendQueryParameter,
  derivePaymentRetryEligibility,
} from "../src/services/payment.service.js";
import { AppError } from "../src/utils/app-error.js";

let server: http.Server;
let baseUrl: string;

const appointmentId = "507f1f77bcf86cd799439011";
const patientId = "507f191e810c19729de860ea";

const paidResult: PaymentResultDto = {
  appointment: {
    id: appointmentId,
    patientId,
    doctorId: "507f191e810c19729de860eb",
    slotId: "507f191e810c19729de860ec",
    doctorName: "Dr. Amina Rahman",
    doctorImage: null,
    doctorSpecialty: "Cardiology",
    doctorDepartment: "Cardiology",
    patientName: "Patient One",
    date: "2027-02-15",
    startTime: "10:00",
    endTime: "10:30",
    consultationFee: 1500,
    mode: "ONLINE",
    status: "CONFIRMED",
    slotAvailable: null,
    expiresAt: null,
    cancelledAt: null,
    dismissedAt: null,
    patientRating: null,
    patientReview: null,
    reviewedAt: null,
    medicalDetails: null,
    createdAt: "2027-01-01T00:00:00.000Z",
    updatedAt: "2027-01-01T00:00:00.000Z",
  },
  payment: {
    id: "507f191e810c19729de860ed",
    appointmentId,
    patientId,
    doctorId: "507f191e810c19729de860eb",
    amount: 1500,
    currency: "bdt",
    stripeCheckoutSessionId: "cs_test_verified",
    stripePaymentIntentId: "pi_test_verified",
    status: "PAID",
    refundStatus: "NONE",
    stripeRefundId: null,
    refundReason: null,
    transactionRef: "pi_test_verified",
    paidAt: "2027-01-01T00:05:00.000Z",
    refundedAt: null,
    dismissedAt: null,
    paymentMethod: "Stripe Checkout",
    createdAt: "2027-01-01T00:00:00.000Z",
    updatedAt: "2027-01-01T00:05:00.000Z",
  },
  patientName: "Patient One",
  retryEligible: false,
  retryReason: "This appointment is confirmed and cannot be paid again.",
};

const service = {
  async getPaymentResult(
    requestPatientId: string,
    requestAppointmentId: string,
  ): Promise<PaymentResultDto> {
    assert.equal(requestPatientId, patientId);
    assert.equal(requestAppointmentId, appointmentId);
    return paidResult;
  },
} as unknown as PaymentService;

before(async () => {
  const app = express();
  app.use(express.json());

  const authMiddleware = (
    req: Request,
    res: Response,
    next: NextFunction,
  ): void => {
    if (req.headers.authorization !== "Bearer valid") {
      res.status(401).json({ success: false, message: "Unauthorized" });
      return;
    }
    req.user = {
      id: patientId,
      email: "patient@example.com",
      role: "USER",
      operatorVerified: false,
    };
    next();
  };

  app.use(
    "/api/v1/payments",
    createPaymentRoutes({ authMiddleware, service }),
  );
  app.use(errorHandler);

  server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => {
    server.once("listening", resolve);
  });

  const address = server.address();
  if (!address || typeof address === "string") {
    throw new Error("Failed to bind test server");
  }
  baseUrl = `http://127.0.0.1:${address.port}`;
});

after(async () => {
  await new Promise<void>((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });
});

describe("Trusted payment result endpoint", () => {
  it("uses payment result routes for Stripe redirects", () => {
    assert.equal(
      STRIPE_SUCCESS_URL,
      "http://localhost:3000/payment/success",
    );
    assert.equal(
      STRIPE_CANCEL_URL,
      "http://localhost:3000/payment/cancelled",
    );
    assert.equal(
      appendQueryParameter(
        STRIPE_SUCCESS_URL,
        "appointmentId",
        appointmentId,
      ),
      `http://localhost:3000/payment/success?appointmentId=${appointmentId}`,
    );
    assert.equal(
      appendQueryParameter(
        STRIPE_CANCEL_URL,
        "appointmentId",
        appointmentId,
      ),
      `http://localhost:3000/payment/cancelled?appointmentId=${appointmentId}`,
    );
  });

  it("returns verified paid and confirmed records", async () => {
    const response = await fetch(
      `${baseUrl}/api/v1/payments/result/${appointmentId}`,
      { headers: { Authorization: "Bearer valid" } },
    );
    assert.equal(response.status, 200);
    const body = (await response.json()) as {
      success: boolean;
      data: PaymentResultDto;
    };
    assert.equal(body.success, true);
    assert.equal(body.data.payment?.status, "PAID");
    assert.equal(body.data.appointment.status, "CONFIRMED");
  });

  it("rejects missing authentication", async () => {
    const response = await fetch(
      `${baseUrl}/api/v1/payments/result/${appointmentId}`,
    );
    assert.equal(response.status, 401);
  });

  it("passes backend ownership and invalid-reference errors through", async () => {
    const invalidService = {
      async getPaymentResult(): Promise<PaymentResultDto> {
        throw new AppError("Forbidden", 403, "FORBIDDEN_OWNER");
      },
    } as unknown as PaymentService;

    const app = express();
    app.use(express.json());
    app.use(
      "/api/v1/payments",
      createPaymentRoutes({
        authMiddleware: (req, _res, next) => {
          req.user = {
            id: patientId,
            email: "patient@example.com",
            role: "USER",
            operatorVerified: false,
          };
          next();
        },
        service: invalidService,
      }),
    );
    app.use(errorHandler);

    const localServer = app.listen(0, "127.0.0.1");
    await new Promise<void>((resolve) => {
      localServer.once("listening", resolve);
    });

    const address = localServer.address();
    if (!address || typeof address === "string") {
      throw new Error("Failed to bind test server");
    }

    try {
      const response = await fetch(
        `http://127.0.0.1:${address.port}/api/v1/payments/result/${appointmentId}`,
      );
      assert.equal(response.status, 403);
    } finally {
      await new Promise<void>((resolve, reject) => {
        localServer.close((error) => (error ? reject(error) : resolve()));
      });
    }
  });

  it("derives retry eligibility only for active pending checkout records", () => {
    const now = new Date("2027-01-01T00:00:00.000Z");
    const active = {
      status: "PENDING_PAYMENT" as const,
      expiresAt: new Date("2027-01-01T00:05:00.000Z"),
      stripeCheckoutSessionId: "cs_test",
    };

    assert.deepEqual(
      derivePaymentRetryEligibility(active, "PENDING", now),
      { retryEligible: true, retryReason: null },
    );
    assert.equal(
      derivePaymentRetryEligibility(active, "PAID", now).retryEligible,
      false,
    );
    assert.equal(
      derivePaymentRetryEligibility(
        { ...active, expiresAt: new Date("2026-12-31T23:59:59.000Z") },
        "PENDING",
        now,
      ).retryEligible,
      false,
    );
  });
});
