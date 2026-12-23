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
import {
  createRequireAuth,
  requireRole,
  requireVerifiedOperator,
} from "../src/middlewares/auth.js";
import { UserModel } from "../src/models/user.model.js";
import { sendSuccess } from "../src/utils/api-response.js";
import { verifyBetterAuthJwt, type JwksResolver } from "../src/utils/jwt.js";

const TEST_ISSUER = "http://localhost:3000";
const TEST_AUDIENCE = "http://localhost:3000";

let server: http.Server;
let baseUrl: string;
let privateKey: CryptoKey;
let otherPrivateKey: CryptoKey;
let mainPublicJwk: Awaited<ReturnType<typeof exportJWK>>;

interface TokenClaims {
  id: string;
  email: string;
  name?: string;
  role: string;
  operatorVerified: boolean;
}

async function signTestToken(
  claims: TokenClaims,
  options: {
    key?: CryptoKey;
    issuer?: string;
    audience?: string;
    expiresIn?: string | number;
  } = {},
): Promise<string> {
  const jwt = new SignJWT({ ...claims })
    .setProtectedHeader({ alg: "EdDSA", kid: "test-key-1" })
    .setSubject(claims.id)
    .setIssuer(options.issuer ?? TEST_ISSUER)
    .setAudience(options.audience ?? TEST_AUDIENCE)
    .setIssuedAt();

  if (typeof options.expiresIn === "number") {
    jwt.setExpirationTime(options.expiresIn);
  } else {
    jwt.setExpirationTime(options.expiresIn ?? "15m");
  }

  return jwt.sign(options.key ?? privateKey);
}

