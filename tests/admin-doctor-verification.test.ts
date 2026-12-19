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
import { createRequireAuth } from "../src/middlewares/auth.js";
import errorHandler from "../src/middlewares/error-handler.js";
import notFound from "../src/middlewares/not-found.js";
import type { OperatorApplicationStatus } from "../src/models/operator-application.model.js";
import { createAdminRoutes } from "../src/routes/admin.routes.js";
import type {
  AdminAppointmentsQuery,
  AdminDashboardService,
  AdminManagedAppointmentDto,
} from "../src/services/admin-dashboard.service.js";
import type {
  AdminDoctorVerificationService,
  DoctorApplicationDto,
} from "../src/services/admin-doctor-verification.service.js";
import { AppError } from "../src/utils/app-error.js";
import { verifyBetterAuthJwt, type JwksResolver } from "../src/utils/jwt.js";

const TEST_ISSUER = "http://localhost:3000";
const TEST_AUDIENCE = "http://localhost:3000";

let server: http.Server;
let baseUrl: string;
let privateKey: CryptoKey;
let receivedAppointmentsQuery: AdminAppointmentsQuery | undefined;

function createAppointmentsDashboardService(): AdminDashboardService {
  const unused = async (): Promise<never> => {
    throw new Error("Unexpected admin dashboard service call in test");
  };

  const appointment: AdminManagedAppointmentDto = {
    id: "6761b1e1f1a2b3c4d5e6a101",
    patientId: "6761b1e1f1a2b3c4d5e6a201",
    doctorId: "6761b1e1f1a2b3c4d5e6a301",
    patientName: "Amina Rahman",
    doctorName: "Dr. Imran Chowdhury",
    date: "2026-12-20",
    startTime: "10:00",
    endTime: "10:30",
    mode: "ONLINE",
    status: "CONFIRMED",
    attendanceStatus: "NOT_MARKED",
    consultationFee: 1200,
    payment: {
      id: "6761b1e1f1a2b3c4d5e6a401",
      amount: 1200,
      currency: "BDT",
      status: "PAID",
      refundStatus: "NONE",
      transactionRef: "CN-TXN-1001",
      stripePaymentIntentId: "pi_test_1001",
      stripeCheckoutSessionId: "cs_test_1001",
      paidAt: "2026-12-16T10:05:00.000Z",
      refundedAt: null,
      paymentMethod: "Stripe Checkout",
    },
    createdAt: "2026-12-16T10:00:00.000Z",
    updatedAt: "2026-12-16T10:05:00.000Z",
  };

  return {
    getOverview: unused,
    listUsers: unused,
    updateUserRole: unused,
    setDoctorVerification: unused,
    setUserSuspension: unused,
    listTransactions: unused,
    listAppointments: async (query = {}) => {
      receivedAppointmentsQuery = query;
      return {
        appointments: [appointment],
        pagination: {
          page: query.page ?? 1,
          limit: query.limit ?? 20,
          total: 1,
          totalPages: 1,
        },
      };
    },
  } as unknown as AdminDashboardService;
}

function createSeedApplications(): DoctorApplicationDto[] {
  return [
    {
      id: "6761b1e1f1a2b3c4d5e6f001",
      userId: "6761b1e1f1a2b3c4d5e6a001",
      status: "PENDING",
      department: "Cardiology",
      specialtyTitle: "Senior Consultant Cardiologist",
      bmdcLicenseNumber: "A-49201",
      consultationFee: 1200,
      clinicAffiliation: "CareNest Heart Center",
      city: "Dhaka",
      licenseDocumentUrl: "https://example.com/license-1.pdf",
      reviewedBy: null,
      reviewedAt: null,
      rejectionReason: null,
      createdAt: "2026-12-16T10:00:00.000Z",
      updatedAt: "2026-12-16T10:00:00.000Z",
      applicant: {
        id: "6761b1e1f1a2b3c4d5e6a001",
        name: "Dr. Imran Chowdhury",
        email: "imran@carenest.test",
        phone: "+8801711000001",
        image: null,
        role: "OPERATOR",
        operatorVerified: false,
      },
    },
    {
      id: "6761b1e1f1a2b3c4d5e6f002",
      userId: "6761b1e1f1a2b3c4d5e6a002",
      status: "PENDING",
      department: "Pediatrics",
      specialtyTitle: "Pediatric Specialist",
      bmdcLicenseNumber: "A-51084",
      consultationFee: 900,
      clinicAffiliation: "Dhaka Children Clinic",
      city: "Dhaka",
      licenseDocumentUrl: "https://example.com/license-2.pdf",
      reviewedBy: null,
      reviewedAt: null,
      rejectionReason: null,
      createdAt: "2026-12-15T10:00:00.000Z",
      updatedAt: "2026-12-15T10:00:00.000Z",
      applicant: {
        id: "6761b1e1f1a2b3c4d5e6a002",
        name: "Dr. Tasnim Akter",
        email: "tasnim@carenest.test",
        phone: "+8801711000002",
        image: null,
        role: "OPERATOR",
        operatorVerified: false,
      },
    },
  ];
}

