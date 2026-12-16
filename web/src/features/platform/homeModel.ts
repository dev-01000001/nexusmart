// Pure homepage state & metric selection helpers (zero DOM/React, directly testable in Node).

export interface HomeStatItem {
  id: string;
  value: number;
  label: string;
}

export interface HomeStatsInput {
  directoryOk: boolean;
  directoryTotal: number;
  templateCount: number;
  provinceCount: number;
  wardCount: number;
}

export interface StickyCtaVisibility {
  heroInView: boolean;
  finalCtaInView: boolean;
  footerInView: boolean;
  extraCtaInView?: boolean;
}

/** Builds real homepage metrics; omits the active-shops stat if directory failed or has 0 sites. */
export function buildHomeStats(input: HomeStatsInput): HomeStatItem[] {
  const items: HomeStatItem[] = [];
  if (input.directoryOk && Number.isFinite(input.directoryTotal) && input.directoryTotal > 0) {
    items.push({
      id: "active-shops",
      value: Math.floor(input.directoryTotal),
      label: "Cửa hàng đang bán trên nền tảng",
    });
  }
  if (Number.isFinite(input.templateCount) && input.templateCount > 0) {
    items.push({
      id: "templates",
      value: Math.floor(input.templateCount),
      label: "Mẫu giao diện website cửa hàng",
    });
  }
  if (Number.isFinite(input.provinceCount) && input.provinceCount > 0) {
    items.push({
      id: "provinces",
      value: Math.floor(input.provinceCount),
      label: "Tỉnh thành có bảng phí vận chuyển",
    });
  }
  if (Number.isFinite(input.wardCount) && input.wardCount > 0) {
    items.push({
      id: "wards",
      value: Math.floor(input.wardCount),
      label: "Phường, xã trong danh mục giao nhận",
    });
  }
  return items;
}

/** Animates the infinite marquee only when enough items exist to fill wide viewports seamlessly. */
export function shouldAnimateMarquee(itemCount: number): boolean {
  return Number.isFinite(itemCount) && itemCount >= 4;
}

/** Returns the next item ID in a circular sequence, falling back to the first ID. */
export function nextCycleId(ids: readonly string[], currentId: string): string {
  if (ids.length === 0) return "";
  const idx = ids.indexOf(currentId);
  if (idx < 0) return ids[0];
  return ids[(idx + 1) % ids.length];
}

/** Resolves the active index by `siteId`, falling back to 0 when list is non-empty. */
export function resolveActiveSiteIndex<T extends { siteId: string }>(
  items: readonly T[],
  activeSiteId: string
): number {
  if (items.length === 0) return -1;
  const idx = items.findIndex((item) => item.siteId === activeSiteId);
  return idx >= 0 ? idx : 0;
}

/** Sticky bottom CTA shows only after hero leaves and before final CTA, footer, or other CTAs enter. */
export function shouldShowStickyCta(state: StickyCtaVisibility): boolean {
  return !state.heroInView && !state.finalCtaInView && !state.footerInView && !state.extraCtaInView;
}
