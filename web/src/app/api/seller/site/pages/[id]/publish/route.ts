import type { GatewayPublishSitePageResponse } from "@/lib/gateway-types";
import { GatewayError } from "@/lib/server/errors";
import { gw } from "@/lib/server/gateway";
import { apiRoute } from "@/lib/server/http";
import { normalizeGatewaySitePage } from "@/lib/server/sitePages";
import { assertSellerSession, assertValidId } from "@/features/seller/sellerServer";
import {
  resolveSiteErrorMessage,
  revalidateSellerSitePagesCache,
} from "@/features/seller/site/siteServer";

interface RouteCtx {
  params: Promise<{ id: string }>;
}

export const POST = apiRoute<RouteCtx>(async (_req, ctx) => {
  const session = await assertSellerSession();
  const { id: rawId } = await ctx.params;
  const id = assertValidId(rawId, "INVALID_PAGE_ID");

  try {
    const data = await gw<GatewayPublishSitePageResponse>(
      `/api/v1/seller/site/pages/${encodeURIComponent(id)}/publish`,
      { method: "POST" }
    );
    const page = normalizeGatewaySitePage(data.page);
    await revalidateSellerSitePagesCache(session.user.shopId, page?.site_id);
    return Response.json(
      { page, outcome: data.outcome, review: data.review },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    if (err instanceof GatewayError) {
      const mapped = resolveSiteErrorMessage(err, { resource: "page" });
      return Response.json(
        { error: { code: mapped.code, message: mapped.message } },
        { status: mapped.status, headers: { "Cache-Control": "no-store" } }
      );
    }
    throw err;
  }
});
