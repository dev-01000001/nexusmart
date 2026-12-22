// UC-B09 return/exchange helpers and private evidence key/file validation.
import { formatVnd } from "../../lib/format.ts";
import { formatVariantLabel } from "../../lib/formatVariant.ts";

export const EVIDENCE_MAX_COUNT = 5;
export const EVIDENCE_MAX_BYTES = 5 * 1024 * 1024; // 5 MiB
export const EVIDENCE_FILENAME_RE = /^[0-9a-f]{64}\.(jpg|png|webp)$/;

export const EXCHANGE_OUT_OF_STOCK_MESSAGE =
  "Sản phẩm cần đổi đã hết hàng. Vui lòng chuyển sang hoàn tiền.";

export const BUYER_RETURN_REASONS: readonly string[] = [
  "Sản phẩm lỗi hoặc hư hỏng",
  "Giao sai sản phẩm hoặc phân loại",
  "Không đúng mô tả",
  "Thiếu hàng hoặc phụ kiện",
  "Không vừa kích cỡ",
  "Lý do khác",
];

/**
 * Initial selected reason when opening the buyer return request form.
 * Kept empty so the buyer explicitly selects a reason before advancing (L5).
 */
export const INITIAL_BUYER_RETURN_REASON = "";

/** Helper prompt shown on step 1 until the buyer chooses a return reason (L5). */
export const SELECT_RETURN_REASON_HINT = "Chọn lý do trả hàng";

export function isBuyerReturnReasonSelected(reason: string | null | undefined): boolean {
  return (reason ?? "").trim().length > 0;
}

/**
 * Gates the return wizard's "Tiếp theo" button.
 * On step 1, advancing stays locked until a return reason is selected (L5).
 */
export function canAdvanceReturnWizardStep(input: {
  step: 1 | 2 | 3;
  reason: string | null | undefined;
}): boolean {
  if (input.step === 1) {
    return isBuyerReturnReasonSelected(input.reason);
  }
  return input.step === 2;
}

export type ReturnRequestType = "REFUND" | "EXCHANGE";

export interface BuyerReturnCopy {
  returnType: ReturnRequestType;
  cardTitle: string;
  cardAriaLabel: string;
  progressAriaLabel: string;
  sheetTitle: string;
  submitButtonLabel: string;
  submitSuccessToast: (brandName: string) => string;
  submitErrorFallback: string;
  escalateSuccessToast: string;
  escalateReasonAriaLabel: string;
}

export interface ReturnRequestB09Fields {
  return_type?: ReturnRequestType | string;
  exchange_sku_id?: string;
  replacement_order_id?: string;
  evidence_keys?: string[];
  seller_evidence_keys?: string[];
}

export interface UploadedEvidenceItem {
  key: string;
  downloadPath: string;
  contentType?: string;
  bytes?: number;
}

export interface ExchangeSourceSku {
  id?: string | null;
  sku_code?: string | null;
  name?: string | null;
  attributes?: Record<string, string> | null;
  price_vnd?: number | null;
  available_stock?: number | null;
  is_active?: boolean | null;
}

export interface ExchangeSourceProduct {
  id?: string | null;
  shop_id?: string | null;
  name?: string | null;
  status?: string | null;
  skus?: ReadonlyArray<ExchangeSourceSku | null | undefined> | null;
}

export type ExchangeSkuIneligibleReason = "PRICE_HIGHER" | "INSUFFICIENT_STOCK";

export interface ExchangeOrderItemInput {
  productId?: string | null;
  skuCode?: string | null;
  unitPrice?: number | null;
  quantity?: number | null;
  isGift?: boolean | null;
}

export interface ExchangeOrderInput {
  shopId?: string | null;
  items: ReadonlyArray<ExchangeOrderItemInput>;
  itemSkuIds?: Record<string, string> | null;
}

export interface ExchangeSkuOption {
  skuId: string;
  skuCode: string;
  productId: string;
  productName: string;
  label: string;
  stock: number;
  priceVnd: number;
  isCurrentSku: boolean;
  requiredQuantity: number;
  maxPriceVnd: number | null;
  disabled: boolean;
  ineligibleReason: ExchangeSkuIneligibleReason | null;
  disabledReason: string | null;
}

export function normalizeEvidenceMimeType(raw: string | null | undefined): string | null {
  const clean = (raw ?? "").split(";")[0]?.trim().toLowerCase() ?? "";
  if (clean === "image/jpeg" || clean === "image/jpg") return "image/jpeg";
  if (clean === "image/png") return "image/png";
  if (clean === "image/webp") return "image/webp";
  return null;
}

