import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { aiAssistantChatSchema } from "../src/controllers/ai-assistant.controller.js";
import {
  createAiAssistantService,
  type GeminiClient,
} from "../src/services/ai-assistant.service.js";
import type { DoctorService } from "../src/services/doctor.service.js";

describe("AI Health Assistant", () => {
  it("validates message length and conversation history", () => {
    assert.equal(
      aiAssistantChatSchema.safeParse({ message: " " }).success,
      false,
    );
    assert.equal(
      aiAssistantChatSchema.safeParse({
        message: "Headache",
        history: [
          { role: "user", content: "I have a headache" },
          { role: "assistant", content: "How long has it lasted?" },
        ],
      }).success,
      true,
    );
  });

  it("matches Gemini department recommendations to verified doctor records", async () => {
    const requestedDepartments: string[] = [];
    const doctorApi: DoctorService = {
      async listApprovedDoctors(query) {
        requestedDepartments.push(query?.department ?? "");
        return {
          doctors: [
            {
              id: "doctor-1",
              name: "Dr. Test",
              image: null,
              department: "Neurology",
              specialtyTitle: "Neurologist",
              clinicAffiliation: "CareNest Clinic",
              city: "Dhaka",
              consultationFee: 1200,
              verified: true,
              averageRating: null,
              reviewCount: 0,
            },
          ],
          pagination: { page: 1, limit: 4, total: 1, totalPages: 1 },
        };
      },
      async listAvailableSlots() {
        return [];
      },
    };
    const geminiClient: GeminiClient = {
      async generateContent() {
        return {
          text: JSON.stringify({
            message: "Consider speaking with a neurologist.",
            recommendedDepartments: ["Neurology"],
            guidance: ["Seek urgent care for sudden severe symptoms."],
            emergency: false,
          }),
        };
      },
    };

    const service = createAiAssistantService(doctorApi, geminiClient);
    const result = await service.chat("patient-1", {
      message: "Persistent headache",
    });

    assert.deepEqual(requestedDepartments, ["Neurology"]);
    assert.equal(result.specialists[0]?.name, "Dr. Test");
    assert.equal(result.specialists[0]?.verified, true);
    assert.equal(
      result.specialists[0]?.profileHref,
      "/doctors?search=Dr.%20Test",
    );
  });

  it("returns a safe service error when Gemini fails", async () => {
    const doctorApi: DoctorService = {
      async listApprovedDoctors() {
        return {
          doctors: [],
          pagination: { page: 1, limit: 4, total: 0, totalPages: 0 },
        };
      },
      async listAvailableSlots() {
        return [];
      },
    };
    const geminiClient: GeminiClient = {
      async generateContent() {
        throw new Error("network failure");
      },
    };
    const service = createAiAssistantService(doctorApi, geminiClient);

    await assert.rejects(
      service.chat("patient-1", { message: "Headache" }),
      /temporarily unavailable/,
    );
  });
});
