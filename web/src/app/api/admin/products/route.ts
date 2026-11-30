import { GatewayError } from "@/lib/server/errors";
import { apiRoute } from "@/lib/server/http";
import { gw } from "@/lib/server/gateway";
import { assertCapability } from "@/lib/server/session";
import type { GwAdminProductExtended } from "@/features/admin/adminApiTypes";
import { isValidAdminPathId } from "@/features/admin/AdminReturnsHelpers";
import {
  PRODUCT_MODERATION_STATUSES,
  createEmptyProductTabCounts,
  type ProductTabCounts,
} from "@/app/(admin)/admin/moderation/moderationHelpers";

const ALLOWED_PRODUCT_STATUSES: ReadonlySet<string> = new Set(PRODUCT_MODERATION_STATUSES);

interface GwAdminProductsPage {
  items: GwAdminProductExtended[];
  page: number;
  page_size: number;
  total: number;
}

async function fetchProductTabCounts(filters: {
  categoryId?: string;
  shopId?: string;
}): Promise<ProductTabCounts> {
  const counts = createEmptyProductTabCounts();
  const statusKeys = ["all", ...PRODUCT_MODERATION_STATUSES] as const;

  const outcomes = await Promise.allSettled(
    statusKeys.map((status) =>
      gw<GwAdminProductsPage>("/api/v1/admin/products", {
        query: {
          status: status === "all" ? undefined : status,
          category_id: filters.categoryId || undefined,
          shop_id: filters.shopId || undefined,
          page: 1,
          page_size: 1,
        },
      })
    )
  );

  outcomes.forEach((outcome, idx) => {
    const key = statusKeys[idx];
    if (outcome.status === "fulfilled" && typeof outcome.value?.total === "number") {
      counts[key] = Math.max(0, Math.trunc(outcome.value.total));
    }
  });

  return counts;
}

export const GET = apiRoute(
  async (req) => {
    await assertCapability("products.read");
    const q = req.nextUrl.searchParams;
    const categoryId = (q.get("category_id") ?? "").trim();
    const shopId = (q.get("shop_id") ?? "").trim();
    if (categoryId && !isValidAdminPathId(categoryId)) {
      throw new GatewayError("invalid", "INVALID_FILTER");
    }
    if (shopId && !isValidAdminPathId(shopId)) {
      throw new GatewayError("invalid", "INVALID_FILTER");
    }

    if (q.get("tab_counts_only") === "true") {
      const tabCounts = await fetchProductTabCounts({ categoryId, shopId });
      return Response.json({ tab_counts: tabCounts }, { headers: { "Cache-Control": "no-store" } });
    }

    const rawStatus = (q.get("status") ?? "").trim().toUpperCase();
    if (rawStatus && !ALLOWED_PRODUCT_STATUSES.has(rawStatus)) {
      throw new GatewayError("invalid", "INVALID_FILTER");
    }

    const data = await gw<GwAdminProductsPage>("/api/v1/admin/products", {
      query: {
        status: rawStatus || undefined,
        keyword: (q.get("keyword") ?? "").trim().slice(0, 120) || undefined,
        category_id: categoryId || undefined,
        shop_id: shopId || undefined,
        page: q.get("page"),
        page_size: q.get("page_size"),
      },
    });
    return Response.json(data, { headers: { "Cache-Control": "no-store" } });
  },
  {
    messages: {
      INVALID_FILTER: "Bộ lọc tìm kiếm sản phẩm không hợp lệ.",
    },
  }
);
