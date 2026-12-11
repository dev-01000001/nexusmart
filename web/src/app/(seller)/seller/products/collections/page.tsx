import React from "react";
import type { Metadata } from "next";
import { loadSellerCollectionsPage } from "@/lib/server/collections";
import { SellerCollectionsClient } from "@/features/seller/collections/SellerCollectionsClient";
import { MAX_COLLECTIONS_PER_SHOP } from "@/features/seller/collections/collectionUtils";
import { SellerSuspense } from "@/features/seller/SellerStateGuard";
import { requireSellerPage } from "@/features/seller/sellerServer";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Bộ sưu tập",
};

export default async function SellerCollectionsPage() {
  await requireSellerPage();

  const res = await loadSellerCollectionsPage({
    page: 1,
    pageSize: MAX_COLLECTIONS_PER_SHOP,
  });

  return (
    <SellerSuspense>
      <SellerCollectionsClient
        initialCollections={res.data?.items ?? []}
        initialTotal={res.data?.total ?? 0}
        loadError={res.error}
      />
    </SellerSuspense>
  );
}
