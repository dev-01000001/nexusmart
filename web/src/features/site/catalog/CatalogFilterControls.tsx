"use client";

import React from "react";
import { Star } from "lucide-react";
import type { CategoryInfo } from "@/data/products";
import { flattenCategoryTree } from "@/lib/catalog-map";
import { formatInt } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/utils";
import {
  CATALOG_PRICE_PRESETS,
  CATALOG_RATING_OPTIONS,
  CATALOG_SORT_LABELS,
  VALID_CATALOG_SORTS,
  type CatalogSortKey,
} from "./catalogHelpers";

export type { CatalogSortKey };

export interface CatalogFilterControlsProps {
  idPrefix: string;
  showFilters: boolean;
  showSearch: boolean;
  categories: CategoryInfo[];
  categoryCounts?: ReadonlyMap<string, number>;
  totalProductCount: number;
  selectedCategory: string;
  onSelectCategory: (slug: string) => void;
  query: string;
  onQueryChange: (value: string) => void;
  sort: CatalogSortKey;
  onSortChange: (next: CatalogSortKey) => void;
  minPrice?: number;
  maxPrice?: number;
  minPriceInput?: string;
  maxPriceInput?: string;
  priceInputError?: string | null;
  onMinPriceInputChange?: (value: string) => void;
  onMaxPriceInputChange?: (value: string) => void;
  onApplyCustomPrice?: (e: React.FormEvent) => void;
  onSelectPricePreset?: (min?: number, max?: number) => void;
  minRatingX100?: number;
  onSelectMinRating?: (next?: number) => void;
}

