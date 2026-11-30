import React from "react";
import { CollectionFormClient } from "@/features/seller/collections/CollectionFormClient";
import { SellerSuspense } from "@/features/seller/SellerStateGuard";
import {
  loadSellerCategories,
  loadSellerProducts,
  requireSellerPage,
} from "@/features/seller/sellerServer";

export const dynamic = "force-dynamic";

export default async function SellerNewCollectionPage() {
  await requireSellerPage();

  const [categoriesRes, productsRes] = await Promise.all([
    loadSellerCategories(),
    loadSellerProducts(100, 1),
  ]);

  return (
    <SellerSuspense>
      <CollectionFormClient
        mode="create"
        categories={categoriesRes.data ?? []}
        initialProducts={productsRes.data?.items ?? []}
        loadError={categoriesRes.error ?? productsRes.error}
      />
    </SellerSuspense>
  );
}
