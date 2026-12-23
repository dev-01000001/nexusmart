import type { NextRequest } from "next/server";
import { GatewayError, SAFE_MESSAGES, logServer } from "@/lib/server/errors";
import { gw } from "@/lib/server/gateway";
import { assertSession } from "@/lib/server/session";
import { GHN_LABEL_SIZES } from "@/features/seller/ghnShipping";
import { isValidTrackingCode } from "@/features/seller/sellerValidation";

export const dynamic = "force-dynamic";

/**
 * Opens the label GHN itself prints (`?code=&size=`). GHN's link works for about 30 minutes, so it is
 * asked for on every click. The page opens in its own tab, so errors are plain text, not JSON.
 */
export async function GET(req: NextRequest): Promise<Response> {
  try {
    await assertSession();
    const code = (req.nextUrl.searchParams.get("code") ?? "").trim();
    const size = req.nextUrl.searchParams.get("size") ?? "";
    if (!isValidTrackingCode(code) || !GHN_LABEL_SIZES.some((s) => s.size === size)) {
      throw new GatewayError("not_found");
    }
    const { url } = await gw<{ url: string }>("/api/v1/shipping/labels/carrier", {
      method: "POST",
      body: { tracking_codes: [code], size },
    });
    return new Response(null, {
      status: 303,
      headers: { Location: url, "Cache-Control": "no-store" },
    });
  } catch (err) {
    if (!(err instanceof GatewayError)) {
      logServer("error", "bff_ghn_label_failed", {
        error: err instanceof Error ? err.name : typeof err,
      });
    }
    const kind = err instanceof GatewayError ? err.kind : "unavailable";
    const message =
      kind === "conflict"
        ? "Giao Hàng Nhanh không có nhãn cho vận đơn này. Bạn hãy dùng nhãn của cửa hàng."
        : kind === "unavailable"
          ? "Chưa lấy được nhãn từ Giao Hàng Nhanh. Bạn thử lại sau hoặc dùng nhãn của cửa hàng."
          : SAFE_MESSAGES[kind];
    return new Response(message, {
      status: err instanceof GatewayError ? err.status : 503,
      headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
    });
  }
}
