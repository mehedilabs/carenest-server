import {
  Router,
  type NextFunction,
  type Request,
  type RequestHandler,
  type Response,
} from "express";
import multer from "multer";
import {
  createClinicalRecordsController,
  upsertConsultationNoteBodySchema,
  upsertPrescriptionBodySchema,
} from "../controllers/clinical-records.controller.js";
import {
  requireAuth,
  requireRole,
  requireVerifiedOperator,
} from "../middlewares/auth.js";
import validateRequest from "../middlewares/validate-request.js";
import {
  clinicalRecordsService,
  type ClinicalRecordsService,
} from "../services/clinical-records.service.js";
import { AppError } from "../utils/app-error.js";
import { MEDICAL_REPORT_MAX_BYTES } from "../utils/supabase-storage.js";

export interface ClinicalRecordsRoutesOptions {
  authMiddleware?: RequestHandler;
  service?: ClinicalRecordsService;
}

const clinicalUpload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MEDICAL_REPORT_MAX_BYTES,
    files: 1,
  },
});

function handleClinicalFileUpload(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  clinicalUpload.single("file")(req, res, (err: unknown) => {
    if (err instanceof multer.MulterError) {
      if (err.code === "LIMIT_FILE_SIZE") {
        next(
          new AppError(
            "Clinical file must not exceed 5 MB",
            400,
            "CLINICAL_FILE_TOO_LARGE",
          ),
        );
        return;
      }
      if (
        err.code === "LIMIT_FILE_COUNT" ||
        err.code === "LIMIT_UNEXPECTED_FILE"
      ) {
        next(
          new AppError(
            "Maximum 1 file is allowed per upload",
            400,
            "TOO_MANY_CLINICAL_FILES",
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

export function createPrescriptionRoutes(
  options: ClinicalRecordsRoutesOptions = {},
) {
  const router = Router();
  const authMiddleware = options.authMiddleware ?? requireAuth;
  const service = options.service ?? clinicalRecordsService;
  const controller = createClinicalRecordsController(service);

  router.get(
    "/my",
    authMiddleware,
    requireRole("USER"),
    controller.listPatientPrescriptions,
  );

  router.get(
    "/doctor/my",
    authMiddleware,
    requireRole("OPERATOR"),
    requireVerifiedOperator,
    controller.listDoctorPrescriptions,
  );

  router.post(
    "/upload",
    authMiddleware,
    requireRole("OPERATOR"),
    requireVerifiedOperator,
    handleClinicalFileUpload,
    controller.uploadPrescriptionFile,
  );

  router.put(
    "/appointment/:appointmentId",
    authMiddleware,
    requireRole("OPERATOR"),
    requireVerifiedOperator,
    validateRequest(upsertPrescriptionBodySchema),
    controller.upsertPrescription,
  );

  router.get(
    "/:prescriptionId/file",
    authMiddleware,
    requireRole("USER", "OPERATOR"),
    controller.getPrescriptionFileSignedUrl,
  );

  return router;
}

export function createConsultationNoteRoutes(
  options: ClinicalRecordsRoutesOptions = {},
) {
  const router = Router();
  const authMiddleware = options.authMiddleware ?? requireAuth;
  const service = options.service ?? clinicalRecordsService;
  const controller = createClinicalRecordsController(service);

  router.get(
    "/my",
    authMiddleware,
    requireRole("USER"),
    controller.listPatientConsultationNotes,
  );

  router.get(
    "/doctor/my",
    authMiddleware,
    requireRole("OPERATOR"),
    requireVerifiedOperator,
    controller.listDoctorConsultationNotes,
  );

  router.post(
    "/upload",
    authMiddleware,
    requireRole("OPERATOR"),
    requireVerifiedOperator,
    handleClinicalFileUpload,
    controller.uploadConsultationNoteFile,
  );

  router.put(
    "/appointment/:appointmentId",
    authMiddleware,
    requireRole("OPERATOR"),
    requireVerifiedOperator,
    validateRequest(upsertConsultationNoteBodySchema),
    controller.upsertConsultationNote,
  );

  router.get(
    "/:noteId/file",
    authMiddleware,
    requireRole("USER", "OPERATOR"),
    controller.getConsultationNoteFileSignedUrl,
  );

  return router;
}
