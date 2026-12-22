import React from "react";
import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { GatewayError, SAFE_MESSAGES } from "@/lib/server/errors";
import { loginPath, requireSession } from "@/lib/server/session";
import { loadPublicSitePageBundle } from "@/lib/server/sites";
import { buildSiteMetadata } from "@/lib/site/seo";
import { fetchBuyerOrder, fetchOrderExchangeProducts } from "@/features/account/orders.server";
import { OrderDetailClientView } from "@/features/account/OrderDetailClientView";
import {
  buildOrderDetailNextPath,
  isReorderActionParam,
} from "@/features/account/orderReorderHelpers";
import { buildExchangeSkuOptionsForOrder } from "@/features/account/orderReturnExchangeB09";
import { classifyOrderDetailErrorKind } from "@/features/site/deletedTargetCopy";
import { loadShopSkuAttributesMap, loadSiteContext } from "@/features/site/siteContext.server";

export const dynamic = "force-dynamic";

interface PageProps {
  params: Promise<{ host: string; id: string }>;
  searchParams: Promise<{ action?: string | string[] }>;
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
    pageTitle: "Chi tiết đơn hàng",
    siteOrigin: ctx.siteOrigin,
    pathname: `/orders/${encodeURIComponent(id)}`,
  });
}

export default async function SiteOrderDetailPage({ params, searchParams }: PageProps) {
  const [{ host, id }, sp] = await Promise.all([params, searchParams]);
  const autoReorder = isReorderActionParam(sp.action);
  const nextPath = buildOrderDetailNextPath(id, autoReorder);
  const decodedHost = decodeURIComponent(host);
  const [ctx, bundle] = await Promise.all([
    loadSiteContext(host),
    loadPublicSitePageBundle(decodedHost),
  ]);
  if (!bundle) notFound();

  const session = await requireSession(nextPath);
  const brandName = bundle.payload.config.theme.brand_name?.trim() || bundle.payload.shop.name;
  const shopId = bundle.payload.site.shop_id;
  const chatEnabled = ctx ? ctx.templateConfig.layout.slots?.chat !== false : true;

  try {
    const skuAttributesById = await loadShopSkuAttributesMap(shopId);
    const res = await fetchBuyerOrder(id, session, shopId, {
      siteProducts: bundle.products,
      siteShop: bundle.shopProfile,
      skuAttributesById,
    });
    const exchangeProducts = await fetchOrderExchangeProducts(
      res.order.items.map((item) => item.productId),
      shopId
    );
    const exchangeOptions = buildExchangeSkuOptionsForOrder(res.order, exchangeProducts);
    return (
      <OrderDetailClientView
        brandName={brandName}
        orderId={id}
        initialOrder={res.order}
        suggestedProducts={res.suggestedProducts}
        initialShipment={res.shipment}
        initialShipmentEvents={res.shipmentEvents}
        pendingRedelivery={res.pendingRedelivery}
        initialReturnShipment={res.returnShipment}
        initialReturnRequest={res.returnRequest}
        initialRefunds={res.refunds}
        initialReviews={res.reviews}
        initialAddresses={res.addresses}
        exchangeOptions={exchangeOptions}
        chatEnabled={chatEnabled}
        autoReorder={autoReorder}
      />
    );
  } catch (err) {
    if (err instanceof GatewayError) {
      const outcome = classifyOrderDetailErrorKind(err.kind);
      if (outcome === "redirect_login") {
        redirect(loginPath(nextPath));
      }
      if (outcome === "not_found") {
        notFound();
      }
      return (
        <OrderDetailClientView
          brandName={brandName}
          orderId={id}
          initialOrder={null}
          suggestedProducts={bundle.products.slice(0, 4)}
          initialError={SAFE_MESSAGES[err.kind]}
        />
      );
    }
    return (
      <OrderDetailClientView
        brandName={brandName}
        orderId={id}
        initialOrder={null}
        suggestedProducts={bundle.products.slice(0, 4)}
        initialError={SAFE_MESSAGES.unavailable}
      />
    );
  }
}
