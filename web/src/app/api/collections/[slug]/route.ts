import type { GatewayGetCollectionResponse } from "@/lib/gateway-types";
import {
  clampPositiveIntParam,
  isValidCollectionSlug,
  normalizeCollectionSortByQuery,
  safeDecodeSlugParam,
} from "@/lib/server/collections";
import { GatewayError } from "@/lib/server/errors";
import { gw } from "@/lib/server/gateway";
import { apiRoute } from "@/lib/server/http";
import { requireRequestSite } from "@/lib/server/sites";

interface RouteCtx {
  params: Promise<{ slug: string }>;
}

/** Public visible collection by slug scoped strictly to THIS site's shop (from Host header). */
export const GET = apiRoute<RouteCtx>(
  async (req, ctx) => {
    const site = await requireRequestSite(req);
    const { slug } = await ctx.params;
    const cleanSlug = safeDecodeSlugParam(slug);
    if (!isValidCollectionSlug(cleanSlug)) {
      throw new GatewayError("not_found");
    }

    const q = req.nextUrl.searchParams;
    const rawInclude = (q.get("include_products") ?? "").trim().toLowerCase();
    const includeProducts = rawInclude === "false" ? "false" : "true";
    const page = clampPositiveIntParam(q.get("page"), 1, 1000);
    const pageSize = clampPositiveIntParam(q.get("page_size"), 20, 100);
    const sortBy = normalizeCollectionSortByQuery(q.get("sort_by")) || undefined;

    const data = await gw<GatewayGetCollectionResponse>(
      `/api/v1/collections/slug/${encodeURIComponent(cleanSlug)}`,
      {
        auth: "none",
        query: {
          shop_id: site.shopId,
          include_products: includeProducts,
          sort_by: sortBy,
          page,
          page_size: pageSize,
        },
      }
    );

    if (
      !data.collection ||
      data.collection.shop_id !== site.shopId ||
      !data.collection.is_visible
    ) {
      throw new GatewayError("not_found");
    }

    const products = (data.products ?? []).filter((p) => p.shop_id === site.shopId);
    return Response.json(
      {
        collection: data.collection,
        products,
        page: data.page ?? page,
        page_size: data.page_size ?? pageSize,
        total: data.total ?? products.length,
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  },
  {
    messages: {
      NOT_FOUND: "Không tìm thấy bộ sưu tập yêu cầu.",
    },
  }
);