export function isValidEvidenceFilename(name: string | null | undefined): boolean {
  return EVIDENCE_FILENAME_RE.test((name ?? "").trim());
}

export function extractEvidenceFilenameFromKey(
  keyOrName: string | null | undefined,
  orderId: string
): string | null {
  const clean = (keyOrName ?? "").trim();
  const cleanOrderId = orderId.trim();
  if (!clean || !cleanOrderId) return null;

  if (EVIDENCE_FILENAME_RE.test(clean)) {
    return clean;
  }

  const prefix = `evidence/${cleanOrderId}/`;
  if (!clean.startsWith(prefix)) return null;
  const filename = clean.slice(prefix.length);
  return EVIDENCE_FILENAME_RE.test(filename) ? filename : null;
}

export function buildEvidenceDownloadPath(orderId: string, keyOrName: string): string | null {
  const cleanOrderId = orderId.trim();
  const filename = extractEvidenceFilenameFromKey(keyOrName, cleanOrderId);
  if (!cleanOrderId || !filename) return null;
  return `/api/orders/${encodeURIComponent(cleanOrderId)}/evidence/${encodeURIComponent(filename)}`;
}

export function validateEvidenceKeys(
  rawKeys: readonly unknown[],
  orderId: string,
  maxCount = EVIDENCE_MAX_COUNT
): { ok: true; keys: string[] } | { ok: false; error: string } {
  const cleanOrderId = orderId.trim();
  if (!cleanOrderId) {
    return { ok: false, error: "Mã đơn hàng không hợp lệ." };
  }
  const unique: string[] = [];
  const seen = new Set<string>();
  for (const item of rawKeys) {
    if (typeof item !== "string") {
      return { ok: false, error: "Ảnh bằng chứng không hợp lệ." };
    }
    const trimmed = item.trim();
    if (!trimmed) continue;
    const filename = extractEvidenceFilenameFromKey(trimmed, cleanOrderId);
    if (!filename) {
      return { ok: false, error: "Ảnh bằng chứng không thuộc đơn hàng này hoặc không hợp lệ." };
    }
    const canonical = `evidence/${cleanOrderId}/${filename}`;
    if (!seen.has(canonical)) {
      seen.add(canonical);
      unique.push(canonical);
    }
  }
  if (unique.length > maxCount) {
    return { ok: false, error: `Tối đa ${maxCount} ảnh bằng chứng.` };
  }
  return { ok: true, keys: unique };
}

export function validateReturnTypeAndExchange(
  rawReturnType: unknown,
  rawExchangeSkuId: unknown
):
  | { ok: true; returnType: ReturnRequestType; exchangeSkuId: string }
  | { ok: false; code: "INVALID_RETURN_TYPE" | "MISSING_EXCHANGE_SKU"; error: string } {
  const normalized =
    typeof rawReturnType === "string" && rawReturnType.trim()
      ? rawReturnType.trim().toUpperCase()
      : "REFUND";

  if (normalized !== "REFUND" && normalized !== "EXCHANGE") {
    return {
      ok: false,
      code: "INVALID_RETURN_TYPE",
      error: "Hình thức xử lý không hợp lệ. Vui lòng chọn Trả hàng hoàn tiền hoặc Đổi hàng.",
    };
  }

  const exchangeSkuId = typeof rawExchangeSkuId === "string" ? rawExchangeSkuId.trim() : "";
  if (normalized === "EXCHANGE" && !exchangeSkuId) {
    return {
      ok: false,
      code: "MISSING_EXCHANGE_SKU",
      error: "Vui lòng chọn phân loại sản phẩm thay thế để đổi hàng.",
    };
  }

  return {
    ok: true,
    returnType: normalized,
    exchangeSkuId: normalized === "EXCHANGE" ? exchangeSkuId : "",
  };
}

export function normalizeReturnType(raw: string | null | undefined): ReturnRequestType {
  const upper = (raw ?? "").trim().toUpperCase();
  return upper === "EXCHANGE" || upper === "RETURN_TYPE_EXCHANGE" ? "EXCHANGE" : "REFUND";
}

export function getReturnTypeLabel(raw: string | null | undefined): string {
  return normalizeReturnType(raw) === "EXCHANGE" ? "Đổi hàng" : "Trả hàng hoàn tiền";
}

/**
 * Pure buyer-facing copy selector for B09 return/exchange requests.
 * Uses "đổi hàng" terminology when `returnType` is `EXCHANGE`, while keeping
 * "trả hàng/hoàn tiền" unchanged for `REFUND` requests.
 */
