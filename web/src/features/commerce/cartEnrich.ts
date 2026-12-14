// Pure enrichment helpers mapping backend cart/vouchers DTOs with catalog presentation metadata.
// Backend remains the sole source of truth for prices, stock, totals, and voucher eligibility.
import type { Product } from "@/data/products";
import type { Shop } from "@/data/shops";
import { formatVnd } from "../../lib/format.ts";
import { formatVariantLabel } from "../../lib/formatVariant.ts";
import type { GwCartItem, GwCartShopGroup, GwVoucher } from "./types";

export interface EnrichedCartItem {
  raw: GwCartItem;
  productSlug: string;
  productName: string;
  variantLabel: string;
  image: string;
  returnEligible: boolean;
  isUnavailable: boolean;
  unavailableReason: string;
  isOutOfStock: boolean;
  exceedsStock: boolean;
}

export interface EnrichedCartShopGroup {
  raw: GwCartShopGroup;
  shopName: string;
  shopShortName: string;
  shopSlug: string;
  shopCity: string;
  accentDot: string;
  freeShipThreshold: number;
  items: EnrichedCartItem[];
}

const FALLBACK_IMAGE = "/products/ao-thun-cotton-trang.png";

export function findCatalogShop(shops: Shop[], backendShopId: string): Shop | undefined {
  return shops.find((s) => s.backendId === backendShopId || s.id === backendShopId);
}

export function findCatalogProductForCartItem(
  products: Product[],
  item: GwCartItem
): Product | undefined {
  return (
    products.find((p) => p.skus.some((s) => s.skuId === item.sku_id)) ??
    products.find((p) => p.backendId === item.product_id || p.id === item.product_id)
  );
}

export function enrichCartGroups(
  groups: GwCartShopGroup[],
  products: Product[],
  shops: Shop[],
  skuAttributesById?: Record<string, Record<string, string>>
): EnrichedCartShopGroup[] {
  return groups.map((group) => {
    const shop = findCatalogShop(shops, group.shop_id);
    const items: EnrichedCartItem[] = (group.items ?? []).map((item) => {
      const product = findCatalogProductForCartItem(products, item);
      const sku = product?.skus.find((s) => s.skuId === item.sku_id);
      const color = sku ? product?.colors.find((c) => c.code === sku.colorCode) : undefined;
      const explicitAttrs =
        skuAttributesById && Object.prototype.hasOwnProperty.call(skuAttributesById, item.sku_id)
          ? skuAttributesById[item.sku_id]
          : undefined;
      const skuSize = String(sku?.size ?? "").trim();
      const isRealSize = Boolean(skuSize && skuSize !== "Mặc định" && !/^default$/i.test(skuSize));
      const cleanItemSkuName = (item.sku_name ?? "").trim();
      const visibleSkuName = /^default$/i.test(cleanItemSkuName) ? "" : cleanItemSkuName;
      const inferredAttrs =
        explicitAttrs !== undefined
          ? explicitAttrs
          : color && color.code !== "mac-dinh" && color.name !== "Mặc định"
            ? {
                color: color.name,
                ...(isRealSize ? { size: skuSize } : {}),
              }
            : undefined;
      const variantLabel = formatVariantLabel({
        attributes: inferredAttrs,
        skuName: visibleSkuName,
        fallback: "Mặc định",
      });
      const isUnavailable = Boolean(item.unavailable);
      return {
        raw: item,
        productSlug: product?.slug ?? item.product_id,
        productName: item.product_name || product?.name || "Sản phẩm NexusMart",
        variantLabel,
        image: item.image_url || color?.image || product?.image || FALLBACK_IMAGE,
        returnEligible: product?.returnEligible !== false,
        isUnavailable,
        unavailableReason: (item.unavailable_reason ?? "").trim(),
        isOutOfStock: !isUnavailable && item.available_stock <= 0,
        exceedsStock:
          !isUnavailable && item.available_stock > 0 && item.quantity > item.available_stock,
      };
    });

    return {
      raw: group,
      shopName: group.shop_name || shop?.name || "Cửa hàng NexusMart",
      shopShortName: shop?.shortName || group.shop_name || "Cửa hàng",
      shopSlug: shop?.slug || group.shop_id,
      shopCity: shop?.city || "",
      accentDot: shop?.accentDot || "var(--ui-brand)",
      freeShipThreshold: shop?.freeShipThreshold ?? 199000,
      items,
    };
  });
}

