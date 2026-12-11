import { GatewayError } from "@/lib/server/errors";
import { gwRaw } from "@/lib/server/gateway";
import { apiRoute } from "@/lib/server/http";
import { parseSellerOrderEvidenceParams } from "@/features/seller/sellerReturnExchangeHelpers";
import { assertSellerSession } from "@/features/seller/sellerServer";

export const dynamic = "force-dynamic";

interface RouteCtx {
  params: Promise<{ id: string; name: string }>;
}

const ALLOWED_IMAGE_MIME = new Set(["image/jpeg", "image/png", "image/webp"]);

export const GET = apiRoute<RouteCtx>(
  async (req, ctx) => {
    await assertSellerSession();
    const { id, name } = await ctx.params;
    const parsed = parseSellerOrderEvidenceParams(id, name);
    if (!parsed) {
      throw new GatewayError("not_found", "NOT_FOUND");
    }

    const isDownload = req.nextUrl.searchParams.get("download") === "1";
    const upstream = await gwRaw(
      `/api/v1/orders/${encodeURIComponent(parsed.orderId)}/evidence/${encodeURIComponent(parsed.filename)}`,
      {
        method: "GET",
        accept: "image/jpeg, image/png, image/webp, */*",
      }
    );

    const rawMime = (upstream.headers.get("content-type") ?? "")
      .split(";")[0]
      ?.trim()
      .toLowerCase();
    const contentType = rawMime && ALLOWED_IMAGE_MIME.has(rawMime) ? rawMime : parsed.contentType;
    const disposition = isDownload ? "attachment" : "inline";

    const headers = new Headers({
      "Content-Type": contentType,
      "Content-Disposition": `${disposition}; filename="${parsed.filename}"`,
      "Cache-Control": "private, no-store",
      Pragma: "no-cache",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'",
    });
    const contentLength = upstream.headers.get("content-length");
    if (contentLength && /^\d+$/.test(contentLength)) {
      headers.set("Content-Length", contentLength);
    }

    return new Response(upstream.body, {
      status: upstream.status,
      headers,
    });
  },
  {
    messages: {
      not_found: "Không tìm thấy ảnh bằng chứng này.",
      forbidden: "Bạn không có quyền xem ảnh bằng chứng này.",
    },
  }
);