export function getBuyerReturnCopy(rawReturnType: string | null | undefined): BuyerReturnCopy {
  const returnType = normalizeReturnType(rawReturnType);
  if (returnType === "EXCHANGE") {
    return {
      returnType: "EXCHANGE",
      cardTitle: "Yêu cầu đổi hàng",
      cardAriaLabel: "Yêu cầu đổi hàng",
      progressAriaLabel: "Tiến độ xử lý đổi hàng",
      sheetTitle: "Yêu cầu đổi hàng",
      submitButtonLabel: "Gửi yêu cầu đổi hàng",
      submitSuccessToast: (brandName: string) => `Đã gửi yêu cầu đổi hàng tới ${brandName}.`,
      submitErrorFallback: "Không thể gửi yêu cầu đổi hàng lúc này. Vui lòng thử lại sau.",
      escalateSuccessToast: "Đã gửi khiếu nại đổi hàng.",
      escalateReasonAriaLabel: "Lý do khiếu nại đổi hàng",
    };
  }
  return {
    returnType: "REFUND",
    cardTitle: "Yêu cầu trả hàng/hoàn tiền",
    cardAriaLabel: "Yêu cầu trả hàng/hoàn tiền",
    progressAriaLabel: "Tiến độ xử lý trả hàng/hoàn tiền",
    sheetTitle: "Yêu cầu trả hàng/hoàn tiền",
    submitButtonLabel: "Gửi yêu cầu trả hàng/hoàn tiền",
    submitSuccessToast: (brandName: string) =>
      `Đã gửi yêu cầu trả hàng/hoàn tiền tới ${brandName}.`,
    submitErrorFallback: "Không thể gửi yêu cầu trả hàng/hoàn tiền lúc này. Vui lòng thử lại sau.",
    escalateSuccessToast: "Đã gửi khiếu nại trả hàng/hoàn tiền.",
    escalateReasonAriaLabel: "Lý do khiếu nại trả hàng/hoàn tiền",
  };
}

/**
 * Resolves the buyer-facing status description inside the return/exchange progress card,
 * adapting exchange-specific milestones to "đổi hàng" wording without altering refund copy.
 */
export function getBuyerReturnStatusDescription(input: {
  status: string | null | undefined;
  returnType?: string | null;
  isRefundOnly?: boolean;
  hasPendingBankRefund?: boolean;
  defaultDescription?: string | null;
}): string {
  const raw = (input.status ?? "").trim().toUpperCase();
  const status = raw.startsWith("RETURN_STATUS_") ? raw.slice("RETURN_STATUS_".length) : raw;
  const returnType = normalizeReturnType(input.returnType);

  if (status === "REFUNDING" && input.hasPendingBankRefund) {
    return "Yêu cầu trả hàng/hoàn tiền đã được duyệt. Khoản hoàn tiền đang chờ chuyển khoản; vui lòng kiểm tra hoặc cung cấp tài khoản ngân hàng nhận hoàn bên dưới.";
  }
  if (status === "REFUNDED" && input.isRefundOnly) {
    return "Yêu cầu hoàn tiền không cần gửi trả hàng đã hoàn tất.";
  }

  if (returnType === "EXCHANGE") {
    switch (status) {
      case "PENDING":
        return "Cửa hàng có 3 ngày để phản hồi. Nếu quá hạn chưa phản hồi, hệ thống tự động chấp thuận yêu cầu đổi hàng.";
      case "AWAITING_SHIPMENT":
        return "Vui lòng đóng gói và bàn giao kiện hàng trả theo mã vận đơn trong vòng 5 ngày để tiếp tục xử lý đổi hàng.";
      case "RECEIVED":
        return "Cửa hàng có 3 ngày để kiểm tra hàng trả và xác nhận đổi hàng. Nếu quá hạn, hệ thống tự động xác nhận.";
      case "CLOSED":
        return "Yêu cầu đổi hàng đã đóng và đơn hàng chuyển sang trạng thái Hoàn tất.";
      default: {
        const fallback = (input.defaultDescription ?? "").trim();
        if (!fallback) {
          return "Yêu cầu đổi hàng đang được hệ thống cập nhật.";
        }
        return fallback.replace(/trả hàng\/hoàn tiền/gi, "đổi hàng");
      }
    }
  }

  return input.defaultDescription ?? "";
}

