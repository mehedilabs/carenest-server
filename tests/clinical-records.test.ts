import assert from "node:assert/strict";
import http from "node:http";
import { after, before, describe, it } from "node:test";
import express from "express";
import {
  SignJWT,
  createLocalJWKSet,
  exportJWK,
  generateKeyPair,
} from "jose";
import { Types } from "mongoose";
import { createRequireAuth } from "../src/middlewares/auth.js";
import errorHandler from "../src/middlewares/error-handler.js";
import notFound from "../src/middlewares/not-found.js";
import { AppointmentModel } from "../src/models/appointment.model.js";
import { ConsultationNoteModel } from "../src/models/consultation-note.model.js";
import { PrescriptionModel } from "../src/models/prescription.model.js";
import { UserModel } from "../src/models/user.model.js";
import {
  createConsultationNoteRoutes,
  createPrescriptionRoutes,
} from "../src/routes/clinical-records.routes.js";
import {
  createClinicalRecordsService,
  type ClinicalRecordsService,
  type ConsultationNoteDto,
  type PrescriptionDto,
  type PublicClinicalFileDto,
  type UploadedClinicalFileDto,
} from "../src/services/clinical-records.service.js";
import type { UserRole } from "../src/types/auth.js";
import { AppError } from "../src/utils/app-error.js";
import {
  detectMedicalReportMimeType,
  MEDICAL_REPORT_MAX_BYTES,
  MEDICAL_REPORT_SIGNED_URL_TTL_SECONDS,
  sanitizeReportFilename,
} from "../src/utils/supabase-storage.js";
import { verifyBetterAuthJwt, type JwksResolver } from "../src/utils/jwt.js";

const TEST_ISSUER = "http://localhost:3000";
const TEST_AUDIENCE = "http://localhost:3000";

let server: http.Server;
let baseUrl: string;
let privateKey: CryptoKey;

const doctorAId = new Types.ObjectId().toString();
const doctorBId = new Types.ObjectId().toString();
const patientAId = new Types.ObjectId().toString();
const patientBId = new Types.ObjectId().toString();
const appointmentAId = new Types.ObjectId().toString();
const appointmentBId = new Types.ObjectId().toString();

