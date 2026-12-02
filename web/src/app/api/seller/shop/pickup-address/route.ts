import { GatewayError } from "@/lib/server/errors";
import { gw } from "@/lib/server/gateway";
import { apiRoute, readJson } from "@/lib/server/http";
import { assertSellerSession } from "@/features/seller/sellerServer";
import type { GwSellerShop } from "@/features/seller/sellerApiTypes";
import {
  SELLER_PICKUP_ADDRESS_ERROR_MESSAGES,
  validatePickupAddressUpdateBody,
} from "@/features/seller/sellerPickupAddress";

export const PATCH = apiRoute(
  async (req) => {
    await assertSellerSession();
    const raw = await readJson<unknown>(req);
    const parsed = validatePickupAddressUpdateBody(raw);
    if (!parsed.ok) {
      throw new GatewayError("invalid", parsed.code, "", "", { safeMessage: parsed.message });
    }

    const data = await gw<{ shop: GwSellerShop }>("/api/v1/seller/shop/pickup-address", {
      method: "PATCH",
      body: parsed.value,
    });

    return Response.json({ shop: data.shop }, { headers: { "Cache-Control": "no-store" } });
  },
  {
    messages: SELLER_PICKUP_ADDRESS_ERROR_MESSAGES,
  }
);
