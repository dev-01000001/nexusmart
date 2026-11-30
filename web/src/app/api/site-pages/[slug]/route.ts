import type { GatewaySitePageResponse } from "@/lib/gateway-types";
import { GatewayError } from "@/lib/server/errors";
import { gw } from "@/lib/server/gateway";
import { apiRoute } from "@/lib/server/http";
import { normalizeGatewaySitePage } from "@/lib/server/sitePages";
import { requireRequestSite } from "@/lib/server/sites";

const PAGE_SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

interface RouteCtx {
  params: Promise<{ slug: string }>;
}

/** Single PUBLISHED content page for THIS site host (host derived strictly from HTTP Host). */
export const GET = apiRoute<RouteCtx>(async (req, ctx) => {
  const site = await requireRequestSite(req);
  const { slug: rawSlug } = await ctx.params;
  const slug = typeof rawSlug === "string" ? rawSlug.trim().toLowerCase() : "";
  if (!slug || slug.length > 80 || !PAGE_SLUG_RE.test(slug)) {
    throw new GatewayError("invalid", "INVALID_SLUG");
  }

  const data = await gw<GatewaySitePageResponse>(
    `/api/v1/sites/by-host/pages/${encodeURIComponent(slug)}`,
    {
      auth: "none",
      query: { host: site.host },
    }
  );
  const page = normalizeGatewaySitePage(data.page);
  if (!page || String(page.status ?? "").toUpperCase() !== "PUBLISHED") {
    throw new GatewayError("not_found", "NOT_FOUND");
  }
  return Response.json({ page }, { headers: { "Cache-Control": "no-store" } });
});
