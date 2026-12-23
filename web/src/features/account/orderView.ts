// Chuyển đơn hàng từ gateway (snake_case, trạng thái backend) sang kiểu `Order` mà UI
// người mua đang dùng. Hàm thuần, không gọi mạng: dữ liệu trình bày (ảnh, slug, tên màu,
// tên cửa hàng) được truyền vào qua `OrderLookups` (catalog dựng từ backend).
// Chỉ import kiểu để chạy được bằng `node --test` (type stripping).
import type {
  Order,
  OrderLineItem,
  OrderStatus,
  OrderTimelineEvent,
  PaymentMethod,
  PaymentStatus,
} from "../../data/orders";
import type { GatewayOrderStatus, GatewayReturnRequest } from "../../lib/gateway-types";
import { formatCarrierLabel } from "../../lib/format.ts";
import { formatVariantLabel } from "../../lib/formatVariant.ts";
import { foldVietnamese } from "../../lib/text.ts";
import { formatAddressLine } from "../commerce/cartEnrich.ts";
import {
  normalizeSalesChannel,
  normalizeStorefrontShopId,
  type SalesChannel,
} from "../../lib/salesChannel.ts";
import {
  VALID_ORDER_STATUSES,
  getReturnRequestedTimelineTitle,
  getTimelineEventTitle,
  isAddressUpdatedTimelineNote,
  isRefundOnlyReturn,
  isShipmentCreatedTimelineNote,
  isSwitchedToCodConfirmTimelineEvent,
  isValidOrderStatus,
  localizeTimelineNote,
  normalizeEnumSuffix,
  parseShipmentStatusTimelinePrefix,
} from "./orderMeta.ts";

export interface GwAddressSnapshot {
  recipient_name: string;
  recipient_phone: string;
  province_code: string;
  province_name: string;
  ward_code?: string;
  ward_name: string;
  street_address: string;
}

export interface GwOrderItem {
  id: string;
  sku_id: string;
  product_id: string;
  product_name: string;
  sku_name: string;
  unit_price_vnd: number;
  effective_unit_price_vnd: number;
  quantity: number;
  line_total_vnd: number;
  flash_sale_item_id?: string;
  /** Set on the 0₫ rows a "Mua X tặng Y" program added to the order. */
  gift_program_id?: string;
}

export interface GwTimelineEvent {
  id: string;
  from_status: string;
  to_status: string;
  actor_role: string;
  note: string;
  created_at?: string;
}

export interface GwOrder {
  id: string;
  order_code: string;
  checkout_group_id: string;
  buyer_id?: string;
  shop_id: string;
  status: string;
  payment_method: string;
  payment_id: string;
  payment_status: string;
  subtotal_vnd: number;
  flash_sale_discount_vnd: number;
  shop_program_discount_vnd?: number;
  shop_voucher_discount_vnd: number;
  shop_freeship_discount_vnd?: number;
  platform_voucher_discount_vnd: number;
  freeship_discount_vnd: number;
  coins_discount_vnd: number;
  shipping_fee_vnd: number;
  total_payable_vnd: number;
  vat_bps?: number;
  vat_vnd?: number;
  carrier_code: string;
  tracking_code: string;
  shipment_job_status?: string;
  cancel_reason: string;
  shipping_address?: GwAddressSnapshot | null;
  items: GwOrderItem[] | null;
  timeline: GwTimelineEvent[] | null;
  sales_channel?: string;
  storefront_shop_id?: string;
  payment_expires_at?: string;
  return_request_id?: string;
  return_status?: string;
  pending_address_change_payment_id?: string;
  created_at?: string;
  updated_at?: string;
}

/** Phần dữ liệu trình bày của sản phẩm mà dòng đơn cần (khớp cấu trúc `Product` của catalog). */
export interface LineCatalog {
  slug: string;
  name: string;
  image: string;
  colors: Array<{ code: string; name: string; image: string }>;
  skus: Array<{ skuId?: string; skuCode: string; colorCode: string; size: string }>;
}

export interface ShopCatalog {
  slug: string;
  name: string;
}

