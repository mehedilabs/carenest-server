import {
  OperatorApplicationModel,
  type OperatorApplicationDocument,
} from "../models/operator-application.model.js";
import { UserModel, type UserDocument } from "../models/user.model.js";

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

export interface DoctorService {
  listApprovedDoctors(): Promise<PublicDoctorDto[]>;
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
): PublicDoctorDto[] {
  const verifiedOperatorById = new Map<
    string,
    Pick<UserDocument, "_id" | "name" | "image" | "role" | "operatorVerified">
  >();

  for (const user of users) {
    if (user.role === "OPERATOR" && user.operatorVerified === true) {
      verifiedOperatorById.set(user._id.toString(), user);
    }
  }

  const doctors: PublicDoctorDto[] = [];

  for (const application of applications) {
    if (application.status !== "APPROVED") {
      continue;
    }

    const user = verifiedOperatorById.get(application.userId.toString());
    if (!user) {
      continue;
    }

    doctors.push({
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

  return doctors;
}

export const doctorService: DoctorService = {
  async listApprovedDoctors(): Promise<PublicDoctorDto[]> {
    const approvedApplications = await OperatorApplicationModel.find(
      { status: "APPROVED" },
      {
        userId: 1,
        status: 1,
        department: 1,
        specialtyTitle: 1,
        clinicAffiliation: 1,
        city: 1,
        consultationFee: 1,
      },
    )
      .sort({ updatedAt: -1 })
      .lean<OperatorApplicationDocument[]>();

    if (approvedApplications.length === 0) {
      return [];
    }

    const userIds = approvedApplications.map((app) => app.userId);
    const verifiedOperators = await UserModel.find(
      {
        _id: { $in: userIds },
        role: "OPERATOR",
        operatorVerified: true,
      },
      { name: 1, image: 1, role: 1, operatorVerified: 1 },
    ).lean<UserDocument[]>();

    return buildPublicDoctors(approvedApplications, verifiedOperators);
  },
};
