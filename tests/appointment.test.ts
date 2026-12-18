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
import { AppointmentModel } from "../src/models/appointment.model.js";
import type { SlotMode } from "../src/models/slot.model.js";
import { createAppointmentRoutes } from "../src/routes/appointment.routes.js";
import {
  SLOT_HOLD_DURATION_MS,
  type AppointmentDto,
  type AppointmentService,
  type CreateMedicalDetailsInput,
  type DoctorAppointmentDto,
  type DoctorAppointmentsQueryOptions,
  type MedicalReportFileDto,
} from "../src/services/appointment.service.js";
import { getCurrentDhakaDateTime } from "../src/services/doctor.service.js";
import type { UserRole } from "../src/types/auth.js";
import { AppError } from "../src/utils/app-error.js";
import {
  detectMedicalReportMimeType,
  MEDICAL_REPORT_MAX_BYTES,
  MEDICAL_REPORT_SIGNED_URL_TTL_SECONDS,
  sanitizeReportFilename,
  type StoredMedicalReportFile,
} from "../src/utils/supabase-storage.js";
import { verifyBetterAuthJwt, type JwksResolver } from "../src/utils/jwt.js";

const DEFAULT_MEDICAL_DETAILS: CreateMedicalDetailsInput = {
  reasonForVisit: "General consultation",
  symptomsDescription: "Persistent cough and mild fever",
};

const TEST_ISSUER = "http://localhost:3000";
const TEST_AUDIENCE = "http://localhost:3000";

let server: http.Server;
let baseUrl: string;
let privateKey: CryptoKey;

const patientAId = "6761b1e1f1a2b3c4d5e6b101";
const patientBId = "6761b1e1f1a2b3c4d5e6b102";
const doctorId = "6761b1e1f1a2b3c4d5e6a201";
const unapprovedDoctorId = "6761b1e1f1a2b3c4d5e6a202";

const availableSlotId = "6761b1e1f1a2b3c4d5e6c301";
const concurrentSlotId = "6761b1e1f1a2b3c4d5e6c302";
const unapprovedDoctorSlotId = "6761b1e1f1a2b3c4d5e6c303";
const pastSlotId = "6761b1e1f1a2b3c4d5e6c304";
const expirySlotId = "6761b1e1f1a2b3c4d5e6c305";
const rebookRaceSlotId = "6761b1e1f1a2b3c4d5e6c306";

function getFutureDate(daysAhead = 5): string {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() + daysAhead);
  return date.toISOString().slice(0, 10);
}

function getPastDate(daysAgo = 2): string {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() - daysAgo);
  return date.toISOString().slice(0, 10);
}

interface MockSlot {
  id: string;
  doctorId: string;
  doctorName: string;
  date: string;
  startTime: string;
  endTime: string;
  startMinutes: number;
  consultationFee: number;
  mode: SlotMode;
  isBooked: boolean;
  doctorApproved: boolean;
}

