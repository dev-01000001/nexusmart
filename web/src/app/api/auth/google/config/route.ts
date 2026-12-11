import { isGoogleOAuthEnabled } from "@/features/account/googleOAuth";
import { apiRoute } from "@/lib/server/http";

export const dynamic = "force-dynamic";

export const GET = apiRoute(async () => {
  return Response.json(
    { enabled: isGoogleOAuthEnabled() },
    { headers: { "Cache-Control": "no-store" } }
  );
});
