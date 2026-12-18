import type { PipelineStage } from "mongoose";
import {
  OperatorApplicationModel,
  type OperatorApplicationDocument,
} from "../models/operator-application.model.js";
import type { UserDocument } from "../models/user.model.js";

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

export interface DoctorService {
  listApprovedDoctors(
    query?: DoctorQueryOptions,
  ): Promise<PaginatedDoctorsResult>;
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
};
