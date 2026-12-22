import React from "react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { GatewayError, SAFE_MESSAGES } from "@/lib/server/errors";
import { gw } from "@/lib/server/gateway";
import { ADMIN_ROLES, requireSession } from "@/lib/server/session";
import { belongsToStorefront } from "@/lib/server/storefront";
import { buildSiteMetadata } from "@/lib/site/seo";
import type { GwPayment } from "@/features/commerce/types";
import { orderHasFlashSaleItem, type GwOrder } from "@/features/account/orderView";
import { isSyntheticPaymentOrderId } from "@/features/checkout/helpers";
import { loadSiteContext } from "@/features/site/siteContext.server";
import { PaymentWaitingClient } from "./PaymentWaitingClient";

export const dynamic = "force-dynamic";

interface PageProps {
  params: Promise<{ host: string; id: string }>;
  searchParams: Promise<{ order?: string }>;
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { host, id } = await params;
  const ctx = await loadSiteContext(host);
  if (!ctx) {
    return {
      title: "Không tìm thấy cửa hàng",
      robots: { index: false, follow: false },
    };
  }
  return buildSiteMetadata({
    config: ctx.templateConfig,
    pageTitle: "Chờ thanh toán",
    siteOrigin: ctx.siteOrigin,
    pathname: `/checkout/pending/${encodeURIComponent(id)}`,
  });
}

export default async function SitePaymentWaitingPage({ params, searchParams }: PageProps) {
  const [{ host, id }, { order }] = await Promise.all([params, searchParams]);
  const ctx = await loadSiteContext(host);
  if (!ctx) notFound();

  const session = await requireSession(`/checkout/pending/${encodeURIComponent(id)}`);
  const shopId = ctx.payload.site.shop_id;

  let initialPayment: GwPayment | null = null;
  let initialHasFlashSaleItem = false;
  let fallbackOrderCode = "";
  let initialError: string | null = null;

  try {
    const res = await gw<{ payment: GwPayment }>(`/api/v1/payments/${encodeURIComponent(id)}`);
    const payment = res.payment ?? null;
    if (!payment || !belongsToStorefront(payment, shopId)) {
      notFound();
    }
    if (
      payment.user_id &&
      payment.user_id !== session.user.id &&
      !ADMIN_ROLES.includes(session.user.role)
    ) {
      notFound();
    }
    initialPayment = payment;

    const candidateOrderIds = Array.from(
      new Set(
        [
          ...(payment.shop_allocations?.map((a) => a.order_id) ?? []),
          payment.order_id,
          order ?? "",
        ].filter((oid): oid is string =>
          Boolean(oid && oid.trim() && !isSyntheticPaymentOrderId(oid))
        )
      )
    );
    const payStatus = (payment.status ?? "").toUpperCase();
    const needsOrderDetails =
      payStatus === "PENDING" ||
      payStatus === "FAILED" ||
      isSyntheticPaymentOrderId(payment.order_id) ||
      isSyntheticPaymentOrderId(payment.order_group_id);
    if (needsOrderDetails && candidateOrderIds.length > 0) {
      const orderResults = await Promise.all(
        candidateOrderIds.map((oid) =>
          gw<{ order?: GwOrder | null }>(`/api/v1/orders/${encodeURIComponent(oid)}`).catch(
            () => null
          )
        )
      );
      initialHasFlashSaleItem = orderResults.some((r) => orderHasFlashSaleItem(r?.order));
      fallbackOrderCode =
        orderResults
          .find((r) => Boolean(r?.order?.order_code?.trim()))
          ?.order?.order_code?.trim() ?? "";
    }
  } catch (err) {
    if (err instanceof GatewayError) {
      if (err.kind === "not_found" || err.kind === "forbidden") {
        notFound();
      }
      initialError = (err.safeMessageSpecific && err.safeMessage) || SAFE_MESSAGES[err.kind];
    } else {
      initialError = SAFE_MESSAGES.unavailable;
    }
  }

  return (
    <PaymentWaitingClient
      brandName={ctx.brandName}
      paymentId={id}
      initialPayment={initialPayment}
      initialHasFlashSaleItem={initialHasFlashSaleItem}
      fallbackOrderId={order ?? ""}
      fallbackOrderCode={fallbackOrderCode}
      initialError={initialError}
    />
  );
}
