import assert from "node:assert/strict";
import http from "node:http";
import { after, before, describe, it } from "node:test";
import express from "express";
import { Types } from "mongoose";
import errorHandler from "../src/middlewares/error-handler.js";
import notFound from "../src/middlewares/not-found.js";
import type { OperatorApplicationStatus } from "../src/models/operator-application.model.js";
import { createDoctorRoutes } from "../src/routes/doctor.routes.js";
import {
  buildPublicDoctorSlots,
  buildPublicDoctors,
  getCurrentDhakaDateTime,
  type DoctorQueryOptions,
  type DoctorRatingSummary,
  type PaginationMeta,
  type PublicDoctorDto,
  type PublicSlotDto,
} from "../src/services/doctor.service.js";
import type { SlotMode } from "../src/models/slot.model.js";
import { AppError } from "../src/utils/app-error.js";
import type { UserRole } from "../src/types/auth.js";

let server: http.Server;
let baseUrl: string;
let currentScenario: "mixed" | "empty" = "mixed";

const approvedCardioDhakaId = new Types.ObjectId("6761b1e1f1a2b3c4d5e6a101");
const approvedNeuroDhakaId = new Types.ObjectId("6761b1e1f1a2b3c4d5e6a107");
const approvedCardioSylhetId = new Types.ObjectId("6761b1e1f1a2b3c4d5e6a108");
const pendingDoctorId = new Types.ObjectId("6761b1e1f1a2b3c4d5e6a102");
const rejectedDoctorId = new Types.ObjectId("6761b1e1f1a2b3c4d5e6a103");
const unverifiedApprovedId = new Types.ObjectId("6761b1e1f1a2b3c4d5e6a104");
const wrongRoleUserId = new Types.ObjectId("6761b1e1f1a2b3c4d5e6a105");
const wrongRoleAdminId = new Types.ObjectId("6761b1e1f1a2b3c4d5e6a106");
const suspendedDoctorId = new Types.ObjectId("6761b1e1f1a2b3c4d5e6a109");

function getRatingsFixture() {
  return {
    [approvedCardioDhakaId.toString()]: {
      averageRating: 4.8,
      reviewCount: 25,
    },
    [approvedNeuroDhakaId.toString()]: {
      averageRating: 4.5,
      reviewCount: 10,
    },
    [approvedCardioSylhetId.toString()]: {
      averageRating: 4.9,
      reviewCount: 40,
    },
    [suspendedDoctorId.toString()]: {
      averageRating: 5,
      reviewCount: 100,
    },
  };
}

