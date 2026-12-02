"use client";

import React from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { formatInt } from "@/lib/format";
import { cn } from "@/lib/utils";
import { SEARCH_PRICE_PRESETS, SEARCH_RATING_OPTIONS, type SearchFacetBucket } from "./searchTypes";

export interface SearchFilterControlsProps {
  idPrefix: string;
  categoryFacets: SearchFacetBucket[];
  category: string;
  onSelectCategory: (next: string) => void;
  minRatingX100?: number;
  onSelectMinRating: (next?: number) => void;
  activePresetId: string;
  onSelectPricePreset: (min?: number, max?: number) => void;
  minPriceInput: string;
  maxPriceInput: string;
  onMinPriceInputChange: (val: string) => void;
  onMaxPriceInputChange: (val: string) => void;
  onApplyPrice: (event: React.FormEvent<HTMLFormElement>) => void;
  priceInputError: string | null;
}

export function SearchFilterControls({
  idPrefix,
  categoryFacets,
  category,
  onSelectCategory,
  minRatingX100,
  onSelectMinRating,
  activePresetId,
  onSelectPricePreset,
  minPriceInput,
  maxPriceInput,
  onMinPriceInputChange,
  onMaxPriceInputChange,
  onApplyPrice,
  priceInputError,
}: SearchFilterControlsProps) {
  return (
    <div className="flex flex-col gap-6">
      {categoryFacets.length > 0 && (
        <div className="flex flex-col gap-2">
          <span className="text-[13px] font-semibold text-muted-foreground">Danh mục</span>
          <div className="flex flex-col gap-1" role="group" aria-label="Lọc theo danh mục">
            <Button
              type="button"
              variant={category === "" ? "default" : "ghost"}
              className={cn(
                "min-h-10 w-full justify-between px-3 font-medium shadow-none",
                category !== "" && "bg-background hover:bg-accent"
              )}
              onClick={() => onSelectCategory("")}
            >
              <span>Tất cả</span>
            </Button>
            {categoryFacets.map((facet) => {
              const active = category === facet.value;
              const depth = facet.depth ?? 0;
              return (
                <Button
                  key={facet.value}
                  type="button"
                  variant={active ? "default" : "ghost"}
                  data-category-depth={depth}
                  className={cn(
                    "min-h-10 w-full justify-between pr-3 shadow-none",
                    depth === 0 && "pl-3 font-medium",
                    depth === 1 && "pl-6 text-[13px] font-normal",
                    depth >= 2 && "pl-9 text-[13px] font-normal",
                    !active && "bg-background hover:bg-accent"
                  )}
                  onClick={() => onSelectCategory(facet.value)}
                >
                  <span className="truncate">{facet.label}</span>
                  {facet.count > 0 && (
                    <span
                      className={cn(
                        "shrink-0 text-xs tabular-nums",
                        active ? "text-primary-foreground/85" : "text-muted-foreground"
                      )}
                    >
                      ({formatInt(facet.count)})
                    </span>
                  )}
                </Button>
              );
            })}
          </div>
        </div>
      )}

      <div className="flex flex-col gap-3">
        <span className="text-[13px] font-semibold text-muted-foreground">Khoảng giá</span>
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Chọn nhanh khoảng giá">
          {SEARCH_PRICE_PRESETS.map((preset) => {
            const active = activePresetId === preset.id;
            return (
              <Button
                key={preset.id}
                type="button"
                size="sm"
                variant={active ? "default" : "outline"}
                className="min-h-9 shadow-none"
                onClick={() => onSelectPricePreset(preset.minPrice, preset.maxPrice)}
              >
                {preset.label}
              </Button>
            );
          })}
        </div>

        <form className="flex flex-col gap-2" onSubmit={onApplyPrice} noValidate>
          <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-1.5">
            <div>
              <label htmlFor={`${idPrefix}-min-price`} className="sr-only">
                Giá từ (VND)
              </label>
              <Input
                id={`${idPrefix}-min-price`}
                type="text"
                inputMode="numeric"
                className="h-10 bg-background px-2.5 text-[13px] tabular-nums"
                placeholder="Từ (₫)"
                value={minPriceInput}
                onChange={(e) => onMinPriceInputChange(e.target.value)}
              />
            </div>
            <span className="text-xs text-muted-foreground" aria-hidden="true">
              –
            </span>
            <div>
              <label htmlFor={`${idPrefix}-max-price`} className="sr-only">
                Giá đến (VND)
              </label>
              <Input
                id={`${idPrefix}-max-price`}
                type="text"
                inputMode="numeric"
                className="h-10 bg-background px-2.5 text-[13px] tabular-nums"
                placeholder="Đến (₫)"
                value={maxPriceInput}
                onChange={(e) => onMaxPriceInputChange(e.target.value)}
              />
            </div>
          </div>
          <Button type="submit" variant="secondary" className="min-h-10 w-full shadow-none">
            Áp dụng
          </Button>
        </form>
        {priceInputError && (
          <p className="text-[13px] font-medium text-destructive" role="alert">
            {priceInputError}
          </p>
        )}
      </div>

      <div className="flex flex-col gap-2">
        <div className="flex items-center justify-between gap-2">
          <span
            id={`${idPrefix}-rating-label`}
            className="text-[13px] font-semibold text-muted-foreground"
          >
            Đánh giá
          </span>
          {minRatingX100 !== undefined && (
            <Button
              type="button"
              variant="link"
              size="sm"
              className="h-auto p-0 text-xs font-medium text-brand"
              onClick={() => onSelectMinRating(undefined)}
            >
              Bỏ chọn
            </Button>
          )}
        </div>
        <div
          className="flex flex-col gap-1.5"
          role="radiogroup"
          aria-labelledby={`${idPrefix}-rating-label`}
        >
          {SEARCH_RATING_OPTIONS.map((option) => {
            const active = minRatingX100 === option.value;
            return (
              <Button
                key={option.value}
                type="button"
                role="radio"
                aria-checked={active}
                variant={active ? "default" : "ghost"}
                className={cn(
                  "min-h-10 w-full justify-start gap-2.5 px-3 font-medium shadow-none",
                  !active && "bg-background hover:bg-accent"
                )}
                onClick={() => onSelectMinRating(active ? undefined : option.value)}
              >
                <span
                  aria-hidden="true"
                  className={cn(
                    "flex size-4 shrink-0 items-center justify-center rounded-full border",
                    active ? "border-primary-foreground" : "border-input"
                  )}
                >
                  {active && <span className="size-2 rounded-full bg-primary-foreground" />}
                </span>
                <span>{option.label}</span>
              </Button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
