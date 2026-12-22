import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

// Message notifications link shoppers to `<shop>/?chat=<conversation id>`
// (services/notification/internal/service/sitelink.go).
test("the support dock opens the chat for ?chat= and a signed-out shopper returns to it after login", () => {
  const dock = read("./SiteSupportDock.tsx");
  assert.ok(dock.includes('useSearchParams().has("chat")'));
  assert.ok(dock.includes("<ChatLinkListener onOpen={handleOpenShopChat} />"));
  assert.ok(
    dock.includes('searchParams.delete("chat")'),
    "the parameter is used up, so the next notification opens the chat again"
  );

  const widget = read("../chat/SiteChatWidget.tsx");
  assert.ok(widget.includes('encodeURIComponent(`${pathname || "/"}?chat=1`)'));
});

test("chat pictures hold their height while they load, so an opened chat ends at the newest message", () => {
  const widget = read("../chat/SiteChatWidget.tsx");
  assert.match(widget, /alt="Ảnh đính kèm trong trò chuyện"\s+className="h-52 /);
  const inbox = read("../../app/(seller)/seller/chat/SellerChatClient.tsx");
  assert.match(inbox, /alt="Ảnh đính kèm trong hội thoại"\s+className="h-60 /);
});
