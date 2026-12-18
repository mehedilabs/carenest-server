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
import { OperatorApplicationModel } from "../src/models/operator-application.model.js";
import { SlotModel } from "../src/models/slot.model.js";
import { createSlotRoutes } from "../src/routes/slot.routes.js";
import {
  assertValidSlotSchedule,
  type CreateSlotInput,
  type SlotDto,
  type SlotService,
  type UpdateSlotInput,
} from "../src/services/slot.service.js";
import { AppError } from "../src/utils/app-error.js";
import { verifyBetterAuthJwt, type JwksResolver } from "../src/utils/jwt.js";

const TEST_ISSUER = "http://localhost:3000";
const TEST_AUDIENCE = "http://localhost:3000";

let server: http.Server;
let baseUrl: string;
let privateKey: CryptoKey;

const doctorAId = "6761b1e1f1a2b3c4d5e6a201";
const doctorBId = "6761b1e1f1a2b3c4d5e6a202";
const unapprovedOperatorId = "6761b1e1f1a2b3c4d5e6a203";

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

interface StoredSlot extends SlotDto {
  startMinutes: number;
  endMinutes: number;
}

function createInMemorySlotService(): {
  service: SlotService;
  slots: StoredSlot[];
} {
  const approvedProfiles = new Map<
    string,
    { doctorName: string; clinicAffiliation: string }
  >([
    [
      doctorAId,
      {
        doctorName: "Dr. Nusrat Jahan",
        clinicAffiliation: "CareNest Heart Center",
      },
    ],
    [
      doctorBId,
      {
        doctorName: "Dr. Tariq Mahmud",
        clinicAffiliation: "Dhaka Neuro Care",
      },
    ],
  ]);

  const slots: StoredSlot[] = [];
  const doctorLocks = new Map<string, Promise<void>>();

  async function withDoctorLock<T>(
    doctorId: string,
    fn: () => Promise<T>,
  ): Promise<T> {
    const previous = doctorLocks.get(doctorId) ?? Promise.resolve();
    let release!: () => void;
    const current = new Promise<void>((resolve) => {
      release = resolve;
    });
    doctorLocks.set(doctorId, previous.then(() => current));

    await previous;
    try {
      return await fn();
    } finally {
      release();
    }
  }

  function requireProfile(doctorId: string) {
    const profile = approvedProfiles.get(doctorId);
    if (!profile) {
      throw new AppError(
        "Forbidden: doctor application must be APPROVED to manage slots",
        403,
      );
    }
    return profile;
  }

  const service: SlotService = {
    async createSlot(doctorId: string, input: CreateSlotInput) {
      return withDoctorLock(doctorId, async () => {
        const profile = requireProfile(doctorId);
        const { startMinutes, endMinutes } = assertValidSlotSchedule(
          input.date,
          input.startTime,
          input.endTime,
        );

        // Simulate async I/O before check/insert to test concurrency serialization
        await new Promise((resolve) => setTimeout(resolve, 15));

        const overlapping = slots.find(
          (s) =>
            s.doctorId === doctorId &&
            s.date === input.date &&
            s.startMinutes < endMinutes &&
            s.endMinutes > startMinutes,
        );

        if (overlapping) {
          throw new AppError(
            "Slot overlaps with an existing consultation slot",
            409,
          );
        }

        const now = new Date().toISOString();
        const created: StoredSlot = {
          id: new Types.ObjectId().toString(),
          doctorId,
          doctorName: profile.doctorName,
          clinicAffiliation: profile.clinicAffiliation,
          date: input.date,
          startTime: input.startTime,
          endTime: input.endTime,
          startMinutes,
          endMinutes,
          consultationFee: input.consultationFee,
          mode: input.mode,
          isBooked: false,
          createdAt: now,
          updatedAt: now,
        };
        slots.push(created);

        const { startMinutes: _sm, endMinutes: _em, ...dto } = created;
        return dto;
      });
    },

    async listMySlots(doctorId: string) {
      requireProfile(doctorId);
      return slots
        .filter((s) => s.doctorId === doctorId)
        .map(({ startMinutes: _sm, endMinutes: _em, ...dto }) => dto);
    },

    async updateSlot(
      doctorId: string,
      slotId: string,
      input: UpdateSlotInput,
    ) {
      return withDoctorLock(doctorId, async () => {
        requireProfile(doctorId);
        const existing = slots.find((s) => s.id === slotId);
        if (!existing) {
          throw new AppError("Consultation slot not found", 404);
        }
        if (existing.doctorId !== doctorId) {
          throw new AppError(
            "Forbidden: you do not have permission to update this slot",
            403,
          );
        }
        if (existing.isBooked) {
          throw new AppError("Booked consultation slots cannot be modified", 409);
        }

        const nextDate = input.date ?? existing.date;
        const nextStartTime = input.startTime ?? existing.startTime;
        const nextEndTime = input.endTime ?? existing.endTime;
        const { startMinutes, endMinutes } = assertValidSlotSchedule(
          nextDate,
          nextStartTime,
          nextEndTime,
        );

        const overlapping = slots.find(
          (s) =>
            s.id !== slotId &&
            s.doctorId === doctorId &&
            s.date === nextDate &&
            s.startMinutes < endMinutes &&
            s.endMinutes > startMinutes,
        );
        if (overlapping) {
          throw new AppError(
            "Updated slot overlaps with an existing consultation slot",
            409,
          );
        }

        existing.date = nextDate;
        existing.startTime = nextStartTime;
        existing.endTime = nextEndTime;
        existing.startMinutes = startMinutes;
        existing.endMinutes = endMinutes;
        existing.consultationFee =
          input.consultationFee ?? existing.consultationFee;
        existing.mode = input.mode ?? existing.mode;
        existing.updatedAt = new Date().toISOString();

        const { startMinutes: _sm, endMinutes: _em, ...dto } = existing;
        return dto;
      });
    },

    async deleteSlot(doctorId: string, slotId: string) {
      requireProfile(doctorId);
      const idx = slots.findIndex((s) => s.id === slotId);
      if (idx === -1) {
        throw new AppError("Consultation slot not found", 404);
      }
      const existing = slots[idx]!;
      if (existing.doctorId !== doctorId) {
        throw new AppError(
          "Forbidden: you do not have permission to delete this slot",
          403,
        );
      }
      if (existing.isBooked) {
        throw new AppError(
          "Cannot delete a slot that already has a booking",
          409,
        );
      }
      slots.splice(idx, 1);
      return { id: slotId };
    },
  };

  return { service, slots };
}

