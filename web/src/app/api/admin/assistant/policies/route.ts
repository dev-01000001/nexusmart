import { gw } from "@/lib/server/gateway";
import { apiRoute } from "@/lib/server/http";
import { assertCapability } from "@/lib/server/session";
import type { AdminPolicyListResponse } from "@/features/admin/adminAssistantHelpers";

export const GET = apiRoute(async () => {
  await assertCapability("assistant_policies.read");
  const data = await gw<AdminPolicyListResponse>("/api/v1/admin/assistant/policies");
  return Response.json(data, { headers: { "Cache-Control": "no-store" } });
});
