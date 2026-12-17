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
  type PublicDoctorDto,
} from "../src/services/doctor.service.js";
import type { UserRole } from "../src/types/auth.js";

let server: http.Server;
let baseUrl: string;
let currentScenario: "mixed" | "empty" = "mixed";

const approvedDoctorId = new Types.ObjectId("6761b1e1f1a2b3c4d5e6a101");
const pendingDoctorId = new Types.ObjectId("6761b1e1f1a2b3c4d5e6a102");
const rejectedDoctorId = new Types.ObjectId("6761b1e1f1a2b3c4d5e6a103");
const unverifiedApprovedId = new Types.ObjectId("6761b1e1f1a2b3c4d5e6a104");
const wrongRoleUserId = new Types.ObjectId("6761b1e1f1a2b3c4d5e6a105");
const wrongRoleAdminId = new Types.ObjectId("6761b1e1f1a2b3c4d5e6a106");

function getMixedFixture() {
  const users = [
    {
      _id: approvedDoctorId,
      name: "Dr. Nusrat Jahan",
      email: "nusrat.private@carenest.test",
      phone: "+8801711000101",
      passwordHash: "secret-hash",
      image: "https://example.com/nusrat.jpg",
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
      userId: approvedDoctorId,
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
      userId: pendingDoctorId,
      status: "PENDING" as OperatorApplicationStatus,
      department: "Neurology",
      specialtyTitle: "Consultant Neurologist",
      clinicAffiliation: "Dhaka Neuro Clinic",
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
      async listApprovedDoctors() {
        if (currentScenario === "empty") {
          return buildPublicDoctors([], []);
        }

        const { applications, users } = getMixedFixture();
        return buildPublicDoctors(applications, users);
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

describe("Public GET /api/v1/doctors endpoint", () => {
  it("returns only approved verified OPERATOR doctors and excludes pending, rejected, unverified, and wrong-role users", async () => {
    currentScenario = "mixed";
    const res = await fetch(`${baseUrl}/api/v1/doctors`);
    assert.equal(res.status, 200);

    const body = (await res.json()) as {
      success: boolean;
      message: string;
      data: { doctors: PublicDoctorDto[] };
    };
    assert.equal(body.success, true);
    assert.equal(body.data.doctors.length, 1);

    const doctor = body.data.doctors[0]!;
    assert.equal(doctor.id, approvedDoctorId.toString());
    assert.equal(doctor.name, "Dr. Nusrat Jahan");
    assert.equal(doctor.image, "https://example.com/nusrat.jpg");
    assert.equal(doctor.department, "Cardiology");
    assert.equal(
      doctor.specialtyTitle,
      "MBBS, FCPS — Senior Consultant Cardiologist",
    );
    assert.equal(doctor.clinicAffiliation, "CareNest Heart Center");
    assert.equal(doctor.city, "Dhaka");
    assert.equal(doctor.consultationFee, 1200);
    assert.equal(doctor.verified, true);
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

    const body = (await res.json()) as {
      success: boolean;
      data: { doctors: PublicDoctorDto[] };
    };
    assert.equal(body.success, true);
    assert.deepEqual(body.data.doctors, []);
  });
});
