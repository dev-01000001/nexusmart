import { gw } from "@/lib/server/gateway";
import { apiRoute } from "@/lib/server/http";
import { parseOptionalPositiveInt } from "@/features/admin/AdminConfigValidators";
import {
  normalizeShopViolationsPage,
  type ShopViolationsPage,
} from "@/features/seller/sellerKycHelpers";
import { assertSellerSession } from "@/features/seller/sellerServer";

export const GET = apiRoute(async (req) => {
  await assertSellerSession();
  const q = req.nextUrl.searchParams;
  // Never forward client shop_id; gateway strictly derives shop_id from verified seller JWT.
  const raw = await gw<ShopViolationsPage>("/api/v1/seller/violations", {
    query: {
      page: parseOptionalPositiveInt(q.get("page"), 10000),
      page_size: parseOptionalPositiveInt(q.get("page_size"), 100),
    },
  });

  return Response.json(normalizeShopViolationsPage(raw), {
    headers: { "Cache-Control": "no-store" },
  });
});
