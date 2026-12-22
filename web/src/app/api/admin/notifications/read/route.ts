import { ADMIN_STAFF_ROLES } from "@/lib/admin-rbac";
import { gw } from "@/lib/server/gateway";
import { apiRoute, readJson } from "@/lib/server/http";
import { assertRole } from "@/lib/server/session";

export const POST = apiRoute(async (req) => {
  await assertRole(...ADMIN_STAFF_ROLES);
  const { notification_ids, mark_all } = await readJson<{
    notification_ids?: unknown;
    mark_all?: unknown;
  }>(req);
  const data = await gw<unknown>("/api/v1/notifications/read", {
    method: "POST",
    body: { notification_ids, mark_all },
  });
  return Response.json(data, { headers: { "Cache-Control": "no-store" } });
});