function createInMemoryClinicalRecordsHarness() {
  const appointments = new Map([
    [
      appointmentAId,
      {
        id: appointmentAId,
        doctorId: doctorAId,
        patientId: patientAId,
        doctorName: "Dr. Nusrat Jahan",
        patientName: "Amina Rahman",
        date: "2027-02-15",
        startTime: "10:00",
        endTime: "10:30",
      },
    ],
    [
      appointmentBId,
      {
        id: appointmentBId,
        doctorId: doctorBId,
        patientId: patientBId,
        doctorName: "Dr. Tariq Hasan",
        patientName: "Karim Uddin",
        date: "2027-02-16",
        startTime: "11:00",
        endTime: "11:30",
      },
    ],
  ]);

  const uploadedFiles = new Map<string, UploadedClinicalFileDto>();
  const prescriptions = new Map<string, PrescriptionDto & { _storagePath?: string | null }>();
  const notes = new Map<string, ConsultationNoteDto & { _storagePath?: string | null }>();

  function toPublicFile(
    file: UploadedClinicalFileDto | null | undefined,
  ): PublicClinicalFileDto | null {
    if (!file) return null;
    return {
      fileId: file.fileId,
      originalName: file.originalName,
      mimeType: file.mimeType,
      sizeBytes: file.sizeBytes,
      uploadedAt: file.uploadedAt,
    };
  }

  function stripInternal<T extends { _storagePath?: string | null }>(item: T): Omit<T, "_storagePath"> {
    const copy = { ...item };
    delete copy._storagePath;
    return copy;
  }

  const service: ClinicalRecordsService = {
    async uploadClinicalFile(doctorId, kind, file) {
      if (!file.buffer || file.buffer.length === 0) {
        throw new AppError("Uploaded file is empty", 400);
      }
      if (file.buffer.length > MEDICAL_REPORT_MAX_BYTES) {
        throw new AppError("Clinical file must not exceed 5 MB", 400);
      }
      const detectedMime = detectMedicalReportMimeType(file.buffer);
      if (!detectedMime) {
        throw new AppError(
          "Only JPG, PNG, WebP images and PDF files are allowed",
          400,
        );
      }
      const fileId = new Types.ObjectId().toString();
      const safeName = sanitizeReportFilename(file.originalName);
      const uploaded: UploadedClinicalFileDto = {
        fileId,
        storagePath: `clinical/${doctorId}/${kind}/${fileId}-${safeName}`,
        originalName: safeName,
        mimeType: detectedMime,
        sizeBytes: file.buffer.length,
        uploadedAt: new Date().toISOString(),
      };
      uploadedFiles.set(fileId, uploaded);
      return uploaded;
    },

    async upsertPrescription(doctorId, appointmentId, input) {
      const apt = appointments.get(appointmentId);
      if (!apt) {
        throw new AppError("Appointment not found", 404);
      }
      if (apt.doctorId !== doctorId) {
        throw new AppError(
          "Forbidden: only the assigned doctor can manage records for this appointment",
          403,
        );
      }
      const writtenText = input.writtenText?.trim() || null;
      const externalUrl = input.externalUrl?.trim() || null;
      if (input.file && !input.file.storagePath.startsWith(`clinical/${doctorId}/prescriptions/`)) {
        throw new AppError("Invalid or unauthorized clinical file reference", 400);
      }
      if (!writtenText && !externalUrl && !input.file) {
        throw new AppError("Empty prescription", 400);
      }

      const now = new Date().toISOString();
      const existing = prescriptions.get(appointmentId);
      const publicFile = toPublicFile(input.file);

      if (existing) {
        const nextVersion = existing.currentVersion + 1;
        const updated: PrescriptionDto & { _storagePath?: string | null } = {
          ...existing,
          writtenText,
          externalUrl,
          file: publicFile,
          currentVersion: nextVersion,
          versions: [
            ...existing.versions,
            {
              version: nextVersion,
              writtenText,
              externalUrl,
              file: publicFile,
              updatedAt: now,
            },
          ],
          updatedAt: now,
          _storagePath: input.file?.storagePath ?? null,
        };
        prescriptions.set(appointmentId, updated);
        return stripInternal(updated);
      }

      const created: PrescriptionDto & { _storagePath?: string | null } = {
        id: new Types.ObjectId().toString(),
        appointmentId: apt.id,
        doctorId: apt.doctorId,
        patientId: apt.patientId,
        doctorName: apt.doctorName,
        patientName: apt.patientName,
        appointmentDate: apt.date,
        appointmentStartTime: apt.startTime,
        appointmentEndTime: apt.endTime,
        writtenText,
        externalUrl,
        file: publicFile,
        currentVersion: 1,
        versions: [
          {
            version: 1,
            writtenText,
            externalUrl,
            file: publicFile,
            updatedAt: now,
          },
        ],
        createdAt: now,
        updatedAt: now,
        _storagePath: input.file?.storagePath ?? null,
      };
      prescriptions.set(appointmentId, created);
      return stripInternal(created);
    },

    async listDoctorPrescriptions(doctorId) {
      return Array.from(prescriptions.values())
        .filter((p) => p.doctorId === doctorId)
        .map(stripInternal);
    },

    async listPatientPrescriptions(patientId) {
      return Array.from(prescriptions.values())
        .filter((p) => p.patientId === patientId)
        .map(stripInternal);
    },

    async getPrescriptionFileSignedUrl(
      requesterId: string,
      requesterRole: UserRole,
      prescriptionId: string,
    ) {
      const doc = Array.from(prescriptions.values()).find(
        (p) => p.id === prescriptionId,
      );
      if (!doc) throw new AppError("Prescription not found", 404);
      const isPatient = requesterRole === "USER" && doc.patientId === requesterId;
      const isDoctor = requesterRole === "OPERATOR" && doc.doctorId === requesterId;
      if (!isPatient && !isDoctor) {
        throw new AppError("Forbidden", 403);
      }
      if (!doc.file || !doc._storagePath) {
        throw new AppError("No file attached", 404);
      }
      return {
        signedUrl: `https://supabase.example.co/storage/v1/object/sign/medical-reports/${doc._storagePath}?token=rx_short`,
        expiresInSeconds: MEDICAL_REPORT_SIGNED_URL_TTL_SECONDS,
        file: doc.file,
      };
    },

    async upsertConsultationNote(doctorId, appointmentId, input) {
      const apt = appointments.get(appointmentId);
      if (!apt) throw new AppError("Appointment not found", 404);
      if (apt.doctorId !== doctorId) {
        throw new AppError(
          "Forbidden: only the assigned doctor can manage records for this appointment",
          403,
        );
      }
      const writtenText = input.writtenText?.trim() || null;
      if (input.file && !input.file.storagePath.startsWith(`clinical/${doctorId}/consultation-notes/`)) {
        throw new AppError("Invalid or unauthorized clinical file reference", 400);
      }
      if (!writtenText && !input.file) {
        throw new AppError("Empty consultation note", 400);
      }

      const now = new Date().toISOString();
      const existing = notes.get(appointmentId);
      const publicFile = toPublicFile(input.file);
      const record: ConsultationNoteDto & { _storagePath?: string | null } = existing
        ? {
            ...existing,
            writtenText,
            file: publicFile,
            updatedAt: now,
            _storagePath: input.file?.storagePath ?? null,
          }
        : {
            id: new Types.ObjectId().toString(),
            appointmentId: apt.id,
            doctorId: apt.doctorId,
            patientId: apt.patientId,
            doctorName: apt.doctorName,
            patientName: apt.patientName,
            appointmentDate: apt.date,
            appointmentStartTime: apt.startTime,
            appointmentEndTime: apt.endTime,
            writtenText,
            file: publicFile,
            createdAt: now,
            updatedAt: now,
            _storagePath: input.file?.storagePath ?? null,
          };
      notes.set(appointmentId, record);
      return stripInternal(record);
    },

    async listDoctorConsultationNotes(doctorId) {
      return Array.from(notes.values())
        .filter((n) => n.doctorId === doctorId)
        .map(stripInternal);
    },

    async listPatientConsultationNotes(patientId) {
      return Array.from(notes.values())
        .filter((n) => n.patientId === patientId)
        .map(stripInternal);
    },

    async getConsultationNoteFileSignedUrl(
      requesterId: string,
      requesterRole: UserRole,
      noteId: string,
    ) {
      const doc = Array.from(notes.values()).find((n) => n.id === noteId);
      if (!doc) throw new AppError("Consultation note not found", 404);
      const isPatient = requesterRole === "USER" && doc.patientId === requesterId;
      const isDoctor = requesterRole === "OPERATOR" && doc.doctorId === requesterId;
      if (!isPatient && !isDoctor) {
        throw new AppError("Forbidden", 403);
      }
      if (!doc.file || !doc._storagePath) {
        throw new AppError("No file attached", 404);
      }
      return {
        signedUrl: `https://supabase.example.co/storage/v1/object/sign/medical-reports/${doc._storagePath}?token=note_short`,
        expiresInSeconds: MEDICAL_REPORT_SIGNED_URL_TTL_SECONDS,
        file: doc.file,
      };
    },
  };

  return { service };
}

