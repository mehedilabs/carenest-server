import type { NextFunction, Request, Response } from "express";
import { UserModel } from "../models/user.model.js";
import type { AuthenticatedUser, UserRole } from "../types/auth.js";
import { sendError } from "../utils/api-response.js";
import { verifyBetterAuthJwt } from "../utils/jwt.js";

export type TokenVerifier = (token: string) => Promise<AuthenticatedUser>;

function extractBearerToken(authorizationHeader?: string): string | null {
  if (!authorizationHeader) {
    return null;
  }

  const parts = authorizationHeader.trim().split(/\s+/);
  if (parts.length !== 2) {
    return null;
  }

  const [scheme, token] = parts;
  if (!scheme || scheme.toLowerCase() !== "bearer" || !token) {
    return null;
  }

  return token;
}

const READ_ONLY_SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

export function blockDemoAdminMutations(
  req: Request,
  res: Response,
  next: NextFunction,
): void {
  if (
    req.user?.role === "ADMIN" &&
    req.user.isDemoAdmin === true &&
    !READ_ONLY_SAFE_METHODS.has(req.method.toUpperCase())
  ) {
    sendError(
      res,
      "Demo Admin account is read-only and cannot perform modifications.",
      403,
    );
    return;
  }

  next();
}

export function createRequireAuth(verifier: TokenVerifier = verifyBetterAuthJwt) {
  return async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    const token = extractBearerToken(req.headers.authorization);

    if (!token) {
      sendError(res, "Unauthorized: missing or malformed Bearer token", 401);
      return;
    }

    try {
      req.user = await verifier(token);
      blockDemoAdminMutations(req, res, next);
    } catch {
      sendError(res, "Unauthorized: invalid or expired token", 401);
    }
  };
}

async function verifyActiveAccountJwt(
  token: string,
): Promise<AuthenticatedUser> {
  const user = await verifyBetterAuthJwt(token);
  const account = await UserModel.findById(user.id, {
    role: 1,
    operatorVerified: 1,
    suspended: 1,
    isDemoAdmin: 1,
  }).lean<{
    role: AuthenticatedUser["role"];
    operatorVerified: boolean;
    suspended?: boolean;
    isDemoAdmin?: boolean;
  } | null>();

  if (!account) {
    throw new Error("Account no longer exists");
  }

  if (account.suspended) {
    throw new Error("Account is suspended");
  }

  return {
    ...user,
    role: account.role,
    operatorVerified: Boolean(account.operatorVerified),
    suspended: false,
    isDemoAdmin: account.role === "ADMIN" && Boolean(account.isDemoAdmin),
  };
}

export const requireAuth = createRequireAuth(verifyActiveAccountJwt);

export function requireRole(...allowedRoles: UserRole[]) {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!req.user) {
      sendError(res, "Unauthorized: authentication required", 401);
      return;
    }

    if (!allowedRoles.includes(req.user.role)) {
      sendError(res, "Forbidden: insufficient permissions", 403);
      return;
    }

    next();
  };
}

export function requireVerifiedOperator(
  req: Request,
  res: Response,
  next: NextFunction,
): void {
  if (!req.user) {
    sendError(res, "Unauthorized: authentication required", 401);
    return;
  }

  if (req.user.role !== "OPERATOR") {
    sendError(res, "Forbidden: operator role required", 403);
    return;
  }

  if (!req.user.operatorVerified) {
    sendError(
      res,
      "Forbidden: operator account is pending admin verification",
      403,
    );
    return;
  }

  next();
}