export interface OrderLookups {
  product(backendId: string): LineCatalog | undefined;
  shop(backendId: string): ShopCatalog | undefined;
  skuAttributes?(skuId: string): Record<string, string> | undefined;
}

export interface OrderViewLineItem extends OrderLineItem {
  /** Shared industry-agnostic variant label ("Tên: giá trị · Tên: giá trị"). */
  variantLabel: string;
  /** A gift row costs 0₫; its `unitPrice` is the list price of the gift. */
  isGift: boolean;
}

/** `Order` của UI cộng các trường chỉ có ở backend để quyết định nút thao tác. */
export interface OrderView extends Omit<Order, "carrier" | "items"> {
  items: OrderViewLineItem[];
  carrier?: string;
  carrierCode: string;
  checkoutGroupId: string;
  backendStatus: string;
  paymentId: string;
  paymentMethodRaw: string;
  paymentStatusRaw: string;
  paymentExpiresAt?: string;
  pendingAddressChangePaymentId?: string;
  shopProgramDiscount: number;
  shopFreeshipDiscount: number;
  vatBps: number;
  vatVnd: number;
  hasFlashSaleItem: boolean;
  shipmentJobStatus: string;
  salesChannel: SalesChannel;
  storefrontShopId: string;
  sales_channel: SalesChannel;
  storefront_shop_id: string;
  shopSlug?: string;
  itemSkuIds: Record<string, string>;
  itemOrderIds: Record<string, string>;
  canCancel: boolean;
  canConfirmReceived: boolean;
  canRequestReturn: boolean;
}

export type BuyerOrderFilterKey = "" | GatewayOrderStatus;

const STATUS_MAP: Record<string, OrderStatus> = {
  PENDING: "cho_xac_nhan",
  CONFIRMED: "cho_xac_nhan",
  PREPARING: "dang_chuan_bi",
  SHIPPING: "dang_giao",
  DELIVERED: "da_giao",
  COMPLETED: "da_giao",
  RETURN_REQUESTED: "yeu_cau_tra_hang",
  RETURNED: "yeu_cau_tra_hang",
  CANCELLED: "da_huy",
};

export function mapOrderStatus(status: string): OrderStatus {
  return STATUS_MAP[status.toUpperCase()] ?? "cho_xac_nhan";
}

export function mapPaymentStatus(
  status: string,
  paymentMethod?: string,
  orderStatus?: string
): PaymentStatus | undefined {
  const payStatus = (status ?? "").trim().toUpperCase();
  const method = (paymentMethod ?? "").trim().toUpperCase();
  const ordStatus = (orderStatus ?? "").trim().toUpperCase();

  if (payStatus === "REFUNDED") {
    return "da_hoan_tien";
  }
  if (method === "COD" || payStatus === "COD_PENDING") {
    if (
      ordStatus === "DELIVERED" ||
      ordStatus === "COMPLETED" ||
      ordStatus === "RETURN_REQUESTED" ||
      payStatus === "SUCCEEDED" ||
      payStatus === "PAID"
    ) {
      return "da_thanh_toan";
    }
    if (ordStatus === "CANCELLED" || ordStatus === "RETURNED" || payStatus === "CANCELLED") {
      return undefined;
    }
    return "cod_cho_thu";
  }
  switch (payStatus) {
    case "SUCCEEDED":
    case "PAID":
      return "da_thanh_toan";
    case "COD_PENDING":
      return "cod_cho_thu";
    case "PENDING":
      return "cho_thanh_toan";
    case "FAILED":
    case "EXPIRED":
    case "CANCELLED":
      return "thanh_toan_that_bai";
    default:
      return undefined;
  }
}

export function formatBuyerCarrier(carrierCode: string | null | undefined): string | undefined {
  const clean = (carrierCode ?? "").trim();
  if (!clean) return undefined;
  if (clean.toLowerCase() === "fallback") return undefined;
  return formatCarrierLabel(clean);
}

