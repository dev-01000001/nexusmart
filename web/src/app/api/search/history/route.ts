import { cookies } from "next/headers";
import { ACCESS_COOKIE, REFRESH_COOKIE } from "@/lib/server/config";
import { GatewayError } from "@/lib/server/errors";
import { gw } from "@/lib/server/gateway";
import { apiRoute } from "@/lib/server/http";
import { assertSessionCookie } from "@/lib/server/session";
import { requireRequestSite } from "@/lib/server/sites";

const NO_STORE = { "Cache-Control": "no-store" };

interface GatewaySearchHistoryItem {
  id?: string;
  query?: string;
  created_at?: string;
}

/**
 * Signed-in buyer's recent search history from gateway `/api/v1/search/history`.
 * Guests (or expired sessions) receive `200 { items: [] }` so focusing the empty search bar
 * never triggers console 401 noise; local `sessionStorage` still serves guests cleanly.
 */
export const GET = apiRoute(
  async (req) => {
    const site = await requireRequestSite(req);
    const jar = await cookies();
    const hasCookie = Boolean(jar.get(ACCESS_COOKIE)?.value || jar.get(REFRESH_COOKIE)?.value);
    if (!hasCookie) {
      return Response.json({ items: [] }, { headers: NO_STORE });
    }

    const rawLimit = (req.nextUrl.searchParams.get("limit") ?? "").trim();
    const parsedLimit = rawLimit ? Number.parseInt(rawLimit, 10) : 6;
    const limit = Number.isFinite(parsedLimit) && parsedLimit >= 1 ? Math.min(parsedLimit, 20) : 6;

    try {
      // Host isolation: always lock shop_id to the site resolved from Host, ignoring client shop_id.
      const data = await gw<{ items?: GatewaySearchHistoryItem[] | null }>(
        "/api/v1/search/history",
        { query: { limit, shop_id: site.shopId } }
      );
      const items = (data.items ?? [])
        .filter((it): it is GatewaySearchHistoryItem => Boolean(it && typeof it.query === "string"))
        .map((it) => ({
          id: typeof it.id === "string" ? it.id : "",
          query: (it.query ?? "").trim(),
          created_at: typeof it.created_at === "string" ? it.created_at : "",
        }))
        .filter((it) => it.query.length > 0);
      return Response.json({ items }, { headers: NO_STORE });
    } catch (err) {
      if (err instanceof GatewayError && err.kind === "unauthenticated") {
        return Response.json({ items: [] }, { headers: NO_STORE });
      }
      throw err;
    }
  },
  {
    messages: {
      not_found: "Không tìm thấy cửa hàng tương ứng.",
      unavailable: "Không thể tải lịch sử tìm kiếm lúc này.",
    },
  }
);

/** Clear the signed-in buyer's server search history for the current site. */
export const DELETE = apiRoute(
  async (req) => {
    const site = await requireRequestSite(req);
    await assertSessionCookie();
    const data = await gw<{ ok?: boolean }>("/api/v1/search/history", {
      method: "DELETE",
      query: { shop_id: site.shopId },
    });
    return Response.json({ ok: data.ok !== false }, { headers: NO_STORE });
  },
  {
    messages: {
      not_found: "Không tìm thấy cửa hàng tương ứng.",
      unavailable: "Không thể xóa lịch sử tìm kiếm lúc này.",
    },
  }
);
