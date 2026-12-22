import { gw } from "@/lib/server/gateway";
import { apiRoute, readJson } from "@/lib/server/http";
import type { GwGiftProgram } from "@/features/commerce/gifts";
import { GIFT_PROGRAM_BODY_MESSAGES, readGiftProgramBody } from "@/features/seller/giftProgramBody";
import { assertSellerSession, assertValidId } from "@/features/seller/sellerServer";

export const PUT = apiRoute<{ params: Promise<{ id: string }> }>(
  async (req, ctx) => {
    await assertSellerSession();
    const programId = assertValidId((await ctx.params).id, "INVALID_PROGRAM_ID");
    const data = await gw<{ program: GwGiftProgram; warnings: string[] }>(
      `/api/v1/seller/gift-programs/${encodeURIComponent(programId)}`,
      { method: "PUT", body: readGiftProgramBody(await readJson(req)) }
    );
    return Response.json(data, { headers: { "Cache-Control": "no-store" } });
  },
  {
    messages: {
      ...GIFT_PROGRAM_BODY_MESSAGES,
      INVALID_PROGRAM_ID: "Mã chương trình không hợp lệ.",
    },
  }
);
