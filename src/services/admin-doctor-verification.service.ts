import mongoose, { Types } from "mongoose";
import {
  OperatorApplicationModel,
  type OperatorApplicationDocument,
  type OperatorApplicationStatus,
} from "../models/operator-application.model.js";
import { UserModel, type UserDocument } from "../models/user.model.js";
import { AppError } from "../utils/app-error.js";

export interface DoctorApplicantDto {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  image: string | null;
  role: string;
  operatorVerified: boolean;
}

export interface DoctorApplicationDto {
  id: string;
  userId: string;
  status: OperatorApplicationStatus;
  department: string;
  specialtyTitle: string;
  bmdcLicenseNumber: string;
  consultationFee: number;
  clinicAffiliation: string;
  city: string;
  licenseDocumentUrl: string;
  reviewedBy: string | null;
  reviewedAt: string | null;
  rejectionReason: string | null;
  createdAt: string;
  updatedAt: string;
  applicant: DoctorApplicantDto | null;
}

export interface AdminDoctorVerificationService {
  listDoctorApplications(
    status?: OperatorApplicationStatus,
  ): Promise<DoctorApplicationDto[]>;
  approveDoctorApplication(
    applicationId: string,
    adminUserId: string,
  ): Promise<DoctorApplicationDto>;
  rejectDoctorApplication(
    applicationId: string,
    adminUserId: string,
    reason?: string,
  ): Promise<DoctorApplicationDto>;
}

