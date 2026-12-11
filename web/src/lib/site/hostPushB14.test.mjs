import assert from "node:assert/strict";
import test from "node:test";
import { isBuyerApiPath, isSiteApiPath } from "./host.ts";

test("B14 exempts /api/notifications/push/* from isBuyerApiPath so root-host sellers can enable Web Push while keeping site access and blocking buyer notification feeds", () => {
  // Push config & subscriptions must NOT be treated as buyer-only (allowed on root host)
  assert.equal(isBuyerApiPath("/api/notifications/push"), false);
  assert.equal(isBuyerApiPath("/api/notifications/push/config"), false);
  assert.equal(isBuyerApiPath("/api/notifications/push/subscriptions"), false);

  // Must remain allowed on published site hosts for buyers
  assert.equal(isSiteApiPath("/api/notifications/push/config"), true);
  assert.equal(isSiteApiPath("/api/notifications/push/subscriptions"), true);

  // Existing exemption for preferences stays intact
  assert.equal(isBuyerApiPath("/api/notifications/preferences"), false);

  // Prefix boundary: unrelated paths starting with /api/notifications/pushx stay buyer-only
  assert.equal(isBuyerApiPath("/api/notifications/push-extra"), true);
  assert.equal(isBuyerApiPath("/api/notifications"), true);
  assert.equal(isBuyerApiPath("/api/notifications/notif-1/read"), true);
});