export function countOrdersByBackendStatus(
  orders: ReadonlyArray<Pick<OrderView, "backendStatus">>
): Record<BuyerOrderFilterKey, number> {
  const map: Record<BuyerOrderFilterKey, number> = {
    "": orders.length,
    PENDING: 0,
    CONFIRMED: 0,
    PREPARING: 0,
    SHIPPING: 0,
    DELIVERED: 0,
    COMPLETED: 0,
    RETURN_REQUESTED: 0,
    RETURNED: 0,
    CANCELLED: 0,
  };
  for (const order of orders) {
    const key = (order.backendStatus ?? "").trim().toUpperCase();
    if (isValidOrderStatus(key)) {
      map[key] += 1;
    }
  }
  return map;
}

export function filterOrdersByBackendStatus<T extends Pick<OrderView, "backendStatus">>(
  orders: readonly T[],
  activeTab: BuyerOrderFilterKey
): T[] {
  if (!activeTab) return [...orders];
  return orders.filter((order) => (order.backendStatus ?? "").trim().toUpperCase() === activeTab);
}

/** Matches order code, tracking code or product name, ignoring accents and letter case. */
export function searchOrders<T extends Pick<OrderView, "orderCode" | "trackingCode" | "items">>(
  orders: readonly T[],
  query: string
): T[] {
  const needle = foldVietnamese(query);
  if (!needle) return [...orders];
  return orders.filter((order) =>
    [order.orderCode, order.trackingCode, ...order.items.map((item) => item.productName)].some(
      (text) => foldVietnamese(text).includes(needle)
    )
  );
}

export { VALID_ORDER_STATUSES };

export function mapPaymentMethod(method: string): PaymentMethod {
  const key = method.toUpperCase();
  if (key === "VIETQR") return "vietqr";
  if (key === "ZALOPAY") return "vi_sandbox";
  return "cod";
}

/** Bộ lọc trạng thái backend tương ứng với tab trạng thái của UI. */
export function backendStatusesFor(status: OrderStatus): string[] {
  return Object.entries(STATUS_MAP)
    .filter(([, ui]) => ui === status)
    .map(([backend]) => backend);
}

const RETURN_NOTE_PREFIX = "Return requested: ";

/** Lý do hủy mặc định do backend tự điền (mã vai trò hoặc dạng cũ "Cancelled by …"): không phải lý do người mua nhập. */
const DEFAULT_CANCEL_REASON_RE = /^(?:(?:buyer|seller|admin)_cancelled|cancelled\s+by\b.*)$/i;

function buyerCancelReason(note: string): string {
  const trimmed = note.trim();
  if (!trimmed || DEFAULT_CANCEL_REASON_RE.test(trimmed)) return "";
  return localizeTimelineNote(trimmed);
}

export interface MapGatewayOrderOptions {
  isRefundOnly?: boolean;
  returnStatus?: string | null;
  returnType?: string | null;
}

/** Shared helper converting a gateway return request into `mapGatewayOrder` options (SSR & BFF). */
export function buildMapGatewayOrderOptions(
  returnRequest:
    | (Pick<GatewayReturnRequest, "status" | "goods_received" | "return_tracking_code"> & {
        events?: ReadonlyArray<{ to_status?: string | null }> | null;
        return_type?: string | null;
      })
    | null
    | undefined
): MapGatewayOrderOptions {
  const opts: MapGatewayOrderOptions = {
    isRefundOnly: returnRequest ? isRefundOnlyReturn(returnRequest) : undefined,
    returnStatus: returnRequest?.status,
  };
  const rawReturnType =
    typeof returnRequest?.return_type === "string" ? returnRequest.return_type.trim() : "";
  if (rawReturnType) {
    opts.returnType = rawReturnType;
  }
  return opts;
}

/** True when loading the order's return request can affect buyer timeline mapping. */
export function orderNeedsReturnContext(
  order: Pick<GwOrder, "status" | "timeline"> | null | undefined
): boolean {
  if (!order) return false;
  const status = (order.status ?? "").trim().toUpperCase();
  if (status === "RETURNED" || status === "RETURN_REQUESTED") return true;
  return Boolean(
    order.timeline?.some((ev) => {
      const to = (ev.to_status ?? "").trim().toUpperCase();
      return to === "RETURNED" || to === "RETURN_REQUESTED";
    })
  );
}

