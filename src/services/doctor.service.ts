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

export interface PublicDoctorDto {
  id: string;
  name: string;
  image: string | null;
  department: string;
  specialtyTitle: string;
  clinicAffiliation: string;
  city: string;
  consultationFee: number;
  verified: true;
  averageRating: number | null;
  reviewCount: number;
}

export interface DoctorQueryOptions {
  search?: string;
  department?: string;
  city?: string;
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
  doctor: Pick<UserDocument, "_id" | "name" | "role" | "operatorVerified"> | null,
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
    !application ||
    application.status !== "APPROVED"
  ) {
    return [];
  }

  return slots
    .filter(
      (slot) =>
        slot.doctorId.toString() === doctor._id.toString() &&
        !slot.isBooked &&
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

export function buildPublicDoctors(
  applications: Pick<
    OperatorApplicationDocument,
    | "userId"
    | "status"
    | "department"
    | "specialtyTitle"
    | "clinicAffiliation"
    | "city"
    | "consultationFee"
  >[],
  users: Pick<
    UserDocument,
    "_id" | "name" | "image" | "role" | "operatorVerified"
  >[],
  query: DoctorQueryOptions = {},
): PaginatedDoctorsResult {
  const { page, limit } = normalizePagination(query);
  const search = query.search?.trim().toLowerCase();
  const department = query.department?.trim().toLowerCase();
  const city = query.city?.trim().toLowerCase();

  const verifiedOperatorById = new Map<
    string,
    Pick<UserDocument, "_id" | "name" | "image" | "role" | "operatorVerified">
  >();

  for (const user of users) {
    if (user.role === "OPERATOR" && user.operatorVerified === true) {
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

    if (
      search &&
      !user.name.toLowerCase().includes(search) &&
      !application.specialtyTitle.toLowerCase().includes(search)
    ) {
      continue;
    }

    matched.push({
      id: user._id.toString(),
      name: user.name,
      image: user.image ?? null,
      department: application.department,
      specialtyTitle: application.specialtyTitle,
      clinicAffiliation: application.clinicAffiliation,
      city: application.city,
      consultationFee: application.consultationFee,
      verified: true,
      averageRating: null,
      reviewCount: 0,
    });
  }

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
              },
            },
            {
              $project: {
                _id: 1,
                name: 1,
                image: 1,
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

    pipeline.push(
      { $sort: { updatedAt: -1, _id: -1 } },
      {
        $facet: {
          metadata: [{ $count: "total" }],
          items: [
            { $skip: (page - 1) * limit },
            { $limit: limit },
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
              $project: {
                _id: 0,
                id: { $toString: "$user._id" },
                name: "$user.name",
                image: { $ifNull: ["$user.image", null] },
                department: 1,
                specialtyTitle: 1,
                clinicAffiliation: 1,
                city: 1,
                consultationFee: 1,
                verified: { $literal: true },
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
          ],
        },
      },
    );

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
        { _id: doctorObjectId, role: "OPERATOR", operatorVerified: true },
        { name: 1, role: 1, operatorVerified: 1 },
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
        isBooked: false,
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
