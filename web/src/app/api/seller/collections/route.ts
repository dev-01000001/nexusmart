import type {
  GatewayCollectionMutationResponse,
  GatewayListCollectionsResponse,
} from "@/lib/gateway-types";
import { GatewayError } from "@/lib/server/errors";
import { gw } from "@/lib/server/gateway";
import { apiRoute, readJson } from "@/lib/server/http";
import {
  MAX_COLLECTION_KEYWORD_LEN,
  clampPositiveIntParam,
  parseCreateCollectionBffBody,
} from "@/features/seller/collections/collectionUtils";
import { assertSellerSession } from "@/features/seller/sellerServer";

export const GET = apiRoute(async (req) => {
  await assertSellerSession();
  const q = req.nextUrl.searchParams;
  const keyword = (q.get("keyword") ?? "").trim().slice(0, MAX_COLLECTION_KEYWORD_LEN) || undefined;
  const page = clampPositiveIntParam(q.get("page"), 1, 1000);
  const pageSize = clampPositiveIntParam(q.get("page_size"), 20, 100);

  // Never forward any client-supplied shop_id; gateway derives shop_id strictly from JWT claims.
  const data = await gw<GatewayListCollectionsResponse>("/api/v1/seller/collections", {
    query: {
      keyword,
      page,
      page_size: pageSize,
    },
  });
  return Response.json(data, { headers: { "Cache-Control": "no-store" } });
});

export const POST = apiRoute(
  async (req) => {
    await assertSellerSession();
    const raw = await readJson<unknown>(req);
    const parsed = parseCreateCollectionBffBody(raw);
    if (!parsed.ok) {
      throw new GatewayError("invalid", parsed.code, "", "", {
        safeMessage: parsed.message,
        safeMessageSpecific: true,
      });
    }

    const data = await gw<GatewayCollectionMutationResponse>("/api/v1/seller/collections", {
      method: "POST",
      body: parsed.data,
    });
    return Response.json(data, { status: 201, headers: { "Cache-Control": "no-store" } });
  },
  {
    messages: {
      NO_SELLER_SHOP: "Tài khoản người bán chưa có cửa hàng hoạt động.",
      INVALID_COLLECTION: "Thông tin bộ sưu tập chưa hợp lệ. Vui lòng kiểm tra lại.",
      INVALID_SMART_RULES: "Điều kiện bộ sưu tập tự động chưa hợp lệ.",
      INVALID_PRODUCT_IDS: "Danh sách sản phẩm bộ sưu tập chưa hợp lệ.",
    },
  }
);