function timelineText(
  ev: GwTimelineEvent,
  order: GwOrder,
  opts?: MapGatewayOrderOptions
): { title: string; note: string } | undefined {
  const to = ev.to_status.toUpperCase();
  const from = ev.from_status.toUpperCase();
  const methodKey = order.payment_method.toUpperCase();
  const isVietQr = methodKey === "VIETQR";
  const isZaloPay = methodKey === "ZALOPAY";
  const isOnline = isVietQr || isZaloPay;
  if (
    isAddressUpdatedTimelineNote(ev.note) ||
    parseShipmentStatusTimelinePrefix(ev.note) ||
    (from && from === to && ev.note.trim())
  ) {
    return {
      title: getTimelineEventTitle(ev, order.payment_method, opts?.returnType),
      note: localizeTimelineNote(ev.note),
    };
  }
  switch (to) {
    case "PENDING":
      return {
        title: "Đặt hàng thành công",
        note: isZaloPay
          ? "Đơn hàng đang chờ bạn hoàn tất thanh toán qua ví ZaloPay."
          : isVietQr
            ? "Đơn hàng đang chờ bạn hoàn tất chuyển khoản VietQR."
            : "Đơn hàng đã được ghi nhận và chuyển tới cửa hàng.",
      };
    case "CONFIRMED":
      if (from === "PENDING") {
        if (isSwitchedToCodConfirmTimelineEvent(ev, order.payment_method)) {
          return {
            title: getTimelineEventTitle(ev, order.payment_method),
            note: ev.note.trim()
              ? localizeTimelineNote(ev.note)
              : "Thanh toán khi nhận hàng (COD), đơn hàng đã chuyển tới cửa hàng chuẩn bị.",
          };
        }
        return {
          title: "Đã nhận thanh toán",
          note: "Thanh toán thành công, đơn hàng đã chuyển tới cửa hàng chuẩn bị.",
        };
      }
      return {
        title: "Đặt hàng thành công",
        note: isZaloPay
          ? "Đã xác nhận thanh toán qua ví ZaloPay và chuyển đơn hàng tới cửa hàng."
          : isVietQr
            ? "Đã xác nhận thanh toán VietQR và chuyển đơn hàng tới cửa hàng."
            : "Thanh toán khi nhận hàng (COD), cửa hàng sẽ sớm chuẩn bị hàng.",
      };
    case "PREPARING":
      if (isShipmentCreatedTimelineNote(ev.note)) {
        return {
          title: getTimelineEventTitle(ev, order.payment_method),
          note: localizeTimelineNote(ev.note),
        };
      }
      return {
        title: "Cửa hàng đang chuẩn bị đơn hàng",
        note: "Cửa hàng đang đóng gói và chuẩn bị bàn giao vận chuyển.",
      };
    case "SHIPPING":
      return {
        title: "Đã bàn giao vận chuyển",
        note: order.tracking_code
          ? `Kiện hàng đang trên đường giao, mã vận đơn ${order.tracking_code}.`
          : "Kiện hàng đang trên đường giao tới bạn.",
      };
    case "DELIVERED":
      return {
        title: "Giao hàng thành công",
        note: "Kiện hàng đã được giao tới người nhận.",
      };
    case "COMPLETED":
      return { title: "Đơn hàng hoàn tất", note: "Đơn hàng đã hoàn tất. Cảm ơn bạn đã mua sắm." };
    case "CANCELLED": {
      const reason = ev.actor_role === "buyer" ? buyerCancelReason(ev.note) : "";
      return {
        title: ev.actor_role === "buyer" ? "Bạn đã hủy đơn hàng" : "Đơn hàng đã hủy",
        note: reason
          ? `Lý do: ${reason}`
          : /^seller_(confirm|ship)_timeout$/.test(ev.note.trim())
            ? localizeTimelineNote(ev.note)
            : from === "PENDING" && isOnline
              ? "Đơn hàng tự động hủy do quá hạn thanh toán."
              : "Đơn hàng đã được hủy trước khi bàn giao vận chuyển.",
      };
    }
    case "RETURN_REQUESTED":
      return {
        title: getReturnRequestedTimelineTitle(opts?.returnType),
        note: ev.note.startsWith(RETURN_NOTE_PREFIX)
          ? ev.note.slice(RETURN_NOTE_PREFIX.length)
          : "Cửa hàng đang xem xét yêu cầu của bạn.",
      };
    case "RETURNED": {
      const returnStatusNorm = normalizeEnumSuffix(
        opts?.returnStatus ?? undefined,
        "RETURN_STATUS_"
      );
      const isRefundOnly =
        opts?.isRefundOnly ?? /\bwithout\s+return\s+shipment\b/i.test(ev.note ?? "");
      if (isRefundOnly) {
        return {
          title:
            returnStatusNorm === "REFUNDING"
              ? "Đang xử lý hoàn tiền"
              : "Hoàn tiền không cần trả hàng",
          note: "Hoàn tiền không cần gửi trả hàng.",
        };
      }
      return {
        title:
          returnStatusNorm === "REFUNDING"
            ? "Cửa hàng đã nhận hàng trả · Đang hoàn tiền"
            : "Đã hoàn tất trả hàng",
        note: "Hàng trả đã được cửa hàng nhận lại.",
      };
    }
    default:
      return undefined;
  }
}

