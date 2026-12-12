import { loadOrderCatalogLookups } from "@/lib/catalog";
import type { GatewayReturnRequest } from "@/lib/gateway-types";
import { GatewayError } from "@/lib/server/errors";
import { gw } from "@/lib/server/gateway";
import { apiRoute, readJson } from "@/lib/server/http";
import { assertSession } from "@/lib/server/session";
import { requireRequestSite } from "@/lib/server/sites";
import { assertInStorefront } from "@/lib/server/storefront";
import { assertBuyerOrderOwnership } from "@/features/account/orders.server";
import { validateEvidenceUrls } from "@/features/account/orderMeta";
import {
  EVIDENCE_MAX_COUNT,
  EXCHANGE_OUT_OF_STOCK_MESSAGE,
  validateEvidenceKeys,
  validateReturnTypeAndExchange,
} from "@/features/account/orderReturnExchangeB09";
import {
  buildMapGatewayOrderOptions,
  mapGatewayOrder,
  type GwOrder,
} from "@/features/account/orderView";

type Params = { params: Promise<{ id: string }> };

async function readOrderReturn(cleanId: string): Promise<GatewayReturnRequest | null> {
  try {
    const res = await gw<{ return_request?: GatewayReturnRequest | null }>(
      `/api/v1/orders/${encodeURIComponent(cleanId)}/return`
    );
    return res?.return_request ?? null;
  } catch (err) {
    if (err instanceof GatewayError && err.kind === "not_found") {
      return null;
    }
    throw err;
  }
}

export const GET = apiRoute<Params>(async (req, ctx) => {
  const site = await requireRequestSite(req);
  const session = await assertSession();
  const { id } = await ctx.params;
  const cleanId = id.trim();
  if (!cleanId) throw new GatewayError("not_found");

  const existing = await gw<{ order?: GwOrder | null }>(
    `/api/v1/orders/${encodeURIComponent(cleanId)}`
  );
  const scoped = assertInStorefront(existing.order, site.shopId);
  assertBuyerOrderOwnership(scoped, session);

  const returnRequest = await readOrderReturn(cleanId);
  return Response.json(
    { return_request: returnRequest },
    { headers: { "Cache-Control": "no-store" } }
  );
});

