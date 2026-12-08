// Canonical price-range filter presets shared between storefront `/products` and `/search`.
// Zero React/Next imports so Node `--test` imports cleanly.

export interface StorefrontPricePreset {
  id: string;
  label: string;
  minPrice?: number;
  maxPrice?: number;
}

export const STOREFRONT_PRICE_PRESETS: readonly StorefrontPricePreset[] = [
  { id: "under-200k", label: "Dưới 200.000₫", maxPrice: 200_000 },
  { id: "200k-500k", label: "200.000₫ – 500.000₫", minPrice: 200_000, maxPrice: 500_000 },
  { id: "500k-1m", label: "500.000₫ – 1.000.000₫", minPrice: 500_000, maxPrice: 1_000_000 },
  { id: "over-1m", label: "Trên 1.000.000₫", minPrice: 1_000_000 },
];
