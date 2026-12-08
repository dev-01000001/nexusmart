// Run: node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/features/seller/sellerKycAndViolations.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  KYC_MAX_BYTES,
  KYC_MAX_FILES,
  buildKycBffUrl,
  getShopViolationKindMeta,
  getShopViolationRefHref,
  mapKycUploadError,
  normalizeKycContentType,
  normalizeShopViolation,
  parseKycDocKey,
  parseKycRouteParams,
} from "./sellerKycHelpers.ts";
import { validateShopRegisterInput } from "./sellerValidation.ts";

const OWNER_UUID = "11111111-2222-4333-8444-555555555555";
const FILE_UUID_1 = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
const FILE_UUID_2 = "bbbbbbbb-cccc-4ddd-8eee-ffffffffffff";

test("M4: normalizeKycContentType allows only JPEG, PNG, and PDF", () => {
  assert.equal(normalizeKycContentType("image/jpeg"), "image/jpeg");
  assert.equal(normalizeKycContentType("IMAGE/PNG; charset=binary"), "image/png");
  assert.equal(normalizeKycContentType("application/pdf"), "application/pdf");

  for (const bad of [
    "",
    null,
    undefined,
    "image/svg+xml",
    "image/webp",
    "text/html",
    "application/octet-stream",
  ]) {
    assert.equal(normalizeKycContentType(bad), null, `expected ${String(bad)} to be rejected`);
  }
  assert.equal(KYC_MAX_BYTES, 5 * 1024 * 1024);
  assert.equal(KYC_MAX_FILES, 5);
});

test("M4: parseKycDocKey, parseKycRouteParams, and buildKycBffUrl enforce strict UUID keys and prevent traversal", () => {
  const keyPdf = `kyc/${OWNER_UUID}/${FILE_UUID_1}.pdf`;
  const parsedPdf = parseKycDocKey(keyPdf);
  assert.deepEqual(parsedPdf, {
    key: keyPdf,
    ownerId: OWNER_UUID,
    filename: `${FILE_UUID_1}.pdf`,
    ext: "pdf",
    isImage: false,
  });

  const keyJpg = `kyc/${OWNER_UUID}/${FILE_UUID_2}.jpg`;
  const parsedJpg = parseKycDocKey(keyJpg);
  assert.equal(parsedJpg?.isImage, true);
  assert.equal(parsedJpg?.ext, "jpg");

  assert.equal(
    buildKycBffUrl(keyPdf, "admin"),
    `/api/admin/shops/kyc-documents/${OWNER_UUID}/${FILE_UUID_1}.pdf`
  );
  assert.equal(
    buildKycBffUrl(keyPdf, "admin", { download: true }),
    `/api/admin/shops/kyc-documents/${OWNER_UUID}/${FILE_UUID_1}.pdf?download=1`
  );
  assert.equal(
    buildKycBffUrl(keyJpg, "seller"),
    `/api/seller/kyc-documents/${OWNER_UUID}/${FILE_UUID_2}.jpg`
  );

  assert.deepEqual(parseKycRouteParams(OWNER_UUID, `${FILE_UUID_1}.png`), {
    ownerId: OWNER_UUID,
    filename: `${FILE_UUID_1}.png`,
    key: `kyc/${OWNER_UUID}/${FILE_UUID_1}.png`,
  });

  for (const badKey of [
    "",
    `media/${OWNER_UUID}/${FILE_UUID_1}.jpg`,
    `kyc/${OWNER_UUID}/${FILE_UUID_1}.svg`,
    `kyc/${OWNER_UUID}/${FILE_UUID_1}.webp`,
    `kyc/../${OWNER_UUID}/${FILE_UUID_1}.jpg`,
    `kyc/${OWNER_UUID}/../${FILE_UUID_1}.jpg`,
    `kyc/not-a-uuid/${FILE_UUID_1}.jpg`,
    `kyc/${OWNER_UUID}/not-a-uuid.pdf`,
    `kyc/${OWNER_UUID}/${FILE_UUID_1.toUpperCase()}.jpg`,
  ]) {
    assert.equal(parseKycDocKey(badKey), null, `expected bad key ${badKey} to be rejected`);
    assert.equal(buildKycBffUrl(badKey, "admin"), null);
  }

  assert.equal(parseKycRouteParams("../etc", `${FILE_UUID_1}.pdf`), null);
  assert.equal(parseKycRouteParams(OWNER_UUID, `${FILE_UUID_1}.exe`), null);
});

