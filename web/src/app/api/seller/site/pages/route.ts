import type {
  GatewayListSellerSitePagesResponse,
  GatewaySitePage,
  GatewaySitePageResponse,
} from "@/lib/gateway-types";
import { GatewayError } from "@/lib/server/errors";
import { gw } from "@/lib/server/gateway";
import { apiRoute, readJson } from "@/lib/server/http";
import { normalizeGatewaySitePage } from "@/lib/server/sitePages";
import { assertSellerSession } from "@/features/seller/sellerServer";
import { resolveSiteErrorMessage } from "@/features/seller/site/siteServer";

interface UpsertSitePageBody {
  slug?: unknown;
  title?: unknown;
  meta_title?: unknown;
  meta_description?: unknown;
  og_image_url?: unknown;
  blocks?: unknown;
}

function parsePositiveInt(raw: string | null, fallback: number, max: number): number {
  if (!raw) return fallback;
  const n = Number(raw.trim());
  if (!Number.isFinite(n) || !Number.isInteger(n) || n < 1) return fallback;
  return Math.min(n, max);
}

export const GET = apiRoute(async (req) => {
  await assertSellerSession();
  const { searchParams } = new URL(req.url);
  const page = parsePositiveInt(searchParams.get("page"), 1, 100);
  const pageSize = parsePositiveInt(searchParams.get("page_size"), 50, 100);

  const data = await gw<GatewayListSellerSitePagesResponse>("/api/v1/seller/site/pages", {
    query: { page, page_size: pageSize },
  });
  const pages = (data.pages ?? [])
    .map(normalizeGatewaySitePage)
    .filter((p): p is GatewaySitePage => p !== null);

  return Response.json(
    {
      pages,
      page: data.page ?? page,
      page_size: data.page_size ?? pageSize,
      total: typeof data.total === "number" ? data.total : pages.length,
    },
    { headers: { "Cache-Control": "no-store" } }
  );
});

export const POST = apiRoute(async (req) => {
  await assertSellerSession();
  const raw = await readJson<UpsertSitePageBody>(req);

  const slug = typeof raw.slug === "string" ? raw.slug.trim().toLowerCase() : "";
  const title = typeof raw.title === "string" ? raw.title.trim() : "";
  if (!slug || !title) {
    return Response.json(
      {
        error: {
          code: "INVALID_ARGUMENT",
          message: "Vui lòng nhập đầy đủ tiêu đề và đường dẫn cho trang nội dung.",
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
    const data = await gw<GatewaySitePageResponse>("/api/v1/seller/site/pages", {
      method: "POST",
      body: {
        slug,
        title,
        meta_title: typeof raw.meta_title === "string" ? raw.meta_title.trim() : "",
        meta_description:
          typeof raw.meta_description === "string" ? raw.meta_description.trim() : "",
        og_image_url: typeof raw.og_image_url === "string" ? raw.og_image_url.trim() : "",
        blocks: Array.isArray(raw.blocks) ? raw.blocks : [],
      },
    });
    return Response.json(
      { page: normalizeGatewaySitePage(data.page) },
      { status: 201, headers: { "Cache-Control": "no-store" } }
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
