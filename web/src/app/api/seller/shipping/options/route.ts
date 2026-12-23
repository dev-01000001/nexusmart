import { gw } from "@/lib/server/gateway";
import { apiRoute, readJson } from "@/lib/server/http";
import type { SellerShipmentOptions } from "@/features/seller/sellerApiTypes";
import { assertSellerSession } from "@/features/seller/sellerServer";

const text = (value: unknown, max: number) =>
  typeof value === "string" ? value.trim().slice(0, max) : "";

export const POST = apiRoute(async (req) => {
  await assertSellerSession();
  const raw = await readJson<Record<string, unknown> | null>(req);
  const data = await gw<SellerShipmentOptions>("/api/v1/seller/shipping/options", {
    method: "POST",
    body: {
      carrier_code: text(raw?.carrier_code, 64),
      to_ward_code: text(raw?.to_ward_code, 32),
      to_street_address: text(raw?.to_street_address, 500),
    },
  });
  return Response.json(data, { headers: { "Cache-Control": "no-store" } });
});
