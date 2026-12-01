export type PdpVoucherButtonState = "saved" | "exhausted" | "saving" | "available";

export interface PdpVoucherLike {
  id?: string;
  code: string;
  saved?: boolean;
  remainingUses?: number;
  remaining_quota?: number;
}

/** Stable identifier used to correlate SSR `Voucher` items with `/api/vouchers` responses. */
export function getPdpVoucherKey(voucher: Pick<PdpVoucherLike, "id" | "code">): string {
  const id = typeof voucher.id === "string" ? voucher.id.trim() : "";
  if (id) return id;
  return voucher.code.trim().toUpperCase();
}

/** Extract both `id` and uppercased `code` for saved vouchers so matching works across DTO shapes. */
export function extractSavedVoucherKeys(vouchers: readonly PdpVoucherLike[]): Set<string> {
  const out = new Set<string>();
  for (const v of vouchers) {
    if (!v.saved) continue;
    const id = typeof v.id === "string" ? v.id.trim() : "";
    const code = typeof v.code === "string" ? v.code.trim().toUpperCase() : "";
    if (id) out.add(id);
    if (code) out.add(code);
  }
  return out;
}

/** Extract keys of vouchers whose server quota is exhausted (`remaining_quota <= 0`). */
export function extractExhaustedVoucherKeys(vouchers: readonly PdpVoucherLike[]): Set<string> {
  const out = new Set<string>();
  for (const v of vouchers) {
    const quota =
      typeof v.remaining_quota === "number"
        ? v.remaining_quota
        : typeof v.remainingUses === "number"
          ? v.remainingUses
          : 1;
    if (quota > 0) continue;
    const id = typeof v.id === "string" ? v.id.trim() : "";
    const code = typeof v.code === "string" ? v.code.trim().toUpperCase() : "";
    if (id) out.add(id);
    if (code) out.add(code);
  }
  return out;
}

export function resolvePdpVoucherButtonState(input: {
  voucher: PdpVoucherLike;
  savedKeys: ReadonlySet<string>;
  exhaustedKeys?: ReadonlySet<string>;
  savingKey: string | null;
}): PdpVoucherButtonState {
  const key = getPdpVoucherKey(input.voucher);
  const code = input.voucher.code.trim().toUpperCase();
  if (input.voucher.saved || input.savedKeys.has(key) || (code && input.savedKeys.has(code))) {
    return "saved";
  }
  if (input.savingKey && (input.savingKey === key || (code && input.savingKey === code))) {
    return "saving";
  }
  const quota =
    typeof input.voucher.remaining_quota === "number"
      ? input.voucher.remaining_quota
      : typeof input.voucher.remainingUses === "number"
        ? input.voucher.remainingUses
        : 1;
  if (quota <= 0 || input.exhaustedKeys?.has(key) || (code && input.exhaustedKeys?.has(code))) {
    return "exhausted";
  }
  return "available";
}

/** Build the site login redirect URL so guests return to the exact PDP after signing in. */
export function buildPdpVoucherLoginHref(pathname: string | null | undefined): string {
  const clean = typeof pathname === "string" && pathname.startsWith("/") ? pathname : "/products";
  return `/login?next=${encodeURIComponent(clean)}`;
}
