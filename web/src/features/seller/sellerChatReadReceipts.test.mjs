// Run: node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/features/seller/sellerChatReadReceipts.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  normalizeConversation,
  parseWsIncomingEvent,
  resolveLastSeenOwnMessageId,
  resolveMarkReadTarget,
} from "../chat/chatTypes.ts";
import {
  clearConversationUnreadInList,
  markSellerConversationRead,
  shouldClearUnreadAfterReadSync,
} from "./sellerReturns.ts";
import {
  applySellerWsReadReceipt,
  mergeBuyerReadCursorsFromConversations,
  resolveSellerReadCursorForConversation,
} from "./sellerChatReadReceipts.ts";

const SELLER_ID = "seller-user-1";
const BUYER_ID = "buyer-user-1";

function makeMsg(overrides) {
  return {
    id: "msg-1",
    conversation_id: "conv-1",
    sender_id: SELLER_ID,
    sender_role: "seller",
    kind: "text",
    body: "Chào bạn",
    ref_id: "",
    seq: 1,
    created_at: "2026-12-09T01:00:00Z",
    ...overrides,
  };
}

test("M2: WS read_receipt from buyer advances cursor monotonically and marks latest seen seller message", () => {
  const frame = parseWsIncomingEvent(
    JSON.stringify({
      type: "read_receipt",
      conversation_id: "conv-1",
      reader_id: BUYER_ID,
      reader_role: "buyer",
      last_read_seq: 3,
      instance_id: "chat-1",
    })
  );
  assert.ok(frame && frame.type === "read");

  const messages = [
    makeMsg({ id: "m-1", seq: 1, sender_role: "buyer", sender_id: BUYER_ID }),
    makeMsg({ id: "m-2", seq: 2, sender_role: "seller", sender_id: SELLER_ID }),
    makeMsg({ id: "m-3", seq: 3, sender_role: "seller", sender_id: SELLER_ID }),
    makeMsg({ id: "m-4", seq: 4, sender_role: "seller", sender_id: SELLER_ID }),
  ];

  // Before buyer read receipt, nothing is marked seen
  assert.equal(
    resolveLastSeenOwnMessageId(messages, {
      peerLastReadSeq: 0,
      isOwnMessage: (m) => m.sender_role === "seller",
    }),
    null
  );

  // After buyer read_receipt(seq=3), m-3 is the latest seen seller message (m-4 still unseen)
  const cursors = applySellerWsReadReceipt({}, frame, {
    sellerUserId: SELLER_ID,
    conversationMessages: messages,
  });
  assert.equal(cursors["conv-1"], 3);
  assert.equal(
    resolveLastSeenOwnMessageId(messages, {
      peerLastReadSeq: cursors["conv-1"],
      isOwnMessage: (m) => m.sender_role === "seller",
    }),
    "m-3"
  );

  // Out-of-order older read_receipt(seq=2) never regresses cursor
  const olderFrame = parseWsIncomingEvent({
    type: "read_receipt",
    conversation_id: "conv-1",
    reader_id: BUYER_ID,
    reader_role: "buyer",
    last_read_seq: 2,
  });
  assert.ok(olderFrame && olderFrame.type === "read");
  const afterOlder = applySellerWsReadReceipt(cursors, olderFrame, { sellerUserId: SELLER_ID });
  assert.equal(afterOlder, cursors);
  assert.equal(afterOlder["conv-1"], 3);
});

test("M2: ignores seller self-echo read_receipt so own messages are not falsely marked seen", () => {
  const selfByRole = parseWsIncomingEvent({
    type: "read_receipt",
    conversation_id: "conv-1",
    reader_id: "other-staff-tab",
    reader_role: "seller",
    last_read_seq: 9,
  });
  assert.ok(selfByRole && selfByRole.type === "read");
  const initial = { "conv-1": 2 };
  assert.equal(applySellerWsReadReceipt(initial, selfByRole, { sellerUserId: SELLER_ID }), initial);

  const selfById = parseWsIncomingEvent({
    type: "read",
    conversation_id: "conv-1",
    reader_id: SELLER_ID,
    last_read_seq: 9,
  });
  assert.ok(selfById && selfById.type === "read");
  assert.equal(applySellerWsReadReceipt(initial, selfById, { sellerUserId: SELLER_ID }), initial);
});

