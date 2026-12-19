import { GoogleGenAI } from "@google/genai";

import { GEMINI_API_KEY, GEMINI_MODEL } from "../config/env.js";
import { AppError } from "../utils/app-error.js";
import {
  type DoctorService,
  type PublicDoctorDto,
  doctorService,
} from "./doctor.service.js";

export interface AiAssistantMessage {
  role: "user" | "assistant";
  content: string;
}

export interface AiAssistantInput {
  message: string;
  history?: AiAssistantMessage[];
}

export interface AiAssistantSpecialist {
  id: string;
  name: string;
  image: string | null;
  department: string;
  specialtyTitle: string;
  clinicAffiliation: string;
  city: string;
  consultationFee: number;
  verified: true;
  profileHref: string;
}

export interface AiAssistantResponse {
  message: string;
  recommendedDepartments: string[];
  guidance: string[];
  safetyNotice: string;
  emergency: boolean;
  specialists: AiAssistantSpecialist[];
}

interface GeminiResult {
  message?: string;
  recommendedDepartments?: string[];
  guidance?: string[];
  emergency?: boolean;
}

export interface AiAssistantService {
  chat(userId: string, input: AiAssistantInput): Promise<AiAssistantResponse>;
}

export interface GeminiClient {
  generateContent(params: {
    model: string;
    contents: string;
    config: {
      systemInstruction: string;
      responseMimeType: "application/json";
      temperature: number;
      maxOutputTokens: number;
      abortSignal: AbortSignal;
    };
  }): Promise<{ text?: string }>;
}

const SYSTEM_INSTRUCTION = `You are CareNest AI Health Assistant. Provide general health education and preliminary triage guidance only. Explain symptoms in understandable language, ask relevant follow-up questions, and respond in the patient's language when possible. Never provide a definitive diagnosis, prescribe medication or dosage, claim to replace a clinician, or invent medical facts. Identify emergency warning signs and advise immediate professional/emergency care. Return JSON only with this shape:
{"message":"string","recommendedDepartments":["department names"],"guidance":["short guidance points"],"emergency":boolean}
Use department names that match common CareNest departments such as Cardiology, Neurology, Gastroenterology, General Medicine, Dermatology, Pediatrics, Orthopedics, Psychiatry, Gynecology, and ENT. If no department is appropriate, return an empty array.`;

function parseGeminiResult(text: string): GeminiResult {
  try {
    const parsed = JSON.parse(text) as GeminiResult;
    if (
      typeof parsed.message !== "string" ||
      !Array.isArray(parsed.recommendedDepartments) ||
      !Array.isArray(parsed.guidance) ||
      typeof parsed.emergency !== "boolean"
    ) {
      throw new Error("Invalid Gemini response");
    }

    return {
      message: parsed.message.trim(),
      recommendedDepartments: parsed.recommendedDepartments
        .filter((item): item is string => typeof item === "string")
        .map((item) => item.trim())
        .filter(Boolean)
        .slice(0, 3),
      guidance: parsed.guidance
        .filter((item): item is string => typeof item === "string")
        .map((item) => item.trim())
        .filter(Boolean)
        .slice(0, 5),
      emergency: parsed.emergency,
    };
  } catch {
    throw new AppError(
      "The AI assistant is temporarily unavailable. Please try again.",
      503,
      "AI_ASSISTANT_UNAVAILABLE",
    );
  }
}

function mapSpecialist(doctor: PublicDoctorDto): AiAssistantSpecialist {
  return {
    id: doctor.id,
    name: doctor.name,
    image: doctor.image,
    department: doctor.department,
    specialtyTitle: doctor.specialtyTitle,
    clinicAffiliation: doctor.clinicAffiliation,
    city: doctor.city,
    consultationFee: doctor.consultationFee,
    verified: true,
    profileHref: `/doctors?search=${encodeURIComponent(doctor.name)}`,
  };
}

export function createAiAssistantService(
  doctorApi: DoctorService = doctorService,
  geminiClient?: GeminiClient,
): AiAssistantService {
  const client =
    geminiClient ??
    (GEMINI_API_KEY
      ? {
          generateContent: (params) =>
            new GoogleGenAI({ apiKey: GEMINI_API_KEY }).models.generateContent(
              params,
            ),
        }
      : null);

  return {
    async chat(_userId, input) {
      if (!client) {
        throw new AppError(
          "The AI assistant is not configured.",
          503,
          "AI_ASSISTANT_UNAVAILABLE",
        );
      }

      const historyText = (input.history ?? [])
        .slice(-8)
        .map((item) => `${item.role}: ${item.content}`)
        .join("\n");
      const prompt = `${historyText ? `${historyText}\n` : ""}user: ${input.message}`;

      let result;
      let timeout: ReturnType<typeof setTimeout> | undefined;
      try {
        const abortController = new AbortController();
        timeout = setTimeout(() => abortController.abort(), 15_000);
        const response = await client.generateContent({
          model: GEMINI_MODEL,
          contents: prompt,
          config: {
            systemInstruction: SYSTEM_INSTRUCTION,
            responseMimeType: "application/json",
            temperature: 0.35,
            maxOutputTokens: 800,
            abortSignal: abortController.signal,
          },
        });
        result = parseGeminiResult(response.text ?? "");
      } catch (error) {
        if (error instanceof AppError) {
          throw error;
        }
        throw new AppError(
          "The AI assistant is temporarily unavailable. Please try again.",
          503,
          "AI_ASSISTANT_UNAVAILABLE",
        );
      } finally {
        if (timeout) {
          clearTimeout(timeout);
        }
      }

      const departments = result.recommendedDepartments ?? [];
      const specialists = (
        await Promise.all(
          departments.map(async (department) => {
            const found = await doctorApi.listApprovedDoctors({
              department,
              page: 1,
              limit: 4,
            });
            return found.doctors;
          }),
        )
      )
        .flat()
        .filter(
          (doctor, index, doctors) =>
            doctors.findIndex((item) => item.id === doctor.id) === index,
        )
        .slice(0, 6)
        .map(mapSpecialist);

      return {
        message: result.message ?? "",
        recommendedDepartments: departments,
        guidance: result.guidance ?? [],
        safetyNotice:
          "CareNest AI Health Assistant provides general health information and preliminary guidance only. It does not provide a medical diagnosis or replace professional medical advice, examination, or treatment.",
        emergency: result.emergency ?? false,
        specialists,
      };
    },
  };
}

export const aiAssistantService = createAiAssistantService();
