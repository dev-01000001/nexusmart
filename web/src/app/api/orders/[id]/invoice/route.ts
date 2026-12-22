import { assertBuyerOrderOwnership } from "@/features/account/orders.server";
import type { GwOrder } from "@/features/account/orderView";
import { GatewayError } from "@/lib/server/errors";
import { gw } from "@/lib/server/gateway";
import { apiRoute } from "@/lib/server/http";
import { ORDER_INVOICE_MESSAGES, proxyOrderInvoice } from "@/lib/server/order-invoice";
import { assertSession } from "@/lib/server/session";
import { requireRequestSite } from "@/lib/server/sites";
import { assertInStorefront } from "@/lib/server/storefront";

type Params = { params: Promise<{ id: string }> };

export const GET = apiRoute<Params>(
  async (req, ctx) => {
    const site = await requireRequestSite(req);
    const session = await assertSession();
    const cleanId = (await ctx.params).id.trim();
    if (!cleanId) throw new GatewayError("not_found");

    const res = await gw<{ order?: GwOrder | null }>(
      `/api/v1/orders/${encodeURIComponent(cleanId)}`
    );
    assertBuyerOrderOwnership(assertInStorefront(res.order, site.shopId), session);
    return proxyOrderInvoice(cleanId);
  },
  { messages: ORDER_INVOICE_MESSAGES }
);
