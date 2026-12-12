import type { GatewayDeleteSitePageResponse, GatewaySitePageResponse } from "@/lib/gateway-types";
import { GatewayError } from "@/lib/server/errors";
import { gw } from "@/lib/server/gateway";
import { apiRoute, readJson } from "@/lib/server/http";
import { normalizeGatewaySitePage } from "@/lib/server/sitePages";
import { assertSellerSession, assertValidId } from "@/features/seller/sellerServer";
import {
  resolveSiteErrorMessage,
  revalidateSellerSitePagesCache,
} from "@/features/seller/site/siteServer";

interface RouteCtx {
  params: Promise<{ id: string }>;
}

interface UpdateSitePageBody {
  slug?: unknown;
  title?: unknown;
  meta_title?: unknown;
  meta_description?: unknown;
  og_image_url?: unknown;
  blocks?: unknown;
}

export const GET = apiRoute<RouteCtx>(async (_req, ctx) => {
  await assertSellerSession();
  const { id: rawId } = await ctx.params;
  const id = assertValidId(rawId, "INVALID_PAGE_ID");

  const data = await gw<GatewaySitePageResponse>(
    `/api/v1/seller/site/pages/${encodeURIComponent(id)}`
  );
  return Response.json(
    { page: normalizeGatewaySitePage(data.page) },
    { headers: { "Cache-Control": "no-store" } }
  );
});

export const PUT = apiRoute<RouteCtx>(async (req, ctx) => {
  await assertSellerSession();
  const { id: rawId } = await ctx.params;
  const id = assertValidId(rawId, "INVALID_PAGE_ID");
  const raw = await readJson<UpdateSitePageBody>(req);

  const slug = typeof raw.slug === "string" ? raw.slug.trim().toLowerCase() : "";
  const title = typeof raw.title === "string" ? raw.title.trim() : "";
  if (!title) {
    return Response.json(
      {
        error: {
          code: "INVALID_ARGUMENT",
          message: "Vui lòng nhập tiêu đề cho trang nội dung.",
        },
      },
      { status: 400, headers: { "Cache-Control": "no-store" } }
    );
  }
  if (raw.blocks !== undefined && !Array.isArray(raw.blocks)) {
    return Response.json(
      {
        error: {
          code: "INVALID_ARGUMENT",
          message: "Danh sách khối nội dung chưa đúng định dạng.",
        },
      },
      { status: 400, headers: { "Cache-Control": "no-store" } }
    );
  }

  try {
    const data = await gw<GatewaySitePageResponse>(
      `/api/v1/seller/site/pages/${encodeURIComponent(id)}`,
      {
        method: "PUT",
        body: {
          slug,
          title,
          meta_title: typeof raw.meta_title === "string" ? raw.meta_title.trim() : "",
          meta_description:
            typeof raw.meta_description === "string" ? raw.meta_description.trim() : "",
          og_image_url: typeof raw.og_image_url === "string" ? raw.og_image_url.trim() : "",
          blocks: Array.isArray(raw.blocks) ? raw.blocks : [],
        },
      }
    );
    return Response.json(
      { page: normalizeGatewaySitePage(data.page) },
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

export const DELETE = apiRoute<RouteCtx>(async (_req, ctx) => {
  const session = await assertSellerSession();
  const { id: rawId } = await ctx.params;
  const id = assertValidId(rawId, "INVALID_PAGE_ID");

  try {
    const data = await gw<GatewayDeleteSitePageResponse>(
      `/api/v1/seller/site/pages/${encodeURIComponent(id)}`,
      { method: "DELETE" }
    );
    await revalidateSellerSitePagesCache(session.user.shopId);
    return Response.json({ ok: Boolean(data.ok) }, { headers: { "Cache-Control": "no-store" } });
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
