/**
 * Pure option-axis availability, selection transition, and stock display helpers for storefront PDP.
 * Kept React-free so Node unit tests can exercise sparse-axis and out-of-stock combinations directly.
 */
import { formatInt } from "../../lib/format.ts";

export interface PdpOptionSkuLike {
  sku: { stock: number };
  optionMap: Readonly<Record<string, string>>;
  image?: string;
}

export interface PdpOptionGroupLike {
  key: string;
  label?: string;
  isColorSwatch?: boolean;
  values: ReadonlyArray<{ value: string; image?: string }>;
}

export interface PdpClearedOptionNotice {
  groupKey: string;
  message: string;
}

function matchesOptions(
  meta: PdpOptionSkuLike,
  groups: ReadonlyArray<Pick<PdpOptionGroupLike, "key">>,
  options: Readonly<Record<string, string>>,
  exact: boolean
): boolean {
  return groups.every((g) => {
    const chosen = (options[g.key] ?? "").trim();
    return exact
      ? (meta.optionMap[g.key] ?? "") === chosen
      : !chosen || meta.optionMap[g.key] === chosen;
  });
}

export function isPdpOptionValueAvailable(input: {
  group: PdpOptionGroupLike;
  groupIdx: number;
  value: string;
  optionGroups: ReadonlyArray<PdpOptionGroupLike>;
  skuMetaList: ReadonlyArray<PdpOptionSkuLike>;
  effectiveSelectedOptions: Readonly<Record<string, string>>;
}): boolean {
  const { group, groupIdx, value, optionGroups, skuMetaList, effectiveSelectedOptions } = input;
  if (groupIdx === 0 && (group.isColorSwatch || optionGroups.length > 1)) return true;
  const priorGroups = optionGroups.slice(0, groupIdx);
  return skuMetaList.some(
    (m) =>
      m.sku.stock > 0 &&
      m.optionMap[group.key] === value &&
      matchesOptions(m, priorGroups, effectiveSelectedOptions, false)
  );
}

/**
 * Resolves the active value and per-value availability for a PDP option group.
 * - Never falls back to the first value when the selected SKU does not define this axis.
 * - Never marks an unavailable (disabled) value as selected.
 */
export function resolvePdpOptionGroupSelection(input: {
  group: PdpOptionGroupLike;
  groupIdx: number;
  optionGroups: ReadonlyArray<PdpOptionGroupLike>;
  skuMetaList: ReadonlyArray<PdpOptionSkuLike>;
  effectiveSelectedOptions: Readonly<Record<string, string>>;
}): {
  selectedValue: string;
  availabilityByValue: Record<string, boolean>;
} {
  const { group, groupIdx, optionGroups, skuMetaList, effectiveSelectedOptions } = input;
  const availabilityByValue: Record<string, boolean> = {};
  for (const opt of group.values) {
    availabilityByValue[opt.value] = isPdpOptionValueAvailable({
      group,
      groupIdx,
      value: opt.value,
      optionGroups,
      skuMetaList,
      effectiveSelectedOptions,
    });
  }
  const rawSelected = effectiveSelectedOptions[group.key] ?? "";
  const selectedValue = rawSelected && availabilityByValue[rawSelected] === true ? rawSelected : "";
  return { selectedValue, availabilityByValue };
}