export function formatVoucherHeadline(v: GwVoucher): string {
  if (v.discount_type.toUpperCase() === "PERCENT") {
    const cap = v.max_discount_vnd > 0 ? ` (tối đa ${formatVnd(v.max_discount_vnd)})` : "";
    return `Giảm ${v.discount_percent}%${cap}`;
  }
  return `Giảm ${formatVnd(v.value_vnd)}`;
}

/**
 * Goods amount checked against a SHOP voucher's `min_order_vnd`, matching
 * `services/promotion/internal/calculator/calculator.go` (`afterItem = subtotal - flashDiscount - shopProgramDiscount`).
 * Shipping fee is excluded.
 */
export function computeShopVoucherMinOrderBase(input: {
  subtotalVnd: number;
  flashDiscountVnd?: number;
  shopProgramDiscountVnd?: number;
}): number {
  const sub = Number.isFinite(input.subtotalVnd) ? Math.max(0, Math.trunc(input.subtotalVnd)) : 0;
  const flash = Number.isFinite(input.flashDiscountVnd ?? 0)
    ? Math.max(0, Math.trunc(input.flashDiscountVnd ?? 0))
    : 0;
  const prog = Number.isFinite(input.shopProgramDiscountVnd ?? 0)
    ? Math.max(0, Math.trunc(input.shopProgramDiscountVnd ?? 0))
    : 0;
  return Math.max(0, sub - flash - prog);
}

export function formatVoucherIneligibleReason(
  v: GwVoucher,
  currentAmount: number,
  nowMs?: number
): string | null {
  if (!v.is_active) return "Mã giảm giá hiện không còn hiệu lực.";
  if (v.remaining_quota <= 0) return "Mã giảm giá đã hết lượt sử dụng.";
  const referenceNow = nowMs ?? Date.now();
  if (v.starts_at && Date.parse(v.starts_at) > referenceNow) {
    return "Mã giảm giá chưa đến thời gian áp dụng.";
  }
  if (v.ends_at && Date.parse(v.ends_at) < referenceNow) return "Mã giảm giá đã hết hạn sử dụng.";
  const raw = (v.ineligible_reason ?? "").toLowerCase();
  if (raw.includes("voucher_new_user_only") || raw.includes("new_user_only")) {
    return "Mã giảm giá này chỉ áp dụng cho đơn hàng đầu tiên tại cửa hàng.";
  }
  const safeBase = Number.isFinite(currentAmount) ? Math.max(0, Math.trunc(currentAmount)) : 0;
  if (v.min_order_vnd > 0 && safeBase < v.min_order_vnd) {
    const missing = v.min_order_vnd - safeBase;
    return `Mua thêm ${formatVnd(missing)} để dùng mã này`;
  }
  if (raw.includes("limit") || raw.includes("per-user")) {
    return "Bạn đã dùng hết lượt áp dụng cho mã này.";
  }
  if (raw.includes("quota") || raw.includes("budget")) {
    return "Mã giảm giá đã hết lượt sử dụng.";
  }
  if (raw.includes("expired")) return "Mã giảm giá đã hết hạn sử dụng.";
  if (raw.includes("inactive")) return "Mã giảm giá hiện không còn hiệu lực.";
  return null;
}

export function splitVariantParts(label: string): string[] {
  return label
    .split(/\s*·\s*/)
    .map((part) => part.trim())
    .filter(Boolean);
}

/**
 * Accessible checkbox label for a cart line so multiple variants of the same product have
 * distinct labels (omitting generic `"Mặc định"` / `"Default"` / empty labels).
 */
export function formatCartItemSelectionAriaLabel(input: {
  selected: boolean;
  productName: string;
  variantLabel?: string | null;
}): string {
  const action = input.selected ? "Bỏ chọn" : "Chọn";
  const name = input.productName.trim() || "sản phẩm";
  const variantParts = splitVariantParts(input.variantLabel ?? "").filter(
    (part) => part !== "Mặc định" && !/^default$/i.test(part)
  );
  if (variantParts.length === 0) {
    return `${action} ${name}`;
  }
  return `${action} ${name} — ${variantParts.join(", ")}`;
}

