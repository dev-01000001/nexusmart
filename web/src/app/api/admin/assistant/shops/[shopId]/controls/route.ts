import { GatewayError } from "@/lib/server/errors";
import { gw } from "@/lib/server/gateway";
import { apiRoute, readJson } from "@/lib/server/http";
import { assertCapability } from "@/lib/server/session";
import {
  isValidAdminShopId,
  validateShopAssistantControlsInput,
  type AdminUpdateShopAssistantControlsResponse,
} from "@/features/admin/adminAssistantHelpers";

export const dynamic = "force-dynamic";

interface RouteCtx {
  params: Promise<{ shopId: string }>;
}

export const PATCH = apiRoute<RouteCtx>(async (req, ctx) => {
  await assertCapability("assistant_policies.write");
  const { shopId: rawShopId } = await ctx.params;
  const shopId = (rawShopId ?? "").trim();
  if (!isValidAdminShopId(shopId)) {
    throw new GatewayError("invalid", "INVALID_SHOP_ID", "", "", {
      safeMessage: "Mã cửa hàng không hợp lệ.",
      safeMessageSpecific: true,
    });
  }

  const rawBody = await readJson<unknown>(req);
  const checked = validateShopAssistantControlsInput(rawBody);
  if (!checked.ok) {
    throw new GatewayError("invalid", checked.code, "", "", {
      safeMessage: checked.error,
      safeMessageSpecific: true,
    });
  }

  const data = await gw<AdminUpdateShopAssistantControlsResponse>(
    `/api/v1/admin/assistant/shops/${encodeURIComponent(shopId)}/controls`,
    {
      method: "PATCH",
      body: checked.value,
    }
  );

  return Response.json(
    {
      shop_id: data?.shop_id || shopId,
      daily_cost_limit_vnd:
        typeof data?.daily_cost_limit_vnd === "number" && Number.isFinite(data.daily_cost_limit_vnd)
          ? Math.max(0, Math.trunc(data.daily_cost_limit_vnd))
          : checked.value.daily_cost_limit_vnd,
      knowledge_disabled:
        typeof data?.knowledge_disabled === "boolean"
          ? data.knowledge_disabled
          : checked.value.knowledge_disabled,
    },
    { headers: { "Cache-Control": "no-store" } }
  );
});
