// Server-only collection loader stubs for Wave 2 (W2-0b).
// W2-B replaces these stubs with real Gateway calls without touching shared page/editor wiring.
import type { Product } from "@/data/products";
import type { GatewayCollection } from "@/lib/gateway-types";

export async function loadSellerCollectionsServer(): Promise<GatewayCollection[]> {
  return [];
}

export async function loadPublicCollectionsServer(shopId: string): Promise<GatewayCollection[]> {
  void shopId;
  return [];
}

export async function loadPublicCollectionProductsBySlug(
  shopId: string,
  slugs: readonly string[]
): Promise<Record<string, Product[]>> {
  void shopId;
  void slugs;
  return {};
}
