import assert from "node:assert/strict";
import http from "node:http";
import { after, before, describe, it, mock } from "node:test";
import express from "express";
import {
  SignJWT,
  createLocalJWKSet,
  exportJWK,
  generateKeyPair,
} from "jose";
import mongoose, { Types } from "mongoose";
import { createRequireAuth } from "../src/middlewares/auth.js";
import errorHandler from "../src/middlewares/error-handler.js";
import notFound from "../src/middlewares/not-found.js";
import {
  AppointmentModel,
  type AppointmentStatus,
} from "../src/models/appointment.model.js";
import { PaymentModel, type PaymentStatus, type RefundStatus } from "../src/models/payment.model.js";
import { SlotModel } from "../src/models/slot.model.js";
import { UserModel } from "../src/models/user.model.js";
import {
  StripeWebhookEventModel,
  WEBHOOK_EVENT_STATUSES,
  type WebhookEventStatus,
} from "../src/models/stripe-webhook-event.model.js";
import { createPaymentRoutes } from "../src/routes/payment.routes.js";
import {
  createStripeWebhookMiddleware,
  createWebhookRoutes,
} from "../src/routes/webhook.routes.js";
import {
  createPaymentService,
  type CheckoutSessionResponse,
  type PaymentDto,
  type PaymentService,
  type WebhookResult,
} from "../src/services/payment.service.js";
import { AppError } from "../src/utils/app-error.js";
import { verifyBetterAuthJwt, type JwksResolver } from "../src/utils/jwt.js";
import type {
  StripeCreateCheckoutParams,
  StripeGateway,
  StripeWebhookEventPayload,
} from "../src/utils/stripe.js";

const TEST_ISSUER = "http://localhost:3000";
const TEST_AUDIENCE = "http://localhost:3000";
const TEST_WEBHOOK_SECRET = "whsec_test_secret";

let server: http.Server;
let baseUrl: string;
let privateKey: CryptoKey;

const patientAId = "6761b1e1f1a2b3c4d5e6b201";
const patientBId = "6761b1e1f1a2b3c4d5e6b202";
const doctorId = "6761b1e1f1a2b3c4d5e6a301";

interface MockAppointment {
  id: string;
  patientId: string;
  doctorId: string;
  slotId: string;
  doctorName: string;
  consultationFee: number;
  status: AppointmentStatus;
  expiresAt: Date | null;
  paymentId: string | null;
  stripeCheckoutSessionId: string | null;
  paidAt: string | null;
}

interface MockSlot {
  id: string;
  isBooked: boolean;
}

function createMockStripeGateway() {
  let checkoutCounter = 0;
  let refundCounter = 0;
  let failExpireOnce = false;
  let failRetrieveOnce = false;
  let failExpireWithRetrieveStatus: "complete" | "open" | null = null;
  let failRefundOnce = false;
  const expiredSessions = new Set<string>();
  const refundsCreated: { paymentIntentId: string; idempotencyKey: string }[] =
    [];
  const sessionsCreated: StripeCreateCheckoutParams[] = [];
  const sessionsByIdempotencyKey = new Map<
    string,
    { id: string; url: string; paymentIntentId: string | null; status: string | null }
  >();

  const gateway: StripeGateway = {
    async createCheckoutSession(params) {
      await new Promise((resolve) => setTimeout(resolve, 15));
      const existing = sessionsByIdempotencyKey.get(params.idempotencyKey);
      if (existing) {
        return existing;
      }
      checkoutCounter += 1;
      sessionsCreated.push(params);
      const id = `cs_test_${checkoutCounter}`;
      const result = {
        id,
        url: `https://checkout.stripe.com/pay/${id}`,
        paymentIntentId: null,
        status: "open",
      };
      sessionsByIdempotencyKey.set(params.idempotencyKey, result);
      return result;
    },
    async expireCheckoutSession(sessionId) {
      if (failExpireOnce) {
        failExpireOnce = false;
        throw new Error("Stripe temporary network error");
      }
      if (failExpireWithRetrieveStatus) {
        throw new Error("Cannot expire completed or active session");
      }
      expiredSessions.add(sessionId);
      return { status: "expired" };
    },
    async retrieveCheckoutSession(sessionId) {
      if (failRetrieveOnce) {
        failRetrieveOnce = false;
        throw new Error("Stripe retrieve network error");
      }
      const mode = failExpireWithRetrieveStatus ?? "expired";
      if (mode === "complete") {
        return {
          id: sessionId,
          status: "complete",
          paymentStatus: "paid",
          paymentIntentId: `pi_recovered_${sessionId}`,
          metadata: {},
        };
      }
      if (mode === "open") {
        return {
          id: sessionId,
          status: "open",
          paymentStatus: "unpaid",
          paymentIntentId: null,
          metadata: {},
        };
      }
      return {
        id: sessionId,
        status: "expired",
        paymentStatus: "unpaid",
        paymentIntentId: null,
        metadata: {},
      };
    },
    async createRefund(params) {
      if (failRefundOnce) {
        failRefundOnce = false;
        throw new Error("Stripe refund temporary outage");
      }
      refundCounter += 1;
      refundsCreated.push({
        paymentIntentId: params.paymentIntentId,
        idempotencyKey: params.idempotencyKey,
      });
      return { id: `re_test_${refundCounter}`, status: "succeeded" };
    },
    constructWebhookEvent(rawBody, signature, secret) {
      if (secret !== TEST_WEBHOOK_SECRET || signature !== "valid_sig") {
        throw new Error("Invalid signature");
      }
      return JSON.parse(rawBody.toString("utf8")) as StripeWebhookEventPayload;
    },
  };

  return {
    gateway,
    expiredSessions,
    refundsCreated,
    sessionsCreated,
    setFailExpireOnce: (val: boolean) => {
      failExpireOnce = val;
    },
    setFailRetrieveOnce: (val: boolean) => {
      failRetrieveOnce = val;
    },
    setFailExpireWithRetrieveStatus: (val: "complete" | "open" | null) => {
      failExpireWithRetrieveStatus = val;
    },
    setFailRefundOnce: (val: boolean) => {
      failRefundOnce = val;
    },
  };
}

