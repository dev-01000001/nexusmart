import { formatBpsPercent } from "./format.ts";

export const MAX_VAT_BPS = 2000;

/** VAT already inside a VAT-inclusive total, rounded half up. Same rule as `VATIncluded` in services/order. */
export function vatIncludedVnd(total: number, bps: number): number {
  if (!(total > 0) || !(bps > 0)) return 0;
  const base = 10000 + bps;
  return Math.floor((total * bps + Math.floor(base / 2)) / base);
}

export function vatLabel(bps: number): string {
  return `Đã gồm thuế GTGT (${formatBpsPercent(bps)})`;
}

/** Reads a percentage typed by an admin ("8", "8,5", "8.25") as basis points; null when it is not 0–20%. */
export function parseVatPercentToBps(input: string): number | null {
  const match = /^(\d{1,2})(?:[.,](\d{1,2}))?$/.exec(input.trim());
  if (!match) return null;
  const bps = Number(match[1]) * 100 + Number((match[2] ?? "").padEnd(2, "0"));
  return bps <= MAX_VAT_BPS ? bps : null;
}
