import mongoose, { Types } from "mongoose";
import {
  AppointmentModel,
  type AppointmentDocument,
  type AppointmentMedicalDetails,
  type AppointmentStatus,
  type AttendanceStatus,
} from "../models/appointment.model.js";
import { OperatorApplicationModel } from "../models/operator-application.model.js";
import { PaymentModel } from "../models/payment.model.js";
import { SlotModel, type SlotDocument, type SlotMode } from "../models/slot.model.js";
import { UserModel } from "../models/user.model.js";
import type { UserRole } from "../types/auth.js";
import { AppError } from "../utils/app-error.js";
import {
  detectMedicalReportMimeType,
  isAcceptedMedicalReportMimeType,
  MEDICAL_REPORT_MAX_BYTES,
  MEDICAL_REPORT_SIGNED_URL_TTL_SECONDS,
  supabaseMedicalReportStorage,
  type MedicalReportMimeType,
  type MedicalReportStorage,
} from "../utils/supabase-storage.js";
import { stripeGateway, type StripeGateway } from "../utils/stripe.js";
import { getCurrentDhakaDateTime } from "./doctor.service.js";
import { paymentService } from "./payment.service.js";

export const SLOT_HOLD_DURATION_MS = 5 * 60 * 1000;

export interface AppointmentDoctorEnrichment {
  doctorName?: string;
  doctorImage?: string | null;
  doctorSpecialty?: string | null;
  doctorDepartment?: string | null;
  slotAvailable?: boolean;
}

export interface MedicalReportFileDto {
  fileId: string;
  storagePath: string;
  originalName: string;
  mimeType: MedicalReportMimeType;
  sizeBytes: number;
  uploadedAt: string;
}

export interface MedicalReportsDto {
  notes: string | null;
  reportUrl: string | null;
  files: MedicalReportFileDto[];
}

export interface MedicalDetailsDto {
  patientPhone: string | null;
  reasonForVisit: string;
  symptomsDescription: string;
  symptomDuration: string | null;
  medicalHistory: string | null;
  currentMedications: string | null;
  allergies: string | null;
  medicalReports: MedicalReportsDto | null;
}

export interface CreateMedicalDetailsInput {
  patientPhone?: string | null;
  reasonForVisit: string;
  symptomsDescription: string;
  symptomDuration?: string | null;
  medicalHistory?: string | null;
  currentMedications?: string | null;
  allergies?: string | null;
  medicalReports?: {
    notes?: string | null;
    reportUrl?: string | null;
    files?: MedicalReportFileDto[];
  } | null;
}

export interface AppointmentDto {
  id: string;
  patientId: string;
  doctorId: string;
  slotId: string;
  doctorName: string;
  doctorImage: string | null;
  doctorSpecialty: string | null;
  doctorDepartment: string | null;
  patientName: string;
  date: string;
  startTime: string;
  endTime: string;
  consultationFee: number;
  mode: SlotMode;
  status: AppointmentStatus;
  slotAvailable: boolean | null;
  expiresAt: string | null;
  cancelledAt: string | null;
  dismissedAt: string | null;
  patientRating: number | null;
  patientReview: string | null;
  reviewedAt: string | null;
  medicalDetails: MedicalDetailsDto | null;
  createdAt: string;
  updatedAt: string;
}

export interface DoctorMedicalReportFileDto {
  fileId: string;
  originalName: string;
  mimeType: MedicalReportMimeType;
  sizeBytes: number;
  uploadedAt: string;
}

export interface DoctorAppointmentDto {
  id: string;
  patientId: string;
  doctorId: string;
  slotId: string;
  patientName: string;
  patientEmail: string | null;
  patientImage: string | null;
  date: string;
  startTime: string;
  endTime: string;
  consultationFee: number;
  mode: SlotMode;
  status: AppointmentStatus;
  attendanceStatus: AttendanceStatus;
  attendanceMarkedAt: string | null;
  startedAt: string | null;
  completedAt: string | null;
  patientRating: number | null;
  patientReview: string | null;
  reviewedAt: string | null;
  expiresAt: string | null;
  cancelledAt: string | null;
  medicalDetails: {
    patientPhone: string | null;
    reasonForVisit: string;
    symptomsDescription: string;
    symptomDuration: string | null;
    medicalHistory: string | null;
    currentMedications: string | null;
    allergies: string | null;
    medicalReports: {
      notes: string | null;
      reportUrl: string | null;
      files: DoctorMedicalReportFileDto[];
    } | null;
  } | null;
  createdAt: string;
  updatedAt: string;
}