function createInMemoryPaymentHarness() {
  const mockStripe = createMockStripeGateway();
  const slots = new Map<string, MockSlot>();
  const appointments = new Map<string, MockAppointment>();
  const payments = new Map<string, PaymentDto>();
  const processedEvents = new Map<
    string,
    { status: WebhookEventStatus; lastError: string | null }
  >();
  let failNextWebhookDbOnce = false;
  let holdWebhookProcessingMs = 0;

  async function expireHoldWithStripe(appointment: MockAppointment) {
    if (
      appointment.status !== "PENDING_PAYMENT" ||
      !appointment.expiresAt ||
      appointment.expiresAt > new Date()
    ) {
      return false;
    }

    if (appointment.stripeCheckoutSessionId) {
      const payment = Array.from(payments.values()).find(
        (p) =>
          p.stripeCheckoutSessionId === appointment.stripeCheckoutSessionId &&
          p.status === "PENDING",
      );
      if (payment) {
        try {
          await mockStripe.gateway.expireCheckoutSession(
            payment.stripeCheckoutSessionId,
          );
          payment.status = "EXPIRED";
        } catch {
          try {
            const retrieved = await mockStripe.gateway.retrieveCheckoutSession(
              payment.stripeCheckoutSessionId,
            );
            if (retrieved.status === "expired") {
              payment.status = "EXPIRED";
            } else if (
              retrieved.status === "complete" &&
              retrieved.paymentStatus === "paid"
            ) {
              await reconcileCompletedSession({
                id: retrieved.id,
                paymentStatus: retrieved.paymentStatus,
                paymentIntentId: retrieved.paymentIntentId,
                metadata: retrieved.metadata,
              });
              return false;
            } else {
              return false;
            }
          } catch {
            return false;
          }
        }
      }
    }

    appointment.status = "EXPIRED";
    const slot = slots.get(appointment.slotId);
    const otherActive = Array.from(appointments.values()).some(
      (other) =>
        other.id !== appointment.id &&
        other.slotId === appointment.slotId &&
        (other.status === "PENDING_PAYMENT" || other.status === "CONFIRMED"),
    );
    if (slot && !otherActive) {
      slot.isBooked = false;
    }
    return true;
  }

  async function reconcileCompletedSession(session: {
    id: string;
    paymentStatus: string | null;
    paymentIntentId: string | null;
    metadata: Record<string, string>;
  }) {
    if (session.paymentStatus !== "paid") return;
    const payment = Array.from(payments.values()).find(
      (p) => p.stripeCheckoutSessionId === session.id,
    );
    if (!payment || payment.status === "PAID" || payment.status === "REFUNDED") {
      return;
    }

    const appointment = appointments.get(payment.appointmentId);
    const paymentIntentId = session.paymentIntentId ?? "pi_default";
    const now = new Date();
    const holdValid =
      appointment &&
      appointment.status === "PENDING_PAYMENT" &&
      appointment.stripeCheckoutSessionId === session.id &&
      (!appointment.expiresAt || appointment.expiresAt > now);
    const slot = appointment ? slots.get(appointment.slotId) : undefined;
    const otherActive = appointment
      ? Array.from(appointments.values()).some(
          (other) =>
            other.id !== appointment.id &&
            other.slotId === appointment.slotId &&
            (other.status === "PENDING_PAYMENT" ||
              other.status === "CONFIRMED"),
        )
      : false;

    if (holdValid && slot?.isBooked && !otherActive) {
      payment.status = "PAID";
      payment.stripePaymentIntentId = paymentIntentId;
      payment.transactionRef = paymentIntentId;
      payment.paidAt = now.toISOString();
      appointment.status = "CONFIRMED";
      appointment.paidAt = payment.paidAt;
      return;
    }

    payment.status = "PAID";
    payment.stripePaymentIntentId = paymentIntentId;
    payment.transactionRef = paymentIntentId;
    payment.paidAt = now.toISOString();
    if (appointment && appointment.status === "PENDING_PAYMENT") {
      appointment.status = "EXPIRED";
      if (slot && !otherActive) {
        slot.isBooked = false;
      }
    }
    await attemptRefund(
      payment,
      otherActive ? "Slot taken by another patient" : "Hold expired",
    );
  }

  async function attemptRefund(payment: PaymentDto, reason: string) {
    if (payment.refundStatus === "SUCCEEDED" || payment.status === "REFUNDED") {
      return payment;
    }
    if (!payment.stripePaymentIntentId) {
      payment.refundStatus = "FAILED";
      payment.refundReason = reason;
      return payment;
    }
    payment.refundStatus = "PENDING";
    try {
      const refund = await mockStripe.gateway.createRefund({
        paymentIntentId: payment.stripePaymentIntentId,
        reason,
        idempotencyKey: `refund-${payment.id}`,
      });
      payment.status = "REFUNDED";
      payment.refundStatus = "SUCCEEDED";
      payment.stripeRefundId = refund.id;
      payment.refundReason = reason;
      payment.refundedAt = new Date().toISOString();
    } catch (err) {
      payment.refundStatus = "FAILED";
      payment.refundReason = `${reason} (${err instanceof Error ? err.message : "error"})`;
    }
    return payment;
  }

  const service: PaymentService = {
    async createCheckoutSession(
      patientId: string,
      appointmentId: string,
    ): Promise<CheckoutSessionResponse> {
      if (!Types.ObjectId.isValid(appointmentId)) {
        throw new AppError("Invalid appointment ID", 400);
      }

      const appointment = appointments.get(appointmentId);
      if (!appointment) {
        throw new AppError("Appointment not found", 404, "APPOINTMENT_NOT_FOUND");
      }
      if (appointment.patientId !== patientId) {
        throw new AppError("Forbidden", 403, "FORBIDDEN_OWNER");
      }
      if (
        appointment.status !== "PENDING_PAYMENT" &&
        appointment.status !== "EXPIRED"
      ) {
        throw new AppError(
          `Invalid appointment status ${appointment.status}`,
          409,
          "INVALID_APPOINTMENT_STATUS",
        );
      }

      let targetAppointment = appointment;
      const isExpiredHold =
        appointment.status === "EXPIRED" ||
        Boolean(appointment.expiresAt && appointment.expiresAt <= new Date());

      if (isExpiredHold) {
        await expireHoldWithStripe(appointment);

        const existingActive = Array.from(appointments.values()).find(
          (a) =>
            a.patientId === patientId &&
            a.slotId === appointment.slotId &&
            (a.status === "PENDING_PAYMENT" || a.status === "CONFIRMED"),
        );

        if (existingActive) {
          if (existingActive.status !== "PENDING_PAYMENT") {
            throw new AppError(
              "Already confirmed",
              409,
              "INVALID_APPOINTMENT_STATUS",
            );
          }
          targetAppointment = existingActive;
        } else {
          const slot = slots.get(appointment.slotId);
          if (!slot || slot.isBooked) {
            throw new AppError(
              "This slot is no longer available because another patient reserved or booked it",
              409,
              "SLOT_NO_LONGER_AVAILABLE",
            );
          }
          slot.isBooked = true;
          const freshId = new Types.ObjectId().toString();
          const freshApt: MockAppointment = {
            id: freshId,
            patientId,
            doctorId: appointment.doctorId,
            slotId: appointment.slotId,
            doctorName: appointment.doctorName,
            consultationFee: appointment.consultationFee,
            status: "PENDING_PAYMENT",
            expiresAt: new Date(Date.now() + 300_000),
            paymentId: null,
            stripeCheckoutSessionId: null,
            paidAt: null,
          };
          appointments.set(freshId, freshApt);
          targetAppointment = freshApt;
        }
      }

      const existingPending = Array.from(payments.values()).find(
        (p) =>
          p.appointmentId === targetAppointment.id && p.status === "PENDING",
      );
      if (existingPending) {
        return {
          checkoutUrl: `https://checkout.stripe.com/pay/${existingPending.stripeCheckoutSessionId}`,
          payment: existingPending,
          appointment: {
            id: targetAppointment.id,
            patientId: targetAppointment.patientId,
            doctorId: targetAppointment.doctorId,
            slotId: targetAppointment.slotId,
            doctorName: targetAppointment.doctorName,
            doctorImage: null,
            doctorSpecialty: null,
            doctorDepartment: null,
            patientName: "Patient",
            date: "2026-12-25",
            startTime: "10:00",
            endTime: "10:30",
            consultationFee: targetAppointment.consultationFee,
            mode: "ONLINE",
            status: targetAppointment.status,
            slotAvailable: null,
            expiresAt: targetAppointment.expiresAt?.toISOString() ?? null,
            cancelledAt: null,
            dismissedAt: null,
            medicalDetails: null,
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          },
        };
      }

      const attemptCount = Array.from(payments.values()).filter(
        (p) => p.appointmentId === targetAppointment.id,
      ).length;
      const attemptNumber = attemptCount + 1;
      const paymentId = new Types.ObjectId().toString();
      const session = await mockStripe.gateway.createCheckoutSession({
        amountInMinorUnits: targetAppointment.consultationFee * 100,
        currency: "bdt",
        productName: `CareNest Consultation — ${targetAppointment.doctorName}`,
        productDescription: "Consultation",
        successUrl: "http://localhost:3000/dashboard/patient?payment=success",
        cancelUrl: "http://localhost:3000/dashboard/patient?payment=cancelled",
        metadata: {
          appointmentId: targetAppointment.id,
          paymentId,
          patientId,
        },
        idempotencyKey: `checkout-${targetAppointment.id}-attempt-${attemptNumber}`,
      });

      // Simulate partial unique PENDING index enforcement on concurrent calls
      const racedPending = Array.from(payments.values()).find(
        (p) =>
          p.appointmentId === targetAppointment.id && p.status === "PENDING",
      );
      if (racedPending) {
        if (racedPending.stripeCheckoutSessionId !== session.id) {
          await mockStripe.gateway
            .expireCheckoutSession(session.id)
            .catch(() => {});
        }
        return {
          checkoutUrl: `https://checkout.stripe.com/pay/${racedPending.stripeCheckoutSessionId}`,
          payment: racedPending,
          appointment: {
            id: targetAppointment.id,
            patientId: targetAppointment.patientId,
            doctorId: targetAppointment.doctorId,
            slotId: targetAppointment.slotId,
            doctorName: targetAppointment.doctorName,
            doctorImage: null,
            doctorSpecialty: null,
            doctorDepartment: null,
            patientName: "Patient",
            date: "2026-12-25",
            startTime: "10:00",
            endTime: "10:30",
            consultationFee: targetAppointment.consultationFee,
            mode: "ONLINE",
            status: targetAppointment.status,
            slotAvailable: null,
            expiresAt: targetAppointment.expiresAt?.toISOString() ?? null,
            cancelledAt: null,
            dismissedAt: null,
            medicalDetails: null,
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          },
        };
      }

      const now = new Date().toISOString();
      const payment: PaymentDto = {
        id: paymentId,
        appointmentId: targetAppointment.id,
        patientId,
        doctorId: targetAppointment.doctorId,
        amount: targetAppointment.consultationFee,
        currency: "bdt",
        stripeCheckoutSessionId: session.id,
        stripePaymentIntentId: null,
        status: "PENDING" as PaymentStatus,
        refundStatus: "NONE" as RefundStatus,
        stripeRefundId: null,
        refundReason: null,
        transactionRef: null,
        paidAt: null,
        refundedAt: null,
        dismissedAt: null,
        createdAt: now,
        updatedAt: now,
      };
      payments.set(payment.id, payment);
      targetAppointment.paymentId = payment.id;
      targetAppointment.stripeCheckoutSessionId = session.id;

      return {
        checkoutUrl: session.url,
        payment,
        appointment: {
          id: targetAppointment.id,
          patientId: targetAppointment.patientId,
          doctorId: targetAppointment.doctorId,
          slotId: targetAppointment.slotId,
          doctorName: targetAppointment.doctorName,
          doctorImage: null,
          doctorSpecialty: null,
          doctorDepartment: null,
          patientName: "Patient",
          date: "2026-12-25",
          startTime: "10:00",
          endTime: "10:30",
          consultationFee: targetAppointment.consultationFee,
          mode: "ONLINE",
          status: targetAppointment.status,
          slotAvailable: null,
          expiresAt: targetAppointment.expiresAt?.toISOString() ?? null,
          cancelledAt: null,
          dismissedAt: null,
          medicalDetails: null,
          createdAt: now,
          updatedAt: now,
        },
      };
    },

    async listMyPayments(patientId: string) {
      return Array.from(payments.values()).filter(
        (p) => p.patientId === patientId && !p.dismissedAt,
      );
    },

    async dismissPayment(patientId: string, paymentId: string) {
      const payment = payments.get(paymentId);
      if (!payment) {
        throw new AppError("Payment record not found", 404, "PAYMENT_NOT_FOUND");
      }
      if (payment.patientId !== patientId) {
        throw new AppError(
          "Forbidden: you do not have permission to dismiss this payment",
          403,
          "FORBIDDEN_OWNER",
        );
      }
      if (payment.status === "PAID") {
        throw new AppError(
          "Paid transactions cannot be dismissed",
          409,
          "PAID_PAYMENT_CANNOT_BE_DISMISSED",
        );
      }
      payment.dismissedAt = payment.dismissedAt ?? new Date().toISOString();
      return { ...payment };
    },

    async getAppointmentPayment(patientId: string, appointmentId: string) {
      const apt = appointments.get(appointmentId);
      if (!apt) throw new AppError("Not found", 404);
      if (apt.patientId !== patientId) throw new AppError("Forbidden", 403);
      const payment = Array.from(payments.values()).find(
        (p) => p.appointmentId === appointmentId,
      );
      if (!payment) throw new AppError("Not found", 404);
      return payment;
    },

    async handleStripeWebhook(
      rawBody: Buffer,
      signature: string,
    ): Promise<WebhookResult> {
      let event: StripeWebhookEventPayload;
      try {
        event = mockStripe.gateway.constructWebhookEvent(
          rawBody,
          signature,
          TEST_WEBHOOK_SECRET,
        );
      } catch {
        throw new AppError(
          "Invalid Stripe webhook signature",
          400,
          "INVALID_WEBHOOK_SIGNATURE",
        );
      }

      const existingEvent = processedEvents.get(event.id);
      if (existingEvent) {
        if (existingEvent.status === "PROCESSED") {
          return { received: true, duplicate: true, eventType: event.type };
        }
        if (existingEvent.status === "PROCESSING") {
          throw new AppError(
            "Webhook event is currently being processed",
            409,
            "WEBHOOK_IN_PROGRESS",
          );
        }
      }

      processedEvents.set(event.id, { status: "PROCESSING", lastError: null });

      try {
        if (holdWebhookProcessingMs > 0) {
          await new Promise((r) => setTimeout(r, holdWebhookProcessingMs));
        }
        if (failNextWebhookDbOnce) {
          failNextWebhookDbOnce = false;
          throw new AppError("Transient DB failure during webhook", 500);
        }

        const obj = event.data.object;
        const sessionId = typeof obj.id === "string" ? obj.id : "";
        const payment = Array.from(payments.values()).find(
          (p) => p.stripeCheckoutSessionId === sessionId,
        );
        if (payment) {
          const appointment = appointments.get(payment.appointmentId);

          if (event.type === "checkout.session.completed") {
            await reconcileCompletedSession({
              id: sessionId,
              paymentStatus:
                typeof obj.payment_status === "string"
                  ? obj.payment_status
                  : "paid",
              paymentIntentId:
                typeof obj.payment_intent === "string"
                  ? obj.payment_intent
                  : "pi_default",
              metadata: {},
            });
          } else if (
            event.type === "checkout.session.expired" ||
            event.type === "checkout.session.async_payment_failed"
          ) {
            if (payment.status === "PENDING") {
              payment.status =
                event.type === "checkout.session.expired"
                  ? "EXPIRED"
                  : "FAILED";
              if (appointment && appointment.status === "PENDING_PAYMENT") {
                appointment.status = "EXPIRED";
                const slot = slots.get(appointment.slotId);
                if (slot) slot.isBooked = false;
              }
            }
          }
        }

        processedEvents.set(event.id, {
          status: "PROCESSED",
          lastError: null,
        });
        return { received: true, eventType: event.type };
      } catch (err) {
        processedEvents.set(event.id, {
          status: "FAILED",
          lastError: err instanceof Error ? err.message : "error",
        });
        throw err;
      }
    },

    reconcileCompletedSession,

    async retryRefund(paymentId: string) {
      const payment = payments.get(paymentId);
      if (!payment) {
        throw new AppError("Payment not found", 404, "PAYMENT_NOT_FOUND");
      }
      return attemptRefund(
        payment,
        payment.refundReason ?? "Late payment refund retry",
      );
    },

    async retryFailedRefunds() {
      const failedList = Array.from(payments.values()).filter(
        (p) => p.status === "PAID" && p.refundStatus === "FAILED",
      );
      let succeeded = 0;
      let failed = 0;
      for (const p of failedList) {
        const res = await attemptRefund(p, p.refundReason ?? "Retry");
        if (res.refundStatus === "SUCCEEDED") succeeded += 1;
        else failed += 1;
      }
      return { attempted: failedList.length, succeeded, failed };
    },
  };

  return {
    service,
    mockStripe,
    slots,
    appointments,
    payments,
    processedEvents,
    expireHoldWithStripe,
    setFailNextWebhookDbOnce: (val: boolean) => {
      failNextWebhookDbOnce = val;
    },
    setHoldWebhookProcessingMs: (ms: number) => {
      holdWebhookProcessingMs = ms;
    },
  };
}

