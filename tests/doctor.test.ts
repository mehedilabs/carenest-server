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
  buildPublicDoctors,
  type DoctorQueryOptions,
  type PaginationMeta,
  type PublicDoctorDto,
} from "../src/services/doctor.service.js";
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

function getMixedFixture() {
  const users = [
    {
      _id: approvedCardioDhakaId,
      name: "Dr. Nusrat Jahan",
      email: "nusrat.private@carenest.test",
      phone: "+8801711000101",
      passwordHash: "secret-hash",
      image: "https://example.com/nusrat.jpg",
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
  ];

  return { applications, users };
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
        return buildPublicDoctors(applications, users, query);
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
});
