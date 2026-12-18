import { Router, type NextFunction, type Request, type RequestHandler, type Response } from "express";
import multer from "multer";
import {
  createAppointmentBodySchema,
  createAppointmentController,
  submitPatientReviewBodySchema,
  updateAttendanceBodySchema,
  updateDoctorAppointmentStatusBodySchema,
} from "../controllers/appointment.controller.js";
import { requireAuth, requireRole, requireVerifiedOperator } from "../middlewares/auth.js";
import validateRequest from "../middlewares/validate-request.js";
import {
  appointmentService,
  type AppointmentService,
} from "../services/appointment.service.js";
import { AppError } from "../utils/app-error.js";
import { MEDICAL_REPORT_MAX_BYTES } from "../utils/supabase-storage.js";

export interface AppointmentRoutesOptions {
  authMiddleware?: RequestHandler;
  service?: AppointmentService;
}

const medicalReportUpload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MEDICAL_REPORT_MAX_BYTES,
    files: 1,
  },
});

function handleMedicalReportUpload(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  medicalReportUpload.single("file")(req, res, (err: unknown) => {
    if (err instanceof multer.MulterError) {
      if (err.code === "LIMIT_FILE_SIZE") {
        next(
          new AppError(
            "Medical report file must not exceed 5 MB",
            400,
            "MEDICAL_REPORT_TOO_LARGE",
          ),
        );
        return;
      }
      if (err.code === "LIMIT_FILE_COUNT" || err.code === "LIMIT_UNEXPECTED_FILE") {
        next(
          new AppError(
            "Maximum 1 medical report file is allowed per upload",
            400,
            "TOO_MANY_MEDICAL_REPORT_FILES",
          ),
        );
        return;
      }
      next(new AppError(err.message, 400));
      return;
    }
    next(err);
  });
}

export function createAppointmentRoutes(
  options: AppointmentRoutesOptions = {},
) {
  const router = Router();
  const authMiddleware = options.authMiddleware ?? requireAuth;
  const service = options.service ?? appointmentService;
  const controller = createAppointmentController(service);

  router.get(
    "/doctor/my",
    authMiddleware,
    requireRole("OPERATOR"),
    requireVerifiedOperator,
    controller.listDoctorAppointments,
  );

  router.patch(
    "/:appointmentId/attendance",
    authMiddleware,
    requireRole("OPERATOR"),
    requireVerifiedOperator,
    validateRequest(updateAttendanceBodySchema),
    controller.markAppointmentAttendance,
  );

  router.patch(
    "/:appointmentId/status",
    authMiddleware,
    requireRole("OPERATOR"),
    requireVerifiedOperator,
    validateRequest(updateDoctorAppointmentStatusBodySchema),
    controller.updateDoctorAppointmentStatus,
  );

  router.get(
    "/:appointmentId/reports/:fileId",
    authMiddleware,
    requireRole("USER", "OPERATOR"),
    controller.getMedicalReportSignedUrl,
  );

  router.use(authMiddleware, requireRole("USER"));

  router.post(
    "/medical-reports",
    handleMedicalReportUpload,
    controller.uploadMedicalReportFile,
  );
  router.post(
    "/",
    validateRequest(createAppointmentBodySchema),
    controller.bookAppointment,
  );
  router.get("/my", controller.listMyAppointments);
  router.patch("/:appointmentId/cancel", controller.cancelAppointment);
  router.patch("/:appointmentId/dismiss", controller.dismissAppointment);
  router.post(
    "/:appointmentId/review",
    validateRequest(submitPatientReviewBodySchema),
    controller.submitPatientReview,
  );

  return router;
}

export default createAppointmentRoutes();