async function signToken(role: "USER" | "OPERATOR" | "ADMIN", id: string) {
  return new SignJWT({
    id,
    email: `${id}@carenest.test`,
    role,
    operatorVerified: false,
  })
    .setProtectedHeader({ alg: "EdDSA", kid: "payment-test-key" })
    .setSubject(id)
    .setIssuer(TEST_ISSUER)
    .setAudience(TEST_AUDIENCE)
    .setIssuedAt()
    .setExpirationTime("15m")
    .sign(privateKey);
}

let harness: ReturnType<typeof createInMemoryPaymentHarness>;

before(async () => {
  const pair = await generateKeyPair("EdDSA");
  privateKey = pair.privateKey;
  const publicJwk = await exportJWK(pair.publicKey);
  publicJwk.kid = "payment-test-key";
  publicJwk.alg = "EdDSA";
  publicJwk.use = "sig";

  const localJwks = createLocalJWKSet({ keys: [publicJwk] });
  const requireAuth = createRequireAuth((token) =>
    verifyBetterAuthJwt(token, {
      jwks: localJwks as unknown as JwksResolver,
      issuer: TEST_ISSUER,
      audience: TEST_AUDIENCE,
    }),
  );

  harness = createInMemoryPaymentHarness();

  const app = express();
  app.use("/api/v1/webhooks", createWebhookRoutes(harness.service));
  app.post(
    "/api/v1/payments/webhook",
    ...createStripeWebhookMiddleware(harness.service),
  );
  app.use(express.json());
  app.use(
    "/api/v1/payments",
    createPaymentRoutes({
      authMiddleware: requireAuth,
      service: harness.service,
    }),
  );
  app.use(notFound);
  app.use(errorHandler);

  server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => {
    server.once("listening", () => resolve());
  });
  const address = server.address();
  if (!address || typeof address === "string") {
    throw new Error("Failed to bind test server");
  }
  baseUrl = `http://127.0.0.1:${address.port}`;
});