function getMixedFixture() {
  const users = [
    {
      _id: approvedCardioDhakaId,
      name: "Dr. Nusrat Jahan",
      email: "nusrat.private@carenest.test",
      phone: "+8801711000101",
      passwordHash: "secret-hash",
      image: "https://example.com/nusrat.jpg",
      bio: "Experienced cardiology specialist focused on patient-centered care.",
      role: "OPERATOR" as UserRole,
      operatorVerified: true,
    },
    {
      _id: approvedNeuroDhakaId,
      name: "Dr. Tariq Mahmud",
      email: "tariq.private@carenest.test",
      phone: "+8801711000107",
      image: null,
      role: "OPERATOR" as UserRole,
      operatorVerified: true,
    },
    {
      _id: approvedCardioSylhetId,
      name: "Dr. Farhana Kabir",
      email: "farhana.private@carenest.test",
      image: null,
      role: "OPERATOR" as UserRole,
      operatorVerified: true,
    },
    {
      _id: pendingDoctorId,
      name: "Dr. Pending",
      email: "pending@carenest.test",
      image: null,
      role: "OPERATOR" as UserRole,
      operatorVerified: false,
    },
    {
      _id: rejectedDoctorId,
      name: "Dr. Rejected",
      email: "rejected@carenest.test",
      image: null,
      role: "OPERATOR" as UserRole,
      operatorVerified: false,
    },
    {
      _id: unverifiedApprovedId,
      name: "Dr. Unverified",
      email: "unverified@carenest.test",
      image: null,
      role: "OPERATOR" as UserRole,
      operatorVerified: false,
    },
    {
      _id: wrongRoleUserId,
      name: "Patient User",
      email: "patient@carenest.test",
      image: null,
      role: "USER" as UserRole,
      operatorVerified: true,
    },
    {
      _id: wrongRoleAdminId,
      name: "Admin User",
      email: "admin@carenest.test",
      image: null,
      role: "ADMIN" as UserRole,
      operatorVerified: true,
    },
    {
      _id: suspendedDoctorId,
      name: "Dr. Suspended",
      email: "suspended@carenest.test",
      image: null,
      role: "OPERATOR" as UserRole,
      operatorVerified: true,
      suspended: true,
    },
  ];

  const applications = [
    {
      userId: approvedCardioDhakaId,
      status: "APPROVED" as OperatorApplicationStatus,
      department: "Cardiology",
      specialtyTitle: "MBBS, FCPS — Senior Consultant Cardiologist",
      clinicAffiliation: "CareNest Heart Center",
      city: "Dhaka",
      consultationFee: 1200,
      bmdcLicenseNumber: "A-38712",
      licenseDocumentUrl: "https://example.com/private-license.pdf",
      reviewedBy: new Types.ObjectId(),
      rejectionReason: null,
    },
    {
      userId: approvedNeuroDhakaId,
      status: "APPROVED" as OperatorApplicationStatus,
      department: "Neurology",
      specialtyTitle: "MBBS, MD — Interventional Neurologist",
      clinicAffiliation: "Dhaka Neuro Care",
      city: "Dhaka",
      consultationFee: 1500,
    },
    {
      userId: approvedCardioSylhetId,
      status: "APPROVED" as OperatorApplicationStatus,
      department: "Cardiology",
      specialtyTitle: "MBBS, D-Card — Clinical Cardiologist",
      clinicAffiliation: "Sylhet Heart Institute",
      city: "Sylhet",
      consultationFee: 1000,
    },
    {
      userId: pendingDoctorId,
      status: "PENDING" as OperatorApplicationStatus,
      department: "Cardiology",
      specialtyTitle: "Consultant Cardiologist",
      clinicAffiliation: "Dhaka Pending Clinic",
      city: "Dhaka",
      consultationFee: 1500,
    },
    {
      userId: rejectedDoctorId,
      status: "REJECTED" as OperatorApplicationStatus,
      department: "Dermatology",
      specialtyTitle: "Dermatologist",
      clinicAffiliation: "Skin Care BD",
      city: "Sylhet",
      consultationFee: 900,
      rejectionReason: "Expired license",
    },
    {
      userId: unverifiedApprovedId,
      status: "APPROVED" as OperatorApplicationStatus,
      department: "Pediatrics",
      specialtyTitle: "Pediatrician",
      clinicAffiliation: "Children Clinic",
      city: "Chattogram",
      consultationFee: 800,
    },
    {
      userId: wrongRoleUserId,
      status: "APPROVED" as OperatorApplicationStatus,
      department: "General Medicine",
      specialtyTitle: "General Physician",
      clinicAffiliation: "City Clinic",
      city: "Dhaka",
      consultationFee: 500,
    },
    {
      userId: wrongRoleAdminId,
      status: "APPROVED" as OperatorApplicationStatus,
      department: "Orthopedics",
      specialtyTitle: "Orthopedic Surgeon",
      clinicAffiliation: "Ortho Center",
      city: "Dhaka",
      consultationFee: 1100,
    },
    {
      userId: suspendedDoctorId,
      status: "APPROVED" as OperatorApplicationStatus,
      department: "Cardiology",
      specialtyTitle: "Consultant Cardiologist",
      clinicAffiliation: "Suspended Clinic",
      city: "Dhaka",
      consultationFee: 700,
    },
  ];

  return { applications, users };
}

function getFutureDate(daysAhead: number): string {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() + daysAhead);
  return date.toISOString().slice(0, 10);
}

function getPastDate(daysAgo: number): string {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() - daysAgo);
  return date.toISOString().slice(0, 10);
}

