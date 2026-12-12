import type { GatewayListShopCustomersResponse } from "@/lib/gateway-types";
import { GatewayError } from "@/lib/server/errors";
import { gw } from "@/lib/server/gateway";
import { apiRoute } from "@/lib/server/http";
import { assertSellerSession } from "@/features/seller/sellerServer";
import {
  CUSTOMER_KEYWORD_MAX_RUNES,
  CUSTOMER_TAG_MAX_RUNES,
  SELLER_CUSTOMERS_MAX_PAGE_SIZE,
  SELLER_CUSTOMERS_PAGE_SIZE,
  isValidCustomerSortBy,
  normalizeCustomerTag,
  parseClampedPageSize,
  parseNonNegativeIntQuery,
  parsePageQuery,
  validateCustomerKeyword,
} from "@/features/seller/customers/customerUtils";

const INT32_MAX = 2_147_483_647;

export const GET = apiRoute(
  async (req) => {
    await assertSellerSession();
    const q = req.nextUrl.searchParams;

    const rawKeyword = q.get("keyword") ?? "";
    const kwRes = validateCustomerKeyword(rawKeyword);
    if (!kwRes.ok) {
      throw new GatewayError("invalid", kwRes.code);
    }

    let cleanTag: string | undefined;
    const rawTag = q.get("tag");
    if (rawTag !== null && rawTag.trim() !== "") {
      const tagRes = normalizeCustomerTag(rawTag);
      if (!tagRes.ok) {
        throw new GatewayError("invalid", tagRes.code);
      }
      cleanTag = tagRes.value;
    }

    const minSpentRes = parseNonNegativeIntQuery(q.get("min_spent_vnd"), Number.MAX_SAFE_INTEGER);
    if (!minSpentRes.ok) {
      throw new GatewayError("invalid", "INVALID_MIN_SPENT");
    }

    const minOrdersRes = parseNonNegativeIntQuery(q.get("min_orders"), INT32_MAX);
    if (!minOrdersRes.ok) {
      throw new GatewayError("invalid", "INVALID_MIN_ORDERS");
    }

    const rawSortBy = (q.get("sort_by") ?? "").trim();
    if (rawSortBy && !isValidCustomerSortBy(rawSortBy)) {
      throw new GatewayError("invalid", "INVALID_SORT_BY");
    }

    const pageRes = parsePageQuery(q.get("page"), 1);
    if (!pageRes.ok) {
      throw new GatewayError("invalid", "INVALID_PAGE");
    }

    const pageSize = parseClampedPageSize(
      q.get("page_size"),
      SELLER_CUSTOMERS_PAGE_SIZE,
      SELLER_CUSTOMERS_MAX_PAGE_SIZE
    );

    // Never forward client shop_id; gateway scopes strictly to verified seller JWT shop_id.
    const data = await gw<GatewayListShopCustomersResponse>("/api/v1/seller/customers", {
      query: {
        keyword: kwRes.value || undefined,
        tag: cleanTag,
        min_spent_vnd: minSpentRes.value,
        min_orders: minOrdersRes.value,
        sort_by: rawSortBy || undefined,
        page: pageRes.value,
        page_size: pageSize,
      },
    });

    return Response.json(
      {
        items: data.items ?? [],
        available_tags: data.available_tags ?? [],
        page: data.page ?? pageRes.value,
        page_size: data.page_size ?? pageSize,
        total: data.total ?? 0,
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  },
  {
    messages: {
      INVALID_CUSTOMER_KEYWORD_PHONE:
        "Chỉ hỗ trợ tìm theo tên khách hàng hoặc 4 chữ số cuối của số điện thoại.",
      INVALID_CUSTOMER_KEYWORD: `Từ khóa tìm kiếm tối đa ${CUSTOMER_KEYWORD_MAX_RUNES} ký tự và không chứa ký tự không hợp lệ.`,
      INVALID_CUSTOMER_TAG: `Mỗi nhãn dài từ 1 đến ${CUSTOMER_TAG_MAX_RUNES} ký tự và không chứa ký tự không hợp lệ.`,
      INVALID_MIN_SPENT: "Chi tiêu tối thiểu phải là số nguyên không âm (₫).",
      INVALID_MIN_ORDERS: "Số đơn tối thiểu phải là số nguyên không âm.",
      INVALID_SORT_BY: "Kiểu sắp xếp không hợp lệ.",
      INVALID_PAGE: "Số trang không hợp lệ.",
    },
  }
);
