import type {
  GatewayCollectionMutationResponse,
  GatewayDeleteCollectionResponse,
  GatewayGetCollectionResponse,
} from "@/lib/gateway-types";
import { GatewayError } from "@/lib/server/errors";
import { gw } from "@/lib/server/gateway";
import { apiRoute, readJson } from "@/lib/server/http";
import {
  clampPositiveIntParam,
  normalizeCollectionSortByQuery,
  parseUpdateCollectionBffBody,
} from "@/features/seller/collections/collectionUtils";
import { assertSellerSession, assertValidId } from "@/features/seller/sellerServer";

interface RouteCtx {
  params: Promise<{ id: string }>;
}

export const GET = apiRoute<RouteCtx>(
  async (req, ctx) => {
    const session = await assertSellerSession();
    const { id } = await ctx.params;
    const collectionId = assertValidId(id, "INVALID_COLLECTION_ID");

    const q = req.nextUrl.searchParams;
    const rawInclude = (q.get("include_products") ?? "").trim().toLowerCase();
    const includeProducts = rawInclude === "false" ? "false" : "true";
    const page = clampPositiveIntParam(q.get("page"), 1, 1000);
    const pageSize = clampPositiveIntParam(q.get("page_size"), 20, 100);
    const sortBy = normalizeCollectionSortByQuery(q.get("sort_by")) || undefined;

    const data = await gw<GatewayGetCollectionResponse>(
      `/api/v1/seller/collections/${encodeURIComponent(collectionId)}`,
      {
        query: {
          include_products: includeProducts,
          page,
          page_size: pageSize,
          sort_by: sortBy,
        },
      }
    );

    if (!data.collection || data.collection.shop_id !== session.user.shopId) {
      throw new GatewayError("not_found");
    }

    return Response.json(data, { headers: { "Cache-Control": "no-store" } });
  },
  {
    messages: {
      INVALID_COLLECTION_ID: "Mã bộ sưu tập không hợp lệ.",
      NOT_FOUND: "Không tìm thấy bộ sưu tập yêu cầu.",
    },
  }
);

export const PUT = apiRoute<RouteCtx>(
  async (req, ctx) => {
    await assertSellerSession();
    const { id } = await ctx.params;
    const collectionId = assertValidId(id, "INVALID_COLLECTION_ID");

    const raw = await readJson<unknown>(req);
    const parsed = parseUpdateCollectionBffBody(raw);
    if (!parsed.ok) {
      throw new GatewayError("invalid", parsed.code, "", "", {
        safeMessage: parsed.message,
        safeMessageSpecific: true,
      });
    }

    const data = await gw<GatewayCollectionMutationResponse>(
      `/api/v1/seller/collections/${encodeURIComponent(collectionId)}`,
      {
        method: "PUT",
        body: parsed.data,
      }
    );
    return Response.json(data, { headers: { "Cache-Control": "no-store" } });
  },
  {
    messages: {
      INVALID_COLLECTION_ID: "Mã bộ sưu tập không hợp lệ.",
      INVALID_COLLECTION: "Thông tin cập nhật bộ sưu tập chưa hợp lệ.",
      INVALID_SMART_RULES: "Điều kiện bộ sưu tập tự động chưa hợp lệ.",
      NOT_FOUND: "Không tìm thấy bộ sưu tập cần cập nhật.",
    },
  }
);

export const DELETE = apiRoute<RouteCtx>(
  async (_req, ctx) => {
    await assertSellerSession();
    const { id } = await ctx.params;
    const collectionId = assertValidId(id, "INVALID_COLLECTION_ID");

    const data = await gw<GatewayDeleteCollectionResponse>(
      `/api/v1/seller/collections/${encodeURIComponent(collectionId)}`,
      { method: "DELETE" }
    );
    return Response.json(data, { headers: { "Cache-Control": "no-store" } });
  },
  {
    messages: {
      INVALID_COLLECTION_ID: "Mã bộ sưu tập không hợp lệ.",
      NOT_FOUND: "Không tìm thấy bộ sưu tập cần xóa.",
    },
  }
);
