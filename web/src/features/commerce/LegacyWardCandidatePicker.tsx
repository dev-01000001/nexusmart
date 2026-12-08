"use client";

import React from "react";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { cn } from "@/lib/utils";
import type { LegacyCandidateOption } from "./addressHelpers";

export interface LegacyWardCandidatePickerProps {
  idPrefix: string;
  candidates: readonly LegacyCandidateOption[];
  selectedKey: string;
  disabled?: boolean;
  onSelect: (option: LegacyCandidateOption) => void;
}

/**
 * Accessible RadioGroup picker for UC-SHIP01 when a legacy 3-level address splits across
 * multiple new wards or matches homonym districts.
 */
export function LegacyWardCandidatePicker({
  idPrefix,
  candidates,
  selectedKey,
  disabled = false,
  onSelect,
}: LegacyWardCandidatePickerProps) {
  if (candidates.length === 0) return null;

  return (
    <div className="space-y-2 rounded-lg border border-border bg-card p-3">
      <p className="text-xs font-semibold text-foreground">Chọn phường/xã mới tương ứng</p>
      <RadioGroup
        value={selectedKey}
        onValueChange={(key) => {
          const matched = candidates.find((c) => c.key === key);
          if (matched) onSelect(matched);
        }}
        disabled={disabled}
        aria-label="Chọn phường/xã mới tương ứng"
        className="gap-2"
      >
        {candidates.map((option, idx) => {
          const itemId = `${idPrefix}-legacy-cand-${idx}`;
          const isSelected = selectedKey === option.key;
          const placeLabel = [option.wardName, option.provinceName].filter(Boolean).join(", ");
          const metaParts: string[] = [];
          if (option.showLegacyDistrict && option.legacyDistrict) {
            metaParts.push(`Quận/huyện cũ: ${option.legacyDistrict}`);
          }
          if (option.scopeHint) {
            metaParts.push(option.scopeHint);
          }

          return (
            <label
              key={option.key}
              htmlFor={itemId}
              className={cn(
                "flex min-h-11 cursor-pointer items-start gap-2.5 rounded-md border px-3 py-2.5 text-xs transition-colors",
                isSelected
                  ? "border-brand bg-background text-foreground"
                  : "border-border bg-background/50 text-foreground hover:bg-accent/50",
                disabled && "cursor-not-allowed opacity-60"
              )}
            >
              <RadioGroupItem id={itemId} value={option.key} className="mt-0.5" />
              <span className="min-w-0 flex-1 space-y-0.5">
                <span className="block font-medium text-foreground">{placeLabel}</span>
                {metaParts.length > 0 && (
                  <span className="block text-muted-foreground">{metaParts.join(" · ")}</span>
                )}
              </span>
            </label>
          );
        })}
      </RadioGroup>
    </div>
  );
}
