import React from "react";
import type { Metadata } from "next";
import { loadSellerCollectionById } from "@/lib/server/collections";
import { CollectionFormClient } from "@/features/seller/collections/CollectionFormClient";
import { SellerSuspense } from "@/features/seller/SellerStateGuard";
import {
  loadSellerCategories,
  loadSellerProducts,
  requireSellerPage,
} from "@/features/seller/sellerServer";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Chỉnh sửa bộ sưu tập",
};

export default async function SellerEditCollectionPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const session = await requireSellerPage();
  const { id } = await params;

  const [collectionRes, categoriesRes, productsRes] = await Promise.all([
    loadSellerCollectionById(id, session.user.shopId),
    loadSellerCategories(),
    loadSellerProducts(100, 1),
  ]);

  return (
    <SellerSuspense>
      <CollectionFormClient
        mode="edit"
        initialCollection={collectionRes.data?.collection ?? null}
        initialCollectionProducts={collectionRes.data?.products ?? []}
        categories={categoriesRes.data ?? []}
        initialProducts={productsRes.data?.items ?? []}
        loadError={collectionRes.error ?? categoriesRes.error}
      />
    </SellerSuspense>
  );
}
