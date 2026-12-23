import React from "react";
import type { Metadata } from "next";
import { randomUUID } from "node:crypto";
import { notFound } from "next/navigation";
import { GatewayError, SAFE_MESSAGES } from "@/lib/server/errors";
import { gw } from "@/lib/server/gateway";
import { getSession } from "@/lib/server/session";
import { loadPublicSitePageBundle, loadShopLiveFlashSales } from "@/lib/server/sites";
import { STOREFRONT_CHANNEL } from "@/lib/server/storefront";
import { buildSiteMetadata } from "@/lib/site/seo";
import type {
  GatewayActiveShopDiscount,
  GatewayFlashSale,
  GatewayPaymentMethodConfig,
} from "@/lib/gateway-types";
import type { GwAddress, GwVoucher } from "@/features/commerce/types";
import { loadShopSkuAttributesMap, loadSiteContext } from "@/features/site/siteContext.server";
import { CheckoutClient } from "./CheckoutClient";

export const dynamic = "force-dynamic";

interface PageProps {
  params: Promise<{ host: string }>;
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { host } = await params;
  const ctx = await loadSiteContext(host);
  if (!ctx) {
    return {
      title: "Không tìm thấy cửa hàng",
      robots: { index: false, follow: false },
    };
  }
  return buildSiteMetadata({
    config: ctx.templateConfig,
    pageTitle: "Thanh toán",
    description: `Thanh toán đơn hàng COD, VietQR hoặc ví ZaloPay tại ${ctx.brandName}.`,
    siteOrigin: ctx.siteOrigin,
    pathname: "/checkout",
  });
}

export default async function SiteCheckoutPage({ params }: PageProps) {
  const { host } = await params;
  const decodedHost = decodeURIComponent(host);
  const [ctx, bundle] = await Promise.all([
    loadSiteContext(host),
    loadPublicSitePageBundle(decodedHost),
  ]);
  if (!ctx || !bundle) notFound();

  const initialIdempotencyKey = randomUUID();
  const shopId = bundle.payload.site.shop_id;
  const brandName = bundle.payload.config.theme.brand_name?.trim() || bundle.payload.shop.name;

  let session = null;
  let initialError: string | null = null;
  try {
    session = await getSession();
  } catch (err) {
    initialError =
      err instanceof GatewayError ? SAFE_MESSAGES[err.kind] : SAFE_MESSAGES.unavailable;
  }

  let initialAddresses: GwAddress[] = [];
  let initialVouchers: GwVoucher[] = [];
  let initialPaymentMethods: GatewayPaymentMethodConfig[] = [];
  let initialShopDiscounts: GatewayActiveShopDiscount[] = [];
  let initialFlashSales: GatewayFlashSale[] = [];

  const [pmRes, sdRes, fsRes, skuAttrsRes, vatRes] = await Promise.allSettled([
    gw<{ methods?: GatewayPaymentMethodConfig[] }>("/api/v1/payment-methods", {
      auth: "none",
      query: { shop_id: shopId },
    }),
    gw<{ discounts?: GatewayActiveShopDiscount[] }>("/api/v1/shop-discounts/active", {
      auth: "none",
      query: { shop_id: shopId },
    }),
    loadShopLiveFlashSales(shopId, { auth: "user" }),
    loadShopSkuAttributesMap(shopId),
    gw<{ vat_bps?: number }>("/api/v1/vat-rate", { auth: "none" }),
  ]);
  // Display only: without a rate the VAT line is hidden and checkout still works.
  const vatBps = vatRes.status === "fulfilled" ? (vatRes.value.vat_bps ?? 0) : 0;
  const skuAttributesById = skuAttrsRes.status === "fulfilled" ? skuAttrsRes.value : {};
  if (pmRes.status === "fulfilled" && Array.isArray(pmRes.value.methods)) {
    initialPaymentMethods = pmRes.value.methods;
  }
  if (sdRes.status === "fulfilled" && Array.isArray(sdRes.value.discounts)) {
    initialShopDiscounts = sdRes.value.discounts;
  }
  if (fsRes.status === "fulfilled" && fsRes.value.ok) {
    initialFlashSales = fsRes.value.sales;
  }

  if (session) {
    const [addrRes, vRes] = await Promise.allSettled([
      gw<{ addresses: GwAddress[] }>("/api/v1/users/me/addresses"),
      gw<{ vouchers: GwVoucher[] }>("/api/v1/vouchers", {
        query: {
          shop_id: shopId,
          scope: "SHOP",
          sales_channel: STOREFRONT_CHANNEL,
          storefront_shop_id: shopId,
        },
      }),
    ]);
    if (addrRes.status === "fulfilled") initialAddresses = addrRes.value.addresses ?? [];
    if (vRes.status === "fulfilled") {
      initialVouchers = (vRes.value.vouchers ?? []).filter(
        (v) => v.scope.toUpperCase() === "SHOP" && v.shop_id === shopId && v.is_active
      );
    }
  }

  const catalogShops = bundle.shopProfile ? [bundle.shopProfile] : [];

  return (
    <CheckoutClient
      brandName={brandName}
      initialIdempotencyKey={initialIdempotencyKey}
      catalogProducts={bundle.products}
      catalogShops={catalogShops}
      skuAttributesById={skuAttributesById}
      initialAddresses={initialAddresses}
      initialVouchers={initialVouchers}
      initialPaymentMethods={initialPaymentMethods}
      vatBps={vatBps}
      initialShopDiscounts={initialShopDiscounts}
      initialFlashSales={initialFlashSales}
      shopVacation={ctx.vacation}
      initialError={initialError}
      serverNowMs={Date.now()}
    />
  );
}