export function shortVoucherHint(v: GwVoucher, currentAmount: number, nowMs?: number): string {
  if (!v.is_active) return "Hết hiệu lực";
  if (v.remaining_quota <= 0) return "Hết lượt";
  const referenceNow = nowMs ?? Date.now();
  if (v.starts_at && Date.parse(v.starts_at) > referenceNow) return "Chưa mở";
  if (v.ends_at && Date.parse(v.ends_at) < referenceNow) return "Hết hạn";
  const raw = (v.ineligible_reason ?? "").toLowerCase();
  if (raw.includes("voucher_new_user_only") || raw.includes("new_user_only")) {
    return "Khách mới";
  }
  const safeBase = Number.isFinite(currentAmount) ? Math.max(0, Math.trunc(currentAmount)) : 0;
  if (v.min_order_vnd > 0 && safeBase < v.min_order_vnd) {
    return `Thêm ${formatVnd(v.min_order_vnd - safeBase)}`;
  }
  if (raw.includes("limit") || raw.includes("per-user")) return "Đã dùng";
  if (raw.includes("quota") || raw.includes("budget")) return "Hết lượt";
  if (raw.includes("expired")) return "Hết hạn";
  if (raw.includes("inactive")) return "Hết hiệu lực";
  return "Chưa đủ";
}

export interface CheckoutPreviewKeyInput {
  shopId: string;
  rawSubtotal: number;
  cartItemsSignature: string;
  quotedShippingFee: number | null;
  voucherId: string | null | undefined;
  flashKey: string;
}

export function buildCheckoutPreviewKey(input: CheckoutPreviewKeyInput): string {
  return `${input.shopId}:${input.rawSubtotal}:${input.cartItemsSignature}:${input.quotedShippingFee ?? "none"}:${input.voucherId || ""}:${input.flashKey}`;
}

function foldVietnamese(input: string): string {
  return input
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[đĐ]/g, "d")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/** Joins street, ward, and province without repeating segments already present in street_address. */
export function formatAddressLine(street?: string, ward?: string, province?: string): string {
  const parts: string[] = [];
  const streetClean = (street ?? "").trim();
  if (streetClean) parts.push(streetClean);

  const wardClean = (ward ?? "").trim();
  if (wardClean) {
    const foldedSoFar = foldVietnamese(parts.join(", "));
    const foldedWard = foldVietnamese(wardClean);
    if (!foldedWard || !foldedSoFar.includes(foldedWard)) {
      parts.push(wardClean);
    }
  }

  const provinceClean = (province ?? "").trim();
  if (provinceClean) {
    const foldedSoFar = foldVietnamese(parts.join(", "));
    const foldedProv = foldVietnamese(provinceClean);
    if (!foldedProv || !foldedSoFar.includes(foldedProv)) {
      parts.push(provinceClean);
    }
  }

  return parts.join(", ");
}

/** Buyer-facing Vietnamese carrier name (hides internal/mock gateway labels like "Mock Express"). */
export function formatCarrierLabel(carrierCode?: string, carrierName?: string): string {
  const rawName = (carrierName ?? "").trim();
  const rawCode = (carrierCode ?? "").trim();
  if (/mock|sandbox|test/i.test(rawName) || /mock|sandbox|test/i.test(rawCode)) {
    return "Chuyển phát Nexus";
  }
  return rawName || rawCode || "Đơn vị vận chuyển";
}

