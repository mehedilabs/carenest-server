import mongoose, { Types } from "mongoose";
import {
  AppointmentModel,
  type AppointmentDocument,
  type AppointmentStatus,
} from "../models/appointment.model.js";
import { OperatorApplicationModel } from "../models/operator-application.model.js";
import { SlotModel, type SlotDocument, type SlotMode } from "../models/slot.model.js";
import { UserModel } from "../models/user.model.js";
import { AppError } from "../utils/app-error.js";
import { getTodayDateString } from "./slot.service.js";

export interface AppointmentDto {
  id: string;
  patientId: string;
  doctorId: string;
  slotId: string;
  doctorName: string;
  patientName: string;
  date: string;
  startTime: string;
  endTime: string;
  consultationFee: number;
  mode: SlotMode;
  status: AppointmentStatus;
  cancelledAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AppointmentService {
  bookAppointment(patientId: string, slotId: string): Promise<AppointmentDto>;
  listMyAppointments(patientId: string): Promise<AppointmentDto[]>;
  cancelAppointment(
    patientId: string,
    appointmentId: string,
  ): Promise<AppointmentDto>;
}

function parseObjectId(id: string, label: string): Types.ObjectId {
  if (!Types.ObjectId.isValid(id)) {
    throw new AppError(`Invalid ${label}`, 400);
  }
  return new Types.ObjectId(id);
}

function mapAppointmentDto(appointment: AppointmentDocument): AppointmentDto {
  return {
    id: appointment._id.toString(),
    patientId: appointment.patientId.toString(),
    doctorId: appointment.doctorId.toString(),
    slotId: appointment.slotId.toString(),
    doctorName: appointment.doctorName,
    patientName: appointment.patientName,
    date: appointment.date,
    startTime: appointment.startTime,
    endTime: appointment.endTime,
    consultationFee: appointment.consultationFee,
    mode: appointment.mode,
    status: appointment.status,
    cancelledAt: appointment.cancelledAt
      ? appointment.cancelledAt.toISOString()
      : null,
    createdAt: appointment.createdAt.toISOString(),
    updatedAt: appointment.updatedAt.toISOString(),
  };
}

function isDuplicateKeyError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: unknown }).code === 11000
  );
}