test("M2: supports legacy read frames carrying message_id without last_read_seq", () => {
  const legacyFrame = parseWsIncomingEvent({
    type: "read",
    conversation_id: "conv-1",
    reader_id: BUYER_ID,
    reader_role: "buyer",
    message_id: "m-5",
  });
  assert.ok(legacyFrame && legacyFrame.type === "read");
  const cursors = applySellerWsReadReceipt({}, legacyFrame, {
    sellerUserId: SELLER_ID,
    conversationMessages: [makeMsg({ id: "m-5", seq: 5 })],
  });
  assert.equal(cursors["conv-1"], 5);
});

test("M2: merges buyer_last_read_seq across conversations without regressing live WS cursors", () => {
  const conv1 = normalizeConversation({
    id: "conv-1",
    buyer_id: BUYER_ID,
    shop_id: "shop-1",
    buyer_last_read_seq: 2,
    seller_last_read_seq: 4,
    unread_count: 0,
  });
  const conv2 = normalizeConversation({
    id: "conv-2",
    buyer_id: "buyer-2",
    shop_id: "shop-1",
    buyer_last_read_seq: 7,
    seller_last_read_seq: 1,
    unread_count: 3,
  });
  assert.ok(conv1 && conv2);

  // Existing live cursor on conv-1 is 5 (ahead of stale API value 2)
  const merged = mergeBuyerReadCursorsFromConversations({ "conv-1": 5 }, [conv1, conv2]);
  assert.equal(merged["conv-1"], 5);
  assert.equal(merged["conv-2"], 7);
  assert.equal(resolveSellerReadCursorForConversation(conv1, merged), 5);
  assert.equal(resolveSellerReadCursorForConversation(conv2, merged), 7);
});

test("M2: opening an unread conversation marks old buyer messages read and zeroes shop unread_count", async () => {
  const conv = normalizeConversation({
    id: "conv-open",
    buyer_id: BUYER_ID,
    shop_id: "shop-1",
    last_message_seq: 3,
    seller_last_read_seq: 1,
    unread_count: 2,
  });
  assert.ok(conv);

  const messages = [
    makeMsg({
      id: "m-1",
      conversation_id: "conv-open",
      seq: 1,
      sender_role: "buyer",
      sender_id: BUYER_ID,
    }),
    makeMsg({
      id: "m-2",
      conversation_id: "conv-open",
      seq: 2,
      sender_role: "buyer",
      sender_id: BUYER_ID,
    }),
    makeMsg({
      id: "m-3",
      conversation_id: "conv-open",
      seq: 3,
      sender_role: "seller",
      sender_id: SELLER_ID,
      is_auto_reply: true,
    }),
  ];

  const target = resolveMarkReadTarget({
    messages,
    conversation: conv,
    viewerRole: "seller",
    viewerUserId: SELLER_ID,
    lastMarkedSeq: 0,
  });
  assert.equal(target.shouldMarkRead, true);
  assert.equal(target.lastReadSeq, 2);
  assert.equal(target.messageId, "m-2");

  const restPayloads = [];
  const syncResult = await markSellerConversationRead({
    conversationId: conv.id,
    lastReadSeq: target.lastReadSeq,
    messageId: target.messageId,
    sendWsRead: () => false,
    postRestRead: async (id, body) => {
      restPayloads.push({ id, body });
      return { conversation_id: id, last_read_seq: 2, unread_count: 0 };
    },
  });
  assert.equal(syncResult, "rest");
  assert.deepEqual(restPayloads, [
    { id: "conv-open", body: { last_read_seq: 2, message_id: "m-2" } },
  ]);
  assert.equal(shouldClearUnreadAfterReadSync(syncResult, true), true);

  const nextList = clearConversationUnreadInList([conv], conv.id);
  assert.equal(nextList[0].unread_count, 0);

  // Re-evaluating after unread is cleared and cursor reached 2 does not spam mark-read
  const alreadyRead = resolveMarkReadTarget({
    messages,
    conversation: { ...nextList[0], seller_last_read_seq: 2 },
    viewerRole: "seller",
    viewerUserId: SELLER_ID,
    lastMarkedSeq: 2,
  });
  assert.equal(alreadyRead.shouldMarkRead, false);
});
