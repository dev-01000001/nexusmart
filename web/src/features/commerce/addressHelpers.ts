export function normalizeAddressSearchText(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[đĐ]/g, "d")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

export interface SearchableWard<T extends { code: string; name: string }> {
  ward: T;
  normHay: string;
}

/**
 * Pre-normalizes ward search text once per loaded province list so typing in the filter
 * input never re-runs Unicode NFD normalization across hundreds/thousands of entries.
 */
export function prepareSearchableWards<T extends { code: string; name: string }>(
  wards: readonly T[]
): SearchableWard<T>[] {
  return wards.map((ward) => ({
    ward,
    normHay: `${normalizeAddressSearchText(ward.name)} ${ward.code.toLowerCase()}`,
  }));
}

export function filterPreparedWards<T extends { code: string; name: string }>(
  prepared: readonly SearchableWard<T>[],
  query: string
): T[] {
  const norm = normalizeAddressSearchText(query);
  if (!norm) return prepared.map((item) => item.ward);
  const tokens = norm.split(" ").filter(Boolean);
  const out: T[] = [];
  for (const item of prepared) {
    if (tokens.every((tok) => item.normHay.includes(tok))) {
      out.push(item.ward);
    }
  }
  return out;
}

/**
 * Filters a province's ward list (up to hundreds/thousands of entries per QĐ 19/2025)
 * case- and diacritic-insensitively by ward name or code.
 */
export function filterWardsByQuery<T extends { code: string; name: string }>(
  wards: readonly T[],
  query: string
): T[] {
  return filterPreparedWards(prepareSearchableWards(wards), query);
}

/**
 * Resolves the selected ward code after loading active wards for a province.
 * - Never silently falls back to `wards[0]`.
 * - Flags `legacyWardInactive` when editing an existing address whose saved ward_code
 *   is no longer present in the active 2-level catalog.
 */
export function resolveLoadedWardSelection<T extends { code: string }>(input: {
  wards: readonly T[];
  mappedWardCode?: string | null;
  currentWardCode: string;
  initialProvinceCode?: string;
  initialWardCode?: string;
  provinceCode: string;
}): { wardCode: string; legacyWardInactive: boolean } {
  const hasWard = (code: string | null | undefined): code is string =>
    Boolean(code) && input.wards.some((w) => w.code === code);

  if (hasWard(input.mappedWardCode)) {
    return { wardCode: input.mappedWardCode, legacyWardInactive: false };
  }
  if (hasWard(input.currentWardCode)) {
    return { wardCode: input.currentWardCode, legacyWardInactive: false };
  }
  if (input.initialWardCode && input.initialProvinceCode === input.provinceCode) {
    if (hasWard(input.initialWardCode)) {
      return { wardCode: input.initialWardCode, legacyWardInactive: false };
    }
    return { wardCode: "", legacyWardInactive: true };
  }
  return { wardCode: "", legacyWardInactive: false };
}

/**
 * Clears the current ward selection whenever the active search query excludes it
 * from the filtered `<select>` options so the form can never silently submit a hidden ward.
 */
export function reconcileWardAfterFilter<T extends { code: string }>(
  filteredWards: readonly T[],
  currentWardCode: string
): { wardCode: string; clearedByFilter: boolean } {
  if (!currentWardCode) {
    return { wardCode: "", clearedByFilter: false };
  }
  if (filteredWards.some((w) => w.code === currentWardCode)) {
    return { wardCode: currentWardCode, clearedByFilter: false };
  }
  return { wardCode: "", clearedByFilter: true };
}

export interface MappedLegacyAddressCodes {
  provinceCode: string;
  districtCode: string;
  wardCode: string;
  targetProvinceCode: string;
  targetWardCode: string;
}

/**
 * Returns `legacy_*_code` payload fields ONLY when `map-legacy` succeeded AND the user has not
 * changed province/ward away from the mapped destination. Never falls back to raw typed names.
 */
export function resolveLegacyCodesForPayload(
  mapped: MappedLegacyAddressCodes | null,
  selectedProvinceCode: string,
  selectedWardCode: string
): {
  legacy_province_code?: string;
  legacy_district_code?: string;
  legacy_ward_code?: string;
} {
  if (!mapped) return {};
  if (
    mapped.targetProvinceCode !== selectedProvinceCode ||
    mapped.targetWardCode !== selectedWardCode
  ) {
    return {};
  }
  const prov = mapped.provinceCode.trim();
  const dist = mapped.districtCode.trim();
  const ward = mapped.wardCode.trim();
  return {
    ...(prov ? { legacy_province_code: prov } : {}),
    ...(dist ? { legacy_district_code: dist } : {}),
    ...(ward ? { legacy_ward_code: ward } : {}),
  };
}

