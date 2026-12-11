import { GatewayError } from "@/lib/server/errors";
import { gw } from "@/lib/server/gateway";
import { apiRoute, readJson } from "@/lib/server/http";
import { assertSellerSession } from "@/features/seller/sellerServer";
import {
  validateBlockBuyerInput,
  type SellerBlockedBuyer,
} from "@/features/seller/sellerChatHelpers";

export const GET = apiRoute(async (req) => {
  await assertSellerSession();
  const sp = req.nextUrl.searchParams;
  const pageRaw = Number(sp.get("page") ?? 1);
  const pageSizeRaw = Number(sp.get("page_size") ?? 20);
  const page = Number.isFinite(pageRaw) && pageRaw >= 1 ? Math.trunc(pageRaw) : 1;
  const pageSize =
    Number.isFinite(pageSizeRaw) && pageSizeRaw >= 1 && pageSizeRaw <= 100
      ? Math.trunc(pageSizeRaw)
      : 20;

  const data = await gw<{
    items?: SellerBlockedBuyer[];
    page?: number;
    page_size?: number;
    total?: number;
  }>("/api/v1/seller/chat/blocked-buyers", {
    query: { page, page_size: pageSize },
  });

  return Response.json(
    {
      items: data.items ?? [],
      page: data.page ?? page,
      page_size: data.page_size ?? pageSize,
      total: data.total ?? data.items?.length ?? 0,
    },
    { headers: { "Cache-Control": "no-store" } }
  );
});

export const POST = apiRoute(
  async (req) => {
    await assertSellerSession();
    const rawBody = await readJson<unknown>(req);
    const validated = validateBlockBuyerInput(rawBody);
    if (!validated.ok) {
      throw new GatewayError("invalid", validated.code, "", "", {
        safeMessage: validated.message,
        safeMessageSpecific: true,
      });
    }

    const data = await gw<{ blocked?: SellerBlockedBuyer; already_blocked?: boolean }>(
      "/api/v1/seller/chat/blocked-buyers",
      {
        method: "POST",
        body: validated.value,
      }
    );

    return Response.json(data, { headers: { "Cache-Control": "no-store" } });
  },
  {
    messages: {
      INVALID_BUYER_ID: "Mã khách hàng không hợp lệ.",
      REASON_TOO_LONG: "Lý do chặn tối đa 300 ký tự.",
    },
  }
);