/** Buyer-facing Vietnamese shipping tier label (strips internal/mock prefixes and repeated carrier names). */
export function formatServiceLabel(
  serviceCode?: string,
  serviceName?: string,
  carrierName?: string
): string {
  let stripped = (serviceName ?? "")
    .replace(/^\s*(mock(\s+express)?|sandbox|test)\s*[-:·]?\s*/i, "")
    .trim();

  const carrierCandidates = new Set<string>(["Chuyển phát Nexus"]);
  const rawCarrier = (carrierName ?? "").trim();
  if (rawCarrier) {
    carrierCandidates.add(rawCarrier);
    carrierCandidates.add(formatCarrierLabel(undefined, rawCarrier));
  }
  for (const prefix of carrierCandidates) {
    const cleanPrefix = prefix.trim();
    if (!cleanPrefix) continue;
    const escaped = cleanPrefix.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const next = stripped.replace(new RegExp(`^\\s*${escaped}\\s*[-:·]?\\s*`, "i"), "").trim();
    if (next !== stripped) {
      stripped = next;
      break;
    }
  }

  const folded = foldVietnamese(stripped);
  const codeUpper = (serviceCode ?? "").trim().toUpperCase();

  if (folded === "tieu chuan" || (!stripped && (codeUpper === "STD" || codeUpper === "STANDARD"))) {
    return "Giao tiêu chuẩn";
  }
  if (
    folded === "nhanh" ||
    (!stripped && (codeUpper === "EXP" || codeUpper === "EXPRESS" || codeUpper === "FAST"))
  ) {
    return "Giao nhanh";
  }
  return stripped || "Giao tiêu chuẩn";
}

export interface CheckoutUnavailableItemSummary {
  skuId: string;
  productName: string;
  variantLabel: string;
  reasonLabel: string;
}

export interface CheckoutUnavailableState {
  unavailableItems: CheckoutUnavailableItemSummary[];
  unavailableSkuIds: string[];
  hasUnavailableItems: boolean;
  placeOrderBlocked: boolean;
}

/** Map raw cart `unavailable_reason` (e.g. `SKU_INACTIVE`, `SKU_NOT_FOUND`) to buyer-safe Vietnamese. */
export function formatUnavailableReason(rawReason?: string): string {
  const raw = (rawReason ?? "").trim();
  const upper = raw.toUpperCase();
  if (!raw || upper === "SKU_INACTIVE" || upper === "SKU_NOT_ACTIVE") {
    return "Đã ngừng bán";
  }
  if (upper === "SKU_NOT_FOUND") {
    return "Không còn tồn tại";
  }
  if (/^[A-Z0-9_:\s-]+$/.test(raw)) {
    return "Không khả dụng";
  }
  return raw;
}

/**
 * Extract unavailable cart items that would cause backend checkout (`from_cart: true`) to reject
 * the order with 409 `SKU_INACTIVE`, and determine whether Place Order must stay locked.
 */
export function summarizeCheckoutUnavailableItems(
  allItems: readonly EnrichedCartItem[]
): CheckoutUnavailableState {
  const unavailableItems: CheckoutUnavailableItemSummary[] = [];
  const unavailableSkuIds: string[] = [];
  const seen = new Set<string>();
  for (const item of allItems) {
    if (!item.isUnavailable || item.raw.selected === false) continue;
    const skuId = (item.raw.sku_id ?? "").trim();
    if (!skuId || seen.has(skuId)) continue;
    seen.add(skuId);
    unavailableSkuIds.push(skuId);
    unavailableItems.push({
      skuId,
      productName: item.productName || "Sản phẩm không khả dụng",
      variantLabel: item.variantLabel && item.variantLabel !== "Mặc định" ? item.variantLabel : "",
      reasonLabel: formatUnavailableReason(item.unavailableReason),
    });
  }
  const hasUnavailableItems = unavailableItems.length > 0;
  return {
    unavailableItems,
    unavailableSkuIds,
    hasUnavailableItems,
    placeOrderBlocked: hasUnavailableItems,
  };
}

export interface CanSubmitCheckoutOrderInput {
  isSubmitting: boolean;
  isCalculating: boolean;
  hasStockIssue: boolean;
  hasUnavailableItems: boolean;
  availableItemCount: number;
  hasSelectedAddress: boolean;
  paymentAllowed: boolean;
}

export function canSubmitCheckoutOrder(input: CanSubmitCheckoutOrderInput): boolean {
  return (
    !input.isSubmitting &&
    !input.isCalculating &&
    !input.hasStockIssue &&
    !input.hasUnavailableItems &&
    input.availableItemCount > 0 &&
    input.hasSelectedAddress &&
    input.paymentAllowed
  );
}
