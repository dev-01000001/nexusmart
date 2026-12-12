// Pure helpers for buyer refund bank-account view mode and edit draft (L10).
// Safe for client components and `node --test` (type stripping).
import { VN_BANK_OPTIONS } from "./orderMeta.ts";

export type RefundBankAccountMode = "form" | "received" | "readonly" | "none";

export interface RefundBankDraft {
  bankCode: string;
  accountNumber: string;
  accountName: string;
}

export function resolveRefundBankAccountMode(input: {
  needsBank: boolean;
  hasAccount: boolean;
  editing: boolean;
}): RefundBankAccountMode {
  if (!input.needsBank) {
    return input.hasAccount ? "readonly" : "none";
  }
  if (!input.hasAccount || input.editing) {
    return "form";
  }
  return "received";
}

export function resolveRefundBankName(bankCode: string | null | undefined): string {
  const code = (bankCode ?? "").trim();
  if (!code) return "";
  const matched = VN_BANK_OPTIONS.find((opt) => opt.code.toUpperCase() === code.toUpperCase());
  return matched ? matched.label : code;
}

export function createRefundBankEditDraft(
  refund: { bank_code?: string | null; bank_account_name?: string | null } | null | undefined,
  fallbackAccountName?: string | null
): RefundBankDraft {
  const rawCode = (refund?.bank_code ?? "").trim();
  const matched = rawCode
    ? VN_BANK_OPTIONS.find((opt) => opt.code.toUpperCase() === rawCode.toUpperCase())
    : undefined;
  return {
    bankCode: matched ? matched.code : rawCode || VN_BANK_OPTIONS[0].code,
    accountNumber: "",
    accountName: (refund?.bank_account_name ?? "").trim() || (fallbackAccountName ?? "").trim(),
  };
}
