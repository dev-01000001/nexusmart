import { isFacebookOAuthEnabled } from "@/features/account/facebookOAuth";
import { apiRoute } from "@/lib/server/http";

export const dynamic = "force-dynamic";

export const GET = apiRoute(async () => {
  return Response.json(
    { enabled: isFacebookOAuthEnabled() },
    { headers: { "Cache-Control": "no-store" } }
  );
});
