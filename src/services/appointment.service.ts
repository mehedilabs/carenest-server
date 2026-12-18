import mongoose, { Types } from "mongoose";
import {
  AppointmentModel,
  type AppointmentDocument,
  type AppointmentStatus,
} from "../models/appointment.model.js";
import { OperatorApplicationModel } from "../models/operator-application.model.js";
import { PaymentModel } from "../models/payment.model.js";
import { SlotModel, type SlotDocument, type SlotMode } from "../models/slot.model.js";
import { UserModel } from "../models/user.model.js";
import { AppError } from "../utils/app-error.js";
import { stripeGateway, type StripeGateway } from "../utils/stripe.js";
import { getCurrentDhakaDateTime } from "./doctor.service.js";
import { paymentService } from "./payment.service.js";

export const SLOT_HOLD_DURATION_MS = 5 * 60 * 1000;

export interface AppointmentDto {
  id: string;
  patientId: string;
  doctorId: string;
  slotId: string;
  doctorName: string;
  patientName: string;
  date: string;
  startTime: string;
  endTime: string;
  consultationFee: number;
  mode: SlotMode;
  status: AppointmentStatus;
  expiresAt: string | null;
  cancelledAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AppointmentService {
  bookAppointment(patientId: string, slotId: string): Promise<AppointmentDto>;
  listMyAppointments(patientId: string): Promise<AppointmentDto[]>;
  cancelAppointment(
    patientId: string,
    appointmentId: string,
  ): Promise<AppointmentDto>;
}

function parseObjectId(id: string, label: string): Types.ObjectId {
  if (!Types.ObjectId.isValid(id)) {
    throw new AppError(`Invalid ${label}`, 400);
  }
  return new Types.ObjectId(id);
}

function mapAppointmentDto(appointment: AppointmentDocument): AppointmentDto {
  return {
    id: appointment._id.toString(),
    patientId: appointment.patientId.toString(),
    doctorId: appointment.doctorId.toString(),
    slotId: appointment.slotId.toString(),
    doctorName: appointment.doctorName,
    patientName: appointment.patientName,
    date: appointment.date,
    startTime: appointment.startTime,
    endTime: appointment.endTime,
    consultationFee: appointment.consultationFee,
    mode: appointment.mode,
    status: appointment.status,
    expiresAt: appointment.expiresAt
      ? appointment.expiresAt.toISOString()
      : null,
    cancelledAt: appointment.cancelledAt
      ? appointment.cancelledAt.toISOString()
      : null,
    createdAt: appointment.createdAt.toISOString(),
    updatedAt: appointment.updatedAt.toISOString(),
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

export interface HoldExpirationScope {
  doctorId?: Types.ObjectId;
  patientId?: Types.ObjectId;
  slotId?: Types.ObjectId;
}

export type CompletedSessionReconciler = (session: {
  id: string;
  paymentStatus: string | null;
  paymentIntentId: string | null;
  metadata: Record<string, string>;
}) => Promise<void>;

export async function reconcileExpiredHoldsWithStripe(
  scope: HoldExpirationScope = {},
  now: Date = new Date(),
  gateway: StripeGateway = stripeGateway,
  onCompletedSession: CompletedSessionReconciler = (session) =>
    paymentService.reconcileCompletedSession(session),
): Promise<number> {
  const filter: Record<string, unknown> = {
    status: "PENDING_PAYMENT",
    expiresAt: { $lte: now },
    stripeCheckoutSessionId: { $ne: null },
  };
  if (scope.doctorId) filter.doctorId = scope.doctorId;
  if (scope.patientId) filter.patientId = scope.patientId;
  if (scope.slotId) filter.slotId = scope.slotId;

  const staleWithCheckout = await AppointmentModel.find(filter, {
    _id: 1,
    slotId: 1,
    stripeCheckoutSessionId: 1,
  }).lean<
    {
      _id: Types.ObjectId;
      slotId: Types.ObjectId;
      stripeCheckoutSessionId: string;
    }[]
  >();

  let expiredCount = 0;

  for (const hold of staleWithCheckout) {
    const pendingPayment = await PaymentModel.findOne(
      {
        appointmentId: hold._id,
        stripeCheckoutSessionId: hold.stripeCheckoutSessionId,
        status: "PENDING",
      },
      { _id: 1 },
    ).lean<{ _id: Types.ObjectId } | null>();

    if (!pendingPayment) {
      continue;
    }

    // Call Stripe outside any MongoDB transaction
    let sessionStatus: string | null = null;
    try {
      const expiredSession = await gateway.expireCheckoutSession(
        hold.stripeCheckoutSessionId,
      );
      sessionStatus = expiredSession.status;
    } catch (error) {
      const message = error instanceof Error ? error.message.toLowerCase() : "";
      if (message.includes("already expired")) {
        sessionStatus = "expired";
      } else {
        // Retrieve actual Stripe session status to distinguish completed payment from transient failure
        try {
          const retrieved = await gateway.retrieveCheckoutSession(
            hold.stripeCheckoutSessionId,
          );
          if (retrieved.status === "expired") {
            sessionStatus = "expired";
          } else if (
            retrieved.status === "complete" &&
            retrieved.paymentStatus === "paid"
          ) {
            await onCompletedSession({
              id: retrieved.id,
              paymentStatus: retrieved.paymentStatus,
              paymentIntentId: retrieved.paymentIntentId,
              metadata: retrieved.metadata,
            });
            continue;
          } else {
            // Still open or uncertain -> keep slot protected
            continue;
          }
        } catch {
          // Keep the hold & slot locked until Stripe confirms expiry or payment
          continue;
        }
      }
    }

    if (sessionStatus !== "expired") {
      continue;
    }

    const txSession = await mongoose.startSession();
    try {
      await txSession.withTransaction(async () => {
        await PaymentModel.updateOne(
          { _id: pendingPayment._id, status: "PENDING" },
          { $set: { status: "EXPIRED" } },
          { session: txSession },
        );

        const expiredApp = await AppointmentModel.findOneAndUpdate(
          {
            _id: hold._id,
            status: "PENDING_PAYMENT",
            expiresAt: { $lte: now },
          },
          { $set: { status: "EXPIRED" } },
          { returnDocument: "after", session: txSession },
        ).lean<AppointmentDocument | null>();

        if (!expiredApp) {
          return;
        }

        const otherActive = await AppointmentModel.findOne(
          {
            slotId: hold.slotId,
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
            { _id: hold.slotId, isBooked: true },
            { $set: { isBooked: false } },
            { session: txSession },
          );
        }

        expiredCount += 1;
      });
    } finally {
      await txSession.endSession();
    }
  }

  return expiredCount;
}

export async function expireStaleHolds(
  scope: HoldExpirationScope = {},
  now: Date = new Date(),
  session?: mongoose.ClientSession,
): Promise<number> {
  if (!session) {
    await reconcileExpiredHoldsWithStripe(scope, now);
  }

  const filter: Record<string, unknown> = {
    status: "PENDING_PAYMENT",
    expiresAt: { $lte: now },
  };
  if (scope.doctorId) {
    filter.doctorId = scope.doctorId;
  }
  if (scope.patientId) {
    filter.patientId = scope.patientId;
  }
  if (scope.slotId) {
    filter.slotId = scope.slotId;
  }

  const findQuery = AppointmentModel.find(filter, {
    _id: 1,
    slotId: 1,
    stripeCheckoutSessionId: 1,
  });
  if (session) {
    findQuery.session(session);
  }
  const staleHolds = await findQuery.lean<
    {
      _id: Types.ObjectId;
      slotId: Types.ObjectId;
      stripeCheckoutSessionId?: string | null;
    }[]
  >();

  if (staleHolds.length === 0) {
    return 0;
  }

  const releaseHold = async (
    hold: {
      _id: Types.ObjectId;
      slotId: Types.ObjectId;
      stripeCheckoutSessionId?: string | null;
    },
    activeSession: mongoose.ClientSession,
  ): Promise<boolean> => {
    if (hold.stripeCheckoutSessionId) {
      const openPayment = await PaymentModel.findOne(
        {
          appointmentId: hold._id,
          stripeCheckoutSessionId: hold.stripeCheckoutSessionId,
          status: "PENDING",
        },
        { _id: 1 },
      )
        .session(activeSession)
        .lean<{ _id: Types.ObjectId } | null>();

      // Never release a slot while an open Stripe Checkout Session exists
      if (openPayment) {
        return false;
      }
    }

    const expiredApp = await AppointmentModel.findOneAndUpdate(
      {
        _id: hold._id,
        status: "PENDING_PAYMENT",
        expiresAt: { $lte: now },
      },
      { $set: { status: "EXPIRED" } },
      { returnDocument: "after", session: activeSession },
    ).lean<AppointmentDocument | null>();

    if (!expiredApp) {
      return false;
    }

    const otherActive = await AppointmentModel.findOne(
      {
        slotId: hold.slotId,
        status: {
          $in: ["PENDING_PAYMENT", "PENDING", "CONFIRMED", "COMPLETED"],
        },
      },
      { _id: 1 },
    )
      .session(activeSession)
      .lean<{ _id: Types.ObjectId } | null>();

    if (!otherActive) {
      await SlotModel.updateOne(
        { _id: hold.slotId, isBooked: true },
        { $set: { isBooked: false } },
        { session: activeSession },
      );
    }

    return true;
  };

  let expiredCount = 0;

  if (session) {
    for (const hold of staleHolds) {
      if (await releaseHold(hold, session)) {
        expiredCount += 1;
      }
    }
    return expiredCount;
  }

  const localSession = await mongoose.startSession();
  try {
    await localSession.withTransaction(async () => {
      for (const hold of staleHolds) {
        if (await releaseHold(hold, localSession)) {
          expiredCount += 1;
        }
      }
    });
  } finally {
    await localSession.endSession();
  }

  return expiredCount;
}

export const appointmentService: AppointmentService = {
  async bookAppointment(
    patientId: string,
    slotId: string,
  ): Promise<AppointmentDto> {
    const patientObjectId = parseObjectId(patientId, "patient ID");
    const slotObjectId = parseObjectId(slotId, "slot ID");

    // Reconcile any stale Stripe Checkout hold outside the MongoDB transaction
    await reconcileExpiredHoldsWithStripe({ slotId: slotObjectId }, new Date());

    const session = await mongoose.startSession();
    try {
      let createdDto: AppointmentDto | null = null;

      await session.withTransaction(async () => {
        const now = new Date();
        const dhakaNow = getCurrentDhakaDateTime(now);

        const patient = await UserModel.findOne(
          { _id: patientObjectId, role: "USER" },
          { name: 1, role: 1 },
        )
          .session(session)
          .lean<{ name: string } | null>();

        if (!patient) {
          throw new AppError(
            "Forbidden: only registered patient accounts can book appointments",
            403,
            "FORBIDDEN_ROLE",
          );
        }

        // Atomically expire any stale hold on this slot before attempting reservation
        await expireStaleHolds({ slotId: slotObjectId }, now, session);

        const reservedSlot = await SlotModel.findOneAndUpdate(
          { _id: slotObjectId, isBooked: false },
          { $set: { isBooked: true } },
          { returnDocument: "after", session },
        ).lean<SlotDocument | null>();

        if (!reservedSlot) {
          const existingSlot = await SlotModel.findById(slotObjectId)
            .session(session)
            .lean<SlotDocument | null>();

          if (!existingSlot) {
            throw new AppError(
              "Consultation slot not found",
              404,
              "SLOT_NOT_FOUND",
            );
          }

          throw new AppError(
            "Consultation slot is currently reserved or already booked",
            409,
            "SLOT_ALREADY_RESERVED",
          );
        }

        if (
          reservedSlot.date < dhakaNow.date ||
          (reservedSlot.date === dhakaNow.date &&
            reservedSlot.startMinutes <= dhakaNow.minutes)
        ) {
          throw new AppError(
            "Consultation slot is in the past and cannot be booked",
            409,
            "SLOT_IN_PAST",
          );
        }

        const doctor = await UserModel.findOne(
          {
            _id: reservedSlot.doctorId,
            role: "OPERATOR",
            operatorVerified: true,
          },
          { name: 1 },
        )
          .session(session)
          .lean<{ name: string } | null>();

        const approvedApplication = await OperatorApplicationModel.findOne(
          { userId: reservedSlot.doctorId, status: "APPROVED" },
          { _id: 1 },
        )
          .session(session)
          .lean<{ _id: Types.ObjectId } | null>();

        if (!doctor || !approvedApplication) {
          throw new AppError(
            "Doctor is not verified or approved for booking",
            409,
            "DOCTOR_NOT_VERIFIED",
          );
        }

        const expiresAt = new Date(now.getTime() + SLOT_HOLD_DURATION_MS);

        const [appointment] = await AppointmentModel.create(
          [
            {
              patientId: patientObjectId,
              doctorId: reservedSlot.doctorId,
              slotId: reservedSlot._id,
              doctorName: doctor.name,
              patientName: patient.name,
              date: reservedSlot.date,
              startTime: reservedSlot.startTime,
              endTime: reservedSlot.endTime,
              consultationFee: reservedSlot.consultationFee,
              mode: reservedSlot.mode,
              status: "PENDING_PAYMENT",
              expiresAt,
              cancelledAt: null,
            },
          ],
          { session },
        );

        if (!appointment) {
          throw new AppError("Failed to create appointment", 500);
        }

        createdDto = mapAppointmentDto(appointment);
      });

      if (!createdDto) {
        throw new AppError("Failed to create appointment", 500);
      }

      return createdDto;
    } catch (error) {
      if (isDuplicateKeyError(error)) {
        throw new AppError(
          "Consultation slot is currently reserved or already booked",
          409,
          "SLOT_ALREADY_RESERVED",
        );
      }
      throw error;
    } finally {
      await session.endSession();
    }
  },

  async listMyAppointments(patientId: string): Promise<AppointmentDto[]> {
    const patientObjectId = parseObjectId(patientId, "patient ID");

    const patient = await UserModel.findOne(
      { _id: patientObjectId, role: "USER" },
      { _id: 1 },
    ).lean<{ _id: Types.ObjectId } | null>();

    if (!patient) {
      throw new AppError(
        "Forbidden: only registered patient accounts can view appointments",
        403,
        "FORBIDDEN_ROLE",
      );
    }

    await expireStaleHolds({ patientId: patientObjectId });

    const appointments = await AppointmentModel.find({
      patientId: patientObjectId,
    })
      .sort({ createdAt: -1 })
      .lean<AppointmentDocument[]>();

    return appointments.map(mapAppointmentDto);
  },

  async cancelAppointment(
    patientId: string,
    appointmentId: string,
  ): Promise<AppointmentDto> {
    const patientObjectId = parseObjectId(patientId, "patient ID");
    const appointmentObjectId = parseObjectId(appointmentId, "appointment ID");

    const session = await mongoose.startSession();
    try {
      let cancelledDto: AppointmentDto | null = null;

      await session.withTransaction(async () => {
        const now = new Date();
        const existing = await AppointmentModel.findById(appointmentObjectId)
          .session(session)
          .lean<AppointmentDocument | null>();

        if (!existing) {
          throw new AppError("Appointment not found", 404);
        }

        if (existing.patientId.toString() !== patientObjectId.toString()) {
          throw new AppError(
            "Forbidden: you do not have permission to cancel this appointment",
            403,
          );
        }

        if (existing.status === "CANCELLED") {
          throw new AppError(
            "Appointment is already cancelled",
            409,
            "APPOINTMENT_ALREADY_CANCELLED",
          );
        }

        if (existing.status === "EXPIRED") {
          throw new AppError(
            "Appointment hold has already expired",
            409,
            "APPOINTMENT_EXPIRED",
          );
        }

        if (
          existing.status === "PENDING_PAYMENT" &&
          existing.expiresAt &&
          existing.expiresAt <= now
        ) {
          await expireStaleHolds({ slotId: existing.slotId }, now, session);
          throw new AppError(
            "Appointment hold has already expired",
            409,
            "APPOINTMENT_EXPIRED",
          );
        }

        if (
          existing.status !== "PENDING_PAYMENT" &&
          existing.status !== "PENDING"
        ) {
          throw new AppError(
            `Only pending appointments can be cancelled (current status: ${existing.status})`,
            409,
            "INVALID_APPOINTMENT_STATUS",
          );
        }

        const updatedAppointment = await AppointmentModel.findOneAndUpdate(
          {
            _id: appointmentObjectId,
            patientId: patientObjectId,
            status: existing.status,
          },
          {
            $set: {
              status: "CANCELLED",
              cancelledAt: now,
            },
          },
          { returnDocument: "after", session },
        ).lean<AppointmentDocument | null>();

        if (!updatedAppointment) {
          throw new AppError(
            "Appointment could not be cancelled because its status changed",
            409,
          );
        }

        await SlotModel.findOneAndUpdate(
          { _id: existing.slotId, isBooked: true },
          { $set: { isBooked: false } },
          { returnDocument: "after", session },
        );

        cancelledDto = mapAppointmentDto(updatedAppointment);
      });

      if (!cancelledDto) {
        throw new AppError("Failed to cancel appointment", 500);
      }

      return cancelledDto;
    } finally {
      await session.endSession();
    }
  },
};
