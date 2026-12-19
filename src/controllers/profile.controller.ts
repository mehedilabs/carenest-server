import type { NextFunction, Request, Response } from "express";
import { z } from "zod";
import type {
  ProfileService,
  UpdateProfileInput,
} from "../services/profile.service.js";
import { sendError, sendSuccess } from "../utils/api-response.js";

const optionalTrimmedString = (maxLength: number) =>
  z.string().trim().min(1).max(maxLength);

const optionalNullableString = (maxLength: number) =>
  z
    .string()
    .trim()
    .max(maxLength)
    .or(z.null());

export const updateProfileBodySchema = z
  .object({
    name: optionalTrimmedString(120).optional(),
    phone: optionalNullableString(30).optional(),
    image: z
      .string()
      .trim()
      .url()
      .refine(
        (value) => {
          const protocol = new URL(value).protocol;
          return protocol === "http:" || protocol === "https:";
        },
        "Image URL must use HTTP or HTTPS",
      )
      .max(2048)
      .or(z.null())
      .optional(),
    bio: optionalNullableString(1000).optional(),
    professional: z
      .object({
        department: optionalTrimmedString(120).optional(),
        specialtyTitle: optionalTrimmedString(120).optional(),
        bmdcLicenseNumber: optionalTrimmedString(50).optional(),
        consultationFee: z.number().finite().min(0).max(1_000_000).optional(),
        clinicAffiliation: optionalTrimmedString(160).optional(),
        city: optionalTrimmedString(100).optional(),
      })
      .strict()
      .refine(
        (value) => Object.keys(value).length > 0,
        "Professional profile must include at least one field",
      )
      .optional(),
  })
  .strict()
  .refine(
    (value) => Object.keys(value).length > 0,
    "Profile update must include at least one field",
  );

export function createProfileController(service: ProfileService) {
  return {
    getProfile: async (
      req: Request,
      res: Response,
      next: NextFunction,
    ): Promise<void> => {
      try {
        const userId = req.user?.id;
        if (!userId) {
          sendError(res, "Unauthorized: authentication required", 401);
          return;
        }

        const profile = await service.getProfile(userId);
        sendSuccess(res, "Profile retrieved successfully", { profile });
      } catch (error) {
        next(error);
      }
    },

    updateProfile: async (
      req: Request,
      res: Response,
      next: NextFunction,
    ): Promise<void> => {
      try {
        const userId = req.user?.id;
        if (!userId) {
          sendError(res, "Unauthorized: authentication required", 401);
          return;
        }

        const parsed = updateProfileBodySchema.safeParse(req.body);
        if (!parsed.success) {
          sendError(
            res,
            "Invalid profile update payload",
            400,
            parsed.error.issues.map((issue) => ({
              field: issue.path.join(".") || "profile",
              message: issue.message,
            })),
          );
          return;
        }

        const profile = await service.updateProfile(
          userId,
          parsed.data as UpdateProfileInput,
        );
        sendSuccess(res, "Profile updated successfully", { profile });
      } catch (error) {
        next(error);
      }
    },
  };
}