export interface DoctorAppointmentsQueryOptions {
  page?: number;
  limit?: number;
  status?: AppointmentStatus;
}

export interface PaginatedDoctorAppointmentsResult {
  appointments: DoctorAppointmentDto[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

export interface AppointmentService {
  bookAppointment(
    patientId: string,
    slotId: string,
    medicalDetails: CreateMedicalDetailsInput,
  ): Promise<AppointmentDto>;
  listMyAppointments(patientId: string): Promise<AppointmentDto[]>;
  listDoctorAppointments(
    doctorId: string,
    query?: DoctorAppointmentsQueryOptions,
  ): Promise<PaginatedDoctorAppointmentsResult>;
  markDoctorAppointmentAttendance(
    doctorId: string,
    appointmentId: string,
    attendanceStatus: "PRESENT" | "ABSENT",
  ): Promise<DoctorAppointmentDto>;
  updateDoctorAppointmentStatus(
    doctorId: string,
    appointmentId: string,
    nextStatus: "IN_PROGRESS" | "COMPLETED",
  ): Promise<DoctorAppointmentDto>;
  submitPatientReview(
    patientId: string,
    appointmentId: string,
    input: { rating: number; review?: string | null },
  ): Promise<AppointmentDto>;
  cancelAppointment(
    patientId: string,
    appointmentId: string,
  ): Promise<AppointmentDto>;
  dismissAppointment(
    patientId: string,
    appointmentId: string,
  ): Promise<AppointmentDto>;
  uploadMedicalReportFile(
    patientId: string,
    file: { buffer: Buffer; originalName: string; mimeType: string },
  ): Promise<MedicalReportFileDto>;
  getMedicalReportSignedUrl(
    requesterId: string,
    requesterRole: UserRole,
    appointmentId: string,
    fileId: string,
  ): Promise<{
    signedUrl: string;
    expiresInSeconds: number;
    file: DoctorMedicalReportFileDto;
  }>;
}

function parseObjectId(id: string, label: string): Types.ObjectId {
  if (!Types.ObjectId.isValid(id)) {
    throw new AppError(`Invalid ${label}`, 400);
  }
  return new Types.ObjectId(id);
}

export function mapAppointmentDto(
  appointment: AppointmentDocument,
  enrichment: AppointmentDoctorEnrichment = {},
): AppointmentDto {
  const storedDoctorName = appointment.doctorName?.trim() ?? "";
  const resolvedDoctorName =
    storedDoctorName && storedDoctorName.toLowerCase() !== "doctor"
      ? storedDoctorName
      : (enrichment.doctorName?.trim() || storedDoctorName || "Doctor");

  return {
    id: appointment._id.toString(),
    patientId: appointment.patientId.toString(),
    doctorId: appointment.doctorId.toString(),
    slotId: appointment.slotId.toString(),
    doctorName: resolvedDoctorName,
    doctorImage: enrichment.doctorImage ?? null,
    doctorSpecialty: enrichment.doctorSpecialty ?? null,
    doctorDepartment: enrichment.doctorDepartment ?? null,
    patientName: appointment.patientName,
    date: appointment.date,
    startTime: appointment.startTime,
    endTime: appointment.endTime,
    consultationFee: appointment.consultationFee,
    mode: appointment.mode,
    status: appointment.status,
    slotAvailable:
      typeof enrichment.slotAvailable === "boolean"
        ? enrichment.slotAvailable
        : null,
    expiresAt: appointment.expiresAt
      ? appointment.expiresAt.toISOString()
      : null,
    cancelledAt: appointment.cancelledAt
      ? appointment.cancelledAt.toISOString()
      : null,
    dismissedAt: appointment.dismissedAt
      ? appointment.dismissedAt.toISOString()
      : null,
    patientRating:
      typeof appointment.patientRating === "number"
        ? appointment.patientRating
        : null,
    patientReview: appointment.patientReview ?? null,
    reviewedAt: appointment.reviewedAt
      ? appointment.reviewedAt.toISOString()
      : null,
    medicalDetails: appointment.medicalDetails
      ? {
          patientPhone: appointment.medicalDetails.patientPhone ?? null,
          reasonForVisit: appointment.medicalDetails.reasonForVisit,
          symptomsDescription: appointment.medicalDetails.symptomsDescription,
          symptomDuration: appointment.medicalDetails.symptomDuration ?? null,
          medicalHistory: appointment.medicalDetails.medicalHistory ?? null,
          currentMedications:
            appointment.medicalDetails.currentMedications ?? null,
          allergies: appointment.medicalDetails.allergies ?? null,
          medicalReports: appointment.medicalDetails.medicalReports
            ? {
                notes: appointment.medicalDetails.medicalReports.notes ?? null,
                reportUrl:
                  appointment.medicalDetails.medicalReports.reportUrl ?? null,
                files: (appointment.medicalDetails.medicalReports.files ?? []).map(
                  (file) => ({
                    fileId: file.fileId,
                    storagePath: file.storagePath,
                    originalName: file.originalName,
                    mimeType: file.mimeType,
                    sizeBytes: file.sizeBytes,
                    uploadedAt:
                      file.uploadedAt instanceof Date
                        ? file.uploadedAt.toISOString()
                        : new Date(file.uploadedAt).toISOString(),
                  }),
                ),
              }
            : null,
        }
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
  slotIds?: Types.ObjectId[];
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
  if (scope.slotIds && scope.slotIds.length > 0) {
    filter.slotId = { $in: scope.slotIds };
  }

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
  if (scope.slotIds && scope.slotIds.length > 0) {
    filter.slotId = { $in: scope.slotIds };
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

export function createAppointmentService(
  storage: MedicalReportStorage = supabaseMedicalReportStorage,
): AppointmentService {
  return {
    async bookAppointment(
      patientId: string,
      slotId: string,
      medicalDetailsInput: CreateMedicalDetailsInput,
    ): Promise<AppointmentDto> {
      const patientObjectId = parseObjectId(patientId, "patient ID");
      const slotObjectId = parseObjectId(slotId, "slot ID");

      const requestedFiles =
        medicalDetailsInput.medicalReports?.files ?? [];
      if (requestedFiles.length > 1) {
        throw new AppError(
          "Maximum 1 medical report file is allowed per appointment",
          400,
          "TOO_MANY_MEDICAL_REPORT_FILES",
        );
      }

      const expectedPrefix = `patients/${patientObjectId.toString()}/`;
      const verifiedFiles: NonNullable<
        NonNullable<AppointmentMedicalDetails["medicalReports"]>["files"]
      > = [];
      for (const file of requestedFiles) {
        if (
          !file.fileId.trim() ||
          !file.storagePath.startsWith(expectedPrefix) ||
          !isAcceptedMedicalReportMimeType(file.mimeType)
        ) {
          throw new AppError(
            "Invalid or unauthorized medical report file",
            400,
            "INVALID_MEDICAL_REPORT_FILE",
          );
        }
        if (file.sizeBytes <= 0 || file.sizeBytes > MEDICAL_REPORT_MAX_BYTES) {
          throw new AppError(
            "Medical report file exceeds the 5 MB limit",
            400,
            "MEDICAL_REPORT_TOO_LARGE",
          );
        }
        verifiedFiles.push({
          fileId: file.fileId.trim(),
          storagePath: file.storagePath.trim(),
          originalName: file.originalName.trim(),
          mimeType: file.mimeType,
          sizeBytes: file.sizeBytes,
          uploadedAt: new Date(file.uploadedAt || Date.now()),
        });
      }

      const notes = medicalDetailsInput.medicalReports?.notes?.trim() || null;
      const reportUrl =
        medicalDetailsInput.medicalReports?.reportUrl?.trim() || null;
      const hasReports =
        Boolean(notes) || Boolean(reportUrl) || verifiedFiles.length > 0;

      const normalizedMedicalDetails: AppointmentMedicalDetails = {
        patientPhone: medicalDetailsInput.patientPhone?.trim() || null,
        reasonForVisit: medicalDetailsInput.reasonForVisit.trim(),
        symptomsDescription: medicalDetailsInput.symptomsDescription.trim(),
        symptomDuration: medicalDetailsInput.symptomDuration?.trim() || null,
        medicalHistory: medicalDetailsInput.medicalHistory?.trim() || null,
        currentMedications:
          medicalDetailsInput.currentMedications?.trim() || null,
        allergies: medicalDetailsInput.allergies?.trim() || null,
        medicalReports: hasReports
          ? {
              notes,
              reportUrl,
              files: verifiedFiles,
            }
          : null,
      };

      // Reconcile any stale Stripe Checkout hold outside the MongoDB transaction
      await reconcileExpiredHoldsWithStripe(
        { slotId: slotObjectId },
        new Date(),
      );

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
              medicalDetails: normalizedMedicalDetails,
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
      dismissedAt: null,
    })
      .sort({ createdAt: -1 })
      .lean<AppointmentDocument[]>();

    if (appointments.length === 0) {
      return [];
    }

    // Part 5: Hide old EXPIRED appointment cards when a newer active/confirmed/completed appointment exists for the same slot
    const supersededSlotIds = new Set(
      appointments
        .filter(
          (apt) =>
            apt.status === "CONFIRMED" ||
            apt.status === "COMPLETED" ||
            apt.status === "PENDING_PAYMENT" ||
            apt.status === "PENDING",
        )
        .map((apt) => apt.slotId.toString()),
    );

    const visibleAppointments = appointments.filter(
      (apt) =>
        !(apt.status === "EXPIRED" && supersededSlotIds.has(apt.slotId.toString())),
    );

    if (visibleAppointments.length === 0) {
      return [];
    }

    const expiredSlotIds = Array.from(
      new Set(
        visibleAppointments
          .filter((apt) => apt.status === "EXPIRED")
          .map((apt) => apt.slotId.toString()),
      ),
    ).map((id) => new Types.ObjectId(id));

    if (expiredSlotIds.length > 0) {
      await expireStaleHolds({ slotIds: expiredSlotIds });
    }

    const uniqueDoctorIds = Array.from(
      new Set(visibleAppointments.map((apt) => apt.doctorId.toString())),
    ).map((id) => new Types.ObjectId(id));

    const [doctors, approvedApps, expiredSlots] = await Promise.all([
      UserModel.find(
        { _id: { $in: uniqueDoctorIds } },
        { name: 1, image: 1 },
      ).lean<{ _id: Types.ObjectId; name?: string; image?: string | null }[]>(),
      OperatorApplicationModel.find(
        { userId: { $in: uniqueDoctorIds }, status: "APPROVED" },
        { userId: 1, specialtyTitle: 1, department: 1 },
      ).lean<
        {
          userId: Types.ObjectId;
          specialtyTitle?: string;
          department?: string;
        }[]
      >(),
      expiredSlotIds.length > 0
        ? SlotModel.find(
            { _id: { $in: expiredSlotIds } },
            { _id: 1, isBooked: 1, date: 1, startMinutes: 1 },
          ).lean<
            {
              _id: Types.ObjectId;
              isBooked: boolean;
              date: string;
              startMinutes: number;
            }[]
          >()
        : Promise.resolve([]),
    ]);

    const doctorMap = new Map(doctors.map((d) => [d._id.toString(), d]));
    const appMap = new Map(approvedApps.map((a) => [a.userId.toString(), a]));
    const slotMap = new Map(expiredSlots.map((s) => [s._id.toString(), s]));
    const dhakaNow = getCurrentDhakaDateTime();

    return visibleAppointments.map((apt) => {
      const doctor = doctorMap.get(apt.doctorId.toString());
      const app = appMap.get(apt.doctorId.toString());

      let slotAvailable: boolean | undefined;
      if (apt.status === "EXPIRED") {
        const slot = slotMap.get(apt.slotId.toString());
        if (!slot || slot.isBooked) {
          slotAvailable = false;
        } else {
          const isFuture =
            slot.date > dhakaNow.date ||
            (slot.date === dhakaNow.date && slot.startMinutes > dhakaNow.minutes);
          slotAvailable = isFuture;
        }
      }

      return mapAppointmentDto(apt, {
        ...(doctor?.name ? { doctorName: doctor.name } : {}),
        doctorImage: doctor?.image ?? null,
        doctorSpecialty: app?.specialtyTitle ?? null,
        doctorDepartment: app?.department ?? null,
        ...(typeof slotAvailable === "boolean" ? { slotAvailable } : {}),
      });
    });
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

  async dismissAppointment(
    patientId: string,
    appointmentId: string,
  ): Promise<AppointmentDto> {
    const patientObjectId = parseObjectId(patientId, "patient ID");
    const appointmentObjectId = parseObjectId(appointmentId, "appointment ID");
    const now = new Date();

    const existing = await AppointmentModel.findById(appointmentObjectId).lean<
      AppointmentDocument | null
    >();

    if (!existing) {
      throw new AppError("Appointment not found", 404, "APPOINTMENT_NOT_FOUND");
    }

    if (existing.patientId.toString() !== patientObjectId.toString()) {
      throw new AppError(
        "Forbidden: you do not have permission to dismiss this appointment",
        403,
        "FORBIDDEN_OWNER",
      );
    }

    if (existing.status === "CONFIRMED") {
      throw new AppError(
        "Confirmed appointments cannot be dismissed",
        409,
        "CONFIRMED_APPOINTMENT_CANNOT_BE_DISMISSED",
      );
    }

    if (existing.status === "PENDING_PAYMENT") {
      if (existing.expiresAt && existing.expiresAt <= now) {
        await expireStaleHolds({ slotId: existing.slotId }, now);
      } else {
        throw new AppError(
          "Please cancel your active reservation before dismissing it",
          409,
          "ACTIVE_RESERVATION_CANNOT_BE_DISMISSED",
        );
      }
    }

    const updated = await AppointmentModel.findOneAndUpdate(
      {
        _id: appointmentObjectId,
        patientId: patientObjectId,
        status: { $ne: "CONFIRMED" },
      },
      {
        $set: {
          dismissedAt: existing.dismissedAt ?? now,
        },
      },
      { returnDocument: "after" },
    ).lean<AppointmentDocument | null>();

    if (!updated) {
      throw new AppError("Failed to dismiss appointment", 409);
    }

    return mapAppointmentDto(updated);
  },

  async uploadMedicalReportFile(
    patientId: string,
    file: { buffer: Buffer; originalName: string; mimeType: string },
  ): Promise<MedicalReportFileDto> {
    const patientObjectId = parseObjectId(patientId, "patient ID");

    const patient = await UserModel.findOne(
      { _id: patientObjectId, role: "USER" },
      { _id: 1 },
    ).lean<{ _id: Types.ObjectId } | null>();

    if (!patient) {
      throw new AppError(
        "Forbidden: only registered patient accounts can upload medical reports",
        403,
        "FORBIDDEN_ROLE",
      );
    }

    if (!file.buffer || file.buffer.length === 0) {
      throw new AppError("Uploaded file is empty", 400);
    }

    if (file.buffer.length > MEDICAL_REPORT_MAX_BYTES) {
      throw new AppError(
        "Medical report file must not exceed 5 MB",
        400,
        "MEDICAL_REPORT_TOO_LARGE",
      );
    }

    const detectedMime = detectMedicalReportMimeType(file.buffer);
    if (!detectedMime) {
      throw new AppError(
        "Only JPG, PNG, WebP images and PDF files are allowed",
        400,
        "INVALID_MEDICAL_REPORT_TYPE",
      );
    }

    const stored = await storage.uploadFile({
      buffer: file.buffer,
      originalName: file.originalName,
      mimeType: detectedMime,
      uploadedBy: patientObjectId.toString(),
    });

    return {
      fileId: stored.fileId,
      storagePath: stored.storagePath,
      originalName: stored.originalName,
      mimeType: stored.mimeType,
      sizeBytes: stored.sizeBytes,
      uploadedAt: stored.uploadedAt,
    };
  },

  async getMedicalReportSignedUrl(
    requesterId: string,
    requesterRole: UserRole,
    appointmentId: string,
    fileId: string,
  ): Promise<{
    signedUrl: string;
    expiresInSeconds: number;
    file: DoctorMedicalReportFileDto;
  }> {
    const requesterObjectId = parseObjectId(requesterId, "user ID");
    const appointmentObjectId = parseObjectId(appointmentId, "appointment ID");

    if (requesterRole !== "USER" && requesterRole !== "OPERATOR") {
      throw new AppError(
        "Forbidden: you do not have access to appointment medical reports",
        403,
        "FORBIDDEN_ROLE",
      );
    }

    const appointment = await AppointmentModel.findById(
      appointmentObjectId,
    ).lean<AppointmentDocument | null>();

    if (!appointment) {
      throw new AppError("Appointment not found", 404, "APPOINTMENT_NOT_FOUND");
    }

    const isAppointmentPatient =
      requesterRole === "USER" &&
      appointment.patientId.toString() === requesterObjectId.toString();
    const isAssignedDoctor =
      requesterRole === "OPERATOR" &&
      appointment.doctorId.toString() === requesterObjectId.toString();

    if (!isAppointmentPatient && !isAssignedDoctor) {
      throw new AppError(
        "Forbidden: only the appointment patient or assigned doctor can access this medical report",
        403,
        "FORBIDDEN_MEDICAL_REPORT_ACCESS",
      );
    }

    const attachedFile = appointment.medicalDetails?.medicalReports?.files?.find(
      (f) => f.fileId === fileId,
    );
    if (!attachedFile) {
      throw new AppError(
        "Medical report file not found for this appointment",
        404,
        "MEDICAL_REPORT_NOT_FOUND",
      );
    }

    const signedUrl = await storage.createSignedUrl(
      attachedFile.storagePath,
      MEDICAL_REPORT_SIGNED_URL_TTL_SECONDS,
    );

    return {
      signedUrl,
      expiresInSeconds: MEDICAL_REPORT_SIGNED_URL_TTL_SECONDS,
      file: {
        fileId: attachedFile.fileId,
        originalName: attachedFile.originalName,
        mimeType: attachedFile.mimeType,
        sizeBytes: attachedFile.sizeBytes,
        uploadedAt:
          attachedFile.uploadedAt instanceof Date
            ? attachedFile.uploadedAt.toISOString()
            : new Date(attachedFile.uploadedAt).toISOString(),
      },
    };
  },

  async listDoctorAppointments(
    doctorId: string,
    query: DoctorAppointmentsQueryOptions = {},
  ): Promise<PaginatedDoctorAppointmentsResult> {
    const doctorObjectId = parseObjectId(doctorId, "doctor ID");
    const page = Math.max(1, Math.floor(query.page ?? 1));
    const limit = Math.min(50, Math.max(1, Math.floor(query.limit ?? 10)));

    const doctor = await UserModel.findOne(
      { _id: doctorObjectId, role: "OPERATOR", operatorVerified: true },
      { _id: 1 },
    ).lean<{ _id: Types.ObjectId } | null>();

    if (!doctor) {
      throw new AppError(
        "Forbidden: only verified doctors can access assigned patient records",
        403,
        "FORBIDDEN_OPERATOR",
      );
    }

    await expireStaleHolds({ doctorId: doctorObjectId });

    const filter: Record<string, unknown> = {
      doctorId: doctorObjectId,
    };
    if (query.status) {
      filter.status = query.status;
    }

    const total = await AppointmentModel.countDocuments(filter);
    const totalPages = total === 0 ? 0 : Math.ceil(total / limit);
    const skip = (page - 1) * limit;

    const appointments = await AppointmentModel.find(filter)
      .sort({ date: -1, startTime: -1, createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .lean<AppointmentDocument[]>();

    if (appointments.length === 0) {
      return {
        appointments: [],
        pagination: { page, limit, total, totalPages },
      };
    }

    const uniquePatientIds = Array.from(
      new Set(appointments.map((apt) => apt.patientId.toString())),
    ).map((id) => new Types.ObjectId(id));

    const patients = await UserModel.find(
      { _id: { $in: uniquePatientIds } },
      { name: 1, email: 1, image: 1 },
    ).lean<{ _id: Types.ObjectId; name?: string; email?: string; image?: string | null }[]>();

    const patientMap = new Map(patients.map((p) => [p._id.toString(), p]));

    const mapped: DoctorAppointmentDto[] = appointments.map((apt) =>
      mapDoctorAppointmentDto(apt, patientMap.get(apt.patientId.toString())),
    );

    return {
      appointments: mapped,
      pagination: { page, limit, total, totalPages },
    };
  },

  async markDoctorAppointmentAttendance(
    doctorId: string,
    appointmentId: string,
    attendanceStatus: "PRESENT" | "ABSENT",
  ): Promise<DoctorAppointmentDto> {
    const doctorObjectId = parseObjectId(doctorId, "doctor ID");
    const appointmentObjectId = parseObjectId(appointmentId, "appointment ID");

    const doctor = await UserModel.findOne(
      { _id: doctorObjectId, role: "OPERATOR", operatorVerified: true },
      { _id: 1 },
    ).lean<{ _id: Types.ObjectId } | null>();

    if (!doctor) {
      throw new AppError(
        "Forbidden: only verified doctors can manage patient attendance",
        403,
        "FORBIDDEN_OPERATOR",
      );
    }

    const existing = await AppointmentModel.findById(
      appointmentObjectId,
    ).lean<AppointmentDocument | null>();

    if (!existing) {
      throw new AppError("Appointment not found", 404, "APPOINTMENT_NOT_FOUND");
    }
    if (existing.doctorId.toString() !== doctorObjectId.toString()) {
      throw new AppError(
        "Forbidden: you can only mark attendance for your own appointments",
        403,
        "FORBIDDEN_DOCTOR_APPOINTMENT",
      );
    }

    if (
      existing.status === "PENDING_PAYMENT" ||
      existing.status === "CANCELLED" ||
      existing.status === "EXPIRED"
    ) {
      throw new AppError(
        "Cannot mark attendance for an unconfirmed, cancelled, or expired appointment",
        409,
        "INVALID_APPOINTMENT_STATE",
      );
    }

    const updated = await AppointmentModel.findOneAndUpdate(
      { _id: appointmentObjectId, doctorId: doctorObjectId },
      {
        $set: {
          attendanceStatus,
          attendanceMarkedAt: new Date(),
        },
      },
      { returnDocument: "after" },
    ).lean<AppointmentDocument | null>();

    if (!updated) {
      throw new AppError("Appointment not found", 404, "APPOINTMENT_NOT_FOUND");
    }

    const patient = await UserModel.findById(updated.patientId, {
      name: 1,
      email: 1,
      image: 1,
    }).lean<{ _id: Types.ObjectId; name?: string; email?: string; image?: string | null } | null>();

    return mapDoctorAppointmentDto(updated, patient ?? undefined);
  },

  async updateDoctorAppointmentStatus(
    doctorId: string,
    appointmentId: string,
    nextStatus: "IN_PROGRESS" | "COMPLETED",
  ): Promise<DoctorAppointmentDto> {
    const doctorObjectId = parseObjectId(doctorId, "doctor ID");
    const appointmentObjectId = parseObjectId(appointmentId, "appointment ID");

    const doctor = await UserModel.findOne(
      { _id: doctorObjectId, role: "OPERATOR", operatorVerified: true },
      { _id: 1 },
    ).lean<{ _id: Types.ObjectId } | null>();

    if (!doctor) {
      throw new AppError(
        "Forbidden: only verified doctors can update appointment progress",
        403,
        "FORBIDDEN_OPERATOR",
      );
    }

    const existing = await AppointmentModel.findById(
      appointmentObjectId,
    ).lean<AppointmentDocument | null>();

    if (!existing) {
      throw new AppError("Appointment not found", 404, "APPOINTMENT_NOT_FOUND");
    }
    if (existing.doctorId.toString() !== doctorObjectId.toString()) {
      throw new AppError(
        "Forbidden: you can only update your own appointments",
        403,
        "FORBIDDEN_DOCTOR_APPOINTMENT",
      );
    }

    const allowedFrom: Record<"IN_PROGRESS" | "COMPLETED", AppointmentStatus[]> = {
      IN_PROGRESS: ["PENDING", "CONFIRMED"],
      COMPLETED: ["PENDING", "CONFIRMED", "IN_PROGRESS"],
    };

    if (!allowedFrom[nextStatus].includes(existing.status)) {
      throw new AppError(
        `Cannot transition appointment from ${existing.status} to ${nextStatus}`,
        409,
        "INVALID_APPOINTMENT_TRANSITION",
      );
    }

    const now = new Date();
    const updateSet: Record<string, unknown> = { status: nextStatus };
    if (nextStatus === "IN_PROGRESS") {
      updateSet.startedAt = existing.startedAt ?? now;
    } else if (nextStatus === "COMPLETED") {
      updateSet.startedAt = existing.startedAt ?? now;
      updateSet.completedAt = now;
    }

    const updated = await AppointmentModel.findOneAndUpdate(
      {
        _id: appointmentObjectId,
        doctorId: doctorObjectId,
        status: { $in: allowedFrom[nextStatus] },
      },
      { $set: updateSet },
      { returnDocument: "after" },
    ).lean<AppointmentDocument | null>();

    if (!updated) {
      throw new AppError(
        "Appointment status changed concurrently; please refresh and retry",
        409,
        "INVALID_APPOINTMENT_TRANSITION",
      );
    }

    const patient = await UserModel.findById(updated.patientId, {
      name: 1,
      email: 1,
      image: 1,
    }).lean<{ _id: Types.ObjectId; name?: string; email?: string; image?: string | null } | null>();

    return mapDoctorAppointmentDto(updated, patient ?? undefined);
  },

  async submitPatientReview(
    patientId: string,
    appointmentId: string,
    input: { rating: number; review?: string | null },
  ): Promise<AppointmentDto> {
    const patientObjectId = parseObjectId(patientId, "patient ID");
    const appointmentObjectId = parseObjectId(appointmentId, "appointment ID");

    const patient = await UserModel.findOne(
      { _id: patientObjectId, role: "USER" },
      { _id: 1 },
    ).lean<{ _id: Types.ObjectId } | null>();

    if (!patient) {
      throw new AppError(
        "Forbidden: only registered patient accounts can submit reviews",
        403,
        "FORBIDDEN_ROLE",
      );
    }

    const existing = await AppointmentModel.findById(appointmentObjectId).lean<
      AppointmentDocument | null
    >();

    if (!existing) {
      throw new AppError("Appointment not found", 404, "APPOINTMENT_NOT_FOUND");
    }

    if (existing.patientId.toString() !== patientObjectId.toString()) {
      throw new AppError(
        "Forbidden: you can only review your own appointments",
        403,
        "FORBIDDEN_APPOINTMENT_ACCESS",
      );
    }

    if (existing.status !== "COMPLETED") {
      throw new AppError(
        "You can only rate and review completed appointments",
        409,
        "APPOINTMENT_NOT_COMPLETED",
      );
    }

    if (existing.patientRating != null) {
      throw new AppError(
        "You have already submitted a review for this appointment",
        409,
        "REVIEW_ALREADY_SUBMITTED",
      );
    }

    const normalizedReview = input.review?.trim() || null;
    const now = new Date();

    const updated = await AppointmentModel.findOneAndUpdate(
      {
        _id: appointmentObjectId,
        patientId: patientObjectId,
        status: "COMPLETED",
        patientRating: null,
      },
      {
        $set: {
          patientRating: input.rating,
          patientReview: normalizedReview,
          reviewedAt: now,
        },
      },
      { returnDocument: "after" },
    ).lean<AppointmentDocument | null>();

    if (!updated) {
      throw new AppError(
        "Review could not be submitted because it was already recorded or the appointment is not completed",
        409,
        "REVIEW_ALREADY_SUBMITTED",
      );
    }

    return mapAppointmentDto(updated);
  },
  };
}

function mapDoctorAppointmentDto(
  apt: AppointmentDocument,
  patient?: { name?: string; email?: string; image?: string | null },
): DoctorAppointmentDto {
  return {
    id: apt._id.toString(),
    patientId: apt.patientId.toString(),
    doctorId: apt.doctorId.toString(),
    slotId: apt.slotId.toString(),
    patientName: patient?.name?.trim() || apt.patientName,
    patientEmail: patient?.email ?? null,
    patientImage: patient?.image ?? null,
    date: apt.date,
    startTime: apt.startTime,
    endTime: apt.endTime,
    consultationFee: apt.consultationFee,
    mode: apt.mode,
    status: apt.status,
    attendanceStatus: apt.attendanceStatus ?? "NOT_MARKED",
    attendanceMarkedAt: apt.attendanceMarkedAt
      ? apt.attendanceMarkedAt.toISOString()
      : null,
    startedAt: apt.startedAt ? apt.startedAt.toISOString() : null,
    completedAt: apt.completedAt ? apt.completedAt.toISOString() : null,
    patientRating:
      typeof apt.patientRating === "number" ? apt.patientRating : null,
    patientReview: apt.patientReview ?? null,
    reviewedAt: apt.reviewedAt ? apt.reviewedAt.toISOString() : null,
    expiresAt: apt.expiresAt ? apt.expiresAt.toISOString() : null,
    cancelledAt: apt.cancelledAt ? apt.cancelledAt.toISOString() : null,
    medicalDetails: apt.medicalDetails
      ? {
          patientPhone: apt.medicalDetails.patientPhone ?? null,
          reasonForVisit: apt.medicalDetails.reasonForVisit,
          symptomsDescription: apt.medicalDetails.symptomsDescription,
          symptomDuration: apt.medicalDetails.symptomDuration ?? null,
          medicalHistory: apt.medicalDetails.medicalHistory ?? null,
          currentMedications: apt.medicalDetails.currentMedications ?? null,
          allergies: apt.medicalDetails.allergies ?? null,
          medicalReports: apt.medicalDetails.medicalReports
            ? {
                notes: apt.medicalDetails.medicalReports.notes ?? null,
                reportUrl: apt.medicalDetails.medicalReports.reportUrl ?? null,
                files: (apt.medicalDetails.medicalReports.files ?? []).map(
                  (file) => ({
                    fileId: file.fileId,
                    originalName: file.originalName,
                    mimeType: file.mimeType,
                    sizeBytes: file.sizeBytes,
                    uploadedAt:
                      file.uploadedAt instanceof Date
                        ? file.uploadedAt.toISOString()
                        : new Date(file.uploadedAt).toISOString(),
                  }),
                ),
              }
            : null,
        }
      : null,
    createdAt: apt.createdAt.toISOString(),
    updatedAt: apt.updatedAt.toISOString(),
  };
}

export const appointmentService: AppointmentService = createAppointmentService();