export interface LegacyAddressCandidateLike {
  province_code: string;
  province_name: string;
  ward_code: string;
  ward_name: string;
  legacy_province?: string;
  legacy_district?: string;
  legacy_ward?: string;
  legacy_province_code?: string;
  legacy_district_code?: string;
  legacy_ward_code?: string;
  merge_scope?: string;
  is_default?: boolean;
}

export interface LegacyMapResponseLike {
  found?: boolean;
  province_code?: string;
  province_name?: string;
  ward_code?: string;
  ward_name?: string;
  legacy_province_code?: string;
  legacy_district_code?: string;
  legacy_ward_code?: string;
  ambiguous?: boolean;
  match_level?: string;
  candidates?: readonly LegacyAddressCandidateLike[];
}

export interface LegacyCandidateSelection {
  provinceCode: string;
  provinceName: string;
  wardCode: string;
  wardName: string;
  legacyCodes: MappedLegacyAddressCodes;
  notice: string;
}

export interface LegacyCandidateOption {
  key: string;
  candidate: LegacyAddressCandidateLike;
  provinceCode: string;
  provinceName: string;
  wardCode: string;
  wardName: string;
  legacyDistrict: string;
  legacyWard: string;
  showLegacyDistrict: boolean;
  isDefault: boolean;
  scopeHint: string | null;
}

export type MapLegacyAddressOutcome =
  | ({ kind: "exact" } & LegacyCandidateSelection)
  | {
      kind: "ambiguous";
      candidates: LegacyCandidateOption[];
      defaultCandidateKey: string | null;
      defaultSelection: LegacyCandidateSelection | null;
      provinceCode: string;
      provinceName: string;
      notice: string;
    }
  | {
      kind: "province_only";
      provinceCode: string;
      provinceName: string;
      notice: string;
    }
  | {
      kind: "not_found";
      error: string;
    };

function formatLegacyMergeScopeHint(
  mergeScope: string | undefined,
  isDefault: boolean
): string | null {
  const scope = (mergeScope ?? "").trim().toUpperCase();
  if (isDefault && scope === "PARTIAL_ALL_POP") {
    return "Gợi ý mặc định (khu dân cư chính)";
  }
  if (isDefault) {
    return "Gợi ý mặc định";
  }
  if (scope === "PARTIAL_LAND_ONLY") {
    return "Một phần diện tích chuyển sang";
  }
  if (scope === "PARTIAL") {
    return "Tách một phần từ phường/xã cũ";
  }
  return null;
}

export function buildSelectionFromLegacyCandidate(
  candidate: LegacyAddressCandidateLike
): LegacyCandidateSelection {
  const provinceCode = (candidate.province_code ?? "").trim();
  const provinceName = (candidate.province_name ?? "").trim();
  const wardCode = (candidate.ward_code ?? "").trim();
  const wardName = (candidate.ward_name ?? "").trim();
  const place = [wardName, provinceName].filter(Boolean).join(", ");

  return {
    provinceCode,
    provinceName,
    wardCode,
    wardName,
    legacyCodes: {
      provinceCode: (candidate.legacy_province_code ?? "").trim(),
      districtCode: (candidate.legacy_district_code ?? "").trim(),
      wardCode: (candidate.legacy_ward_code ?? "").trim(),
      targetProvinceCode: provinceCode,
      targetWardCode: wardCode,
    },
    notice: `Đã quy đổi sang địa chỉ mới: ${place}. Bạn có thể kiểm tra lại trước khi lưu.`,
  };
}

/**
 * Classifies `POST /api/shipping/addresses/map-legacy` responses for buyer address forms (UC-SHIP01):
 * - `ambiguous` (when `ambiguous === true` or `candidates.length > 1`): shows selectable ward list,
 *   including `legacy_district` whenever candidate ward names collide or span multiple old districts.
 * - `province_only` (`match_level === "province"`): fills new province and prompts manual ward selection.
 * - `exact`: backward-compatible 1:1 match auto-filling province and ward.
 * - `not_found`: clear error prompting direct manual selection.
 */
