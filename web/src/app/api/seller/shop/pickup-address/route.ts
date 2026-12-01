import { GatewayError } from "@/lib/server/errors";
import { gw } from "@/lib/server/gateway";
import { apiRoute, readJson } from "@/lib/server/http";
import { assertSellerSession } from "@/features/seller/sellerServer";
import type { GwSellerShop } from "@/features/seller/sellerApiTypes";
import {
  runUpdateSellerPickupAddress,
  SELLER_PICKUP_ADDRESS_ERROR_MESSAGES,
} from "@/features/seller/sellerPickupAddress";

export const PATCH = apiRoute(
  async (req) => {
    const data = await runUpdateSellerPickupAddress<GwSellerShop>({
      assertSeller: () => assertSellerSession(),
      readBody: () => readJson<unknown>(req),
      onInvalid: (code, message) => {
        throw new GatewayError("invalid", code, "", "", { safeMessage: message });
      },
      patchGateway: (body) =>
        gw<{ shop: GwSellerShop }>("/api/v1/seller/shop/pickup-address", {
          method: "PATCH",
          body,
        }),
    });

    return Response.json({ shop: data.shop }, { headers: { "Cache-Control": "no-store" } });
  },
  {
    messages: SELLER_PICKUP_ADDRESS_ERROR_MESSAGES,
  }
);
