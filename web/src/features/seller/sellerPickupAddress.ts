// Pure validation, eligibility, normalization, and error-message helpers for UC-SHIP06
// (seller change pickup warehouse address). Zero Next.js/DOM imports so Node unit tests can import directly.
import type { SellerAddress } from "./sellerReturns.ts";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const PICKUP_ADDRESS_EFFECT_NOTE =
  "Vận đơn đã tạo giữ địa chỉ kho cũ; đơn mới dùng địa chỉ mới.";

export const SELLER_PICKUP_ADDRESS_ERROR_MESSAGES: Record<string, string> = {
  INVALID_ADDRESS_ID: "Mã địa chỉ kho lấy hàng không hợp lệ.",
  INVALID_ARGUMENT: "Địa chỉ kho lấy hàng phải có đầy đủ mã tỉnh/thành phố và phường/xã hợp lệ.",
  PERMISSION_DENIED:
    "Địa chỉ đã chọn không thuộc tài khoản chủ cửa hàng hoặc bạn không có quyền đổi kho lấy hàng.",
  FORBIDDEN:
    "Địa chỉ đã chọn không thuộc tài khoản chủ cửa hàng hoặc bạn không có quyền đổi kho lấy hàng.",
  NO_SELLER_SHOP: "Tài khoản hiện chưa gắn cửa hàng hợp lệ để đổi kho lấy hàng.",
  NOT_FOUND: "Không tìm thấy địa chỉ kho lấy hàng hoặc cửa hàng tương ứng.",
  FAILED_PRECONDITION: "Chỉ cửa hàng đang hoạt động mới có thể đổi địa chỉ kho lấy hàng.",
  invalid: "Địa chỉ kho lấy hàng phải có đầy đủ mã tỉnh/thành phố và phường/xã hợp lệ.",
  forbidden:
    "Địa chỉ đã chọn không thuộc tài khoản chủ cửa hàng hoặc bạn không có quyền đổi kho lấy hàng.",
  not_found: "Không tìm thấy địa chỉ kho lấy hàng hoặc cửa hàng tương ứng.",
  conflict: "Chỉ cửa hàng đang hoạt động mới có thể đổi địa chỉ kho lấy hàng.",
};

export type PickupAddressBodyValidation =
  | { ok: true; value: { address_id: string } }
  | { ok: false; code: "INVALID_ADDRESS_ID"; message: string };

export function isValidPickupAddressUuid(raw: unknown): raw is string {
  if (typeof raw !== "string") return false;
  return UUID_RE.test(raw.trim());
}

/**
 * Validates `PATCH /api/seller/shop/pickup-address` body.
 * Strictly extracts only `{ address_id }` (trimmed valid UUID) and drops any other client fields
 * (such as `shop_id`, which must come exclusively from the verified JWT).
 */
export function validatePickupAddressUpdateBody(raw: unknown): PickupAddressBodyValidation {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return {
      ok: false,
      code: "INVALID_ADDRESS_ID",
      message: SELLER_PICKUP_ADDRESS_ERROR_MESSAGES.INVALID_ADDRESS_ID,
    };
  }
  const rec = raw as Record<string, unknown>;
  const rawId = typeof rec.address_id === "string" ? rec.address_id.trim() : "";
  if (!isValidPickupAddressUuid(rawId)) {
    return {
      ok: false,
      code: "INVALID_ADDRESS_ID",
      message: SELLER_PICKUP_ADDRESS_ERROR_MESSAGES.INVALID_ADDRESS_ID,
    };
  }
  return {
    ok: true,
    value: { address_id: rawId },
  };
}

export interface PickupAddressEligibility {
  eligible: boolean;
  reason: string | null;
}

/**
 * Checks whether an address from the shop owner's address book can be selected as pickup warehouse.
 * Backend requires both `province_code` and `ward_code` to be non-empty.
 */
