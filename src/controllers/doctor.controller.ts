import type { NextFunction, Request, Response } from "express";
import type { DoctorService } from "../services/doctor.service.js";
import { sendSuccess } from "../utils/api-response.js";

export function createDoctorController(service: DoctorService) {
  return {
    listApprovedDoctors: async (
      _req: Request,
      res: Response,
      next: NextFunction,
    ): Promise<void> => {
      try {
        const doctors = await service.listApprovedDoctors();

        sendSuccess(res, "Approved doctors retrieved successfully", {
          doctors,
        });
      } catch (error) {
        next(error);
      }
    },
  };
}
