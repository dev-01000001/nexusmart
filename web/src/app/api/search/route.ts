import { GatewayError } from "@/lib/server/errors";
import { gw } from "@/lib/server/gateway";
import { apiRoute } from "@/lib/server/http";
import { requireRequestSite } from "@/lib/server/sites";
import {
  buildSearchResponseFromGatewayProducts,
  mapSearchSortToProductSort,
  normalizeSearchResponse,
  parseMinRatingX100,
  parseSearchQueryParams,
  shouldFallbackBffSearchToProducts,
} from "@/features/search/searchTypes";

export const GET = apiRoute(
  async (req) => {
    const site = await requireRequestSite(req);
    const ratingCheck = parseMinRatingX100(req.nextUrl.searchParams.get("min_rating_x100"));
    if (!ratingCheck.ok) {
      return Response.json(
        {
          error: {
            code: "INVALID_ARGUMENT",
            message: "Bộ lọc đánh giá tối thiểu phải là số nguyên từ 0 đến 500.",
          },
        },
        { status: 400, headers: { "Cache-Control": "no-store" } }
      );
    }
    const parsed = parseSearchQueryParams(req.nextUrl.searchParams);

    // Host isolation: always lock shop_id to the site resolved from Host, ignoring client shop_id.
    // Forward optional buyer JWT so signed-in searches record server search history; fall back to
    // anonymous search if a stale session cookie fails refresh so public search never breaks.
    const query = {
      q: parsed.q || undefined,
      shop_id: site.shopId,
      category_slug: parsed.category || undefined,
      min_price_vnd: parsed.min_price,
      max_price_vnd: parsed.max_price,
      ...(ratingCheck.value !== undefined ? { min_rating_x100: ratingCheck.value } : {}),
      sort_by: parsed.sort,
      page: parsed.page,
      page_size: parsed.page_size,
    };

    let raw: unknown;
    try {
      raw = await gw<unknown>("/api/v1/search", { query });
    } catch (err) {
      if (err instanceof GatewayError && err.kind === "unauthenticated") {
        try {
          raw = await gw<unknown>("/api/v1/search", { auth: "none", query });
        } catch (anonErr) {
          if (!shouldFallbackBffSearchToProducts(anonErr)) {
            throw anonErr;
          }
          return await fallbackToShopProducts(site.shopId, parsed, ratingCheck.value, anonErr);
        }
      } else if (shouldFallbackBffSearchToProducts(err)) {
        return await fallbackToShopProducts(site.shopId, parsed, ratingCheck.value, err);
      } else {
        throw err;
      }
    }

    const normalized = normalizeSearchResponse(raw, {
      page: parsed.page,
      page_size: parsed.page_size,
      shopId: site.shopId,
    });

    return Response.json(normalized, {
      headers: { "Cache-Control": "no-store" },
    });
  },
  {
    messages: {
      not_found: "Không tìm thấy cửa hàng tương ứng.",
      unavailable: "Dịch vụ tìm kiếm tạm gián đoạn. Vui lòng thử lại sau.",
    },
  }
);

async function fallbackToShopProducts(
  shopId: string,
  parsed: ReturnType<typeof parseSearchQueryParams>,
  minRatingX100: number | undefined,
  originalErr: unknown
): Promise<Response> {
  try {
    const productRaw = await gw<unknown>("/api/v1/products", {
      auth: "none",
      query: {
        shop_id: shopId,
        keyword: parsed.q || undefined,
        category_slug: parsed.category || undefined,
        min_price_vnd: parsed.min_price,
        max_price_vnd: parsed.max_price,
        sort_by: mapSearchSortToProductSort(parsed.sort),
        page: parsed.page,
        page_size: parsed.page_size,
      },
    });
    const normalized = buildSearchResponseFromGatewayProducts(productRaw, {
      shopId,
      page: parsed.page,
      page_size: parsed.page_size,
      min_rating_x100: minRatingX100,
      sort: parsed.sort,
    });
    return Response.json(normalized, {
      headers: { "Cache-Control": "no-store" },
    });
  } catch {
    throw originalErr;
  }
}