export function mapEvidenceUploadError(status: number, code?: string): string {
  const upper = (code ?? "").trim().toUpperCase();
  if (status === 413 || upper === "PAYLOAD_TOO_LARGE") {
    return "Ảnh vượt quá dung lượng tối đa 5 MB. Vui lòng chọn ảnh nhỏ hơn.";
  }
  if (status === 415 || upper === "UNSUPPORTED_MEDIA_TYPE") {
    return "Chỉ hỗ trợ định dạng ảnh JPEG, PNG hoặc WebP.";
  }
  if (status === 429 || upper === "RATE_LIMITED") {
    return "Bạn tải ảnh lên quá nhanh. Vui lòng đợi một lát rồi thử lại.";
  }
  if (status === 403 || upper === "FORBIDDEN") {
    return "Bạn không có quyền tải ảnh bằng chứng cho đơn hàng này.";
  }
  if (status === 401 || upper === "UNAUTHENTICATED") {
    return "Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.";
  }
  if (status === 400 || upper === "INVALID_ARGUMENT") {
    return "Tệp ảnh không hợp lệ hoặc bị hỏng. Vui lòng chọn ảnh khác.";
  }
  return "Không thể tải ảnh bằng chứng lúc này. Vui lòng thử lại sau.";
}

function toNonNegativeInt(value: number | null | undefined): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? Math.trunc(value) : 0;
}

export function isExchangeSkuOptionSelectable(
  opt: Pick<ExchangeSkuOption, "disabled"> | null | undefined
): boolean {
  return Boolean(opt && !opt.disabled);
}

export function getSelectableExchangeSkuOptions(
  options: ReadonlyArray<ExchangeSkuOption>
): ExchangeSkuOption[] {
  return options.filter((opt) => !opt.disabled);
}

export function getDefaultExchangeSkuId(options: ReadonlyArray<ExchangeSkuOption>): string {
  return options.find((opt) => !opt.disabled)?.skuId ?? "";
}

export function findSelectableExchangeSkuOption(
  options: ReadonlyArray<ExchangeSkuOption>,
  skuId: string | null | undefined
): ExchangeSkuOption | null {
  const clean = (skuId ?? "").trim();
  if (!clean) return null;
  return options.find((opt) => opt.skuId === clean && !opt.disabled) ?? null;
}

export function formatExchangeSkuOptionText(
  opt: Pick<ExchangeSkuOption, "label" | "priceVnd" | "stock" | "disabled" | "disabledReason">
): string {
  const priceLabel = formatVnd(opt.priceVnd);
  if (opt.disabled && opt.disabledReason) {
    return `${opt.label} · ${priceLabel} (${opt.disabledReason})`;
  }
  return `${opt.label} · ${priceLabel} (Còn ${opt.stock})`;
}

