import React from "react";
import type { Metadata } from "next";
import {
  loadSellerAddresses,
  loadSellerShippingSettings,
  loadSellerShop,
  loadSellerViolations,
  requireSellerPage,
} from "@/features/seller/sellerServer";
import { loadSellerSiteSummaryServer } from "@/features/seller/site/siteServer";
import SellerProfileClient from "./SellerProfileClient";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Cài đặt cửa hàng",
};

export default async function SellerProfileOpsPage() {
  const session = await requireSellerPage();

  const [shopRes, addressesRes, shippingSettingsRes, siteSummary, violationsRes] =
    await Promise.all([
      loadSellerShop(),
      loadSellerAddresses(),
      loadSellerShippingSettings(),
      loadSellerSiteSummaryServer(),
      loadSellerViolations(1, 20),
    ]);

  return (
    <SellerProfileClient
      initialUser={session.user}
      shop={shopRes.data}
      shopError={shopRes.error}
      addresses={addressesRes.data ?? []}
      addressesError={addressesRes.error}
      initialShippingSettings={shippingSettingsRes.data}
      shippingSettingsError={shippingSettingsRes.error}
      site={siteSummary}
      initialViolations={violationsRes.data}
      violationsError={violationsRes.error}
    />
  );
}