export const appointmentService: AppointmentService = {
  async bookAppointment(
    patientId: string,
    slotId: string,
  ): Promise<AppointmentDto> {
    const patientObjectId = parseObjectId(patientId, "patient ID");
    const slotObjectId = parseObjectId(slotId, "slot ID");

    const session = await mongoose.startSession();
    try {
      let createdDto: AppointmentDto | null = null;

      await session.withTransaction(async () => {
        const patient = await UserModel.findOne(
          { _id: patientObjectId, role: "USER" },
          { name: 1, role: 1 },
        )
          .session(session)
          .lean<{ name: string } | null>();

        if (!patient) {
          throw new AppError(
            "Forbidden: only registered patient accounts can book appointments",
            403,
          );
        }

        const reservedSlot = await SlotModel.findOneAndUpdate(
          { _id: slotObjectId, isBooked: false },
          { $set: { isBooked: true } },
          { returnDocument: "after", session },
        ).lean<SlotDocument | null>();

        if (!reservedSlot) {
          const existingSlot = await SlotModel.findById(slotObjectId)
            .session(session)
            .lean<SlotDocument | null>();

          if (!existingSlot) {
            throw new AppError("Consultation slot not found", 404);
          }

          throw new AppError("Consultation slot is already booked", 409);
        }

        if (reservedSlot.date < getTodayDateString()) {
          throw new AppError(
            "Consultation slot is in the past and cannot be booked",
            409,
          );
        }

        const doctor = await UserModel.findOne(
          {
            _id: reservedSlot.doctorId,
            role: "OPERATOR",
            operatorVerified: true,
          },
          { name: 1 },
        )
          .session(session)
          .lean<{ name: string } | null>();

        const approvedApplication = await OperatorApplicationModel.findOne(
          { userId: reservedSlot.doctorId, status: "APPROVED" },
          { _id: 1 },
        )
          .session(session)
          .lean<{ _id: Types.ObjectId } | null>();

        if (!doctor || !approvedApplication) {
          throw new AppError(
            "Doctor is not verified or approved for booking",
            409,
          );
        }

        const [appointment] = await AppointmentModel.create(
          [
            {
              patientId: patientObjectId,
              doctorId: reservedSlot.doctorId,
              slotId: reservedSlot._id,
              doctorName: doctor.name,
              patientName: patient.name,
              date: reservedSlot.date,
              startTime: reservedSlot.startTime,
              endTime: reservedSlot.endTime,
              consultationFee: reservedSlot.consultationFee,
              mode: reservedSlot.mode,
              status: "PENDING",
              cancelledAt: null,
            },
          ],
          { session },
        );

        if (!appointment) {
          throw new AppError("Failed to create appointment", 500);
        }

        createdDto = mapAppointmentDto(appointment);
      });

      if (!createdDto) {
        throw new AppError("Failed to create appointment", 500);
      }

      return createdDto;
    } catch (error) {
      if (isDuplicateKeyError(error)) {
        throw new AppError("Consultation slot is already booked", 409);
      }
      throw error;
    } finally {
      await session.endSession();
    }
  },

  async listMyAppointments(patientId: string): Promise<AppointmentDto[]> {
    const patientObjectId = parseObjectId(patientId, "patient ID");

    const patient = await UserModel.findOne(
      { _id: patientObjectId, role: "USER" },
      { _id: 1 },
    ).lean<{ _id: Types.ObjectId } | null>();

    if (!patient) {
      throw new AppError(
        "Forbidden: only registered patient accounts can view appointments",
        403,
      );
    }

    const appointments = await AppointmentModel.find({
      patientId: patientObjectId,
    })
      .sort({ createdAt: -1 })
      .lean<AppointmentDocument[]>();

    return appointments.map(mapAppointmentDto);
  },

  async cancelAppointment(
    patientId: string,
    appointmentId: string,
  ): Promise<AppointmentDto> {
    const patientObjectId = parseObjectId(patientId, "patient ID");
    const appointmentObjectId = parseObjectId(appointmentId, "appointment ID");

    const session = await mongoose.startSession();
    try {
      let cancelledDto: AppointmentDto | null = null;

      await session.withTransaction(async () => {
        const existing = await AppointmentModel.findById(appointmentObjectId)
          .session(session)
          .lean<AppointmentDocument | null>();

        if (!existing) {
          throw new AppError("Appointment not found", 404);
        }

        if (existing.patientId.toString() !== patientObjectId.toString()) {
          throw new AppError(
            "Forbidden: you do not have permission to cancel this appointment",
            403,
          );
        }

        if (existing.status === "CANCELLED") {
          throw new AppError("Appointment is already cancelled", 409);
        }

        if (existing.status !== "PENDING") {
          throw new AppError(
            `Only pending appointments can be cancelled (current status: ${existing.status})`,
            409,
          );
        }

        const now = new Date();
        const updatedAppointment = await AppointmentModel.findOneAndUpdate(
          {
            _id: appointmentObjectId,
            patientId: patientObjectId,
            status: "PENDING",
          },
          {
            $set: {
              status: "CANCELLED",
              cancelledAt: now,
            },
          },
          { returnDocument: "after", session },
        ).lean<AppointmentDocument | null>();

        if (!updatedAppointment) {
          throw new AppError(
            "Appointment could not be cancelled because its status changed",
            409,
          );
        }

        await SlotModel.findOneAndUpdate(
          { _id: existing.slotId, isBooked: true },
          { $set: { isBooked: false } },
          { returnDocument: "after", session },
        );

        cancelledDto = mapAppointmentDto(updatedAppointment);
      });

      if (!cancelledDto) {
        throw new AppError("Failed to cancel appointment", 500);
      }

      return cancelledDto;
    } finally {
      await session.endSession();
    }
  },
};
