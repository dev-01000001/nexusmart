import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { keepOpenConversation } from "./openConversation.ts";

const conv = (id, extra = {}) => ({ id, buyer_name: `Khách ${id}`, unread_count: 0, ...extra });

test("a conversation opened from a notification stays in the inbox when it is older than the loaded page", () => {
  const page = [conv("new-1"), conv("new-2")];
  const linked = conv("old-9", { unread_count: 1 });

  assert.deepEqual(
    keepOpenConversation(page, [linked], "old-9").map((c) => c.id),
    ["new-1", "new-2", "old-9"]
  );
  assert.deepEqual(
    page.map((c) => c.id),
    ["new-1", "new-2"],
    "the loaded page itself is not changed"
  );

  // Already on the page: the fresh copy wins and nothing is added.
  assert.equal(keepOpenConversation(page, [conv("new-1", { unread_count: 5 })], "new-1"), page);
  // Nothing open, or a link that is still loading or was refused.
  assert.equal(keepOpenConversation(page, [linked], ""), page);
  assert.equal(keepOpenConversation(page, [], "old-9"), page);
});

test("the seller inbox follows ?conversation_id= and keeps the address in step with the open conversation", () => {
  const src = readFileSync(new URL("./SellerChatClient.tsx", import.meta.url), "utf8");
  assert.ok(src.includes('useSearchParams().get("conversation_id")'));
  assert.equal(
    /list\.some\(\(c\) => c\.id === prev\)/.test(src),
    false,
    "a reload must not replace the open conversation with the newest one"
  );
  assert.equal(
    src.includes("filteredConversations[0] ??"),
    false,
    "another customer's name must not stand in for the conversation that is still loading"
  );
});
