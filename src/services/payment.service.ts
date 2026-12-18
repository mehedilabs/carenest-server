import mongoose, { Types } from "mongoose";
import {
  STRIPE_CANCEL_URL,
  STRIPE_CURRENCY,
  STRIPE_SUCCESS_URL,
  STRIPE_WEBHOOK_SECRET,
} from "../config/env.js";
import {
  AppointmentModel,
  type AppointmentDocument,
} from "../models/appointment.model.js";
import {
  PaymentModel,
  type PaymentDocument,
  type PaymentStatus,
  type RefundStatus,
} from "../models/payment.model.js";
import { SlotModel, type SlotDocument } from "../models/slot.model.js";
import { StripeWebhookEventModel } from "../models/stripe-webhook-event.model.js";
import { UserModel } from "../models/user.model.js";
import { AppError } from "../utils/app-error.js";
import {
  stripeGateway,
  type StripeGateway,
  type StripeWebhookEventPayload,
} from "../utils/stripe.js";
import { expireStaleHolds } from "./appointment.service.js";

export interface PaymentDto {
  id: string;
  appointmentId: string;
  patientId: string;
  doctorId: string;
  amount: number;
  currency: string;
  stripeCheckoutSessionId: string;
  stripePaymentIntentId: string | null;
  status: PaymentStatus;
  refundStatus: RefundStatus;
  stripeRefundId: string | null;
  refundReason: string | null;
  transactionRef: string | null;
  paidAt: string | null;
  refundedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CheckoutSessionResponse {
  checkoutUrl: string;
  payment: PaymentDto;
}

export interface WebhookResult {
  received: boolean;
  duplicate?: boolean;
  eventType: string;
}

export interface PaymentService {
  createCheckoutSession(
    patientId: string,
    appointmentId: string,
  ): Promise<CheckoutSessionResponse>;
  listMyPayments(patientId: string): Promise<PaymentDto[]>;
  getAppointmentPayment(
    patientId: string,
    appointmentId: string,
  ): Promise<PaymentDto>;
  handleStripeWebhook(
    rawBody: Buffer,
    signature: string,
  ): Promise<WebhookResult>;
  reconcileCompletedSession(session: {
    id: string;
    paymentStatus: string | null;
    paymentIntentId: string | null;
    metadata: Record<string, string>;
  }): Promise<void>;
  retryRefund(paymentId: string): Promise<PaymentDto>;
  retryFailedRefunds(): Promise<{
    attempted: number;
    succeeded: number;
    failed: number;
  }>;
}

function parseObjectId(id: string, label: string): Types.ObjectId {
  if (!Types.ObjectId.isValid(id)) {
    throw new AppError(`Invalid ${label}`, 400);
  }
  return new Types.ObjectId(id);
}

function mapPaymentDto(payment: PaymentDocument): PaymentDto {
  return {
    id: payment._id.toString(),
    appointmentId: payment.appointmentId.toString(),
    patientId: payment.patientId.toString(),
    doctorId: payment.doctorId.toString(),
    amount: payment.amount,
    currency: payment.currency,
    stripeCheckoutSessionId: payment.stripeCheckoutSessionId,
    stripePaymentIntentId: payment.stripePaymentIntentId ?? null,
    status: payment.status,
    refundStatus: payment.refundStatus,
    stripeRefundId: payment.stripeRefundId ?? null,
    refundReason: payment.refundReason ?? null,
    transactionRef: payment.transactionRef ?? null,
    paidAt: payment.paidAt ? payment.paidAt.toISOString() : null,
    refundedAt: payment.refundedAt ? payment.refundedAt.toISOString() : null,
    createdAt: payment.createdAt.toISOString(),
    updatedAt: payment.updatedAt.toISOString(),
  };
}

function isDuplicateKeyError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: unknown }).code === 11000
  );
}

function extractPaymentIntentId(
  rawIntent: unknown,
): string | null {
  if (typeof rawIntent === "string" && rawIntent.trim()) {
    return rawIntent.trim();
  }
  if (
    rawIntent &&
    typeof rawIntent === "object" &&
    "id" in rawIntent &&
    typeof (rawIntent as { id?: unknown }).id === "string"
  ) {
    return (rawIntent as { id: string }).id;
  }
  return null;
}

