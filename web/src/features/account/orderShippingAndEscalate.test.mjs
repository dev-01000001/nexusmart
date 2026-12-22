import test from "node:test";
import assert from "node:assert/strict";
import { appendEscalateEvidenceUrl, buildEscalateReturnPayload } from "./orderMeta.ts";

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