export function checkPickupAddressEligibility(
  addr: Pick<SellerAddress, "province_code" | "ward_code"> | null | undefined
): PickupAddressEligibility {
  if (!addr) {
    return {
      eligible: false,
      reason: "Địa chỉ không hợp lệ.",
    };
  }
  const hasProvince = typeof addr.province_code === "string" && addr.province_code.trim() !== "";
  const hasWard = typeof addr.ward_code === "string" && addr.ward_code.trim() !== "";
  if (!hasProvince && !hasWard) {
    return {
      eligible: false,
      reason:
        "Thiếu tỉnh/thành phố và phường/xã — vui lòng cập nhật địa chỉ trước khi chọn làm kho lấy hàng.",
    };
  }
  if (!hasProvince) {
    return {
      eligible: false,
      reason: "Thiếu tỉnh/thành phố — vui lòng cập nhật địa chỉ trước khi chọn làm kho lấy hàng.",
    };
  }
  if (!hasWard) {
    return {
      eligible: false,
      reason: "Thiếu phường/xã — vui lòng cập nhật địa chỉ trước khi chọn làm kho lấy hàng.",
    };
  }
  return { eligible: true, reason: null };
}

export interface PartitionedPickupAddresses<T> {
  eligible: T[];
  ineligible: Array<{ address: T; reason: string }>;
}

/**
 * Separates owner addresses into eligible pickup warehouses (complete province + ward)
 * and ineligible ones with their Vietnamese reason.
 */
export function partitionPickupAddresses<
  T extends Pick<SellerAddress, "province_code" | "ward_code">,
>(addresses: readonly T[] | null | undefined): PartitionedPickupAddresses<T> {
  const eligible: T[] = [];
  const ineligible: Array<{ address: T; reason: string }> = [];
  if (!Array.isArray(addresses)) return { eligible, ineligible };
  for (const addr of addresses) {
    const check = checkPickupAddressEligibility(addr);
    if (check.eligible) {
      eligible.push(addr);
    } else {
      ineligible.push({
        address: addr,
        reason: check.reason ?? "Địa chỉ chưa đủ thông tin tỉnh/thành phố và phường/xã.",
      });
    }
  }
  return { eligible, ineligible };
}

export function canShopUpdatePickupAddress(shopStatus: string | null | undefined): boolean {
  return (shopStatus ?? "").trim().toUpperCase() === "ACTIVE";
}

function pickStr(obj: Record<string, unknown>, ...keys: string[]): string {
  for (const key of keys) {
    const val = obj[key];
    if (typeof val === "string" && val.trim() !== "") return val.trim();
  }
  return "";
}

/**
 * Normalizes an address entry returned by either `/api/auth/addresses` (camelCase `AddressItem`)
 * or SSR `loadSellerAddresses()` (snake_case `SellerAddress`) into a `SellerAddress`.
 */
export function normalizeSellerAddressFromBff(raw: unknown): SellerAddress | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const id = pickStr(obj, "id");
  if (!id) return null;
  return {
    id,
    user_id: pickStr(obj, "user_id", "userId"),
    recipient_name: pickStr(obj, "recipient_name", "recipientName"),
    recipient_phone: pickStr(obj, "recipient_phone", "recipientPhone"),
    province_code: pickStr(obj, "province_code", "provinceCode"),
    province_name: pickStr(obj, "province_name", "provinceName"),
    ward_code: pickStr(obj, "ward_code", "wardCode"),
    ward_name: pickStr(obj, "ward_name", "wardName"),
    street_address: pickStr(obj, "street_address", "streetAddress"),
    is_default: Boolean(obj.is_default ?? obj.isDefault),
    created_at: pickStr(obj, "created_at", "createdAt") || undefined,
    updated_at: pickStr(obj, "updated_at", "updatedAt") || undefined,
  };
}

export function normalizeSellerAddressesFromBff(rawList: unknown): SellerAddress[] {
  if (!Array.isArray(rawList)) return [];
  return rawList
    .map((item) => normalizeSellerAddressFromBff(item))
    .filter((item): item is SellerAddress => item !== null);
}

/**
 * Core orchestration for `PATCH /api/seller/shop/pickup-address` extracted for direct unit testing.
 * Ensures seller session check + UUID validation run before calling gateway and never forwards `shop_id`.
 */
export async function runUpdateSellerPickupAddress<TShop>(params: {
  assertSeller: () => Promise<unknown>;
  readBody: () => Promise<unknown>;
  onInvalid: (code: "INVALID_ADDRESS_ID", message: string) => never;
  patchGateway: (body: { address_id: string }) => Promise<{ shop: TShop }>;
}): Promise<{ shop: TShop }> {
  await params.assertSeller();
  const raw = await params.readBody();
  const parsed = validatePickupAddressUpdateBody(raw);
  if (!parsed.ok) {
    params.onInvalid(parsed.code, parsed.message);
  }
  return params.patchGateway(parsed.value);
}