export function createPaymentService(
  gateway: StripeGateway = stripeGateway,
  webhookSecret: string = STRIPE_WEBHOOK_SECRET,
): PaymentService {
  async function triggerLatePaymentRefund(
    payment: PaymentDocument,
    reason: string,
  ): Promise<PaymentDocument | null> {
    if (!payment.stripePaymentIntentId) {
      return PaymentModel.findOneAndUpdate(
        { _id: payment._id, refundStatus: { $ne: "SUCCEEDED" } },
        {
          $set: {
            refundStatus: "FAILED",
            refundReason: `${reason} (missing Stripe payment intent ID)`,
          },
        },
        { returnDocument: "after" },
      ).lean<PaymentDocument | null>();
    }

    if (payment.refundStatus === "SUCCEEDED" || payment.status === "REFUNDED") {
      return payment;
    }

    // Atomically claim refund processing to prevent concurrent duplicate refund attempts
    const claimed = await PaymentModel.findOneAndUpdate(
      {
        _id: payment._id,
        status: { $ne: "REFUNDED" },
        refundStatus: { $in: ["NONE", "PENDING", "FAILED"] },
      },
      { $set: { refundStatus: "PENDING" } },
      { returnDocument: "after" },
    ).lean<PaymentDocument | null>();

    if (!claimed) {
      return PaymentModel.findById(payment._id).lean<PaymentDocument | null>();
    }

    try {
      const refund = await gateway.createRefund({
        paymentIntentId: payment.stripePaymentIntentId,
        reason,
        idempotencyKey: `refund-${payment._id.toString()}`,
      });

      return PaymentModel.findOneAndUpdate(
        { _id: payment._id },
        {
          $set: {
            status: "REFUNDED",
            refundStatus: "SUCCEEDED",
            stripeRefundId: refund.id,
            refundReason: reason,
            refundedAt: new Date(),
          },
        },
        { returnDocument: "after" },
      ).lean<PaymentDocument | null>();
    } catch (error) {
      const errorMessage =
        error instanceof Error ? error.message : "Stripe refund failed";
      return PaymentModel.findOneAndUpdate(
        { _id: payment._id, refundStatus: { $ne: "SUCCEEDED" } },
        {
          $set: {
            refundStatus: "FAILED",
            refundReason: `${reason} (${errorMessage})`,
          },
        },
        { returnDocument: "after" },
      ).lean<PaymentDocument | null>();
    }
  }

  async function processCheckoutCompleted(
    sessionObject: Record<string, unknown>,
  ): Promise<void> {
    const stripeSessionId =
      typeof sessionObject.id === "string" ? sessionObject.id : "";
    if (!stripeSessionId) {
      return;
    }

    const paymentStatus =
      typeof sessionObject.payment_status === "string"
        ? sessionObject.payment_status
        : "";

    if (paymentStatus !== "paid") {
      return;
    }

    const paymentIntentId = extractPaymentIntentId(
      sessionObject.payment_intent,
    );
    const metadata =
      sessionObject.metadata &&
      typeof sessionObject.metadata === "object" &&
      !Array.isArray(sessionObject.metadata)
        ? (sessionObject.metadata as Record<string, unknown>)
        : {};
    const metadataAppointmentId =
      typeof metadata.appointmentId === "string"
        ? metadata.appointmentId
        : null;

    let refundTarget: { payment: PaymentDocument; reason: string } | null =
      null;

    const txSession = await mongoose.startSession();
    try {
      await txSession.withTransaction(async () => {
        const now = new Date();
        let payment = await PaymentModel.findOne({
          stripeCheckoutSessionId: stripeSessionId,
        })
          .session(txSession)
          .lean<PaymentDocument | null>();

        if (!payment && metadataAppointmentId && Types.ObjectId.isValid(metadataAppointmentId)) {
          payment = await PaymentModel.findOne({
            appointmentId: new Types.ObjectId(metadataAppointmentId),
          })
            .session(txSession)
            .lean<PaymentDocument | null>();
        }

        if (!payment) {
          return;
        }

        if (payment.status === "PAID" || payment.status === "REFUNDED") {
          return;
        }

        const appointment = await AppointmentModel.findById(
          payment.appointmentId,
        )
          .session(txSession)
          .lean<AppointmentDocument | null>();

        if (!appointment) {
          const updatedPayment = await PaymentModel.findOneAndUpdate(
            { _id: payment._id },
            {
              $set: {
                status: "PAID",
                stripePaymentIntentId: paymentIntentId,
                transactionRef: paymentIntentId ?? stripeSessionId,
                paidAt: now,
                refundStatus: "PENDING",
                refundReason: "Appointment record not found",
              },
            },
            { returnDocument: "after", session: txSession },
          ).lean<PaymentDocument | null>();

          if (updatedPayment) {
            refundTarget = {
              payment: updatedPayment,
              reason: "Appointment record not found",
            };
          }
          return;
        }

        const isHoldStillValid =
          appointment.status === "PENDING_PAYMENT" &&
          (!appointment.expiresAt || appointment.expiresAt > now);

        const slot = await SlotModel.findById(appointment.slotId)
          .session(txSession)
          .lean<SlotDocument | null>();

        const anotherActiveAppointment = await AppointmentModel.findOne(
          {
            _id: { $ne: appointment._id },
            slotId: appointment.slotId,
            status: {
              $in: ["PENDING_PAYMENT", "PENDING", "CONFIRMED", "COMPLETED"],
            },
          },
          { _id: 1 },
        )
          .session(txSession)
          .lean<{ _id: Types.ObjectId } | null>();

        const canConfirm =
          isHoldStillValid &&
          Boolean(slot?.isBooked) &&
          !anotherActiveAppointment;

        if (canConfirm) {
          await PaymentModel.updateOne(
            { _id: payment._id },
            {
              $set: {
                status: "PAID",
                stripePaymentIntentId: paymentIntentId,
                transactionRef: paymentIntentId ?? stripeSessionId,
                paidAt: now,
                refundStatus: "NONE",
              },
            },
            { session: txSession },
          );

          await AppointmentModel.updateOne(
            { _id: appointment._id, status: "PENDING_PAYMENT" },
            {
              $set: {
                status: "CONFIRMED",
                paidAt: now,
                paymentId: payment._id,
                stripeCheckoutSessionId: stripeSessionId,
              },
            },
            { session: txSession },
          );
          return;
        }

        // Late or invalid payment (hold expired/cancelled or slot taken by another patient)
        const lateReason = anotherActiveAppointment
          ? "Slot was reserved or confirmed by another patient after hold expiration"
          : "5-minute reservation hold expired before payment completed";

        if (appointment.status === "PENDING_PAYMENT") {
          await AppointmentModel.updateOne(
            { _id: appointment._id, status: "PENDING_PAYMENT" },
            { $set: { status: "EXPIRED" } },
            { session: txSession },
          );
          if (!anotherActiveAppointment) {
            await SlotModel.updateOne(
              { _id: appointment.slotId, isBooked: true },
              { $set: { isBooked: false } },
              { session: txSession },
            );
          }
        }

        const latePayment = await PaymentModel.findOneAndUpdate(
          { _id: payment._id },
          {
            $set: {
              status: "PAID",
              stripePaymentIntentId: paymentIntentId,
              transactionRef: paymentIntentId ?? stripeSessionId,
              paidAt: now,
              refundStatus: "PENDING",
              refundReason: lateReason,
            },
          },
          { returnDocument: "after", session: txSession },
        ).lean<PaymentDocument | null>();

        if (latePayment) {
          refundTarget = {
            payment: latePayment,
            reason: lateReason,
          };
        }
      });
    } finally {
      await txSession.endSession();
    }

    if (refundTarget !== null) {
      const target = refundTarget as { payment: PaymentDocument; reason: string };
      await triggerLatePaymentRefund(target.payment, target.reason);
    }
  }

  async function processCheckoutExpiredOrFailed(
    sessionObject: Record<string, unknown>,
    targetStatus: "EXPIRED" | "FAILED",
  ): Promise<void> {
    const stripeSessionId =
      typeof sessionObject.id === "string" ? sessionObject.id : "";
    if (!stripeSessionId) {
      return;
    }

    const txSession = await mongoose.startSession();
    try {
      await txSession.withTransaction(async () => {
        const payment = await PaymentModel.findOne({
          stripeCheckoutSessionId: stripeSessionId,
        })
          .session(txSession)
          .lean<PaymentDocument | null>();

        if (!payment || payment.status !== "PENDING") {
          return;
        }

        await PaymentModel.updateOne(
          { _id: payment._id, status: "PENDING" },
          { $set: { status: targetStatus } },
          { session: txSession },
        );

        const expiredApp = await AppointmentModel.findOneAndUpdate(
          {
            _id: payment.appointmentId,
            status: "PENDING_PAYMENT",
          },
          { $set: { status: "EXPIRED" } },
          { returnDocument: "after", session: txSession },
        ).lean<AppointmentDocument | null>();

        if (expiredApp) {
          const otherActive = await AppointmentModel.findOne(
            {
              slotId: expiredApp.slotId,
              status: {
                $in: ["PENDING_PAYMENT", "PENDING", "CONFIRMED", "COMPLETED"],
              },
            },
            { _id: 1 },
          )
            .session(txSession)
            .lean<{ _id: Types.ObjectId } | null>();

          if (!otherActive) {
            await SlotModel.updateOne(
              { _id: expiredApp.slotId, isBooked: true },
              { $set: { isBooked: false } },
              { session: txSession },
            );
          }
        }
      });
    } finally {
      await txSession.endSession();
    }
  }

  return {
    async createCheckoutSession(
      patientId: string,
      appointmentId: string,
    ): Promise<CheckoutSessionResponse> {
      const patientObjectId = parseObjectId(patientId, "patient ID");
      const appointmentObjectId = parseObjectId(
        appointmentId,
        "appointment ID",
      );

      const now = new Date();

      const patient = await UserModel.findOne(
        { _id: patientObjectId, role: "USER" },
        { email: 1, name: 1 },
      ).lean<{ email?: string; name: string } | null>();

      if (!patient) {
        throw new AppError(
          "Forbidden: only registered patient accounts can initiate payment",
          403,
          "FORBIDDEN_ROLE",
        );
      }

      const appointment = await AppointmentModel.findById(
        appointmentObjectId,
      ).lean<AppointmentDocument | null>();

      if (!appointment) {
        throw new AppError(
          "Appointment not found",
          404,
          "APPOINTMENT_NOT_FOUND",
        );
      }

      if (appointment.patientId.toString() !== patientObjectId.toString()) {
        throw new AppError(
          "Forbidden: you do not have permission to pay for this appointment",
          403,
          "FORBIDDEN_OWNER",
        );
      }

      if (appointment.status !== "PENDING_PAYMENT") {
        throw new AppError(
          `Payment cannot be initiated because appointment status is ${appointment.status}`,
          409,
          "INVALID_APPOINTMENT_STATUS",
        );
      }

      if (appointment.expiresAt && appointment.expiresAt <= now) {
        await expireStaleHolds({ slotId: appointment.slotId }, now);
        throw new AppError(
          "Reservation hold has expired. Please select an available slot again.",
          409,
          "APPOINTMENT_EXPIRED",
        );
      }

      const slot = await SlotModel.findById(appointment.slotId).lean<
        SlotDocument | null
      >();
      if (!slot || !slot.isBooked) {
        throw new AppError(
          "Consultation slot is no longer reserved for this appointment",
          409,
          "SLOT_NOT_RESERVED",
        );
      }

      // Idempotency: return existing active PENDING Checkout Session if present
      const existingPendingPayment = await PaymentModel.findOne({
        appointmentId: appointment._id,
        status: "PENDING",
      }).lean<PaymentDocument | null>();

      if (existingPendingPayment) {
        return {
          checkoutUrl: existingPendingPayment.stripeCheckoutUrl,
          payment: mapPaymentDto(existingPendingPayment),
        };
      }

      const amountInMinorUnits = Math.round(appointment.consultationFee * 100);
      if (amountInMinorUnits <= 0) {
        throw new AppError("Invalid consultation fee amount", 400);
      }

      const sessionResult = await gateway.createCheckoutSession({
        amountInMinorUnits,
        currency: STRIPE_CURRENCY,
        productName: `CareNest Consultation — ${appointment.doctorName}`,
        productDescription: `${appointment.date} ${appointment.startTime}-${appointment.endTime} (${appointment.mode})`,
        ...(patient.email ? { customerEmail: patient.email } : {}),
        successUrl: `${STRIPE_SUCCESS_URL}&appointmentId=${appointment._id.toString()}`,
        cancelUrl: `${STRIPE_CANCEL_URL}&appointmentId=${appointment._id.toString()}`,
        metadata: {
          appointmentId: appointment._id.toString(),
          patientId: patientObjectId.toString(),
          doctorId: appointment.doctorId.toString(),
        },
        idempotencyKey: `checkout-${appointment._id.toString()}`,
      });

      const txSession = await mongoose.startSession();
      try {
        let savedPayment: PaymentDocument | null = null;

        await txSession.withTransaction(async () => {
          const existingInsideTx = await PaymentModel.findOne({
            stripeCheckoutSessionId: sessionResult.id,
          })
            .session(txSession)
            .lean<PaymentDocument | null>();

          if (existingInsideTx) {
            savedPayment = existingInsideTx;
            return;
          }

          const [created] = await PaymentModel.create(
            [
              {
                appointmentId: appointment._id,
                patientId: patientObjectId,
                doctorId: appointment.doctorId,
                amount: appointment.consultationFee,
                currency: STRIPE_CURRENCY,
                stripeCheckoutSessionId: sessionResult.id,
                stripeCheckoutUrl: sessionResult.url,
                stripePaymentIntentId: sessionResult.paymentIntentId,
                status: "PENDING",
                refundStatus: "NONE",
              },
            ],
            { session: txSession },
          );

          savedPayment = created ?? null;

          if (savedPayment) {
            await AppointmentModel.updateOne(
              { _id: appointment._id, status: "PENDING_PAYMENT" },
              {
                $set: {
                  paymentId: savedPayment._id,
                  stripeCheckoutSessionId: sessionResult.id,
                },
              },
              { session: txSession },
            );
          }
        });

        if (!savedPayment) {
          throw new AppError("Failed to persist payment record", 500);
        }

        return {
          checkoutUrl: sessionResult.url,
          payment: mapPaymentDto(savedPayment),
        };
      } finally {
        await txSession.endSession();
      }
    },

    async listMyPayments(patientId: string): Promise<PaymentDto[]> {
      const patientObjectId = parseObjectId(patientId, "patient ID");

      const patient = await UserModel.findOne(
        { _id: patientObjectId, role: "USER" },
        { _id: 1 },
      ).lean<{ _id: Types.ObjectId } | null>();

      if (!patient) {
        throw new AppError(
          "Forbidden: only registered patient accounts can view payments",
          403,
          "FORBIDDEN_ROLE",
        );
      }

      const payments = await PaymentModel.find({ patientId: patientObjectId })
        .sort({ createdAt: -1 })
        .lean<PaymentDocument[]>();

      return payments.map(mapPaymentDto);
    },

    async getAppointmentPayment(
      patientId: string,
      appointmentId: string,
    ): Promise<PaymentDto> {
      const patientObjectId = parseObjectId(patientId, "patient ID");
      const appointmentObjectId = parseObjectId(
        appointmentId,
        "appointment ID",
      );

      const appointment = await AppointmentModel.findById(
        appointmentObjectId,
      ).lean<AppointmentDocument | null>();

      if (!appointment) {
        throw new AppError("Appointment not found", 404);
      }

      if (appointment.patientId.toString() !== patientObjectId.toString()) {
        throw new AppError(
          "Forbidden: you do not have permission to view this payment",
          403,
          "FORBIDDEN_OWNER",
        );
      }

      const payment = await PaymentModel.findOne({
        appointmentId: appointmentObjectId,
      })
        .sort({ createdAt: -1 })
        .lean<PaymentDocument | null>();

      if (!payment) {
        throw new AppError("Payment record not found for appointment", 404);
      }

      return mapPaymentDto(payment);
    },

    async handleStripeWebhook(
      rawBody: Buffer,
      signature: string,
    ): Promise<WebhookResult> {
      if (!webhookSecret) {
        throw new AppError(
          "Stripe webhook secret is not configured",
          500,
          "STRIPE_WEBHOOK_NOT_CONFIGURED",
        );
      }

      if (!signature) {
        throw new AppError(
          "Missing Stripe signature header",
          400,
          "INVALID_WEBHOOK_SIGNATURE",
        );
      }

      let event: StripeWebhookEventPayload;
      try {
        event = gateway.constructWebhookEvent(
          rawBody,
          signature,
          webhookSecret,
        );
      } catch {
        throw new AppError(
          "Invalid Stripe webhook signature",
          400,
          "INVALID_WEBHOOK_SIGNATURE",
        );
      }

      let claimedEvent = false;
      try {
        await StripeWebhookEventModel.create({
          eventId: event.id,
          eventType: event.type,
          status: "PROCESSING",
          lastError: null,
          processedAt: new Date(),
        });
        claimedEvent = true;
      } catch (error) {
        if (!isDuplicateKeyError(error)) {
          throw error;
        }

        const retriedClaim = await StripeWebhookEventModel.findOneAndUpdate(
          { eventId: event.id, status: "FAILED" },
          {
            $set: {
              status: "PROCESSING",
              lastError: null,
              processedAt: new Date(),
            },
          },
          { returnDocument: "after" },
        ).lean<{ status: string } | null>();

        if (retriedClaim) {
          claimedEvent = true;
        } else {
          const existingEvent = await StripeWebhookEventModel.findOne(
            { eventId: event.id },
            { status: 1 },
          ).lean<{ status: string } | null>();

          if (existingEvent?.status === "PROCESSED") {
            return {
              received: true,
              duplicate: true,
              eventType: event.type,
            };
          }

          throw new AppError(
            "Webhook event is currently being processed",
            409,
            "WEBHOOK_IN_PROGRESS",
          );
        }
      }

      if (!claimedEvent) {
        throw new AppError(
          "Webhook event could not be claimed",
          409,
          "WEBHOOK_IN_PROGRESS",
        );
      }

      try {
        switch (event.type) {
          case "checkout.session.completed":
          case "checkout.session.async_payment_succeeded":
            await processCheckoutCompleted(event.data.object);
            break;
          case "checkout.session.expired":
            await processCheckoutExpiredOrFailed(event.data.object, "EXPIRED");
            break;
          case "checkout.session.async_payment_failed":
            await processCheckoutExpiredOrFailed(event.data.object, "FAILED");
            break;
          default:
            break;
        }

        await StripeWebhookEventModel.updateOne(
          { eventId: event.id },
          {
            $set: {
              status: "PROCESSED",
              lastError: null,
              processedAt: new Date(),
            },
          },
        );
      } catch (error) {
        const message =
          error instanceof Error
            ? error.message
            : "Webhook event processing failed";
        await StripeWebhookEventModel.updateOne(
          { eventId: event.id },
          {
            $set: {
              status: "FAILED",
              lastError: message,
            },
          },
        );
        throw error;
      }

      return {
        received: true,
        eventType: event.type,
      };
    },

    async reconcileCompletedSession(session: {
      id: string;
      paymentStatus: string | null;
      paymentIntentId: string | null;
      metadata: Record<string, string>;
    }): Promise<void> {
      await processCheckoutCompleted({
        id: session.id,
        payment_status: session.paymentStatus,
        payment_intent: session.paymentIntentId,
        metadata: session.metadata,
      });
    },

    async retryRefund(paymentId: string): Promise<PaymentDto> {
      const paymentObjectId = parseObjectId(paymentId, "payment ID");
      const payment = await PaymentModel.findById(
        paymentObjectId,
      ).lean<PaymentDocument | null>();

      if (!payment) {
        throw new AppError("Payment record not found", 404, "PAYMENT_NOT_FOUND");
      }

      if (payment.status === "REFUNDED" || payment.refundStatus === "SUCCEEDED") {
        return mapPaymentDto(payment);
      }

      if (payment.refundStatus !== "FAILED" && payment.refundStatus !== "PENDING") {
        throw new AppError(
          "Only failed or pending refunds can be retried",
          409,
          "REFUND_NOT_RETRYABLE",
        );
      }

      const updated = await triggerLatePaymentRefund(
        payment,
        payment.refundReason ?? "Late payment refund retry",
      );

      if (!updated) {
        throw new AppError("Failed to retry refund", 500);
      }

      return mapPaymentDto(updated);
    },

    async retryFailedRefunds(): Promise<{
      attempted: number;
      succeeded: number;
      failed: number;
    }> {
      const failedPayments = await PaymentModel.find({
        status: "PAID",
        refundStatus: "FAILED",
      }).lean<PaymentDocument[]>();

      let succeeded = 0;
      let failed = 0;

      for (const payment of failedPayments) {
        const result = await triggerLatePaymentRefund(
          payment,
          payment.refundReason ?? "Late payment refund retry",
        );
        if (result?.refundStatus === "SUCCEEDED") {
          succeeded += 1;
        } else {
          failed += 1;
        }
      }

      return {
        attempted: failedPayments.length,
        succeeded,
        failed,
      };
    },
  };
}

export const paymentService = createPaymentService();
