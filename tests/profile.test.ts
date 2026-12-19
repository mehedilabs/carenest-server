import assert from "node:assert/strict";
import http from "node:http";
import { after, before, describe, it } from "node:test";
import express, {
  type NextFunction,
  type Request,
  type Response,
} from "express";
import errorHandler from "../src/middlewares/error-handler.js";
import { createProfileRoutes } from "../src/routes/profile.routes.js";
import type {
  ProfileDto,
  ProfileService,
  UpdateProfileInput,
} from "../src/services/profile.service.js";

let server: http.Server;
let baseUrl: string;
let updatedInput: UpdateProfileInput | null = null;

const profile: ProfileDto = {
  id: "507f1f77bcf86cd799439011",
  name: "Amina Rahman",
  email: "amina@example.com",
  phone: "+8801700000000",
  image: null,
  bio: "Patient bio",
  role: "USER",
  operatorVerified: false,
  suspended: false,
  professional: null,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

const service: ProfileService = {
  async getProfile(userId) {
    assert.equal(userId, profile.id);
    return profile;
  },
  async updateProfile(userId, input) {
    assert.equal(userId, profile.id);
    updatedInput = input;
    return {
      ...profile,
      name: input.name ?? profile.name,
      phone: input.phone ?? profile.phone,
      bio: input.bio ?? profile.bio,
      updatedAt: "2026-01-02T00:00:00.000Z",
    };
  },
};

before(async () => {
  const app = express();
  app.use(express.json());

  const authMiddleware = (
    req: Request,
    _res: Response,
    next: NextFunction,
  ): void => {
    req.user = {
      id: profile.id,
      email: profile.email,
      name: profile.name,
      role: profile.role,
      operatorVerified: false,
    };
    next();
  };

  app.use("/api/v1/profile", createProfileRoutes({ authMiddleware, service }));
  app.use(errorHandler);

  server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => {
    server.once("listening", resolve);
  });

  const address = server.address();
  if (!address || typeof address === "string") {
    throw new Error("Failed to bind test server");
  }
  baseUrl = `http://127.0.0.1:${address.port}`;
});

after(async () => {
  await new Promise<void>((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });
});

describe("Authenticated profile API", () => {
  it("returns the authenticated user's profile", async () => {
    const response = await fetch(`${baseUrl}/api/v1/profile`);
    assert.equal(response.status, 200);

    const body = (await response.json()) as {
      success: boolean;
      data: { profile: ProfileDto };
    };
    assert.equal(body.success, true);
    assert.equal(body.data.profile.email, profile.email);
  });

  it("updates only accepted personal profile fields", async () => {
    updatedInput = null;
    const response = await fetch(`${baseUrl}/api/v1/profile`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "Amina Updated",
        phone: "+8801711111111",
        bio: "Updated bio",
      }),
    });

    assert.equal(response.status, 200);
    assert.deepEqual(updatedInput, {
      name: "Amina Updated",
      phone: "+8801711111111",
      bio: "Updated bio",
    });
  });

  it("rejects protected fields in profile updates", async () => {
    updatedInput = null;
    const response = await fetch(`${baseUrl}/api/v1/profile`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "changed@example.com",
        role: "ADMIN",
        operatorVerified: true,
      }),
    });

    assert.equal(response.status, 400);
    assert.equal(updatedInput, null);
  });
});
