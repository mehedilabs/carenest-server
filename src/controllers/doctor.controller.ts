import type { NextFunction, Request, Response } from "express";
import { z } from "zod";
import {
  DEFAULT_DOCTOR_LIMIT,
  DEFAULT_DOCTOR_PAGE,
  DOCTOR_SORT_BY_VALUES,
  DOCTOR_SORT_ORDER_VALUES,
  MAX_DOCTOR_LIMIT,
  type DoctorQueryOptions,
  type DoctorService,
} from "../services/doctor.service.js";
import { sendError, sendSuccess } from "../utils/api-response.js";

const optionalTrimmedString = (maxLength: number, label: string) =>
  z.preprocess(
    (value) => {
      if (typeof value !== "string") {
        return value;
      }
      const trimmed = value.trim();
      return trimmed.length === 0 ? undefined : trimmed;
    },
    z
      .string()
      .max(maxLength, `${label} must be ${maxLength} characters or fewer`)
      .optional(),
  );

const positiveIntQuery = (
  defaultValue: number,
  maxValue: number | null,
  label: string,
) =>
  z.preprocess(
    (value) => {
      if (value === undefined || value === "") {
        return defaultValue;
      }
      if (typeof value === "string") {
        if (!/^\d+$/.test(value.trim())) {
          return Number.NaN;
        }
        return Number(value.trim());
      }
      return value;
    },
    maxValue === null
      ? z
          .number()
          .int(`${label} must be a positive integer`)
          .min(1, `${label} must be at least 1`)
      : z
          .number()
          .int(`${label} must be a positive integer`)
          .min(1, `${label} must be at least 1`)
          .max(maxValue, `${label} must be at most ${maxValue}`),
  );

const optionalNonNegativeNumber = (label: string) =>
  z.preprocess(
    (value) => {
      if (value === undefined) {
        return undefined;
      }
      if (typeof value === "string") {
        const trimmed = value.trim();
        if (trimmed.length === 0) {
          return undefined;
        }
        return Number(trimmed);
      }
      return value;
    },
    z
      .number({ error: `${label} must be a number` })
      .finite(`${label} must be a finite number`)
      .min(0, `${label} must be 0 or greater`)
      .optional(),
  );

const optionalSortValue = <T extends readonly [string, ...string[]]>(
  values: T,
  label: string,
) =>
  z.preprocess(
    (value) => {
      if (typeof value === "string") {
        const trimmed = value.trim().toLowerCase();
        return trimmed.length === 0 ? undefined : trimmed;
      }
      return value;
    },
    z.enum(values, { error: `${label} is invalid` }).optional(),
  );

export const listDoctorsQuerySchema = z
  .object({
    search: optionalTrimmedString(100, "Search query"),
    department: optionalTrimmedString(100, "Department"),
    city: optionalTrimmedString(100, "City"),
    minFee: optionalNonNegativeNumber("Minimum fee"),
    maxFee: optionalNonNegativeNumber("Maximum fee"),
    sortBy: optionalSortValue(DOCTOR_SORT_BY_VALUES, "Sort field"),
    sortOrder: optionalSortValue(DOCTOR_SORT_ORDER_VALUES, "Sort order"),
    page: positiveIntQuery(DEFAULT_DOCTOR_PAGE, null, "Page"),
    limit: positiveIntQuery(DEFAULT_DOCTOR_LIMIT, MAX_DOCTOR_LIMIT, "Limit"),
  })
  .superRefine((data, ctx) => {
    if (
      data.minFee !== undefined &&
      data.maxFee !== undefined &&
      data.minFee > data.maxFee
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["minFee"],
        message: "Minimum fee cannot be greater than maximum fee",
      });
    }
  });

export function createDoctorController(service: DoctorService) {
  return {
    listApprovedDoctors: async (
      req: Request,
      res: Response,
      next: NextFunction,
    ): Promise<void> => {
      try {
        const parsedQuery = listDoctorsQuerySchema.safeParse(req.query);

        if (!parsedQuery.success) {
          sendError(
            res,
            "Invalid query parameters",
            400,
            parsedQuery.error.issues.map((issue) => ({
              field: issue.path.join(".") || "query",
              message: issue.message,
            })),
          );
          return;
        }

        const queryOptions: DoctorQueryOptions = {
          page: parsedQuery.data.page,
          limit: parsedQuery.data.limit,
          ...(parsedQuery.data.search !== undefined
            ? { search: parsedQuery.data.search }
            : {}),
          ...(parsedQuery.data.department !== undefined
            ? { department: parsedQuery.data.department }
            : {}),
          ...(parsedQuery.data.city !== undefined
            ? { city: parsedQuery.data.city }
            : {}),
          ...(parsedQuery.data.minFee !== undefined
            ? { minFee: parsedQuery.data.minFee }
            : {}),
          ...(parsedQuery.data.maxFee !== undefined
            ? { maxFee: parsedQuery.data.maxFee }
            : {}),
          ...(parsedQuery.data.sortBy !== undefined
            ? { sortBy: parsedQuery.data.sortBy }
            : {}),
          ...(parsedQuery.data.sortOrder !== undefined
            ? { sortOrder: parsedQuery.data.sortOrder }
            : {}),
        };

        const result = await service.listApprovedDoctors(queryOptions);

        sendSuccess(res, "Approved doctors retrieved successfully", result);
      } catch (error) {
        next(error);
      }
    },

    listDoctorAvailableSlots: async (
      req: Request,
      res: Response,
      next: NextFunction,
    ): Promise<void> => {
      try {
        const doctorId = String(req.params.doctorId ?? "");
        const slots = await service.listAvailableSlots(doctorId);

        sendSuccess(res, "Available doctor slots retrieved successfully", {
          slots,
        });
      } catch (error) {
        next(error);
      }
    },
  };
}
