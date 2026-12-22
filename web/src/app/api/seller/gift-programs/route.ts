import { gw } from "@/lib/server/gateway";
import { apiRoute, readJson } from "@/lib/server/http";
import type { GwGiftProgram } from "@/features/commerce/gifts";
import { GIFT_PROGRAM_BODY_MESSAGES, readGiftProgramBody } from "@/features/seller/giftProgramBody";
import { assertSellerSession } from "@/features/seller/sellerServer";

export const GET = apiRoute(async (req) => {
  await assertSellerSession();
  const q = req.nextUrl.searchParams;
  const data = await gw<{ items: GwGiftProgram[]; page: number; page_size: number; total: number }>(
    "/api/v1/seller/gift-programs",
    { query: { status: q.get("status"), page: q.get("page"), page_size: q.get("page_size") } }
  );
  return Response.json(data, { headers: { "Cache-Control": "no-store" } });
});

export const POST = apiRoute(
  async (req) => {
    await assertSellerSession();
    const data = await gw<{ program: GwGiftProgram; warnings: string[] }>(
      "/api/v1/seller/gift-programs",
      { method: "POST", body: readGiftProgramBody(await readJson(req)) }
    );
    return Response.json(data, { status: 201, headers: { "Cache-Control": "no-store" } });
  },
  { messages: GIFT_PROGRAM_BODY_MESSAGES }
);
