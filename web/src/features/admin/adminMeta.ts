import { formatShortTimeDateVi, getVnDateParts } from "../../lib/format.ts";

export type PillTone = "positive" | "negative" | "warning" | "neutral";

export type AdminViewState = "loading" | "empty" | "error";

export const EMPTY_DASH = "Chưa có";

export function parseStateParam(raw: string | null): AdminViewState | null {
  if (raw === "loading" || raw === "empty" || raw === "error") {
    return raw;
  }
  return null;
}

/** Takes a link's parameter out of the address, so that following the same link again is a change. */
export function dropSearchParam(name: string): void {
  const url = new URL(window.location.href);
  url.searchParams.delete(name);
  window.history.replaceState(null, "", url);
}

/**
 * Converts a `<input type="datetime-local">` string entered in Vietnam time (UTC+7)
 * into a UTC ISO-8601 timestamp, or `""` when empty or invalid.
 */
export function localVnInputToIso(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return "";
  const normalized = trimmed.length === 16 ? `${trimmed}:00+07:00` : `${trimmed}+07:00`;
  const parsed = new Date(normalized);
  return Number.isNaN(parsed.getTime()) ? "" : parsed.toISOString();
}

/**
 * Converts a UTC ISO-8601 timestamp into a `<input type="datetime-local">` string in Vietnam time (UTC+7).
 */
export function isoToVnLocalInput(iso: string | null | undefined): string {
  const trimmed = (iso ?? "").trim();
  if (!trimmed) return "";
  const p = getVnDateParts(trimmed);
  if (!p) return "";
  return `${p.dateKey}T${String(p.hour).padStart(2, "0")}:${String(p.minute).padStart(2, "0")}`;
}

/**
 * Compares a minute-resolution `<input type="datetime-local">` value (Vietnam time, UTC+7)
 * against the stored ISO-8601 timestamp from the backend.
 * Returns `undefined` when unchanged so PUT payloads omit the field and the backend preserves
 * the exact stored timestamp (including seconds/sub-seconds truncated by `<input type="datetime-local">`).
 * Returns the converted UTC ISO timestamp (or `""` if cleared/invalid) when modified.
 */
export function resolveSubmitVnDatetimeLocal(
  localValue: string,
  originalIso: string | null | undefined
): string | undefined {
  const trimmedLocal = localValue.trim();
  const trimmedOriginal = (originalIso ?? "").trim();
  if (trimmedOriginal && trimmedLocal && trimmedLocal === isoToVnLocalInput(trimmedOriginal)) {
    return undefined;
  }
  return localVnInputToIso(trimmedLocal);
}

export { formatShortTimeDateVi };
