import React from "react";
import type { Metadata } from "next";
import { SellerSuspense } from "@/features/seller/SellerStateGuard";
import { SellerReturnsClient } from "@/features/seller/SellerReturnsClient";
import { loadSellerReturns, requireSellerPage } from "@/features/seller/sellerServer";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Trả hàng/Hoàn tiền",
};

export default async function SellerReturnsPage() {
  const session = await requireSellerPage();

  if (!session.user.shopId) {
    return (
      <SellerSuspense>
        <SellerReturnsClient
          initialReturns={[]}
          loadError="Tài khoản người bán chưa có cửa hàng hoạt động."
        />
      </SellerSuspense>
    );
  }

  const res = await loadSellerReturns(undefined, 1, 100);

  return (
    <SellerSuspense>
      <SellerReturnsClient initialReturns={res.data?.items ?? []} loadError={res.error} />
    </SellerSuspense>
  );
}
