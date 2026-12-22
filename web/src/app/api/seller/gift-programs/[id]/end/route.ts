import { gw } from "@/lib/server/gateway";
import { apiRoute } from "@/lib/server/http";
import type { GwGiftProgram } from "@/features/commerce/gifts";
import { assertSellerSession, assertValidId } from "@/features/seller/sellerServer";

export const POST = apiRoute<{ params: Promise<{ id: string }> }>(
  async (_req, ctx) => {
    await assertSellerSession();
    const programId = assertValidId((await ctx.params).id, "INVALID_PROGRAM_ID");
    const data = await gw<{ program: GwGiftProgram }>(
      `/api/v1/seller/gift-programs/${encodeURIComponent(programId)}/end`,
      { method: "POST" }
    );
    return Response.json(data, { headers: { "Cache-Control": "no-store" } });
  },
  { messages: { INVALID_PROGRAM_ID: "Mã chương trình không hợp lệ." } }
);
