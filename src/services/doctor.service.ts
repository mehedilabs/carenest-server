import { Types, type PipelineStage } from "mongoose";
import {
  OperatorApplicationModel,
  type OperatorApplicationDocument,
} from "../models/operator-application.model.js";
import {
  SlotModel,
  type SlotDocument,
  type SlotMode,
} from "../models/slot.model.js";
import { UserModel, type UserDocument } from "../models/user.model.js";
import { AppError } from "../utils/app-error.js";
import { expireStaleHolds } from "./appointment.service.js";

const DHAKA_TIMEZONE = "Asia/Dhaka";

export interface DhakaDateTime {
  date: string;
  minutes: number;
}

export function getCurrentDhakaDateTime(now: Date = new Date()): DhakaDateTime {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: DHAKA_TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);

  const lookup = Object.fromEntries(
    parts.map((part) => [part.type, part.value]),
  );

  const date = `${lookup.year}-${lookup.month}-${lookup.day}`;
  const hours = Number(lookup.hour);
  const mins = Number(lookup.minute);

  return {
    date,
    minutes: hours * 60 + mins,
  };
}

export const DEFAULT_DOCTOR_PAGE = 1;
export const DEFAULT_DOCTOR_LIMIT = 12;
export const MAX_DOCTOR_LIMIT = 50;

export const DOCTOR_SORT_BY_VALUES = ["newest", "fee", "rating"] as const;
export type DoctorSortBy = (typeof DOCTOR_SORT_BY_VALUES)[number];

export const DOCTOR_SORT_ORDER_VALUES = ["asc", "desc"] as const;
export type DoctorSortOrder = (typeof DOCTOR_SORT_ORDER_VALUES)[number];

export interface DoctorRatingSummary {
  averageRating: number;
  reviewCount: number;
}

export interface PublicDoctorDto {
  id: string;
  name: string;
  image: string | null;
  bio: string | null;
  department: string;
  specialtyTitle: string;
  clinicAffiliation: string;
  city: string;
  consultationFee: number;
  verified: true;
  averageRating: number | null;
  reviewCount: number;
  createdAt?: string;
}

export interface DoctorQueryOptions {
  search?: string;
  department?: string;
  city?: string;
  minFee?: number;
  maxFee?: number;
  sortBy?: DoctorSortBy;
  sortOrder?: DoctorSortOrder;
  page?: number;
  limit?: number;
}

