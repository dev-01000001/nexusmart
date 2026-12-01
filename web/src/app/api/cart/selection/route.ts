import { GatewayError } from "@/lib/server/errors";
import { gw } from "@/lib/server/gateway";
import { apiRoute, readJson } from "@/lib/server/http";
import { assertSessionCookie } from "@/lib/server/session";
import { requireRequestSite } from "@/lib/server/sites";
import { scopeCartToShop } from "@/lib/server/storefront";
import { parseCartSelectionRequest } from "@/features/commerce/cartSelection";
import type { GwCart } from "@/features/commerce/types";

const NO_STORE = { "Cache-Control": "no-store" };

/**
 * Toggle selection of one, several, or all cart items for THIS site's shop.
 * `shop_id` is always derived from the request Host — client `shop_id` is ignored.
 */
export const PATCH = apiRoute(
  async (req) => {
    const site = await requireRequestSite(req);
    await assertSessionCookie();

    const parsed = parseCartSelectionRequest(await readJson<unknown>(req));
    if (!parsed.ok) {
      throw new GatewayError("invalid", parsed.code);
    }

    const data = await gw<{ cart: GwCart }>("/api/v1/cart/selection", {
      method: "PATCH",
      body: {
        sku_ids: parsed.skuIds,
        selected: parsed.selected,
        shop_id: site.shopId,
      },
    });

    return Response.json({ cart: scopeCartToShop(data.cart, site.shopId) }, { headers: NO_STORE });
  },
  {
    messages: {
      INVALID_SELECTED: "Trạng thái chọn sản phẩm không hợp lệ.",
      INVALID_SKU_IDS: "Danh sách sản phẩm cần chọn không hợp lệ.",
      TOO_MANY_SKU_IDS: "Chỉ có thể cập nhật tối đa 200 sản phẩm mỗi lần.",
    },
  }
);