function createInMemoryAppointmentService() {
  const patients = new Map<string, string>([
    [patientAId, "Amina Rahman"],
    [patientBId, "Kamrul Hasan"],
  ]);

  const slots = new Map<string, MockSlot>([
    [
      availableSlotId,
      {
        id: availableSlotId,
        doctorId,
        doctorName: "Dr. Nusrat Jahan",
        date: getFutureDate(5),
        startTime: "10:00",
        endTime: "10:30",
        startMinutes: 600,
        consultationFee: 1200,
        mode: "ONLINE",
        isBooked: false,
        doctorApproved: true,
      },
    ],
    [
      concurrentSlotId,
      {
        id: concurrentSlotId,
        doctorId,
        doctorName: "Dr. Nusrat Jahan",
        date: getFutureDate(6),
        startTime: "11:00",
        endTime: "11:30",
        startMinutes: 660,
        consultationFee: 1200,
        mode: "IN_PERSON",
        isBooked: false,
        doctorApproved: true,
      },
    ],
    [
      unapprovedDoctorSlotId,
      {
        id: unapprovedDoctorSlotId,
        doctorId: unapprovedDoctorId,
        doctorName: "Dr. Pending",
        date: getFutureDate(5),
        startTime: "12:00",
        endTime: "12:30",
        startMinutes: 720,
        consultationFee: 900,
        mode: "ONLINE",
        isBooked: false,
        doctorApproved: false,
      },
    ],
    [
      pastSlotId,
      {
        id: pastSlotId,
        doctorId,
        doctorName: "Dr. Nusrat Jahan",
        date: getPastDate(2),
        startTime: "09:00",
        endTime: "09:30",
        startMinutes: 540,
        consultationFee: 1200,
        mode: "ONLINE",
        isBooked: false,
        doctorApproved: true,
      },
    ],
    [
      expirySlotId,
      {
        id: expirySlotId,
        doctorId,
        doctorName: "Dr. Nusrat Jahan",
        date: getFutureDate(7),
        startTime: "14:00",
        endTime: "14:30",
        startMinutes: 840,
        consultationFee: 1200,
        mode: "ONLINE",
        isBooked: false,
        doctorApproved: true,
      },
    ],
    [
      rebookRaceSlotId,
      {
        id: rebookRaceSlotId,
        doctorId,
        doctorName: "Dr. Nusrat Jahan",
        date: getFutureDate(8),
        startTime: "15:00",
        endTime: "15:30",
        startMinutes: 900,
        consultationFee: 1200,
        mode: "ONLINE",
        isBooked: false,
        doctorApproved: true,
      },
    ],
  ]);

  const appointments: AppointmentDto[] = [];
  const storedFiles = new Map<
    string,
    { metadata: StoredMedicalReportFile; buffer: Buffer }
  >();
  const slotLocks = new Map<string, Promise<void>>();

  async function withSlotLock<T>(
    slotId: string,
    fn: () => Promise<T>,
  ): Promise<T> {
    const prev = slotLocks.get(slotId) ?? Promise.resolve();
    let release!: () => void;
    const current = new Promise<void>((resolve) => {
      release = resolve;
    });
    slotLocks.set(slotId, prev.then(() => current));
    await prev;
    try {
      return await fn();
    } finally {
      release();
    }
  }

  function expireHolds(filter: { patientId?: string; slotId?: string }, now: Date) {
    const nowMs = now.getTime();
    for (const app of appointments) {
      if (filter.patientId && app.patientId !== filter.patientId) continue;
      if (filter.slotId && app.slotId !== filter.slotId) continue;
      if (
        app.status === "PENDING_PAYMENT" &&
        app.expiresAt &&
        new Date(app.expiresAt).getTime() <= nowMs
      ) {
        app.status = "EXPIRED";
        app.updatedAt = now.toISOString();
        const slot = slots.get(app.slotId);
        const hasOtherActive = appointments.some(
          (other) =>
            other.slotId === app.slotId &&
            (other.status === "PENDING_PAYMENT" ||
              other.status === "CONFIRMED" ||
              other.status === "COMPLETED"),
        );
        if (slot && !hasOtherActive) {
          slot.isBooked = false;
        }
      }
    }
  }

  const service: AppointmentService = {
    async bookAppointment(
      patientId: string,
      slotId: string,
      medicalDetailsInput: CreateMedicalDetailsInput,
    ) {
      if (!Types.ObjectId.isValid(slotId)) {
        throw new AppError("Invalid slot ID", 400);
      }

      const requestedFiles = medicalDetailsInput.medicalReports?.files ?? [];
      if (requestedFiles.length > 1) {
        throw new AppError(
          "Maximum 1 medical report file is allowed per appointment",
          400,
          "TOO_MANY_MEDICAL_REPORT_FILES",
        );
      }
      const expectedPrefix = `patients/${patientId}/`;
      const attachedFiles = requestedFiles.map((file) => {
        if (
          !file.storagePath.startsWith(expectedPrefix) ||
          !storedFiles.has(file.fileId)
        ) {
          throw new AppError(
            "Invalid or unauthorized medical report file",
            400,
            "INVALID_MEDICAL_REPORT_FILE",
          );
        }
        return {
          fileId: file.fileId,
          storagePath: file.storagePath,
          originalName: file.originalName,
          mimeType: file.mimeType,
          sizeBytes: file.sizeBytes,
          uploadedAt: file.uploadedAt,
        };
      });

      return withSlotLock(slotId, async () => {
        const now = new Date();
        const dhakaNow = getCurrentDhakaDateTime(now);

        const patientName = patients.get(patientId);
        if (!patientName) {
          throw new AppError(
            "Forbidden: only registered patient accounts can book appointments",
            403,
            "FORBIDDEN_ROLE",
          );
        }

        expireHolds({ slotId }, now);

        await new Promise((resolve) => setTimeout(resolve, 15));

        const slot = slots.get(slotId);
        if (!slot) {
          throw new AppError("Consultation slot not found", 404, "SLOT_NOT_FOUND");
        }
        if (slot.isBooked) {
          throw new AppError(
            "Consultation slot is currently reserved or already booked",
            409,
            "SLOT_ALREADY_RESERVED",
          );
        }
        if (
          slot.date < dhakaNow.date ||
          (slot.date === dhakaNow.date && slot.startMinutes <= dhakaNow.minutes)
        ) {
          throw new AppError(
            "Consultation slot is in the past and cannot be booked",
            409,
            "SLOT_IN_PAST",
          );
        }
        if (!slot.doctorApproved) {
          throw new AppError(
            "Doctor is not verified or approved for booking",
            409,
            "DOCTOR_NOT_VERIFIED",
          );
        }

        slot.isBooked = true;
        const expiresAt = new Date(now.getTime() + SLOT_HOLD_DURATION_MS);
        const created: AppointmentDto = {
          id: new Types.ObjectId().toString(),
          patientId,
          doctorId: slot.doctorId,
          slotId: slot.id,
          doctorName: slot.doctorName,
          doctorImage: null,
          doctorSpecialty: null,
          doctorDepartment: null,
          patientName,
          date: slot.date,
          startTime: slot.startTime,
          endTime: slot.endTime,
          consultationFee: slot.consultationFee,
          mode: slot.mode,
          status: "PENDING_PAYMENT",
          slotAvailable: null,
          expiresAt: expiresAt.toISOString(),
          cancelledAt: null,
          dismissedAt: null,
          medicalDetails: {
            patientPhone: medicalDetailsInput.patientPhone?.trim() || null,
            reasonForVisit: medicalDetailsInput.reasonForVisit.trim(),
            symptomsDescription: medicalDetailsInput.symptomsDescription.trim(),
            symptomDuration: medicalDetailsInput.symptomDuration?.trim() || null,
            medicalHistory: medicalDetailsInput.medicalHistory?.trim() || null,
            currentMedications:
              medicalDetailsInput.currentMedications?.trim() || null,
            allergies: medicalDetailsInput.allergies?.trim() || null,
            medicalReports:
              medicalDetailsInput.medicalReports?.notes?.trim() ||
              medicalDetailsInput.medicalReports?.reportUrl?.trim() ||
              attachedFiles.length > 0
                ? {
                    notes:
                      medicalDetailsInput.medicalReports?.notes?.trim() || null,
                    reportUrl:
                      medicalDetailsInput.medicalReports?.reportUrl?.trim() ||
                      null,
                    files: attachedFiles,
                  }
                : null,
          },
          createdAt: now.toISOString(),
          updatedAt: now.toISOString(),
        };
        appointments.push(created);
        return created;
      });
    },

    async listMyAppointments(patientId: string) {
      if (!patients.has(patientId)) {
        throw new AppError(
          "Forbidden: only registered patient accounts can view appointments",
          403,
          "FORBIDDEN_ROLE",
        );
      }
      expireHolds({ patientId }, new Date());
      const patientApts = appointments.filter(
        (a) => a.patientId === patientId && !a.dismissedAt,
      );
      const supersededSlots = new Set(
        patientApts
          .filter(
            (a) =>
              a.status === "CONFIRMED" ||
              a.status === "COMPLETED" ||
              a.status === "PENDING_PAYMENT" ||
              a.status === "PENDING",
          )
          .map((a) => a.slotId),
      );
      return patientApts
        .filter((a) => !(a.status === "EXPIRED" && supersededSlots.has(a.slotId)))
        .map((a) => ({
          ...a,
          slotAvailable:
            a.status === "EXPIRED" ? !(slots.get(a.slotId)?.isBooked ?? true) : null,
        }));
    },

    async cancelAppointment(patientId: string, appointmentId: string) {
      if (!Types.ObjectId.isValid(appointmentId)) {
        throw new AppError("Invalid appointment ID", 400);
      }

      const now = new Date();
      const existing = appointments.find((a) => a.id === appointmentId);
      if (!existing) {
        throw new AppError("Appointment not found", 404);
      }
      if (existing.patientId !== patientId) {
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
      if (
        existing.status === "EXPIRED" ||
        (existing.status === "PENDING_PAYMENT" &&
          existing.expiresAt &&
          new Date(existing.expiresAt).getTime() <= now.getTime())
      ) {
        expireHolds({ slotId: existing.slotId }, now);
        throw new AppError(
          "Appointment hold has already expired",
          409,
          "APPOINTMENT_EXPIRED",
        );
      }
      if (existing.status !== "PENDING_PAYMENT" && existing.status !== "PENDING") {
        throw new AppError(
          `Only pending appointments can be cancelled (current status: ${existing.status})`,
          409,
          "INVALID_APPOINTMENT_STATUS",
        );
      }

      existing.status = "CANCELLED";
      existing.cancelledAt = now.toISOString();
      existing.updatedAt = existing.cancelledAt;

      const slot = slots.get(existing.slotId);
      if (slot) {
        slot.isBooked = false;
      }

      return { ...existing };
    },

    async dismissAppointment(patientId: string, appointmentId: string) {
      if (!Types.ObjectId.isValid(appointmentId)) {
        throw new AppError("Invalid appointment ID", 400);
      }
      const existing = appointments.find((a) => a.id === appointmentId);
      if (!existing) {
        throw new AppError("Appointment not found", 404, "APPOINTMENT_NOT_FOUND");
      }
      if (existing.patientId !== patientId) {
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
      const now = new Date();
      if (existing.status === "PENDING_PAYMENT") {
        if (existing.expiresAt && new Date(existing.expiresAt).getTime() <= now.getTime()) {
          expireHolds({ slotId: existing.slotId }, now);
        } else {
          throw new AppError(
            "Please cancel your active reservation before dismissing it",
            409,
            "ACTIVE_RESERVATION_CANNOT_BE_DISMISSED",
          );
        }
      }
      existing.dismissedAt = existing.dismissedAt ?? now.toISOString();
      return { ...existing };
    },

    async uploadMedicalReportFile(
      patientId: string,
      file: { buffer: Buffer; originalName: string; mimeType: string },
    ) {
      if (!patients.has(patientId)) {
        throw new AppError("Forbidden", 403, "FORBIDDEN_ROLE");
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
      const fileId = new Types.ObjectId().toString();
      const safeName = sanitizeReportFilename(file.originalName);
      const storagePath = `patients/${patientId}/${fileId}-${safeName}`;
      const metadata: StoredMedicalReportFile = {
        fileId,
        storagePath,
        originalName: safeName,
        mimeType: detectedMime,
        sizeBytes: file.buffer.length,
        uploadedBy: patientId,
        uploadedAt: new Date().toISOString(),
      };
      storedFiles.set(fileId, { metadata, buffer: file.buffer });
      return {
        fileId: metadata.fileId,
        storagePath: metadata.storagePath,
        originalName: metadata.originalName,
        mimeType: metadata.mimeType,
        sizeBytes: metadata.sizeBytes,
        uploadedAt: metadata.uploadedAt,
      };
    },

    async getMedicalReportSignedUrl(
      requesterId: string,
      requesterRole: UserRole,
      appointmentId: string,
      fileId: string,
    ) {
      if (!Types.ObjectId.isValid(appointmentId)) {
        throw new AppError("Invalid appointment ID", 400);
      }
      const appointment = appointments.find((a) => a.id === appointmentId);
      if (!appointment) {
        throw new AppError("Appointment not found", 404, "APPOINTMENT_NOT_FOUND");
      }
      const isPatient =
        requesterRole === "USER" && appointment.patientId === requesterId;
      const isDoctor =
        requesterRole === "OPERATOR" && appointment.doctorId === requesterId;
      if (!isPatient && !isDoctor) {
        throw new AppError(
          "Forbidden: only the appointment patient or assigned doctor can access this medical report",
          403,
          "FORBIDDEN_MEDICAL_REPORT_ACCESS",
        );
      }
      const attached = appointment.medicalDetails?.medicalReports?.files.find(
        (f) => f.fileId === fileId,
      );
      const entry = attached ? storedFiles.get(fileId) : undefined;
      if (!attached || !entry) {
        throw new AppError(
          "Medical report file not found for this appointment",
          404,
          "MEDICAL_REPORT_NOT_FOUND",
        );
      }
      return {
        signedUrl: `https://supabase.example.co/storage/v1/object/sign/medical-reports/${attached.storagePath}?token=short_lived`,
        expiresInSeconds: MEDICAL_REPORT_SIGNED_URL_TTL_SECONDS,
        file: {
          fileId: attached.fileId,
          originalName: attached.originalName,
          mimeType: attached.mimeType,
          sizeBytes: attached.sizeBytes,
          uploadedAt: attached.uploadedAt,
        },
      };
    },

    async listDoctorAppointments(
      requestedDoctorId: string,
      query: DoctorAppointmentsQueryOptions = {},
    ) {
      const page = Math.max(1, Math.floor(query.page ?? 1));
      const limit = Math.min(50, Math.max(1, Math.floor(query.limit ?? 10)));
      expireHolds({}, new Date());

      const filtered = appointments
        .filter((a) => a.doctorId === requestedDoctorId)
        .filter((a) => (query.status ? a.status === query.status : true))
        .sort((a, b) =>
          `${b.date} ${b.startTime}`.localeCompare(`${a.date} ${a.startTime}`),
        );

      const total = filtered.length;
      const totalPages = total === 0 ? 0 : Math.ceil(total / limit);
      const start = (page - 1) * limit;
      const slice = filtered.slice(start, start + limit);

      const mapped: DoctorAppointmentDto[] = slice.map((apt) => ({
        id: apt.id,
        patientId: apt.patientId,
        doctorId: apt.doctorId,
        slotId: apt.slotId,
        patientName: apt.patientName,
        patientEmail: `${apt.patientId}@carenest.test`,
        patientImage: null,
        date: apt.date,
        startTime: apt.startTime,
        endTime: apt.endTime,
        consultationFee: apt.consultationFee,
        mode: apt.mode,
        status: apt.status,
        expiresAt: apt.expiresAt,
        cancelledAt: apt.cancelledAt,
        medicalDetails: apt.medicalDetails
          ? {
              patientPhone: apt.medicalDetails.patientPhone,
              reasonForVisit: apt.medicalDetails.reasonForVisit,
              symptomsDescription: apt.medicalDetails.symptomsDescription,
              symptomDuration: apt.medicalDetails.symptomDuration,
              medicalHistory: apt.medicalDetails.medicalHistory,
              currentMedications: apt.medicalDetails.currentMedications,
              allergies: apt.medicalDetails.allergies,
              medicalReports: apt.medicalDetails.medicalReports
                ? {
                    notes: apt.medicalDetails.medicalReports.notes,
                    reportUrl: apt.medicalDetails.medicalReports.reportUrl,
                    files: apt.medicalDetails.medicalReports.files.map((f) => ({
                      fileId: f.fileId,
                      originalName: f.originalName,
                      mimeType: f.mimeType,
                      sizeBytes: f.sizeBytes,
                      uploadedAt: f.uploadedAt,
                    })),
                  }
                : null,
            }
          : null,
        createdAt: apt.createdAt,
        updatedAt: apt.updatedAt,
      }));

      return {
        appointments: mapped,
        pagination: { page, limit, total, totalPages },
      };
    },
  };

  return { service, slots, appointments };
}

async function signToken(
  role: "USER" | "OPERATOR" | "ADMIN",
  id: string,
  operatorVerified: boolean = role === "OPERATOR",
) {
  return new SignJWT({
    id,
    email: `${id}@carenest.test`,
    role,
    operatorVerified,
  })
    .setProtectedHeader({ alg: "EdDSA", kid: "appointment-test-key" })
    .setSubject(id)
    .setIssuer(TEST_ISSUER)
    .setAudience(TEST_AUDIENCE)
    .setIssuedAt()
    .setExpirationTime("15m")
    .sign(privateKey);
}

let store: ReturnType<typeof createInMemoryAppointmentService>;

before(async () => {
  const pair = await generateKeyPair("EdDSA");
  privateKey = pair.privateKey;
  const publicJwk = await exportJWK(pair.publicKey);
  publicJwk.kid = "appointment-test-key";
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

  store = createInMemoryAppointmentService();

  const app = express();
  const jsonParser = express.json();
  app.use((req, res, next) => {
    const contentType = req.headers["content-type"] ?? "";
    if (
      req.path === "/api/v1/appointments/medical-reports" ||
      contentType.toLowerCase().startsWith("multipart/form-data")
    ) {
      next();
      return;
    }
    jsonParser(req, res, next);
  });
  app.use(
    "/api/v1/appointments",
    createAppointmentRoutes({
      authMiddleware: requireAuth,
      service: store.service,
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

describe("Patient appointment booking & 5-minute hold endpoints", () => {
  let patientAAppointmentId = "";

  it("blocks unauthenticated, OPERATOR, and ADMIN users with 401/403", async () => {
    const unauthRes = await fetch(`${baseUrl}/api/v1/appointments/my`);
    assert.equal(unauthRes.status, 401);

    const operatorToken = await signToken("OPERATOR", doctorId);
    const opRes = await fetch(`${baseUrl}/api/v1/appointments`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${operatorToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ slotId: availableSlotId }),
    });
    assert.equal(opRes.status, 403);

    const adminToken = await signToken("ADMIN", "admin-1");
    const adminRes = await fetch(`${baseUrl}/api/v1/appointments/my`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(adminRes.status, 403);
  });

  it("creates a 5-minute PENDING_PAYMENT hold with server-computed expiresAt and reserves the slot", async () => {
    const tokenA = await signToken("USER", patientAId);

    const res = await fetch(`${baseUrl}/api/v1/appointments`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${tokenA}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        slotId: availableSlotId,
        medicalDetails: DEFAULT_MEDICAL_DETAILS,
      }),
    });
    assert.equal(res.status, 201);
    const body = (await res.json()) as {
      success: boolean;
      data: { appointment: AppointmentDto };
    };
    assert.equal(body.success, true);
    const apt = body.data.appointment;
    assert.equal(apt.patientId, patientAId);
    assert.equal(apt.patientName, "Amina Rahman");
    assert.equal(apt.doctorId, doctorId);
    assert.equal(apt.doctorName, "Dr. Nusrat Jahan");
    assert.equal(apt.consultationFee, 1200);
    assert.equal(apt.mode, "ONLINE");
    assert.equal(apt.status, "PENDING_PAYMENT");
    assert.ok(apt.expiresAt, "expiresAt must be set on PENDING_PAYMENT hold");

    const holdMs =
      new Date(apt.expiresAt).getTime() - new Date(apt.createdAt).getTime();
    assert.equal(holdMs, SLOT_HOLD_DURATION_MS);
    assert.equal(store.slots.get(availableSlotId)?.isBooked, true);
    patientAAppointmentId = apt.id;
  });

  it("rejects booking while hold is active with 409 and SLOT_ALREADY_RESERVED, and enforces doctor/date rules", async () => {
    const tokenA = await signToken("USER", patientAId);
    const tokenB = await signToken("USER", patientBId);

    // Extra client-supplied fields rejected
    const extraFieldRes = await fetch(`${baseUrl}/api/v1/appointments`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${tokenA}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        slotId: availableSlotId,
        consultationFee: 1,
        patientId: patientBId,
      }),
    });
    assert.equal(extraFieldRes.status, 400);

    // Another patient blocked while hold is active
    const activeHoldRes = await fetch(`${baseUrl}/api/v1/appointments`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${tokenB}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        slotId: availableSlotId,
        medicalDetails: DEFAULT_MEDICAL_DETAILS,
      }),
    });
    assert.equal(activeHoldRes.status, 409);
    const activeHoldBody = (await activeHoldRes.json()) as {
      success: boolean;
      code?: string;
    };
    assert.equal(activeHoldBody.code, "SLOT_ALREADY_RESERVED");

    const unapprovedRes = await fetch(`${baseUrl}/api/v1/appointments`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${tokenA}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        slotId: unapprovedDoctorSlotId,
        medicalDetails: DEFAULT_MEDICAL_DETAILS,
      }),
    });
    assert.equal(unapprovedRes.status, 409);

    const pastRes = await fetch(`${baseUrl}/api/v1/appointments`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${tokenA}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        slotId: pastSlotId,
        medicalDetails: DEFAULT_MEDICAL_DETAILS,
      }),
    });
    assert.equal(pastRes.status, 409);
  });

  it("expires stale holds, releases the slot, allows original or another patient to reserve again, and returns 409 if already taken", async () => {
    const tokenA = await signToken("USER", patientAId);
    const tokenB = await signToken("USER", patientBId);

    // Scenario A: Patient A creates a hold on expirySlotId, then it expires -> Patient A returns and gets a fresh hold
    const holdARes = await fetch(`${baseUrl}/api/v1/appointments`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${tokenA}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        slotId: expirySlotId,
        medicalDetails: DEFAULT_MEDICAL_DETAILS,
      }),
    });
    assert.equal(holdARes.status, 201);
    const holdABody = (await holdARes.json()) as {
      data: { appointment: AppointmentDto };
    };
    const firstHoldId = holdABody.data.appointment.id;

    // Simulate 5-minute expiration
    const storedFirst = store.appointments.find((a) => a.id === firstHoldId)!;
    storedFirst.expiresAt = new Date(Date.now() - 1000).toISOString();

    // Fetching patient appointments transitions expired hold to EXPIRED and releases slot
    const listRes = await fetch(`${baseUrl}/api/v1/appointments/my`, {
      headers: { Authorization: `Bearer ${tokenA}` },
    });
    assert.equal(listRes.status, 200);
    const listBody = (await listRes.json()) as {
      data: { appointments: AppointmentDto[] };
    };
    const expiredApt = listBody.data.appointments.find(
      (a) => a.id === firstHoldId,
    );
    assert.equal(expiredApt?.status, "EXPIRED");
    assert.equal(store.slots.get(expirySlotId)?.isBooked, false);

    // Original patient reserves again -> creates a NEW appointment (never reuses expired record)
    const rebookARes = await fetch(`${baseUrl}/api/v1/appointments`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${tokenA}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        slotId: expirySlotId,
        medicalDetails: DEFAULT_MEDICAL_DETAILS,
      }),
    });
    assert.equal(rebookARes.status, 201);
    const rebookABody = (await rebookARes.json()) as {
      data: { appointment: AppointmentDto };
    };
    assert.notEqual(rebookABody.data.appointment.id, firstHoldId);
    assert.equal(rebookABody.data.appointment.status, "PENDING_PAYMENT");

    // Scenario B: Patient A holds rebookRaceSlotId, it expires, Patient B takes it, then Patient A gets 409
    const raceHoldRes = await fetch(`${baseUrl}/api/v1/appointments`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${tokenA}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        slotId: rebookRaceSlotId,
        medicalDetails: DEFAULT_MEDICAL_DETAILS,
      }),
    });
    assert.equal(raceHoldRes.status, 201);
    const raceHoldBody = (await raceHoldRes.json()) as {
      data: { appointment: AppointmentDto };
    };
    const storedRace = store.appointments.find(
      (a) => a.id === raceHoldBody.data.appointment.id,
    )!;
    storedRace.expiresAt = new Date(Date.now() - 1000).toISOString();

    // Patient B books the expired slot
    const patientBBook = await fetch(`${baseUrl}/api/v1/appointments`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${tokenB}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        slotId: rebookRaceSlotId,
        medicalDetails: DEFAULT_MEDICAL_DETAILS,
      }),
    });
    assert.equal(patientBBook.status, 201);

    // Patient A returns after expiration -> receives 409 SLOT_ALREADY_RESERVED
    const patientARetry = await fetch(`${baseUrl}/api/v1/appointments`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${tokenA}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        slotId: rebookRaceSlotId,
        medicalDetails: DEFAULT_MEDICAL_DETAILS,
      }),
    });
    assert.equal(patientARetry.status, 409);
    const retryBody = (await patientARetry.json()) as { code?: string };
    assert.equal(retryBody.code, "SLOT_ALREADY_RESERVED");
  });

  it("prevents concurrent double booking of the same slot", async () => {
    const tokenA = await signToken("USER", patientAId);
    const tokenB = await signToken("USER", patientBId);

    const [resA, resB] = await Promise.all([
      fetch(`${baseUrl}/api/v1/appointments`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${tokenA}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          slotId: concurrentSlotId,
          medicalDetails: DEFAULT_MEDICAL_DETAILS,
        }),
      }),
      fetch(`${baseUrl}/api/v1/appointments`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${tokenB}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          slotId: concurrentSlotId,
          medicalDetails: DEFAULT_MEDICAL_DETAILS,
        }),
      }),
    ]);

    const statuses = [resA.status, resB.status].sort((a, b) => a - b);
    assert.deepEqual(statuses, [201, 409]);
    assert.equal(store.slots.get(concurrentSlotId)?.isBooked, true);
  });

  it("enforces patient ownership on list/cancel, releases active hold on cancel, and blocks duplicate cancellation", async () => {
    const tokenA = await signToken("USER", patientAId);
    const tokenB = await signToken("USER", patientBId);

    const listARes = await fetch(`${baseUrl}/api/v1/appointments/my`, {
      headers: { Authorization: `Bearer ${tokenA}` },
    });
    assert.equal(listARes.status, 200);
    const listABody = (await listARes.json()) as {
      data: { appointments: AppointmentDto[] };
    };
    assert.ok(
      listABody.data.appointments.every((a) => a.patientId === patientAId),
    );

    const cancelForbidden = await fetch(
      `${baseUrl}/api/v1/appointments/${patientAAppointmentId}/cancel`,
      {
        method: "PATCH",
        headers: { Authorization: `Bearer ${tokenB}` },
      },
    );
    assert.equal(cancelForbidden.status, 403);

    const cancelOk = await fetch(
      `${baseUrl}/api/v1/appointments/${patientAAppointmentId}/cancel`,
      {
        method: "PATCH",
        headers: { Authorization: `Bearer ${tokenA}` },
      },
    );
    assert.equal(cancelOk.status, 200);
    const cancelBody = (await cancelOk.json()) as {
      data: { appointment: AppointmentDto };
    };
    assert.equal(cancelBody.data.appointment.status, "CANCELLED");
    assert.ok(cancelBody.data.appointment.cancelledAt);
    assert.equal(store.slots.get(availableSlotId)?.isBooked, false);

    const duplicateCancel = await fetch(
      `${baseUrl}/api/v1/appointments/${patientAAppointmentId}/cancel`,
      {
        method: "PATCH",
        headers: { Authorization: `Bearer ${tokenA}` },
      },
    );
    assert.equal(duplicateCancel.status, 409);
  });

  it("defines partial unique index on AppointmentModel.slotId excluding EXPIRED and CANCELLED", () => {
    const indexes = AppointmentModel.schema.indexes();
    const activeUnique = indexes.find(
      ([fields, options]) =>
        fields.slotId === 1 &&
        options?.unique === true &&
        Boolean(options?.partialFilterExpression),
    );
    assert.ok(activeUnique);
    const statusFilter = (
      activeUnique[1]?.partialFilterExpression as {
        status?: { $in?: string[] };
      }
    )?.status?.$in;
    assert.ok(statusFilter?.includes("PENDING_PAYMENT"));
    assert.equal(statusFilter?.includes("EXPIRED"), false);
    assert.equal(statusFilter?.includes("CANCELLED"), false);
  });

  it("enforces dismissal ownership/status rules, hides dismissed cards from list, and preserves DB records", async () => {
    const tokenA = await signToken("USER", patientAId);
    const tokenB = await signToken("USER", patientBId);

    // Patient A cannot dismiss Patient B's appointment -> 403
    const patientBExpiredId = new Types.ObjectId().toString();
    store.appointments.push({
      id: patientBExpiredId,
      patientId: patientBId,
      doctorId,
      slotId: availableSlotId,
      doctorName: "Dr. Ayesha Rahman",
      doctorImage: null,
      doctorSpecialty: "Cardiology",
      doctorDepartment: "Cardiology",
      patientName: "Patient Two",
      date: "2026-12-26",
      startTime: "10:00",
      endTime: "10:30",
      consultationFee: 1500,
      mode: "ONLINE",
      status: "EXPIRED",
      slotAvailable: true,
      expiresAt: new Date(Date.now() - 60_000).toISOString(),
      cancelledAt: null,
      dismissedAt: null,
      medicalDetails: null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });

    const forbiddenDismiss = await fetch(
      `${baseUrl}/api/v1/appointments/${patientBExpiredId}/dismiss`,
      {
        method: "PATCH",
        headers: { Authorization: `Bearer ${tokenA}` },
      },
    );
    assert.equal(forbiddenDismiss.status, 403);

    // CONFIRMED appointment cannot be dismissed -> 409
    const confirmedAId = new Types.ObjectId().toString();
    store.appointments.push({
      id: confirmedAId,
      patientId: patientAId,
      doctorId,
      slotId: expirySlotId,
      doctorName: "Dr. Ayesha Rahman",
      doctorImage: null,
      doctorSpecialty: "Cardiology",
      doctorDepartment: "Cardiology",
      patientName: "Patient One",
      date: "2026-12-27",
      startTime: "11:00",
      endTime: "11:30",
      consultationFee: 1500,
      mode: "IN_PERSON",
      status: "CONFIRMED",
      slotAvailable: null,
      expiresAt: null,
      cancelledAt: null,
      dismissedAt: null,
      medicalDetails: null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });

    const confirmedDismiss = await fetch(
      `${baseUrl}/api/v1/appointments/${confirmedAId}/dismiss`,
      {
        method: "PATCH",
        headers: { Authorization: `Bearer ${tokenA}` },
      },
    );
    assert.equal(confirmedDismiss.status, 409);

    // Patient A can dismiss their own CANCELLED appointment; record stays in store, hidden from /my
    const dismissCancelled = await fetch(
      `${baseUrl}/api/v1/appointments/${patientAAppointmentId}/dismiss`,
      {
        method: "PATCH",
        headers: { Authorization: `Bearer ${tokenA}` },
      },
    );
    assert.equal(dismissCancelled.status, 200);
    const dismissBody = (await dismissCancelled.json()) as {
      data: { appointment: AppointmentDto };
    };
    assert.ok(dismissBody.data.appointment.dismissedAt);

    // Record still exists in store (not hard-deleted)
    assert.ok(store.appointments.some((a) => a.id === patientAAppointmentId));

    // Hidden from GET /api/v1/appointments/my
    const listAfterDismiss = await fetch(`${baseUrl}/api/v1/appointments/my`, {
      headers: { Authorization: `Bearer ${tokenA}` },
    });
    assert.equal(listAfterDismiss.status, 200);
    const listAfterBody = (await listAfterDismiss.json()) as {
      data: { appointments: AppointmentDto[] };
    };
    assert.equal(
      listAfterBody.data.appointments.some(
        (a) => a.id === patientAAppointmentId,
      ),
      false,
    );
    // Superseded EXPIRED appointment for expirySlotId is also hidden because confirmedAId exists for expirySlotId
    assert.equal(
      listAfterBody.data.appointments.some(
        (a) => a.slotId === expirySlotId && a.status === "EXPIRED",
      ),
      false,
    );
    assert.equal(
      listAfterBody.data.appointments.some((a) => a.id === confirmedAId),
      true,
    );
    // Patient B's expired card has slotAvailable=true when availableSlotId is unbooked
    const listB = await fetch(`${baseUrl}/api/v1/appointments/my`, {
      headers: { Authorization: `Bearer ${tokenB}` },
    });
    const listBBody = (await listB.json()) as {
      data: { appointments: AppointmentDto[] };
    };
    const bExpired = listBBody.data.appointments.find(
      (a) => a.id === patientBExpiredId,
    );
    assert.equal(bExpired?.slotAvailable, true);
  });

  it("validates medicalDetails, enforces 1-file/5MB/type rules, isolates per appointment, and restricts report download to patient & assigned doctor", async () => {
    const tokenA = await signToken("USER", patientAId);
    const tokenB = await signToken("USER", patientBId);
    const assignedDoctorToken = await signToken("OPERATOR", doctorId);
    const otherDoctorToken = await signToken(
      "OPERATOR",
      new Types.ObjectId().toString(),
    );
    const adminToken = await signToken("ADMIN", new Types.ObjectId().toString());

    // 1. Missing required reasonForVisit / symptomsDescription -> 400
    const missingMedicalRes = await fetch(`${baseUrl}/api/v1/appointments`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${tokenA}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        slotId: availableSlotId,
        medicalDetails: {
          reasonForVisit: "",
          symptomsDescription: "",
        },
      }),
    });
    assert.equal(missingMedicalRes.status, 400);

    // 2. Upload invalid file type (plain text pretending to be PDF) -> 400
    const badForm = new FormData();
    badForm.append(
      "file",
      new Blob(["not a real pdf"], { type: "application/pdf" }),
      "fake.pdf",
    );
    const badUploadRes = await fetch(
      `${baseUrl}/api/v1/appointments/medical-reports`,
      {
        method: "POST",
        headers: { Authorization: `Bearer ${tokenA}` },
        body: badForm,
      },
    );
    assert.equal(badUploadRes.status, 400);

    // 3. Upload > 5 MB file -> 400
    const bigPdfHeader = Buffer.from("%PDF-1.4\n");
    const bigBuffer = Buffer.concat([
      bigPdfHeader,
      Buffer.alloc(MEDICAL_REPORT_MAX_BYTES + 1024, 0x20),
    ]);
    const bigForm = new FormData();
    bigForm.append(
      "file",
      new Blob([bigBuffer], { type: "application/pdf" }),
      "oversized.pdf",
    );
    const bigUploadRes = await fetch(
      `${baseUrl}/api/v1/appointments/medical-reports`,
      {
        method: "POST",
        headers: { Authorization: `Bearer ${tokenA}` },
        body: bigForm,
      },
    );
    assert.equal(bigUploadRes.status, 400);

    // 4. Upload valid PDF under 5 MB -> 201
    const validPdfBytes = Buffer.from("%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF");
    const validForm = new FormData();
    validForm.append(
      "file",
      new Blob([validPdfBytes], { type: "application/pdf" }),
      "cbc-report.pdf",
    );
    const uploadRes = await fetch(
      `${baseUrl}/api/v1/appointments/medical-reports`,
      {
        method: "POST",
        headers: { Authorization: `Bearer ${tokenA}` },
        body: validForm,
      },
    );
    assert.equal(uploadRes.status, 201);
    const uploadBody = (await uploadRes.json()) as {
      data: { file: MedicalReportFileDto };
    };
    const uploadedFile = uploadBody.data.file;
    const uploadedFileId = uploadedFile.fileId;
    assert.equal(uploadedFile.mimeType, "application/pdf");
    assert.ok(uploadedFile.storagePath.startsWith(`patients/${patientAId}/`));

    // 5. Book appointment with medicalDetails + uploaded report file
    const medSlotId = new Types.ObjectId().toString();
    store.slots.set(medSlotId, {
      id: medSlotId,
      doctorId,
      doctorName: "Dr. Nusrat Jahan",
      date: "2027-01-20",
      startTime: "10:00",
      endTime: "10:30",
      startMinutes: 600,
      consultationFee: 1200,
      mode: "ONLINE",
      isBooked: false,
      doctorApproved: true,
    });

    const bookWithMedRes = await fetch(`${baseUrl}/api/v1/appointments`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${tokenA}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        slotId: medSlotId,
        medicalDetails: {
          patientPhone: "+8801711000000",
          reasonForVisit: "Chest tightness",
          symptomsDescription: "Intermittent chest discomfort after walking",
          symptomDuration: "4 days",
          medicalHistory: "Mild asthma",
          currentMedications: "Salbutamol inhaler",
          allergies: "Penicillin",
          medicalReports: {
            notes: "Recent ECG normal",
            reportUrl: "https://example.com/reports/ecg-1",
            files: [uploadedFile],
          },
        },
      }),
    });
    assert.equal(bookWithMedRes.status, 201);
    const bookWithMedBody = (await bookWithMedRes.json()) as {
      data: { appointment: AppointmentDto };
    };
    const medApt = bookWithMedBody.data.appointment;
    assert.equal(medApt.medicalDetails?.reasonForVisit, "Chest tightness");
    assert.equal(
      medApt.medicalDetails?.medicalReports?.files[0]?.fileId,
      uploadedFileId,
    );
    assert.equal(
      medApt.medicalDetails?.medicalReports?.files[0]?.storagePath,
      uploadedFile.storagePath,
    );

    // 6. Signed URL authorization: patient & assigned doctor allowed; others blocked with 403
    const patientSignedRes = await fetch(
      `${baseUrl}/api/v1/appointments/${medApt.id}/reports/${uploadedFileId}`,
      { headers: { Authorization: `Bearer ${tokenA}` } },
    );
    assert.equal(patientSignedRes.status, 200);
    const patientSignedBody = (await patientSignedRes.json()) as {
      data: { signedUrl: string; expiresInSeconds: number };
    };
    assert.ok(patientSignedBody.data.signedUrl.includes(uploadedFile.storagePath));
    assert.equal(patientSignedBody.data.expiresInSeconds, 60);

    const doctorSignedRes = await fetch(
      `${baseUrl}/api/v1/appointments/${medApt.id}/reports/${uploadedFileId}`,
      { headers: { Authorization: `Bearer ${assignedDoctorToken}` } },
    );
    assert.equal(doctorSignedRes.status, 200);

    const otherPatientDownload = await fetch(
      `${baseUrl}/api/v1/appointments/${medApt.id}/reports/${uploadedFileId}`,
      { headers: { Authorization: `Bearer ${tokenB}` } },
    );
    assert.equal(otherPatientDownload.status, 403);

    const otherDoctorDownload = await fetch(
      `${baseUrl}/api/v1/appointments/${medApt.id}/reports/${uploadedFileId}`,
      { headers: { Authorization: `Bearer ${otherDoctorToken}` } },
    );
    assert.equal(otherDoctorDownload.status, 403);

    const adminDownload = await fetch(
      `${baseUrl}/api/v1/appointments/${medApt.id}/reports/${uploadedFileId}`,
      { headers: { Authorization: `Bearer ${adminToken}` } },
    );
    assert.equal(adminDownload.status, 403);
  });

  it("parses multipart/form-data image uploads with Multer without JSON parser interference", async () => {
    const tokenA = await signToken("USER", patientAId);
    const pngBytes = Buffer.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
    ]);
    const imageForm = new FormData();
    imageForm.append(
      "file",
      new Blob([pngBytes], { type: "image/png" }),
      "xray-scan.png",
    );

    const res = await fetch(`${baseUrl}/api/v1/appointments/medical-reports`, {
      method: "POST",
      headers: { Authorization: `Bearer ${tokenA}` },
      body: imageForm,
    });
    assert.equal(res.status, 201);
    const body = (await res.json()) as {
      success: boolean;
      data: { file: MedicalReportFileDto };
    };
    assert.equal(body.success, true);
    assert.equal(body.data.file.mimeType, "image/png");
    assert.equal(body.data.file.originalName, "xray-scan.png");
  });

  it("enforces verified doctor authorization, patient isolation, pagination, and omits storagePath on GET /api/v1/appointments/doctor/my", async () => {
    const patientToken = await signToken("USER", patientAId);
    const adminToken = await signToken("ADMIN", new Types.ObjectId().toString());
    const unverifiedDoctorToken = await signToken(
      "OPERATOR",
      doctorId,
      false,
    );
    const verifiedDoctorToken = await signToken("OPERATOR", doctorId, true);
    const otherDoctorId = new Types.ObjectId().toString();
    const otherDoctorToken = await signToken("OPERATOR", otherDoctorId, true);

    // 1. Unauthenticated, USER, ADMIN, and unverified OPERATOR blocked
    const unauth = await fetch(`${baseUrl}/api/v1/appointments/doctor/my`);
    assert.equal(unauth.status, 401);

    const userRes = await fetch(`${baseUrl}/api/v1/appointments/doctor/my`, {
      headers: { Authorization: `Bearer ${patientToken}` },
    });
    assert.equal(userRes.status, 403);

    const adminRes = await fetch(`${baseUrl}/api/v1/appointments/doctor/my`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(adminRes.status, 403);

    const unverifiedRes = await fetch(
      `${baseUrl}/api/v1/appointments/doctor/my`,
      { headers: { Authorization: `Bearer ${unverifiedDoctorToken}` } },
    );
    assert.equal(unverifiedRes.status, 403);

    // 2. Seed an appointment for otherDoctorId so we can verify cross-doctor isolation
    const otherDocAptId = new Types.ObjectId().toString();
    store.appointments.push({
      id: otherDocAptId,
      patientId: patientBId,
      doctorId: otherDoctorId,
      slotId: new Types.ObjectId().toString(),
      doctorName: "Dr. Other",
      doctorImage: null,
      doctorSpecialty: null,
      doctorDepartment: null,
      patientName: "Karim Uddin",
      date: "2027-02-10",
      startTime: "15:00",
      endTime: "15:30",
      consultationFee: 1000,
      mode: "IN_PERSON",
      status: "CONFIRMED",
      slotAvailable: null,
      expiresAt: null,
      cancelledAt: null,
      dismissedAt: null,
      medicalDetails: {
        patientPhone: "+8801800000000",
        reasonForVisit: "Private knee pain",
        symptomsDescription: "Swelling after stairs",
        symptomDuration: "1 week",
        medicalHistory: null,
        currentMedications: null,
        allergies: null,
        medicalReports: null,
      },
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });

    // 3. Verified doctorId retrieves only their own appointments with pagination & medicalDetails (no storagePath)
    const docListRes = await fetch(
      `${baseUrl}/api/v1/appointments/doctor/my?page=1&limit=5`,
      { headers: { Authorization: `Bearer ${verifiedDoctorToken}` } },
    );
    assert.equal(docListRes.status, 200);
    const docListBody = (await docListRes.json()) as {
      data: {
        appointments: DoctorAppointmentDto[];
        pagination: { page: number; limit: number; total: number; totalPages: number };
      };
    };
    assert.ok(docListBody.data.appointments.length >= 1);
    assert.equal(
      docListBody.data.appointments.every((a) => a.doctorId === doctorId),
      true,
    );
    assert.equal(
      docListBody.data.appointments.some((a) => a.id === otherDocAptId),
      false,
    );
    assert.equal(docListBody.data.pagination.page, 1);
    assert.equal(docListBody.data.pagination.limit, 5);

    const chestApt = docListBody.data.appointments.find(
      (a) => a.medicalDetails?.reasonForVisit === "Chest tightness",
    );
    assert.ok(chestApt);
    assert.equal(chestApt.patientEmail, `${patientAId}@carenest.test`);
    assert.equal(chestApt.medicalDetails?.allergies, "Penicillin");
    const firstFile = chestApt.medicalDetails?.medicalReports?.files[0] as
      | (DoctorAppointmentDto["medicalDetails"] extends infer _ ? Record<string, unknown> : never)
      | undefined;
    assert.ok(firstFile);
    assert.equal("storagePath" in firstFile, false);

    // 4. Other doctor only sees otherDocAptId and cannot see doctorId's appointments
    const otherDocListRes = await fetch(
      `${baseUrl}/api/v1/appointments/doctor/my`,
      { headers: { Authorization: `Bearer ${otherDoctorToken}` } },
    );
    assert.equal(otherDocListRes.status, 200);
    const otherDocListBody = (await otherDocListRes.json()) as {
      data: { appointments: DoctorAppointmentDto[] };
    };
    assert.equal(otherDocListBody.data.appointments.length, 1);
    assert.equal(otherDocListBody.data.appointments[0]?.id, otherDocAptId);
  });
});