export function buildExchangeSkuOptionsForOrder(
  order: ExchangeOrderInput | null | undefined,
  products: ReadonlyArray<ExchangeSourceProduct | null | undefined>
): ExchangeSkuOption[] {
  if (!order || !Array.isArray(order.items) || order.items.length === 0) return [];

  const orderShopId = (order.shopId ?? "").trim();
  const itemSkuIds = order.itemSkuIds ?? {};
  const itemsByProductId = new Map<
    string,
    Array<{ item: ExchangeOrderItemInput; index: number }>
  >();
  order.items.forEach((item, index) => {
    const pid = (item?.productId ?? "").trim();
    if (!pid) return;
    const list = itemsByProductId.get(pid);
    if (list) {
      list.push({ item, index });
    } else {
      itemsByProductId.set(pid, [{ item, index }]);
    }
  });
  if (itemsByProductId.size === 0) return [];

  const currentSkuIds = new Set(
    Object.values(itemSkuIds)
      .map((id) => (id ?? "").trim())
      .filter(Boolean)
  );

  const seenSkuIds = new Set<string>();
  const options: ExchangeSkuOption[] = [];

  for (const product of products) {
    if (!product) continue;
    const prodId = (product.id ?? "").trim();
    const matchingItems = prodId ? itemsByProductId.get(prodId) : undefined;
    if (!prodId || !matchingItems || matchingItems.length === 0) continue;
    // A product that only came as a gift cannot be exchanged on its own (validateExchangeSKU).
    if (matchingItems.every(({ item }) => item.isGift)) continue;

    const productShopId = (product.shop_id ?? "").trim();
    if (orderShopId && productShopId && productShopId !== orderShopId) continue;

    if (product.status && product.status !== "APPROVED" && product.status !== "OUT_OF_STOCK") {
      continue;
    }

    // Index all SKUs of this product (including inactive/out-of-stock original SKUs) so we can
    // compute the backend price ceiling: weighted avg of max(paidUnitPrice, origSku.price_vnd).
    const skuById = new Map<string, ExchangeSourceSku>();
    for (const sku of product.skus ?? []) {
      const sid = (sku?.id ?? "").trim();
      if (sid && !skuById.has(sid)) {
        skuById.set(sid, sku!);
      }
    }
    const productCurrentSkuIds = Array.from(currentSkuIds).filter((sid) => skuById.has(sid));

    let requiredQuantity = 0;
    let totalAllowedVnd = 0;
    let allLinesHavePrice = true;

    for (const { item, index } of matchingItems) {
      let lineQty: number;
      if (typeof item.quantity === "number" && Number.isFinite(item.quantity)) {
        lineQty = Math.trunc(item.quantity);
        if (lineQty <= 0) continue;
      } else {
        lineQty = 1;
      }

      const skuCodeKey = (item.skuCode ?? "").trim();
      let origSkuId =
        (skuCodeKey ? (itemSkuIds[skuCodeKey] ?? "").trim() : "") ||
        (itemSkuIds[String(index)] ?? "").trim();
      if (!origSkuId && skuCodeKey && skuById.has(skuCodeKey)) {
        origSkuId = skuCodeKey;
      }
      if (!origSkuId && matchingItems.length === 1 && productCurrentSkuIds.length === 1) {
        origSkuId = productCurrentSkuIds[0] ?? "";
      }
      const origSku = origSkuId ? skuById.get(origSkuId) : undefined;

      const hasPaidPrice = typeof item.unitPrice === "number" && Number.isFinite(item.unitPrice);
      const paidVnd = hasPaidPrice ? Math.max(0, Math.trunc(item.unitPrice!)) : null;
      const origPriceVnd =
        origSku && typeof origSku.price_vnd === "number" && Number.isFinite(origSku.price_vnd)
          ? Math.max(0, Math.trunc(origSku.price_vnd))
          : null;

      if (paidVnd === null && origPriceVnd === null) {
        allLinesHavePrice = false;
      } else {
        const itemCapVnd = Math.max(paidVnd ?? 0, origPriceVnd ?? 0);
        totalAllowedVnd += itemCapVnd * lineQty;
      }
      requiredQuantity += lineQty;
    }

    if (requiredQuantity <= 0) continue;
    const maxPriceVnd = allLinesHavePrice ? Math.floor(totalAllowedVnd / requiredQuantity) : null;
    const productName = (product.name ?? "").trim();

    for (const sku of product.skus ?? []) {
      if (!sku) continue;
      const skuId = (sku.id ?? "").trim();
      if (!skuId || seenSkuIds.has(skuId)) continue;
      if (sku.is_active === false) continue;

      const availableStock = toNonNegativeInt(sku.available_stock);
      if (availableStock <= 0) continue;
      seenSkuIds.add(skuId);

      const skuCode = (sku.sku_code ?? "").trim();
      const variantLabel =
        formatVariantLabel({
          attributes: sku.attributes,
          skuName: sku.name,
          fallback: skuCode || "Mặc định",
        }) || "Mặc định";
      const priceVnd = toNonNegativeInt(sku.price_vnd);
      const isCurrentSku = currentSkuIds.has(skuId);
      const baseLabel =
        itemsByProductId.size > 1 && productName
          ? `${productName} · ${variantLabel}`
          : variantLabel;

      // Match backend check order (`services/order/internal/service/returns.go:2533-2538`):
      // price ceiling first (`EXCHANGE_PRICE_HIGHER`), then stock >= requiredQuantity (`EXCHANGE_OUT_OF_STOCK`).
      let ineligibleReason: ExchangeSkuIneligibleReason | null = null;
      let disabledReason: string | null = null;
      if (maxPriceVnd !== null && priceVnd > maxPriceVnd) {
        ineligibleReason = "PRICE_HIGHER";
        disabledReason = "Giá cao hơn phân loại đã mua";
      } else if (availableStock < requiredQuantity) {
        ineligibleReason = "INSUFFICIENT_STOCK";
        disabledReason = `Không đủ tồn kho · còn ${availableStock}/${requiredQuantity}`;
      }

      options.push({
        skuId,
        skuCode,
        productId: prodId,
        productName,
        label: `${baseLabel}${isCurrentSku ? " (Phân loại đang mua)" : ""}`,
        stock: availableStock,
        priceVnd,
        isCurrentSku,
        requiredQuantity,
        maxPriceVnd,
        disabled: ineligibleReason !== null,
        ineligibleReason,
        disabledReason,
      });
    }
  }

  // Put eligible options first; within each group prefer alternate variants before current SKU.
  options.sort(
    (a, b) =>
      Number(a.disabled) - Number(b.disabled) || Number(a.isCurrentSku) - Number(b.isCurrentSku)
  );
  return options;
}
