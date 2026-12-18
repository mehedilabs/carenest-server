import { Types } from "mongoose";
import {
  AppointmentModel,
  type AppointmentStatus,
} from "../models/appointment.model.js";
import { PaymentModel } from "../models/payment.model.js";
import { UserModel } from "../models/user.model.js";
import { AppError } from "../utils/app-error.js";
import { getCurrentDhakaDateTime } from "./doctor.service.js";

export interface MonthlyOperatorStat {
  month: string;
  appointmentCount: number;
  completedCount: number;
  revenue: number;
  paidTransactions: number;
}

export interface PatientPaymentDetailDto {
  paymentId: string;
  appointmentId: string;
  patientId: string;
  patientName: string;
  amount: number;
  currency: string;
  paidAt: string;
  appointmentDate: string;
  appointmentStartTime: string;
  appointmentEndTime: string;
  appointmentMode: string;
  transactionRef: string | null;
}

export interface OperatorAnalyticsDto {
  totalAppointments: number;
  todayAppointments: number;
  uniquePatients: number;
  completedAppointments: number;
  inProgressAppointments: number;
  confirmedAppointments: number;
  cancelledAppointments: number;
  totalRevenue: number;
  paidTransactions: number;
  currency: string;
  averageRating: number | null;
  ratingCount: number;
  monthlyStats: MonthlyOperatorStat[];
  patientPayments: PatientPaymentDetailDto[];
}

export interface AnalyticsService {
  getOperatorAnalytics(doctorId: string): Promise<OperatorAnalyticsDto>;
}

interface RevenueAggregateRow {
  totalRevenue: number;
  paidTransactions: number;
  currency?: string;
}

interface MonthlyAppointmentRow {
  month: string;
  appointmentCount: number;
  completedCount: number;
}

interface MonthlyRevenueRow {
  month: string;
  revenue: number;
  transactions: number;
}

interface StatusSummaryRow {
  status: AppointmentStatus;
  count: number;
  uniquePatients: Types.ObjectId[];
}

interface RatingSummaryRow {
  averageRating: number;
  ratingCount: number;
}

interface TodayCountRow {
  count: number;
}

interface PatientPaymentRow {
  paymentId: Types.ObjectId;
  appointmentId: Types.ObjectId;
  patientId: Types.ObjectId;
  patientName: string;
  amount: number;
  currency: string;
  paidAt: Date;
  appointmentDate: string;
  appointmentStartTime: string;
  appointmentEndTime: string;
  appointmentMode: string;
  transactionRef: string | null;
}

