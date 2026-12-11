import { GatewayError } from "@/lib/server/errors";
import { gw } from "@/lib/server/gateway";
import { apiRoute, readJson } from "@/lib/server/http";
import type { GwSellerReturnRequest } from "@/features/seller/sellerApiTypes";
import { validateSellerReturnRespondInput } from "@/features/seller/sellerReturnExchangeHelpers";
import { assertSellerSession, assertValidId } from "@/features/seller/sellerServer";

interface RouteCtx {
  params: Promise<{ id: string }>;
}

export const POST = apiRoute<RouteCtx>(
  async (req, ctx) => {
    await assertSellerSession();
    const { id } = await ctx.params;
    const returnId = assertValidId(id, "INVALID_RETURN_ID");

    const raw = await readJson<unknown>(req);
    const validated = validateSellerReturnRespondInput(raw);
    if (!validated.ok) {
      throw new GatewayError("invalid", validated.code, "", "", {
        safeMessage: validated.message,
      });
    }

    try {
      const data = await gw<{ return_request: GwSellerReturnRequest }>(
        `/api/v1/seller/returns/${encodeURIComponent(returnId)}/respond`,
        {
          method: "POST",
          body: validated.value,
        }
      );
      return Response.json(data, { headers: { "Cache-Control": "no-store" } });
    } catch (err) {
      if (
        err instanceof GatewayError &&
        (err.code === "EXCHANGE_OUT_OF_STOCK" ||
          err.detail.toUpperCase().includes("EXCHANGE_OUT_OF_STOCK"))
      ) {
        throw new GatewayError("conflict", "EXCHANGE_OUT_OF_STOCK", err.detail, err.traceId, {
          safeMessage: "Sản phẩm cần đổi đã hết hàng. Vui lòng chuyển sang hoàn tiền.",
          safeMessageSpecific: true,
        });
      }
      throw err;
    }
  },
  {
    messages: {
      INVALID_RETURN_ID: "Mã yêu cầu trả hàng/hoàn tiền không hợp lệ.",
      INVALID_RETURN_DECISION: "Phương án phản hồi không hợp lệ.",
      INVALID_RETURN_NOTE: "Vui lòng nhập ghi chú hoặc lý do từ chối (tối thiểu 5 ký tự).",
      INVALID_EXCHANGE_SKU_ID: "Mã SKU sản phẩm cần đổi không hợp lệ.",
      INVALID_EVIDENCE_KEYS: "Danh sách ảnh bằng chứng không hợp lệ.",
      EXCHANGE_OUT_OF_STOCK: "Sản phẩm cần đổi đã hết hàng. Vui lòng chuyển sang hoàn tiền.",
      INSUFFICIENT_STOCK: "Sản phẩm cần đổi đã hết hàng. Vui lòng chuyển sang hoàn tiền.",
    },
  }
);