export function selectPdpOptionValue<T extends PdpOptionSkuLike>(input: {
  groupKey: string;
  value: string;
  valueImage?: string;
  optionGroups: ReadonlyArray<PdpOptionGroupLike>;
  skuMetaList: ReadonlyArray<T>;
  currentOptions: Readonly<Record<string, string>>;
}): {
  selectedSkuMeta: T | undefined;
  selectedOptions: Record<string, string>;
  notice: PdpClearedOptionNotice | null;
  image?: string;
} {
  const { groupKey, value, valueImage, optionGroups, skuMetaList, currentOptions } = input;
  const pick = (raw: Readonly<Record<string, string>>) => {
    const out: Record<string, string> = {};
    for (const g of optionGroups) {
      const v = (raw[g.key] ?? "").trim();
      if (v) out[g.key] = v;
    }
    return out;
  };
  const fromMeta = (meta: T, fallbackImg?: string) => ({
    selectedSkuMeta: meta,
    selectedOptions: pick(meta.optionMap),
    notice: null as PdpClearedOptionNotice | null,
    image: meta.image || fallbackImg,
  });

  const candidate = { ...pick(currentOptions), [groupKey]: value };
  const exactInStock = skuMetaList.find(
    (m) => m.sku.stock > 0 && matchesOptions(m, optionGroups, candidate, true)
  );
  if (exactInStock) return fromMeta(exactInStock, valueImage);

  const inStockWithNew = skuMetaList.filter(
    (m) => m.sku.stock > 0 && m.optionMap[groupKey] === value
  );
  if (inStockWithNew.length > 0) {
    const kept: Record<string, string> = { [groupKey]: value };
    const cleared: Array<{ group: PdpOptionGroupLike; previousValue: string }> = [];
    for (const g of optionGroups) {
      if (g.key === groupKey || !candidate[g.key]) continue;
      if (
        inStockWithNew.some((m) =>
          matchesOptions(m, optionGroups, { ...kept, [g.key]: candidate[g.key] }, false)
        )
      ) {
        kept[g.key] = candidate[g.key];
      } else {
        cleared.push({ group: g, previousValue: candidate[g.key] });
      }
    }

    const image = valueImage || inStockWithNew.find((m) => m.image)?.image;
    const exactKept = inStockWithNew.find((m) => matchesOptions(m, optionGroups, kept, true));
    if (exactKept) return fromMeta(exactKept, image);

    const target = cleared.find((c) =>
      inStockWithNew.some(
        (m) =>
          matchesOptions(m, optionGroups, kept, false) &&
          Boolean((m.optionMap[c.group.key] ?? "").trim())
      )
    );
    const label = target
      ? (target.group.label ?? target.group.key).trim().toLocaleLowerCase("vi")
      : "";
    return {
      selectedSkuMeta: undefined,
      selectedOptions: kept,
      notice: target
        ? {
            groupKey: target.group.key,
            message: `${value} đã hết ${label} ${target.previousValue}. Bạn chọn ${label} khác.`,
          }
        : null,
      image,
    };
  }

  const fallback =
    skuMetaList.find((m) => matchesOptions(m, optionGroups, candidate, true)) ??
    skuMetaList.find((m) => m.optionMap[groupKey] === value);
  return fallback
    ? fromMeta(fallback, valueImage)
    : { selectedSkuMeta: undefined, selectedOptions: candidate, notice: null, image: valueImage };
}

export function resolveMissingPdpOptionPrompt(input: {
  optionGroups: ReadonlyArray<PdpOptionGroupLike>;
  skuMetaList: ReadonlyArray<PdpOptionSkuLike>;
  selectedOptions: Readonly<Record<string, string>>;
}): string | null {
  const { optionGroups, skuMetaList, selectedOptions } = input;
  const matchingInStock = skuMetaList.filter(
    (m) => m.sku.stock > 0 && matchesOptions(m, optionGroups, selectedOptions, false)
  );
  if (optionGroups.length === 0 || matchingInStock.length === 0) return null;
  const missing = optionGroups.find(
    (g) =>
      !(selectedOptions[g.key] ?? "").trim() &&
      matchingInStock.some((m) => Boolean((m.optionMap[g.key] ?? "").trim()))
  );
  return missing ? `Chọn ${(missing.label ?? missing.key).trim().toLocaleLowerCase("vi")}` : null;
}

export function resolvePdpStockMetricDisplay(
  selectedSku: { stock: number } | null | undefined
): string | null {
  if (!selectedSku) return null;
  const stock = Math.max(0, Math.floor(selectedSku.stock));
  return stock <= 0 ? "Hết hàng" : formatInt(stock);
}