function createInMemoryVerificationService(): AdminDoctorVerificationService {
  const store = createSeedApplications();

  return {
    async listDoctorApplications(status?: OperatorApplicationStatus) {
      return status ? store.filter((item) => item.status === status) : [...store];
    },

    async approveDoctorApplication(applicationId: string, adminUserId: string) {
      const appItem = store.find((item) => item.id === applicationId);
      if (!appItem) {
        throw new AppError("Doctor application not found", 404);
      }
      if (appItem.status !== "PENDING") {
        throw new AppError(
          `Application cannot be approved because it is already ${appItem.status}`,
          409,
        );
      }
      appItem.status = "APPROVED";
      appItem.reviewedBy = adminUserId;
      appItem.reviewedAt = new Date().toISOString();
      appItem.rejectionReason = null;
      appItem.updatedAt = appItem.reviewedAt;
      if (appItem.applicant) {
        appItem.applicant.operatorVerified = true;
      }
      return { ...appItem };
    },

    async rejectDoctorApplication(
      applicationId: string,
      adminUserId: string,
      reason?: string,
    ) {
      const appItem = store.find((item) => item.id === applicationId);
      if (!appItem) {
        throw new AppError("Doctor application not found", 404);
      }
      if (appItem.status !== "PENDING") {
        throw new AppError(
          `Application cannot be rejected because it is already ${appItem.status}`,
          409,
        );
      }
      appItem.status = "REJECTED";
      appItem.reviewedBy = adminUserId;
      appItem.reviewedAt = new Date().toISOString();
      appItem.rejectionReason = reason?.trim() || null;
      appItem.updatedAt = appItem.reviewedAt;
      if (appItem.applicant) {
        appItem.applicant.operatorVerified = false;
      }
      return { ...appItem };
    },
  };
}

async function signToken(role: "USER" | "OPERATOR" | "ADMIN", id = "user-1") {
  return new SignJWT({
    id,
    email: `${role.toLowerCase()}@carenest.test`,
    role,
    operatorVerified: false,
  })
    .setProtectedHeader({ alg: "EdDSA", kid: "admin-test-key" })
    .setSubject(id)
    .setIssuer(TEST_ISSUER)
    .setAudience(TEST_AUDIENCE)
    .setIssuedAt()
    .setExpirationTime("15m")
    .sign(privateKey);
}

