import { GatewayError } from "@/lib/server/errors";
import { gw } from "@/lib/server/gateway";
import { apiRoute, readJson } from "@/lib/server/http";
import { assertSessionCookie } from "@/lib/server/session";
import { requireRequestSite } from "@/lib/server/sites";
import { scopeCartToShop } from "@/lib/server/storefront";
import { resolveCartRouteError } from "@/features/commerce/checkoutErrors";
import type { GwCart } from "@/features/commerce/types";

interface AddCartBody {
  sku_id?: string;
  product_id?: string;
  quantity?: number;
}

export const POST = apiRoute(
  async (req) => {
    const site = await requireRequestSite(req);
    await assertSessionCookie();
    const body = await readJson<AddCartBody>(req);
    const skuId = (typeof body.sku_id === "string" ? body.sku_id : "").trim();
    const quantity = body.quantity === undefined ? 1 : Math.trunc(Number(body.quantity));

    if (!skuId) {
      throw new GatewayError("invalid", "INVALID_ARGUMENT");
    }
    if (!Number.isFinite(quantity) || quantity <= 0 || quantity > 999) {
      throw new GatewayError("invalid", "INVALID_QUANTITY");
    }

    try {
      const data = await gw<{ cart: GwCart; clamped_to_stock: boolean }>("/api/v1/cart/items", {
        method: "POST",
        body: { sku_id: skuId, quantity, storefront_shop_id: site.shopId },
      });
      return Response.json(
        { cart: scopeCartToShop(data.cart, site.shopId), clamped_to_stock: data.clamped_to_stock },
        { headers: { "Cache-Control": "no-store" } }
      );
    } catch (err) {
      if (err instanceof GatewayError) {
        const decision = resolveCartRouteError(err);
        if (decision.action === "respond") {
          return Response.json(
            { error: { code: decision.code, message: decision.message } },
            { status: decision.status, headers: { "Cache-Control": "no-store" } }
          );
        }
      }
      throw err;
    }
  },
  {
    messages: {
      INVALID_ARGUMENT: "Vui lòng chọn phân loại sản phẩm trước khi thêm vào giỏ hàng.",
      INVALID_QUANTITY: "Số lượng sản phẩm cần lớn hơn 0.",
      not_found: "Sản phẩm này không thuộc cửa hàng bạn đang xem.",
    },
  }
);