test("M4: validateShopRegisterInput supports kyc_doc_keys alone or alongside business_license_doc and rejects bad keys", () => {
  const key1 = `kyc/${OWNER_UUID}/${FILE_UUID_1}.pdf`;
  const key2 = `kyc/${OWNER_UUID}/${FILE_UUID_2}.png`;

  // Valid with kyc_doc_keys only (empty business_license_doc)
  const kycOnly = validateShopRegisterInput({
    name: "Xưởng Gốm Minh Long",
    pickup_address_id: "addr-1",
    contact_phone: "0901234567",
    business_license_doc: "",
    kyc_doc_keys: [key1, key1, key2],
  });
  assert.equal(kycOnly.ok, true);
  if (kycOnly.ok) {
    assert.equal(kycOnly.payload.business_license_doc, "");
    assert.deepEqual(kycOnly.payload.kyc_doc_keys, [key1, key2]);
  }

  // Reject when both business_license_doc and kyc_doc_keys are empty
  const neither = validateShopRegisterInput({
    name: "Xưởng Gốm Minh Long",
    pickup_address_id: "addr-1",
    contact_phone: "0901234567",
    business_license_doc: "   ",
    kyc_doc_keys: [],
  });
  assert.equal(neither.ok, false);
  if (!neither.ok) assert.equal(neither.code, "INVALID_BUSINESS_LICENSE");

  // Reject malformed key
  const badKey = validateShopRegisterInput({
    name: "Xưởng Gốm Minh Long",
    pickup_address_id: "addr-1",
    contact_phone: "0901234567",
    kyc_doc_keys: ["kyc/bad/path.svg"],
  });
  assert.equal(badKey.ok, false);
  if (!badKey.ok) assert.equal(badKey.code, "INVALID_KYC_DOC_KEYS");

  // Reject > 5 unique keys
  const sixKeys = Array.from(
    { length: 6 },
    (_, i) => `kyc/${OWNER_UUID}/00000000-0000-4000-8000-00000000000${i}.jpg`
  );
  const tooMany = validateShopRegisterInput({
    name: "Xưởng Gốm Minh Long",
    pickup_address_id: "addr-1",
    contact_phone: "0901234567",
    kyc_doc_keys: sixKeys,
  });
  assert.equal(tooMany.ok, false);
  if (!tooMany.ok) assert.equal(tooMany.code, "INVALID_KYC_DOC_KEYS");
});

test("M4: shop violations normalizer, kind metadata, ref deep links, and upload error mapping", () => {
  const v1 = normalizeShopViolation({
    id: "viol-1",
    shop_id: "shop-1",
    kind: "PROHIBITED_CATEGORY_PRODUCT",
    ref_type: "product",
    ref_id: "prod-123",
    note: "Sản phẩm thuộc danh mục cấm",
    created_by_service: "product",
    created_at: "2026-12-08T10:00:00Z",
  });
  assert.ok(v1);
  assert.equal(v1.kind, "PROHIBITED_CATEGORY_PRODUCT");
  assert.equal(v1.created_by_service, "product");
  assert.equal(getShopViolationKindMeta(v1.kind).tone, "critical");
  assert.equal(getShopViolationRefHref(v1, "seller"), "/seller/products/prod-123");
  assert.equal(getShopViolationRefHref(v1, "admin"), "/admin/moderation?selected=prod-123");

  const v2 = normalizeShopViolation({
    id: "viol-2",
    shop_id: "shop-1",
    kind: "ORDER_CONFIRM_TIMEOUT",
    ref_type: "order",
    ref_id: "ord-456",
    note: "Tự động hủy đơn sau 48 giờ không xác nhận",
    created_at: "2026-12-08T11:00:00Z",
  });
  assert.ok(v2);
  assert.equal(getShopViolationKindMeta(v2.kind).tone, "warning");
  assert.equal(getShopViolationRefHref(v2, "seller"), "/seller/orders/ord-456");
  assert.equal(getShopViolationRefHref(v2, "admin"), null);

  // Unsafe ref_id must never produce a deep link
  assert.equal(
    getShopViolationRefHref({ ref_type: "product", ref_id: "../etc/passwd" }, "seller"),
    null
  );
  assert.equal(normalizeShopViolation({}), null);

  assert.ok(mapKycUploadError(413, "PAYLOAD_TOO_LARGE").includes("5 MB"));
  assert.ok(mapKycUploadError(415, "UNSUPPORTED_MEDIA_TYPE").includes("PDF"));
  assert.ok(mapKycUploadError(409, "SHOP_ALREADY_ACTIVE").length > 0);
});
