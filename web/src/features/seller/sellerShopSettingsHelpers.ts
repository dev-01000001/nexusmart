// Pure helpers for UC-B21 (shop vacation mode) and UC-SHIP06 (shipping settings warnings).
import type { GwShopShippingSettings } from "./sellerApiTypes.ts";

export const MAX_VACATION_MESSAGE_RUNES = 200;
export const MAX_VACATION_DAYS = 90;
export const MAX_VACATION_DURATION_MS = MAX_VACATION_DAYS * 24 * 60 * 60 * 1000;

export interface ValidatedShopVacationInput {
  vacation_mode: boolean;
  vacation_message: string;
  vacation_until: string;
}

export type VacationValidationResult =
  | { ok: true; value: ValidatedShopVacationInput }
  | {
      ok: false;
      code:
        | "INVALID_VACATION_MODE"
        | "VACATION_MESSAGE_TOO_LONG"
        | "INVALID_VACATION_UNTIL"
        | "VACATION_UNTIL_TOO_FAR";
      error: string;
    };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function countRunes(value: string): number {
  return Array.from(value).length;
}

export function validateShopVacationInput(
  input: unknown,
  nowMs: number = Date.now()
): VacationValidationResult {
  if (!isRecord(input) || typeof input.vacation_mode !== "boolean") {
    return {
      ok: false,
      code: "INVALID_VACATION_MODE",
      error: "Vui lòng chọn trạng thái bật hoặc tắt chế độ tạm nghỉ.",
    };
  }

  if (!input.vacation_mode) {
    return {
      ok: true,
      value: {
        vacation_mode: false,
        vacation_message: "",
        vacation_until: "",
      },
    };
  }

  const message = typeof input.vacation_message === "string" ? input.vacation_message.trim() : "";
  if (countRunes(message) > MAX_VACATION_MESSAGE_RUNES) {
    return {
      ok: false,
      code: "VACATION_MESSAGE_TOO_LONG",
      error: `Lời nhắn chế độ tạm nghỉ tối đa ${MAX_VACATION_MESSAGE_RUNES} ký tự.`,
    };
  }

  const rawUntil = typeof input.vacation_until === "string" ? input.vacation_until.trim() : "";
  if (rawUntil) {
    const parsedMs = Date.parse(rawUntil);
    if (Number.isNaN(parsedMs) || parsedMs <= nowMs) {
      return {
        ok: false,
        code: "INVALID_VACATION_UNTIL",
        error: "Thời điểm dự kiến mở lại phải nằm trong tương lai.",
      };
    }
    if (parsedMs > nowMs + MAX_VACATION_DURATION_MS) {
      return {
        ok: false,
        code: "VACATION_UNTIL_TOO_FAR",
        error: `Thời điểm dự kiến mở lại không được quá ${MAX_VACATION_DAYS} ngày kể từ bây giờ.`,
      };
    }
    return {
      ok: true,
      value: {
        vacation_mode: true,
        vacation_message: message,
        vacation_until: new Date(parsedMs).toISOString(),
      },
    };
  }

  return {
    ok: true,
    value: {
      vacation_mode: true,
      vacation_message: message,
      vacation_until: "",
    },
  };
}

const VN_OFFSET_MS = 7 * 60 * 60 * 1000;

/**
 * Converts an RFC3339 ISO string to `YYYY-MM-DDTHH:mm` in Asia/Ho_Chi_Minh (UTC+7)
 * for HTML `<input type="datetime-local">`.
 */
export function isoToDatetimeLocalVn(iso: string | undefined | null): string {
  const clean = (iso ?? "").trim();
  if (!clean) return "";
  const ms = Date.parse(clean);
  if (Number.isNaN(ms)) return "";
  const shifted = new Date(ms + VN_OFFSET_MS);
  const y = shifted.getUTCFullYear();
  const mo = String(shifted.getUTCMonth() + 1).padStart(2, "0");
  const d = String(shifted.getUTCDate()).padStart(2, "0");
  const h = String(shifted.getUTCHours()).padStart(2, "0");
  const mi = String(shifted.getUTCMinutes()).padStart(2, "0");
  return `${y}-${mo}-${d}T${h}:${mi}`;
}

/**
 * Converts `YYYY-MM-DDTHH:mm` entered in Asia/Ho_Chi_Minh (UTC+7) to UTC ISO RFC3339.
 */
export function datetimeLocalVnToIso(localValue: string | undefined | null): string {
  const clean = (localValue ?? "").trim();
  if (!clean) return "";
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(clean);
  if (!m) return "";
  const utcMs =
    Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5])) -
    VN_OFFSET_MS;
  const d = new Date(utcMs);
  return Number.isNaN(d.getTime()) ? "" : d.toISOString();
}

export interface NormalizedShippingSettingsUpdate {
  settings: GwShopShippingSettings | null;
  warnings: string[];
  disabledCarrierCodes: string[];
}

export function normalizeShippingSettingsUpdateResponse(
  raw: unknown
): NormalizedShippingSettingsUpdate {
  if (!isRecord(raw)) {
    return { settings: null, warnings: [], disabledCarrierCodes: [] };
  }
  const settings = isRecord(raw.settings)
    ? (raw.settings as unknown as GwShopShippingSettings)
    : null;
  const warnings = Array.isArray(raw.warnings)
    ? raw.warnings
        .filter((w): w is string => typeof w === "string")
        .map((w) => w.trim())
        .filter(Boolean)
    : [];
  const disabledCarrierCodes = Array.isArray(raw.disabled_carrier_codes)
    ? Array.from(
        new Set(
          raw.disabled_carrier_codes
            .filter((c): c is string => typeof c === "string")
            .map((c) => c.trim().toUpperCase())
            .filter(Boolean)
        )
      )
    : [];
  return { settings, warnings, disabledCarrierCodes };
}
