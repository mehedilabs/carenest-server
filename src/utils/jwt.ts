import { createRemoteJWKSet, jwtVerify } from "jose";
import { z } from "zod";
import {
  BETTER_AUTH_JWKS_URL,
  JWT_AUDIENCE,
  JWT_ISSUER,
} from "../config/env.js";
import { USER_ROLES, type AuthenticatedUser } from "../types/auth.js";

export type JwksResolver = ReturnType<typeof createRemoteJWKSet>;

const jwtPayloadSchema = z.object({
  id: z.string().min(1).optional(),
  sub: z.string().min(1).optional(),
  email: z.email(),
  name: z.string().min(1).optional(),
  role: z.enum(USER_ROLES),
  operatorVerified: z.boolean(),
  suspended: z.boolean().optional(),
});

let cachedRemoteJwks: JwksResolver | null = null;

function getRemoteJwks(): JwksResolver {
  if (!cachedRemoteJwks) {
    cachedRemoteJwks = createRemoteJWKSet(new URL(BETTER_AUTH_JWKS_URL));
  }

  return cachedRemoteJwks;
}

export interface VerifyJwtOptions {
  jwks?: JwksResolver;
  issuer?: string;
  audience?: string;
}

export async function verifyBetterAuthJwt(
  token: string,
  options: VerifyJwtOptions = {},
): Promise<AuthenticatedUser> {
  const jwks = options.jwks ?? getRemoteJwks();
  const issuer = options.issuer ?? JWT_ISSUER;
  const audience = options.audience ?? JWT_AUDIENCE;

  const { payload } = await jwtVerify(token, jwks, {
    issuer,
    audience,
  });

  const parsed = jwtPayloadSchema.safeParse(payload);
  if (!parsed.success) {
    throw new Error("Invalid JWT payload claims");
  }

  const userId = parsed.data.id ?? parsed.data.sub;
  if (!userId) {
    throw new Error("JWT payload missing user identifier");
  }

  return {
    id: userId,
    email: parsed.data.email,
    role: parsed.data.role,
    operatorVerified: parsed.data.operatorVerified,
    suspended: parsed.data.suspended ?? false,
    ...(parsed.data.name !== undefined ? { name: parsed.data.name } : {}),
  };
}
