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
import type {
  AppointmentDto,
  AppointmentService,
} from "../src/services/appointment.service.js";
import { getTodayDateString } from "../src/services/slot.service.js";
import { AppError } from "../src/utils/app-error.js";
import { verifyBetterAuthJwt, type JwksResolver } from "../src/utils/jwt.js";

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
        consultationFee: 1200,
        mode: "ONLINE",
        isBooked: false,
        doctorApproved: true,
      },
    ],
  ]);

  const appointments: AppointmentDto[] = [];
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

  const service: AppointmentService = {
    async bookAppointment(patientId: string, slotId: string) {
      if (!Types.ObjectId.isValid(slotId)) {
        throw new AppError("Invalid slot ID", 400);
      }

      return withSlotLock(slotId, async () => {
        const patientName = patients.get(patientId);
        if (!patientName) {
          throw new AppError(
            "Forbidden: only registered patient accounts can book appointments",
            403,
          );
        }

        await new Promise((resolve) => setTimeout(resolve, 15));

        const slot = slots.get(slotId);
        if (!slot) {
          throw new AppError("Consultation slot not found", 404);
        }
        if (slot.isBooked) {
          throw new AppError("Consultation slot is already booked", 409);
        }
        if (slot.date < getTodayDateString()) {
          throw new AppError(
            "Consultation slot is in the past and cannot be booked",
            409,
          );
        }
        if (!slot.doctorApproved) {
          throw new AppError(
            "Doctor is not verified or approved for booking",
            409,
          );
        }

        slot.isBooked = true;
        const now = new Date().toISOString();
        const created: AppointmentDto = {
          id: new Types.ObjectId().toString(),
          patientId,
          doctorId: slot.doctorId,
          slotId: slot.id,
          doctorName: slot.doctorName,
          patientName,
          date: slot.date,
          startTime: slot.startTime,
          endTime: slot.endTime,
          consultationFee: slot.consultationFee,
          mode: slot.mode,
          status: "PENDING",
          cancelledAt: null,
          createdAt: now,
          updatedAt: now,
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
        );
      }
      return appointments.filter((a) => a.patientId === patientId);
    },

    async cancelAppointment(patientId: string, appointmentId: string) {
      if (!Types.ObjectId.isValid(appointmentId)) {
        throw new AppError("Invalid appointment ID", 400);
      }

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
        throw new AppError("Appointment is already cancelled", 409);
      }
      if (existing.status !== "PENDING") {
        throw new AppError(
          `Only pending appointments can be cancelled (current status: ${existing.status})`,
          409,
        );
      }

      existing.status = "CANCELLED";
      existing.cancelledAt = new Date().toISOString();
      existing.updatedAt = existing.cancelledAt;

      const slot = slots.get(existing.slotId);
      if (slot) {
        slot.isBooked = false;
      }

      return { ...existing };
    },
  };

  return { service, slots, appointments };
}

async function signToken(role: "USER" | "OPERATOR" | "ADMIN", id: string) {
  return new SignJWT({
    id,
    email: `${id}@carenest.test`,
    role,
    operatorVerified: role === "OPERATOR",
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
  app.use(express.json());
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

describe("Patient appointment booking endpoints", () => {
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

  it("books an available slot, derives all details from DB, and reserves the slot", async () => {
    const tokenA = await signToken("USER", patientAId);

    const res = await fetch(`${baseUrl}/api/v1/appointments`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${tokenA}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ slotId: availableSlotId }),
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
    assert.equal(apt.status, "PENDING");
    assert.equal(store.slots.get(availableSlotId)?.isBooked, true);
    patientAAppointmentId = apt.id;
  });

  it("rejects invalid payloads, missing/unavailable slots, unapproved doctors, and past slots", async () => {
    const tokenA = await signToken("USER", patientAId);

    // Client-supplied fee/patientId rejected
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

    const invalidIdRes = await fetch(`${baseUrl}/api/v1/appointments`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${tokenA}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ slotId: "not-an-object-id" }),
    });
    assert.equal(invalidIdRes.status, 400);

    const notFoundRes = await fetch(`${baseUrl}/api/v1/appointments`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${tokenA}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ slotId: new Types.ObjectId().toString() }),
    });
    assert.equal(notFoundRes.status, 404);

    // Duplicate booking on already booked slot -> 409
    const duplicateRes = await fetch(`${baseUrl}/api/v1/appointments`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${tokenA}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ slotId: availableSlotId }),
    });
    assert.equal(duplicateRes.status, 409);

    const unapprovedRes = await fetch(`${baseUrl}/api/v1/appointments`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${tokenA}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ slotId: unapprovedDoctorSlotId }),
    });
    assert.equal(unapprovedRes.status, 409);

    const pastRes = await fetch(`${baseUrl}/api/v1/appointments`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${tokenA}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ slotId: pastSlotId }),
    });
    assert.equal(pastRes.status, 409);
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
        body: JSON.stringify({ slotId: concurrentSlotId }),
      }),
      fetch(`${baseUrl}/api/v1/appointments`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${tokenB}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ slotId: concurrentSlotId }),
      }),
    ]);

    const statuses = [resA.status, resB.status].sort((a, b) => a - b);
    assert.deepEqual(statuses, [201, 409]);
    assert.equal(store.slots.get(concurrentSlotId)?.isBooked, true);
  });

  it("enforces patient ownership on list and cancel, releases slot, and blocks duplicate/non-pending cancellation", async () => {
    const tokenA = await signToken("USER", patientAId);
    const tokenB = await signToken("USER", patientBId);

    // Patient A sees their appointments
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

    // Patient B cannot cancel Patient A's appointment
    const cancelForbidden = await fetch(
      `${baseUrl}/api/v1/appointments/${patientAAppointmentId}/cancel`,
      {
        method: "PATCH",
        headers: { Authorization: `Bearer ${tokenB}` },
      },
    );
    assert.equal(cancelForbidden.status, 403);

    // Patient A cancels PENDING appointment -> CANCELLED + slot released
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

    // Duplicate cancellation -> 409
    const duplicateCancel = await fetch(
      `${baseUrl}/api/v1/appointments/${patientAAppointmentId}/cancel`,
      {
        method: "PATCH",
        headers: { Authorization: `Bearer ${tokenA}` },
      },
    );
    assert.equal(duplicateCancel.status, 409);

    // Released slot can be booked again
    const rebookRes = await fetch(`${baseUrl}/api/v1/appointments`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${tokenB}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ slotId: availableSlotId }),
    });
    assert.equal(rebookRes.status, 201);
  });

  it("defines partial unique index on AppointmentModel.slotId for active appointments", () => {
    const indexes = AppointmentModel.schema.indexes();
    const hasActiveSlotUnique = indexes.some(
      ([fields, options]) =>
        fields.slotId === 1 &&
        options?.unique === true &&
        Boolean(options?.partialFilterExpression),
    );
    assert.equal(hasActiveSlotUnique, true);
  });
});
