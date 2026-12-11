import { cookies } from "next/headers";
import { ACCESS_COOKIE, REFRESH_COOKIE } from "@/lib/server/config";
import { GatewayError } from "@/lib/server/errors";
import { gw } from "@/lib/server/gateway";
import { apiRoute } from "@/lib/server/http";
import { assertSessionCookie } from "@/lib/server/session";
import { requireRequestSite } from "@/lib/server/sites";
import { normalizeShopFollowState } from "@/features/site/shopTrustSignals";

const FOLLOW_ERROR_MESSAGES = {
  SHOP_NOT_FOUND: "Không tìm thấy cửa hàng hoặc cửa hàng hiện không hoạt động.",
  not_found: "Không tìm thấy cửa hàng hoặc cửa hàng hiện không hoạt động.",
};

export const GET = apiRoute(
  async (req) => {
    const site = await requireRequestSite(req);
    const store = await cookies();
    const hasSessionCookie = Boolean(
      store.get(ACCESS_COOKIE)?.value || store.get(REFRESH_COOKIE)?.value
    );
    const path = `/api/v1/shops/${encodeURIComponent(site.shopId)}/follow`;

    let raw: unknown;
    if (hasSessionCookie) {
      try {
        raw = await gw<unknown>(path, { auth: "user" });
      } catch (err) {
        if (err instanceof GatewayError && err.kind === "unauthenticated") {
          raw = await gw<unknown>(path, { auth: "none" });
        } else {
          throw err;
        }
      }
    } else {
      raw = await gw<unknown>(path, { auth: "none" });
    }

    const state = normalizeShopFollowState(raw) ?? { following: false, follower_count: 0 };
    return Response.json(state, { headers: { "Cache-Control": "no-store" } });
  },
  { messages: FOLLOW_ERROR_MESSAGES }
);

export const POST = apiRoute(
  async (req) => {
    const site = await requireRequestSite(req);
    await assertSessionCookie();
    const raw = await gw<unknown>(`/api/v1/shops/${encodeURIComponent(site.shopId)}/follow`, {
      method: "POST",
    });
    const state = normalizeShopFollowState(raw) ?? { following: true, follower_count: 0 };
    return Response.json(state, { headers: { "Cache-Control": "no-store" } });
  },
  { messages: FOLLOW_ERROR_MESSAGES }
);

export const DELETE = apiRoute(
  async (req) => {
    const site = await requireRequestSite(req);
    await assertSessionCookie();
    const raw = await gw<unknown>(`/api/v1/shops/${encodeURIComponent(site.shopId)}/follow`, {
      method: "DELETE",
    });
    const state = normalizeShopFollowState(raw) ?? { following: false, follower_count: 0 };
    return Response.json(state, { headers: { "Cache-Control": "no-store" } });
  },
  { messages: FOLLOW_ERROR_MESSAGES }
);
