// UC-SHIP01 address create/edit payload helpers preserving mapped legacy_*_code fields.
import {
  resolveLegacyCodesForPayload,
  type MappedLegacyAddressCodes,
} from "../commerce/addressHelpers.ts";
import type { AddressView, GwProvince, GwWard } from "./accountTypes.ts";

export interface AddressFormSubmitValues {
  recipientName: string;
  phone: string;
  streetAddress: string;
  isDefault: boolean;
}

export interface AccountAddressSubmitPayload {
  recipientName: string;
  recipientPhone: string;
  provinceCode: string;
  provinceName: string;
  wardCode: string;
  wardName: string;
  streetAddress: string;
  isDefault: boolean;
  legacy_province_code?: string;
  legacy_district_code?: string;
  legacy_ward_code?: string;
}

/**
 * Seeds `mappedLegacyCodes` when editing an existing address that already carries
 * `legacy_*_code` fields, bound strictly to its current `(provinceCode, wardCode)`.
 * Changing province or ward invalidates these codes automatically so stale legacy
 * mappings are never submitted.
 */
export function resolveInitialMappedLegacyCodes(
  editingAddress: AddressView | null | undefined
): MappedLegacyAddressCodes | null {
  if (!editingAddress) return null;
  const prov = (editingAddress.legacyProvinceCode ?? "").trim();
  const dist = (editingAddress.legacyDistrictCode ?? "").trim();
  const ward = (editingAddress.legacyWardCode ?? "").trim();
  if (!prov && !dist && !ward) return null;
  const targetProv = (editingAddress.provinceCode ?? "").trim();
  const targetWard = (editingAddress.wardCode ?? "").trim();
  if (!targetProv || !targetWard) return null;

  return {
    provinceCode: prov,
    districtCode: dist,
    wardCode: ward,
    targetProvinceCode: targetProv,
    targetWardCode: targetWard,
  };
}

/**
 * Builds the BFF payload for both `POST /api/auth/addresses` (create) and
 * `PUT /api/auth/addresses/[id]` (edit), including `legacy_*_code` whenever the
 * active province + ward match a mapped or preserved legacy entry.
 */
export function buildAccountAddressSubmitPayload(input: {
  values: AddressFormSubmitValues;
  selectedProvince: Pick<GwProvince, "code" | "name">;
  selectedWard: Pick<GwWard, "code" | "name">;
  mappedLegacyCodes: MappedLegacyAddressCodes | null;
}): AccountAddressSubmitPayload {
  const legacyCodes = resolveLegacyCodesForPayload(
    input.mappedLegacyCodes,
    input.selectedProvince.code,
    input.selectedWard.code
  );
  return {
    recipientName: input.values.recipientName,
    recipientPhone: input.values.phone,
    provinceCode: input.selectedProvince.code,
    provinceName: input.selectedProvince.name,
    wardCode: input.selectedWard.code,
    wardName: input.selectedWard.name,
    streetAddress: input.values.streetAddress,
    isDefault: input.values.isDefault,
    ...legacyCodes,
  };
}
