import { GatewayError } from "@/lib/server/errors";
import { gw } from "@/lib/server/gateway";
import { apiRoute } from "@/lib/server/http";
import { assertCapability } from "@/lib/server/session";
import {
  normalizeAdminShopUsageResponse,
  toAdminShopUsageWire,
  validateShopUsageQuery,
} from "@/features/admin/adminAssistantHelpers";

export const dynamic = "force-dynamic";

export const GET = apiRoute(async (req) => {
  await assertCapability("assistant_policies.read");
  const url = new URL(req.url);
  const parsed = validateShopUsageQuery({
    days: url.searchParams.get("days"),
    page: url.searchParams.get("page"),
    page_size: url.searchParams.get("page_size"),
  });
  if (!parsed.ok) {
    throw new GatewayError("invalid", parsed.code, "", "", {
      safeMessage: parsed.error,
      safeMessageSpecific: true,
    });
  }

  const raw = await gw<unknown>("/api/v1/admin/assistant/shop-usage", {
    query: {
      days: parsed.value.days,
      page: parsed.value.page,
      page_size: parsed.value.page_size,
    },
  });

  const normalized = normalizeAdminShopUsageResponse(raw);
  return Response.json(toAdminShopUsageWire(normalized), {
    headers: { "Cache-Control": "no-store" },
  });
});
