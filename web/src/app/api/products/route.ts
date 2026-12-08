import { apiRoute } from "@/lib/server/http";
import { loadShopCatalogPage, requireRequestSite } from "@/lib/server/sites";
import { parseCatalogQueryParams } from "@/features/site/catalog/catalogHelpers";

export const dynamic = "force-dynamic";

export const GET = apiRoute(
  async (req) => {
    const site = await requireRequestSite(req);
    const parsed = parseCatalogQueryParams(req.nextUrl.searchParams);
    if (!parsed.ok) {
      return Response.json(
        { error: { code: parsed.code, message: parsed.message } },
        { status: 400, headers: { "Cache-Control": "no-store" } }
      );
    }

    const result = await loadShopCatalogPage(
      { id: site.shopId, name: site.host },
      {
        cat: parsed.value.cat,
        q: parsed.value.q,
        minPrice: parsed.value.minPrice,
        maxPrice: parsed.value.maxPrice,
        minRatingX100: parsed.value.minRatingX100,
        sort: parsed.value.sort,
        page: parsed.value.page,
        pageSize: parsed.value.pageSize,
      }
    );

    return Response.json(
      {
        items: result.items,
        page: result.page,
        page_size: result.pageSize,
        total: result.total,
        has_more: result.hasMore,
        ...(result.ratingFilterUnavailable ? { rating_filter_unavailable: true } : {}),
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  },
  {
    messages: {
      not_found: "Không tìm thấy cửa hàng tương ứng.",
      unavailable: "Không thể tải danh sách sản phẩm lúc này. Vui lòng thử lại sau.",
    },
  }
);
