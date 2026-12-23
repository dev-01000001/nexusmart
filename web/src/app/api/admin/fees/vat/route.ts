import type { GatewayVatConfigResponse, GatewayVatRate } from "@/lib/gateway-types";
import { GatewayError } from "@/lib/server/errors";
import { gw } from "@/lib/server/gateway";
import { apiRoute, readJson } from "@/lib/server/http";
import { assertCapability } from "@/lib/server/session";
import { validateVatRateInput } from "@/features/admin/AdminConfigValidators";

export const GET = apiRoute(async () => {
  await assertCapability("fees.payment.read");
  const data = await gw<GatewayVatConfigResponse>("/api/v1/admin/fees/vat");
  return Response.json(data, { headers: { "Cache-Control": "no-store" } });
});

export const POST = apiRoute(async (req) => {
  await assertCapability("fees.payment.write");
  const parsed = validateVatRateInput(await readJson<unknown>(req));
  if (!parsed.ok) {
    throw new GatewayError("invalid", parsed.code, "", "", { safeMessage: parsed.message });
  }
  const data = await gw<{ rate: GatewayVatRate }>("/api/v1/admin/fees/vat", {
    method: "POST",
    body: parsed.value,
  });
  return Response.json(data, { status: 201, headers: { "Cache-Control": "no-store" } });
});
