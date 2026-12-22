import { gwRaw } from "@/lib/server/gateway";
import { applyProxySecurityHeaders } from "@/lib/server/proxy-security";

export const ORDER_INVOICE_MESSAGES = {
  not_found: "Không tìm thấy đơn hàng này.",
  forbidden: "Bạn không có quyền xem hóa đơn của đơn hàng này.",
  INVOICE_NOT_AVAILABLE: "Đơn hàng đã hủy trước khi thanh toán nên không có hóa đơn.",
};

async function proxyPdf(path: string, body?: unknown): Promise<Response> {
  const upstream = await gwRaw(path, {
    method: body === undefined ? "GET" : "POST",
    body,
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

/** Streams the invoice PDF from the gateway, which authorises the buyer or the owning seller. */
export function proxyOrderInvoice(orderId: string): Promise<Response> {
  return proxyPdf(`/api/v1/orders/${encodeURIComponent(orderId)}/invoice`);
}

/** One PDF with the invoices of several orders of the caller's shop. */
export function proxySellerOrderInvoices(orderIds: string[]): Promise<Response> {
  return proxyPdf("/api/v1/seller/orders/invoices", { order_ids: orderIds });
}
