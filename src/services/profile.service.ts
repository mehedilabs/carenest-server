import { Types } from "mongoose";
import {
  OperatorApplicationModel,
  type OperatorApplicationDocument,
} from "../models/operator-application.model.js";
import { UserModel, type UserDocument } from "../models/user.model.js";
import type { UserRole } from "../types/auth.js";
import { AppError } from "../utils/app-error.js";

export interface ProfileProfessionalDto {
  department: string;
  specialtyTitle: string;
  bmdcLicenseNumber: string;
  consultationFee: number;
  clinicAffiliation: string;
  city: string;
}

export interface ProfileDto {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  image: string | null;
  bio: string | null;
  role: UserRole;
  operatorVerified: boolean;
  suspended: boolean;
  professional: ProfileProfessionalDto | null;
  createdAt: string;
  updatedAt: string;
}

export interface ProfileProfessionalInput {
  department?: string;
  specialtyTitle?: string;
  bmdcLicenseNumber?: string;
  consultationFee?: number;
  clinicAffiliation?: string;
  city?: string;
}

export interface UpdateProfileInput {
  name?: string;
  phone?: string | null;
  image?: string | null;
  bio?: string | null;
  professional?: ProfileProfessionalInput;
}

export interface ProfileService {
  getProfile(userId: string): Promise<ProfileDto>;
  updateProfile(
    userId: string,
    input: UpdateProfileInput,
  ): Promise<ProfileDto>;
}

function parseObjectId(id: string): Types.ObjectId {
  if (!Types.ObjectId.isValid(id)) {
    throw new AppError("Invalid user ID", 400);
  }
  return new Types.ObjectId(id);
}

function mapProfessional(
  application: OperatorApplicationDocument,
): ProfileProfessionalDto {
  return {
    department: application.department,
    specialtyTitle: application.specialtyTitle,
    bmdcLicenseNumber: application.bmdcLicenseNumber,
    consultationFee: application.consultationFee,
    clinicAffiliation: application.clinicAffiliation,
    city: application.city,
  };
}

function mapProfile(
  user: UserDocument,
  application: OperatorApplicationDocument | null,
): ProfileDto {
  return {
    id: user._id.toString(),
    name: user.name,
    email: user.email,
    phone: user.phone ?? null,
    image: user.image ?? null,
    bio: user.bio ?? null,
    role: user.role,
    operatorVerified: Boolean(user.operatorVerified),
    suspended: Boolean(user.suspended),
    professional:
      user.role === "OPERATOR" && application
        ? mapProfessional(application)
        : null,
    createdAt: (user.createdAt ?? new Date()).toISOString(),
    updatedAt: (user.updatedAt ?? new Date()).toISOString(),
  };
}

async function loadProfile(userId: string): Promise<ProfileDto> {
  const objectId = parseObjectId(userId);
  const user = await UserModel.findById(objectId).lean<UserDocument | null>();

  if (!user) {
    throw new AppError("Profile not found", 404);
  }

  const application =
    user.role === "OPERATOR"
      ? await OperatorApplicationModel.findOne({
          userId: objectId,
        }).lean<OperatorApplicationDocument | null>()
      : null;

  return mapProfile(user, application);
}

export const profileService: ProfileService = {
  async getProfile(userId): Promise<ProfileDto> {
    return loadProfile(userId);
  },

  async updateProfile(
    userId,
    input,
  ): Promise<ProfileDto> {
    const objectId = parseObjectId(userId);
    const existing = await UserModel.findById(objectId).lean<
      UserDocument | null
    >();

    if (!existing) {
      throw new AppError("Profile not found", 404);
    }

    const { professional, ...personal } = input;
    const personalUpdates: Record<string, unknown> = {};

    for (const [key, value] of Object.entries(personal)) {
      if (value !== undefined) {
        personalUpdates[key] = value;
      }
    }

    if (Object.keys(personalUpdates).length > 0) {
      personalUpdates.updatedAt = new Date();
      await UserModel.findByIdAndUpdate(
        objectId,
        { $set: personalUpdates },
        { new: true, runValidators: true },
      ).lean<UserDocument | null>();
    }

    if (professional) {
      if (existing.role !== "OPERATOR") {
        throw new AppError(
          "Professional profile fields are only available for doctors",
          403,
        );
      }

      const application = await OperatorApplicationModel.findOne({
        userId: objectId,
      }).lean<OperatorApplicationDocument | null>();

      if (!application) {
        throw new AppError("Operator application not found", 404);
      }

      await OperatorApplicationModel.findByIdAndUpdate(
        application._id,
        {
          $set: {
            ...professional,
            updatedAt: new Date(),
          },
        },
        { new: true, runValidators: true },
      ).lean<OperatorApplicationDocument | null>();
    }

    return loadProfile(userId);
  },
};
