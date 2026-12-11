// Unit tests for UC-AI12 admin support ticket chat helpers.
// Run: cd web && node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/features/admin/adminSupportChat.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  canStaffChatInSupportTicket,
  formatSupportMessageSenderLabel,
  mergeSupportMessages,
  validateSupportMessageInput,
} from "./adminSupportHelpers.ts";

const STAFF_ID = "11111111-2222-4333-8444-555555555555";
const OTHER_STAFF_ID = "99999999-8888-4777-8666-555555555555";

test("UC-AI12: canStaffChatInSupportTicket allows reading/sending only when open, linked, and assigned to current staff", () => {
  const assignedOpen = canStaffChatInSupportTicket(
    {
      status: "in_progress",
      assigned_to: STAFF_ID,
      chat_conversation_id: "conv-1",
    },
    STAFF_ID,
    true
  );
  assert.equal(assignedOpen.canRead, true);
  assert.equal(assignedOpen.canSend, true);

  // Ops role with read-only capability assigned to ticket can read but not send
  const assignedReadOnly = canStaffChatInSupportTicket(
    {
      status: "in_progress",
      assigned_to: STAFF_ID,
      chat_conversation_id: "conv-1",
    },
    STAFF_ID,
    false
  );
  assert.equal(assignedReadOnly.canRead, true);
  assert.equal(assignedReadOnly.canSend, false);

  // Unassigned or assigned to another staff -> blocked
  const unassigned = canStaffChatInSupportTicket(
    { status: "connected", assigned_to: "", chat_conversation_id: "conv-1" },
    STAFF_ID,
    true
  );
  assert.equal(unassigned.canRead, false);
  assert.equal(unassigned.canSend, false);

  const otherAssigned = canStaffChatInSupportTicket(
    { status: "in_progress", assigned_to: OTHER_STAFF_ID, chat_conversation_id: "conv-1" },
    STAFF_ID,
    true
  );
  assert.equal(otherAssigned.canRead, false);
  assert.equal(otherAssigned.canSend, false);

  // Closed ticket -> blocked
  const closed = canStaffChatInSupportTicket(
    { status: "closed", assigned_to: STAFF_ID, chat_conversation_id: "conv-1" },
    STAFF_ID,
    true
  );
  assert.equal(closed.canRead, false);
  assert.equal(closed.canSend, false);

  // No chat conversation linked -> blocked
  const noConv = canStaffChatInSupportTicket(
    { status: "in_progress", assigned_to: STAFF_ID, chat_conversation_id: "" },
    STAFF_ID,
    true
  );
  assert.equal(noConv.canRead, false);
  assert.equal(noConv.canSend, false);
});

test("UC-AI12: formatSupportMessageSenderLabel labels support messages as Nhân viên hỗ trợ NexusMart", () => {
  assert.equal(
    formatSupportMessageSenderLabel({ sender_id: STAFF_ID, sender_role: "support" }, STAFF_ID),
    "Nhân viên hỗ trợ NexusMart"
  );
  assert.equal(
    formatSupportMessageSenderLabel({ sender_id: STAFF_ID, sender_role: "" }, STAFF_ID),
    "Nhân viên hỗ trợ NexusMart"
  );
  assert.equal(
    formatSupportMessageSenderLabel({ sender_id: "buyer-1", sender_role: "buyer" }, STAFF_ID),
    "Khách hàng"
  );
  assert.equal(
    formatSupportMessageSenderLabel(
      { sender_id: "seller-1", sender_role: "seller", is_auto_reply: true },
      STAFF_ID
    ),
    "Cửa hàng (Tự động)"
  );
});

test("UC-AI12: validateSupportMessageInput and mergeSupportMessages enforce constraints and order", () => {
  const empty = validateSupportMessageInput({ body: "   " });
  assert.equal(empty.ok, false);

  const ok = validateSupportMessageInput({
    body: "  Xin chào, tôi đã tiếp nhận phiếu hỗ trợ.  ",
    client_msg_id: "msg-1",
  });
  assert.equal(ok.ok, true);
  if (ok.ok) {
    assert.equal(ok.value.kind, "text");
    assert.equal(ok.value.body, "Xin chào, tôi đã tiếp nhận phiếu hỗ trợ.");
    assert.equal(ok.value.client_msg_id, "msg-1");
  }

  const badKind = validateSupportMessageInput({ kind: "voucher", body: "CODE10" });
  assert.equal(badKind.ok, false);

  const merged = mergeSupportMessages(
    [
      { id: "m2", seq: 2, sender_id: "b", sender_role: "buyer", kind: "text", body: "Hai" },
      { id: "m1", seq: 1, sender_id: "b", sender_role: "buyer", kind: "text", body: "Một" },
    ],
    [
      { id: "m2", seq: 2, sender_id: "b", sender_role: "buyer", kind: "text", body: "Hai" },
      { id: "m3", seq: 3, sender_id: STAFF_ID, sender_role: "support", kind: "text", body: "Ba" },
    ]
  );
  assert.deepEqual(
    merged.map((m) => m.id),
    ["m1", "m2", "m3"]
  );
});