export function resolveMapLegacyAddressOutcome(
  res: LegacyMapResponseLike | null | undefined
): MapLegacyAddressOutcome {
  const notFoundError =
    "Chưa tìm thấy địa chỉ tương ứng trong bảng quy đổi. Vui lòng chọn trực tiếp tỉnh/thành phố và phường/xã mới bên dưới.";
  if (!res) {
    return { kind: "not_found", error: notFoundError };
  }

  const found = Boolean(res.found);
  const ambiguous = Boolean(res.ambiguous);
  const matchLevel = (res.match_level ?? "").trim().toLowerCase();
  const resProvinceCode = (res.province_code ?? "").trim();
  const resProvinceName = (res.province_name ?? "").trim();
  const resWardCode = (res.ward_code ?? "").trim();
  const resWardName = (res.ward_name ?? "").trim();

  const rawCandidates = Array.isArray(res.candidates)
    ? res.candidates.filter(
        (c): c is LegacyAddressCandidateLike =>
          Boolean(c) &&
          Boolean((c.province_code ?? "").trim()) &&
          Boolean((c.ward_code ?? "").trim())
      )
    : [];

  if ((ambiguous || rawCandidates.length > 1) && rawCandidates.length > 0) {
    const wardNameCounts = new Map<string, number>();
    const distinctDistricts = new Set<string>();
    const distinctProvinces = new Set<string>();

    for (const c of rawCandidates) {
      const normWard = normalizeAddressSearchText(c.ward_name ?? "");
      if (normWard) {
        wardNameCounts.set(normWard, (wardNameCounts.get(normWard) ?? 0) + 1);
      }
      const normDist = normalizeAddressSearchText(c.legacy_district ?? "");
      if (normDist) distinctDistricts.add(normDist);
      distinctProvinces.add((c.province_code ?? "").trim());
    }

    const hasMultipleDistricts = distinctDistricts.size > 1;
    const options: LegacyCandidateOption[] = rawCandidates.map((c, idx) => {
      const provinceCode = c.province_code.trim();
      const provinceName = (c.province_name ?? "").trim();
      const wardCode = c.ward_code.trim();
      const wardName = (c.ward_name ?? "").trim();
      const legacyDistrict = (c.legacy_district ?? "").trim();
      const legacyWard = (c.legacy_ward ?? "").trim();
      const normWard = normalizeAddressSearchText(wardName);
      const isDuplicateWardName = Boolean(normWard) && (wardNameCounts.get(normWard) ?? 0) > 1;
      const showLegacyDistrict =
        Boolean(legacyDistrict) && (isDuplicateWardName || hasMultipleDistricts);
      const isDefault = Boolean(c.is_default);
      const key = `${provinceCode}:${wardCode}:${(c.legacy_district_code ?? legacyDistrict).trim()}:${(c.legacy_ward_code ?? "").trim()}:${idx}`;

      return {
        key,
        candidate: c,
        provinceCode,
        provinceName,
        wardCode,
        wardName,
        legacyDistrict,
        legacyWard,
        showLegacyDistrict,
        isDefault,
        scopeHint: formatLegacyMergeScopeHint(c.merge_scope, isDefault),
      };
    });

    let defaultOption: LegacyCandidateOption | null = null;
    if (found) {
      defaultOption =
        options.find((opt) => opt.isDefault) ??
        (resProvinceCode && resWardCode
          ? (options.find(
              (opt) => opt.provinceCode === resProvinceCode && opt.wardCode === resWardCode
            ) ?? null)
          : null);
    }

    const sharedProvinceCode =
      distinctProvinces.size === 1 ? rawCandidates[0].province_code.trim() : resProvinceCode;
    const sharedProvinceName =
      distinctProvinces.size === 1
        ? (rawCandidates[0].province_name ?? "").trim()
        : resProvinceName;

    const defaultSelection = defaultOption
      ? buildSelectionFromLegacyCandidate(defaultOption.candidate)
      : null;

    const notice = defaultSelection
      ? `Đã chọn gợi ý mặc định: ${defaultSelection.wardName}, ${defaultSelection.provinceName}. Nếu địa chỉ thuộc phần địa giới khác, vui lòng chọn lại phường/xã bên dưới.`
      : "Địa chỉ cũ tương ứng với nhiều phường/xã mới. Vui lòng chọn đúng phường/xã của bạn bên dưới.";

    return {
      kind: "ambiguous",
      candidates: options,
      defaultCandidateKey: defaultOption?.key ?? null,
      defaultSelection,
      provinceCode: sharedProvinceCode,
      provinceName: sharedProvinceName,
      notice,
    };
  }

  if (found && resProvinceCode && resWardCode) {
    const singleCandidate = rawCandidates.length === 1 ? rawCandidates[0] : null;
    const selection = buildSelectionFromLegacyCandidate({
      province_code: resProvinceCode,
      province_name: resProvinceName || singleCandidate?.province_name || "",
      ward_code: resWardCode,
      ward_name: resWardName || singleCandidate?.ward_name || "",
      legacy_province_code: res.legacy_province_code ?? singleCandidate?.legacy_province_code,
      legacy_district_code: res.legacy_district_code ?? singleCandidate?.legacy_district_code,
      legacy_ward_code: res.legacy_ward_code ?? singleCandidate?.legacy_ward_code,
    });
    return { kind: "exact", ...selection };
  }

  if (matchLevel === "province" && resProvinceCode) {
    const provinceDisplay = resProvinceName || resProvinceCode;
    return {
      kind: "province_only",
      provinceCode: resProvinceCode,
      provinceName: provinceDisplay,
      notice: `Đã điền tỉnh/thành phố mới: ${provinceDisplay}. Phường/xã cũ chưa quy đổi tự động được — vui lòng chọn phường/xã mới thủ công bên dưới.`,
    };
  }

  return { kind: "not_found", error: notFoundError };
}
