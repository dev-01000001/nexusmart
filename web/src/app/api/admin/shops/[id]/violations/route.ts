import { GatewayError } from "@/lib/server/errors";
import { gw } from "@/lib/server/gateway";
import { apiRoute } from "@/lib/server/http";
import { assertCapability } from "@/lib/server/session";
import { parseEntityId, parseOptionalPositiveInt } from "@/features/admin/AdminConfigValidators";
import {
  normalizeShopViolationsPage,
  type ShopViolationsPage,
} from "@/features/seller/sellerKycHelpers";

interface RouteCtx {
  params: Promise<{ id: string }>;
}

export const GET = apiRoute<RouteCtx>(
  async (req, ctx) => {
    await assertCapability("shops.read");
    const { id } = await ctx.params;
    const shopId = parseEntityId(id);
    if (!shopId) {
      throw new GatewayError("invalid", "INVALID_SHOP_ID");
    }

    const q = req.nextUrl.searchParams;
    const raw = await gw<ShopViolationsPage>(
      `/api/v1/admin/shops/${encodeURIComponent(shopId)}/violations`,
      {
        query: {
          page: parseOptionalPositiveInt(q.get("page"), 10000),
          page_size: parseOptionalPositiveInt(q.get("page_size"), 100),
        },
      }
    );

    return Response.json(normalizeShopViolationsPage(raw), {
      headers: { "Cache-Control": "no-store" },
    });
  },
  {
    messages: {
      INVALID_SHOP_ID: "Mã cửa hàng không hợp lệ.",
      not_found: "Không tìm thấy cửa hàng này.",
    },
  }
);