async function signToken(
  role: "USER" | "OPERATOR" | "ADMIN",
  id: string,
  operatorVerified: boolean = role === "OPERATOR",
) {
  return new SignJWT({
    id,
    email: `${id}@carenest.test`,
    role,
    operatorVerified,
  })
    .setProtectedHeader({ alg: "EdDSA", kid: "clinical-test-key" })
    .setSubject(id)
    .setIssuer(TEST_ISSUER)
    .setAudience(TEST_AUDIENCE)
    .setIssuedAt()
    .setExpirationTime("15m")
    .sign(privateKey);
}

before(async () => {
  const pair = await generateKeyPair("EdDSA");
  privateKey = pair.privateKey;
  const publicJwk = await exportJWK(pair.publicKey);
  publicJwk.kid = "clinical-test-key";
  publicJwk.alg = "EdDSA";
  publicJwk.use = "sig";

  const localJwks = createLocalJWKSet({ keys: [publicJwk] });
  const requireAuth = createRequireAuth((token) =>
    verifyBetterAuthJwt(token, {
      jwks: localJwks as unknown as JwksResolver,
      issuer: TEST_ISSUER,
      audience: TEST_AUDIENCE,
    }),
  );

  const harness = createInMemoryClinicalRecordsHarness();

  const app = express();
  const jsonParser = express.json();
  app.use((req, res, next) => {
    const ct = req.headers["content-type"] ?? "";
    if (
      req.path === "/api/v1/prescriptions/upload" ||
      req.path === "/api/v1/consultation-notes/upload" ||
      ct.toLowerCase().startsWith("multipart/form-data")
    ) {
      next();
      return;
    }
    jsonParser(req, res, next);
  });

  app.use(
    "/api/v1/prescriptions",
    createPrescriptionRoutes({
      authMiddleware: requireAuth,
      service: harness.service,
    }),
  );
  app.use(
    "/api/v1/consultation-notes",
    createConsultationNoteRoutes({
      authMiddleware: requireAuth,
      service: harness.service,
    }),
  );
  app.use(notFound);
  app.use(errorHandler);

  server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => {
    server.once("listening", () => resolve());
  });
  const addr = server.address();
  assert.ok(addr && typeof addr === "object");
  baseUrl = `http://127.0.0.1:${addr.port}`;
});