after(async () => {
  await new Promise<void>((resolve, reject) => {
    server.close((err) => (err ? reject(err) : resolve()));
  });
});

function seedAppointment(opts: {
  id?: string;
  patientId?: string;
  status?: AppointmentStatus;
  expiresInMs?: number;
}) {
  const slotId = new Types.ObjectId().toString();
  const aptId = opts.id ?? new Types.ObjectId().toString();
  harness.slots.set(slotId, { id: slotId, isBooked: true });
  const apt: MockAppointment = {
    id: aptId,
    patientId: opts.patientId ?? patientAId,
    doctorId,
    slotId,
    doctorName: "Dr. Nusrat Jahan",
    consultationFee: 1200,
    status: opts.status ?? "PENDING_PAYMENT",
    expiresAt: new Date(Date.now() + (opts.expiresInMs ?? 300_000)),
    paymentId: null,
    stripeCheckoutSessionId: null,
    paidAt: null,
  };
  harness.appointments.set(aptId, apt);
  return apt;
}

describe("Stripe Checkout, Webhook, Expiry & Refund Safety", () => {
  it("creates a Checkout Session for valid hold, prevents duplicate sessions, and enforces ownership/expiry", async () => {
    const tokenA = await signToken("USER", patientAId);
    const tokenB = await signToken("USER", patientBId);

    const validApt = seedAppointment({ patientId: patientAId });

    // Wrong owner rejected with 403
    const forbiddenRes = await fetch(`${baseUrl}/api/v1/payments/checkout`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${tokenB}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ appointmentId: validApt.id }),
    });
    assert.equal(forbiddenRes.status, 403);

    // Valid checkout creation
    const res1 = await fetch(`${baseUrl}/api/v1/payments/checkout`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${tokenA}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ appointmentId: validApt.id }),
    });
    assert.equal(res1.status, 201);
    const body1 = (await res1.json()) as {
      data: CheckoutSessionResponse;
    };
    assert.ok(body1.data.checkoutUrl.includes("cs_test_"));
    assert.equal(body1.data.payment.status, "PENDING");
    assert.equal(body1.data.payment.amount, 1200);

    // Idempotent second call returns same Checkout Session without calling Stripe again
    const countBefore = harness.mockStripe.sessionsCreated.length;
    const res2 = await fetch(`${baseUrl}/api/v1/payments/checkout`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${tokenA}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ appointmentId: validApt.id }),
    });
    assert.equal(res2.status, 201);
    const body2 = (await res2.json()) as {
      data: CheckoutSessionResponse;
    };
    assert.equal(
      body2.data.payment.stripeCheckoutSessionId,
      body1.data.payment.stripeCheckoutSessionId,
    );
    assert.equal(harness.mockStripe.sessionsCreated.length, countBefore);

    // Expired hold with free slot -> creates fresh PENDING_PAYMENT appointment & distinct Checkout Session, preserving old EXPIRED history
    const expiredApt = seedAppointment({
      patientId: patientAId,
      expiresInMs: -5000,
    });
    const expRes = await fetch(`${baseUrl}/api/v1/payments/checkout`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${tokenA}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ appointmentId: expiredApt.id }),
    });
    assert.equal(expRes.status, 201);
    const expBody = (await expRes.json()) as {
      data: CheckoutSessionResponse;
    };
    assert.notEqual(expBody.data.appointment.id, expiredApt.id);
    assert.equal(expBody.data.appointment.status, "PENDING_PAYMENT");
    assert.equal(harness.appointments.get(expiredApt.id)?.status, "EXPIRED");

    // Re-clicking Pay Now on old EXPIRED appointment reuses active PENDING_PAYMENT appointment instead of creating duplicate
    const reuseRes = await fetch(`${baseUrl}/api/v1/payments/checkout`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${tokenA}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ appointmentId: expiredApt.id }),
    });
    assert.equal(reuseRes.status, 201);
    const reuseBody = (await reuseRes.json()) as {
      data: CheckoutSessionResponse;
    };
    assert.equal(reuseBody.data.appointment.id, expBody.data.appointment.id);
    assert.equal(
      reuseBody.data.payment.stripeCheckoutSessionId,
      expBody.data.payment.stripeCheckoutSessionId,
    );

    // Expired hold when another patient has already booked the slot -> 409 SLOT_NO_LONGER_AVAILABLE
    const takenExpiredApt = seedAppointment({
      patientId: patientAId,
      status: "EXPIRED",
      expiresInMs: -5000,
    });
    // Slot remains booked by another patient
    const otherActiveId = new Types.ObjectId().toString();
    harness.appointments.set(otherActiveId, {
      id: otherActiveId,
      patientId: patientBId,
      doctorId,
      slotId: takenExpiredApt.slotId,
      doctorName: "Dr. Nusrat Jahan",
      consultationFee: 1200,
      status: "CONFIRMED",
      expiresAt: null,
      paymentId: null,
      stripeCheckoutSessionId: null,
      paidAt: new Date().toISOString(),
    });
    const blockedRes = await fetch(`${baseUrl}/api/v1/payments/checkout`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${tokenA}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ appointmentId: takenExpiredApt.id }),
    });
    assert.equal(blockedRes.status, 409);
    const blockedBody = (await blockedRes.json()) as { code?: string };
    assert.equal(blockedBody.code, "SLOT_NO_LONGER_AVAILABLE");
  });

  it("rejects invalid webhook signatures, confirms appointment on completed webhook, and handles duplicate events idempotently", async () => {
    const tokenA = await signToken("USER", patientAId);
    const apt = seedAppointment({ patientId: patientAId });

    const checkoutRes = await fetch(`${baseUrl}/api/v1/payments/checkout`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${tokenA}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ appointmentId: apt.id }),
    });
    const checkoutBody = (await checkoutRes.json()) as {
      data: CheckoutSessionResponse;
    };
    const sessionId = checkoutBody.data.payment.stripeCheckoutSessionId;

    const eventPayload = JSON.stringify({
      id: "evt_completed_1",
      type: "checkout.session.completed",
      data: {
        object: {
          id: sessionId,
          payment_status: "paid",
          payment_intent: "pi_test_101",
          metadata: { appointmentId: apt.id, patientId: patientAId },
        },
      },
    });

    // Invalid signature -> 400
    const badSigRes = await fetch(`${baseUrl}/api/v1/webhooks/stripe`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "stripe-signature": "invalid_sig",
      },
      body: eventPayload,
    });
    assert.equal(badSigRes.status, 400);

    // Valid signature -> confirms appointment & marks payment PAID
    const okRes = await fetch(`${baseUrl}/api/v1/webhooks/stripe`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "stripe-signature": "valid_sig",
      },
      body: eventPayload,
    });
    assert.equal(okRes.status, 200);
    assert.equal(harness.appointments.get(apt.id)?.status, "CONFIRMED");
    assert.equal(
      harness.payments.get(checkoutBody.data.payment.id)?.status,
      "PAID",
    );

    // Duplicate webhook event -> idempotent 200 with duplicate: true
    const dupRes = await fetch(`${baseUrl}/api/v1/webhooks/stripe`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "stripe-signature": "valid_sig",
      },
      body: eventPayload,
    });
    assert.equal(dupRes.status, 200);
    const dupBody = (await dupRes.json()) as {
      data: { duplicate?: boolean };
    };
    assert.equal(dupBody.data.duplicate, true);
  });

  it("handles expired/failed Checkout Sessions, Stripe expiration failure & retry", async () => {
    const tokenA = await signToken("USER", patientAId);
    const apt1 = seedAppointment({ patientId: patientAId });

    const checkoutRes = await fetch(`${baseUrl}/api/v1/payments/checkout`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${tokenA}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ appointmentId: apt1.id }),
    });
    const sessionId = (
      (await checkoutRes.json()) as { data: CheckoutSessionResponse }
    ).data.payment.stripeCheckoutSessionId;

    // Simulate hold expiry + temporary Stripe API failure -> slot stays locked
    apt1.expiresAt = new Date(Date.now() - 1000);
    harness.mockStripe.setFailExpireOnce(true);
    harness.mockStripe.setFailRetrieveOnce(true);
    const releasedOnFail = await harness.expireHoldWithStripe(apt1);
    assert.equal(releasedOnFail, false);
    assert.equal(harness.slots.get(apt1.slotId)?.isBooked, true);

    // Retry when Stripe recovers -> expires Stripe session and releases slot
    const releasedOnRetry = await harness.expireHoldWithStripe(apt1);
    assert.equal(releasedOnRetry, true);
    assert.equal(harness.mockStripe.expiredSessions.has(sessionId), true);
    assert.equal(apt1.status, "EXPIRED");
    assert.equal(harness.slots.get(apt1.slotId)?.isBooked, false);

    // checkout.session.async_payment_failed webhook releases slot & marks FAILED
    const apt2 = seedAppointment({ patientId: patientAId });
    const c2 = await fetch(`${baseUrl}/api/v1/payments/checkout`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${tokenA}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ appointmentId: apt2.id }),
    });
    const s2 = ((await c2.json()) as { data: CheckoutSessionResponse }).data
      .payment.stripeCheckoutSessionId;

    await fetch(`${baseUrl}/api/v1/webhooks/stripe`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "stripe-signature": "valid_sig",
      },
      body: JSON.stringify({
        id: "evt_failed_1",
        type: "checkout.session.async_payment_failed",
        data: { object: { id: s2 } },
      }),
    });
    assert.equal(apt2.status, "EXPIRED");
    assert.equal(harness.slots.get(apt2.slotId)?.isBooked, false);
  });

  it("refunds late payments when hold expired or another patient booked the slot, without overwriting", async () => {
    const tokenA = await signToken("USER", patientAId);
    const tokenB = await signToken("USER", patientBId);

    // Case 1: Late payment after hold expired (even if slot still free) -> refund, do not confirm
    const lateApt = seedAppointment({ patientId: patientAId });
    const c1 = await fetch(`${baseUrl}/api/v1/payments/checkout`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${tokenA}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ appointmentId: lateApt.id }),
    });
    const p1 = ((await c1.json()) as { data: CheckoutSessionResponse }).data
      .payment;
    lateApt.expiresAt = new Date(Date.now() - 1000);

    await fetch(`${baseUrl}/api/v1/webhooks/stripe`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "stripe-signature": "valid_sig",
      },
      body: JSON.stringify({
        id: "evt_late_1",
        type: "checkout.session.completed",
        data: {
          object: {
            id: p1.stripeCheckoutSessionId,
            payment_status: "paid",
            payment_intent: "pi_late_1",
          },
        },
      }),
    });
    assert.equal(lateApt.status, "EXPIRED");
    assert.equal(harness.payments.get(p1.id)?.status, "REFUNDED");
    assert.equal(harness.payments.get(p1.id)?.refundStatus, "SUCCEEDED");

    // Case 2: Another patient confirmed the same slot -> refund Patient A's late payment, never overwrite Patient B
    const raceAptA = seedAppointment({ patientId: patientAId });
    const c2 = await fetch(`${baseUrl}/api/v1/payments/checkout`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${tokenA}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ appointmentId: raceAptA.id }),
    });
    const p2 = ((await c2.json()) as { data: CheckoutSessionResponse }).data
      .payment;
    raceAptA.status = "EXPIRED";

    // Patient B books & confirms the same slot
    const raceAptBId = new Types.ObjectId().toString();
    harness.appointments.set(raceAptBId, {
      id: raceAptBId,
      patientId: patientBId,
      doctorId,
      slotId: raceAptA.slotId,
      doctorName: "Dr. Nusrat Jahan",
      consultationFee: 1200,
      status: "CONFIRMED",
      expiresAt: null,
      paymentId: null,
      stripeCheckoutSessionId: null,
      paidAt: new Date().toISOString(),
    });

    const refundCountBefore = harness.mockStripe.refundsCreated.length;
    await fetch(`${baseUrl}/api/v1/webhooks/stripe`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "stripe-signature": "valid_sig",
      },
      body: JSON.stringify({
        id: "evt_late_race",
        type: "checkout.session.completed",
        data: {
          object: {
            id: p2.stripeCheckoutSessionId,
            payment_status: "paid",
            payment_intent: "pi_late_race",
          },
        },
      }),
    });
    assert.equal(harness.appointments.get(raceAptBId)?.status, "CONFIRMED");
    assert.equal(harness.payments.get(p2.id)?.status, "REFUNDED");
    assert.equal(
      harness.mockStripe.refundsCreated.length,
      refundCountBefore + 1,
    );

    // Patient payment history & ownership check
    const myPaymentsRes = await fetch(`${baseUrl}/api/v1/payments/my`, {
      headers: { Authorization: `Bearer ${tokenA}` },
    });
    assert.equal(myPaymentsRes.status, 200);
    const forbiddenStatusRes = await fetch(
      `${baseUrl}/api/v1/payments/appointment/${raceAptA.id}`,
      { headers: { Authorization: `Bearer ${tokenB}` } },
    );
    assert.equal(forbiddenStatusRes.status, 403);
  });

  it("defines unique partial PAID index on PaymentModel and unique eventId on StripeWebhookEventModel", () => {
    const paymentIndexes = PaymentModel.schema.indexes();
    const hasPaidUnique = paymentIndexes.some(
      ([fields, options]) =>
        fields.appointmentId === 1 &&
        options?.unique === true &&
        (options?.partialFilterExpression as { status?: string })?.status ===
          "PAID",
    );
    assert.equal(hasPaidUnique, true);

    const hasPendingUnique = paymentIndexes.some(
      ([fields, options]) =>
        fields.appointmentId === 1 &&
        options?.unique === true &&
        (options?.partialFilterExpression as { status?: string })?.status ===
          "PENDING",
    );
    assert.equal(hasPendingUnique, true);

    const eventPath = StripeWebhookEventModel.schema.path("eventId");
    assert.ok(eventPath);
    const statusPath = StripeWebhookEventModel.schema.path("status");
    assert.ok(statusPath);
    assert.deepEqual(WEBHOOK_EVENT_STATUSES, [
      "PROCESSING",
      "PROCESSED",
      "FAILED",
    ]);
  });

  it("retries failed webhook events, blocks concurrent duplicate processing, retries failed refunds, and recovers completed Stripe sessions", async () => {
    const tokenA = await signToken("USER", patientAId);

    // 1. Webhook transient failure -> 500 + FAILED, then Stripe retry -> 200 + PROCESSED
    const apt1 = seedAppointment({ patientId: patientAId });
    const c1 = await fetch(`${baseUrl}/api/v1/payments/checkout`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${tokenA}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ appointmentId: apt1.id }),
    });
    const p1 = ((await c1.json()) as { data: CheckoutSessionResponse }).data
      .payment;

    const retryEventPayload = JSON.stringify({
      id: "evt_transient_retry_1",
      type: "checkout.session.completed",
      data: {
        object: {
          id: p1.stripeCheckoutSessionId,
          payment_status: "paid",
          payment_intent: "pi_retry_1",
        },
      },
    });

    harness.setFailNextWebhookDbOnce(true);
    const failedDelivery = await fetch(`${baseUrl}/api/v1/webhooks/stripe`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "stripe-signature": "valid_sig",
      },
      body: retryEventPayload,
    });
    assert.equal(failedDelivery.status, 500);
    assert.equal(
      harness.processedEvents.get("evt_transient_retry_1")?.status,
      "FAILED",
    );

    const retryDelivery = await fetch(`${baseUrl}/api/v1/webhooks/stripe`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "stripe-signature": "valid_sig",
      },
      body: retryEventPayload,
    });
    assert.equal(retryDelivery.status, 200);
    assert.equal(
      harness.processedEvents.get("evt_transient_retry_1")?.status,
      "PROCESSED",
    );
    assert.equal(harness.appointments.get(apt1.id)?.status, "CONFIRMED");

    // 2. Concurrent duplicate webhook delivery while PROCESSING -> 1 succeeds (200), 1 gets 409
    const apt2 = seedAppointment({ patientId: patientAId });
    const c2 = await fetch(`${baseUrl}/api/v1/payments/checkout`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${tokenA}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ appointmentId: apt2.id }),
    });
    const p2 = ((await c2.json()) as { data: CheckoutSessionResponse }).data
      .payment;
    const concurrentPayload = JSON.stringify({
      id: "evt_concurrent_1",
      type: "checkout.session.completed",
      data: {
        object: {
          id: p2.stripeCheckoutSessionId,
          payment_status: "paid",
          payment_intent: "pi_conc_1",
        },
      },
    });

    harness.setHoldWebhookProcessingMs(30);
    const [w1, w2] = await Promise.all([
      fetch(`${baseUrl}/api/v1/webhooks/stripe`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "stripe-signature": "valid_sig",
        },
        body: concurrentPayload,
      }),
      fetch(`${baseUrl}/api/v1/webhooks/stripe`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "stripe-signature": "valid_sig",
        },
        body: concurrentPayload,
      }),
    ]);
    harness.setHoldWebhookProcessingMs(0);
    assert.deepEqual([w1.status, w2.status].sort((a, b) => a - b), [200, 409]);

    // 3. Failed refund preserved as FAILED, then retryFailedRefunds succeeds reusing deterministic idempotencyKey
    const apt3 = seedAppointment({ patientId: patientAId });
    const c3 = await fetch(`${baseUrl}/api/v1/payments/checkout`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${tokenA}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ appointmentId: apt3.id }),
    });
    const p3 = ((await c3.json()) as { data: CheckoutSessionResponse }).data
      .payment;
    apt3.expiresAt = new Date(Date.now() - 1000);
    harness.mockStripe.setFailRefundOnce(true);

    await fetch(`${baseUrl}/api/v1/webhooks/stripe`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "stripe-signature": "valid_sig",
      },
      body: JSON.stringify({
        id: "evt_refund_fail_1",
        type: "checkout.session.completed",
        data: {
          object: {
            id: p3.stripeCheckoutSessionId,
            payment_status: "paid",
            payment_intent: "pi_refund_retry",
          },
        },
      }),
    });
    assert.equal(harness.payments.get(p3.id)?.status, "PAID");
    assert.equal(harness.payments.get(p3.id)?.refundStatus, "FAILED");

    const retryStats = await harness.service.retryFailedRefunds();
    assert.deepEqual(retryStats, { attempted: 1, succeeded: 1, failed: 0 });
    assert.equal(harness.payments.get(p3.id)?.status, "REFUNDED");
    assert.equal(harness.payments.get(p3.id)?.refundStatus, "SUCCEEDED");
    const lastRefund =
      harness.mockStripe.refundsCreated[
        harness.mockStripe.refundsCreated.length - 1
      ];
    assert.equal(lastRefund?.idempotencyKey, `refund-${p3.id}`);

    // 4. Completed-session recovery when expireCheckoutSession fails because session is already complete
    const apt4 = seedAppointment({ patientId: patientAId });
    await fetch(`${baseUrl}/api/v1/payments/checkout`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${tokenA}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ appointmentId: apt4.id }),
    });
    apt4.expiresAt = new Date(Date.now() - 1000);

    // If Stripe reports still open, keep slot locked
    harness.mockStripe.setFailExpireWithRetrieveStatus("open");
    const releasedWhenOpen = await harness.expireHoldWithStripe(apt4);
    assert.equal(releasedWhenOpen, false);
    assert.equal(harness.slots.get(apt4.slotId)?.isBooked, true);

    // If Stripe reports complete + paid, reconcile safely (late payment -> refund, never confirm expired hold)
    harness.mockStripe.setFailExpireWithRetrieveStatus("complete");
    await harness.expireHoldWithStripe(apt4);
    harness.mockStripe.setFailExpireWithRetrieveStatus(null);
    assert.equal(apt4.status, "EXPIRED");
    const apt4Payment = Array.from(harness.payments.values()).find(
      (p) => p.appointmentId === apt4.id,
    );
    assert.equal(apt4Payment?.status, "REFUNDED");

    // 5. Concurrent checkout requests for the same active appointment create only 1 PENDING payment and 1 Stripe session
    const concApt = seedAppointment({ patientId: patientAId });
    const sessionsBeforeConc = harness.mockStripe.sessionsCreated.length;
    const [concRes1, concRes2] = await Promise.all([
      fetch(`${baseUrl}/api/v1/payments/checkout`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${tokenA}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ appointmentId: concApt.id }),
      }),
      fetch(`${baseUrl}/api/v1/payments/checkout`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${tokenA}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ appointmentId: concApt.id }),
      }),
    ]);
    assert.equal(concRes1.status, 201);
    assert.equal(concRes2.status, 201);
    const concBody1 = (await concRes1.json()) as {
      data: CheckoutSessionResponse;
    };
    const concBody2 = (await concRes2.json()) as {
      data: CheckoutSessionResponse;
    };
    assert.equal(concBody1.data.payment.id, concBody2.data.payment.id);
    assert.equal(
      concBody1.data.payment.stripeCheckoutSessionId,
      concBody2.data.payment.stripeCheckoutSessionId,
    );
    assert.equal(
      harness.mockStripe.sessionsCreated.length,
      sessionsBeforeConc + 1,
    );
    const pendingForConc = Array.from(harness.payments.values()).filter(
      (p) => p.appointmentId === concApt.id && p.status === "PENDING",
    );
    assert.equal(pendingForConc.length, 1);
  });

  it("recovers winning PENDING payment on 11000 conflict and expires orphaned Stripe session", async () => {
    const patientId = new Types.ObjectId();
    const doctorId = new Types.ObjectId();
    const slotId = new Types.ObjectId();
    const appointmentId = new Types.ObjectId();
    const winningPaymentId = new Types.ObjectId();
    const now = new Date();
    const futureExpiry = new Date(now.getTime() + 4 * 60_000);

    const appointmentDoc = {
      _id: appointmentId,
      patientId,
      doctorId,
      slotId,
      doctorName: "Dr. Race Test",
      patientName: "Patient Race",
      date: "2026-12-25",
      startTime: "10:00",
      endTime: "10:30",
      consultationFee: 1500,
      mode: "ONLINE",
      status: "PENDING_PAYMENT",
      expiresAt: futureExpiry,
      cancelledAt: null,
      createdAt: now,
      updatedAt: now,
    };

    const winningPaymentDoc = {
      _id: winningPaymentId,
      appointmentId,
      patientId,
      doctorId,
      amount: 1500,
      currency: "bdt",
      stripeCheckoutSessionId: "cs_winner_1",
      stripeCheckoutUrl: "https://checkout.stripe.com/pay/cs_winner_1",
      stripePaymentIntentId: null,
      status: "PENDING",
      refundStatus: "NONE",
      refundId: null,
      refundReason: null,
      refundedAt: null,
      paidAt: null,
      createdAt: now,
      updatedAt: now,
    };

    const expiredIds: string[] = [];
    const gateway = {
      async createCheckoutSession() {
        return {
          id: "cs_orphan_2",
          url: "https://checkout.stripe.com/pay/cs_orphan_2",
          paymentIntentId: null,
          status: "open",
        };
      },
      async expireCheckoutSession(sessionId: string) {
        expiredIds.push(sessionId);
        return { status: "expired" };
      },
      async retrieveCheckoutSession() {
        throw new Error("Unexpected retrieveCheckoutSession");
      },
      async createRefund() {
        throw new Error("Unexpected createRefund");
      },
      constructWebhookEvent() {
        throw new Error("Unexpected constructWebhookEvent");
      },
    };

    const service = createPaymentService(gateway);

    mock.method(UserModel, "findOne", () => ({
      lean: async () => ({
        _id: patientId,
        role: "USER",
        email: "patient@example.com",
        name: "Patient Race",
      }),
    }));
    mock.method(AppointmentModel, "findById", () => ({
      lean: async () => appointmentDoc,
    }));
    mock.method(SlotModel, "findById", () => ({
      lean: async () => ({
        _id: slotId,
        isBooked: true,
      }),
    }));

    let paymentFindCount = 0;
    mock.method(PaymentModel, "findOne", () => ({
      session() {
        return this;
      },
      lean: async () => {
        paymentFindCount += 1;
        // 1st call: pre-check before Stripe sees no PENDING payment yet
        // 2nd call: catch(11000) fallback sees winning PENDING payment from concurrent request
        return paymentFindCount === 1 ? null : winningPaymentDoc;
      },
    }));
    mock.method(PaymentModel, "countDocuments", async () => 1);
    mock.method(mongoose, "startSession", async () => ({
      async withTransaction() {
        const dupErr = Object.assign(new Error("E11000 duplicate key error"), {
          code: 11000,
        });
        throw dupErr;
      },
      async endSession() {},
    }));

    try {
      const result = await service.createCheckoutSession(
        patientId.toString(),
        appointmentId.toString(),
      );
      assert.equal(result.payment.id, winningPaymentId.toString());
      assert.equal(result.payment.stripeCheckoutSessionId, "cs_winner_1");
      assert.equal(
        result.checkoutUrl,
        "https://checkout.stripe.com/pay/cs_winner_1",
      );
      assert.deepEqual(expiredIds, ["cs_orphan_2"]);
    } finally {
      mock.restoreAll();
    }
  });

  it("enforces payment dismissal ownership/PAID protection, hides dismissed unpaid records from /my, and preserves DB records", async () => {
    const tokenA = await signToken("USER", patientAId);
    const tokenB = await signToken("USER", patientBId);

    // Seed an unpaid (EXPIRED) and a PAID payment for Patient A
    const aptUnpaid = seedAppointment({ patientId: patientAId, status: "EXPIRED" });
    const unpaidId = new Types.ObjectId().toString();
    harness.payments.set(unpaidId, {
      id: unpaidId,
      appointmentId: aptUnpaid.id,
      patientId: patientAId,
      doctorId: aptUnpaid.doctorId,
      amount: 1500,
      currency: "bdt",
      stripeCheckoutSessionId: "cs_unpaid_dismiss_1",
      stripePaymentIntentId: null,
      status: "EXPIRED",
      refundStatus: "NONE",
      stripeRefundId: null,
      refundReason: null,
      transactionRef: null,
      paidAt: null,
      refundedAt: null,
      dismissedAt: null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });

    const aptPaid = seedAppointment({ patientId: patientAId, status: "CONFIRMED" });
    const paidId = new Types.ObjectId().toString();
    harness.payments.set(paidId, {
      id: paidId,
      appointmentId: aptPaid.id,
      patientId: patientAId,
      doctorId: aptPaid.doctorId,
      amount: 1500,
      currency: "bdt",
      stripeCheckoutSessionId: "cs_paid_protect_1",
      stripePaymentIntentId: "pi_paid_protect_1",
      status: "PAID",
      refundStatus: "NONE",
      stripeRefundId: null,
      refundReason: null,
      transactionRef: "pi_paid_protect_1",
      paidAt: new Date().toISOString(),
      refundedAt: null,
      dismissedAt: null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });

    // Patient B cannot dismiss Patient A's unpaid payment -> 403
    const forbiddenRes = await fetch(
      `${baseUrl}/api/v1/payments/${unpaidId}/dismiss`,
      {
        method: "PATCH",
        headers: { Authorization: `Bearer ${tokenB}` },
      },
    );
    assert.equal(forbiddenRes.status, 403);

    // Patient A cannot dismiss a PAID payment -> 409
    const paidDismissRes = await fetch(
      `${baseUrl}/api/v1/payments/${paidId}/dismiss`,
      {
        method: "PATCH",
        headers: { Authorization: `Bearer ${tokenA}` },
      },
    );
    assert.equal(paidDismissRes.status, 409);

    // Patient A can dismiss an unpaid (EXPIRED) payment -> 200
    const dismissOkRes = await fetch(
      `${baseUrl}/api/v1/payments/${unpaidId}/dismiss`,
      {
        method: "PATCH",
        headers: { Authorization: `Bearer ${tokenA}` },
      },
    );
    assert.equal(dismissOkRes.status, 200);
    const dismissOkBody = (await dismissOkRes.json()) as {
      data: { payment: PaymentDto };
    };
    assert.ok(dismissOkBody.data.payment.dismissedAt);

    // Record stays in storage for Admin audit
    assert.ok(harness.payments.has(unpaidId));

    // Dismissed unpaid payment is hidden from GET /api/v1/payments/my while PAID remains visible
    const listRes = await fetch(`${baseUrl}/api/v1/payments/my`, {
      headers: { Authorization: `Bearer ${tokenA}` },
    });
    assert.equal(listRes.status, 200);
    const listBody = (await listRes.json()) as {
      data: { payments: PaymentDto[] };
    };
    assert.equal(
      listBody.data.payments.some((p) => p.id === unpaidId),
      false,
    );
    assert.equal(
      listBody.data.payments.some((p) => p.id === paidId),
      true,
    );
  });

  it("handles POST /api/v1/payments/webhook without JWT, verifies raw signature, confirms payment/appointment, and rejects missing secret", async () => {
    const tokenA = await signToken("USER", patientAId);
    const apt = seedAppointment({ patientId: patientAId });

    // Create checkout session first
    const checkoutRes = await fetch(`${baseUrl}/api/v1/payments/checkout`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${tokenA}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ appointmentId: apt.id }),
    });
    assert.equal(checkoutRes.status, 201);
    const checkoutBody = (await checkoutRes.json()) as {
      data: CheckoutSessionResponse;
    };
    const sessionId = checkoutBody.data.payment.stripeCheckoutSessionId;

    const payload = JSON.stringify({
      id: "evt_payments_webhook_1",
      type: "checkout.session.completed",
      data: {
        object: {
          id: sessionId,
          payment_status: "paid",
          status: "complete",
          payment_intent: "pi_payments_webhook_1",
          metadata: { appointmentId: apt.id, patientId: patientAId },
        },
      },
    });

    // Invalid signature -> 400 (never 401)
    const badSigRes = await fetch(`${baseUrl}/api/v1/payments/webhook`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "stripe-signature": "invalid_sig",
      },
      body: payload,
    });
    assert.equal(badSigRes.status, 400);

    // Valid signature without Authorization header -> 200 & confirms appointment
    const okRes = await fetch(`${baseUrl}/api/v1/payments/webhook`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "stripe-signature": "valid_sig",
      },
      body: payload,
    });
    assert.equal(okRes.status, 200);
    const okBody = (await okRes.json()) as { data: WebhookResult };
    assert.equal(okBody.data.received, true);

    assert.equal(harness.appointments.get(apt.id)?.status, "CONFIRMED");
    assert.equal(
      harness.payments.get(checkoutBody.data.payment.id)?.status,
      "PAID",
    );

    // Duplicate delivery -> 200 with duplicate: true
    const dupRes = await fetch(`${baseUrl}/api/v1/payments/webhook`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "stripe-signature": "valid_sig",
      },
      body: payload,
    });
    assert.equal(dupRes.status, 200);
    const dupBody = (await dupRes.json()) as { data: WebhookResult };
    assert.equal(dupBody.data.duplicate, true);

    // Missing STRIPE_WEBHOOK_SECRET -> 500 STRIPE_WEBHOOK_NOT_CONFIGURED
    const unconfiguredService = createPaymentService(
      harness.mockStripe.gateway,
      "",
    );
    await assert.rejects(
      () =>
        unconfiguredService.handleStripeWebhook(
          Buffer.from(payload),
          "valid_sig",
        ),
      (err: unknown) =>
        err instanceof AppError &&
        err.statusCode === 500 &&
        err.code === "STRIPE_WEBHOOK_NOT_CONFIGURED",
    );
  });
});
