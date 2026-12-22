import { withGiftLabels } from "@/features/commerce/gifts";
import { loadActiveGiftPrograms } from "@/lib/server/giftPrograms";
import { apiRoute } from "@/lib/server/http";
import { searchShopProductsWithFallback } from "@/lib/server/shopSearch";
import { requireRequestSite } from "@/lib/server/sites";
import { parseMinRatingX100, parseSearchQueryParams } from "@/features/search/searchTypes";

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

    const inStockOnly = req.nextUrl.searchParams.get("in_stock_only") === "true" || undefined;

    // Host isolation: always lock shop_id to the site resolved from Host, ignoring client shop_id.
    // Forward optional buyer JWT so signed-in searches record server search history; fall back to
    // anonymous search if a stale session cookie fails refresh so public search never breaks.
    const giftProgramsPromise = loadActiveGiftPrograms(site.shopId);
    const normalized = await searchShopProductsWithFallback({
      shopId: site.shopId,
      q: parsed.q,
      category: parsed.category,
      minPriceVnd: parsed.min_price,
      maxPriceVnd: parsed.max_price,
      minRatingX100: ratingCheck.value,
      inStockOnly,
      sort: parsed.sort,
      page: parsed.page,
      pageSize: parsed.page_size,
      authMode: "optional-user",
    });

    return Response.json(
      { ...normalized, items: withGiftLabels(normalized.items, await giftProgramsPromise) },
      { headers: { "Cache-Control": "no-store" } }
    );
  },
  {
    messages: {
      not_found: "Không tìm thấy cửa hàng tương ứng.",
      unavailable: "Dịch vụ tìm kiếm tạm gián đoạn. Vui lòng thử lại sau.",
    },
  }
);
