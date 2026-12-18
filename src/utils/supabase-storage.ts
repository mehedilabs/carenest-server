import crypto from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import {
  SUPABASE_MEDICAL_REPORTS_BUCKET,
  SUPABASE_SERVICE_ROLE_KEY,
  SUPABASE_URL,
} from "../config/env.js";
import { AppError } from "./app-error.js";

export const MEDICAL_REPORT_BUCKET_NAME = SUPABASE_MEDICAL_REPORTS_BUCKET;
export const MEDICAL_REPORT_MAX_BYTES = 5 * 1024 * 1024;
export const MEDICAL_REPORT_SIGNED_URL_TTL_SECONDS = 60;
export const MEDICAL_REPORT_ACCEPTED_MIME_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "application/pdf",
] as const;

export type MedicalReportMimeType =
  (typeof MEDICAL_REPORT_ACCEPTED_MIME_TYPES)[number];

export interface StoredMedicalReportFile {
  fileId: string;
  storagePath: string;
  originalName: string;
  mimeType: MedicalReportMimeType;
  sizeBytes: number;
  uploadedBy: string;
  uploadedAt: string;
}

export interface MedicalReportStorage {
  uploadFile(params: {
    buffer: Buffer;
    originalName: string;
    mimeType: MedicalReportMimeType;
    uploadedBy: string;
    folderPrefix?: string;
  }): Promise<StoredMedicalReportFile>;
  createSignedUrl(
    storagePath: string,
    expiresInSeconds?: number,
  ): Promise<string>;
  deleteFile?(storagePath: string): Promise<void>;
}

export function isAcceptedMedicalReportMimeType(
  value: string,
): value is MedicalReportMimeType {
  return (MEDICAL_REPORT_ACCEPTED_MIME_TYPES as readonly string[]).includes(
    value,
  );
}

export function detectMedicalReportMimeType(
  buffer: Buffer,
): MedicalReportMimeType | null {
  if (buffer.length < 5) {
    return null;
  }

  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return "image/jpeg";
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer.length >= 8 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return "image/png";
  }

  // WebP: RIFF....WEBP
  if (
    buffer.length >= 12 &&
    buffer.subarray(0, 4).toString("ascii") === "RIFF" &&
    buffer.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return "image/webp";
  }

  // PDF: %PDF-
  if (buffer.subarray(0, 5).toString("ascii") === "%PDF-") {
    return "application/pdf";
  }

  return null;
}

export function sanitizeReportFilename(name: string): string {
  const trimmed = name.trim() || "medical-report";
  return trimmed.replace(/[^\w.\-() ]+/g, "_").slice(0, 120);
}

let cachedClient: SupabaseClient | null = null;

function getSupabaseAdminClient(): SupabaseClient {
  if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
    throw new AppError(
      "Supabase private storage is not configured on the server",
      503,
      "STORAGE_NOT_CONFIGURED",
    );
  }

  if (!cachedClient) {
    cachedClient = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
      auth: {
        autoRefreshToken: false,
        persistSession: false,
      },
    });
  }

  return cachedClient;
}

export const supabaseMedicalReportStorage: MedicalReportStorage = {
  async uploadFile({ buffer, originalName, mimeType, uploadedBy, folderPrefix }) {
    const supabase = getSupabaseAdminClient();
    const safeName = sanitizeReportFilename(originalName);
    const fileId = crypto.randomUUID();
    const prefix = folderPrefix?.replace(/^\/+|\/+$/g, "") || `patients/${uploadedBy}`;
    const storagePath = `${prefix}/${fileId}-${safeName}`;
    const uploadedAt = new Date().toISOString();

    const { error } = await supabase.storage
      .from(MEDICAL_REPORT_BUCKET_NAME)
      .upload(storagePath, buffer, {
        contentType: mimeType,
        upsert: false,
      });

    if (error) {
      throw new AppError(
        `Failed to upload medical report: ${error.message}`,
        502,
        "STORAGE_UPLOAD_FAILED",
      );
    }

    return {
      fileId,
      storagePath,
      originalName: safeName,
      mimeType,
      sizeBytes: buffer.length,
      uploadedBy,
      uploadedAt,
    };
  },

  async createSignedUrl(
    storagePath: string,
    expiresInSeconds: number = MEDICAL_REPORT_SIGNED_URL_TTL_SECONDS,
  ): Promise<string> {
    const supabase = getSupabaseAdminClient();
    const { data, error } = await supabase.storage
      .from(MEDICAL_REPORT_BUCKET_NAME)
      .createSignedUrl(storagePath, expiresInSeconds);

    if (error || !data?.signedUrl) {
      throw new AppError(
        `Failed to generate signed medical report URL: ${error?.message ?? "unknown error"}`,
        502,
        "STORAGE_SIGNED_URL_FAILED",
      );
    }

    return data.signedUrl;
  },

  async deleteFile(storagePath: string): Promise<void> {
    if (!storagePath.trim()) {
      return;
    }
    const supabase = getSupabaseAdminClient();
    const { error } = await supabase.storage
      .from(MEDICAL_REPORT_BUCKET_NAME)
      .remove([storagePath]);

    if (error) {
      throw new AppError(
        `Failed to delete medical report: ${error.message}`,
        502,
        "STORAGE_DELETE_FAILED",
      );
    }
  },
};
