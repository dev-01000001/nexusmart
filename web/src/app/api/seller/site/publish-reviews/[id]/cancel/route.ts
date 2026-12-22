import { gw } from "@/lib/server/gateway";
import { apiRoute } from "@/lib/server/http";
import { SITE_REVIEW_ERROR_MESSAGES, type SiteReview } from "@/lib/site/review";
import { assertSellerSession, assertValidId } from "@/features/seller/sellerServer";

interface RouteCtx {
  params: Promise<{ id: string }>;
}

export const POST = apiRoute<RouteCtx>(
  async (_req, ctx) => {
    await assertSellerSession();
    const id = assertValidId((await ctx.params).id, "INVALID_REVIEW_ID");
    const data = await gw<{ review: SiteReview }>(
      `/api/v1/seller/site/publish-reviews/${encodeURIComponent(id)}/cancel`,
      { method: "POST" }
    );
    return Response.json({ review: data.review }, { headers: { "Cache-Control": "no-store" } });
  },
  { messages: SITE_REVIEW_ERROR_MESSAGES }
);
