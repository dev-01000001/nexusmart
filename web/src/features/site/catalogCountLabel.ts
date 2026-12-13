import { formatInt } from "../../lib/format.ts";

export function catalogCountLabel(
  products: readonly { skus: readonly unknown[] }[],
  productTotal: number | null | undefined
): string | null {
  if (typeof productTotal !== "number" || !Number.isInteger(productTotal) || productTotal < 0) {
    return null;
  }
  if (products.length >= productTotal) {
    const totalSkus = products.reduce((sum, p) => sum + p.skus.length, 0);
    return `${formatInt(productTotal)} sản phẩm · ${formatInt(totalSkus)} SKU`;
  }
  return `${formatInt(productTotal)} sản phẩm`;
}
