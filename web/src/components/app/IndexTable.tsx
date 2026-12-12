"use client";

import * as React from "react";
import Link from "next/link";
import { X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { TableCell, TableHead } from "@/components/ui/table";
import { cn } from "@/lib/utils";

export interface IndexTableTab {
  key: string;
  label: string;
  count?: number;
  href?: string;
}

/** Legacy selection bar contract (kept for backwards compatibility with existing callers). */
export interface IndexTableLegacySelection {
  count: number;
  actions: React.ReactNode;
  onClear: () => void;
}

/** Controlled multi-row selection contract (C9). */
export interface IndexTableRowSelection<T = unknown> {
  selectedIds: string[];
  onChange: (ids: string[]) => void;
  getRowId: (row: T) => string;
  bulkActions?: React.ReactNode;
  rows?: readonly T[];
}

export type IndexTableSelection<T = unknown> =
  IndexTableLegacySelection | IndexTableRowSelection<T>;

function isRowSelection<T>(
  selection: IndexTableSelection<T> | undefined
): selection is IndexTableRowSelection<T> {
  return Boolean(selection && "selectedIds" in selection && Array.isArray(selection.selectedIds));
}

export interface IndexTableSelectionContextValue {
  selectedIds: readonly string[];
  pageRowIds: readonly string[];
  allPageSelected: boolean;
  somePageSelected: boolean;
  isRowSelected: (id: string) => boolean;
  toggleRow: (id: string, checked?: boolean) => void;
  toggleAllOnPage: (checked?: boolean) => void;
  clearSelection: () => void;
}

const IndexTableSelectionContext = React.createContext<IndexTableSelectionContextValue | null>(
  null
);

export function useIndexTableSelection(): IndexTableSelectionContextValue | null {
  return React.useContext(IndexTableSelectionContext);
}

export interface IndexTableProps<T = unknown> {
  tabs?: IndexTableTab[];
  activeTab?: string;
  onTabChange?: (key: string) => void;
  toolbar?: React.ReactNode;
  selection?: IndexTableSelection<T>;
  footer?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}

export function IndexTable<T = unknown>({
  tabs,
  activeTab,
  onTabChange,
  toolbar,
  selection,
  footer,
  children,
  className,
}: IndexTableProps<T>) {
  const rowSel = isRowSelection(selection) ? selection : null;
  const legacySel = selection && !rowSel ? (selection as IndexTableLegacySelection) : null;

  const selectionCount = rowSel ? rowSel.selectedIds.length : (legacySel?.count ?? 0);
  const hasSelection = selectionCount > 0;
  const showHeader = hasSelection || Boolean(tabs && tabs.length > 0) || Boolean(toolbar);

  const selectionContextValue = React.useMemo<IndexTableSelectionContextValue | null>(() => {
    if (!rowSel) return null;
    const selectedSet = new Set(rowSel.selectedIds);
    const pageRowIds = (rowSel.rows ?? []).map((row) => rowSel.getRowId(row));
    const selectedOnPageCount = pageRowIds.reduce(
      (acc, id) => (selectedSet.has(id) ? acc + 1 : acc),
      0
    );
    const allPageSelected = pageRowIds.length > 0 && selectedOnPageCount === pageRowIds.length;
    const somePageSelected = selectedOnPageCount > 0 && !allPageSelected;

    return {
      selectedIds: rowSel.selectedIds,
      pageRowIds,
      allPageSelected,
      somePageSelected,
      isRowSelected: (id: string) => selectedSet.has(id),
      toggleRow: (id: string, checked?: boolean) => {
        const shouldSelect = checked !== undefined ? checked : !selectedSet.has(id);
        if (shouldSelect) {
          if (selectedSet.has(id)) return;
          rowSel.onChange([...rowSel.selectedIds, id]);
        } else {
          if (!selectedSet.has(id)) return;
          rowSel.onChange(rowSel.selectedIds.filter((item) => item !== id));
        }
      },
      toggleAllOnPage: (checked?: boolean) => {
        const shouldSelectAll = checked !== undefined ? checked : !allPageSelected;
        if (shouldSelectAll) {
          const next = [...rowSel.selectedIds];
          for (const id of pageRowIds) {
            if (!selectedSet.has(id)) next.push(id);
          }
          rowSel.onChange(next);
        } else {
          const pageSet = new Set(pageRowIds);
          rowSel.onChange(rowSel.selectedIds.filter((id) => !pageSet.has(id)));
        }
      },
      clearSelection: () => rowSel.onChange([]),
    };
  }, [rowSel]);

  const content = (
    <div className={cn("overflow-hidden rounded-xl bg-card shadow-card", className)}>
      {showHeader ? (
        <div className="flex flex-col items-stretch gap-2 border-b border-border px-3 py-2.5 md:flex-row md:items-center md:justify-between md:px-4">
          {hasSelection && (rowSel || legacySel) ? (
            <div className="flex w-full flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-sm font-semibold text-foreground tabular-nums">
                <span>
                  {rowSel ? `Đã chọn ${selectionCount}` : `Đã chọn ${selectionCount} mục`}
                </span>
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  onClick={rowSel ? () => rowSel.onChange([]) : legacySel?.onClear}
                  className="text-muted-foreground hover:text-foreground"
                >
                  <X className="size-3.5" aria-hidden="true" />
                  <span>Bỏ chọn</span>
                </Button>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {rowSel ? rowSel.bulkActions : legacySel?.actions}
              </div>
            </div>
          ) : (
            <>
              {tabs && tabs.length > 0 ? (
                <div
                  role="tablist"
                  aria-label="Bộ lọc danh sách"
                  className="flex w-full min-w-0 items-center gap-1 overflow-x-auto pb-0.5 md:w-auto md:flex-1"
                >
                  {tabs.map((tab) => {
                    const isActive = tab.key === activeTab;
                    const tabClass = cn(
                      "inline-flex h-10 shrink-0 items-center gap-1.5 rounded-md px-3 text-sm font-medium whitespace-nowrap transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring md:h-8",
                      isActive
                        ? "bg-secondary font-semibold text-foreground"
                        : "text-muted-foreground hover:bg-secondary/60 hover:text-foreground"
                    );
                    const content = (
                      <>
                        <span>{tab.label}</span>
                        {typeof tab.count === "number" ? (
                          <span className="text-xs text-muted-foreground tabular-nums">
                            {tab.count}
                          </span>
                        ) : null}
                      </>
                    );

                    if (tab.href) {
                      return (
                        <Link
                          key={tab.key}
                          href={tab.href}
                          role="tab"
                          aria-selected={isActive}
                          className={tabClass}
                        >
                          {content}
                        </Link>
                      );
                    }

                    return (
                      <button
                        key={tab.key}
                        type="button"
                        role="tab"
                        aria-selected={isActive}
                        onClick={() => onTabChange?.(tab.key)}
                        className={tabClass}
                      >
                        {content}
                      </button>
                    );
                  })}
                </div>
              ) : (
                <div className="hidden md:block md:flex-1" />
              )}

              {toolbar ? (
                <div className="flex shrink-0 flex-wrap items-center gap-2">{toolbar}</div>
              ) : null}
            </>
          )}
        </div>
      ) : null}

      <div className="min-w-0">{children}</div>

      {footer ? (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border px-4 py-3 text-sm text-muted-foreground">
          {footer}
        </div>
      ) : null}
    </div>
  );

  if (!selectionContextValue) {
    return content;
  }

  return (
    <IndexTableSelectionContext.Provider value={selectionContextValue}>
      {content}
    </IndexTableSelectionContext.Provider>
  );
}

export function IndexTableSelectAllHead({
  label = "Chọn tất cả trên trang",
  className,
}: {
  label?: string;
  className?: string;
}) {
  const ctx = useIndexTableSelection();
  if (!ctx) return null;

  const checkedState: boolean | "indeterminate" = ctx.allPageSelected
    ? true
    : ctx.somePageSelected
      ? "indeterminate"
      : false;

  return (
    <TableHead className={cn("w-10 px-3", className)}>
      <Checkbox
        checked={checkedState}
        disabled={ctx.pageRowIds.length === 0}
        aria-label={label}
        className="data-[state=indeterminate]:border-primary data-[state=indeterminate]:bg-primary data-[state=indeterminate]:text-primary-foreground"
        onCheckedChange={(value) => ctx.toggleAllOnPage(value === true)}
      />
    </TableHead>
  );
}

export function IndexTableSelectRowCell({
  rowId,
  label,
  className,
}: {
  rowId: string;
  label: string;
  className?: string;
}) {
  const ctx = useIndexTableSelection();
  if (!ctx) return null;

  return (
    <TableCell
      className={cn("w-10 px-3", className)}
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <Checkbox
        checked={ctx.isRowSelected(rowId)}
        aria-label={label}
        onCheckedChange={(value) => ctx.toggleRow(rowId, value === true)}
      />
    </TableCell>
  );
}

export function IndexTableSelectAllCheckbox({
  label = "Chọn tất cả trên trang",
  className,
}: {
  label?: string;
  className?: string;
}) {
  const ctx = useIndexTableSelection();
  if (!ctx || ctx.pageRowIds.length === 0) return null;

  const checkedState: boolean | "indeterminate" = ctx.allPageSelected
    ? true
    : ctx.somePageSelected
      ? "indeterminate"
      : false;

  return (
    <label
      className={cn(
        "inline-flex min-h-10 cursor-pointer items-center gap-2 text-xs font-medium text-muted-foreground select-none",
        className
      )}
    >
      <Checkbox
        checked={checkedState}
        aria-label={label}
        className="data-[state=indeterminate]:border-primary data-[state=indeterminate]:bg-primary data-[state=indeterminate]:text-primary-foreground"
        onCheckedChange={(value) => ctx.toggleAllOnPage(value === true)}
      />
      <span>{label}</span>
    </label>
  );
}

export function IndexTableSelectCheckbox({
  rowId,
  label,
  className,
}: {
  rowId: string;
  label: string;
  className?: string;
}) {
  const ctx = useIndexTableSelection();
  if (!ctx) return null;

  return (
    <div
      className={cn("-m-2 flex min-h-10 min-w-10 shrink-0 items-center justify-center", className)}
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <Checkbox
        checked={ctx.isRowSelected(rowId)}
        aria-label={label}
        onCheckedChange={(value) => ctx.toggleRow(rowId, value === true)}
      />
    </div>
  );
}

export interface IndexRowCardProps {
  href?: string;
  onClick?: () => void;
  media?: React.ReactNode;
  title: React.ReactNode;
  badge?: React.ReactNode;
  meta?: React.ReactNode;
  leading?: React.ReactNode;
  rowId?: string;
  selectionLabel?: string;
  className?: string;
}

export function IndexRowCard({
  href,
  onClick,
  media,
  title,
  badge,
  meta,
  leading,
  rowId,
  selectionLabel,
  className,
}: IndexRowCardProps) {
  const selectionCtx = useIndexTableSelection();
  const resolvedLeading =
    leading ??
    (selectionCtx && rowId ? (
      <IndexTableSelectCheckbox rowId={rowId} label={selectionLabel ?? `Chọn mục ${rowId}`} />
    ) : null);
  const body = (
    <div className="flex min-w-0 flex-1 items-start gap-3">
      {media ? <div className="shrink-0">{media}</div> : null}
      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex flex-wrap items-center justify-between gap-1.5">
          <div className="min-w-0 flex-1 truncate text-sm font-medium text-foreground">{title}</div>
          {badge ? <div className="shrink-0">{badge}</div> : null}
        </div>
        {meta ? (
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
            {meta}
          </div>
        ) : null}
      </div>
    </div>
  );

  return (
    <div
      className={cn(
        "flex min-h-14 items-start gap-3 border-b border-border px-4 py-3 transition-colors last:border-b-0",
        (href || onClick) && "hover:bg-accent/55",
        className
      )}
    >
      {resolvedLeading ? (
        <div
          className="shrink-0 pt-0.5"
          onClick={(e) => e.stopPropagation()}
          onKeyDown={(e) => e.stopPropagation()}
        >
          {resolvedLeading}
        </div>
      ) : null}

      {href ? (
        <Link href={href} className="flex min-w-0 flex-1 items-start">
          {body}
        </Link>
      ) : onClick ? (
        <button
          type="button"
          onClick={onClick}
          className="flex min-w-0 flex-1 items-start text-left"
        >
          {body}
        </button>
      ) : (
        body
      )}
    </div>
  );
}
