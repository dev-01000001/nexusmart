// Pure PDP variant selection & Flash Sale option helpers.
// Zero Next.js or DOM imports so Node runs unit tests directly.
import type { FlashSaleItem } from "../../data/flash-sale.ts";
import {
  getFlashSaleSkuDetail,
  type FlashSaleSkuDetail,
  type SiteFlashSaleItem,
} from "../../lib/catalog-map.ts";
import { isValidLiveFlashSkuOffer } from "../site/homeDiscovery.ts";

export interface PdpSkuMetaLike {
  sku: {
    skuId?: string;
    skuCode: string;
    colorCode: string;
    size: string;
    stock: number;
    price: number;
  };
  optionMap: Record<string, string>;
  image: string;
  label: string;
}

export interface ActivePdpFlashOption<T extends PdpSkuMetaLike = PdpSkuMetaLike> {
  meta: T;
  skuId: string;
  detail: FlashSaleSkuDetail;
}

/** Stable identifier for selecting a specific SKU even when `optionGroups` is empty. */
export function getPdpSkuKey(sku: { skuId?: string; skuCode: string } | null | undefined): string {
  if (!sku) return "";
  return (sku.skuId ?? "").trim() || sku.skuCode.trim();
}

function foldToken(raw: string | null | undefined): string {
  return (raw ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
    .toLowerCase()
    .trim();
}

function matchesColorParam(meta: PdpSkuMetaLike, cleanColor: string): boolean {
  if (!cleanColor) return true;
  if (foldToken(meta.sku.colorCode) === cleanColor) return true;
  for (const [key, value] of Object.entries(meta.optionMap)) {
    const k = key.toLowerCase();
    if (k === "color" || k === "mau" || k === "màu" || k === "màu sắc") {
      if (foldToken(value) === cleanColor) return true;
    }
  }
  return false;
}

function matchesSizeParam(meta: PdpSkuMetaLike, cleanSize: string): boolean {
  if (!cleanSize) return true;
  if (foldToken(meta.sku.size) === cleanSize) return true;
  for (const [key, value] of Object.entries(meta.optionMap)) {
    const k = key.toLowerCase();
    if (k === "size" || k === "co" || k === "cỡ" || k === "kích cỡ") {
      if (foldToken(value) === cleanSize) return true;
    }
  }
  return false;
}

/**
 * Resolves the initial SKU on PDP from URL query params (`?sku=`, `?color=`, `?size=`),
 * falling back to the first in-stock SKU (or first SKU overall) when no param matches.
 */
export function resolveInitialPdpSku<T extends PdpSkuMetaLike>(input: {
  skuMetaList: readonly T[];
  initialSkuId?: string | null;
  initialColor?: string | null;
  initialSize?: string | null;
}): T | undefined {
  const { skuMetaList } = input;
  if (skuMetaList.length === 0) return undefined;

  const cleanSku = (input.initialSkuId ?? "").trim();
  if (cleanSku) {
    const exactId = skuMetaList.find((m) => (m.sku.skuId ?? "").trim() === cleanSku);
    if (exactId) return exactId;
    const lowerSku = cleanSku.toLowerCase();
    const byCode = skuMetaList.find((m) => m.sku.skuCode.trim().toLowerCase() === lowerSku);
    if (byCode) return byCode;
  }

  const cleanColor = foldToken(input.initialColor);
  const cleanSize = foldToken(input.initialSize);
  if (cleanColor || cleanSize) {
    const exactInStock = skuMetaList.find(
      (m) => m.sku.stock > 0 && matchesColorParam(m, cleanColor) && matchesSizeParam(m, cleanSize)
    );
    if (exactInStock) return exactInStock;
    const exactAny = skuMetaList.find(
      (m) => matchesColorParam(m, cleanColor) && matchesSizeParam(m, cleanSize)
    );
    if (exactAny) return exactAny;
  }

  return skuMetaList.find((m) => m.sku.stock > 0) ?? skuMetaList[0];
}

/**
 * Resolves the active SKU on PDP:
 * - When `optionGroups` is empty (e.g. multi-SKU product with no variant attributes), honors
 *   `selectedSkuKey` so `?sku=`, SKU matrix clicks, and Flash Sale switchers work reliably.
 * - When `optionGroups` is non-empty and no option has been chosen yet, falls back to
 *   `selectedSkuKey` (`?sku=`) -> `defaultSkuMeta` -> first SKU.
 * - When at least one option is chosen, returns only an exact match (preferring `selectedSkuKey`
 *   when consistent) and returns `undefined` if the selection is incomplete so cleared axes
 *   (e.g. size after switching color) are never auto-filled.
 */
export function resolveSelectedPdpSku<T extends PdpSkuMetaLike>(input: {
  skuMetaList: readonly T[];
  optionGroups: ReadonlyArray<{ key: string }>;
  selectedOptions: Readonly<Record<string, string>>;
  selectedSkuKey?: string | null;
  defaultSkuMeta?: T;
}): T | undefined {
  const { skuMetaList, optionGroups, selectedOptions, defaultSkuMeta } = input;
  if (skuMetaList.length === 0) return undefined;

  const cleanKey = (input.selectedSkuKey ?? "").trim();
  const byKey = cleanKey ? skuMetaList.find((m) => getPdpSkuKey(m.sku) === cleanKey) : undefined;

  if (optionGroups.length === 0) {
    return byKey ?? defaultSkuMeta ?? skuMetaList[0];
  }

  const hasAnySelectedOption = optionGroups.some((g) =>
    Boolean((selectedOptions[g.key] ?? "").trim())
  );
  if (!hasAnySelectedOption) {
    return byKey ?? defaultSkuMeta ?? skuMetaList[0];
  }

  const matchesSelectedOptions = (meta: T) =>
    optionGroups.every((g) => (meta.optionMap[g.key] ?? "") === (selectedOptions[g.key] ?? ""));

  if (byKey && matchesSelectedOptions(byKey)) {
    return byKey;
  }

  return (
    skuMetaList.find((m) => m.sku.stock > 0 && matchesSelectedOptions(m)) ??
    skuMetaList.find(matchesSelectedOptions)
  );
}

/**
 * Lists all purchasable SKUs of the product that currently qualify for Flash Sale pricing
 * under the shared `isValidLiveFlashSkuOffer` predicate, sorted by lowest `flashPrice` first.
 */
export function listActivePdpFlashOptions<T extends PdpSkuMetaLike>(
  skuMetaList: readonly T[],
  liveFlashItem: FlashSaleItem | SiteFlashSaleItem | null | undefined
): ActivePdpFlashOption<T>[] {
  if (!liveFlashItem) return [];
  const entries: Array<ActivePdpFlashOption<T> & { idx: number }> = [];
  skuMetaList.forEach((meta, idx) => {
    const skuId = (meta.sku.skuId ?? "").trim();
    if (!skuId) return;
    const detail = getFlashSaleSkuDetail(liveFlashItem, skuId);
    if (
      !detail ||
      !isValidLiveFlashSkuOffer({ regularPriceVnd: meta.sku.price, stock: meta.sku.stock, detail })
    ) {
      return;
    }
    entries.push({ meta, skuId, detail, idx });
  });
  entries.sort((a, b) => a.detail.flashPrice - b.detail.flashPrice || a.idx - b.idx);
  return entries.map(({ meta, skuId, detail }) => ({ meta, skuId, detail }));
}

/**
 * Checks whether a variant chip `(groupKey, value)` leads to at least one active Flash Sale SKU
 * given the choices already made in earlier option groups.
 */
export function isOptionValueOnFlashSale<T extends PdpSkuMetaLike>(input: {
  groupKey: string;
  value: string;
  groupIdx: number;
  optionGroups: ReadonlyArray<{ key: string }>;
  effectiveSelectedOptions: Readonly<Record<string, string>>;
  activeFlashOptions: ReadonlyArray<ActivePdpFlashOption<T>>;
}): boolean {
  const { groupKey, value, groupIdx, optionGroups, effectiveSelectedOptions, activeFlashOptions } =
    input;
  if (activeFlashOptions.length === 0) return false;
  const priorGroups = optionGroups.slice(0, groupIdx);
  return activeFlashOptions.some(
    (opt) =>
      opt.meta.optionMap[groupKey] === value &&
      priorGroups.every(
        (prev) => opt.meta.optionMap[prev.key] === effectiveSelectedOptions[prev.key]
      )
  );
}
