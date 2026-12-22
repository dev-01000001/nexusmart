import { assertSellerSession } from "@/features/seller/sellerServer";
import { validateResourceIdList } from "@/features/seller/sellerValidation";
import { GatewayError } from "@/lib/server/errors";
import { apiRoute, readJson } from "@/lib/server/http";
import { proxySellerOrderInvoices } from "@/lib/server/order-invoice";

export const POST = apiRoute(
  async (req) => {
    await assertSellerSession();
    const ids = validateResourceIdList(
      (await readJson<{ order_ids?: unknown }>(req))?.order_ids,
      50
    );
    if (!ids.ok) throw new GatewayError("invalid", ids.code);
    return proxySellerOrderInvoices(ids.ids);
  },
  {
    messages: {
      INVALID_IDS: "Vui lòng chọn ít nhất một đơn hàng hợp lệ để tải hóa đơn.",
      TOO_MANY_IDS: "Chỉ hỗ trợ tải hóa đơn của tối đa 50 đơn hàng mỗi lần.",
      forbidden: "Có đơn hàng không thuộc cửa hàng này.",
      INVOICE_NOT_AVAILABLE:
        "Có đơn hàng đã hủy trước khi thanh toán nên không có hóa đơn. Vui lòng tải lại trang và chọn lại.",
    },
  }
);
