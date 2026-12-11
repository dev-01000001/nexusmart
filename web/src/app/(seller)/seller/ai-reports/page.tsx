import React from "react";
import type { Metadata } from "next";
import { SellerSuspense } from "@/features/seller/SellerStateGuard";
import { requireSellerPage } from "@/features/seller/sellerServer";
import { SellerAiReportClient } from "./SellerAiReportClient";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Báo cáo AI",
};

export default async function SellerAiReportPage() {
  const session = await requireSellerPage();

  return (
    <SellerSuspense>
      <SellerAiReportClient hasShop={Boolean(session.user.shopId)} />
    </SellerSuspense>
  );
}