before(async () => {
  const pair = await generateKeyPair("EdDSA");
  privateKey = pair.privateKey;
  const publicJwk = await exportJWK(pair.publicKey);
  publicJwk.kid = "admin-test-key";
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

  const app = express();
  app.use(express.json());
  app.use(
    "/api/v1/admin",
    createAdminRoutes({
      authMiddleware: requireAuth,
      service: createInMemoryVerificationService(),
      dashboardService: createAppointmentsDashboardService(),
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

describe("Admin doctor verification endpoints", () => {
  it("blocks unauthenticated and non-ADMIN users with 401/403", async () => {
    const unauthRes = await fetch(`${baseUrl}/api/v1/admin/doctor-applications`);
    assert.equal(unauthRes.status, 401);

    const userToken = await signToken("USER", "patient-1");
    const userRes = await fetch(`${baseUrl}/api/v1/admin/doctor-applications`, {
      headers: { Authorization: `Bearer ${userToken}` },
    });
    assert.equal(userRes.status, 403);

    const operatorToken = await signToken("OPERATOR", "doc-1");
    const opApproveRes = await fetch(
      `${baseUrl}/api/v1/admin/doctor-applications/6761b1e1f1a2b3c4d5e6f001/approve`,
      {
        method: "PATCH",
        headers: { Authorization: `Bearer ${operatorToken}` },
      },
    );
    assert.equal(opApproveRes.status, 403);
  });

  it("allows ADMIN to list applications and validates status filter", async () => {
    const adminToken = await signToken("ADMIN", "6761b1e1f1a2b3c4d5e69999");

    const listRes = await fetch(
      `${baseUrl}/api/v1/admin/doctor-applications?status=PENDING`,
      {
        headers: { Authorization: `Bearer ${adminToken}` },
      },
    );
    assert.equal(listRes.status, 200);
    const body = (await listRes.json()) as {
      success: boolean;
      data: { applications: DoctorApplicationDto[] };
    };
    assert.equal(body.success, true);
    assert.equal(body.data.applications.length, 2);

    const badFilterRes = await fetch(
      `${baseUrl}/api/v1/admin/doctor-applications?status=UNKNOWN`,
      {
        headers: { Authorization: `Bearer ${adminToken}` },
      },
    );
    assert.equal(badFilterRes.status, 400);
  });

  it("approves a PENDING application, sets operatorVerified=true, and prevents duplicate processing", async () => {
    const adminToken = await signToken("ADMIN", "6761b1e1f1a2b3c4d5e69999");

    const approveRes = await fetch(
      `${baseUrl}/api/v1/admin/doctor-applications/6761b1e1f1a2b3c4d5e6f001/approve`,
      {
        method: "PATCH",
        headers: { Authorization: `Bearer ${adminToken}` },
      },
    );
    assert.equal(approveRes.status, 200);
    const approveBody = (await approveRes.json()) as {
      data: { application: DoctorApplicationDto };
    };
    assert.equal(approveBody.data.application.status, "APPROVED");
    assert.equal(approveBody.data.application.applicant?.role, "OPERATOR");
    assert.equal(
      approveBody.data.application.applicant?.operatorVerified,
      true,
    );

    const duplicateRes = await fetch(
      `${baseUrl}/api/v1/admin/doctor-applications/6761b1e1f1a2b3c4d5e6f001/approve`,
      {
        method: "PATCH",
        headers: { Authorization: `Bearer ${adminToken}` },
      },
    );
    assert.equal(duplicateRes.status, 409);

    const rejectAfterApproveRes = await fetch(
      `${baseUrl}/api/v1/admin/doctor-applications/6761b1e1f1a2b3c4d5e6f001/reject`,
      {
        method: "PATCH",
        headers: {
          Authorization: `Bearer ${adminToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ reason: "Too late" }),
      },
    );
    assert.equal(rejectAfterApproveRes.status, 409);
  });

  it("rejects a PENDING application, keeps operatorVerified=false, and validates reason/not-found", async () => {
    const adminToken = await signToken("ADMIN", "6761b1e1f1a2b3c4d5e69999");

    const badBodyRes = await fetch(
      `${baseUrl}/api/v1/admin/doctor-applications/6761b1e1f1a2b3c4d5e6f002/reject`,
      {
        method: "PATCH",
        headers: {
          Authorization: `Bearer ${adminToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ reason: "x".repeat(501) }),
      },
    );
    assert.equal(badBodyRes.status, 400);

    const rejectRes = await fetch(
      `${baseUrl}/api/v1/admin/doctor-applications/6761b1e1f1a2b3c4d5e6f002/reject`,
      {
        method: "PATCH",
        headers: {
          Authorization: `Bearer ${adminToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ reason: "License document unreadable" }),
      },
    );
    assert.equal(rejectRes.status, 200);
    const rejectBody = (await rejectRes.json()) as {
      data: { application: DoctorApplicationDto };
    };
    assert.equal(rejectBody.data.application.status, "REJECTED");
    assert.equal(
      rejectBody.data.application.rejectionReason,
      "License document unreadable",
    );
    assert.equal(
      rejectBody.data.application.applicant?.operatorVerified,
      false,
    );

    const notFoundRes = await fetch(
      `${baseUrl}/api/v1/admin/doctor-applications/6761b1e1f1a2b3c4d5e6ffff/approve`,
      {
        method: "PATCH",
        headers: { Authorization: `Bearer ${adminToken}` },
      },
    );
    assert.equal(notFoundRes.status, 404);
  });
});

describe("Admin appointments endpoint", () => {
  it("blocks unauthenticated and non-ADMIN requests", async () => {
    const unauthRes = await fetch(`${baseUrl}/api/v1/admin/appointments`);
    assert.equal(unauthRes.status, 401);

    const userToken = await signToken("USER", "patient-1");
    const userRes = await fetch(`${baseUrl}/api/v1/admin/appointments`, {
      headers: { Authorization: `Bearer ${userToken}` },
    });
    assert.equal(userRes.status, 403);
  });

  it("accepts ADMIN filters and pagination, returns payment details, and rejects invalid status", async () => {
    const adminToken = await signToken("ADMIN", "6761b1e1f1a2b3c4d5e69999");
    receivedAppointmentsQuery = undefined;

    const listRes = await fetch(
      `${baseUrl}/api/v1/admin/appointments?status=CONFIRMED&search=Amina&page=2&limit=5`,
      {
        headers: { Authorization: `Bearer ${adminToken}` },
      },
    );
    assert.equal(listRes.status, 200);
    assert.deepEqual(receivedAppointmentsQuery, {
      search: "Amina",
      status: "CONFIRMED",
      page: 2,
      limit: 5,
    });

    const body = (await listRes.json()) as {
      success: boolean;
      data: {
        appointments: AdminManagedAppointmentDto[];
        pagination: { page: number; limit: number; total: number };
      };
    };
    assert.equal(body.success, true);
    assert.equal(body.data.appointments.length, 1);
    assert.equal(body.data.appointments[0]?.patientName, "Amina Rahman");
    assert.equal(body.data.appointments[0]?.payment?.status, "PAID");
    assert.equal(body.data.appointments[0]?.payment?.transactionRef, "CN-TXN-1001");
    assert.equal(body.data.pagination.page, 2);
    assert.equal(body.data.pagination.limit, 5);

    const badStatusRes = await fetch(
      `${baseUrl}/api/v1/admin/appointments?status=UNKNOWN`,
      {
        headers: { Authorization: `Bearer ${adminToken}` },
      },
    );
    assert.equal(badStatusRes.status, 400);
  });
});