function mapLine(item: GwOrderItem, lookups: OrderLookups): OrderViewLineItem {
  const product = lookups.product(item.product_id);
  const sku = product?.skus.find((s) => s.skuId === item.sku_id);
  const color = sku ? product?.colors.find((c) => c.code === sku.colorCode) : undefined;
  const isSyntheticColor = !color || color.code === "mac-dinh" || color.name === "Mặc định";
  const explicitAttrs = lookups.skuAttributes?.(item.sku_id);
  const skuSize = String(sku?.size ?? "").trim();
  const isRealSize = Boolean(skuSize && skuSize !== "Mặc định" && !/^default$/i.test(skuSize));
  const cleanItemSkuName = (item.sku_name ?? "").trim();
  const visibleSkuName = /^default$/i.test(cleanItemSkuName) ? "" : cleanItemSkuName;
  const inferredAttrs =
    explicitAttrs !== undefined
      ? explicitAttrs
      : !isSyntheticColor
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
  return {
    skuCode: sku?.skuCode ?? item.sku_id,
    productId: item.product_id,
    productSlug: product?.slug ?? "",
    productName: product?.name ?? item.product_name,
    colorName: !isSyntheticColor ? color.name : visibleSkuName || "Mặc định",
    size: !isSyntheticColor && isRealSize ? skuSize : "",
    variantLabel,
    image: color?.image ?? product?.image ?? "",
    unitPrice: item.effective_unit_price_vnd || item.unit_price_vnd,
    quantity: item.quantity,
    lineTotal: item.line_total_vnd,
    isGift: Boolean(item.gift_program_id),
  };
}

/** True when the order includes any Flash Sale item (forbidden from switching to COD). */
export function orderHasFlashSaleItem(
  order: Pick<GwOrder, "flash_sale_discount_vnd" | "items"> | null | undefined
): boolean {
  if (!order) return false;
  if ((order.flash_sale_discount_vnd ?? 0) > 0) return true;
  return Boolean(order.items?.some((it) => Boolean(it.flash_sale_item_id?.trim())));
}

