// Unit tests for S3 (UC-B14): read_receipt WS parsing, seen indicator, and open-conversation mark-read.
// Run: node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/features/chat/readReceipt.test.mjs
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  applyReadReceiptCursor,
  normalizeConversation,
  parseOptionalChatMarkReadBody,
  parseWsIncomingEvent,
  resolveLastSeenOwnMessageId,
  resolveMarkReadTarget,
} from "./chatTypes.ts";

describe("S3 (UC-B14): read_receipt parsing and seen indicator", () => {
  it("parses real backend read_receipt WS frames (and preserves legacy read frames)", () => {
    const backendFrame = JSON.stringify({
      type: "read_receipt",
      conversation_id: "conv-1",
      reader_id: "seller-u1",
      reader_role: "seller",
      last_read_seq: 14,
      instance_id: "chat-inst-1",
    });

    const parsed = parseWsIncomingEvent(backendFrame);
    assert.deepEqual(parsed, {
      type: "read",
      conversation_id: "conv-1",
      reader_id: "seller-u1",
      reader_role: "seller",
      last_read_seq: 14,
    });

    const legacy = parseWsIncomingEvent(
      JSON.stringify({ type: "read", conversation_id: "conv-1", last_read_seq: 9 })
    );
    assert.equal(legacy?.type, "read");
    if (legacy?.type === "read") {
      assert.equal(legacy.last_read_seq, 9);
    }
  });

  it("preserves buyer_last_read_seq and seller_last_read_seq in normalizeConversation", () => {
    const conv = normalizeConversation({
      id: "conv-1",
      buyer_id: "buyer-1",
      shop_id: "shop-1",
      buyer_last_read_seq: 5,
      seller_last_read_seq: 12,
      unread_count: 2,
    });
    assert.ok(conv);
    assert.equal(conv.buyer_last_read_seq, 5);
    assert.equal(conv.seller_last_read_seq, 12);
    assert.equal(conv.unread_count, 2);
  });

  it("advances peer read cursor monotonically only on peer receipts and picks latest seen own message", () => {
    // Buyer receives own echo -> must NOT mark own messages as seen by seller
    const afterOwnEcho = applyReadReceiptCursor({
      currentPeerLastReadSeq: 4,
      viewerRole: "buyer",
      viewerUserId: "buyer-1",
      event: {
        type: "read",
        conversation_id: "conv-1",
        reader_id: "buyer-1",
        reader_role: "buyer",
        last_read_seq: 10,
      },
    });
    assert.equal(afterOwnEcho, 4);

    // Buyer receives seller read_receipt -> advances cursor to 8
    const afterSellerRead = applyReadReceiptCursor({
      currentPeerLastReadSeq: afterOwnEcho,
      viewerRole: "buyer",
      viewerUserId: "buyer-1",
      event: {
        type: "read",
        conversation_id: "conv-1",
        reader_id: "seller-1",
        reader_role: "seller",
        last_read_seq: 8,
      },
    });
    assert.equal(afterSellerRead, 8);

    // Out-of-order smaller seq never regresses cursor
    const afterStale = applyReadReceiptCursor({
      currentPeerLastReadSeq: afterSellerRead,
      viewerRole: "buyer",
      viewerUserId: "buyer-1",
      event: {
        type: "read",
        conversation_id: "conv-1",
        reader_id: "seller-1",
        reader_role: "seller",
        last_read_seq: 6,
      },
    });
    assert.equal(afterStale, 8);

    const messages = [
      {
        id: "m-5",
        conversation_id: "conv-1",
        sender_id: "buyer-1",
        sender_role: "buyer",
        kind: "text",
        body: "Xin chào",
        ref_id: "",
        seq: 5,
        created_at: "2026-12-08T10:00:00Z",
      },
      {
        id: "m-7",
        conversation_id: "conv-1",
        sender_id: "buyer-1",
        sender_role: "buyer",
        kind: "text",
        body: "Áo này còn size M không?",
        ref_id: "",
        seq: 7,
        created_at: "2026-12-08T10:01:00Z",
      },
      {
        id: "m-9",
        conversation_id: "conv-1",
        sender_id: "buyer-1",
        sender_role: "buyer",
        kind: "text",
        body: "Mình muốn đặt 2 chiếc",
        ref_id: "",
        seq: 9,
        created_at: "2026-12-08T10:02:00Z",
      },
      {
        id: "cli-optimistic",
        conversation_id: "conv-1",
        sender_id: "buyer-1",
        sender_role: "buyer",
        kind: "text",
        body: "Đang gửi...",
        ref_id: "",
        created_at: "2026-12-08T10:03:00Z",
      },
    ];

    const isOwn = (m) => m.sender_role === "buyer";
    assert.equal(
      resolveLastSeenOwnMessageId(messages, { peerLastReadSeq: 0, isOwnMessage: isOwn }),
      null
    );
    assert.equal(
      resolveLastSeenOwnMessageId(messages, { peerLastReadSeq: 8, isOwnMessage: isOwn }),
      "m-7"
    );
    assert.equal(
      resolveLastSeenOwnMessageId(messages, { peerLastReadSeq: 12, isOwnMessage: isOwn }),
      "m-9"
    );
  });

  it("detects unread offline messages when opening conversation and skips redundant mark-read", () => {
    const messages = [
      {
        id: "m-1",
        conversation_id: "conv-1",
        sender_id: "buyer-1",
        sender_role: "buyer",
        kind: "text",
        body: "Chào shop",
        ref_id: "",
        seq: 1,
        created_at: "2026-12-08T09:00:00Z",
      },
      {
        id: "m-2",
        conversation_id: "conv-1",
        sender_id: "seller-1",
        sender_role: "seller",
        kind: "text",
        body: "Shop còn hàng nhé",
        ref_id: "",
        seq: 2,
        created_at: "2026-12-08T09:05:00Z",
      },
      {
        id: "m-3",
        conversation_id: "conv-1",
        sender_id: "seller-1",
        sender_role: "seller",
        kind: "text",
        body: "Bạn đặt sớm để shop gửi trong ngày",
        ref_id: "",
        seq: 3,
        created_at: "2026-12-08T09:06:00Z",
      },
    ];

    // Offline messages received while buyer_last_read_seq=1, unread_count=2
    const target = resolveMarkReadTarget({
      messages,
      conversation: { unread_count: 2, buyer_last_read_seq: 1, last_message_seq: 3 },
      viewerRole: "buyer",
      viewerUserId: "buyer-1",
      lastMarkedSeq: 1,
    });
    assert.deepEqual(target, {
      shouldMarkRead: true,
      lastReadSeq: 3,
      messageId: "m-3",
    });

    // Once marked up to seq=3 and unread_count=0 -> no redundant call
    const alreadyRead = resolveMarkReadTarget({
      messages,
      conversation: { unread_count: 0, buyer_last_read_seq: 3, last_message_seq: 3 },
      viewerRole: "buyer",
      viewerUserId: "buyer-1",
      lastMarkedSeq: 3,
    });
    assert.equal(alreadyRead.shouldMarkRead, false);
  });

  it("validates optional mark-read BFF request bodies strictly", () => {
    assert.deepEqual(parseOptionalChatMarkReadBody(new Uint8Array()), { ok: true, value: {} });
    assert.deepEqual(parseOptionalChatMarkReadBody(new TextEncoder().encode("   ")), {
      ok: true,
      value: {},
    });
    assert.deepEqual(
      parseOptionalChatMarkReadBody(
        new TextEncoder().encode(JSON.stringify({ last_read_seq: 15, message_id: "msg-15" }))
      ),
      { ok: true, value: { last_read_seq: 15, message_id: "msg-15" } }
    );
    assert.equal(
      parseOptionalChatMarkReadBody(new TextEncoder().encode('{"last_read_seq":-1}')).ok,
      false
    );
    assert.equal(parseOptionalChatMarkReadBody(new TextEncoder().encode("{bad-json")).ok, false);
  });
});
