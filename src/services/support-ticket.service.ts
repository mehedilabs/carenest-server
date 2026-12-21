import { randomBytes } from "node:crypto";
import { Types } from "mongoose";

import {
  SupportTicketModel,
  type SupportTicketDocument,
  type SupportTicketStatus,
} from "../models/support-ticket.model.js";
import { UserModel } from "../models/user.model.js";
import type { AuthenticatedUser } from "../types/auth.js";
import { AppError } from "../utils/app-error.js";

export interface SupportTicketDto {
  id: string;
  ticketNumber: string;
  creatorRole: "USER" | "OPERATOR";
  creatorName: string;
  creatorEmail: string;
  subject: string;
  status: SupportTicketStatus;
  messages: {
    senderId: string;
    senderRole: "USER" | "OPERATOR" | "ADMIN";
    content: string;
    createdAt: string;
  }[];
  creatorUnreadCount: number;
  adminUnreadCount: number;
  conversationDeleted: boolean;
  deletedAt: string | null;
  deletedByAdminId: string | null;
  lastActivityAt: string;
  createdAt: string;
  updatedAt: string;
  canCreatorReply: boolean;
  canAdminReply: boolean;
}

export interface SupportTicketListResult {
  tickets: SupportTicketDto[];
  unreadCount: number;
}

export interface SupportTicketSummary {
  id: string;
  ticketNumber: string;
  creatorRole: "USER" | "OPERATOR";
  creatorName: string;
  subject: string;
  status: SupportTicketStatus;
  unreadCount: number;
  conversationDeleted: boolean;
  deletedAt: string | null;
  lastActivityAt: string;
  canReply: boolean;
}

export interface SupportTicketSummaryResult {
  tickets: SupportTicketSummary[];
  unreadCount: number;
}

export interface CreateSupportTicketInput {
  subject: string;
  message: string;
  requestId: string;
}

export interface SupportTicketService {
  create(actor: AuthenticatedUser, input: CreateSupportTicketInput): Promise<SupportTicketDto>;
  listForCreator(actor: AuthenticatedUser): Promise<SupportTicketListResult>;
  listForAdmin(query: { search?: string; status?: SupportTicketStatus; role?: "USER" | "OPERATOR" }): Promise<SupportTicketListResult>;
  get(actor: AuthenticatedUser, ticketId: string): Promise<SupportTicketDto>;
  reply(actor: AuthenticatedUser, ticketId: string, content: string): Promise<SupportTicketDto>;
  updateStatus(actor: AuthenticatedUser, ticketId: string, status: SupportTicketStatus): Promise<SupportTicketDto>;
  deleteConversation(actor: AuthenticatedUser, ticketId: string): Promise<SupportTicketDto>;
  markRead(
    actor: AuthenticatedUser,
    ticketId: string,
    observedAt: string,
  ): Promise<SupportTicketDto>;
  getSummary(
    actor: AuthenticatedUser,
    query?: {
      search?: string;
      status?: SupportTicketStatus;
      role?: "USER" | "OPERATOR";
    },
  ): Promise<SupportTicketSummaryResult>;
}

export function canReplyForTurn(
  role: "CREATOR" | "ADMIN",
  lastSenderRole: "CREATOR" | "ADMIN",
  status: SupportTicketStatus,
  conversationDeleted: boolean,
): boolean {
  if (conversationDeleted || status === "CLOSED") {
    return false;
  }

  return role === "ADMIN"
    ? true
    : lastSenderRole === "ADMIN";
}

function toDto(ticket: SupportTicketDocument, viewerRole: "CREATOR" | "ADMIN"): SupportTicketDto {
  const messages = ticket.conversationDeleted
    ? []
    : ticket.messages.map((message) => ({
        senderId: message.senderId.toString(),
        senderRole: message.senderRole,
        content: message.content,
        createdAt: message.createdAt.toISOString(),
      }));

  return {
    id: ticket._id.toString(),
    ticketNumber: ticket.ticketNumber,
    creatorRole: ticket.creatorRole,
    creatorName: ticket.creatorName,
    creatorEmail: ticket.creatorEmail,
    subject: ticket.subject,
    status: ticket.status,
    messages,
    creatorUnreadCount: ticket.creatorUnreadCount,
    adminUnreadCount: ticket.adminUnreadCount,
    conversationDeleted: ticket.conversationDeleted,
    deletedAt: ticket.deletedAt?.toISOString() ?? null,
    deletedByAdminId: ticket.deletedByAdminId?.toString() ?? null,
    lastActivityAt: ticket.lastActivityAt.toISOString(),
    createdAt: ticket.createdAt.toISOString(),
    updatedAt: ticket.updatedAt.toISOString(),
    canCreatorReply:
      viewerRole === "CREATOR" &&
      canReplyForTurn(
        "CREATOR",
        ticket.lastSenderRole,
        ticket.status,
        ticket.conversationDeleted,
      ),
    canAdminReply:
      viewerRole === "ADMIN" &&
      canReplyForTurn(
        "ADMIN",
        ticket.lastSenderRole,
        ticket.status,
        ticket.conversationDeleted,
      ),
  };
}

