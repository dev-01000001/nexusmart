// Unit tests for UC-PAY06 payment-timeout reorder notification links (?action=reorder).
// Run: node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/features/account/orderReorderHelpers.test.mjs
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { sanitizeNextPath } from "../../lib/redirect.ts";
import { sanitizeNotificationSiteLink } from "./accountTypes.ts";
import {
  buildOrderDetailNextPath,
  isReorderActionParam,
  isReorderNotificationLink,
  shouldPromptAutoReorder,
  stripReorderActionFromLink,
} from "./orderReorderHelpers.ts";

describe("UC-PAY06: orderReorderHelpers", () => {
  it("recognizes ?action=reorder query values from Next searchParams", () => {
    assert.equal(isReorderActionParam("reorder"), true);
    assert.equal(isReorderActionParam("  REORDER  "), true);
    assert.equal(isReorderActionParam(["reorder", "other"]), true);
    assert.equal(isReorderActionParam(["", "reorder"]), true);

    assert.equal(isReorderActionParam("view"), false);
    assert.equal(isReorderActionParam(["view", "reorder"]), false);
    assert.equal(isReorderActionParam(""), false);
    assert.equal(isReorderActionParam(undefined), false);
    assert.equal(isReorderActionParam(null), false);
  });

  it("detects relative, legacy, and cross-shop order detail links with action=reorder", () => {
    assert.equal(isReorderNotificationLink("/orders/ord-1?action=reorder"), true);
    assert.equal(isReorderNotificationLink("/orders/ord-1?ref=notif&action=reorder#top"), true);
    assert.equal(isReorderNotificationLink("/don-hang/ord-1?action=reorder"), true);
    assert.equal(
      isReorderNotificationLink("https://gom-su.nexusmart.vn/orders/ord-1?action=reorder"),
      true
    );
    assert.equal(
      isReorderNotificationLink(
        "http://gom-su.nexusmart.localhost:3300/orders/ord-1?action=reorder"
      ),
      true
    );

    // Non-reorder, non-order-detail, and unsafe links return false
    for (const nonMatch of [
      "/orders/ord-1",
      "/orders/ord-1?action=cancel",
      "/orders?action=reorder",
      "/orders/?action=reorder",
      "/products/ao-thun?action=reorder",
      "https://gom-su.nexusmart.vn/orders/ord-1",
      "javascript:alert(1)?action=reorder",
      "//evil.example/orders/ord-1?action=reorder",
      "",
      null,
      undefined,
    ]) {
      assert.equal(
        isReorderNotificationLink(nonMatch),
        false,
        `expected non-reorder link: ${String(nonMatch)}`
      );
    }
  });

  it("preserves action=reorder through sanitizeNotificationSiteLink for same-shop and cross-shop links", () => {
    const sameShop = sanitizeNotificationSiteLink(
      "https://gom-su.nexusmart.vn/orders/ord-pay06-1?action=reorder",
      { currentHost: "gom-su.nexusmart.vn", currentProtocol: "https:", rootHost: "nexusmart.vn" }
    );
    assert.equal(sameShop, "/orders/ord-pay06-1?action=reorder");
    assert.equal(isReorderNotificationLink(sameShop), true);

    const crossShop = sanitizeNotificationSiteLink(
      "https://other-shop.nexusmart.vn/orders/ord-pay06-2?action=reorder",
      { currentHost: "gom-su.nexusmart.vn", currentProtocol: "https:", rootHost: "nexusmart.vn" }
    );
    assert.equal(crossShop, "https://other-shop.nexusmart.vn/orders/ord-pay06-2?action=reorder");
    assert.equal(isReorderNotificationLink(crossShop), true);
  });

  it("strips action=reorder for the sibling detail link while keeping origin, other params, and hash", () => {
    assert.equal(stripReorderActionFromLink("/orders/ord-1?action=reorder"), "/orders/ord-1");
    assert.equal(
      stripReorderActionFromLink("/orders/ord-1?ref=notif&action=reorder#timeline"),
      "/orders/ord-1?ref=notif#timeline"
    );
    assert.equal(
      stripReorderActionFromLink("https://gom-su.nexusmart.vn/orders/ord-1?action=reorder"),
      "https://gom-su.nexusmart.vn/orders/ord-1"
    );
    assert.equal(
      stripReorderActionFromLink(
        "http://gom-su.nexusmart.localhost:3300/orders/ord-1?action=reorder&from=mail"
      ),
      "http://gom-su.nexusmart.localhost:3300/orders/ord-1?from=mail"
    );
    assert.equal(stripReorderActionFromLink("/orders/ord-1?tab=items"), "/orders/ord-1?tab=items");
  });

  it("builds login nextPath preserving ?action=reorder and passes sanitizeNextPath", () => {
    const withReorder = buildOrderDetailNextPath("ord-pay06-1", true);
    assert.equal(withReorder, "/orders/ord-pay06-1?action=reorder");
    assert.equal(sanitizeNextPath(withReorder), "/orders/ord-pay06-1?action=reorder");

    const plain = buildOrderDetailNextPath("ord-pay06-1", false);
    assert.equal(plain, "/orders/ord-pay06-1");
    assert.equal(sanitizeNextPath(plain), "/orders/ord-pay06-1");
  });

  it("prompts one-click reorder only when order is CANCELLED and autoReorder is true", () => {
    assert.equal(shouldPromptAutoReorder({ backendStatus: "CANCELLED" }, true), true);
    assert.equal(shouldPromptAutoReorder({ backendStatus: "cancelled" }, true), true);

    assert.equal(shouldPromptAutoReorder({ backendStatus: "CANCELLED" }, false), false);
    assert.equal(shouldPromptAutoReorder({ backendStatus: "PENDING" }, true), false);
    assert.equal(shouldPromptAutoReorder({ backendStatus: "CONFIRMED" }, true), false);
    assert.equal(shouldPromptAutoReorder({ backendStatus: "SHIPPING" }, true), false);
    assert.equal(shouldPromptAutoReorder({ backendStatus: "COMPLETED" }, true), false);
    assert.equal(shouldPromptAutoReorder(null, true), false);
    assert.equal(shouldPromptAutoReorder(undefined, true), false);
  });
});
