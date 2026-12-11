export type PdpVoucherButtonState = "saved" | "exhausted" | "saving" | "available";

export const NEW_USER_VOUCHER_BADGE_LABEL = "Khách mới";

export interface PdpVoucherLike {
  id?: string;
  code: string;
  saved?: boolean;
  remainingUses?: number;
  remaining_quota?: number;
  newUserOnly?: boolean;
  new_user_only?: boolean;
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

/** Extract keys (`id` and uppercased `code`) of vouchers restricted to new buyers (`new_user_only`). */
export function extractNewUserOnlyVoucherKeys(vouchers: readonly PdpVoucherLike[]): Set<string> {
  const out = new Set<string>();
  for (const v of vouchers) {
    if (!v.newUserOnly && !v.new_user_only) continue;
    const id = typeof v.id === "string" ? v.id.trim() : "";
    const code = typeof v.code === "string" ? v.code.trim().toUpperCase() : "";
    if (id) out.add(id);
    if (code) out.add(code);
  }
  return out;
}

/** True when a voucher carries `newUserOnly` / `new_user_only` or matches a hydrated key set. */
export function isNewUserOnlyVoucher(
  voucher: PdpVoucherLike | null | undefined,
  newUserOnlyKeys?: ReadonlySet<string>
): boolean {
  if (!voucher) return false;
  if (voucher.newUserOnly || voucher.new_user_only) return true;
  if (!newUserOnlyKeys || newUserOnlyKeys.size === 0) return false;
  const key = getPdpVoucherKey(voucher);
  const code = typeof voucher.code === "string" ? voucher.code.trim().toUpperCase() : "";
  return Boolean((key && newUserOnlyKeys.has(key)) || (code && newUserOnlyKeys.has(code)));
}

/**
 * Annotates merged `Voucher` items with `newUserOnly: true` from raw gateway voucher DTOs
 * (preserving `new_user_only` even when upstream `mergeVouchers` omits the field).
 */
export function annotateVouchersNewUserOnly<T extends { id?: string; code: string }>(
  vouchers: readonly T[],
  rawVouchers: ReadonlyArray<{ id?: string; code?: string; new_user_only?: boolean }>
): Array<T & { newUserOnly?: boolean }> {
  const flaggedIds = new Set<string>();
  const flaggedCodes = new Set<string>();
  for (const raw of rawVouchers) {
    if (!raw?.new_user_only) continue;
    const id = typeof raw.id === "string" ? raw.id.trim() : "";
    const code = typeof raw.code === "string" ? raw.code.trim().toUpperCase() : "";
    if (id) flaggedIds.add(id);
    if (code) flaggedCodes.add(code);
  }
  if (flaggedIds.size === 0 && flaggedCodes.size === 0) {
    return vouchers.slice();
  }
  return vouchers.map((v) => {
    const id = typeof v.id === "string" ? v.id.trim() : "";
    const code = typeof v.code === "string" ? v.code.trim().toUpperCase() : "";
    if ((id && flaggedIds.has(id)) || (code && flaggedCodes.has(code))) {
      return { ...v, newUserOnly: true };
    }
    return v;
  });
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

/** Build the site login redirect URL so guests return to the exact page after signing in. */
export function buildPdpVoucherLoginHref(pathname: string | null | undefined): string {
  const clean = typeof pathname === "string" && pathname.startsWith("/") ? pathname : "/products";
  return `/login?next=${encodeURIComponent(clean)}`;
}

export type InlineVoucherSaveOutcome =
  | { outcome: "noop" }
  | { outcome: "login"; href: string }
  | { outcome: "saved"; addedKeys: string[] }
  | { outcome: "failed" };

/**
 * Shared inline voucher save orchestration reused by PDP and homepage `voucher_strip`:
 * - Preview mode -> noop.
 * - Unauthenticated guest -> redirect to `/login?next=<currentPath>`.
 * - Authenticated buyer -> delegates to `StoreContext.saveVoucher` (`POST /api/vouchers/[id]/save`).
 */
export async function executeInlineVoucherSave(input: {
  voucher: PdpVoucherLike;
  isAuthenticated: boolean;
  previewMode?: boolean;
  pathname: string | null | undefined;
  saveVoucher: (idOrCode: string) => Promise<{ ok: boolean; unauthenticated?: boolean }>;
}): Promise<InlineVoucherSaveOutcome> {
  if (input.previewMode) return { outcome: "noop" };
  if (!input.isAuthenticated) {
    return { outcome: "login", href: buildPdpVoucherLoginHref(input.pathname) };
  }
  const targetId = (input.voucher.id || input.voucher.code || "").trim();
  if (!targetId) return { outcome: "noop" };

  const res = await input.saveVoucher(targetId);
  if (res.unauthenticated) {
    return { outcome: "login", href: buildPdpVoucherLoginHref(input.pathname) };
  }
  if (res.ok) {
    const addedKeys = new Set<string>();
    const key = getPdpVoucherKey(input.voucher);
    if (key) addedKeys.add(key);
    if (input.voucher.id?.trim()) addedKeys.add(input.voucher.id.trim());
    if (input.voucher.code.trim()) addedKeys.add(input.voucher.code.trim().toUpperCase());
    return { outcome: "saved", addedKeys: [...addedKeys] };
  }
  return { outcome: "failed" };
}
