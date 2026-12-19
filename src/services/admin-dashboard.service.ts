import mongoose, { Types } from "mongoose";
import {
  AppointmentModel,
  type AppointmentDocument,
  type AppointmentStatus,
  type AttendanceStatus,
} from "../models/appointment.model.js";
import { OperatorApplicationModel } from "../models/operator-application.model.js";
import {
  PaymentModel,
  type PaymentDocument,
  type PaymentStatus,
} from "../models/payment.model.js";
import { UserModel, type UserDocument } from "../models/user.model.js";
import { USER_ROLES, type UserRole } from "../types/auth.js";
import { AppError } from "../utils/app-error.js";

export const ADMIN_ACCOUNT_STATUSES = ["ACTIVE", "SUSPENDED"] as const;
export type AdminAccountStatus = (typeof ADMIN_ACCOUNT_STATUSES)[number];

export interface AdminUserDto {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  image: string | null;
  role: UserRole;
  operatorVerified: boolean;
  suspended: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface AdminPaginationDto {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export interface AdminAppointmentDto {
  id: string;
  patientName: string;
  doctorName: string;
  date: string;
  startTime: string;
  endTime: string;
  mode: string;
  status: AppointmentStatus;
  consultationFee: number;
  createdAt: string;
}

export interface AdminTopSpecialtyDto {
  department: string;
  appointmentCount: number;
  doctorCount: number;
}

export interface AdminOverviewDto {
  totalUsers: number;
  totalPatients: number;
  totalDoctors: number;
  verifiedDoctors: number;
  suspendedUsers: number;
  totalAppointments: number;
  activeAppointments: number;
  completedAppointments: number;
  pendingApplications: number;
  totalRevenue: number;
  paidTransactions: number;
  currency: string;
  topSpecialties: AdminTopSpecialtyDto[];
  recentAppointments: AdminAppointmentDto[];
}

export interface AdminTransactionDto {
  id: string;
  appointmentId: string;
  patientId: string;
  doctorId: string;
  amount: number;
  currency: string;
  stripeCheckoutSessionId: string;
  stripePaymentIntentId: string | null;
  status: PaymentStatus;
  refundStatus: "NONE" | "PENDING" | "SUCCEEDED" | "FAILED";
  stripeRefundId: string | null;
  refundReason: string | null;
  transactionRef: string | null;
  paidAt: string | null;
  refundedAt: string | null;
  dismissedAt: string | null;
  doctorName: string | null;
  patientName: string | null;
  appointmentDate: string | null;
  appointmentStartTime: string | null;
  appointmentEndTime: string | null;
  appointmentMode: string | null;
  paymentMethod: string;
  createdAt: string;
  updatedAt: string;
}

export interface AdminAppointmentPaymentDto {
  id: string;
  amount: number;
  currency: string;
  status: PaymentStatus;
  refundStatus: "NONE" | "PENDING" | "SUCCEEDED" | "FAILED";
  transactionRef: string | null;
  stripePaymentIntentId: string | null;
  stripeCheckoutSessionId: string;
  paidAt: string | null;
  refundedAt: string | null;
  paymentMethod: string;
}

export interface AdminManagedAppointmentDto {
  id: string;
  patientId: string;
  doctorId: string;
  patientName: string;
  doctorName: string;
  date: string;
  startTime: string;
  endTime: string;
  mode: string;
  status: AppointmentStatus;
  attendanceStatus: AttendanceStatus;
  consultationFee: number;
  payment: AdminAppointmentPaymentDto | null;
  createdAt: string;
  updatedAt: string;
}

export interface AdminUsersQuery {
  search?: string | undefined;
  role?: UserRole | undefined;
  accountStatus?: AdminAccountStatus | undefined;
  page?: number | undefined;
  limit?: number | undefined;
}

export interface AdminTransactionsQuery {
  search?: string | undefined;
  status?: PaymentStatus | undefined;
  page?: number | undefined;
  limit?: number | undefined;
}

export interface AdminAppointmentsQuery {
  search?: string | undefined;
  status?: AppointmentStatus | undefined;
  page?: number | undefined;
  limit?: number | undefined;
}

export interface PaginatedAdminUsersDto {
  users: AdminUserDto[];
  pagination: AdminPaginationDto;
}

export interface PaginatedAdminTransactionsDto {
  transactions: AdminTransactionDto[];
  pagination: AdminPaginationDto;
}

export interface PaginatedAdminAppointmentsDto {
  appointments: AdminManagedAppointmentDto[];
  pagination: AdminPaginationDto;
}

export interface AdminDashboardService {
  getOverview(): Promise<AdminOverviewDto>;
  listUsers(query?: AdminUsersQuery): Promise<PaginatedAdminUsersDto>;
  listAppointments(
    query?: AdminAppointmentsQuery,
  ): Promise<PaginatedAdminAppointmentsDto>;
  updateUserRole(
    userId: string,
    role: UserRole,
    adminUserId: string,
  ): Promise<AdminUserDto>;
  setDoctorVerification(
    userId: string,
    operatorVerified: boolean,
  ): Promise<AdminUserDto>;
  setUserSuspension(
    userId: string,
    suspended: boolean,
    adminUserId: string,
  ): Promise<AdminUserDto>;
  listTransactions(
    query?: AdminTransactionsQuery,
  ): Promise<PaginatedAdminTransactionsDto>;
}

function parseObjectId(id: string, label: string): Types.ObjectId {
  if (!Types.ObjectId.isValid(id)) {
    throw new AppError(`Invalid ${label}`, 400);
  }

  return new Types.ObjectId(id);
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function toIsoString(value: Date | string | null | undefined): string | null {
  if (!value) {
    return null;
  }

  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function mapUserDto(user: UserDocument): AdminUserDto {
  return {
    id: user._id.toString(),
    name: user.name,
    email: user.email,
    phone: user.phone ?? null,
    image: user.image ?? null,
    role: user.role,
    operatorVerified: Boolean(user.operatorVerified),
    suspended: Boolean(user.suspended),
    createdAt: toIsoString(user.createdAt) ?? new Date(0).toISOString(),
    updatedAt: toIsoString(user.updatedAt) ?? new Date(0).toISOString(),
  };
}

function mapAppointmentDto(
  appointment: AppointmentDocument,
): AdminAppointmentDto {
  return {
    id: appointment._id.toString(),
    patientName: appointment.patientName,
    doctorName: appointment.doctorName,
    date: appointment.date,
    startTime: appointment.startTime,
    endTime: appointment.endTime,
    mode: appointment.mode,
    status: appointment.status,
    consultationFee: appointment.consultationFee,
    createdAt:
      toIsoString(appointment.createdAt) ?? new Date(0).toISOString(),
  };
}

function mapTransactionDto(
  payment: PaymentDocument,
  appointment:
    | {
        patientName?: string;
        doctorName?: string;
        date?: string;
        startTime?: string;
        endTime?: string;
        mode?: string;
      }
    | undefined,
): AdminTransactionDto {
  return {
    id: payment._id.toString(),
    appointmentId: payment.appointmentId.toString(),
    patientId: payment.patientId.toString(),
    doctorId: payment.doctorId.toString(),
    amount: payment.amount,
    currency: payment.currency,
    stripeCheckoutSessionId: payment.stripeCheckoutSessionId,
    stripePaymentIntentId: payment.stripePaymentIntentId ?? null,
    status: payment.status,
    refundStatus: payment.refundStatus,
    stripeRefundId: payment.stripeRefundId ?? null,
    refundReason: payment.refundReason ?? null,
    transactionRef: payment.transactionRef ?? null,
    paidAt: toIsoString(payment.paidAt),
    refundedAt: toIsoString(payment.refundedAt),
    dismissedAt: toIsoString(payment.dismissedAt),
    doctorName: appointment?.doctorName ?? null,
    patientName: appointment?.patientName ?? null,
    appointmentDate: appointment?.date ?? null,
    appointmentStartTime: appointment?.startTime ?? null,
    appointmentEndTime: appointment?.endTime ?? null,
    appointmentMode: appointment?.mode ?? null,
    paymentMethod: "Stripe Checkout",
    createdAt:
      toIsoString(payment.createdAt) ?? new Date(0).toISOString(),
    updatedAt:
      toIsoString(payment.updatedAt) ?? new Date(0).toISOString(),
  };
}

function mapAppointmentPaymentDto(
  payment: PaymentDocument,
): AdminAppointmentPaymentDto {
  return {
    id: payment._id.toString(),
    amount: payment.amount,
    currency: payment.currency,
    status: payment.status,
    refundStatus: payment.refundStatus,
    transactionRef: payment.transactionRef ?? null,
    stripePaymentIntentId: payment.stripePaymentIntentId ?? null,
    stripeCheckoutSessionId: payment.stripeCheckoutSessionId,
    paidAt: toIsoString(payment.paidAt),
    refundedAt: toIsoString(payment.refundedAt),
    paymentMethod: "Stripe Checkout",
  };
}

function mapAdminAppointmentDto(
  appointment: AppointmentDocument,
  payment: PaymentDocument | undefined,
): AdminManagedAppointmentDto {
  return {
    id: appointment._id.toString(),
    patientId: appointment.patientId.toString(),
    doctorId: appointment.doctorId.toString(),
    patientName: appointment.patientName,
    doctorName: appointment.doctorName,
    date: appointment.date,
    startTime: appointment.startTime,
    endTime: appointment.endTime,
    mode: appointment.mode,
    status: appointment.status,
    attendanceStatus: appointment.attendanceStatus ?? "NOT_MARKED",
    consultationFee: appointment.consultationFee,
    payment: payment ? mapAppointmentPaymentDto(payment) : null,
    createdAt:
      toIsoString(appointment.createdAt) ?? new Date(0).toISOString(),
    updatedAt:
      toIsoString(appointment.updatedAt) ?? new Date(0).toISOString(),
  };
}

interface TopSpecialtyAggregateRow {
  _id: string;
  appointmentCount: number;
  doctorCount: number;
}

interface RevenueAggregateRow {
  totalRevenue: number;
  paidTransactions: number;
  currency?: string;
}

const ACTIVE_APPOINTMENT_STATUSES: AppointmentStatus[] = [
  "PENDING",
  "CONFIRMED",
  "IN_PROGRESS",
];

export const adminDashboardService: AdminDashboardService = {
  async getOverview(): Promise<AdminOverviewDto> {
    const [
      totalUsers,
      totalPatients,
      totalDoctors,
      verifiedDoctors,
      suspendedUsers,
      totalAppointments,
      activeAppointments,
      completedAppointments,
      pendingApplications,
      revenueRows,
      topSpecialtyRows,
      recentAppointmentDocs,
    ] = await Promise.all([
      UserModel.countDocuments(),
      UserModel.countDocuments({ role: "USER" }),
      UserModel.countDocuments({ role: "OPERATOR" }),
      UserModel.countDocuments({ role: "OPERATOR", operatorVerified: true }),
      UserModel.countDocuments({ suspended: true }),
      AppointmentModel.countDocuments(),
      AppointmentModel.countDocuments({
        status: { $in: ACTIVE_APPOINTMENT_STATUSES },
      }),
      AppointmentModel.countDocuments({ status: "COMPLETED" }),
      OperatorApplicationModel.countDocuments({ status: "PENDING" }),
      PaymentModel.aggregate<RevenueAggregateRow>([
        { $match: { status: "PAID" } },
        {
          $group: {
            _id: null,
            totalRevenue: { $sum: "$amount" },
            paidTransactions: { $sum: 1 },
            currency: { $first: "$currency" },
          },
        },
      ]),
      AppointmentModel.aggregate<TopSpecialtyAggregateRow>([
        {
          $match: {
            status: {
              $in: ["PENDING", "CONFIRMED", "IN_PROGRESS", "COMPLETED"],
            },
          },
        },
        {
          $group: {
            _id: "$doctorId",
            appointmentCount: { $sum: 1 },
          },
        },
        {
          $lookup: {
            from: "operatorApplications",
            let: { doctorId: "$_id" },
            pipeline: [
              {
                $match: {
                  $expr: {
                    $and: [
                      { $eq: ["$userId", "$$doctorId"] },
                      { $eq: ["$status", "APPROVED"] },
                    ],
                  },
                },
              },
              { $sort: { reviewedAt: -1, createdAt: -1 } },
              { $limit: 1 },
              { $project: { department: 1, _id: 0 } },
            ],
            as: "application",
          },
        },
        {
          $unwind: {
            path: "$application",
            preserveNullAndEmptyArrays: true,
          },
        },
        {
          $group: {
            _id: { $ifNull: ["$application.department", "General Medicine"] },
            appointmentCount: { $sum: "$appointmentCount" },
            doctorCount: { $sum: 1 },
          },
        },
        { $sort: { appointmentCount: -1, _id: 1 } },
        { $limit: 6 },
      ]),
      AppointmentModel.find()
        .sort({ createdAt: -1 })
        .limit(6)
        .lean<AppointmentDocument[]>(),
    ]);

    const revenue = revenueRows[0];

    return {
      totalUsers,
      totalPatients,
      totalDoctors,
      verifiedDoctors,
      suspendedUsers,
      totalAppointments,
      activeAppointments,
      completedAppointments,
      pendingApplications,
      totalRevenue: revenue?.totalRevenue ?? 0,
      paidTransactions: revenue?.paidTransactions ?? 0,
      currency: revenue?.currency ?? "bdt",
      topSpecialties: topSpecialtyRows.map((row) => ({
        department: row._id,
        appointmentCount: row.appointmentCount,
        doctorCount: row.doctorCount,
      })),
      recentAppointments: recentAppointmentDocs.map(mapAppointmentDto),
    };
  },

  async listUsers(
    query: AdminUsersQuery = {},
  ): Promise<PaginatedAdminUsersDto> {
    const page = Math.max(1, Math.floor(query.page ?? 1));
    const limit = Math.min(50, Math.max(1, Math.floor(query.limit ?? 20)));
    const filter: Record<string, unknown> = {};

    if (query.role && USER_ROLES.includes(query.role)) {
      filter.role = query.role;
    }

    if (query.accountStatus === "SUSPENDED") {
      filter.suspended = true;
    } else if (query.accountStatus === "ACTIVE") {
      filter.suspended = { $ne: true };
    }

    const search = query.search?.trim();
    if (search) {
      const regex = new RegExp(escapeRegex(search), "i");
      filter.$or = [
        { name: regex },
        { email: regex },
        { phone: regex },
      ];
    }

    const [total, users] = await Promise.all([
      UserModel.countDocuments(filter),
      UserModel.find(filter)
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean<UserDocument[]>(),
    ]);

    return {
      users: users.map(mapUserDto),
      pagination: {
        page,
        limit,
        total,
        totalPages: total === 0 ? 0 : Math.ceil(total / limit),
      },
    };
  },

  async listAppointments(
    query: AdminAppointmentsQuery = {},
  ): Promise<PaginatedAdminAppointmentsDto> {
    const page = Math.max(1, Math.floor(query.page ?? 1));
    const limit = Math.min(50, Math.max(1, Math.floor(query.limit ?? 20)));
    const filter: Record<string, unknown> = {};

    if (query.status) {
      filter.status = query.status;
    }

    const search = query.search?.trim();
    if (search) {
      const regex = new RegExp(escapeRegex(search), "i");
      filter.$or = [
        { patientName: regex },
        { doctorName: regex },
        { date: regex },
      ];
    }

    const [total, appointments] = await Promise.all([
      AppointmentModel.countDocuments(filter),
      AppointmentModel.find(filter)
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean<AppointmentDocument[]>(),
    ]);

    if (appointments.length === 0) {
      return {
        appointments: [],
        pagination: {
          page,
          limit,
          total,
          totalPages: total === 0 ? 0 : Math.ceil(total / limit),
        },
      };
    }

    const appointmentIds = appointments.map((appointment) => appointment._id);
    const payments = await PaymentModel.find({
      appointmentId: { $in: appointmentIds },
    })
      .sort({ createdAt: -1 })
      .lean<PaymentDocument[]>();

    const paymentByAppointment = new Map<string, PaymentDocument>();
    for (const payment of payments) {
      const appointmentId = payment.appointmentId.toString();
      if (!paymentByAppointment.has(appointmentId)) {
        paymentByAppointment.set(appointmentId, payment);
      }
    }

    return {
      appointments: appointments.map((appointment) =>
        mapAdminAppointmentDto(
          appointment,
          paymentByAppointment.get(appointment._id.toString()),
        ),
      ),
      pagination: {
        page,
        limit,
        total,
        totalPages: total === 0 ? 0 : Math.ceil(total / limit),
      },
    };
  },

  async updateUserRole(
    userId: string,
    role: UserRole,
    adminUserId: string,
  ): Promise<AdminUserDto> {
    const userObjectId = parseObjectId(userId, "user ID");
    const adminObjectId = parseObjectId(adminUserId, "admin user ID");

    if (userObjectId.equals(adminObjectId)) {
      throw new AppError("You cannot change your own role", 409);
    }

    const existing = await UserModel.findById(userObjectId).lean<
      UserDocument | null
    >();

    if (!existing) {
      throw new AppError("User not found", 404);
    }

    if (existing.role === role) {
      return mapUserDto(existing);
    }

    if (existing.role === "ADMIN" && role !== "ADMIN") {
      const adminCount = await UserModel.countDocuments({ role: "ADMIN" });
      if (adminCount <= 1) {
        throw new AppError("At least one administrator account is required", 409);
      }
    }

    const nextOperatorVerified =
      role === "OPERATOR" && existing.role === "OPERATOR"
        ? Boolean(existing.operatorVerified)
        : false;

    const updated = await UserModel.findByIdAndUpdate(
      userObjectId,
      {
        $set: {
          role,
          operatorVerified: nextOperatorVerified,
          updatedAt: new Date(),
        },
      },
      { new: true },
    ).lean<UserDocument | null>();

    if (!updated) {
      throw new AppError("Failed to update user role", 500);
    }

    return mapUserDto(updated);
  },

  async setDoctorVerification(
    userId: string,
    operatorVerified: boolean,
  ): Promise<AdminUserDto> {
    const userObjectId = parseObjectId(userId, "user ID");
    const existing = await UserModel.findById(userObjectId).lean<
      UserDocument | null
    >();

    if (!existing) {
      throw new AppError("User not found", 404);
    }

    if (existing.role !== "OPERATOR") {
      throw new AppError(
        "Only doctor / operator accounts can have verification toggled",
        409,
      );
    }

    const updated = await UserModel.findByIdAndUpdate(
      userObjectId,
      {
        $set: {
          operatorVerified,
          updatedAt: new Date(),
        },
      },
      { new: true },
    ).lean<UserDocument | null>();

    if (!updated) {
      throw new AppError("Failed to update doctor verification", 500);
    }

    return mapUserDto(updated);
  },

  async setUserSuspension(
    userId: string,
    suspended: boolean,
    adminUserId: string,
  ): Promise<AdminUserDto> {
    const userObjectId = parseObjectId(userId, "user ID");
    const adminObjectId = parseObjectId(adminUserId, "admin user ID");

    if (userObjectId.equals(adminObjectId)) {
      throw new AppError("You cannot suspend your own account", 409);
    }

    const existing = await UserModel.findById(userObjectId).lean<
      UserDocument | null
    >();

    if (!existing) {
      throw new AppError("User not found", 404);
    }

    if (existing.role === "ADMIN") {
      throw new AppError("Administrator accounts cannot be suspended", 409);
    }

    const updated = await UserModel.findByIdAndUpdate(
      userObjectId,
      {
        $set: {
          suspended,
          updatedAt: new Date(),
        },
      },
      { new: true },
    ).lean<UserDocument | null>();

    if (!updated) {
      throw new AppError("Failed to update account status", 500);
    }

    if (suspended) {
      // Revoke active sessions immediately so suspended accounts are signed out.
      await mongoose.connection
        .collection("session")
        .deleteMany({ userId: userObjectId });
    }

    return mapUserDto(updated);
  },

  async listTransactions(
    query: AdminTransactionsQuery = {},
  ): Promise<PaginatedAdminTransactionsDto> {
    const page = Math.max(1, Math.floor(query.page ?? 1));
    const limit = Math.min(50, Math.max(1, Math.floor(query.limit ?? 20)));
    const filter: Record<string, unknown> = {};

    if (query.status) {
      filter.status = query.status;
    }

    const search = query.search?.trim();
    if (search) {
      const regex = new RegExp(escapeRegex(search), "i");
      filter.$or = [
        { transactionRef: regex },
        { stripePaymentIntentId: regex },
        { stripeCheckoutSessionId: regex },
      ];
    }

    const [total, payments] = await Promise.all([
      PaymentModel.countDocuments(filter),
      PaymentModel.find(filter)
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean<PaymentDocument[]>(),
    ]);

    if (payments.length === 0) {
      return {
        transactions: [],
        pagination: {
          page,
          limit,
          total,
          totalPages: total === 0 ? 0 : Math.ceil(total / limit),
        },
      };
    }

    const appointmentIds = Array.from(
      new Set(payments.map((payment) => payment.appointmentId.toString())),
    ).map((id) => new Types.ObjectId(id));

    const relatedAppointments = await AppointmentModel.find(
      { _id: { $in: appointmentIds } },
      {
        patientName: 1,
        doctorName: 1,
        date: 1,
        startTime: 1,
        endTime: 1,
        mode: 1,
      },
    ).lean<
      {
        _id: Types.ObjectId;
        patientName?: string;
        doctorName?: string;
        date?: string;
        startTime?: string;
        endTime?: string;
        mode?: string;
      }[]
    >();

    const appointmentMap = new Map(
      relatedAppointments.map((appointment) => [
        appointment._id.toString(),
        appointment,
      ]),
    );

    return {
      transactions: payments.map((payment) =>
        mapTransactionDto(
          payment,
          appointmentMap.get(payment.appointmentId.toString()),
        ),
      ),
      pagination: {
        page,
        limit,
        total,
        totalPages: total === 0 ? 0 : Math.ceil(total / limit),
      },
    };
  },
};
