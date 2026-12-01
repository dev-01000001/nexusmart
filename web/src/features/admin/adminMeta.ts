import { formatShortTimeDateVi } from "../../lib/format.ts";

export type PillTone = "positive" | "negative" | "warning" | "neutral";

export type AdminViewState = "loading" | "empty" | "error";

export const EMPTY_DASH = "Chưa có";

export function parseStateParam(raw: string | null): AdminViewState | null {
  if (raw === "loading" || raw === "empty" || raw === "error") {
    return raw;
  }
  return null;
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
  const ms = Date.parse(trimmed);
  if (Number.isNaN(ms)) return "";
  const vn = new Date(ms + 7 * 3600_000);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${vn.getUTCFullYear()}-${pad(vn.getUTCMonth() + 1)}-${pad(vn.getUTCDate())}T${pad(vn.getUTCHours())}:${pad(vn.getUTCMinutes())}`;
}

export { formatShortTimeDateVi };
