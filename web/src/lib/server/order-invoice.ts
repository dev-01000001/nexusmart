import { gwRaw } from "@/lib/server/gateway";
import { applyProxySecurityHeaders } from "@/lib/server/proxy-security";

export const ORDER_INVOICE_MESSAGES = {
  not_found: "Không tìm thấy đơn hàng này.",
  forbidden: "Bạn không có quyền xem hóa đơn của đơn hàng này.",
  INVOICE_NOT_AVAILABLE: "Đơn hàng đã hủy trước khi thanh toán nên không có hóa đơn.",
};

/** Streams the invoice PDF from the gateway, which authorises the buyer or the owning seller. */
export async function proxyOrderInvoice(orderId: string): Promise<Response> {
  const upstream = await gwRaw(`/api/v1/orders/${encodeURIComponent(orderId)}/invoice`, {
    accept: "application/pdf, application/json",
  });
  const contentType = "application/pdf";
  const headers = new Headers({
    "Content-Type": contentType,
    "Content-Disposition": upstream.headers.get("content-disposition") ?? "attachment",
    "Cache-Control": "private, no-store",
  });
  applyProxySecurityHeaders(headers, upstream.headers, contentType);
  return new Response(upstream.body, { headers });
}
