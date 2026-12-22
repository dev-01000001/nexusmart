import { assertSellerSession, assertValidId } from "@/features/seller/sellerServer";
import { apiRoute } from "@/lib/server/http";
import { ORDER_INVOICE_MESSAGES, proxyOrderInvoice } from "@/lib/server/order-invoice";

type Params = { params: Promise<{ id: string }> };

export const GET = apiRoute<Params>(
  async (_req, ctx) => {
    await assertSellerSession();
    return proxyOrderInvoice(assertValidId((await ctx.params).id, "INVALID_ORDER_ID"));
  },
  { messages: ORDER_INVOICE_MESSAGES }
);