export function mapGatewayOrder(
  o: GwOrder,
  lookups: OrderLookups,
  opts?: MapGatewayOrderOptions
): OrderView {
  const backendStatus = o.status.toUpperCase();
  const shop = lookups.shop(o.shop_id);
  const addr = o.shipping_address;
  const paymentStatus = mapPaymentStatus(o.payment_status, o.payment_method, backendStatus);
  const events = o.timeline ?? [];

  const timeline: OrderTimelineEvent[] = [];
  let cancelReason: string | undefined;
  let returnReason: string | undefined;
  for (const ev of events) {
    const text = timelineText(ev, o, opts);
    if (!text) continue;
    timeline.push({
      timestamp: ev.created_at ?? o.created_at ?? "",
      status: mapOrderStatus(ev.to_status),
      title: text.title,
      note: text.note,
    });
    if (ev.to_status.toUpperCase() === "CANCELLED") cancelReason = text.note;
    if (ev.to_status.toUpperCase() === "RETURN_REQUESTED") returnReason = text.note;
  }

  const rawItems = o.items ?? [];
  const mappedItems = rawItems.map((it) => mapLine(it, lookups));
  const itemSkuIds: Record<string, string> = {};
  const itemOrderIds: Record<string, string> = {};
  rawItems.forEach((raw, idx) => {
    const line = mappedItems[idx];
    if (line && raw.sku_id) {
      itemSkuIds[line.skuCode] = raw.sku_id;
    }
    // Used to write reviews, which gift rows cannot get. A gift may share its SKU with a bought row.
    if (line && raw.id && !line.isGift) {
      itemOrderIds[line.skuCode] = raw.id;
    }
  });
  const salesChannel = normalizeSalesChannel(o.sales_channel);
  const storefrontShopId = normalizeStorefrontShopId(o.storefront_shop_id, salesChannel);

  return {
    id: o.id,
    orderCode: o.order_code,
    checkoutGroupId: o.checkout_group_id,
    salesChannel,
    storefrontShopId,
    sales_channel: salesChannel,
    storefront_shop_id: storefrontShopId,
    shopId: o.shop_id,
    shopName: shop?.name ?? "Cửa hàng NexusMart",
    shopSlug: shop?.slug,
    buyerName: addr?.recipient_name ?? "",
    buyerPhone: addr?.recipient_phone ?? "",
    shippingAddress: addr
      ? formatAddressLine(addr.street_address, addr.ward_name, addr.province_name)
      : "",
    provinceCode: addr?.province_code ?? "",
    status: mapOrderStatus(backendStatus),
    paymentStatus,
    paymentMethod: mapPaymentMethod(o.payment_method),
    paymentMethodRaw: (o.payment_method || "COD").toUpperCase(),
    paymentStatusRaw: (o.payment_status || "").toUpperCase(),
    paymentExpiresAt: o.payment_expires_at,
    pendingAddressChangePaymentId: (o.pending_address_change_payment_id ?? "").trim() || undefined,
    paymentDueAt:
      backendStatus === "PENDING" && paymentStatus === "cho_thanh_toan"
        ? o.payment_expires_at
        : undefined,
    isPaid: paymentStatus === "da_thanh_toan",
    carrier: formatBuyerCarrier(o.carrier_code),
    carrierCode: (o.carrier_code ?? "").trim(),
    createdAt: o.created_at ?? "",
    updatedAt: o.updated_at ?? o.created_at ?? "",
    items: mappedItems,
    itemSkuIds,
    itemOrderIds,
    // Giá dòng đã là giá sau flash sale nên tạm tính hiển thị trừ luôn phần flash sale.
    subtotal: o.subtotal_vnd - o.flash_sale_discount_vnd,
    shippingFee: o.shipping_fee_vnd,
    shopProgramDiscount: o.shop_program_discount_vnd ?? 0,
    shopVoucherDiscount: o.shop_voucher_discount_vnd,
    shopFreeshipDiscount: o.shop_freeship_discount_vnd ?? 0,
    hasFlashSaleItem: orderHasFlashSaleItem(o),
    platformVoucherDiscount: o.platform_voucher_discount_vnd,
    freeshipDiscount: o.freeship_discount_vnd,
    coinDiscount: o.coins_discount_vnd,
    total: o.total_payable_vnd,
    vatBps: o.vat_bps ?? 0,
    vatVnd: o.vat_vnd ?? 0,
    trackingCode: o.tracking_code || undefined,
    shipmentJobStatus: o.shipment_job_status ?? "",
    cancelReason:
      backendStatus === "CANCELLED"
        ? (cancelReason ??
          (o.cancel_reason.trim() ? localizeTimelineNote(o.cancel_reason) : undefined))
        : undefined,
    returnReason,
    timeline,
    backendStatus,
    paymentId: o.payment_id,
    canCancel: ["PENDING", "CONFIRMED", "PREPARING"].includes(backendStatus),
    canConfirmReceived: backendStatus === "DELIVERED",
    canRequestReturn: backendStatus === "DELIVERED",
  };
}