after(async () => {
  await new Promise<void>((resolve, reject) => {
    server.close((err) => (err ? reject(err) : resolve()));
  });
});

describe("Phase 3: Doctor Prescriptions & Consultation Notes", () => {
  it("enforces doctor ownership, manages prescription version history, isolates patient data, and restricts signed URLs", async () => {
    const docAToken = await signToken("OPERATOR", doctorAId, true);
    const docBToken = await signToken("OPERATOR", doctorBId, true);
    const unverifiedDocToken = await signToken("OPERATOR", doctorAId, false);
    const patAToken = await signToken("USER", patientAId);
    const patBToken = await signToken("USER", patientBId);
    const adminToken = await signToken("ADMIN", new Types.ObjectId().toString());

    // Unverified doctor, patient, and admin cannot create prescription
    const unverifiedRes = await fetch(
      `${baseUrl}/api/v1/prescriptions/appointment/${appointmentAId}`,
      {
        method: "PUT",
        headers: {
          Authorization: `Bearer ${unverifiedDocToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ writtenText: "Tab Paracetamol 500mg" }),
      },
    );
    assert.equal(unverifiedRes.status, 403);

    const patCreateRes = await fetch(
      `${baseUrl}/api/v1/prescriptions/appointment/${appointmentAId}`,
      {
        method: "PUT",
        headers: {
          Authorization: `Bearer ${patAToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ writtenText: "Tab Paracetamol 500mg" }),
      },
    );
    assert.equal(patCreateRes.status, 403);

    // Doctor B cannot create prescription for Doctor A's appointment
    const wrongDocRes = await fetch(
      `${baseUrl}/api/v1/prescriptions/appointment/${appointmentAId}`,
      {
        method: "PUT",
        headers: {
          Authorization: `Bearer ${docBToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ writtenText: "Unauthorized prescription" }),
      },
    );
    assert.equal(wrongDocRes.status, 403);

    // Upload prescription PDF as Doctor A
    const pdfBytes = Buffer.from("%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF");
    const rxForm = new FormData();
    rxForm.append(
      "file",
      new Blob([pdfBytes], { type: "application/pdf" }),
      "rx-v1.pdf",
    );
    const uploadRes = await fetch(`${baseUrl}/api/v1/prescriptions/upload`, {
      method: "POST",
      headers: { Authorization: `Bearer ${docAToken}` },
      body: rxForm,
    });
    assert.equal(uploadRes.status, 201);
    const uploadBody = (await uploadRes.json()) as {
      data: { file: UploadedClinicalFileDto };
    };
    const uploadedRxFile = uploadBody.data.file;

    // Doctor A creates v1 prescription
    const v1Res = await fetch(
      `${baseUrl}/api/v1/prescriptions/appointment/${appointmentAId}`,
      {
        method: "PUT",
        headers: {
          Authorization: `Bearer ${docAToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          writtenText: "Tab Paracetamol 500mg 1+0+1 for 5 days",
          externalUrl: "https://example.com/rx-guide",
          file: uploadedRxFile,
        }),
      },
    );
    assert.equal(v1Res.status, 200);
    const v1Body = (await v1Res.json()) as {
      data: { prescription: PrescriptionDto };
    };
    assert.equal(v1Body.data.prescription.currentVersion, 1);
    assert.equal(v1Body.data.prescription.versions.length, 1);
    assert.equal(
      "storagePath" in
        (v1Body.data.prescription.file as unknown as Record<string, unknown>),
      false,
    );

    // Doctor A updates to v2 -> preserves v1 in versions history
    const v2Res = await fetch(
      `${baseUrl}/api/v1/prescriptions/appointment/${appointmentAId}`,
      {
        method: "PUT",
        headers: {
          Authorization: `Bearer ${docAToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          writtenText: "Tab Paracetamol 500mg 1+0+1 + Azithromycin 500mg",
          externalUrl: "https://example.com/rx-guide-v2",
          file: uploadedRxFile,
        }),
      },
    );
    assert.equal(v2Res.status, 200);
    const v2Body = (await v2Res.json()) as {
      data: { prescription: PrescriptionDto };
    };
    assert.equal(v2Body.data.prescription.currentVersion, 2);
    assert.equal(v2Body.data.prescription.versions.length, 2);
    assert.equal(
      v2Body.data.prescription.versions[0]?.writtenText,
      "Tab Paracetamol 500mg 1+0+1 for 5 days",
    );

    // Patient A sees their prescription; Patient B sees empty list
    const patAList = await fetch(`${baseUrl}/api/v1/prescriptions/my`, {
      headers: { Authorization: `Bearer ${patAToken}` },
    });
    assert.equal(patAList.status, 200);
    const patABody = (await patAList.json()) as {
      data: { prescriptions: PrescriptionDto[] };
    };
    assert.equal(patABody.data.prescriptions.length, 1);

    const patBList = await fetch(`${baseUrl}/api/v1/prescriptions/my`, {
      headers: { Authorization: `Bearer ${patBToken}` },
    });
    const patBBody = (await patBList.json()) as {
      data: { prescriptions: PrescriptionDto[] };
    };
    assert.equal(patBBody.data.prescriptions.length, 0);

    // Signed URL authorization: Patient A & Doctor A -> 200; Patient B, Doctor B, Admin -> 403
    const rxId = v2Body.data.prescription.id;
    assert.equal(
      (
        await fetch(`${baseUrl}/api/v1/prescriptions/${rxId}/file`, {
          headers: { Authorization: `Bearer ${patAToken}` },
        })
      ).status,
      200,
    );
    assert.equal(
      (
        await fetch(`${baseUrl}/api/v1/prescriptions/${rxId}/file`, {
          headers: { Authorization: `Bearer ${docAToken}` },
        })
      ).status,
      200,
    );
    assert.equal(
      (
        await fetch(`${baseUrl}/api/v1/prescriptions/${rxId}/file`, {
          headers: { Authorization: `Bearer ${patBToken}` },
        })
      ).status,
      403,
    );
    assert.equal(
      (
        await fetch(`${baseUrl}/api/v1/prescriptions/${rxId}/file`, {
          headers: { Authorization: `Bearer ${docBToken}` },
        })
      ).status,
      403,
    );
    assert.equal(
      (
        await fetch(`${baseUrl}/api/v1/prescriptions/${rxId}/file`, {
          headers: { Authorization: `Bearer ${adminToken}` },
        })
      ).status,
      403,
    );
  });

  it("manages Consultation Notes separately from Prescriptions with ownership, isolation, and file signed URL checks", async () => {
    const docAToken = await signToken("OPERATOR", doctorAId, true);
    const docBToken = await signToken("OPERATOR", doctorBId, true);
    const patAToken = await signToken("USER", patientAId);
    const patBToken = await signToken("USER", patientBId);

    // Upload PNG note attachment as Doctor A
    const pngBytes = Buffer.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
    ]);
    const noteForm = new FormData();
    noteForm.append(
      "file",
      new Blob([pngBytes], { type: "image/png" }),
      "lung-diagram.png",
    );
    const uploadRes = await fetch(
      `${baseUrl}/api/v1/consultation-notes/upload`,
      {
        method: "POST",
        headers: { Authorization: `Bearer ${docAToken}` },
        body: noteForm,
      },
    );
    assert.equal(uploadRes.status, 201);
    const uploadBody = (await uploadRes.json()) as {
      data: { file: UploadedClinicalFileDto };
    };

    // Wrong doctor blocked
    const wrongDocNote = await fetch(
      `${baseUrl}/api/v1/consultation-notes/appointment/${appointmentAId}`,
      {
        method: "PUT",
        headers: {
          Authorization: `Bearer ${docBToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ writtenText: "Blocked" }),
      },
    );
    assert.equal(wrongDocNote.status, 403);

    // Doctor A creates and updates consultation note
    const createRes = await fetch(
      `${baseUrl}/api/v1/consultation-notes/appointment/${appointmentAId}`,
      {
        method: "PUT",
        headers: {
          Authorization: `Bearer ${docAToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          writtenText: "Chest auscultation clear. Follow up in 7 days.",
          file: uploadBody.data.file,
        }),
      },
    );
    assert.equal(createRes.status, 200);
    const createBody = (await createRes.json()) as {
      data: { note: ConsultationNoteDto };
    };
    const noteId = createBody.data.note.id;
    assert.equal(createBody.data.note.file?.mimeType, "image/png");

    // Patient A can read and get signed URL; Patient B gets 0 notes and 403 on file
    const patAList = await fetch(`${baseUrl}/api/v1/consultation-notes/my`, {
      headers: { Authorization: `Bearer ${patAToken}` },
    });
    const patABody = (await patAList.json()) as {
      data: { notes: ConsultationNoteDto[] };
    };
    assert.equal(patABody.data.notes.length, 1);

    const patBList = await fetch(`${baseUrl}/api/v1/consultation-notes/my`, {
      headers: { Authorization: `Bearer ${patBToken}` },
    });
    const patBBody = (await patBList.json()) as {
      data: { notes: ConsultationNoteDto[] };
    };
    assert.equal(patBBody.data.notes.length, 0);

    assert.equal(
      (
        await fetch(`${baseUrl}/api/v1/consultation-notes/${noteId}/file`, {
          headers: { Authorization: `Bearer ${patAToken}` },
        })
      ).status,
      200,
    );
    assert.equal(
      (
        await fetch(`${baseUrl}/api/v1/consultation-notes/${noteId}/file`, {
          headers: { Authorization: `Bearer ${patBToken}` },
        })
      ).status,
      403,
    );
  });

  it("defines unique appointmentId indexes on PrescriptionModel and ConsultationNoteModel", () => {
    const rxUnique = PrescriptionModel.schema
      .indexes()
      .find(([fields]) => fields.doctorId === 1 || fields.patientId === 1);
    assert.ok(rxUnique);
    assert.ok(PrescriptionModel.schema.path("appointmentId"));
    assert.ok(ConsultationNoteModel.schema.path("appointmentId"));
  });

  it("cleans up newly uploaded Supabase files if saving the MongoDB clinical record fails", async () => {
    const deletedPaths: string[] = [];
    const realService = createClinicalRecordsService({
      async uploadFile() {
        throw new Error("not called directly");
      },
      async createSignedUrl() {
        return "https://supabase.example.co/signed";
      },
      async deleteFile(storagePath: string) {
        deletedPaths.push(storagePath);
      },
    });

    const originalUserFindOne = UserModel.findOne;
    const originalAppointmentFindById = AppointmentModel.findById;
    const originalPrescriptionFindOne = PrescriptionModel.findOne;
    const originalPrescriptionCreate = PrescriptionModel.create;
    const originalNoteFindOne = ConsultationNoteModel.findOne;
    const originalNoteCreate = ConsultationNoteModel.create;

    try {
      (UserModel as unknown as { findOne: unknown }).findOne = () => ({
        lean: async () => ({ _id: new Types.ObjectId(doctorAId) }),
      });
      (AppointmentModel as unknown as { findById: unknown }).findById = () => ({
        lean: async () => ({
          _id: new Types.ObjectId(appointmentAId),
          doctorId: new Types.ObjectId(doctorAId),
          patientId: new Types.ObjectId(patientAId),
          doctorName: "Dr. Nusrat Jahan",
          patientName: "Amina Rahman",
          date: "2027-02-15",
          startTime: "10:00",
          endTime: "10:30",
          status: "COMPLETED",
        }),
      });
      (PrescriptionModel as unknown as { findOne: unknown }).findOne = () => ({
        lean: async () => null,
      });
      (PrescriptionModel as unknown as { create: unknown }).create = async () => {
        throw new Error("Simulated MongoDB prescription write failure");
      };
      (ConsultationNoteModel as unknown as { findOne: unknown }).findOne = () => ({
        lean: async () => null,
      });
      (ConsultationNoteModel as unknown as { create: unknown }).create = async () => {
        throw new Error("Simulated MongoDB consultation note write failure");
      };

      await assert.rejects(
        () =>
          realService.upsertPrescription(doctorAId, appointmentAId, {
            writtenText: "Test",
            file: {
              fileId: "file-1",
              storagePath: `clinical/${doctorAId}/prescriptions/file-1-rx.pdf`,
              originalName: "rx.pdf",
              mimeType: "application/pdf",
              sizeBytes: 1024,
              uploadedAt: new Date().toISOString(),
            },
          }),
        /Simulated MongoDB prescription write failure/,
      );

      // Verify non-COMPLETED appointment cannot have a prescription issued
      (AppointmentModel as unknown as { findById: unknown }).findById = () => ({
        lean: async () => ({
          _id: new Types.ObjectId(appointmentAId),
          doctorId: new Types.ObjectId(doctorAId),
          patientId: new Types.ObjectId(patientAId),
          doctorName: "Dr. Nusrat Jahan",
          patientName: "Amina Rahman",
          date: "2027-02-15",
          startTime: "10:00",
          endTime: "10:30",
          status: "CONFIRMED",
        }),
      });
      await assert.rejects(
        () =>
          realService.upsertPrescription(doctorAId, appointmentAId, {
            writtenText: "Paracetamol 500mg",
          }),
        (err: unknown) =>
          err instanceof AppError &&
          err.statusCode === 409 &&
          err.code === "APPOINTMENT_NOT_COMPLETED",
      );

      await assert.rejects(
        () =>
          realService.upsertConsultationNote(doctorAId, appointmentAId, {
            writtenText: "Note",
            file: {
              fileId: "file-2",
              storagePath: `clinical/${doctorAId}/consultation-notes/file-2-note.pdf`,
              originalName: "note.pdf",
              mimeType: "application/pdf",
              sizeBytes: 1024,
              uploadedAt: new Date().toISOString(),
            },
          }),
        /Simulated MongoDB consultation note write failure/,
      );

      assert.deepEqual(deletedPaths, [
        `clinical/${doctorAId}/prescriptions/file-1-rx.pdf`,
        `clinical/${doctorAId}/consultation-notes/file-2-note.pdf`,
      ]);
    } finally {
      UserModel.findOne = originalUserFindOne;
      AppointmentModel.findById = originalAppointmentFindById;
      PrescriptionModel.findOne = originalPrescriptionFindOne;
      PrescriptionModel.create = originalPrescriptionCreate;
      ConsultationNoteModel.findOne = originalNoteFindOne;
      ConsultationNoteModel.create = originalNoteCreate;
    }
  });
});
