"use client";

import React from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import type { SiteSectionV2Type } from "./siteEditorTypes";
import { SECTION_V2_TYPE_META, SECTION_V2_TYPE_ORDER } from "./siteEditorUtils";
import { getSectionTypeDisableReason, type SectionAddLimitContext } from "./sectionListOps";

export interface AddSectionPickerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  limitContext: SectionAddLimitContext;
  onSelectType: (type: SiteSectionV2Type) => void;
}

/** Pure CSS wireframe thumbnail sketching each section type using only UI tokens (no images/SVGs). */
function SectionLayoutSketch({ type }: { type: SiteSectionV2Type }) {
  switch (type) {
    case "hero":
      return (
        <div className="grid h-16 w-full grid-cols-5 items-center gap-1.5 rounded-md border border-border bg-muted/50 p-2">
          <div className="col-span-3 space-y-1">
            <div className="h-1.5 w-8 rounded-full bg-brand/35" />
            <div className="h-2 w-full rounded-sm bg-foreground/25" />
            <div className="h-1.5 w-4/5 rounded-sm bg-border" />
            <div className="mt-1.5 h-2.5 w-10 rounded-sm bg-primary/35" />
          </div>
          <div className="col-span-2 h-full rounded-sm bg-border/80" />
        </div>
      );
    case "featured_products":
      return (
        <div className="flex h-16 w-full flex-col justify-between rounded-md border border-border bg-muted/50 p-2">
          <div className="h-1.5 w-14 rounded-sm bg-foreground/25" />
          <div className="grid grid-cols-3 gap-1.5">
            <div className="space-y-1">
              <div className="h-7 rounded-sm bg-border/80" />
              <div className="h-1 w-full rounded-sm bg-border" />
            </div>
            <div className="space-y-1">
              <div className="h-7 rounded-sm bg-border/80" />
              <div className="h-1 w-4/5 rounded-sm bg-border" />
            </div>
            <div className="space-y-1">
              <div className="h-7 rounded-sm bg-border/80" />
              <div className="h-1 w-3/4 rounded-sm bg-border" />
            </div>
          </div>
        </div>
      );
    case "collection":
      return (
        <div className="grid h-16 w-full grid-cols-5 gap-1.5 rounded-md border border-border bg-muted/50 p-2">
          <div className="col-span-2 flex flex-col justify-end rounded-sm bg-border/85 p-1">
            <div className="h-1.5 w-3/4 rounded-sm bg-card" />
          </div>
          <div className="col-span-3 grid grid-cols-2 gap-1">
            <div className="rounded-sm bg-border/70" />
            <div className="rounded-sm bg-border/70" />
            <div className="rounded-sm bg-border/70" />
            <div className="rounded-sm bg-border/70" />
          </div>
        </div>
      );
    case "lookbook":
      return (
        <div className="grid h-16 w-full grid-cols-3 gap-1.5 rounded-md border border-border bg-muted/50 p-2">
          <div className="col-span-2 rounded-sm bg-border/85" />
          <div className="grid grid-rows-2 gap-1">
            <div className="rounded-sm bg-border/70" />
            <div className="rounded-sm bg-border/70" />
          </div>
        </div>
      );
    case "metrics_strip":
      return (
        <div className="grid h-16 w-full grid-cols-4 items-center gap-1.5 rounded-md border border-border bg-muted/50 p-2">
          {[0, 1, 2, 3].map((slot) => (
            <div
              key={slot}
              className="flex h-10 flex-col items-center justify-center gap-1 rounded-sm border border-border bg-card px-1"
            >
              <div className="h-2 w-5 rounded-sm bg-foreground/25" />
              <div className="h-1 w-6 rounded-sm bg-border" />
            </div>
          ))}
        </div>
      );
    case "sku_matrix":
      return (
        <div className="flex h-16 w-full flex-col justify-between rounded-md border border-border bg-muted/50 p-2">
          <div className="grid grid-cols-4 gap-1">
            <div className="col-span-2 h-2 rounded-sm bg-foreground/25" />
            <div className="h-2 rounded-sm bg-border" />
            <div className="h-2 rounded-sm bg-border" />
          </div>
          {[0, 1, 2].map((row) => (
            <div key={row} className="grid grid-cols-4 gap-1 border-t border-border pt-1">
              <div className="col-span-2 h-1.5 rounded-sm bg-border/90" />
              <div className="h-1.5 rounded-sm bg-border/70" />
              <div className="h-1.5 rounded-sm bg-brand/30" />
            </div>
          ))}
        </div>
      );
    case "voucher_strip":
      return (
        <div className="grid h-16 w-full grid-cols-2 items-center gap-1.5 rounded-md border border-border bg-muted/50 p-2">
          {[0, 1].map((slot) => (
            <div
              key={slot}
              className="flex h-11 flex-col justify-between rounded-sm border border-dashed border-input bg-card p-1.5"
            >
              <div className="h-1.5 w-10 rounded-sm bg-brand/40" />
              <div className="flex items-center justify-between gap-1">
                <div className="h-1.5 w-8 rounded-sm bg-border" />
                <div className="h-2.5 w-5 rounded-sm bg-primary/30" />
              </div>
            </div>
          ))}
        </div>
      );
    case "banner":
      return (
        <div className="flex h-16 w-full items-center justify-between gap-2 rounded-md border border-border bg-primary/10 px-3 py-2">
          <div className="flex-1 space-y-1.5">
            <div className="h-2 w-4/5 rounded-sm bg-foreground/30" />
            <div className="h-1.5 w-3/5 rounded-sm bg-foreground/15" />
          </div>
          <div className="h-4 w-10 shrink-0 rounded-sm bg-primary/35" />
        </div>
      );
    case "testimonials":
      return (
        <div className="grid h-16 w-full grid-cols-2 gap-1.5 rounded-md border border-border bg-muted/50 p-2">
          {[0, 1].map((slot) => (
            <div
              key={slot}
              className="flex flex-col justify-between rounded-sm border border-border bg-card p-1.5"
            >
              <div className="space-y-1">
                <div className="h-1.5 w-full rounded-sm bg-border" />
                <div className="h-1.5 w-3/4 rounded-sm bg-border" />
              </div>
              <div className="flex items-center gap-1">
                <div className="size-2.5 rounded-full bg-border" />
                <div className="h-1 w-8 rounded-sm bg-foreground/20" />
              </div>
            </div>
          ))}
        </div>
      );
    case "text":
      return (
        <div className="flex h-16 w-full flex-col justify-center gap-1.5 rounded-md border border-border bg-muted/50 p-2.5">
          <div className="h-2 w-1/2 rounded-sm bg-foreground/25" />
          <div className="h-1.5 w-full rounded-sm bg-border" />
          <div className="h-1.5 w-11/12 rounded-sm bg-border" />
          <div className="h-1.5 w-3/4 rounded-sm bg-border" />
        </div>
      );
    case "policies":
      return (
        <div className="flex h-16 w-full flex-col justify-between rounded-md border border-border bg-muted/50 p-2">
          {[0, 1, 2].map((row) => (
            <div key={row} className="flex items-center gap-1.5">
              <div className="size-2.5 shrink-0 rounded-full bg-brand/35" />
              <div className="h-1.5 flex-1 rounded-sm bg-border" />
            </div>
          ))}
        </div>
      );
  }
}