async function signToken(
  role: "USER" | "OPERATOR" | "ADMIN",
  id: string,
  operatorVerified = true,
) {
  return new SignJWT({
    id,
    email: `${id}@carenest.test`,
    role,
    operatorVerified,
  })
    .setProtectedHeader({ alg: "EdDSA", kid: "slot-test-key" })
    .setSubject(id)
    .setIssuer(TEST_ISSUER)
    .setAudience(TEST_AUDIENCE)
    .setIssuedAt()
    .setExpirationTime("15m")
    .sign(privateKey);
}

let memoryStore: { service: SlotService; slots: StoredSlot[] };

before(async () => {
  const pair = await generateKeyPair("EdDSA");
  privateKey = pair.privateKey;
  const publicJwk = await exportJWK(pair.publicKey);
  publicJwk.kid = "slot-test-key";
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

  memoryStore = createInMemorySlotService();

  const app = express();
  app.use(express.json());
  app.use(
    "/api/v1/slots",
    createSlotRoutes({
      authMiddleware: requireAuth,
      service: memoryStore.service,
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

describe("Doctor consultation slot management endpoints", () => {
  const futureDate = getFutureDate(5);
  const futureDate2 = getFutureDate(6);
  let doctorASlot1Id = "";
  let doctorBSlotId = "";

  it("blocks unauthenticated, USER, ADMIN, unverified OPERATOR, and unapproved OPERATOR", async () => {
    const payload = {
      date: futureDate,
      startTime: "10:00",
      endTime: "10:30",
      consultationFee: 1200,
      mode: "ONLINE",
    };

    const unauthRes = await fetch(`${baseUrl}/api/v1/slots/my`);
    assert.equal(unauthRes.status, 401);

    const userToken = await signToken("USER", "patient-1", false);
    const userRes = await fetch(`${baseUrl}/api/v1/slots`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${userToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(payload),
    });
    assert.equal(userRes.status, 403);

    const adminToken = await signToken("ADMIN", "admin-1", false);
    const adminRes = await fetch(`${baseUrl}/api/v1/slots`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${adminToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(payload),
    });
    assert.equal(adminRes.status, 403);

    const unverifiedToken = await signToken("OPERATOR", doctorAId, false);
    const unverifiedRes = await fetch(`${baseUrl}/api/v1/slots`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${unverifiedToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(payload),
    });
    assert.equal(unverifiedRes.status, 403);

    const unapprovedToken = await signToken(
      "OPERATOR",
      unapprovedOperatorId,
      true,
    );
    const unapprovedRes = await fetch(`${baseUrl}/api/v1/slots`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${unapprovedToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(payload),
    });
    assert.equal(unapprovedRes.status, 403);
  });

  it("creates a slot and derives doctorId, doctorName, and clinicAffiliation from verified profile", async () => {
    const tokenA = await signToken("OPERATOR", doctorAId, true);

    const res = await fetch(`${baseUrl}/api/v1/slots`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${tokenA}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        date: futureDate,
        startTime: "10:00",
        endTime: "10:30",
        consultationFee: 1200,
        mode: "ONLINE",
      }),
    });
    assert.equal(res.status, 201);
    const body = (await res.json()) as {
      success: boolean;
      data: { slot: SlotDto };
    };
    assert.equal(body.success, true);
    assert.equal(body.data.slot.doctorId, doctorAId);
    assert.equal(body.data.slot.doctorName, "Dr. Nusrat Jahan");
    assert.equal(body.data.slot.clinicAffiliation, "CareNest Heart Center");
    assert.equal(body.data.slot.mode, "ONLINE");
    doctorASlot1Id = body.data.slot.id;
  });

  it("rejects missing/invalid fields, client-supplied doctor identity, past dates, invalid times, zero/negative fee, and unsupported mode", async () => {
    const tokenA = await signToken("OPERATOR", doctorAId, true);

    const invalidPayloads: Record<string, unknown>[] = [
      {},
      {
        date: futureDate,
        startTime: "10:00",
        endTime: "10:30",
        consultationFee: 1000,
        mode: "ONLINE",
        doctorId: doctorBId,
      },
      {
        date: futureDate,
        startTime: "10:00",
        endTime: "10:30",
        consultationFee: 1000,
        mode: "ONLINE",
        doctorName: "Fake Name",
      },
      {
        date: futureDate,
        startTime: "11:00",
        endTime: "10:30",
        consultationFee: 1000,
        mode: "ONLINE",
      },
      {
        date: futureDate,
        startTime: "11:00",
        endTime: "11:00",
        consultationFee: 1000,
        mode: "ONLINE",
      },
      {
        date: getPastDate(2),
        startTime: "11:00",
        endTime: "11:30",
        consultationFee: 1000,
        mode: "ONLINE",
      },
      {
        date: futureDate,
        startTime: "11:00",
        endTime: "11:30",
        consultationFee: 0,
        mode: "ONLINE",
      },
      {
        date: futureDate,
        startTime: "11:00",
        endTime: "11:30",
        consultationFee: -500,
        mode: "ONLINE",
      },
      {
        date: futureDate,
        startTime: "11:00",
        endTime: "11:30",
        consultationFee: 1000,
        mode: "PHONE",
      },
    ];

    for (const payload of invalidPayloads) {
      const res = await fetch(`${baseUrl}/api/v1/slots`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${tokenA}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(payload),
      });
      assert.equal(res.status, 400, `Expected 400 for ${JSON.stringify(payload)}`);
    }
  });

  it("rejects overlapping slots and prevents concurrent overlapping slot creation", async () => {
    const tokenA = await signToken("OPERATOR", doctorAId, true);

    // Partial overlap with existing 10:00 - 10:30
    const overlapRes = await fetch(`${baseUrl}/api/v1/slots`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${tokenA}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        date: futureDate,
        startTime: "10:15",
        endTime: "10:45",
        consultationFee: 1200,
        mode: "IN_PERSON",
      }),
    });
    assert.equal(overlapRes.status, 409);

    // Concurrent creation of overlapping slots on futureDate2
    const [res1, res2] = await Promise.all([
      fetch(`${baseUrl}/api/v1/slots`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${tokenA}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          date: futureDate2,
          startTime: "14:00",
          endTime: "14:30",
          consultationFee: 1200,
          mode: "ONLINE",
        }),
      }),
      fetch(`${baseUrl}/api/v1/slots`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${tokenA}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          date: futureDate2,
          startTime: "14:15",
          endTime: "14:45",
          consultationFee: 1200,
          mode: "ONLINE",
        }),
      }),
    ]);

    const statuses = [res1.status, res2.status].sort((a, b) => a - b);
    assert.deepEqual(statuses, [201, 409]);
  });

  it("enforces doctor ownership on list, update, and delete, and prevents overlap on update", async () => {
    const tokenA = await signToken("OPERATOR", doctorAId, true);
    const tokenB = await signToken("OPERATOR", doctorBId, true);

    // Doctor B creates their own slot at 10:00 - 10:30 (allowed because different doctor)
    const createBRes = await fetch(`${baseUrl}/api/v1/slots`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${tokenB}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        date: futureDate,
        startTime: "10:00",
        endTime: "10:30",
        consultationFee: 1500,
        mode: "IN_PERSON",
      }),
    });
    assert.equal(createBRes.status, 201);
    const createBBody = (await createBRes.json()) as {
      data: { slot: SlotDto };
    };
    doctorBSlotId = createBBody.data.slot.id;

    // List my slots returns only own slots
    const listBRes = await fetch(`${baseUrl}/api/v1/slots/my`, {
      headers: { Authorization: `Bearer ${tokenB}` },
    });
    assert.equal(listBRes.status, 200);
    const listBBody = (await listBRes.json()) as {
      data: { slots: SlotDto[] };
    };
    assert.equal(listBBody.data.slots.length, 1);
    assert.equal(listBBody.data.slots[0]?.doctorId, doctorBId);

    // Doctor B cannot update or delete Doctor A's slot
    const updateForbidden = await fetch(
      `${baseUrl}/api/v1/slots/${doctorASlot1Id}`,
      {
        method: "PATCH",
        headers: {
          Authorization: `Bearer ${tokenB}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ consultationFee: 2000 }),
      },
    );
    assert.equal(updateForbidden.status, 403);

    const deleteForbidden = await fetch(
      `${baseUrl}/api/v1/slots/${doctorASlot1Id}`,
      {
        method: "DELETE",
        headers: { Authorization: `Bearer ${tokenB}` },
      },
    );
    assert.equal(deleteForbidden.status, 403);

    // Doctor A creates a second non-overlapping slot on futureDate, then tries to edit it into overlap
    const secondARes = await fetch(`${baseUrl}/api/v1/slots`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${tokenA}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        date: futureDate,
        startTime: "12:00",
        endTime: "12:30",
        consultationFee: 1200,
        mode: "ONLINE",
      }),
    });
    assert.equal(secondARes.status, 201);
    const secondABody = (await secondARes.json()) as {
      data: { slot: SlotDto };
    };

    const editOverlapRes = await fetch(
      `${baseUrl}/api/v1/slots/${secondABody.data.slot.id}`,
      {
        method: "PATCH",
        headers: {
          Authorization: `Bearer ${tokenA}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ startTime: "10:15", endTime: "10:45" }),
      },
    );
    assert.equal(editOverlapRes.status, 409);

    // Valid update succeeds
    const validEditRes = await fetch(
      `${baseUrl}/api/v1/slots/${secondABody.data.slot.id}`,
      {
        method: "PATCH",
        headers: {
          Authorization: `Bearer ${tokenA}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ consultationFee: 1350, mode: "IN_PERSON" }),
      },
    );
    assert.equal(validEditRes.status, 200);
    const validEditBody = (await validEditRes.json()) as {
      data: { slot: SlotDto };
    };
    assert.equal(validEditBody.data.slot.consultationFee, 1350);
    assert.equal(validEditBody.data.slot.mode, "IN_PERSON");
  });

  it("preserves booked slots and allows deleting unbooked owned slots", async () => {
    const tokenB = await signToken("OPERATOR", doctorBId, true);

    // Mark Doctor B's slot as booked
    const target = memoryStore.slots.find((s) => s.id === doctorBSlotId);
    assert.ok(target);
    target.isBooked = true;

    const deleteBookedRes = await fetch(
      `${baseUrl}/api/v1/slots/${doctorBSlotId}`,
      {
        method: "DELETE",
        headers: { Authorization: `Bearer ${tokenB}` },
      },
    );
    assert.equal(deleteBookedRes.status, 409);

    // Unbooked slot can be deleted
    target.isBooked = false;
    const deleteOkRes = await fetch(
      `${baseUrl}/api/v1/slots/${doctorBSlotId}`,
      {
        method: "DELETE",
        headers: { Authorization: `Bearer ${tokenB}` },
      },
    );
    assert.equal(deleteOkRes.status, 200);
  });

  it("defines lastSlotMutationAt on OperatorApplication schema and slot indexes", () => {
    const mutationPath = OperatorApplicationModel.schema.path(
      "lastSlotMutationAt",
    );
    assert.ok(
      mutationPath,
      "OperatorApplicationModel schema must explicitly define lastSlotMutationAt so strict mode does not strip it",
    );

    const indexes = SlotModel.schema.indexes();
    const hasOverlapIndex = indexes.some(
      ([fields]) =>
        fields.doctorId === 1 &&
        fields.date === 1 &&
        fields.startMinutes === 1,
    );
    const hasUniqueIndex = indexes.some(
      ([fields, options]) =>
        fields.doctorId === 1 &&
        fields.date === 1 &&
        fields.startTime === 1 &&
        fields.endTime === 1 &&
        options?.unique === true,
    );

    assert.equal(hasOverlapIndex, true);
    assert.equal(hasUniqueIndex, true);
  });
});
