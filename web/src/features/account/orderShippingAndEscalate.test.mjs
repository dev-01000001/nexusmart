import test from "node:test";
import assert from "node:assert/strict";
import {
  appendEscalateEvidenceUrl,
  buildEscalateReturnPayload,
  resolveShippingInTransitGuidance,
} from "./orderMeta.ts";

test("resolveShippingInTransitGuidance returns guidance with tracking code for SHIPPING orders", () => {
  const guidance = resolveShippingInTransitGuidance({
    orderStatus: "SHIPPING",
    canCancel: false,
    canUpdateAddress: false,
    trackingCode: "GHN-889900",
    carrierLabel: "Giao Hàng Nhanh",
  });

  assert.ok(guidance);
  assert.equal(guidance.trackingCode, "GHN-889900");
  assert.equal(guidance.carrierLabel, "Giao Hàng Nhanh");
  assert.match(guidance.summary, /không thể hủy/i);
  assert.match(guidance.summary, /địa chỉ/i);
  assert.match(guidance.returnHint, /trả hàng\/hoàn tiền/i);
  assert.match(guidance.carrierHint, /đơn vị vận chuyển/i);
  assert.match(guidance.carrierHint, /GHN-889900/);
});

test("resolveShippingInTransitGuidance works without tracking code and omits non-SHIPPING statuses", () => {
  const withoutCode = resolveShippingInTransitGuidance({
    orderStatus: "shipping",
    canCancel: false,
    canUpdateAddress: false,
    trackingCode: "   ",
  });
  assert.ok(withoutCode);
  assert.equal(withoutCode.trackingCode, null);
  assert.match(withoutCode.carrierHint, /đơn vị vận chuyển/i);

  assert.equal(
    resolveShippingInTransitGuidance({
      orderStatus: "PREPARING",
      canCancel: true,
      canUpdateAddress: true,
      trackingCode: "GHN-1",
    }),
    null
  );
  assert.equal(
    resolveShippingInTransitGuidance({
      orderStatus: "DELIVERED",
      canCancel: false,
      canUpdateAddress: false,
      trackingCode: "GHN-1",
    }),
    null
  );
  assert.equal(
    resolveShippingInTransitGuidance({
      orderStatus: "CANCELLED",
      canCancel: false,
      canUpdateAddress: false,
    }),
    null
  );
});

test("appendEscalateEvidenceUrl enforces https://, deduplication, and merged max limit", () => {
  const insecure = appendEscalateEvidenceUrl([], "http://example.com/photo.jpg");
  assert.equal(insecure.ok, false);
  assert.match(insecure.error ?? "", /https:\/\//);

  const scriptUrl = appendEscalateEvidenceUrl([], "javascript:alert(1)");
  assert.equal(scriptUrl.ok, false);

  const first = appendEscalateEvidenceUrl([], "  https://cdn.example.com/a.jpg  ");
  assert.deepEqual(first, { ok: true, urls: ["https://cdn.example.com/a.jpg"] });

  const dupCurrent = appendEscalateEvidenceUrl(first.urls, "https://cdn.example.com/a.jpg");
  assert.equal(dupCurrent.ok, false);

  const dupExisting = appendEscalateEvidenceUrl([], "https://cdn.example.com/old.jpg", [
    "https://cdn.example.com/old.jpg",
  ]);
  assert.equal(dupExisting.ok, false);

  const overMergedCap = appendEscalateEvidenceUrl(
    ["https://cdn.example.com/new-1.jpg", "https://cdn.example.com/new-2.jpg"],
    "https://cdn.example.com/new-3.jpg",
    [
      "https://cdn.example.com/old-1.jpg",
      "https://cdn.example.com/old-2.jpg",
      "https://cdn.example.com/old-3.jpg",
    ]
  );
  assert.equal(overMergedCap.ok, false);
  assert.match(overMergedCap.error ?? "", /tối đa 5/i);
});

test("buildEscalateReturnPayload validates reason and forwards https:// evidence_urls", () => {
  const shortReason = buildEscalateReturnPayload({
    reason: "ngắn",
    evidenceUrls: [],
  });
  assert.equal(shortReason.ok, false);
  if (!shortReason.ok) {
    assert.equal(shortReason.field, "reason");
  }

  const withAddedAndPending = buildEscalateReturnPayload({
    reason: "  Sản phẩm nhận được bị lỗi đường may, shop từ chối không thỏa đáng  ",
    evidenceUrls: ["https://cdn.example.com/1.jpg"],
    existingEvidenceUrls: ["https://cdn.example.com/initial.jpg"],
    pendingEvidenceInput: "https://cdn.example.com/2.jpg",
  });
  assert.deepEqual(withAddedAndPending, {
    ok: true,
    payload: {
      reason: "Sản phẩm nhận được bị lỗi đường may, shop từ chối không thỏa đáng",
      evidence_urls: ["https://cdn.example.com/1.jpg", "https://cdn.example.com/2.jpg"],
    },
  });

  const invalidPending = buildEscalateReturnPayload({
    reason: "Lý do khiếu nại đầy đủ thông tin trên 10 ký tự",
    evidenceUrls: [],
    pendingEvidenceInput: "http://not-https.example.com/1.jpg",
  });
  assert.equal(invalidPending.ok, false);
  if (!invalidPending.ok) {
    assert.equal(invalidPending.field, "evidence");
  }
});