function toIsoString(value: Date | string | null | undefined): string | null {
  if (!value) {
    return null;
  }

  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function mapApplicationDto(
  application: OperatorApplicationDocument,
  user: UserDocument | null,
): DoctorApplicationDto {
  return {
    id: application._id.toString(),
    userId: application.userId.toString(),
    status: application.status,
    department: application.department,
    specialtyTitle: application.specialtyTitle,
    bmdcLicenseNumber: application.bmdcLicenseNumber,
    consultationFee: application.consultationFee,
    clinicAffiliation: application.clinicAffiliation,
    city: application.city,
    licenseDocumentUrl: application.licenseDocumentUrl,
    reviewedBy: application.reviewedBy ? application.reviewedBy.toString() : null,
    reviewedAt: toIsoString(application.reviewedAt),
    rejectionReason: application.rejectionReason ?? null,
    createdAt: toIsoString(application.createdAt) ?? new Date(0).toISOString(),
    updatedAt: toIsoString(application.updatedAt) ?? new Date(0).toISOString(),
    applicant: user
      ? {
          id: user._id.toString(),
          name: user.name,
          email: user.email,
          phone: user.phone ?? null,
          image: user.image ?? null,
          role: user.role,
          operatorVerified: Boolean(user.operatorVerified),
        }
      : null,
  };
}

function parseObjectId(id: string, label: string): Types.ObjectId {
  if (!Types.ObjectId.isValid(id)) {
    throw new AppError(`Invalid ${label}`, 400);
  }

  return new Types.ObjectId(id);
}

export const adminDoctorVerificationService: AdminDoctorVerificationService = {
  async listDoctorApplications(
    status?: OperatorApplicationStatus,
  ): Promise<DoctorApplicationDto[]> {
    const filter = status ? { status } : {};

    const applications = await OperatorApplicationModel.find(filter)
      .sort({ createdAt: -1 })
      .lean<OperatorApplicationDocument[]>();

    if (applications.length === 0) {
      return [];
    }

    const userIds = applications.map((app) => app.userId);
    const users = await UserModel.find(
      { _id: { $in: userIds } },
      { name: 1, email: 1, phone: 1, image: 1, role: 1, operatorVerified: 1 },
    ).lean<UserDocument[]>();

    const userById = new Map<string, UserDocument>(
      users.map((u) => [u._id.toString(), u]),
    );

    return applications.map((app) =>
      mapApplicationDto(app, userById.get(app.userId.toString()) ?? null),
    );
  },

  async approveDoctorApplication(
    applicationId: string,
    adminUserId: string,
  ): Promise<DoctorApplicationDto> {
    const appObjectId = parseObjectId(applicationId, "application ID");
    const adminObjectId = parseObjectId(adminUserId, "admin user ID");

    const session = await mongoose.startSession();

    try {
      let result: DoctorApplicationDto | null = null;

      await session.withTransaction(async () => {
        const application = await OperatorApplicationModel.findById(appObjectId)
          .session(session)
          .lean<OperatorApplicationDocument | null>();

        if (!application) {
          throw new AppError("Doctor application not found", 404);
        }

        if (application.status !== "PENDING") {
          throw new AppError(
            `Application cannot be approved because it is already ${application.status}`,
            409,
          );
        }

        const applicant = await UserModel.findById(application.userId)
          .session(session)
          .lean<UserDocument | null>();

        if (!applicant) {
          throw new AppError("Applicant user account not found", 404);
        }

        if (applicant.role !== "OPERATOR") {
          throw new AppError(
            "Applicant account does not have OPERATOR role",
            409,
          );
        }

        const now = new Date();

        const updatedApplication =
          await OperatorApplicationModel.findOneAndUpdate(
            { _id: appObjectId, status: "PENDING" },
            {
              $set: {
                status: "APPROVED",
                reviewedBy: adminObjectId,
                reviewedAt: now,
                rejectionReason: null,
                updatedAt: now,
              },
            },
            { new: true, session },
          ).lean<OperatorApplicationDocument | null>();

        if (!updatedApplication) {
          throw new AppError(
            "Application was already processed by another request",
            409,
          );
        }

        const updatedUser = await UserModel.findOneAndUpdate(
          { _id: applicant._id, role: "OPERATOR" },
          {
            $set: {
              operatorVerified: true,
              updatedAt: now,
            },
          },
          { new: true, session },
        ).lean<UserDocument | null>();

        if (!updatedUser) {
          throw new AppError("Failed to update operator verification", 409);
        }

        result = mapApplicationDto(updatedApplication, updatedUser);
      });

      if (!result) {
        throw new AppError("Failed to approve doctor application", 500);
      }

      return result;
    } finally {
      await session.endSession();
    }
  },

  async rejectDoctorApplication(
    applicationId: string,
    adminUserId: string,
    reason?: string,
  ): Promise<DoctorApplicationDto> {
    const appObjectId = parseObjectId(applicationId, "application ID");
    const adminObjectId = parseObjectId(adminUserId, "admin user ID");
    const trimmedReason = reason?.trim() || null;

    const session = await mongoose.startSession();

    try {
      let result: DoctorApplicationDto | null = null;

      await session.withTransaction(async () => {
        const application = await OperatorApplicationModel.findById(appObjectId)
          .session(session)
          .lean<OperatorApplicationDocument | null>();

        if (!application) {
          throw new AppError("Doctor application not found", 404);
        }

        if (application.status !== "PENDING") {
          throw new AppError(
            `Application cannot be rejected because it is already ${application.status}`,
            409,
          );
        }

        const applicant = await UserModel.findById(application.userId)
          .session(session)
          .lean<UserDocument | null>();

        if (!applicant) {
          throw new AppError("Applicant user account not found", 404);
        }

        if (applicant.role !== "OPERATOR") {
          throw new AppError(
            "Applicant account does not have OPERATOR role",
            409,
          );
        }

        const now = new Date();

        const updatedApplication =
          await OperatorApplicationModel.findOneAndUpdate(
            { _id: appObjectId, status: "PENDING" },
            {
              $set: {
                status: "REJECTED",
                reviewedBy: adminObjectId,
                reviewedAt: now,
                rejectionReason: trimmedReason,
                updatedAt: now,
              },
            },
            { new: true, session },
          ).lean<OperatorApplicationDocument | null>();

        if (!updatedApplication) {
          throw new AppError(
            "Application was already processed by another request",
            409,
          );
        }

        const updatedUser = await UserModel.findOneAndUpdate(
          { _id: applicant._id, role: "OPERATOR" },
          {
            $set: {
              operatorVerified: false,
              updatedAt: now,
            },
          },
          { new: true, session },
        ).lean<UserDocument | null>();

        if (!updatedUser) {
          throw new AppError("Failed to update operator status", 409);
        }

        result = mapApplicationDto(updatedApplication, updatedUser);
      });

      if (!result) {
        throw new AppError("Failed to reject doctor application", 500);
      }

      return result;
    } finally {
      await session.endSession();
    }
  },
};
