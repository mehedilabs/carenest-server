import dotenv from "dotenv";

dotenv.config();

const clientUrl = process.env.CLIENT_URL?.trim().replace(/\/+$/, "");

export const CLIENT_URL = clientUrl || "http://localhost:3000";

const betterAuthUrl = process.env.BETTER_AUTH_URL?.trim().replace(/\/+$/, "");
export const BETTER_AUTH_URL = betterAuthUrl || CLIENT_URL;

export const BETTER_AUTH_JWKS_URL =
  process.env.BETTER_AUTH_JWKS_URL?.trim() ||
  `${BETTER_AUTH_URL}/api/auth/jwks`;

export const JWT_ISSUER =
  process.env.JWT_ISSUER?.trim().replace(/\/+$/, "") || BETTER_AUTH_URL;

export const JWT_AUDIENCE =
  process.env.JWT_AUDIENCE?.trim().replace(/\/+$/, "") || BETTER_AUTH_URL;

export const STRIPE_SECRET_KEY = process.env.STRIPE_SECRET_KEY?.trim() || "";
export const STRIPE_WEBHOOK_SECRET =
  process.env.STRIPE_WEBHOOK_SECRET?.trim() || "";
export const STRIPE_CURRENCY = (
  process.env.STRIPE_CURRENCY?.trim() || "bdt"
).toLowerCase();
export const STRIPE_SUCCESS_URL =
  process.env.STRIPE_SUCCESS_URL?.trim() ||
  `${CLIENT_URL}/payment/success`;
export const STRIPE_CANCEL_URL =
  process.env.STRIPE_CANCEL_URL?.trim() ||
  `${CLIENT_URL}/payment/cancelled`;

export const SUPABASE_URL = process.env.SUPABASE_URL?.trim() || "";
export const SUPABASE_SERVICE_ROLE_KEY =
  process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() || "";
export const SUPABASE_MEDICAL_REPORTS_BUCKET =
  process.env.SUPABASE_MEDICAL_REPORTS_BUCKET?.trim() || "medical-reports";

export const GEMINI_API_KEY = process.env.GEMINI_API_KEY?.trim() || "";
export const GEMINI_MODEL =
  process.env.GEMINI_MODEL?.trim() || "gemini-3.5-flash-lite";