export function CatalogFilterControls({
  idPrefix,
  showFilters,
  showSearch,
  categories,
  categoryCounts,
  totalProductCount,
  selectedCategory,
  onSelectCategory,
  query,
  onQueryChange,
  sort,
  onSortChange,
  minPrice,
  maxPrice,
  minPriceInput = "",
  maxPriceInput = "",
  priceInputError = null,
  onMinPriceInputChange,
  onMaxPriceInputChange,
  onApplyCustomPrice,
  onSelectPricePreset,
  minRatingX100,
  onSelectMinRating,
}: CatalogFilterControlsProps) {
  const categoryTree = flattenCategoryTree(categories);

  return (
    <div className="flex flex-col gap-5">
      {showFilters && (
        <div className="flex flex-col gap-2">
          <span className="text-[13px] font-semibold text-muted-foreground">Danh mục</span>
          <div className="flex flex-col gap-1" role="group" aria-label="Lọc theo danh mục">
            <Button
              type="button"
              variant={selectedCategory === "" ? "default" : "ghost"}
              className={cn(
                "min-h-10 w-full justify-between px-3 font-medium shadow-none",
                selectedCategory !== "" && "bg-background hover:bg-accent"
              )}
              onClick={() => onSelectCategory("")}
            >
              <span>Tất cả</span>
              <span className="text-xs opacity-75 tabular-nums">
                {formatInt(totalProductCount)}
              </span>
            </Button>
            {categoryTree.map(({ category: cat, depth }) => {
              const active = selectedCategory === cat.slug;
              const count = categoryCounts?.get(cat.slug);
              return (
                <Button
                  key={cat.slug}
                  type="button"
                  variant={active ? "default" : "ghost"}
                  className={cn(
                    "min-h-10 w-full justify-between pr-3 shadow-none",
                    depth === 0 && "pl-3 font-medium",
                    depth === 1 && "pl-6 text-[13px] font-normal",
                    depth >= 2 && "pl-9 text-[13px] font-normal",
                    !active && "bg-background hover:bg-accent"
                  )}
                  onClick={() => onSelectCategory(cat.slug)}
                >
                  <span className="truncate">{cat.name}</span>
                  {typeof count === "number" && (
                    <span className="shrink-0 text-xs opacity-75 tabular-nums">
                      {formatInt(count)}
                    </span>
                  )}
                </Button>
              );
            })}
          </div>
        </div>
      )}

      {showFilters && onSelectPricePreset && (
        <div className="flex flex-col gap-2">
          <span className="text-[13px] font-semibold text-muted-foreground">Khoảng giá</span>
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Lọc theo khoảng giá">
            {CATALOG_PRICE_PRESETS.map((preset) => {
              const active = minPrice === preset.min && maxPrice === preset.max;
              return (
                <Button
                  key={preset.id}
                  type="button"
                  size="sm"
                  variant={active ? "default" : "outline"}
                  aria-pressed={active}
                  className="min-h-9 rounded-full px-3 text-xs tabular-nums shadow-none"
                  onClick={() =>
                    active
                      ? onSelectPricePreset(undefined, undefined)
                      : onSelectPricePreset(preset.min, preset.max)
                  }
                >
                  {preset.label}
                </Button>
              );
            })}
          </div>

          {onApplyCustomPrice && onMinPriceInputChange && onMaxPriceInputChange && (
            <form onSubmit={onApplyCustomPrice} className="mt-1 space-y-2" noValidate>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label htmlFor={`${idPrefix}-min-price`} className="sr-only">
                    Giá từ (₫)
                  </label>
                  <Input
                    id={`${idPrefix}-min-price`}
                    type="text"
                    inputMode="numeric"
                    placeholder="Từ (₫)"
                    value={minPriceInput}
                    onChange={(e) => onMinPriceInputChange(e.target.value)}
                    className="h-9 bg-background text-xs tabular-nums"
                  />
                </div>
                <div>
                  <label htmlFor={`${idPrefix}-max-price`} className="sr-only">
                    Giá đến (₫)
                  </label>
                  <Input
                    id={`${idPrefix}-max-price`}
                    type="text"
                    inputMode="numeric"
                    placeholder="Đến (₫)"
                    value={maxPriceInput}
                    onChange={(e) => onMaxPriceInputChange(e.target.value)}
                    className="h-9 bg-background text-xs tabular-nums"
                  />
                </div>
              </div>
              {priceInputError && (
                <p className="text-xs text-destructive" role="alert">
                  {priceInputError}
                </p>
              )}
              <Button
                type="submit"
                variant="secondary"
                size="sm"
                className="min-h-9 w-full text-xs shadow-none"
              >
                Áp dụng khoảng giá
              </Button>
            </form>
          )}
        </div>
      )}

      {showFilters && onSelectMinRating && (
        <div className="flex flex-col gap-2">
          <span className="text-[13px] font-semibold text-muted-foreground">Đánh giá</span>
          <div
            className="flex flex-wrap gap-1.5"
            role="group"
            aria-label="Lọc theo số sao đánh giá"
          >
            {CATALOG_RATING_OPTIONS.map((opt) => {
              const active = minRatingX100 === opt.value;
              return (
                <Button
                  key={opt.value}
                  type="button"
                  size="sm"
                  variant={active ? "default" : "outline"}
                  aria-pressed={active}
                  className="min-h-9 gap-1 rounded-full px-3 text-xs tabular-nums shadow-none"
                  onClick={() => onSelectMinRating(active ? undefined : opt.value)}
                >
                  <Star className="size-3.5" aria-hidden="true" />
                  <span>{opt.label}</span>
                </Button>
              );
            })}
          </div>
        </div>
      )}

      {showSearch && (
        <div className="flex flex-col gap-2">
          <label
            htmlFor={`${idPrefix}-search`}
            className="text-[13px] font-semibold text-muted-foreground"
          >
            Lọc từ khóa
          </label>
          <Input
            id={`${idPrefix}-search`}
            type="search"
            className="h-10 w-full bg-background"
            placeholder="Tên sản phẩm, danh mục..."
            value={query}
            onChange={(e) => onQueryChange(e.target.value)}
          />
        </div>
      )}

      <div className="flex flex-col gap-2">
        <label
          htmlFor={`${idPrefix}-sort`}
          className="text-[13px] font-semibold text-muted-foreground"
        >
          Sắp xếp
        </label>
        <Select value={sort} onValueChange={(v) => onSortChange(v as CatalogSortKey)}>
          <SelectTrigger
            id={`${idPrefix}-sort`}
            aria-label="Sắp xếp sản phẩm"
            className="h-10 w-full bg-background shadow-none"
          >
            <SelectValue placeholder="Sắp xếp" />
          </SelectTrigger>
          <SelectContent>
            {VALID_CATALOG_SORTS.map((key) => (
              <SelectItem key={key} value={key}>
                {CATALOG_SORT_LABELS[key]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
    </div>
  );
}