export interface PaginationMeta {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export interface PaginatedDoctorsResult {
  doctors: PublicDoctorDto[];
  pagination: PaginationMeta;
}

export interface PublicSlotDto {
  id: string;
  doctorId: string;
  doctorName: string;
  clinicAffiliation: string;
  date: string;
  startTime: string;
  endTime: string;
  consultationFee: number;
  mode: SlotMode;
  isBooked: boolean;
}

export interface DoctorService {
  listApprovedDoctors(
    query?: DoctorQueryOptions,
  ): Promise<PaginatedDoctorsResult>;
  listAvailableSlots(doctorId: string): Promise<PublicSlotDto[]>;
}

export function buildPublicDoctorSlots(
  slots: Pick<
    SlotDocument,
    | "_id"
    | "doctorId"
    | "doctorName"
    | "clinicAffiliation"
    | "date"
    | "startTime"
    | "endTime"
    | "startMinutes"
    | "consultationFee"
    | "mode"
    | "isBooked"
  >[],
  doctor: Pick<
    UserDocument,
    "_id" | "name" | "role" | "operatorVerified" | "suspended"
  > | null,
  application: Pick<
    OperatorApplicationDocument,
    "userId" | "status" | "clinicAffiliation"
  > | null,
  referenceNow: DhakaDateTime = getCurrentDhakaDateTime(),
): PublicSlotDto[] {
  if (
    !doctor ||
    doctor.role !== "OPERATOR" ||
    doctor.operatorVerified !== true ||
    doctor.suspended === true ||
    !application ||
    application.status !== "APPROVED"
  ) {
    return [];
  }

  return slots
    .filter(
      (slot) =>
        slot.doctorId.toString() === doctor._id.toString() &&
        (slot.date > referenceNow.date ||
          (slot.date === referenceNow.date &&
            slot.startMinutes > referenceNow.minutes)),
    )
    .sort((a, b) =>
      a.date !== b.date
        ? a.date.localeCompare(b.date)
        : a.startMinutes - b.startMinutes,
    )
    .map((slot) => ({
      id: slot._id.toString(),
      doctorId: doctor._id.toString(),
      doctorName: doctor.name,
      clinicAffiliation: application.clinicAffiliation,
      date: slot.date,
      startTime: slot.startTime,
      endTime: slot.endTime,
      consultationFee: slot.consultationFee,
      mode: slot.mode,
      isBooked: slot.isBooked,
    }));
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function normalizePagination(query: DoctorQueryOptions = {}) {
  const page = Math.max(1, query.page ?? DEFAULT_DOCTOR_PAGE);
  const limit = Math.min(
    MAX_DOCTOR_LIMIT,
    Math.max(1, query.limit ?? DEFAULT_DOCTOR_LIMIT),
  );
  return { page, limit };
}

function resolveDoctorSort(query: DoctorQueryOptions = {}): {
  sortBy: DoctorSortBy;
  sortOrder: DoctorSortOrder;
} {
  const sortBy = query.sortBy ?? "newest";
  const sortOrder =
    query.sortOrder ?? (sortBy === "fee" ? "asc" : "desc");
  return { sortBy, sortOrder };
}

function getRatingSummary(
  ratings:
    | ReadonlyMap<string, DoctorRatingSummary>
    | Readonly<Record<string, DoctorRatingSummary>>
    | undefined,
  doctorId: string,
): DoctorRatingSummary | undefined {
  if (!ratings) {
    return undefined;
  }

  if (ratings instanceof Map) {
    return ratings.get(doctorId);
  }

  return (ratings as Readonly<Record<string, DoctorRatingSummary>>)[doctorId];
}

export function buildPublicDoctors(
  applications: (Pick<
    OperatorApplicationDocument,
    | "userId"
    | "status"
    | "department"
    | "specialtyTitle"
    | "clinicAffiliation"
    | "city"
    | "consultationFee"
  > & { createdAt?: Date | string; updatedAt?: Date | string })[],
  users: Pick<
    UserDocument,
    "_id" | "name" | "image" | "bio" | "role" | "operatorVerified" | "suspended"
  >[],
  query: DoctorQueryOptions = {},
  ratings?:
    | ReadonlyMap<string, DoctorRatingSummary>
    | Readonly<Record<string, DoctorRatingSummary>>,
): PaginatedDoctorsResult {
  const { page, limit } = normalizePagination(query);
  const { sortBy, sortOrder } = resolveDoctorSort(query);
  const search = query.search?.trim().toLowerCase();
  const department = query.department?.trim().toLowerCase();
  const city = query.city?.trim().toLowerCase();
  const minFee = query.minFee;
  const maxFee = query.maxFee;

  const verifiedOperatorById = new Map<
    string,
    Pick<
      UserDocument,
      "_id" | "name" | "image" | "bio" | "role" | "operatorVerified" | "suspended"
    >
  >();

  for (const user of users) {
    if (
      user.role === "OPERATOR" &&
      user.operatorVerified === true &&
      user.suspended !== true
    ) {
      verifiedOperatorById.set(user._id.toString(), user);
    }
  }

  const matched: PublicDoctorDto[] = [];

  for (const application of applications) {
    if (application.status !== "APPROVED") {
      continue;
    }

    const user = verifiedOperatorById.get(application.userId.toString());
    if (!user) {
      continue;
    }

    if (department && application.department.toLowerCase() !== department) {
      continue;
    }

    if (city && application.city.toLowerCase() !== city) {
      continue;
    }

    if (minFee !== undefined && application.consultationFee < minFee) {
      continue;
    }

    if (maxFee !== undefined && application.consultationFee > maxFee) {
      continue;
    }

    if (
      search &&
      !user.name.toLowerCase().includes(search) &&
      !application.specialtyTitle.toLowerCase().includes(search)
    ) {
      continue;
    }

    const doctorId = user._id.toString();
    const rating = getRatingSummary(ratings, doctorId);
    const reviewCount = rating?.reviewCount ?? 0;
    const timestamp = application.createdAt ?? application.updatedAt;
    const createdAtDate = timestamp ? new Date(timestamp) : null;
    const createdAt =
      createdAtDate && !Number.isNaN(createdAtDate.getTime())
        ? createdAtDate.toISOString()
        : undefined;

    matched.push({
      id: doctorId,
      name: user.name,
      image: user.image ?? null,
      bio: user.bio ?? null,
      department: application.department,
      specialtyTitle: application.specialtyTitle,
      clinicAffiliation: application.clinicAffiliation,
      city: application.city,
      consultationFee: application.consultationFee,
      verified: true,
      averageRating:
        rating && reviewCount > 0 ? rating.averageRating : null,
      reviewCount,
      ...(createdAt ? { createdAt } : {}),
    });
  }

  matched.sort((a, b) => {
    let difference = 0;

    if (sortBy === "fee") {
      difference = a.consultationFee - b.consultationFee;
    } else if (sortBy === "rating") {
      const aHasReviews = (a.reviewCount ?? 0) > 0 ? 1 : 0;
      const bHasReviews = (b.reviewCount ?? 0) > 0 ? 1 : 0;

      if (aHasReviews !== bHasReviews) {
        return bHasReviews - aHasReviews;
      }

      difference = (a.averageRating ?? 0) - (b.averageRating ?? 0);

      if (difference !== 0) {
        return sortOrder === "asc" ? difference : -difference;
      }

      const aCreatedAt = a.createdAt ? Date.parse(a.createdAt) : 0;
      const bCreatedAt = b.createdAt ? Date.parse(b.createdAt) : 0;

      if (aCreatedAt !== bCreatedAt) {
        return bCreatedAt - aCreatedAt;
      }

      return a.id.localeCompare(b.id);
    }

    if (difference !== 0) {
      return sortOrder === "asc" ? difference : -difference;
    }

    return a.id.localeCompare(b.id);
  });

  const total = matched.length;
  const totalPages = total === 0 ? 0 : Math.ceil(total / limit);
  const start = (page - 1) * limit;
  const doctors = matched.slice(start, start + limit);

  return {
    doctors,
    pagination: {
      page,
      limit,
      total,
      totalPages,
    },
  };
}

export const doctorService: DoctorService = {
  async listApprovedDoctors(
    query: DoctorQueryOptions = {},
  ): Promise<PaginatedDoctorsResult> {
    const { page, limit } = normalizePagination(query);
    const search = query.search?.trim();
    const department = query.department?.trim();
    const city = query.city?.trim();

    const applicationMatch: Record<string, unknown> = {
      status: "APPROVED",
    };

    if (department) {
      applicationMatch.department = {
        $regex: `^${escapeRegex(department)}$`,
        $options: "i",
      };
    }

    if (city) {
      applicationMatch.city = {
        $regex: `^${escapeRegex(city)}$`,
        $options: "i",
      };
    }

    if (query.minFee !== undefined || query.maxFee !== undefined) {
      applicationMatch.consultationFee = {
        ...(query.minFee !== undefined ? { $gte: query.minFee } : {}),
        ...(query.maxFee !== undefined ? { $lte: query.maxFee } : {}),
      };
    }

    const pipeline: PipelineStage[] = [
      { $match: applicationMatch },
      {
        $lookup: {
          from: "user",
          let: { userId: "$userId" },
          pipeline: [
            {
              $match: {
                $expr: { $eq: ["$_id", "$$userId"] },
                role: "OPERATOR",
                operatorVerified: true,
                suspended: { $ne: true },
              },
            },
            {
              $project: {
                _id: 1,
                name: 1,
                image: 1,
                bio: 1,
              },
            },
          ],
          as: "user",
        },
      },
      { $unwind: "$user" },
    ];

    if (search) {
      const searchRegex = { $regex: escapeRegex(search), $options: "i" };
      pipeline.push({
        $match: {
          $or: [
            { "user.name": searchRegex },
            { specialtyTitle: searchRegex },
          ],
        },
      });
    }

    const { sortBy, sortOrder } = resolveDoctorSort(query);
    const sortDirection = sortOrder === "asc" ? 1 : -1;
    const sortStage: Record<string, 1 | -1> = {};

    if (sortBy === "fee") {
      sortStage.consultationFee = sortDirection;
    } else if (sortBy === "newest") {
      sortStage.updatedAt = sortDirection;
    }

    pipeline.push(
      {
        $lookup: {
          from: "appointments",
          let: { doctorId: "$user._id" },
          pipeline: [
            {
              $match: {
                $expr: { $eq: ["$doctorId", "$$doctorId"] },
                patientRating: { $gte: 1, $lte: 5 },
              },
            },
            {
              $group: {
                _id: null,
                averageRating: { $avg: "$patientRating" },
                reviewCount: { $sum: 1 },
              },
            },
          ],
          as: "ratingSummary",
        },
      },
      {
        $addFields: {
          ratingSummaryDoc: { $arrayElemAt: ["$ratingSummary", 0] },
        },
      },
      {
        $addFields: {
          averageRating: {
            $cond: [
              { $gt: [{ $ifNull: ["$ratingSummaryDoc.reviewCount", 0] }, 0] },
              { $round: ["$ratingSummaryDoc.averageRating", 2] },
              null,
            ],
          },
          reviewCount: {
            $ifNull: ["$ratingSummaryDoc.reviewCount", 0],
          },
        },
      },
    );

    if (sortBy === "rating") {
      pipeline.push({
        $addFields: {
          hasReviews: {
            $cond: [{ $gt: ["$reviewCount", 0] }, 1, 0],
          },
        },
      });
      pipeline.push({
        $sort: {
          hasReviews: -1,
          averageRating: sortDirection,
          createdAt: -1,
          _id: -1,
        },
      });
    } else {
      pipeline.push({ $sort: { ...sortStage, _id: -1 } });
    }

    pipeline.push({
      $facet: {
        metadata: [{ $count: "total" }],
        items: [
          { $skip: (page - 1) * limit },
          { $limit: limit },
          {
            $project: {
              _id: 0,
              id: { $toString: "$user._id" },
              name: "$user.name",
              image: { $ifNull: ["$user.image", null] },
              bio: { $ifNull: ["$user.bio", null] },
              department: 1,
              specialtyTitle: 1,
              clinicAffiliation: 1,
              city: 1,
              consultationFee: 1,
              verified: { $literal: true },
              averageRating: 1,
              reviewCount: 1,
              createdAt: {
                $toString: { $ifNull: ["$createdAt", "$updatedAt"] },
              },
            },
          },
        ],
      },
    });

    const [result] = await OperatorApplicationModel.aggregate<{
      metadata: { total: number }[];
      items: PublicDoctorDto[];
    }>(pipeline);

    const total = result?.metadata[0]?.total ?? 0;
    const totalPages = total === 0 ? 0 : Math.ceil(total / limit);

    return {
      doctors: result?.items ?? [],
      pagination: {
        page,
        limit,
        total,
        totalPages,
      },
    };
  },

  async listAvailableSlots(doctorId: string): Promise<PublicSlotDto[]> {
    if (!Types.ObjectId.isValid(doctorId)) {
      throw new AppError("Invalid doctor ID", 400);
    }

    const doctorObjectId = new Types.ObjectId(doctorId);

    const [doctor, application] = await Promise.all([
      UserModel.findOne(
        {
          _id: doctorObjectId,
          role: "OPERATOR",
          operatorVerified: true,
          suspended: { $ne: true },
        },
        { name: 1, role: 1, operatorVerified: 1, suspended: 1 },
      ).lean<UserDocument | null>(),
      OperatorApplicationModel.findOne(
        { userId: doctorObjectId, status: "APPROVED" },
        { userId: 1, status: 1, clinicAffiliation: 1 },
      ).lean<OperatorApplicationDocument | null>(),
    ]);

    if (!doctor || !application) {
      return [];
    }

    const dhakaNow = getCurrentDhakaDateTime();
    await expireStaleHolds({ doctorId: doctorObjectId });

    const slots = await SlotModel.find(
      {
        doctorId: doctorObjectId,
        $or: [
          { date: { $gt: dhakaNow.date } },
          { date: dhakaNow.date, startMinutes: { $gt: dhakaNow.minutes } },
        ],
      },
      {
        doctorId: 1,
        doctorName: 1,
        clinicAffiliation: 1,
        date: 1,
        startTime: 1,
        endTime: 1,
        startMinutes: 1,
        consultationFee: 1,
        mode: 1,
        isBooked: 1,
      },
    )
      .sort({ date: 1, startMinutes: 1 })
      .lean<SlotDocument[]>();

    return buildPublicDoctorSlots(slots, doctor, application, dhakaNow);
  },
};
