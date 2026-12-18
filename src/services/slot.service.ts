import mongoose, { Types } from "mongoose";
import { OperatorApplicationModel } from "../models/operator-application.model.js";
import {
  SlotModel,
  type SlotDocument,
  type SlotMode,
} from "../models/slot.model.js";
import { UserModel } from "../models/user.model.js";
import { AppError } from "../utils/app-error.js";

export interface SlotDto {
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
  createdAt: string;
  updatedAt: string;
}

export interface CreateSlotInput {
  date: string;
  startTime: string;
  endTime: string;
  consultationFee: number;
  mode: SlotMode;
}

export interface UpdateSlotInput {
  date?: string;
  startTime?: string;
  endTime?: string;
  consultationFee?: number;
  mode?: SlotMode;
}

export interface SlotService {
  createSlot(doctorId: string, input: CreateSlotInput): Promise<SlotDto>;
  listMySlots(doctorId: string): Promise<SlotDto[]>;
  updateSlot(
    doctorId: string,
    slotId: string,
    input: UpdateSlotInput,
  ): Promise<SlotDto>;
  deleteSlot(doctorId: string, slotId: string): Promise<{ id: string }>;
}

export function parseTimeToMinutes(time: string): number {
  const match = /^(\d{2}):(\d{2})$/.exec(time);
  if (!match) {
    throw new AppError("Invalid time format. Expected HH:mm", 400);
  }
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours < 0 || hours > 23 || minutes < 0 || minutes > 59) {
    throw new AppError("Invalid time value", 400);
  }
  return hours * 60 + minutes;
}

export function isValidCalendarDate(dateStr: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr);
  if (!match) {
    return false;
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  return (
    parsed.getUTCFullYear() === year &&
    parsed.getUTCMonth() === month - 1 &&
    parsed.getUTCDate() === day
  );
}

export function getTodayDateString(): string {
  return new Date().toISOString().slice(0, 10);
}

export function assertValidSlotSchedule(
  date: string,
  startTime: string,
  endTime: string,
): { startMinutes: number; endMinutes: number } {
  if (!isValidCalendarDate(date)) {
    throw new AppError("Invalid calendar date", 400);
  }

  if (date < getTodayDateString()) {
    throw new AppError("Slot date cannot be in the past", 400);
  }

  const startMinutes = parseTimeToMinutes(startTime);
  const endMinutes = parseTimeToMinutes(endTime);

  if (endMinutes <= startMinutes) {
    throw new AppError("End time must be later than start time", 400);
  }

  return { startMinutes, endMinutes };
}

function parseObjectId(id: string, label: string): Types.ObjectId {
  if (!Types.ObjectId.isValid(id)) {
    throw new AppError(`Invalid ${label}`, 400);
  }
  return new Types.ObjectId(id);
}

function mapSlotDto(slot: SlotDocument): SlotDto {
  return {
    id: slot._id.toString(),
    doctorId: slot.doctorId.toString(),
    doctorName: slot.doctorName,
    clinicAffiliation: slot.clinicAffiliation,
    date: slot.date,
    startTime: slot.startTime,
    endTime: slot.endTime,
    consultationFee: slot.consultationFee,
    mode: slot.mode,
    isBooked: Boolean(slot.isBooked),
    createdAt: slot.createdAt.toISOString(),
    updatedAt: slot.updatedAt.toISOString(),
  };
}

