import { ADMIN_STAFF_ROLES } from "@/lib/admin-rbac";
import { gw } from "@/lib/server/gateway";
import { apiRoute } from "@/lib/server/http";
import { assertRole } from "@/lib/server/session";

/** The signed-in staff member's own notifications: the gateway takes the user from the token. */
export const GET = apiRoute(async (req) => {
  await assertRole(...ADMIN_STAFF_ROLES);
  const params = req.nextUrl.searchParams;
  const data = await gw<unknown>("/api/v1/notifications", {
    query: { page: params.get("page"), page_size: params.get("page_size") },
  });
  return Response.json(data, { headers: { "Cache-Control": "no-store" } });
});