export const POST = apiRoute<Params>(
  async (req, ctx) => {
    const site = await requireRequestSite(req, { fresh: true });
    const session = await assertSession();
    const { id } = await ctx.params;
    const cleanId = id.trim();
    if (!cleanId) throw new GatewayError("not_found");

    const body = await readJson<{
      reason?: unknown;
      return_type?: unknown;
      returnType?: unknown;
      exchange_sku_id?: unknown;
      exchangeSkuId?: unknown;
      evidenceUrls?: unknown;
      evidence_urls?: unknown;
      evidenceKeys?: unknown;
      evidence_keys?: unknown;
    }>(req);
    const reason = typeof body?.reason === "string" ? body.reason.trim() : "";
    if (reason.length < 5) {
      throw new GatewayError("invalid", "INVALID_REASON");
    }
    const typeCheck = validateReturnTypeAndExchange(
      body?.return_type ?? body?.returnType,
      body?.exchange_sku_id ?? body?.exchangeSkuId
    );
    if (!typeCheck.ok) {
      throw new GatewayError("invalid", typeCheck.code);
    }
    const rawUrls = Array.isArray(body?.evidence_urls)
      ? body.evidence_urls
      : Array.isArray(body?.evidenceUrls)
        ? body.evidenceUrls
        : [];
    const strUrls = rawUrls.filter((u): u is string => typeof u === "string");
    const urlCheck = validateEvidenceUrls(strUrls);
    if (!urlCheck.ok) {
      throw new GatewayError("invalid", "INVALID_EVIDENCE_URLS");
    }
    const rawKeys = Array.isArray(body?.evidence_keys)
      ? body.evidence_keys
      : Array.isArray(body?.evidenceKeys)
        ? body.evidenceKeys
        : [];
    const keyCheck = validateEvidenceKeys(rawKeys, cleanId);
    if (!keyCheck.ok || keyCheck.keys.length + urlCheck.urls.length > EVIDENCE_MAX_COUNT) {
      throw new GatewayError("invalid", "INVALID_EVIDENCE_KEYS");
    }

    const existing = await gw<{ order?: GwOrder | null }>(
      `/api/v1/orders/${encodeURIComponent(cleanId)}`
    );
    const scoped = assertInStorefront(existing.order, site.shopId);
    assertBuyerOrderOwnership(scoped, session);

    let res: {
      order: GwOrder;
      return_request_id: string;
      return_request?: GatewayReturnRequest | null;
    };
    try {
      res = await gw<{
        order: GwOrder;
        return_request_id: string;
        return_request?: GatewayReturnRequest | null;
      }>(`/api/v1/orders/${encodeURIComponent(cleanId)}/return`, {
        method: "POST",
        body: {
          reason: reason.slice(0, 500),
          return_type: typeCheck.returnType,
          ...(typeCheck.exchangeSkuId ? { exchange_sku_id: typeCheck.exchangeSkuId } : {}),
          evidence_urls: urlCheck.urls,
          evidence_keys: keyCheck.keys,
        },
      });
    } catch (err) {
      if (
        err instanceof GatewayError &&
        (err.code === "EXCHANGE_OUT_OF_STOCK" ||
          err.detail.toUpperCase().includes("EXCHANGE_OUT_OF_STOCK") ||
          (typeCheck.returnType === "EXCHANGE" && err.code === "INSUFFICIENT_STOCK"))
      ) {
        return Response.json(
          { error: { code: "EXCHANGE_OUT_OF_STOCK", message: EXCHANGE_OUT_OF_STOCK_MESSAGE } },
          { status: 409, headers: { "Cache-Control": "no-store" } }
        );
      }
      throw err;
    }
    const [catalog, returnRequest] = await Promise.all([
      loadOrderCatalogLookups([res.order], site.shopId),
      res.return_request
        ? Promise.resolve(res.return_request)
        : readOrderReturn(cleanId).catch(() => null),
    ]);

    const orderOptions = buildMapGatewayOrderOptions(returnRequest);
    if (!orderOptions.returnType) {
      orderOptions.returnType = typeCheck.returnType;
    }

    return Response.json(
      {
        order: mapGatewayOrder(res.order, catalog.lookups, orderOptions),
        return_request_id: res.return_request_id,
        returnRequestId: res.return_request_id,
        return_request: returnRequest,
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  },
  {
    messages: {
      INVALID_REASON: "Vui lòng nhập lý do trả hàng/hoàn tiền rõ ràng (tối thiểu 5 ký tự).",
      INVALID_RETURN_TYPE:
        "Hình thức xử lý không hợp lệ. Vui lòng chọn Trả hàng hoàn tiền hoặc Đổi hàng.",
      MISSING_EXCHANGE_SKU: "Vui lòng chọn phân loại sản phẩm thay thế để đổi hàng.",
      INVALID_EVIDENCE_URLS:
        "Tối đa 5 liên kết bằng chứng hợp lệ (bắt đầu bằng http:// hoặc https://, tối đa 500 ký tự).",
      INVALID_EVIDENCE_KEYS:
        "Ảnh bằng chứng không hợp lệ hoặc vượt quá giới hạn 5 ảnh cho đơn hàng này.",
      EXCHANGE_OUT_OF_STOCK: EXCHANGE_OUT_OF_STOCK_MESSAGE,
      not_found: "Không tìm thấy đơn hàng này.",
      forbidden: "Bạn không có quyền gửi yêu cầu trả hàng/hoàn tiền cho đơn hàng này.",
    },
  }
);
