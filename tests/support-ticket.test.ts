import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  createSupportTicketSchema,
  replySupportTicketSchema,
  updateSupportTicketStatusSchema,
} from "../src/controllers/support-ticket.controller.js";
import {
  assertCreatorRole,
  buildMarkReadFilter,
  buildReplyFilter,
  canReplyForTurn,
  generateSupportTicketNumber,
  isDuplicateKeyError,
  type SupportTicketDto,
} from "../src/services/support-ticket.service.js";
import { Types } from "mongoose";

describe("Support Ticket System", () => {
  it("validates ticket creation, reply, and status input", () => {
    assert.equal(
      createSupportTicketSchema.safeParse({
        subject: "Need help",
        message: "I need help with my CareNest account.",
        requestId: "a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11",
      }).success,
      true,
    );
    assert.equal(
      createSupportTicketSchema.safeParse({
        subject: "Need help",
        message: "short",
        requestId: "a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11",
      }).success,
      false,
    );
    assert.equal(
      replySupportTicketSchema.safeParse({ message: "Follow-up" }).success,
      true,
    );
    assert.equal(
      updateSupportTicketStatusSchema.safeParse({ status: "RESOLVED" })
        .success,
      true,
    );
  });

  it("enforces strict alternating turns and closed/deleted protection", () => {
    assert.equal(canReplyForTurn("CREATOR", "ADMIN", "OPEN", false), true);
    assert.equal(canReplyForTurn("CREATOR", "CREATOR", "OPEN", false), false);
    assert.equal(canReplyForTurn("ADMIN", "CREATOR", "OPEN", false), true);
    assert.equal(canReplyForTurn("ADMIN", "ADMIN", "OPEN", false), true);
    assert.equal(canReplyForTurn("ADMIN", "CREATOR", "OPEN", false), true);
    assert.equal(canReplyForTurn("CREATOR", "ADMIN", "CLOSED", false), false);
    assert.equal(canReplyForTurn("CREATOR", "ADMIN", "OPEN", true), false);
  });

  it("defines a predictable support ticket response shape", () => {
    const ticket = {
      id: "ticket-id",
      ticketNumber: "CN-TEST",
      creatorRole: "USER",
      creatorName: "Patient",
      creatorEmail: "patient@example.com",
      subject: "Help",
      status: "OPEN",
      messages: [],
      creatorUnreadCount: 0,
      adminUnreadCount: 1,
      conversationDeleted: false,
      deletedAt: null,
      deletedByAdminId: null,
      lastActivityAt: "2026-01-01T00:00:00.000Z",
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
      canCreatorReply: false,
      canAdminReply: true,
    } satisfies SupportTicketDto;

    assert.equal(ticket.ticketNumber, "CN-TEST");
    assert.equal(ticket.canAdminReply, true);
  });

  it("detects idempotency duplicates and ticket-number collisions", () => {
    const idempotencyDuplicate = {
      code: 11000,
      keyPattern: { idempotencyKey: 1 },
    };
    const ticketNumberDuplicate = {
      code: 11000,
      keyPattern: { ticketNumber: 1 },
    };

    assert.equal(
      isDuplicateKeyError(idempotencyDuplicate, "idempotencyKey"),
      true,
    );
    assert.equal(
      isDuplicateKeyError(idempotencyDuplicate, "ticketNumber"),
      false,
    );
    assert.equal(
      isDuplicateKeyError(ticketNumberDuplicate, "ticketNumber"),
      true,
    );
  });

  it("builds an observed-activity mark-read filter for race safety", () => {
    const ticketId = new Types.ObjectId();
    const observedAt = new Date("2026-01-01T00:00:00.000Z");
    const creatorFilter = buildMarkReadFilter(
      ticketId,
      {
        id: new Types.ObjectId().toString(),
        email: "patient@example.com",
        role: "USER",
        operatorVerified: false,
      },
      observedAt,
    );
    const adminFilter = buildMarkReadFilter(
      ticketId,
      {
        id: new Types.ObjectId().toString(),
        email: "admin@example.com",
        role: "ADMIN",
        operatorVerified: false,
      },
      observedAt,
    );

    assert.equal(creatorFilter.lastActivityAt, observedAt);
    assert.equal(adminFilter.lastActivityAt, observedAt);
    assert.ok("creatorId" in creatorFilter);
    assert.equal("creatorId" in adminFilter, false);
  });

  it("rejects creator role mismatch and generates collision-resistant numbers", () => {
    assert.throws(
      () =>
        assertCreatorRole(
          {
            id: "user-id",
            email: "doctor@example.com",
            role: "OPERATOR",
            operatorVerified: true,
          },
          "USER",
        ),
      /Ticket access denied/,
    );

    const number = generateSupportTicketNumber();
    assert.match(number, /^CN-\d+-[A-F0-9]{12}$/);
  });

  it("allows Admin consecutive replies while retaining creator turn filters", () => {
    const ticketId = new Types.ObjectId();
    const adminFilter = buildReplyFilter(ticketId, {
      id: new Types.ObjectId().toString(),
      email: "admin@example.com",
      role: "ADMIN",
      operatorVerified: false,
    });
    const creatorFilter = buildReplyFilter(ticketId, {
      id: new Types.ObjectId().toString(),
      email: "patient@example.com",
      role: "USER",
      operatorVerified: false,
    });

    assert.equal("lastSenderRole" in adminFilter, false);
    assert.equal(adminFilter.conversationDeleted, false);
    assert.equal(creatorFilter.lastSenderRole, "ADMIN");
    assert.equal(creatorFilter.creatorRole, "USER");
  });
});