function toSummary(
  ticket: SupportTicketDocument,
  viewerRole: "CREATOR" | "ADMIN",
): SupportTicketSummary {
  return {
    id: ticket._id.toString(),
    ticketNumber: ticket.ticketNumber,
    creatorRole: ticket.creatorRole,
    creatorName: ticket.creatorName,
    subject: ticket.subject,
    status: ticket.status,
    unreadCount:
      viewerRole === "ADMIN"
        ? ticket.adminUnreadCount
        : ticket.creatorUnreadCount,
    conversationDeleted: ticket.conversationDeleted,
    deletedAt: ticket.deletedAt?.toISOString() ?? null,
    lastActivityAt: ticket.lastActivityAt.toISOString(),
    canReply: canReplyForTurn(
      viewerRole,
      ticket.lastSenderRole,
      ticket.status,
      ticket.conversationDeleted,
    ),
  };
}

function parseId(id: string, label: string): Types.ObjectId {
  if (!Types.ObjectId.isValid(id)) {
    throw new AppError(`Invalid ${label}`, 400);
  }
  return new Types.ObjectId(id);
}

async function getAccount(actor: AuthenticatedUser) {
  const account = await UserModel.findById(actor.id, {
    name: 1,
    email: 1,
    role: 1,
    suspended: 1,
  }).lean<{
    name: string;
    email: string;
    role: "USER" | "OPERATOR" | "ADMIN";
    suspended?: boolean;
  } | null>();

  if (!account || account.suspended) {
    throw new AppError("Account is unavailable", 403);
  }
  return account;
}

export function assertCreatorRole(
  actor: AuthenticatedUser,
  role: string,
): void {
  if (actor.role !== "USER" && actor.role !== "OPERATOR") {
    throw new AppError("Only patients and doctors can use this action", 403);
  }
  if (role !== actor.role) {
    throw new AppError("Ticket access denied", 403);
  }
}

export function generateSupportTicketNumber(): string {
  const suffix = randomBytes(6).toString("hex").toUpperCase();
  return `CN-${Date.now()}-${suffix}`;
}

export function isDuplicateKeyError(
  error: unknown,
  key: "idempotencyKey" | "ticketNumber",
): boolean {
  if (
    typeof error !== "object" ||
    error === null ||
    !("code" in error) ||
    (error as { code?: unknown }).code !== 11000
  ) {
    return false;
  }

  const candidate = error as {
    keyPattern?: Record<string, unknown>;
    keyValue?: Record<string, unknown>;
  };
  return Boolean(candidate.keyPattern?.[key] || candidate.keyValue?.[key]);
}

export function buildMarkReadFilter(
  ticketId: Types.ObjectId,
  actor: AuthenticatedUser,
  observedAt: Date,
): Record<string, unknown> {
  return {
    _id: ticketId,
    lastActivityAt: observedAt,
    ...(actor.role === "ADMIN"
      ? {}
      : { creatorId: new Types.ObjectId(actor.id) }),
  };
}

export function buildReplyFilter(
  ticketId: Types.ObjectId,
  actor: AuthenticatedUser,
): Record<string, unknown> {
  const filter: Record<string, unknown> = {
    _id: ticketId,
    status: { $ne: "CLOSED" },
    conversationDeleted: false,
  };

  if (actor.role !== "ADMIN") {
    filter.creatorId = new Types.ObjectId(actor.id);
    filter.creatorRole = actor.role;
    filter.lastSenderRole = "ADMIN";
  }

  return filter;
}