before(async () => {
  const app = express();
  app.use(
    "/api/v1/doctors",
    createDoctorRoutes({
      async listApprovedDoctors(query?: DoctorQueryOptions) {
        if (currentScenario === "empty") {
          return buildPublicDoctors([], [], query);
        }

        const { applications, users } = getMixedFixture();
        return buildPublicDoctors(
          applications,
          users,
          query,
          getRatingsFixture(),
        );
      },

      async listAvailableSlots(doctorId: string) {
        if (!Types.ObjectId.isValid(doctorId)) {
          throw new AppError("Invalid doctor ID", 400);
        }

        const { applications, users } = getMixedFixture();
        const user =
          users.find((u) => u._id.toString() === doctorId) ?? null;
        const application =
          applications.find((a) => a.userId.toString() === doctorId) ?? null;

        const slots =
          currentScenario === "empty"
            ? []
            : [
                {
                  _id: new Types.ObjectId("6761b1e1f1a2b3c4d5e6d101"),
                  doctorId: approvedCardioDhakaId,
                  doctorName: "Dr. Nusrat Jahan",
                  clinicAffiliation: "CareNest Heart Center",
                  date: getFutureDate(6),
                  startTime: "14:00",
                  endTime: "14:30",
                  startMinutes: 840,
                  consultationFee: 1200,
                  mode: "IN_PERSON" as SlotMode,
                  isBooked: false,
                },
                {
                  _id: new Types.ObjectId("6761b1e1f1a2b3c4d5e6d102"),
                  doctorId: approvedCardioDhakaId,
                  doctorName: "Dr. Nusrat Jahan",
                  clinicAffiliation: "CareNest Heart Center",
                  date: getFutureDate(5),
                  startTime: "10:00",
                  endTime: "10:30",
                  startMinutes: 600,
                  consultationFee: 1200,
                  mode: "ONLINE" as SlotMode,
                  isBooked: false,
                },
                {
                  _id: new Types.ObjectId("6761b1e1f1a2b3c4d5e6d103"),
                  doctorId: approvedCardioDhakaId,
                  doctorName: "Dr. Nusrat Jahan",
                  clinicAffiliation: "CareNest Heart Center",
                  date: getFutureDate(5),
                  startTime: "11:00",
                  endTime: "11:30",
                  startMinutes: 660,
                  consultationFee: 1200,
                  mode: "ONLINE" as SlotMode,
                  isBooked: true,
                },
                {
                  _id: new Types.ObjectId("6761b1e1f1a2b3c4d5e6d104"),
                  doctorId: approvedCardioDhakaId,
                  doctorName: "Dr. Nusrat Jahan",
                  clinicAffiliation: "CareNest Heart Center",
                  date: getPastDate(2),
                  startTime: "09:00",
                  endTime: "09:30",
                  startMinutes: 540,
                  consultationFee: 1200,
                  mode: "ONLINE" as SlotMode,
                  isBooked: false,
                },
                {
                  _id: new Types.ObjectId("6761b1e1f1a2b3c4d5e6d105"),
                  doctorId: unverifiedApprovedId,
                  doctorName: "Dr. Unverified",
                  clinicAffiliation: "Children Clinic",
                  date: getFutureDate(5),
                  startTime: "10:00",
                  endTime: "10:30",
                  startMinutes: 600,
                  consultationFee: 800,
                  mode: "ONLINE" as SlotMode,
                  isBooked: false,
                },
              ];

        return buildPublicDoctorSlots(slots, user, application);
      },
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

interface DoctorsApiResponse {
  success: boolean;
  message: string;
  data: {
    doctors: PublicDoctorDto[];
    pagination: PaginationMeta;
  };
}

describe("Public GET /api/v1/doctors endpoint", () => {
  it("returns only approved verified OPERATOR doctors with pagination metadata", async () => {
    currentScenario = "mixed";
    const res = await fetch(`${baseUrl}/api/v1/doctors`);
    assert.equal(res.status, 200);

    const body = (await res.json()) as DoctorsApiResponse;
    assert.equal(body.success, true);
    assert.equal(body.data.doctors.length, 3);
    assert.deepEqual(body.data.pagination, {
      page: 1,
      limit: 12,
      total: 3,
      totalPages: 1,
    });

    const ids = new Set(body.data.doctors.map((d) => d.id));
    assert.equal(ids.has(approvedCardioDhakaId.toString()), true);
    assert.equal(ids.has(approvedNeuroDhakaId.toString()), true);
    assert.equal(ids.has(approvedCardioSylhetId.toString()), true);
    assert.equal(ids.has(pendingDoctorId.toString()), false);
    assert.equal(ids.has(rejectedDoctorId.toString()), false);
    assert.equal(ids.has(unverifiedApprovedId.toString()), false);
    assert.equal(ids.has(wrongRoleUserId.toString()), false);
    assert.equal(ids.has(wrongRoleAdminId.toString()), false);
    assert.equal(ids.has(suspendedDoctorId.toString()), false);

    const cardioDoctor = body.data.doctors.find(
      (doctor) => doctor.id === approvedCardioDhakaId.toString(),
    );
    assert.equal(
      cardioDoctor?.bio,
      "Experienced cardiology specialist focused on patient-centered care.",
    );
  });

  it("supports searching by doctor name and specialty title", async () => {
    currentScenario = "mixed";

    const nameRes = await fetch(`${baseUrl}/api/v1/doctors?search=nusrat`);
    assert.equal(nameRes.status, 200);
    const nameBody = (await nameRes.json()) as DoctorsApiResponse;
    assert.equal(nameBody.data.doctors.length, 1);
    assert.equal(nameBody.data.doctors[0]?.name, "Dr. Nusrat Jahan");

    const specialtyRes = await fetch(
      `${baseUrl}/api/v1/doctors?search=Interventional`,
    );
    assert.equal(specialtyRes.status, 200);
    const specialtyBody = (await specialtyRes.json()) as DoctorsApiResponse;
    assert.equal(specialtyBody.data.doctors.length, 1);
    assert.equal(specialtyBody.data.doctors[0]?.name, "Dr. Tariq Mahmud");
  });

  it("supports department and city filters individually and combined with search", async () => {
    currentScenario = "mixed";

    const deptRes = await fetch(
      `${baseUrl}/api/v1/doctors?department=Cardiology`,
    );
    assert.equal(deptRes.status, 200);
    const deptBody = (await deptRes.json()) as DoctorsApiResponse;
    assert.equal(deptBody.data.doctors.length, 2);

    const cityRes = await fetch(`${baseUrl}/api/v1/doctors?city=Dhaka`);
    assert.equal(cityRes.status, 200);
    const cityBody = (await cityRes.json()) as DoctorsApiResponse;
    assert.equal(cityBody.data.doctors.length, 2);

    const combinedRes = await fetch(
      `${baseUrl}/api/v1/doctors?department=cardiology&city=sylhet&search=farhana`,
    );
    assert.equal(combinedRes.status, 200);
    const combinedBody = (await combinedRes.json()) as DoctorsApiResponse;
    assert.equal(combinedBody.data.doctors.length, 1);
    assert.equal(combinedBody.data.doctors[0]?.name, "Dr. Farhana Kabir");
    assert.equal(combinedBody.data.pagination.total, 1);
  });

  it("supports minimum and maximum fee filters individually and with compound filters", async () => {
    currentScenario = "mixed";

    const minFeeRes = await fetch(`${baseUrl}/api/v1/doctors?minFee=1100`);
    assert.equal(minFeeRes.status, 200);
    const minFeeBody = (await minFeeRes.json()) as DoctorsApiResponse;
    assert.deepEqual(
      minFeeBody.data.doctors.map((doctor) => doctor.consultationFee),
      [1200, 1500],
    );

    const maxFeeRes = await fetch(`${baseUrl}/api/v1/doctors?maxFee=1100`);
    assert.equal(maxFeeRes.status, 200);
    const maxFeeBody = (await maxFeeRes.json()) as DoctorsApiResponse;
    assert.deepEqual(
      maxFeeBody.data.doctors.map((doctor) => doctor.consultationFee),
      [1000],
    );

    const compoundRes = await fetch(
      `${baseUrl}/api/v1/doctors?minFee=1000&maxFee=1200&department=cardiology&city=dhaka&search=nusrat`,
    );
    assert.equal(compoundRes.status, 200);
    const compoundBody = (await compoundRes.json()) as DoctorsApiResponse;
    assert.equal(compoundBody.data.doctors.length, 1);
    assert.equal(compoundBody.data.doctors[0]?.name, "Dr. Nusrat Jahan");
    assert.equal(compoundBody.data.doctors[0]?.consultationFee, 1200);
    assert.deepEqual(compoundBody.data.pagination, {
      page: 1,
      limit: 12,
      total: 1,
      totalPages: 1,
    });

    const paginatedRes = await fetch(
      `${baseUrl}/api/v1/doctors?minFee=1000&maxFee=1500&limit=1&page=2`,
    );
    assert.equal(paginatedRes.status, 200);
    const paginatedBody = (await paginatedRes.json()) as DoctorsApiResponse;
    assert.equal(paginatedBody.data.doctors.length, 1);
    assert.deepEqual(paginatedBody.data.pagination, {
      page: 2,
      limit: 1,
      total: 3,
      totalPages: 3,
    });
  });

  it("sorts by consultation fee and patient rating in both directions", async () => {
    currentScenario = "mixed";

    const feeAscRes = await fetch(
      `${baseUrl}/api/v1/doctors?sortBy=fee&sortOrder=asc`,
    );
    assert.equal(feeAscRes.status, 200);
    const feeAscBody = (await feeAscRes.json()) as DoctorsApiResponse;
    assert.deepEqual(
      feeAscBody.data.doctors.map((doctor) => doctor.consultationFee),
      [1000, 1200, 1500],
    );

    const feeDefaultRes = await fetch(`${baseUrl}/api/v1/doctors?sortBy=fee`);
    assert.equal(feeDefaultRes.status, 200);
    const feeDefaultBody = (await feeDefaultRes.json()) as DoctorsApiResponse;
    assert.deepEqual(
      feeDefaultBody.data.doctors.map((doctor) => doctor.consultationFee),
      [1000, 1200, 1500],
    );

    const feeDescRes = await fetch(
      `${baseUrl}/api/v1/doctors?sortBy=fee&sortOrder=desc`,
    );
    assert.equal(feeDescRes.status, 200);
    const feeDescBody = (await feeDescRes.json()) as DoctorsApiResponse;
    assert.deepEqual(
      feeDescBody.data.doctors.map((doctor) => doctor.consultationFee),
      [1500, 1200, 1000],
    );

    const ratingDescRes = await fetch(
      `${baseUrl}/api/v1/doctors?sortBy=rating&sortOrder=desc`,
    );
    assert.equal(ratingDescRes.status, 200);
    const ratingDescBody =
      (await ratingDescRes.json()) as DoctorsApiResponse;
    assert.deepEqual(
      ratingDescBody.data.doctors.map((doctor) => doctor.averageRating),
      [4.9, 4.8, 4.5],
    );
    assert.equal(ratingDescBody.data.doctors[0]?.reviewCount, 40);

    const ratingAscRes = await fetch(
      `${baseUrl}/api/v1/doctors?sortBy=rating&sortOrder=asc`,
    );
    assert.equal(ratingAscRes.status, 200);
    const ratingAscBody = (await ratingAscRes.json()) as DoctorsApiResponse;
    assert.deepEqual(
      ratingAscBody.data.doctors.map((doctor) => doctor.averageRating),
      [4.5, 4.8, 4.9],
    );
  });

  it("paginates results and handles page boundaries", async () => {
    currentScenario = "mixed";

    const page1Res = await fetch(`${baseUrl}/api/v1/doctors?page=1&limit=2`);
    assert.equal(page1Res.status, 200);
    const page1Body = (await page1Res.json()) as DoctorsApiResponse;
    assert.equal(page1Body.data.doctors.length, 2);
    assert.deepEqual(page1Body.data.pagination, {
      page: 1,
      limit: 2,
      total: 3,
      totalPages: 2,
    });

    const page2Res = await fetch(`${baseUrl}/api/v1/doctors?page=2&limit=2`);
    assert.equal(page2Res.status, 200);
    const page2Body = (await page2Res.json()) as DoctorsApiResponse;
    assert.equal(page2Body.data.doctors.length, 1);
    assert.deepEqual(page2Body.data.pagination, {
      page: 2,
      limit: 2,
      total: 3,
      totalPages: 2,
    });

    const page3Res = await fetch(`${baseUrl}/api/v1/doctors?page=3&limit=2`);
    assert.equal(page3Res.status, 200);
    const page3Body = (await page3Res.json()) as DoctorsApiResponse;
    assert.equal(page3Body.data.doctors.length, 0);
    assert.deepEqual(page3Body.data.pagination, {
      page: 3,
      limit: 2,
      total: 3,
      totalPages: 2,
    });
  });

  it("rejects invalid query parameters with 400", async () => {
    currentScenario = "mixed";

    const invalidUrls = [
      `${baseUrl}/api/v1/doctors?page=0`,
      `${baseUrl}/api/v1/doctors?page=-1`,
      `${baseUrl}/api/v1/doctors?page=abc`,
      `${baseUrl}/api/v1/doctors?limit=0`,
      `${baseUrl}/api/v1/doctors?limit=51`,
      `${baseUrl}/api/v1/doctors?search=${"a".repeat(101)}`,
      `${baseUrl}/api/v1/doctors?minFee=-1`,
      `${baseUrl}/api/v1/doctors?maxFee=-1`,
      `${baseUrl}/api/v1/doctors?minFee=abc`,
      `${baseUrl}/api/v1/doctors?maxFee=NaN`,
      `${baseUrl}/api/v1/doctors?minFee=1500&maxFee=1000`,
      `${baseUrl}/api/v1/doctors?sortBy=name`,
      `${baseUrl}/api/v1/doctors?sortOrder=sideways`,
    ];

    for (const url of invalidUrls) {
      const res = await fetch(url);
      assert.equal(res.status, 400, `Expected 400 for ${url}`);
      const body = (await res.json()) as {
        success: boolean;
        errors?: unknown[];
      };
      assert.equal(body.success, false);
      assert.ok(Array.isArray(body.errors) && body.errors.length > 0);
    }
  });

  it("never exposes private or internal fields in the response", async () => {
    currentScenario = "mixed";
    const res = await fetch(`${baseUrl}/api/v1/doctors`);
    assert.equal(res.status, 200);

    const body = (await res.json()) as {
      data: { doctors: Record<string, unknown>[] };
    };
    const doctor = body.data.doctors[0]!;
    const forbiddenKeys = [
      "email",
      "phone",
      "password",
      "passwordHash",
      "reviewedBy",
      "reviewedAt",
      "rejectionReason",
      "bmdcLicenseNumber",
      "licenseDocumentUrl",
      "role",
      "operatorVerified",
      "status",
    ];

    for (const key of forbiddenKeys) {
      assert.equal(key in doctor, false, `Unexpected private field: ${key}`);
    }
  });

  it("handles empty results cleanly", async () => {
    currentScenario = "empty";
    const res = await fetch(`${baseUrl}/api/v1/doctors`);
    assert.equal(res.status, 200);

    const body = (await res.json()) as DoctorsApiResponse;
    assert.equal(body.success, true);
    assert.deepEqual(body.data.doctors, []);
    assert.deepEqual(body.data.pagination, {
      page: 1,
      limit: 12,
      total: 0,
      totalPages: 0,
    });
  });

  it("returns sorted future slots for an approved verified doctor, including booked status and excluding past slots", async () => {
    currentScenario = "mixed";
    const res = await fetch(
      `${baseUrl}/api/v1/doctors/${approvedCardioDhakaId.toString()}/slots`,
    );
    assert.equal(res.status, 200);

    const body = (await res.json()) as {
      success: boolean;
      data: { slots: PublicSlotDto[] };
    };
    assert.equal(body.success, true);
    assert.equal(body.data.slots.length, 3);

    // Sorted ascending by date and startTime
    assert.equal(body.data.slots[0]?.id, "6761b1e1f1a2b3c4d5e6d102");
    assert.equal(body.data.slots[1]?.id, "6761b1e1f1a2b3c4d5e6d103");
    assert.equal(body.data.slots[2]?.id, "6761b1e1f1a2b3c4d5e6d101");
    assert.equal(body.data.slots[0]?.doctorName, "Dr. Nusrat Jahan");
    assert.equal(body.data.slots[0]?.clinicAffiliation, "CareNest Heart Center");
    assert.equal(body.data.slots[0]?.isBooked, false);
    assert.equal(body.data.slots[1]?.isBooked, true);
  });

  it("returns empty slots for unapproved/unverified doctors or empty results, and 400 for invalid doctorId", async () => {
    currentScenario = "mixed";

    const unverifiedRes = await fetch(
      `${baseUrl}/api/v1/doctors/${unverifiedApprovedId.toString()}/slots`,
    );
    assert.equal(unverifiedRes.status, 200);
    const unverifiedBody = (await unverifiedRes.json()) as {
      data: { slots: PublicSlotDto[] };
    };
    assert.deepEqual(unverifiedBody.data.slots, []);

    const pendingRes = await fetch(
      `${baseUrl}/api/v1/doctors/${pendingDoctorId.toString()}/slots`,
    );
    assert.equal(pendingRes.status, 200);
    const pendingBody = (await pendingRes.json()) as {
      data: { slots: PublicSlotDto[] };
    };
    assert.deepEqual(pendingBody.data.slots, []);

    const suspendedRes = await fetch(
      `${baseUrl}/api/v1/doctors/${suspendedDoctorId.toString()}/slots`,
    );
    assert.equal(suspendedRes.status, 200);
    const suspendedBody = (await suspendedRes.json()) as {
      data: { slots: PublicSlotDto[] };
    };
    assert.deepEqual(suspendedBody.data.slots, []);

    const invalidRes = await fetch(
      `${baseUrl}/api/v1/doctors/not-a-valid-id/slots`,
    );
    assert.equal(invalidRes.status, 400);

    currentScenario = "empty";
    const emptyRes = await fetch(
      `${baseUrl}/api/v1/doctors/${approvedCardioDhakaId.toString()}/slots`,
    );
    assert.equal(emptyRes.status, 200);
    const emptyBody = (await emptyRes.json()) as {
      data: { slots: PublicSlotDto[] };
    };
    assert.deepEqual(emptyBody.data.slots, []);
  });

  it("excludes already-passed slots today and includes future slots today and on future dates using Asia/Dhaka time", () => {
    const { applications, users } = getMixedFixture();
    const doctor = users.find(
      (u) => u._id.toString() === approvedCardioDhakaId.toString(),
    )!;
    const application = applications.find(
      (a) => a.userId.toString() === approvedCardioDhakaId.toString(),
    )!;

    // 2026-12-18T06:00:00Z == 2026-12-18 12:00 (720 minutes) in Asia/Dhaka (UTC+6)
    const dhakaNoon = getCurrentDhakaDateTime(
      new Date("2026-12-18T06:00:00.000Z"),
    );
    assert.deepEqual(dhakaNoon, { date: "2026-12-18", minutes: 720 });

    const todayPassedId = new Types.ObjectId("6761b1e1f1a2b3c4d5e6e101");
    const todayExactId = new Types.ObjectId("6761b1e1f1a2b3c4d5e6e102");
    const todayFutureId = new Types.ObjectId("6761b1e1f1a2b3c4d5e6e103");
    const tomorrowSlotId = new Types.ObjectId("6761b1e1f1a2b3c4d5e6e104");

    const result = buildPublicDoctorSlots(
      [
        {
          _id: todayPassedId,
          doctorId: approvedCardioDhakaId,
          doctorName: doctor.name,
          clinicAffiliation: application.clinicAffiliation,
          date: "2026-12-18",
          startTime: "11:30",
          endTime: "12:00",
          startMinutes: 690,
          consultationFee: 1200,
          mode: "ONLINE",
          isBooked: false,
        },
        {
          _id: todayExactId,
          doctorId: approvedCardioDhakaId,
          doctorName: doctor.name,
          clinicAffiliation: application.clinicAffiliation,
          date: "2026-12-18",
          startTime: "12:00",
          endTime: "12:30",
          startMinutes: 720,
          consultationFee: 1200,
          mode: "ONLINE",
          isBooked: false,
        },
        {
          _id: todayFutureId,
          doctorId: approvedCardioDhakaId,
          doctorName: doctor.name,
          clinicAffiliation: application.clinicAffiliation,
          date: "2026-12-18",
          startTime: "14:00",
          endTime: "14:30",
          startMinutes: 840,
          consultationFee: 1200,
          mode: "ONLINE",
          isBooked: false,
        },
        {
          _id: tomorrowSlotId,
          doctorId: approvedCardioDhakaId,
          doctorName: doctor.name,
          clinicAffiliation: application.clinicAffiliation,
          date: "2026-12-19",
          startTime: "08:00",
          endTime: "08:30",
          startMinutes: 480,
          consultationFee: 1200,
          mode: "IN_PERSON",
          isBooked: false,
        },
      ],
      doctor,
      application,
      dhakaNoon,
    );

    assert.equal(result.length, 2);
    assert.equal(result[0]?.id, todayFutureId.toString());
    assert.equal(result[1]?.id, tomorrowSlotId.toString());
  });
});

describe("Public doctor rating sort order", () => {
  it("orders rated doctors first, then higher ratings, then newest createdAt, with unrated doctors last", () => {
    const seeds: {
      id: Types.ObjectId;
      name: string;
      createdAt: string;
      rating?: DoctorRatingSummary;
    }[] = [
      {
        id: new Types.ObjectId("6761b1e1f1a2b3c4d5e6b001"),
        name: "Dr. Highest Rated",
        createdAt: "2024-01-01T00:00:00.000Z",
        rating: { averageRating: 4.8, reviewCount: 1 },
      },
      {
        id: new Types.ObjectId("6761b1e1f1a2b3c4d5e6b002"),
        name: "Dr. Newer Tie",
        createdAt: "2026-01-01T00:00:00.000Z",
        rating: { averageRating: 4.5, reviewCount: 1 },
      },
      {
        id: new Types.ObjectId("6761b1e1f1a2b3c4d5e6b003"),
        name: "Dr. Older Tie",
        createdAt: "2025-01-01T00:00:00.000Z",
        rating: { averageRating: 4.5, reviewCount: 9 },
      },
      {
        id: new Types.ObjectId("6761b1e1f1a2b3c4d5e6b004"),
        name: "Dr. Newer Unrated",
        createdAt: "2026-06-01T00:00:00.000Z",
      },
      {
        id: new Types.ObjectId("6761b1e1f1a2b3c4d5e6b005"),
        name: "Dr. Older Unrated",
        createdAt: "2025-06-01T00:00:00.000Z",
      },
    ];

    const users = seeds.map((seed) => ({
      _id: seed.id,
      name: seed.name,
      image: null,
      role: "OPERATOR" as UserRole,
      operatorVerified: true,
    }));
    const applications = seeds.map((seed) => ({
      userId: seed.id,
      status: "APPROVED" as OperatorApplicationStatus,
      department: "Cardiology",
      specialtyTitle: "Cardiologist",
      clinicAffiliation: "CareNest Clinic",
      city: "Dhaka",
      consultationFee: 1000,
      createdAt: new Date(seed.createdAt),
    }));
    const ratings = Object.fromEntries(
      seeds
        .filter((seed) => seed.rating)
        .map((seed) => [seed.id.toString(), seed.rating!]),
    );

    const descending = buildPublicDoctors(
      applications,
      users,
      {
        sortBy: "rating",
        sortOrder: "desc",
      },
      ratings,
    );
    assert.deepEqual(
      descending.doctors.map((doctor) => doctor.name),
      [
        "Dr. Highest Rated",
        "Dr. Newer Tie",
        "Dr. Older Tie",
        "Dr. Newer Unrated",
        "Dr. Older Unrated",
      ],
    );
    assert.equal(descending.doctors[0]?.createdAt, seeds[0]?.createdAt);

    const ascending = buildPublicDoctors(
      applications,
      users,
      {
        sortBy: "rating",
        sortOrder: "asc",
      },
      ratings,
    );
    assert.deepEqual(
      ascending.doctors.map((doctor) => doctor.name),
      [
        "Dr. Newer Tie",
        "Dr. Older Tie",
        "Dr. Highest Rated",
        "Dr. Newer Unrated",
        "Dr. Older Unrated",
      ],
    );
  });
});
