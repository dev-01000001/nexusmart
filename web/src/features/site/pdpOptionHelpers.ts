/**
 * Pure option-axis availability and selection helpers for storefront PDP.
 * Kept React-free so Node unit tests can exercise sparse-axis SKU combinations directly.
 */

export interface PdpOptionSkuLike {
  sku: { stock: number };
  optionMap: Readonly<Record<string, string>>;
}

export interface PdpOptionGroupLike {
  key: string;
  isColorSwatch?: boolean;
  values: ReadonlyArray<{ value: string }>;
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
  if (groupIdx === 0 && (group.isColorSwatch || optionGroups.length > 1)) {
    return true;
  }
  return skuMetaList.some(
    (m) =>
      m.sku.stock > 0 &&
      m.optionMap[group.key] === value &&
      optionGroups
        .slice(0, groupIdx)
        .every((prev) => m.optionMap[prev.key] === effectiveSelectedOptions[prev.key])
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