before(async () => {
  const mainPair = await generateKeyPair("EdDSA");
  const otherPair = await generateKeyPair("EdDSA");
  privateKey = mainPair.privateKey;
  otherPrivateKey = otherPair.privateKey;

  const publicJwk = await exportJWK(mainPair.publicKey);
  publicJwk.kid = "test-key-1";
  publicJwk.alg = "EdDSA";
  publicJwk.use = "sig";
  mainPublicJwk = publicJwk;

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

  app.get("/test/auth", requireAuth, (req, res) => {
    sendSuccess(res, "Authenticated", { user: req.user });
  });

  app.post(
    "/test/patient",
    requireAuth,
    requireRole("USER"),
    (req, res) => {
      sendSuccess(res, "Patient access granted", { user: req.user });
    },
  );

  app.get(
    "/test/operator",
    requireAuth,
    requireRole("OPERATOR"),
    (req, res) => {
      sendSuccess(res, "Operator access granted", { user: req.user });
    },
  );

  app.get(
    "/test/operator-verified",
    requireAuth,
    requireRole("OPERATOR"),
    requireVerifiedOperator,
    (req, res) => {
      sendSuccess(res, "Verified operator access granted", { user: req.user });
    },
  );

  app.get(
    "/test/admin",
    requireAuth,
    requireRole("ADMIN"),
    (req, res) => {
      sendSuccess(res, "Admin access granted", { user: req.user });
    },
  );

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

describe("JWT verification and role authorization middleware", () => {
  it("rejects missing Authorization header with 401", async () => {
    const res = await fetch(`${baseUrl}/test/auth`);
    assert.equal(res.status, 401);
    const body = (await res.json()) as { success: boolean };
    assert.equal(body.success, false);
  });

  it("rejects malformed or invalid tokens with 401", async () => {
    const malformedRes = await fetch(`${baseUrl}/test/auth`, {
      headers: { Authorization: "Basic dGVzdDp0ZXN0" },
    });
    assert.equal(malformedRes.status, 401);

    const garbageRes = await fetch(`${baseUrl}/test/auth`, {
      headers: { Authorization: "Bearer not-a-jwt" },
    });
    assert.equal(garbageRes.status, 401);

    const wrongKeyToken = await signTestToken(
      {
        id: "user-1",
        email: "patient@carenest.test",
        role: "USER",
        operatorVerified: false,
      },
      { key: otherPrivateKey },
    );
    const wrongKeyRes = await fetch(`${baseUrl}/test/auth`, {
      headers: { Authorization: `Bearer ${wrongKeyToken}` },
    });
    assert.equal(wrongKeyRes.status, 401);
  });

  it("rejects expired tokens with 401", async () => {
    const expiredToken = await signTestToken(
      {
        id: "user-1",
        email: "patient@carenest.test",
        role: "USER",
        operatorVerified: false,
      },
      { expiresIn: Math.floor(Date.now() / 1000) - 60 },
    );

    const res = await fetch(`${baseUrl}/test/auth`, {
      headers: { Authorization: `Bearer ${expiredToken}` },
    });
    assert.equal(res.status, 401);
  });

  it("rejects tokens with wrong issuer or audience with 401", async () => {
    const badIssuer = await signTestToken(
      {
        id: "user-1",
        email: "patient@carenest.test",
        role: "USER",
        operatorVerified: false,
      },
      { issuer: "https://evil.example.com" },
    );
    const badIssRes = await fetch(`${baseUrl}/test/auth`, {
      headers: { Authorization: `Bearer ${badIssuer}` },
    });
    assert.equal(badIssRes.status, 401);

    const badAudience = await signTestToken(
      {
        id: "user-1",
        email: "patient@carenest.test",
        role: "USER",
        operatorVerified: false,
      },
      { audience: "https://other.example.com" },
    );
    const badAudRes = await fetch(`${baseUrl}/test/auth`, {
      headers: { Authorization: `Bearer ${badAudience}` },
    });
    assert.equal(badAudRes.status, 401);
  });

  it("allows valid USER token on USER route and rejects wrong-role access with 403", async () => {
    const token = await signTestToken({
      id: "patient-1",
      email: "patient@carenest.test",
      name: "Amina Rahman",
      role: "USER",
      operatorVerified: false,
    });

    const okRes = await fetch(`${baseUrl}/test/patient`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ role: "ADMIN" }),
    });
    assert.equal(okRes.status, 200);
    const okBody = (await okRes.json()) as {
      data: { user: { id: string; role: string; email: string } };
    };
    assert.equal(okBody.data.user.id, "patient-1");
    assert.equal(okBody.data.user.role, "USER");

    const operatorRes = await fetch(`${baseUrl}/test/operator?role=OPERATOR`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(operatorRes.status, 403);

    const adminRes = await fetch(`${baseUrl}/test/admin`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(adminRes.status, 403);
  });

  it("allows unverified OPERATOR token on operator role route, blocks verified-only route", async () => {
    const unverifiedToken = await signTestToken({
      id: "doc-1",
      email: "doctor@carenest.test",
      name: "Dr. Tariq Hasan",
      role: "OPERATOR",
      operatorVerified: false,
    });

    const roleRes = await fetch(`${baseUrl}/test/operator`, {
      headers: { Authorization: `Bearer ${unverifiedToken}` },
    });
    assert.equal(roleRes.status, 200);

    const verifiedOnlyRes = await fetch(`${baseUrl}/test/operator-verified`, {
      headers: { Authorization: `Bearer ${unverifiedToken}` },
    });
    assert.equal(verifiedOnlyRes.status, 403);

    const adminRes = await fetch(`${baseUrl}/test/admin`, {
      headers: { Authorization: `Bearer ${unverifiedToken}` },
    });
    assert.equal(adminRes.status, 403);
  });

  it("allows verified OPERATOR token on verified-operator route", async () => {
    const verifiedToken = await signTestToken({
      id: "doc-2",
      email: "verified.doc@carenest.test",
      name: "Dr. Nusrat Jahan",
      role: "OPERATOR",
      operatorVerified: true,
    });

    const res = await fetch(`${baseUrl}/test/operator-verified`, {
      headers: { Authorization: `Bearer ${verifiedToken}` },
    });
    assert.equal(res.status, 200);
  });

  it("allows valid ADMIN token on ADMIN route and rejects non-ADMIN routes with 403", async () => {
    const adminToken = await signTestToken({
      id: "admin-1",
      email: "admin@carenest.test",
      name: "CareNest Admin",
      role: "ADMIN",
      operatorVerified: false,
    });

    const adminRes = await fetch(`${baseUrl}/test/admin`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(adminRes.status, 200);

    const patientRes = await fetch(`${baseUrl}/test/patient`, {
      method: "POST",
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(patientRes.status, 403);
  });
});

describe("Read-only Demo Admin enforcement", () => {
  let demoServer: http.Server;
  let demoBaseUrl: string;

  const dbUsers = new Map<
    string,
    { role: "USER" | "OPERATOR" | "ADMIN"; operatorVerified: boolean; isDemoAdmin: boolean }
  >([
    ["demo-admin-1", { role: "ADMIN", operatorVerified: false, isDemoAdmin: true }],
    ["main-admin-1", { role: "ADMIN", operatorVerified: false, isDemoAdmin: false }],
    ["patient-1", { role: "USER", operatorVerified: false, isDemoAdmin: false }],
    ["doctor-1", { role: "OPERATOR", operatorVerified: true, isDemoAdmin: false }],
  ]);

  before(async () => {
    const localJwks = createLocalJWKSet({ keys: [mainPublicJwk] });

    const requireDemoAwareAuth = createRequireAuth(async (token) => {
      const verified = await verifyBetterAuthJwt(token, {
        jwks: localJwks as unknown as JwksResolver,
        issuer: TEST_ISSUER,
        audience: TEST_AUDIENCE,
      });
      const dbUser = dbUsers.get(verified.id);
      return {
        ...verified,
        role: dbUser?.role ?? verified.role,
        operatorVerified: dbUser?.operatorVerified ?? verified.operatorVerified,
        isDemoAdmin: dbUser?.role === "ADMIN" && Boolean(dbUser.isDemoAdmin),
      };
    });

    const app = express();
    app.use(express.json());
    app.use("/api/v1", requireDemoAwareAuth);
    app.get("/api/v1/admin/overview", requireRole("ADMIN"), (_req, res) => {
      sendSuccess(res, "Admin overview ok");
    });
    app.post("/api/v1/admin/action", requireRole("ADMIN"), (_req, res) => {
      sendSuccess(res, "Admin POST ok");
    });
    app.put("/api/v1/admin/action", requireRole("ADMIN"), (_req, res) => {
      sendSuccess(res, "Admin PUT ok");
    });
    app.patch("/api/v1/admin/action", requireRole("ADMIN"), (_req, res) => {
      sendSuccess(res, "Admin PATCH ok");
    });
    app.delete("/api/v1/admin/action", requireRole("ADMIN"), (_req, res) => {
      sendSuccess(res, "Admin DELETE ok");
    });
    app.post("/api/v1/patient/action", requireRole("USER"), (_req, res) => {
      sendSuccess(res, "Patient POST ok");
    });
    app.patch("/api/v1/doctor/action", requireRole("OPERATOR"), (_req, res) => {
      sendSuccess(res, "Doctor PATCH ok");
    });

    await new Promise<void>((resolve) => {
      demoServer = app.listen(0, () => {
        const addr = demoServer.address();
        if (addr && typeof addr === "object") {
          demoBaseUrl = `http://127.0.0.1:${addr.port}`;
        }
        resolve();
      });
    });
  });

  after(async () => {
    await new Promise<void>((resolve, reject) => {
      demoServer.close((err) => (err ? reject(err) : resolve()));
    });
  });

  it("defaults isDemoAdmin to false in UserModel schema", () => {
    const schemaPath = UserModel.schema.path("isDemoAdmin");
    assert.ok(schemaPath);
    assert.equal(schemaPath.options.default, false);
  });

  it("allows Demo Admin GET requests and blocks POST, PUT, PATCH, DELETE with 403", async () => {
    const demoToken = await signTestToken({
      id: "demo-admin-1",
      email: "demoadmin@gmail.com",
      name: "Demo Admin",
      role: "ADMIN",
      operatorVerified: false,
    });

    const getRes = await fetch(`${demoBaseUrl}/api/v1/admin/overview`, {
      headers: { Authorization: `Bearer ${demoToken}` },
    });
    assert.equal(getRes.status, 200);

    for (const method of ["POST", "PUT", "PATCH", "DELETE"] as const) {
      const mutRes = await fetch(`${demoBaseUrl}/api/v1/admin/action`, {
        method,
        headers: { Authorization: `Bearer ${demoToken}` },
      });
      assert.equal(mutRes.status, 403);
      const body = (await mutRes.json()) as { success: boolean; message: string };
      assert.equal(body.success, false);
      assert.match(body.message, /read-only/i);
    }
  });

  it("allows Main Admin, Patient, and Doctor mutations unaffected", async () => {
    const mainAdminToken = await signTestToken({
      id: "main-admin-1",
      email: "admin@carenest.test",
      role: "ADMIN",
      operatorVerified: false,
    });
    for (const method of ["POST", "PUT", "PATCH", "DELETE"] as const) {
      const res = await fetch(`${demoBaseUrl}/api/v1/admin/action`, {
        method,
        headers: { Authorization: `Bearer ${mainAdminToken}` },
      });
      assert.equal(res.status, 200);
    }

    const patientToken = await signTestToken({
      id: "patient-1",
      email: "patient@carenest.test",
      role: "USER",
      operatorVerified: false,
    });
    const patientRes = await fetch(`${demoBaseUrl}/api/v1/patient/action`, {
      method: "POST",
      headers: { Authorization: `Bearer ${patientToken}` },
    });
    assert.equal(patientRes.status, 200);

    const doctorToken = await signTestToken({
      id: "doctor-1",
      email: "doctor@carenest.test",
      role: "OPERATOR",
      operatorVerified: true,
    });
    const doctorRes = await fetch(`${demoBaseUrl}/api/v1/doctor/action`, {
      method: "PATCH",
      headers: { Authorization: `Bearer ${doctorToken}` },
    });
    assert.equal(doctorRes.status, 200);
  });
});
