import { gw } from "@/lib/server/gateway";
import { apiRoute } from "@/lib/server/http";
import { assertCapability } from "@/lib/server/session";
import {
  normalizePolicyDocSource,
  type AdminPolicyListResponse,
} from "@/features/admin/adminAssistantHelpers";

export const GET = apiRoute(async () => {
  await assertCapability("assistant_policies.read");
  const data = await gw<AdminPolicyListResponse>("/api/v1/admin/assistant/policies");
  const docs = (data.docs ?? []).map((doc) => ({
    ...doc,
    source: doc.source ? normalizePolicyDocSource(doc.source) : doc.source,
  }));
  return Response.json({ ...data, docs }, { headers: { "Cache-Control": "no-store" } });
});
