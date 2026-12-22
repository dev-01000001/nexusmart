// Run: cd web && node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/features/admin/adminNotificationBell.test.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const read = (name) => readFileSync(new URL(name, import.meta.url), "utf8");

test("the admin top bar shows the staff notification bell", () => {
  assert.ok(read("./AdminShell.tsx").includes("headerActions={<AdminNotificationBell />}"));
  const bell = read("./AdminNotificationBell.tsx");
  assert.ok(bell.includes("/api/admin/notifications"));
  assert.ok(bell.includes("loadNextNotifications("), "notifications past the first page too");
});

// Links are built in services/notification/internal/service/notification.go.
test("the pages staff notifications link to open the ticket or case the link names", () => {
  const tickets = read("./AdminSupportTicketsClient.tsx");
  assert.ok(tickets.includes('useSearchParams().get("ticket_id")'));
  assert.ok(tickets.includes('dropSearchParam("ticket_id")'), "the same link works a second time");

  const returns = read("./AdminReturnsClient.tsx");
  assert.ok(
    returns.includes("detailById[selectedId]"),
    "a case older than the loaded rows opens too"
  );
  assert.ok(returns.includes('dropSearchParam("selected")'), "the same link works a second time");
});
