import { Router } from "express";
import { createDoctorController } from "../controllers/doctor.controller.js";
import { doctorService, type DoctorService } from "../services/doctor.service.js";

export function createDoctorRoutes(service: DoctorService = doctorService) {
  const router = Router();
  const controller = createDoctorController(service);

  router.get("/", controller.listApprovedDoctors);
  router.get("/:doctorId/slots", controller.listDoctorAvailableSlots);

  return router;
}

export default createDoctorRoutes();
