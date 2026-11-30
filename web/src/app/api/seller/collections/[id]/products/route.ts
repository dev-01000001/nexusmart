import type { GatewayCollectionMutationResponse } from "@/lib/gateway-types";
import { GatewayError } from "@/lib/server/errors";
import { gw } from "@/lib/server/gateway";
import { apiRoute, readJson } from "@/lib/server/http";
import { parseManualProductIdsBff } from "@/features/seller/collections/collectionUtils";
import { assertSellerSession, assertValidId } from "@/features/seller/sellerServer";

interface RouteCtx {
  params: Promise<{ id: string }>;
}

export const PUT = apiRoute<RouteCtx>(
  async (req, ctx) => {
    await assertSellerSession();
    const { id } = await ctx.params;
    const collectionId = assertValidId(id, "INVALID_COLLECTION_ID");

    const raw = await readJson<{ product_ids?: unknown }>(req);
    const parsed = parseManualProductIdsBff(raw?.product_ids);
    if (!parsed.ok) {
      throw new GatewayError("invalid", parsed.code, "", "", {
        safeMessage: parsed.message,
        safeMessageSpecific: true,
      });
    }

    const data = await gw<GatewayCollectionMutationResponse>(
      `/api/v1/seller/collections/${encodeURIComponent(collectionId)}/products`,
      {
        method: "PUT",
        body: { product_ids: parsed.data },
      }
    );
    return Response.json(data, { headers: { "Cache-Control": "no-store" } });
  },
  {
    messages: {
      INVALID_COLLECTION_ID: "Mã bộ sưu tập không hợp lệ.",
      INVALID_PRODUCT_IDS: "Danh sách sản phẩm bộ sưu tập chưa hợp lệ.",
      FAILED_PRECONDITION: "Chỉ bộ sưu tập thủ công mới có thể chọn sản phẩm trực tiếp.",
      NOT_FOUND: "Không tìm thấy bộ sưu tập yêu cầu.",
    },
  }
);