export const supportTicketService: SupportTicketService = {
  async create(actor, input) {
    const account = await getAccount(actor);
    if (account.role !== "USER" && account.role !== "OPERATOR") {
      throw new AppError("Only patients and doctors can create tickets", 403);
    }
    assertCreatorRole(actor, account.role);
    const subject = input.subject.trim();
    const message = input.message.trim();
    if (subject.length < 3 || subject.length > 180 || message.length < 10 || message.length > 3000) {
      throw new AppError("Invalid ticket subject or message", 400);
    }
    const now = new Date();
    const creatorId = new Types.ObjectId(actor.id);
    const existing = await SupportTicketModel.findOne({
      idempotencyKey: input.requestId,
      creatorId,
    }).lean<SupportTicketDocument | null>();
    if (existing) {
      return toDto(existing, "CREATOR");
    }

    for (let attempt = 0; attempt < 5; attempt += 1) {
      try {
        const ticket = await SupportTicketModel.create({
          ticketNumber: generateSupportTicketNumber(),
          idempotencyKey: input.requestId,
          creatorId,
          creatorRole: account.role,
          creatorName: account.name,
          creatorEmail: account.email,
          subject,
          status: "OPEN",
          messages: [{
            senderId: creatorId,
            senderRole: account.role,
            content: message,
            createdAt: now,
          }],
          lastSenderRole: "CREATOR",
          creatorUnreadCount: 0,
          adminUnreadCount: 1,
          creatorLastReadAt: now,
          adminLastReadAt: null,
          lastActivityAt: now,
        });
        return toDto(ticket, "CREATOR");
      } catch (error) {
        if (isDuplicateKeyError(error, "idempotencyKey")) {
          const duplicate = await SupportTicketModel.findOne({
            idempotencyKey: input.requestId,
            creatorId,
          }).lean<SupportTicketDocument | null>();
          if (duplicate) {
            return toDto(duplicate, "CREATOR");
          }
          throw new AppError(
            "The support ticket request could not be completed",
            409,
          );
        }
        if (isDuplicateKeyError(error, "ticketNumber") && attempt < 4) {
          continue;
        }
        throw error;
      }
    }

    throw new AppError("Unable to generate a unique ticket number", 409);
  },

  async listForCreator(actor) {
    const account = await getAccount(actor);
    assertCreatorRole(actor, account.role);
    const tickets = await SupportTicketModel.find({ creatorId: new Types.ObjectId(actor.id) })
      .sort({ lastActivityAt: -1 })
      .lean<SupportTicketDocument[]>();
    return {
      tickets: tickets.map((ticket) => toDto(ticket, "CREATOR")),
      unreadCount: tickets.reduce((sum, ticket) => sum + ticket.creatorUnreadCount, 0),
    };
  },

  async listForAdmin(query) {
    const filter: Record<string, unknown> = {};
    if (query.status) filter.status = query.status;
    if (query.role) filter.creatorRole = query.role;
    if (query.search?.trim()) {
      const regex = new RegExp(query.search.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
      filter.$or = [{ ticketNumber: regex }, { subject: regex }, { creatorName: regex }, { creatorEmail: regex }];
    }
    const tickets = await SupportTicketModel.find(filter)
      .sort({ lastActivityAt: -1 })
      .lean<SupportTicketDocument[]>();
    return {
      tickets: tickets.map((ticket) => toDto(ticket, "ADMIN")),
      unreadCount: tickets.reduce((sum, ticket) => sum + ticket.adminUnreadCount, 0),
    };
  },

  async get(actor, ticketId) {
    const ticket = await SupportTicketModel.findById(parseId(ticketId, "ticket ID")).lean<SupportTicketDocument | null>();
    if (!ticket) throw new AppError("Support ticket not found", 404);
    if (actor.role === "ADMIN") return toDto(ticket, "ADMIN");
    assertCreatorRole(actor, ticket.creatorRole);
    if (ticket.creatorId.toString() !== actor.id) throw new AppError("Ticket access denied", 403);
    return toDto(ticket, "CREATOR");
  },

  async getSummary(actor, query = {}) {
    const account = await getAccount(actor);
    const isAdmin = account.role === "ADMIN";
    const filter: Record<string, unknown> = {};

    if (!isAdmin) {
      assertCreatorRole(actor, account.role);
      filter.creatorId = new Types.ObjectId(actor.id);
    }
    if (query.status) filter.status = query.status;
    if (query.role) filter.creatorRole = query.role;
    if (query.search?.trim()) {
      const regex = new RegExp(
        query.search.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
        "i",
      );
      filter.$or = [
        { ticketNumber: regex },
        { subject: regex },
        { creatorName: regex },
      ];
    }

    const tickets = await SupportTicketModel.find(
      filter,
      {
        ticketNumber: 1,
        creatorRole: 1,
        creatorName: 1,
        subject: 1,
        status: 1,
        creatorUnreadCount: 1,
        adminUnreadCount: 1,
        conversationDeleted: 1,
        deletedAt: 1,
        lastSenderRole: 1,
        lastActivityAt: 1,
      },
    )
      .sort({ lastActivityAt: -1 })
      .lean<SupportTicketDocument[]>();

    const viewerRole = isAdmin ? "ADMIN" : "CREATOR";
    return {
      tickets: tickets.map((ticket) => toSummary(ticket, viewerRole)),
      unreadCount: tickets.reduce(
        (sum, ticket) =>
          sum +
          (isAdmin
            ? ticket.adminUnreadCount
            : ticket.creatorUnreadCount),
        0,
      ),
    };
  },

  async reply(actor, ticketId, content) {
    const trimmed = content.trim();
    if (trimmed.length < 1 || trimmed.length > 3000) throw new AppError("Invalid message", 400);
    const id = parseId(ticketId, "ticket ID");
    const existing = await SupportTicketModel.findById(id)
      .lean<SupportTicketDocument | null>();
    if (!existing) throw new AppError("Support ticket not found", 404);
    if (actor.role !== "ADMIN") {
      assertCreatorRole(actor, existing.creatorRole);
      if (existing.creatorId.toString() !== actor.id) {
        throw new AppError("Ticket access denied", 403);
      }
    }
    const now = new Date();
    const isAdmin = actor.role === "ADMIN";
    const updated = await SupportTicketModel.findOneAndUpdate(
      buildReplyFilter(id, actor),
      {
        $push: {
          messages: {
            senderId: new Types.ObjectId(actor.id),
            senderRole: actor.role,
            content: trimmed,
            createdAt: now,
          },
        },
        $set: {
          lastSenderRole: isAdmin ? "ADMIN" : "CREATOR",
          status: "IN_PROGRESS",
          lastActivityAt: now,
          creatorUnreadCount: isAdmin ? 1 : 0,
          adminUnreadCount: isAdmin ? 0 : 1,
          ...(isAdmin ? { creatorLastReadAt: null } : { adminLastReadAt: null }),
        },
      },
      { returnDocument: "after" },
    ).lean<SupportTicketDocument | null>();
    if (!updated) throw new AppError("It is not your turn to reply or the ticket is closed", 409);
    return toDto(updated, isAdmin ? "ADMIN" : "CREATOR");
  },

  async updateStatus(actor, ticketId, status) {
    if (actor.role !== "ADMIN") throw new AppError("Admin access required", 403);
    const updated = await SupportTicketModel.findByIdAndUpdate(
      parseId(ticketId, "ticket ID"),
      { $set: { status, lastActivityAt: new Date() } },
      { returnDocument: "after" },
    ).lean<SupportTicketDocument | null>();
    if (!updated) throw new AppError("Support ticket not found", 404);
    return toDto(updated, "ADMIN");
  },

  async deleteConversation(actor, ticketId) {
    if (actor.role !== "ADMIN") throw new AppError("Admin access required", 403);
    const now = new Date();
    const updated = await SupportTicketModel.findByIdAndUpdate(
      parseId(ticketId, "ticket ID"),
      {
        $set: {
          messages: [],
          conversationDeleted: true,
          deletedByAdminId: new Types.ObjectId(actor.id),
          deletedAt: now,
          status: "CLOSED",
          lastActivityAt: now,
          creatorUnreadCount: 1,
          adminUnreadCount: 0,
        },
      },
      { returnDocument: "after" },
    ).lean<SupportTicketDocument | null>();
    if (!updated) throw new AppError("Support ticket not found", 404);
    return toDto(updated, "ADMIN");
  },

  async markRead(actor, ticketId, observedAt) {
    const ticket = await SupportTicketModel.findById(parseId(ticketId, "ticket ID")).lean<SupportTicketDocument | null>();
    if (!ticket) throw new AppError("Support ticket not found", 404);
    const isAdmin = actor.role === "ADMIN";
    if (!isAdmin) {
      assertCreatorRole(actor, ticket.creatorRole);
      if (ticket.creatorId.toString() !== actor.id) {
        throw new AppError("Ticket access denied", 403);
      }
    }
    const observedDate = new Date(observedAt);
    if (Number.isNaN(observedDate.getTime())) {
      throw new AppError("Invalid observed ticket activity", 400);
    }
    const now = new Date();
    const updated = await SupportTicketModel.findOneAndUpdate(
      buildMarkReadFilter(ticket._id, actor, observedDate),
      {
        $set: isAdmin
          ? { adminUnreadCount: 0, adminLastReadAt: now }
          : { creatorUnreadCount: 0, creatorLastReadAt: now },
      },
      { returnDocument: "after" },
    ).lean<SupportTicketDocument | null>();
    if (!updated) throw new AppError("Support ticket not found", 404);
    if (updated) {
      return toDto(updated, isAdmin ? "ADMIN" : "CREATOR");
    }

    const current = await SupportTicketModel.findById(ticket._id)
      .lean<SupportTicketDocument | null>();
    if (!current) throw new AppError("Support ticket not found", 404);
    return toDto(current, isAdmin ? "ADMIN" : "CREATOR");
  },
};