async function resolveApprovedDoctorProfile(
  doctorObjectId: Types.ObjectId,
  session?: mongoose.ClientSession,
): Promise<{ doctorName: string; clinicAffiliation: string }> {
  const userQuery = UserModel.findOne(
    { _id: doctorObjectId, role: "OPERATOR", operatorVerified: true },
    { name: 1, role: 1, operatorVerified: 1 },
  );
  if (session) {
    userQuery.session(session);
  }
  const user = await userQuery.lean<{ name: string } | null>();

  if (!user) {
    throw new AppError(
      "Forbidden: only verified OPERATOR doctors can manage slots",
      403,
    );
  }

  // Updating lastSlotMutationAt inside the transaction serializes concurrent
  // slot writes for the same doctor in MongoDB WiredTiger.
  const appQuery = OperatorApplicationModel.findOneAndUpdate(
    { userId: doctorObjectId, status: "APPROVED" },
    { $set: { lastSlotMutationAt: new Date() } },
    {
      returnDocument: "after",
      ...(session ? { session } : {}),
    },
  );
  const application = await appQuery.lean<{
    clinicAffiliation: string;
  } | null>();

  if (!application) {
    throw new AppError(
      "Forbidden: doctor application must be APPROVED to manage slots",
      403,
    );
  }

  return {
    doctorName: user.name,
    clinicAffiliation: application.clinicAffiliation,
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

export const slotService: SlotService = {
  async createSlot(
    doctorId: string,
    input: CreateSlotInput,
  ): Promise<SlotDto> {
    const doctorObjectId = parseObjectId(doctorId, "doctor ID");
    const { startMinutes, endMinutes } = assertValidSlotSchedule(
      input.date,
      input.startTime,
      input.endTime,
    );

    const session = await mongoose.startSession();
    try {
      let created: SlotDto | null = null;

      await session.withTransaction(async () => {
        const profile = await resolveApprovedDoctorProfile(
          doctorObjectId,
          session,
        );

        const overlapping = await SlotModel.findOne({
          doctorId: doctorObjectId,
          date: input.date,
          startMinutes: { $lt: endMinutes },
          endMinutes: { $gt: startMinutes },
        })
          .session(session)
          .lean<SlotDocument | null>();

        if (overlapping) {
          throw new AppError(
            "Slot overlaps with an existing consultation slot",
            409,
          );
        }

        const [doc] = await SlotModel.create(
          [
            {
              doctorId: doctorObjectId,
              doctorName: profile.doctorName,
              clinicAffiliation: profile.clinicAffiliation,
              date: input.date,
              startTime: input.startTime,
              endTime: input.endTime,
              startMinutes,
              endMinutes,
              consultationFee: input.consultationFee,
              mode: input.mode,
              isBooked: false,
            },
          ],
          { session },
        );

        if (!doc) {
          throw new AppError("Failed to create consultation slot", 500);
        }

        created = mapSlotDto(doc);
      });

      if (!created) {
        throw new AppError("Failed to create consultation slot", 500);
      }

      return created;
    } catch (error) {
      if (isDuplicateKeyError(error)) {
        throw new AppError(
          "Slot overlaps with an existing consultation slot",
          409,
        );
      }
      throw error;
    } finally {
      await session.endSession();
    }
  },

  async listMySlots(doctorId: string): Promise<SlotDto[]> {
    const doctorObjectId = parseObjectId(doctorId, "doctor ID");
    await resolveApprovedDoctorProfile(doctorObjectId);

    const slots = await SlotModel.find({ doctorId: doctorObjectId })
      .sort({ date: 1, startMinutes: 1 })
      .lean<SlotDocument[]>();

    return slots.map(mapSlotDto);
  },

  async updateSlot(
    doctorId: string,
    slotId: string,
    input: UpdateSlotInput,
  ): Promise<SlotDto> {
    const doctorObjectId = parseObjectId(doctorId, "doctor ID");
    const slotObjectId = parseObjectId(slotId, "slot ID");

    const session = await mongoose.startSession();
    try {
      let updatedDto: SlotDto | null = null;

      await session.withTransaction(async () => {
        await resolveApprovedDoctorProfile(doctorObjectId, session);

        const existing = await SlotModel.findById(slotObjectId)
          .session(session)
          .lean<SlotDocument | null>();

        if (!existing) {
          throw new AppError("Consultation slot not found", 404);
        }

        if (existing.doctorId.toString() !== doctorObjectId.toString()) {
          throw new AppError(
            "Forbidden: you do not have permission to update this slot",
            403,
          );
        }

        if (existing.isBooked) {
          throw new AppError(
            "Booked consultation slots cannot be modified",
            409,
          );
        }

        const nextDate = input.date ?? existing.date;
        const nextStartTime = input.startTime ?? existing.startTime;
        const nextEndTime = input.endTime ?? existing.endTime;

        const { startMinutes, endMinutes } = assertValidSlotSchedule(
          nextDate,
          nextStartTime,
          nextEndTime,
        );

        const overlapping = await SlotModel.findOne({
          _id: { $ne: slotObjectId },
          doctorId: doctorObjectId,
          date: nextDate,
          startMinutes: { $lt: endMinutes },
          endMinutes: { $gt: startMinutes },
        })
          .session(session)
          .lean<SlotDocument | null>();

        if (overlapping) {
          throw new AppError(
            "Updated slot overlaps with an existing consultation slot",
            409,
          );
        }

        const updated = await SlotModel.findOneAndUpdate(
          { _id: slotObjectId, doctorId: doctorObjectId },
          {
            $set: {
              date: nextDate,
              startTime: nextStartTime,
              endTime: nextEndTime,
              startMinutes,
              endMinutes,
              consultationFee: input.consultationFee ?? existing.consultationFee,
              mode: input.mode ?? existing.mode,
            },
          },
          { returnDocument: "after", session },
        ).lean<SlotDocument | null>();

        if (!updated) {
          throw new AppError("Consultation slot not found", 404);
        }

        updatedDto = mapSlotDto(updated);
      });

      if (!updatedDto) {
        throw new AppError("Failed to update consultation slot", 500);
      }

      return updatedDto;
    } catch (error) {
      if (isDuplicateKeyError(error)) {
        throw new AppError(
          "Updated slot overlaps with an existing consultation slot",
          409,
        );
      }
      throw error;
    } finally {
      await session.endSession();
    }
  },

  async deleteSlot(
    doctorId: string,
    slotId: string,
  ): Promise<{ id: string }> {
    const doctorObjectId = parseObjectId(doctorId, "doctor ID");
    const slotObjectId = parseObjectId(slotId, "slot ID");

    await resolveApprovedDoctorProfile(doctorObjectId);

    const existing = await SlotModel.findById(slotObjectId).lean<SlotDocument | null>();

    if (!existing) {
      throw new AppError("Consultation slot not found", 404);
    }

    if (existing.doctorId.toString() !== doctorObjectId.toString()) {
      throw new AppError(
        "Forbidden: you do not have permission to delete this slot",
        403,
      );
    }

    if (existing.isBooked) {
      throw new AppError(
        "Cannot delete a slot that already has a booking",
        409,
      );
    }

    const db = mongoose.connection.db;
    if (db) {
      const activeAppointment = await db
        .collection("appointments")
        .findOne(
          { slotId: slotObjectId, status: { $nin: ["CANCELLED", "EXPIRED"] } },
          { projection: { _id: 1 } },
        );
      if (activeAppointment) {
        throw new AppError(
          "Cannot delete a slot that is associated with an appointment",
          409,
        );
      }
    }

    await SlotModel.deleteOne({ _id: slotObjectId, doctorId: doctorObjectId });

    return { id: slotObjectId.toString() };
  },
};
