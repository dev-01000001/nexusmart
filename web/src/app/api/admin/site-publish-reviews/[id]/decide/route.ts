import { GatewayError } from "@/lib/server/errors";
import { gw } from "@/lib/server/gateway";
import { apiRoute, readJson } from "@/lib/server/http";
import { assertCapability } from "@/lib/server/session";
import { SITE_REVIEW_ERROR_MESSAGES, type SiteReview } from "@/lib/site/review";
import { parseEntityId } from "@/features/admin/AdminConfigValidators";
import { loadAdminSiteByShop } from "@/features/admin/sites/adminSiteReviewsServer";
import { resolveSiteErrorMessage, revalidateSiteCache } from "@/features/seller/site/siteServer";

interface RouteCtx {
  params: Promise<{ id: string }>;
}

export const POST = apiRoute<RouteCtx>(
  async (req, ctx) => {
    await assertCapability("sites.review");
    const id = parseEntityId((await ctx.params).id);
    if (!id) throw new GatewayError("invalid", "INVALID_REVIEW_ID");

    const raw = await readJson<{ decision?: unknown; reason?: unknown }>(req);
    if (raw.decision !== "APPROVE" && raw.decision !== "REJECT") {
      throw new GatewayError("invalid", "INVALID_DECISION");
    }
    const reason = typeof raw.reason === "string" ? raw.reason.trim() : "";
    if (raw.decision === "REJECT" && !reason) {
      throw new GatewayError("invalid", "REASON_REQUIRED");
    }
    if ([...reason].length > 500) throw new GatewayError("invalid", "REASON_TOO_LONG");

    let review: SiteReview;
    try {
      const data = await gw<{ review: SiteReview }>(
        `/api/v1/admin/site-publish-reviews/${encodeURIComponent(id)}/decide`,
        { method: "POST", body: { decision: raw.decision, reason } }
      );
      review = data.review;
    } catch (err) {
      // Approval scans again, so the content can be blocked by a keyword added after submission.
      if (err instanceof GatewayError && err.code === "BANNED_CONTENT") {
        const mapped = resolveSiteErrorMessage(err);
        return Response.json(
          { error: { code: mapped.code, message: mapped.message } },
          { status: mapped.status, headers: { "Cache-Control": "no-store" } }
        );
      }
      throw err;
    }

    if (review.status === "APPROVED") {
      // The decision is already stored: a failed lookup only delays the cached storefront.
      await loadAdminSiteByShop(review.shop_id).then(revalidateSiteCache, () => undefined);
    }
    return Response.json({ review }, { headers: { "Cache-Control": "no-store" } });
  },
  {
    messages: {
      ...SITE_REVIEW_ERROR_MESSAGES,
      INVALID_REVIEW_ID: "Mã yêu cầu duyệt không hợp lệ.",
      INVALID_DECISION: "Vui lòng chọn duyệt hoặc từ chối.",
      REASON_REQUIRED: "Vui lòng nhập lý do từ chối.",
      REASON_TOO_LONG: "Lý do tối đa 500 ký tự.",
    },
  }
);