export function createAnalyticsService(): AnalyticsService {
  return {
    async getOperatorAnalytics(doctorId: string): Promise<OperatorAnalyticsDto> {
      if (!Types.ObjectId.isValid(doctorId)) {
        throw new AppError("Invalid doctor ID", 400);
      }
      const doctorObjectId = new Types.ObjectId(doctorId);

      const doctor = await UserModel.findOne(
        { _id: doctorObjectId, role: "OPERATOR", operatorVerified: true },
        { _id: 1 },
      ).lean<{ _id: Types.ObjectId } | null>();

      if (!doctor) {
        throw new AppError(
          "Forbidden: only verified doctors can access operator analytics",
          403,
          "FORBIDDEN_OPERATOR",
        );
      }

      const todayDhaka = getCurrentDhakaDateTime().date;

      const [
        revenueRows,
        monthlyAppointmentRows,
        monthlyRevenueRows,
        statusRows,
        ratingRows,
        todayRows,
        patientPaymentRows,
      ] = await Promise.all([
        PaymentModel.aggregate<RevenueAggregateRow>([
          { $match: { doctorId: doctorObjectId, status: "PAID" } },
          {
            $group: {
              _id: null,
              totalRevenue: { $sum: "$amount" },
              paidTransactions: { $sum: 1 },
              currency: { $first: "$currency" },
            },
          },
          {
            $project: {
              _id: 0,
              totalRevenue: 1,
              paidTransactions: 1,
              currency: 1,
            },
          },
        ]),
        AppointmentModel.aggregate<MonthlyAppointmentRow>([
          {
            $match: {
              doctorId: doctorObjectId,
              status: {
                $in: ["PENDING", "CONFIRMED", "IN_PROGRESS", "COMPLETED"],
              },
            },
          },
          {
            $group: {
              _id: { $substrBytes: ["$date", 0, 7] },
              appointmentCount: { $sum: 1 },
              completedCount: {
                $sum: {
                  $cond: [{ $eq: ["$status", "COMPLETED"] }, 1, 0],
                },
              },
            },
          },
          { $sort: { _id: 1 } },
          {
            $project: {
              _id: 0,
              month: "$_id",
              appointmentCount: 1,
              completedCount: 1,
            },
          },
        ]),
        PaymentModel.aggregate<MonthlyRevenueRow>([
          { $match: { doctorId: doctorObjectId, status: "PAID" } },
          {
            $group: {
              _id: {
                $dateToString: {
                  format: "%Y-%m",
                  date: { $ifNull: ["$paidAt", "$createdAt"] },
                  timezone: "Asia/Dhaka",
                },
              },
              revenue: { $sum: "$amount" },
              transactions: { $sum: 1 },
            },
          },
          { $sort: { _id: 1 } },
          {
            $project: {
              _id: 0,
              month: "$_id",
              revenue: 1,
              transactions: 1,
            },
          },
        ]),
        AppointmentModel.aggregate<StatusSummaryRow>([
          { $match: { doctorId: doctorObjectId } },
          {
            $group: {
              _id: "$status",
              count: { $sum: 1 },
              uniquePatients: { $addToSet: "$patientId" },
            },
          },
          {
            $project: {
              _id: 0,
              status: "$_id",
              count: 1,
              uniquePatients: 1,
            },
          },
        ]),
        AppointmentModel.aggregate<RatingSummaryRow>([
          {
            $match: {
              doctorId: doctorObjectId,
              patientRating: { $gte: 1, $lte: 5 },
            },
          },
          {
            $group: {
              _id: null,
              averageRating: { $avg: "$patientRating" },
              ratingCount: { $sum: 1 },
            },
          },
          {
            $project: {
              _id: 0,
              averageRating: { $round: ["$averageRating", 2] },
              ratingCount: 1,
            },
          },
        ]),
        AppointmentModel.aggregate<TodayCountRow>([
          {
            $match: {
              doctorId: doctorObjectId,
              date: todayDhaka,
              status: {
                $in: ["PENDING", "CONFIRMED", "IN_PROGRESS", "COMPLETED"],
              },
            },
          },
          {
            $group: {
              _id: null,
              count: { $sum: 1 },
            },
          },
          {
            $project: {
              _id: 0,
              count: 1,
            },
          },
        ]),
        PaymentModel.aggregate<PatientPaymentRow>([
          { $match: { doctorId: doctorObjectId, status: "PAID" } },
          {
            $lookup: {
              from: "appointments",
              localField: "appointmentId",
              foreignField: "_id",
              as: "appointment",
            },
          },
          { $unwind: "$appointment" },
          { $sort: { paidAt: -1, createdAt: -1 } },
          { $limit: 100 },
          {
            $project: {
              _id: 0,
              paymentId: "$_id",
              appointmentId: 1,
              patientId: 1,
              patientName: "$appointment.patientName",
              amount: 1,
              currency: 1,
              paidAt: { $ifNull: ["$paidAt", "$createdAt"] },
              appointmentDate: "$appointment.date",
              appointmentStartTime: "$appointment.startTime",
              appointmentEndTime: "$appointment.endTime",
              appointmentMode: "$appointment.mode",
              transactionRef: { $ifNull: ["$transactionRef", null] },
            },
          },
        ]),
      ]);

      const statusCounts = new Map<AppointmentStatus, number>();
      const uniquePatientIds = new Set<string>();

      for (const row of statusRows) {
        statusCounts.set(row.status, row.count);
        if (
          row.status === "PENDING" ||
          row.status === "CONFIRMED" ||
          row.status === "IN_PROGRESS" ||
          row.status === "COMPLETED"
        ) {
          for (const patientId of row.uniquePatients ?? []) {
            uniquePatientIds.add(patientId.toString());
          }
        }
      }

      const confirmedAppointments =
        (statusCounts.get("CONFIRMED") ?? 0) +
        (statusCounts.get("PENDING") ?? 0);
      const inProgressAppointments = statusCounts.get("IN_PROGRESS") ?? 0;
      const completedAppointments = statusCounts.get("COMPLETED") ?? 0;
      const cancelledAppointments = statusCounts.get("CANCELLED") ?? 0;
      const totalAppointments =
        confirmedAppointments + inProgressAppointments + completedAppointments;

      const monthlyMap = new Map<string, MonthlyOperatorStat>();
      for (const row of monthlyAppointmentRows) {
        monthlyMap.set(row.month, {
          month: row.month,
          appointmentCount: row.appointmentCount,
          completedCount: row.completedCount,
          revenue: 0,
          paidTransactions: 0,
        });
      }
      for (const row of monthlyRevenueRows) {
        const existing = monthlyMap.get(row.month) ?? {
          month: row.month,
          appointmentCount: 0,
          completedCount: 0,
          revenue: 0,
          paidTransactions: 0,
        };
        existing.revenue = row.revenue;
        existing.paidTransactions = row.transactions;
        monthlyMap.set(row.month, existing);
      }

      const monthlyStats = Array.from(monthlyMap.values()).sort((a, b) =>
        a.month.localeCompare(b.month),
      );

      const revenueSummary = revenueRows[0];
      const ratingSummary = ratingRows[0];

      return {
        totalAppointments,
        todayAppointments: todayRows[0]?.count ?? 0,
        uniquePatients: uniquePatientIds.size,
        completedAppointments,
        inProgressAppointments,
        confirmedAppointments,
        cancelledAppointments,
        totalRevenue: revenueSummary?.totalRevenue ?? 0,
        paidTransactions: revenueSummary?.paidTransactions ?? 0,
        currency: (revenueSummary?.currency || "bdt").toUpperCase(),
        averageRating: ratingSummary ? ratingSummary.averageRating : null,
        ratingCount: ratingSummary ? ratingSummary.ratingCount : 0,
        monthlyStats,
        patientPayments: patientPaymentRows.map((row) => ({
          paymentId: row.paymentId.toString(),
          appointmentId: row.appointmentId.toString(),
          patientId: row.patientId.toString(),
          patientName: row.patientName,
          amount: row.amount,
          currency: (row.currency || "bdt").toUpperCase(),
          paidAt: row.paidAt.toISOString(),
          appointmentDate: row.appointmentDate,
          appointmentStartTime: row.appointmentStartTime,
          appointmentEndTime: row.appointmentEndTime,
          appointmentMode: row.appointmentMode,
          transactionRef: row.transactionRef,
        })),
      };
    },
  };
}

export const analyticsService: AnalyticsService = createAnalyticsService();