export function AddSectionPicker({
  open,
  onOpenChange,
  limitContext,
  onSelectType,
}: AddSectionPickerProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Chọn khối muốn thêm</DialogTitle>
          <DialogDescription>
            Thêm khối vào <strong>{limitContext.pageLabel}</strong> (
            <span className="tabular-nums">
              {limitContext.pageSectionCount}/{limitContext.pageMaxSections}
            </span>{" "}
            khối trên trang ·{" "}
            <span className="tabular-nums">
              {limitContext.totalSectionCount}/{limitContext.maxTotalSections}
            </span>{" "}
            khối toàn website).
          </DialogDescription>
        </DialogHeader>

        <div className="max-h-96 overflow-y-auto pr-1 sm:max-h-128">
          <div className="grid grid-cols-2 gap-2.5 md:grid-cols-3">
            {SECTION_V2_TYPE_ORDER.map((type) => {
              const meta = SECTION_V2_TYPE_META[type];
              const disableReason = getSectionTypeDisableReason(type, limitContext);
              const isDisabled = Boolean(disableReason);

              return (
                <button
                  key={type}
                  type="button"
                  disabled={isDisabled}
                  onClick={() => {
                    if (isDisabled) return;
                    onSelectType(type);
                    onOpenChange(false);
                  }}
                  className={cn(
                    "flex min-h-10 flex-col gap-2 rounded-xl border p-2.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    isDisabled
                      ? "cursor-not-allowed border-border bg-muted/40 opacity-55"
                      : "cursor-pointer border-border bg-card hover:border-brand hover:bg-muted/30"
                  )}
                >
                  <div aria-hidden="true" className="w-full">
                    <SectionLayoutSketch type={type} />
                  </div>
                  <div className="min-w-0 space-y-0.5">
                    <div className="text-sm font-semibold text-foreground">{meta.label}</div>
                    <p className="line-clamp-2 text-xs leading-snug text-muted-foreground">
                      {meta.description}
                    </p>
                    {disableReason ? (
                      <p className="pt-0.5 text-xs font-medium text-badge-warning-ink">
                        {disableReason}
                      </p>
                    ) : null}
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
