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
import {
  AppointmentModel,
  type AppointmentStatus,
  type AttendanceStatus,
} from "../src/models/appointment.model.js";
import { createAnalyticsRoutes } from "../src/routes/analytics.routes.js";
import { createAppointmentRoutes } from "../src/routes/appointment.routes.js";
import { createPaymentRoutes } from "../src/routes/payment.routes.js";
import type {
  AnalyticsService,
  OperatorAnalyticsDto,
} from "../src/services/analytics.service.js";
import type {
  AppointmentService,
  DoctorAppointmentDto,
} from "../src/services/appointment.service.js";
import type { PaymentService } from "../src/services/payment.service.js";
import { AppError } from "../src/utils/app-error.js";
import { verifyBetterAuthJwt, type JwksResolver } from "../src/utils/jwt.js";

const TEST_ISSUER = "http://localhost:3000";
const TEST_AUDIENCE = "http://localhost:3000";

let server: http.Server;
let baseUrl: string;
let privateKey: CryptoKey;

const doctorAId = new Types.ObjectId().toString();
const doctorBId = new Types.ObjectId().toString();
const patientId = new Types.ObjectId().toString();
const appointmentId = new Types.ObjectId().toString();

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

describe("Operator Workflow: Attendance, Progress & Analytics API", () => {
  const appointments = new Map<
    string,
    DoctorAppointmentDto & { status: AppointmentStatus; attendanceStatus: AttendanceStatus }
  >();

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

    const now = new Date().toISOString();
    appointments.set(appointmentId, {
      id: appointmentId,
      patientId,
      doctorId: doctorAId,
      slotId: new Types.ObjectId().toString(),
      patientName: "Amina Rahman",
      patientEmail: "amina@example.com",
      patientImage: null,
      date: "2027-02-15",
      startTime: "10:00",
      endTime: "10:30",
      consultationFee: 1500,
      mode: "ONLINE",
      status: "CONFIRMED",
      attendanceStatus: "NOT_MARKED",
      attendanceMarkedAt: null,
      startedAt: null,
      completedAt: null,
      patientRating: null,
      patientReview: null,
      reviewedAt: null,
      expiresAt: null,
      cancelledAt: null,
      medicalDetails: null,
      createdAt: now,
      updatedAt: now,
    });

    const mockAppointmentService = {
      async markDoctorAppointmentAttendance(
        doctorId: string,
        targetId: string,
        attendanceStatus: "PRESENT" | "ABSENT",
      ) {
        const apt = appointments.get(targetId);
        if (!apt) throw new AppError("Appointment not found", 404);
        if (apt.doctorId !== doctorId) throw new AppError("Forbidden", 403);
        if (
          apt.status === "PENDING_PAYMENT" ||
          apt.status === "CANCELLED" ||
          apt.status === "EXPIRED"
        ) {
          throw new AppError("Invalid state", 409);
        }
        apt.attendanceStatus = attendanceStatus;
        apt.attendanceMarkedAt = new Date().toISOString();
        return { ...apt };
      },
      async updateDoctorAppointmentStatus(
        doctorId: string,
        targetId: string,
        nextStatus: "IN_PROGRESS" | "COMPLETED",
      ) {
        const apt = appointments.get(targetId);
        if (!apt) throw new AppError("Appointment not found", 404);
        if (apt.doctorId !== doctorId) throw new AppError("Forbidden", 403);
        const allowed: Record<"IN_PROGRESS" | "COMPLETED", AppointmentStatus[]> = {
          IN_PROGRESS: ["PENDING", "CONFIRMED"],
          COMPLETED: ["PENDING", "CONFIRMED", "IN_PROGRESS"],
        };
        if (!allowed[nextStatus].includes(apt.status)) {
          throw new AppError("Invalid transition", 409);
        }
        apt.status = nextStatus;
        if (nextStatus === "IN_PROGRESS") {
          apt.startedAt = apt.startedAt ?? new Date().toISOString();
        } else {
          apt.startedAt = apt.startedAt ?? new Date().toISOString();
          apt.completedAt = new Date().toISOString();
        }
        return { ...apt };
      },
      async submitPatientReview(
        requesterId: string,
        targetId: string,
        input: { rating: number; review?: string | null },
      ) {
        const apt = appointments.get(targetId);
        if (!apt) throw new AppError("Appointment not found", 404);
        if (apt.patientId !== requesterId) throw new AppError("Forbidden", 403);
        if (apt.status !== "COMPLETED") {
          throw new AppError("Not completed", 409, "APPOINTMENT_NOT_COMPLETED");
        }
        if (apt.patientRating != null) {
          throw new AppError("Already reviewed", 409, "REVIEW_ALREADY_SUBMITTED");
        }
        apt.patientRating = input.rating;
        apt.patientReview = input.review?.trim() || null;
        apt.reviewedAt = new Date().toISOString();
        return { ...apt };
      },
    } as unknown as AppointmentService;

    const mockPaymentService = {
      async listDoctorPayments(doctorId: string) {
        return {
          payments:
            doctorId === doctorAId
              ? [
                  {
                    id: new Types.ObjectId().toString(),
                    appointmentId,
                    patientId,
                    doctorId: doctorAId,
                    amount: 1500,
                    currency: "bdt",
                    stripeCheckoutSessionId: "cs_test_123",
                    stripePaymentIntentId: "pi_test_123",
                    status: "PAID",
                    refundStatus: "NONE",
                    stripeRefundId: null,
                    refundReason: null,
                    transactionRef: "pi_test_123",
                    paidAt: now,
                    refundedAt: null,
                    dismissedAt: null,
                    patientName: "Amina Rahman",
                    appointmentDate: "2027-02-15",
                    appointmentStartTime: "10:00",
                    appointmentEndTime: "10:30",
                    appointmentMode: "ONLINE",
                    paymentMethod: "Stripe Checkout",
                    createdAt: now,
                    updatedAt: now,
                  },
                ]
              : [],
          pagination: { page: 1, limit: 20, total: doctorId === doctorAId ? 1 : 0, totalPages: doctorId === doctorAId ? 1 : 0 },
        };
      },
    } as unknown as PaymentService;

    const mockAnalyticsService: AnalyticsService = {
      async getOperatorAnalytics(doctorId: string): Promise<OperatorAnalyticsDto> {
        return {
          totalAppointments: doctorId === doctorAId ? 12 : 0,
          todayAppointments: 2,
          uniquePatients: 9,
          completedAppointments: 7,
          inProgressAppointments: 1,
          confirmedAppointments: 4,
          cancelledAppointments: 1,
          totalRevenue: 18500,
          paidTransactions: 12,
          currency: "BDT",
          averageRating: 4.85,
          ratingCount: 6,
          monthlyStats: [
            {
              month: "2026-12",
              appointmentCount: 12,
              completedCount: 7,
              revenue: 18500,
              paidTransactions: 12,
            },
          ],
          patientPayments: [],
        };
      },
    };

    const app = express();
    app.use(express.json());
    app.use(
      "/api/v1/appointments",
      createAppointmentRoutes({
        authMiddleware: requireAuth,
        service: mockAppointmentService,
      }),
    );
    app.use(
      "/api/analytics",
      createAnalyticsRoutes({
        authMiddleware: requireAuth,
        service: mockAnalyticsService,
      }),
    );
    app.use(
      "/api/v1/analytics",
      createAnalyticsRoutes({
        authMiddleware: requireAuth,
        service: mockAnalyticsService,
      }),
    );
    app.use(
      "/api/v1/payments",
      createPaymentRoutes({
        authMiddleware: requireAuth,
        service: mockPaymentService,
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

  it("enforces role and verification checks on GET /api/analytics/operator and /api/v1/analytics/operator", async () => {
    assert.equal(
      (await fetch(`${baseUrl}/api/analytics/operator`)).status,
      401,
    );

    const userToken = await signTestToken(patientId, "USER");
    assert.equal(
      (
        await fetch(`${baseUrl}/api/analytics/operator`, {
          headers: { Authorization: `Bearer ${userToken}` },
        })
      ).status,
      403,
    );

    const unverifiedToken = await signTestToken(doctorAId, "OPERATOR", false);
    assert.equal(
      (
        await fetch(`${baseUrl}/api/analytics/operator`, {
          headers: { Authorization: `Bearer ${unverifiedToken}` },
        })
      ).status,
      403,
    );

    const verifiedToken = await signTestToken(doctorAId, "OPERATOR", true);
    const res = await fetch(`${baseUrl}/api/analytics/operator`, {
      headers: { Authorization: `Bearer ${verifiedToken}` },
    });
    assert.equal(res.status, 200);
    const body = (await res.json()) as {
      data: { analytics: OperatorAnalyticsDto };
    };
    assert.equal(body.data.analytics.totalRevenue, 18500);
    assert.equal(body.data.analytics.averageRating, 4.85);
    assert.equal(body.data.analytics.monthlyStats[0]?.month, "2026-12");

    const v1Res = await fetch(`${baseUrl}/api/v1/analytics/operator`, {
      headers: { Authorization: `Bearer ${verifiedToken}` },
    });
    assert.equal(v1Res.status, 200);
  });

  it("allows assigned verified doctor to mark attendance and transition Confirmed -> In-Progress -> Completed", async () => {
    const docAToken = await signTestToken(doctorAId, "OPERATOR", true);
    const docBToken = await signTestToken(doctorBId, "OPERATOR", true);

    // Other doctor is blocked
    const forbiddenRes = await fetch(
      `${baseUrl}/api/v1/appointments/${appointmentId}/attendance`,
      {
        method: "PATCH",
        headers: {
          Authorization: `Bearer ${docBToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ attendanceStatus: "PRESENT" }),
      },
    );
    assert.equal(forbiddenRes.status, 403);

    // Mark attendance PRESENT
    const attendRes = await fetch(
      `${baseUrl}/api/v1/appointments/${appointmentId}/attendance`,
      {
        method: "PATCH",
        headers: {
          Authorization: `Bearer ${docAToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ attendanceStatus: "PRESENT" }),
      },
    );
    assert.equal(attendRes.status, 200);
    const attendBody = (await attendRes.json()) as {
      data: { appointment: DoctorAppointmentDto };
    };
    assert.equal(attendBody.data.appointment.attendanceStatus, "PRESENT");

    // Transition CONFIRMED -> IN_PROGRESS
    const progressRes = await fetch(
      `${baseUrl}/api/v1/appointments/${appointmentId}/status`,
      {
        method: "PATCH",
        headers: {
          Authorization: `Bearer ${docAToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ status: "IN_PROGRESS" }),
      },
    );
    assert.equal(progressRes.status, 200);
    const progressBody = (await progressRes.json()) as {
      data: { appointment: DoctorAppointmentDto };
    };
    assert.equal(progressBody.data.appointment.status, "IN_PROGRESS");

    // Transition IN_PROGRESS -> COMPLETED
    const completeRes = await fetch(
      `${baseUrl}/api/v1/appointments/${appointmentId}/status`,
      {
        method: "PATCH",
        headers: {
          Authorization: `Bearer ${docAToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ status: "COMPLETED" }),
      },
    );
    assert.equal(completeRes.status, 200);
    const completeBody = (await completeRes.json()) as {
      data: { appointment: DoctorAppointmentDto };
    };
    assert.equal(completeBody.data.appointment.status, "COMPLETED");

    // Cannot go backwards COMPLETED -> IN_PROGRESS
    const invalidRes = await fetch(
      `${baseUrl}/api/v1/appointments/${appointmentId}/status`,
      {
        method: "PATCH",
        headers: {
          Authorization: `Bearer ${docAToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ status: "IN_PROGRESS" }),
      },
    );
    assert.equal(invalidRes.status, 409);
  });

  it("includes IN_PROGRESS in AppointmentModel schema and partial unique index", () => {
    const statusEnum = AppointmentModel.schema.path("status").options.enum as string[];
    assert.ok(statusEnum.includes("IN_PROGRESS"));
    const partialIdx = AppointmentModel.schema
      .indexes()
      .find(([, opts]) => Boolean(opts.unique && opts.partialFilterExpression));
    assert.ok(partialIdx);
    const statuses = (
      partialIdx[1].partialFilterExpression as { status: { $in: string[] } }
    ).status.$in;
    assert.ok(statuses.includes("IN_PROGRESS"));
  });

  it("enforces role checks on GET /api/v1/payments/doctor/my and allows verified doctors to list payments", async () => {
    const userToken = await signTestToken(patientId, "USER");
    const unverifiedDocToken = await signTestToken(doctorAId, "OPERATOR", false);
    const docAToken = await signTestToken(doctorAId, "OPERATOR", true);

    assert.equal(
      (
        await fetch(`${baseUrl}/api/v1/payments/doctor/my`, {
          headers: { Authorization: `Bearer ${userToken}` },
        })
      ).status,
      403,
    );
    assert.equal(
      (
        await fetch(`${baseUrl}/api/v1/payments/doctor/my`, {
          headers: { Authorization: `Bearer ${unverifiedDocToken}` },
        })
      ).status,
      403,
    );

    const res = await fetch(`${baseUrl}/api/v1/payments/doctor/my`, {
      headers: { Authorization: `Bearer ${docAToken}` },
    });
    assert.equal(res.status, 200);
    const body = (await res.json()) as {
      data: { payments: Array<{ patientName: string; amount: number; status: string }> };
    };
    assert.equal(body.data.payments.length, 1);
    assert.equal(body.data.payments[0]?.patientName, "Amina Rahman");
    assert.equal(body.data.payments[0]?.amount, 1500);
    assert.equal(body.data.payments[0]?.status, "PAID");
  });

  it("allows only the patient owner to submit one review after appointment is COMPLETED", async () => {
    const userToken = await signTestToken(patientId, "USER");
    const otherUserToken = await signTestToken(new Types.ObjectId().toString(), "USER");
    const docToken = await signTestToken(doctorAId, "OPERATOR", true);

    // Doctor cannot submit patient review
    assert.equal(
      (
        await fetch(`${baseUrl}/api/v1/appointments/${appointmentId}/review`, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${docToken}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ rating: 5 }),
        })
      ).status,
      403,
    );

    // Another patient cannot review
    assert.equal(
      (
        await fetch(`${baseUrl}/api/v1/appointments/${appointmentId}/review`, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${otherUserToken}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ rating: 5 }),
        })
      ).status,
      403,
    );

    // Owner submits review for COMPLETED appointment
    const res = await fetch(
      `${baseUrl}/api/v1/appointments/${appointmentId}/review`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${userToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ rating: 5, review: "Very attentive consultation." }),
      },
    );
    assert.equal(res.status, 201);
    const body = (await res.json()) as {
      data: { appointment: { patientRating: number; patientReview: string } };
    };
    assert.equal(body.data.appointment.patientRating, 5);
    assert.equal(
      body.data.appointment.patientReview,
      "Very attentive consultation.",
    );

    // Duplicate review is rejected with 409
    const dupRes = await fetch(
      `${baseUrl}/api/v1/appointments/${appointmentId}/review`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${userToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ rating: 4 }),
      },
    );
    assert.equal(dupRes.status, 409);
  });
});
