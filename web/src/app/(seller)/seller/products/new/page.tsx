import React from "react";
import type { Metadata } from "next";
import { SellerSuspense } from "@/features/seller/SellerStateGuard";
import { ProductFormView } from "@/features/seller/ProductFormView";
import { loadSellerCategories, requireSellerPage } from "@/features/seller/sellerServer";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Thêm sản phẩm mới",
};

export default async function SellerNewProductPage() {
  await requireSellerPage();
  const categoriesRes = await loadSellerCategories();
  const defaultSkuStamp = String(Date.now()).slice(-4);

  return (
    <SellerSuspense>
      <ProductFormView
        mode="create"
        categories={categoriesRes.data ?? []}
        loadError={categoriesRes.error}
        defaultSkuStamp={defaultSkuStamp}
      />
    </SellerSuspense>
  );
}
