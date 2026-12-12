import type {
  GatewayGetShopCustomerResponse,
  GatewayUpdateShopCustomerCRMResponse,
} from "@/lib/gateway-types";
import { GatewayError } from "@/lib/server/errors";
import { gw } from "@/lib/server/gateway";
import { apiRoute, readJson } from "@/lib/server/http";
import { assertSellerSession, assertValidId } from "@/features/seller/sellerServer";
import {
  CUSTOMER_MAX_TAGS,
  CUSTOMER_NOTE_MAX_RUNES,
  CUSTOMER_TAG_MAX_RUNES,
  SELLER_CUSTOMER_ORDERS_MAX_PAGE_SIZE,
  SELLER_CUSTOMER_ORDERS_PAGE_SIZE,
  parseClampedPageSize,
  parsePageQuery,
  validateUpdateCustomerCRMBody,
} from "@/features/seller/customers/customerUtils";

interface RouteCtx {
  params: Promise<{ buyerId: string }>;
}

const CUSTOMER_DETAIL_MESSAGES: Record<string, string> = {
  INVALID_BUYER_ID: "Mã khách hàng không hợp lệ.",
  INVALID_ORDERS_PAGE: "Số trang đơn hàng không hợp lệ.",
  INVALID_CRM_EMPTY: "Cần cập nhật ít nhất ghi chú hoặc nhãn.",
  INVALID_CUSTOMER_NOTE: `Ghi chú tối đa ${CUSTOMER_NOTE_MAX_RUNES.toLocaleString("vi-VN")} ký tự và không chứa ký tự không hợp lệ.`,
  INVALID_CUSTOMER_TAGS: `Mỗi nhãn dài từ 1 đến ${CUSTOMER_TAG_MAX_RUNES} ký tự và không chứa ký tự không hợp lệ.`,
  TOO_MANY_CUSTOMER_TAGS: `Tối đa ${CUSTOMER_MAX_TAGS} nhãn cho mỗi khách hàng.`,
  NOT_FOUND: "Không tìm thấy khách hàng này tại cửa hàng.",
};

export const GET = apiRoute<RouteCtx>(
  async (req, ctx) => {
    const session = await assertSellerSession();
    const { buyerId } = await ctx.params;
    const cleanBuyerId = assertValidId(buyerId, "INVALID_BUYER_ID");

    const q = req.nextUrl.searchParams;
    const ordersPageRes = parsePageQuery(q.get("orders_page"), 1);
    if (!ordersPageRes.ok) {
      throw new GatewayError("invalid", "INVALID_ORDERS_PAGE");
    }
    const ordersPageSize = parseClampedPageSize(
      q.get("orders_page_size"),
      SELLER_CUSTOMER_ORDERS_PAGE_SIZE,
      SELLER_CUSTOMER_ORDERS_MAX_PAGE_SIZE
    );

    const data = await gw<GatewayGetShopCustomerResponse>(
      `/api/v1/seller/customers/${encodeURIComponent(cleanBuyerId)}`,
      {
        query: {
          orders_page: ordersPageRes.value,
          orders_page_size: ordersPageSize,
        },
      }
    );
    if (!data.customer || data.customer.shop_id !== session.user.shopId) {
      throw new GatewayError("not_found");
    }

    return Response.json(
      {
        customer: data.customer,
        orders: data.orders ?? [],
        orders_page: data.orders_page ?? ordersPageRes.value,
        orders_page_size: data.orders_page_size ?? ordersPageSize,
        orders_total: data.orders_total ?? 0,
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  },
  { messages: CUSTOMER_DETAIL_MESSAGES }
);

export const PATCH = apiRoute<RouteCtx>(
  async (req, ctx) => {
    const session = await assertSellerSession();
    const { buyerId } = await ctx.params;
    const cleanBuyerId = assertValidId(buyerId, "INVALID_BUYER_ID");

    const raw = await readJson<unknown>(req);
    const validated = validateUpdateCustomerCRMBody(raw);
    if (!validated.ok) {
      throw new GatewayError("invalid", validated.code);
    }

    const data = await gw<GatewayUpdateShopCustomerCRMResponse>(
      `/api/v1/seller/customers/${encodeURIComponent(cleanBuyerId)}`,
      {
        method: "PATCH",
        body: validated.value,
      }
    );
    if (!data.customer || data.customer.shop_id !== session.user.shopId) {
      throw new GatewayError("not_found");
    }

    return Response.json({ customer: data.customer }, { headers: { "Cache-Control": "no-store" } });
  },
  { messages: CUSTOMER_DETAIL_MESSAGES }
);
