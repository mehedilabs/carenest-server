import mongoose, { Schema, type Types } from "mongoose";

export const SUPPORT_TICKET_STATUSES = [
  "OPEN",
  "IN_PROGRESS",
  "RESOLVED",
  "CLOSED",
] as const;
export type SupportTicketStatus =
  (typeof SUPPORT_TICKET_STATUSES)[number];

export const SUPPORT_TICKET_CREATOR_ROLES = ["USER", "OPERATOR"] as const;
export type SupportTicketCreatorRole =
  (typeof SUPPORT_TICKET_CREATOR_ROLES)[number];

export interface SupportTicketMessage {
  senderId: Types.ObjectId;
  senderRole: "USER" | "OPERATOR" | "ADMIN";
  content: string;
  createdAt: Date;
}

export interface SupportTicketDocument {
  _id: Types.ObjectId;
  ticketNumber: string;
  idempotencyKey: string;
  creatorId: Types.ObjectId;
  creatorRole: SupportTicketCreatorRole;
  creatorName: string;
  creatorEmail: string;
  subject: string;
  status: SupportTicketStatus;
  messages: SupportTicketMessage[];
  lastSenderRole: "CREATOR" | "ADMIN";
  creatorUnreadCount: number;
  adminUnreadCount: number;
  creatorLastReadAt: Date | null;
  adminLastReadAt: Date | null;
  conversationDeleted: boolean;
  deletedByAdminId: Types.ObjectId | null;
  deletedAt: Date | null;
  lastActivityAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

const messageSchema = new Schema<SupportTicketMessage>(
  {
    senderId: { type: Schema.Types.ObjectId, required: true },
    senderRole: {
      type: String,
      enum: ["USER", "OPERATOR", "ADMIN"],
      required: true,
    },
    content: { type: String, required: true, trim: true, maxlength: 3000 },
    createdAt: { type: Date, required: true, default: Date.now },
  },
  { _id: false },
);

const supportTicketSchema = new Schema<SupportTicketDocument>(
  {
    ticketNumber: { type: String, required: true, unique: true },
    idempotencyKey: {
      type: String,
      required: true,
      unique: true,
      sparse: true,
    },
    creatorId: { type: Schema.Types.ObjectId, required: true, index: true },
    creatorRole: {
      type: String,
      enum: SUPPORT_TICKET_CREATOR_ROLES,
      required: true,
    },
    creatorName: { type: String, required: true, trim: true, maxlength: 120 },
    creatorEmail: {
      type: String,
      required: true,
      trim: true,
      lowercase: true,
    },
    subject: { type: String, required: true, trim: true, maxlength: 180 },
    status: {
      type: String,
      enum: SUPPORT_TICKET_STATUSES,
      required: true,
      default: "OPEN",
    },
    messages: { type: [messageSchema], default: [] },
    lastSenderRole: {
      type: String,
      enum: ["CREATOR", "ADMIN"],
      required: true,
      default: "CREATOR",
    },
    creatorUnreadCount: { type: Number, required: true, default: 0 },
    adminUnreadCount: { type: Number, required: true, default: 1 },
    creatorLastReadAt: { type: Date, default: null },
    adminLastReadAt: { type: Date, default: null },
    conversationDeleted: { type: Boolean, required: true, default: false },
    deletedByAdminId: { type: Schema.Types.ObjectId, default: null },
    deletedAt: { type: Date, default: null },
    lastActivityAt: { type: Date, required: true, default: Date.now },
  },
  { collection: "support_tickets", timestamps: true },
);

supportTicketSchema.index({ creatorId: 1, lastActivityAt: -1 });
supportTicketSchema.index({ status: 1, lastActivityAt: -1 });

export const SupportTicketModel =
  (mongoose.models.SupportTicket as
    | mongoose.Model<SupportTicketDocument>
    | undefined) ??
  mongoose.model<SupportTicketDocument>(
    "SupportTicket",
    supportTicketSchema,
    "support_tickets",
  );
