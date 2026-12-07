// Run: node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/features/admin/adminSupportHelpers.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  ALLOWED_SUPPORT_STATUS_FILTERS,
  canMutateSupportTicket,
  filterSupportTicketsLocally,
  getSupportTicketStatusMeta,
  isWaitingSupportTicket,
  parseSupportTicketId,
  validateUpdateSupportTicketInput,
} from "./adminSupportHelpers.ts";
import { canAccessAdminPath, roleHasCapability } from "../../lib/admin-rbac.ts";

test("support ticket status metadata and waiting/mutation predicates", () => {
  assert.deepEqual(getSupportTicketStatusMeta("open"), { label: "Mới tạo", tone: "warning" });
  assert.deepEqual(getSupportTicketStatusMeta("queued_offline"), {
    label: "Chờ ngoài giờ",
    tone: "warning",
  });
  assert.deepEqual(getSupportTicketStatusMeta("connected"), {
    label: "Đã kết nối chat",
    tone: "info",
  });
  assert.deepEqual(getSupportTicketStatusMeta("in_progress"), {
    label: "Đang xử lý",
    tone: "info",
  });
  assert.deepEqual(getSupportTicketStatusMeta("resolved"), {
    label: "Đã giải quyết",
    tone: "success",
  });
  assert.deepEqual(getSupportTicketStatusMeta("closed"), { label: "Đã đóng", tone: "neutral" });

  assert.equal(isWaitingSupportTicket("open"), true);
  assert.equal(isWaitingSupportTicket("connected"), true);
  assert.equal(isWaitingSupportTicket("queued_offline"), true);
  assert.equal(isWaitingSupportTicket("in_progress"), false);
  assert.equal(canMutateSupportTicket("open"), true);
  assert.equal(canMutateSupportTicket("resolved"), true);
  assert.equal(canMutateSupportTicket("closed"), false);
  assert.equal(ALLOWED_SUPPORT_STATUS_FILTERS.has("active"), true);
  assert.equal(ALLOWED_SUPPORT_STATUS_FILTERS.has("invalid"), false);
});

test("parseSupportTicketId accepts valid UUID and rejects traversal or garbage", () => {
  assert.equal(
    parseSupportTicketId("11111111-1111-4111-8111-111111111111"),
    "11111111-1111-4111-8111-111111111111"
  );
  assert.equal(parseSupportTicketId("../admin"), null);
  assert.equal(parseSupportTicketId("not-a-uuid"), null);
  assert.equal(parseSupportTicketId(""), null);
});

test("validateUpdateSupportTicketInput validates transitions and note bounds", () => {
  const empty = validateUpdateSupportTicketInput({});
  assert.equal(empty.ok, false);
  assert.equal(empty.code, "EMPTY_UPDATE");

  const badStatus = validateUpdateSupportTicketInput({ status: "deleted" });
  assert.equal(badStatus.ok, false);
  assert.equal(badStatus.code, "INVALID_STATUS");

  const longNote = validateUpdateSupportTicketInput({
    status: "resolved",
    resolution_note: "a".repeat(2001),
  });
  assert.equal(longNote.ok, false);
  assert.equal(longNote.code, "NOTE_TOO_LONG");

  const valid = validateUpdateSupportTicketInput({
    status: "RESOLVED",
    resolution_note: "  Đã hỗ trợ đổi size thành công.  ",
  });
  assert.equal(valid.ok, true);
  assert.deepEqual(valid.value, {
    status: "resolved",
    resolution_note: "Đã hỗ trợ đổi size thành công.",
  });
});

test("filterSupportTicketsLocally matches ticket code, summary, reason, and shop", () => {
  const tickets = [
    {
      id: "11111111-1111-4111-8111-111111111111",
      ticket_code: "#HT-11111111",
      user_id: "buyer-1",
      shop_id: "shop-alpha",
      conversation_id: "",
      chat_conversation_id: "chat-1",
      reason: "Chậm giao hàng",
      summary: "Đơn trễ 2 ngày",
      status: "open",
      assigned_to: "",
      resolution_note: "",
    },
    {
      id: "22222222-2222-4222-8222-222222222222",
      ticket_code: "#HT-22222222",
      user_id: "buyer-2",
      shop_id: "shop-beta",
      conversation_id: "",
      chat_conversation_id: "",
      reason: "Hỏi bảo hành",
      summary: "Bảo hành tai nghe",
      status: "resolved",
      assigned_to: "cskh-1",
      resolution_note: "Đã gửi phiếu bảo hành",
    },
  ];

  assert.equal(filterSupportTicketsLocally(tickets, "").length, 2);
  assert.equal(filterSupportTicketsLocally(tickets, "HT-2222").length, 1);
  assert.equal(filterSupportTicketsLocally(tickets, "tai nghe")[0].id, tickets[1].id);
  assert.equal(filterSupportTicketsLocally(tickets, "shop-alpha")[0].id, tickets[0].id);
});

test("admin RBAC enforces support_tickets capabilities and /admin/support access", () => {
  for (const role of ["super_admin", "admin", "cskh", "ops"]) {
    assert.equal(roleHasCapability(role, "support_tickets.read"), true, `${role} should read`);
    assert.equal(canAccessAdminPath(role, "/admin/support"), true, `${role} should access page`);
  }
  for (const role of ["moderator", "accountant", "buyer", "seller"]) {
    assert.equal(roleHasCapability(role, "support_tickets.read"), false, `${role} must not read`);
    assert.equal(canAccessAdminPath(role, "/admin/support"), false, `${role} must not access page`);
  }
  for (const role of ["super_admin", "admin", "cskh"]) {
    assert.equal(roleHasCapability(role, "support_tickets.write"), true, `${role} should write`);
  }
  for (const role of ["ops", "moderator", "accountant", "buyer", "seller"]) {
    assert.equal(roleHasCapability(role, "support_tickets.write"), false, `${role} must not write`);
  }
});
