import { GatewayError } from "@/lib/server/errors";
import { gwRaw } from "@/lib/server/gateway";
import { apiRoute } from "@/lib/server/http";
import { assertCapability } from "@/lib/server/session";
import {
  parseKycRouteParams,
  resolveKycContentDisposition,
  safeKycContentTypeFromFilename,
} from "@/features/seller/sellerKycHelpers";

export const dynamic = "force-dynamic";

interface RouteCtx {
  params: Promise<{ ownerId: string; filename: string }>;
}

export const GET = apiRoute<RouteCtx>(
  async (req, ctx) => {
    await assertCapability("shops.review");
    const { ownerId, filename } = await ctx.params;
    const parsed = parseKycRouteParams(ownerId, filename);
    if (!parsed) {
      throw new GatewayError("not_found", "NOT_FOUND");
    }

    const isDownload = req.nextUrl.searchParams.get("download") === "1";
    const forceAttachment = isDownload || parsed.filename.endsWith(".pdf");
    const upstream = await gwRaw(
      `/api/v1/shops/kyc-documents/${parsed.ownerId}/${parsed.filename}`,
      {
        method: "GET",
        query: forceAttachment ? { download: "1" } : undefined,
        accept: "image/jpeg, image/png, application/pdf, */*",
      }
    );

    const contentType = safeKycContentTypeFromFilename(
      upstream.headers.get("content-type"),
      parsed.filename
    );
    const headers = new Headers({
      "Content-Type": contentType,
      "Content-Disposition": resolveKycContentDisposition(contentType, parsed.filename, {
        download: isDownload,
      }),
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
      not_found: "Không tìm thấy tệp giấy tờ xác minh này.",
      forbidden: "Bạn không có quyền xem tệp giấy tờ xác minh này.",
    },
  }
);
