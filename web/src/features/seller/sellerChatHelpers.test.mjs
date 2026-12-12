// Unit tests for seller chat unread conversation label count & server count parsing (L8).
// Run: cd web && node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/features/seller/sellerChatHelpers.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  countLoadedUnreadConversations,
  extractUnreadConversationsCount,
  parseUnreadConversationsCount,
  resolveSellerUnreadConversationLabelCount,
} from "./sellerChatHelpers.ts";

function makeLoadedConversations(totalLoaded, unreadCount) {
  return Array.from({ length: totalLoaded }, (_, idx) => ({
    unread_count: idx < unreadCount ? (idx % 3) + 1 : 0,
  }));
}

test("L8: shop Bach Dang — 76 total, 20 loaded (17 unread), server 70 -> 70", () => {
  const conversations = makeLoadedConversations(20, 17);
  assert.equal(countLoadedUnreadConversations(conversations), 17);
  assert.equal(
    resolveSellerUnreadConversationLabelCount({
      serverUnreadConversations: 70,
      baselineLoadedUnread: 17,
      conversations,
    }),
    70
  );
});

test("L8: reading 1 loaded unread conversation (17 -> 16) decrements label immediately to 69", () => {
  const afterReadOne = makeLoadedConversations(20, 16);
  assert.equal(
    resolveSellerUnreadConversationLabelCount({
      serverUnreadConversations: 70,
      baselineLoadedUnread: 17,
      conversations: afterReadOne,
    }),
    69
  );
});

test("L8: new unread message on previously read loaded conversation increments label immediately", () => {
  const afterNewMsg = makeLoadedConversations(20, 18);
  assert.equal(
    resolveSellerUnreadConversationLabelCount({
      serverUnreadConversations: 70,
      baselineLoadedUnread: 17,
      conversations: afterNewMsg,
    }),
    71
  );
});

test("L8: falls back to loaded unread count when server unread_conversations is missing or invalid", () => {
  const conversations = makeLoadedConversations(20, 17);
  for (const missingOrInvalid of [undefined, null, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.equal(
      resolveSellerUnreadConversationLabelCount({
        serverUnreadConversations: missingOrInvalid,
        baselineLoadedUnread: 17,
        conversations,
      }),
      17
    );
  }
});

test("L8: server 0 and all conversations read stays 0 and never goes negative", () => {
  const allRead = makeLoadedConversations(20, 0);
  assert.equal(
    resolveSellerUnreadConversationLabelCount({
      serverUnreadConversations: 0,
      baselineLoadedUnread: 0,
      conversations: allRead,
    }),
    0
  );
  // Even if baseline was stale/higher than current loaded unread, result clamps at 0.
  assert.equal(
    resolveSellerUnreadConversationLabelCount({
      serverUnreadConversations: 0,
      baselineLoadedUnread: 2,
      conversations: allRead,
    }),
    0
  );
});

test("L8: parseUnreadConversationsCount and extractUnreadConversationsCount validate non-negative integers", () => {
  assert.equal(parseUnreadConversationsCount(0), 0);
  assert.equal(parseUnreadConversationsCount(70), 70);
  assert.equal(parseUnreadConversationsCount(-0), 0);

  for (const invalid of [undefined, null, -1, 1.25, "70", true, {}, [], Number.NaN, Infinity]) {
    assert.equal(parseUnreadConversationsCount(invalid), undefined);
  }

  assert.equal(extractUnreadConversationsCount({ unread_conversations: 70 }), 70);
  assert.equal(extractUnreadConversationsCount({ unread_conversations: 0 }), 0);
  assert.equal(extractUnreadConversationsCount({ total_unread: 70 }), undefined);
  assert.equal(extractUnreadConversationsCount({ unread_conversations: -5 }), undefined);
  assert.equal(extractUnreadConversationsCount({ unread_conversations: "70" }), undefined);
  assert.equal(extractUnreadConversationsCount(null), undefined);
});
