// Server-only gateway loaders for Seller Customers pages (/seller/customers and /seller/customers/[buyerId]).
import type {
  GatewayGetShopCustomerResponse,
  GatewayListShopCustomersResponse,
  GatewayShopCustomerSortBy,
} from "@/lib/gateway-types";
import { GatewayError, SAFE_MESSAGES } from "@/lib/server/errors";
import { gw } from "@/lib/server/gateway";
import type { LoadResult } from "../sellerServer";
import { isValidResourceId } from "../sellerValidation";
import {
  DEFAULT_CUSTOMER_SORT,
  SELLER_CUSTOMERS_MAX_PAGE_SIZE,
  SELLER_CUSTOMERS_PAGE_SIZE,
  SELLER_CUSTOMER_ORDERS_MAX_PAGE_SIZE,
  SELLER_CUSTOMER_ORDERS_PAGE_SIZE,
} from "./customerUtils";

function safeLoadError(err: unknown): string {
  if (err instanceof GatewayError) {
    return err.safeMessage || SAFE_MESSAGES[err.kind];
  }
  return SAFE_MESSAGES.unavailable;
}

export interface LoadSellerCustomersParams {
  keyword?: string;
  tag?: string;
  minSpentVnd?: number;
  minOrders?: number;
  sortBy?: GatewayShopCustomerSortBy;
  page?: number;
  pageSize?: number;
}

export async function loadSellerCustomers(
  params: LoadSellerCustomersParams = {}
): Promise<LoadResult<GatewayListShopCustomersResponse>> {
  const page = Math.max(1, Math.trunc(params.page ?? 1));
  const pageSize = Math.min(
    SELLER_CUSTOMERS_MAX_PAGE_SIZE,
    Math.max(1, Math.trunc(params.pageSize ?? SELLER_CUSTOMERS_PAGE_SIZE))
  );
  try {
    const res = await gw<GatewayListShopCustomersResponse>("/api/v1/seller/customers", {
      query: {
        keyword: params.keyword?.trim() || undefined,
        tag: params.tag?.trim().toLowerCase() || undefined,
        min_spent_vnd:
          typeof params.minSpentVnd === "number" && params.minSpentVnd > 0
            ? Math.trunc(params.minSpentVnd)
            : undefined,
        min_orders:
          typeof params.minOrders === "number" && params.minOrders > 0
            ? Math.trunc(params.minOrders)
            : undefined,
        sort_by: params.sortBy || DEFAULT_CUSTOMER_SORT,
        page,
        page_size: pageSize,
      },
    });
    return {
      data: {
        items: res.items ?? [],
        available_tags: res.available_tags ?? [],
        page: res.page ?? page,
        page_size: res.page_size ?? pageSize,
        total: res.total ?? 0,
      },
      error: null,
    };
  } catch (err) {
    return { data: null, error: safeLoadError(err) };
  }
}

export async function loadSellerCustomerById(
  buyerId: string,
  expectedShopId: string,
  ordersPage = 1,
  ordersPageSize = SELLER_CUSTOMER_ORDERS_PAGE_SIZE
): Promise<LoadResult<GatewayGetShopCustomerResponse>> {
  if (!isValidResourceId(buyerId)) {
    return { data: null, error: null };
  }
  const safePage = Math.max(1, Math.trunc(ordersPage));
  const safePageSize = Math.min(
    SELLER_CUSTOMER_ORDERS_MAX_PAGE_SIZE,
    Math.max(1, Math.trunc(ordersPageSize))
  );
  try {
    const res = await gw<GatewayGetShopCustomerResponse>(
      `/api/v1/seller/customers/${encodeURIComponent(buyerId.trim())}`,
      {
        query: {
          orders_page: safePage,
          orders_page_size: safePageSize,
        },
      }
    );
    if (!res.customer || res.customer.shop_id !== expectedShopId) {
      return { data: null, error: null };
    }
    return {
      data: {
        customer: res.customer,
        orders: res.orders ?? [],
        orders_page: res.orders_page ?? safePage,
        orders_page_size: res.orders_page_size ?? safePageSize,
        orders_total: res.orders_total ?? 0,
      },
      error: null,
    };
  } catch (err) {
    if (err instanceof GatewayError && (err.kind === "not_found" || err.kind === "forbidden")) {
      return { data: null, error: null };
    }
    return { data: null, error: safeLoadError(err) };
  }
}
