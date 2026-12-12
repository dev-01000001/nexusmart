"use client";

import React, { useRef, useState } from "react";
import Link from "next/link";
import { ArrowDown, ArrowUp, ExternalLink, Plus, Trash2 } from "lucide-react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import type { GatewayCollection, GatewaySitePage } from "@/lib/gateway-types";
import type {
  SiteFooterColumn,
  SiteNavigationConfig,
  SiteNavigationLink,
  SiteNavigationLinkKind,
} from "@/lib/site/types";
import type { GwSellerProduct } from "@/features/seller/sellerApiTypes";
import type { SiteHeaderStyle } from "@/features/site/templateTypes";
import {
  BUILTIN_NAV_OPTIONS,
  MAX_NAV_COLUMN_TITLE_RUNES,
  MAX_NAV_FOOTER_COLUMNS,
  MAX_NAV_FOOTER_LINKS_PER_COLUMN,
  MAX_NAV_HEADER_LINKS,
  MAX_NAV_LABEL_RUNES,
  NAV_LINK_KIND_OPTIONS,
  checkUnsafeText,
  createDefaultFooterColumn,
  createDefaultNavigationLink,
  resolveNavigationLinkHref,
  validateExternalNavUrlStrict,
} from "./siteEditorUtils";
import {
  navAddHeaderLink,
  navAvailablePagesForHeader,
  navCreatePageHeaderLink,
  navDefaultHeaderNote,
  navDeleteHeaderLink,
  navEditableHeader,
  navHasHeaderPageTarget,
  navIsUsingDefaultHeader,
  navMoveHeaderLink,
  navUpdateHeaderLink,
  navVisibleLabelError,
  navVisibleTargetError,
} from "./navEditorUtils";

const MANUAL_SLUG_VALUE = "__manual_slug__";
const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export interface SiteNavigationEditorProps {
  navigation: SiteNavigationConfig | undefined;
  onChange: (next: SiteNavigationConfig) => void;
  sitePages: GatewaySitePage[];
  collections: GatewayCollection[];
  products: GwSellerProduct[];
  headerStyle?: SiteHeaderStyle;
  disabled?: boolean;
}

function pageStatusSuffix(status: string): string {
  switch (status.toUpperCase()) {
    case "PUBLISHED":
      return "";
    case "HIDDEN":
      return " (Đang ẩn)";
    default:
      return " (Bản nháp)";
  }
}

function getLinkTargetError(link: SiteNavigationLink): string | null {
  const target = link.target.trim();
  if (!target) return "Vui lòng chọn hoặc nhập đích đến cho liên kết.";
  if (link.kind === "external") {
    return validateExternalNavUrlStrict(target);
  }
  if (link.kind === "builtin") {
    const valid = BUILTIN_NAV_OPTIONS.some((opt) => opt.value === target);
    return valid ? null : "Đường dẫn có sẵn không hợp lệ.";
  }
  if (target.length > 80 || !SLUG_RE.test(target)) {
    return "Đường dẫn (slug) chỉ gồm chữ thường không dấu, số và dấu gạch ngang (1–80 ký tự).";
  }
  return null;
}

interface NavigationLinkRowProps {
  idPrefix: string;
  link: SiteNavigationLink;
  index: number;
  total: number;
  canDelete: boolean;
  sitePages: GatewaySitePage[];
  collections: GatewayCollection[];
  products: GwSellerProduct[];
  disabled?: boolean;
  onChange: (updated: SiteNavigationLink) => void;
  onMove: (delta: -1 | 1) => void;
  onDelete: () => void;
}

function NavigationLinkRow({
  idPrefix,
  link,
  index,
  total,
  canDelete,
  sitePages,
  collections,
  products,
  disabled,
  onChange,
  onMove,
  onDelete,
}: NavigationLinkRowProps) {
  const [labelTouched, setLabelTouched] = useState(false);
  const [targetTouched, setTargetTouched] = useState(false);
  const [kindSelected, setKindSelected] = useState(false);
  const skipNextSelectCloseTouchRef = useRef(false);

  const labelUnsafe = checkUnsafeText(link.label);
  const rawLabelError = !link.label.trim()
    ? "Vui lòng nhập tên hiển thị."
    : Array.from(link.label).length > MAX_NAV_LABEL_RUNES
      ? `Tên hiển thị tối đa ${MAX_NAV_LABEL_RUNES} ký tự.`
      : labelUnsafe
        ? `Nội dung bị chặn vì ${labelUnsafe}.`
        : null;
  const labelError = navVisibleLabelError(rawLabelError, link.label, labelTouched);
  const rawTargetError = getLinkTargetError(link);
  const targetError = navVisibleTargetError(rawTargetError, link.target, targetTouched);
  const resolved = resolveNavigationLinkHref(link);

  const validPages = sitePages.filter((p) => Boolean(p.slug?.trim()));
  const validCollections = collections.filter((c) => Boolean(c.slug?.trim()));
  const validProducts = products.filter(
    (p): p is GwSellerProduct & { slug: string } =>
      typeof p.slug === "string" && p.slug.trim().length > 0
  );

  const handleTargetSelectOpenChange = (open: boolean) => {
    if (!open) {
      if (skipNextSelectCloseTouchRef.current) {
        skipNextSelectCloseTouchRef.current = false;
      } else {
        setTargetTouched(true);
      }
    }
  };

  const handleKindChange = (nextKind: SiteNavigationLinkKind) => {
    let nextTarget = "";
    let nextLabel = link.label;
    if (nextKind === "builtin") {
      nextTarget = "/products";
    } else if (nextKind === "page") {
      const first = validPages.find((p) => p.status.toUpperCase() === "PUBLISHED") ?? validPages[0];
      nextTarget = first?.slug ?? "";
      if (!nextLabel.trim() && first?.title) nextLabel = first.title.slice(0, MAX_NAV_LABEL_RUNES);
    } else if (nextKind === "collection") {
      const first = validCollections.find((c) => c.is_visible) ?? validCollections[0];
      nextTarget = first?.slug ?? "";
      if (!nextLabel.trim() && first?.title) nextLabel = first.title.slice(0, MAX_NAV_LABEL_RUNES);
    } else if (nextKind === "product") {
      const first = validProducts[0];
      nextTarget = first?.slug ?? "";
      if (!nextLabel.trim() && first?.name) nextLabel = first.name.slice(0, MAX_NAV_LABEL_RUNES);
    }
    setKindSelected(true);
    setTargetTouched(false);
    onChange({
      ...link,
      kind: nextKind,
      label: nextLabel,
      target: nextTarget,
      open_in_new_tab: nextKind === "external" ? true : false,
    });
  };

  const renderTargetField = () => {
    const targetInputId = `${idPrefix}-target`;

    if (link.kind === "builtin") {
      const currentVal = BUILTIN_NAV_OPTIONS.some((o) => o.value === link.target)
        ? link.target
        : "/products";
      return (
        <Field className="gap-1.5">
          <FieldLabel htmlFor={targetInputId} className="text-xs font-medium">
            Đích đến
          </FieldLabel>
          <Select
            value={currentVal}
            disabled={disabled}
            onOpenChange={handleTargetSelectOpenChange}
            onValueChange={(val) => onChange({ ...link, target: val })}
          >
            <SelectTrigger id={targetInputId} size="sm" className="w-full bg-card">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {BUILTIN_NAV_OPTIONS.map((opt) => (
                <SelectItem key={opt.value} value={opt.value}>
                  {opt.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {targetError ? <FieldError className="text-xs">{targetError}</FieldError> : null}
        </Field>
      );
    }

    if (link.kind === "page") {
      const inList = validPages.some((p) => p.slug === link.target);
      const selectVal = inList ? link.target : MANUAL_SLUG_VALUE;
      return (
        <Field className="gap-1.5">
          <div className="flex items-center justify-between gap-2">
            <FieldLabel htmlFor={targetInputId} className="text-xs font-medium">
              Trang nội dung đích
            </FieldLabel>
            <Link
              href="/seller/site/pages"
              className="text-xs font-medium text-brand hover:underline"
            >
              Quản lý trang
            </Link>
          </div>
          {validPages.length > 0 ? (
            <Select
              value={selectVal}
              disabled={disabled}
              onOpenChange={handleTargetSelectOpenChange}
              onValueChange={(val) => {
                if (val === MANUAL_SLUG_VALUE) {
                  skipNextSelectCloseTouchRef.current = true;
                  setTargetTouched(false);
                  onChange({ ...link, target: "" });
                  return;
                }
                const picked = validPages.find((p) => p.slug === val);
                onChange({
                  ...link,
                  target: val,
                  label:
                    link.label.trim() === "" || link.label === "Trang nội dung"
                      ? (picked?.title ?? link.label).slice(0, MAX_NAV_LABEL_RUNES)
                      : link.label,
                });
              }}
            >
              <SelectTrigger id={targetInputId} size="sm" className="w-full bg-card">
                <SelectValue placeholder="Chọn trang nội dung" />
              </SelectTrigger>
              <SelectContent>
                {validPages.map((p) => (
                  <SelectItem key={p.id} value={p.slug}>
                    {p.title} ({p.slug}){pageStatusSuffix(p.status)}
                  </SelectItem>
                ))}
                <SelectItem value={MANUAL_SLUG_VALUE}>Nhập đường dẫn (slug) thủ công...</SelectItem>
              </SelectContent>
            </Select>
          ) : null}
          {validPages.length === 0 || selectVal === MANUAL_SLUG_VALUE ? (
            <Input
              id={validPages.length === 0 ? targetInputId : `${targetInputId}-manual`}
              type="text"
              value={link.target}
              maxLength={80}
              disabled={disabled}
              onChange={(e) => onChange({ ...link, target: e.target.value.toLowerCase() })}
              onBlur={() => setTargetTouched(true)}
              placeholder="Ví dụ: huong-dan-bao-quan"
              className="h-8 bg-card font-mono text-xs"
            />
          ) : null}
          {targetError ? <FieldError className="text-xs">{targetError}</FieldError> : null}
        </Field>
      );
    }

    if (link.kind === "collection") {
      const inList = validCollections.some((c) => c.slug === link.target);
      const selectVal = inList ? link.target : MANUAL_SLUG_VALUE;
      return (
        <Field className="gap-1.5">
          <div className="flex items-center justify-between gap-2">
            <FieldLabel htmlFor={targetInputId} className="text-xs font-medium">
              Bộ sưu tập đích
            </FieldLabel>
            <Link
              href="/seller/products/collections/new"
              className="text-xs font-medium text-brand hover:underline"
            >
              Tạo bộ sưu tập
            </Link>
          </div>
          {validCollections.length > 0 ? (
            <Select
              value={selectVal}
              disabled={disabled}
              onOpenChange={handleTargetSelectOpenChange}
              onValueChange={(val) => {
                if (val === MANUAL_SLUG_VALUE) {
                  skipNextSelectCloseTouchRef.current = true;
                  setTargetTouched(false);
                  onChange({ ...link, target: "" });
                  return;
                }
                const picked = validCollections.find((c) => c.slug === val);
                onChange({
                  ...link,
                  target: val,
                  label:
                    link.label.trim() === "" || link.label === "Bộ sưu tập"
                      ? (picked?.title ?? link.label).slice(0, MAX_NAV_LABEL_RUNES)
                      : link.label,
                });
              }}
            >
              <SelectTrigger id={targetInputId} size="sm" className="w-full bg-card">
                <SelectValue placeholder="Chọn bộ sưu tập" />
              </SelectTrigger>
              <SelectContent>
                {validCollections.map((c) => (
                  <SelectItem key={c.id} value={c.slug}>
                    {c.title} ({c.slug}){c.is_visible ? "" : " (Đang ẩn)"}
                  </SelectItem>
                ))}
                <SelectItem value={MANUAL_SLUG_VALUE}>Nhập đường dẫn (slug) thủ công...</SelectItem>
              </SelectContent>
            </Select>
          ) : null}
          {validCollections.length === 0 || selectVal === MANUAL_SLUG_VALUE ? (
            <Input
              id={validCollections.length === 0 ? targetInputId : `${targetInputId}-manual`}
              type="text"
              value={link.target}
              maxLength={80}
              disabled={disabled}
              onChange={(e) => onChange({ ...link, target: e.target.value.toLowerCase() })}
              onBlur={() => setTargetTouched(true)}
              placeholder="Ví dụ: gom-tuyen-chon"
              className="h-8 bg-card font-mono text-xs"
            />
          ) : null}
          {targetError ? <FieldError className="text-xs">{targetError}</FieldError> : null}
        </Field>
      );
    }

    if (link.kind === "product") {
      const inList = validProducts.some((p) => p.slug === link.target);
      const selectVal = inList ? link.target : MANUAL_SLUG_VALUE;
      return (
        <Field className="gap-1.5">
          <FieldLabel htmlFor={targetInputId} className="text-xs font-medium">
            Sản phẩm đích
          </FieldLabel>
          {validProducts.length > 0 ? (
            <Select
              value={selectVal}
              disabled={disabled}
              onOpenChange={handleTargetSelectOpenChange}
              onValueChange={(val) => {
                if (val === MANUAL_SLUG_VALUE) {
                  skipNextSelectCloseTouchRef.current = true;
                  setTargetTouched(false);
                  onChange({ ...link, target: "" });
                  return;
                }
                const picked = validProducts.find((p) => p.slug === val);
                onChange({
                  ...link,
                  target: val,
                  label:
                    link.label.trim() === "" || link.label === "Sản phẩm"
                      ? (picked?.name ?? link.label).slice(0, MAX_NAV_LABEL_RUNES)
                      : link.label,
                });
              }}
            >
              <SelectTrigger id={targetInputId} size="sm" className="w-full bg-card">
                <SelectValue placeholder="Chọn sản phẩm" />
              </SelectTrigger>
              <SelectContent>
                {validProducts.map((p) => (
                  <SelectItem key={p.id} value={p.slug}>
                    {p.name}
                  </SelectItem>
                ))}
                <SelectItem value={MANUAL_SLUG_VALUE}>Nhập đường dẫn (slug) thủ công...</SelectItem>
              </SelectContent>
            </Select>
          ) : null}
          {validProducts.length === 0 || selectVal === MANUAL_SLUG_VALUE ? (
            <Input
              id={validProducts.length === 0 ? targetInputId : `${targetInputId}-manual`}
              type="text"
              value={link.target}
              maxLength={80}
              disabled={disabled}
              onChange={(e) => onChange({ ...link, target: e.target.value.toLowerCase() })}
              onBlur={() => setTargetTouched(true)}
              placeholder="Nhập slug sản phẩm"
              className="h-8 bg-card font-mono text-xs"
            />
          ) : null}
          {targetError ? <FieldError className="text-xs">{targetError}</FieldError> : null}
        </Field>
      );
    }

    return (
      <Field className="gap-1.5">
        <FieldLabel htmlFor={targetInputId} className="text-xs font-medium">
          Liên kết ngoài (https://)
        </FieldLabel>
        <Input
          id={targetInputId}
          type="url"
          value={link.target}
          maxLength={500}
          disabled={disabled}
          onChange={(e) => onChange({ ...link, target: e.target.value })}
          onBlur={() => setTargetTouched(true)}
          placeholder="https://example.com"
          className="h-8 bg-card text-xs"
        />
        {targetError ? <FieldError className="text-xs">{targetError}</FieldError> : null}
      </Field>
    );
  };

  return (
    <div className="space-y-3 rounded-xl border border-border bg-muted/30 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Badge variant="neutral" className="tabular-nums">
            #{index + 1}
          </Badge>
          {resolved ? (
            <span className="inline-flex items-center gap-1 truncate font-mono text-xs text-muted-foreground">
              <span>{resolved.href}</span>
              {resolved.external ? (
                <ExternalLink className="size-3 shrink-0" aria-hidden="true" />
              ) : null}
            </span>
          ) : null}
        </div>
        <div className="flex items-center gap-1">
          <Button
            type="button"
            variant="outline"
            size="icon-xs"
            disabled={disabled || index === 0}
            onClick={() => onMove(-1)}
            aria-label="Di chuyển mục lên trên"
          >
            <ArrowUp className="size-3" aria-hidden="true" />
          </Button>
          <Button
            type="button"
            variant="outline"
            size="icon-xs"
            disabled={disabled || index === total - 1}
            onClick={() => onMove(1)}
            aria-label="Di chuyển mục xuống dưới"
          >
            <ArrowDown className="size-3" aria-hidden="true" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            disabled={disabled || !canDelete}
            onClick={onDelete}
            aria-label="Xóa mục điều hướng"
            className="text-destructive hover:text-destructive"
          >
            <Trash2 className="size-3" aria-hidden="true" />
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field className="gap-1.5">
          <div className="flex items-center justify-between gap-2">
            <FieldLabel htmlFor={`${idPrefix}-label`} className="text-xs font-medium">
              Tên hiển thị
            </FieldLabel>
            <span className="text-xs text-muted-foreground tabular-nums">
              {Array.from(link.label).length}/{MAX_NAV_LABEL_RUNES}
            </span>
          </div>
          <Input
            id={`${idPrefix}-label`}
            type="text"
            value={link.label}
            maxLength={MAX_NAV_LABEL_RUNES}
            disabled={disabled}
            onChange={(e) => onChange({ ...link, label: e.target.value })}
            onBlur={() => setLabelTouched(true)}
            placeholder="Ví dụ: Bộ sưu tập"
            className="h-8 bg-card text-sm"
          />
          {labelError ? <FieldError className="text-xs">{labelError}</FieldError> : null}
        </Field>

        <Field className="gap-1.5">
          <FieldLabel htmlFor={`${idPrefix}-kind`} className="text-xs font-medium">
            Loại liên kết
          </FieldLabel>
          <Select
            value={link.kind}
            disabled={disabled}
            onValueChange={(val) => handleKindChange(val as SiteNavigationLinkKind)}
          >
            <SelectTrigger
              id={`${idPrefix}-kind`}
              size="sm"
              className="w-full bg-card"
              onBlur={(e) => {
                if (!kindSelected) return;
                const nextFocus = e.relatedTarget as HTMLElement | null;
                if (
                  nextFocus &&
                  (nextFocus.id === `${idPrefix}-target` ||
                    nextFocus.id === `${idPrefix}-target-manual` ||
                    Boolean(nextFocus.closest('[data-slot="select-content"]')))
                ) {
                  return;
                }
                setTargetTouched(true);
              }}
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {NAV_LINK_KIND_OPTIONS.map((opt) => (
                <SelectItem key={opt.value} value={opt.value}>
                  {opt.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
      </div>

      {renderTargetField()}

      {link.kind === "external" ? (
        <div className="flex items-center justify-between gap-2 pt-0.5">
          <label
            htmlFor={`${idPrefix}-newtab`}
            className="text-xs font-medium text-muted-foreground"
          >
            Mở liên kết trong tab mới
          </label>
          <Switch
            id={`${idPrefix}-newtab`}
            checked={Boolean(link.open_in_new_tab)}
            disabled={disabled}
            onCheckedChange={(checked) => onChange({ ...link, open_in_new_tab: checked })}
          />
        </div>
      ) : null}
    </div>
  );
}

export function SiteNavigationEditor({
  navigation,
  onChange,
  sitePages,
  collections,
  products,
  headerStyle,
  disabled = false,
}: SiteNavigationEditorProps) {
  const [confirmResetHeader, setConfirmResetHeader] = useState(false);
  const header = navigation?.header ?? [];
  const footerColumns = navigation?.footer_columns ?? [];
  const isUsingDefaultHeader = navIsUsingDefaultHeader(header);
  const editableHeader = navEditableHeader(header);
  const availablePagesForHeader = navAvailablePagesForHeader(sitePages, header);

  const updateHeader = (nextHeader: SiteNavigationLink[]) => {
    onChange({ header: nextHeader, footer_columns: footerColumns });
  };

  const updateFooterColumns = (nextCols: SiteFooterColumn[]) => {
    onChange({ header, footer_columns: nextCols });
  };

  const handleAddHeaderLink = () => {
    if (editableHeader.length >= MAX_NAV_HEADER_LINKS) return;
    updateHeader(navAddHeaderLink(header));
  };

  const handleQuickAddHeaderPage = (slug: string) => {
    if (editableHeader.length >= MAX_NAV_HEADER_LINKS) return;
    const picked = availablePagesForHeader.find((p) => p.slug === slug);
    if (!picked || navHasHeaderPageTarget(header, picked.slug)) return;
    const link = navCreatePageHeaderLink(header, {
      slug: picked.slug,
      title: picked.title,
    });
    updateHeader(navAddHeaderLink(header, link));
  };

  const handleMoveHeaderLink = (idx: number, delta: -1 | 1) => {
    const moved = navMoveHeaderLink(header, idx, delta);
    if (!moved) return;
    updateHeader(moved);
  };

  const handleAddFooterColumn = () => {
    if (footerColumns.length >= MAX_NAV_FOOTER_COLUMNS) return;
    updateFooterColumns([...footerColumns, createDefaultFooterColumn(footerColumns.length)]);
  };

  const handleMoveFooterColumn = (colIdx: number, delta: -1 | 1) => {
    const target = colIdx + delta;
    if (target < 0 || target >= footerColumns.length) return;
    const copy = [...footerColumns];
    const [moved] = copy.splice(colIdx, 1);
    copy.splice(target, 0, moved);
    updateFooterColumns(copy);
  };

  const handleUpdateColumn = (colIdx: number, updated: SiteFooterColumn) => {
    updateFooterColumns(footerColumns.map((col, idx) => (idx === colIdx ? updated : col)));
  };

  return (
    <div className="space-y-4">
      {/* Header Navigation Card */}
      <Card>
        <CardHeader>
          <CardTitle>Menu đầu trang</CardTitle>
          <CardDescription>
            Tùy chỉnh tối đa {MAX_NAV_HEADER_LINKS} liên kết hiển thị trên thanh điều hướng đầu
            trang và trình đơn di động. Để trống để dùng menu mặc định.
          </CardDescription>
          <CardAction>
            <Badge variant="neutral" className="tabular-nums">
              {editableHeader.length}/{MAX_NAV_HEADER_LINKS} mục
            </Badge>
          </CardAction>
        </CardHeader>

        <CardContent className="space-y-3">
          {isUsingDefaultHeader ? (
            <p className="rounded-xl border border-dashed border-border bg-muted/25 px-3.5 py-2.5 text-xs leading-relaxed text-muted-foreground">
              {navDefaultHeaderNote(headerStyle)}
            </p>
          ) : null}

          <div className="space-y-2.5">
            {editableHeader.map((link, idx) => (
              <NavigationLinkRow
                key={link.id}
                idPrefix={`header-nav-${idx}`}
                link={link}
                index={idx}
                total={editableHeader.length}
                canDelete={true}
                sitePages={sitePages}
                collections={collections}
                products={products}
                disabled={disabled}
                onChange={(updated) => updateHeader(navUpdateHeaderLink(header, idx, updated))}
                onMove={(delta) => handleMoveHeaderLink(idx, delta)}
                onDelete={() => updateHeader(navDeleteHeaderLink(header, idx))}
              />
            ))}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={disabled || editableHeader.length >= MAX_NAV_HEADER_LINKS}
                onClick={handleAddHeaderLink}
              >
                <Plus className="size-3.5" aria-hidden="true" />
                <span>Thêm mục menu</span>
              </Button>
              {availablePagesForHeader.length > 0 &&
              editableHeader.length < MAX_NAV_HEADER_LINKS ? (
                <Select value="" disabled={disabled} onValueChange={handleQuickAddHeaderPage}>
                  <SelectTrigger
                    size="sm"
                    aria-label="Thêm trang nội dung vào menu"
                    className="max-w-full bg-card"
                  >
                    <SelectValue placeholder="Thêm trang nội dung vào menu" />
                  </SelectTrigger>
                  <SelectContent>
                    {availablePagesForHeader.map((p) => (
                      <SelectItem key={p.id} value={p.slug}>
                        {p.title} ({p.slug}){pageStatusSuffix(p.status)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              ) : null}
            </div>
            {!isUsingDefaultHeader ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={disabled}
                onClick={() => setConfirmResetHeader(true)}
                className="text-muted-foreground"
              >
                Dùng lại menu mặc định
              </Button>
            ) : null}
          </div>
        </CardContent>
      </Card>

      <AlertDialog open={confirmResetHeader} onOpenChange={setConfirmResetHeader}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Dùng lại menu mặc định?</AlertDialogTitle>
            <AlertDialogDescription>
              Các mục menu riêng bạn đã chỉnh trong bản nháp sẽ được đặt lại về trống để website
              hiển thị lại 4 mục mặc định (Sản phẩm, Flash Sale, Mã giảm giá, Giới thiệu).
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={disabled}>Hủy</AlertDialogCancel>
            <AlertDialogAction
              disabled={disabled}
              onClick={() => {
                updateHeader([]);
                setConfirmResetHeader(false);
              }}
            >
              Dùng lại menu mặc định
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Footer Columns Card */}
      <Card>
        <CardHeader>
          <CardTitle>Cột liên kết chân trang</CardTitle>
          <CardDescription>
            Tạo tối đa {MAX_NAV_FOOTER_COLUMNS} cột, mỗi cột chứa từ 1 đến{" "}
            {MAX_NAV_FOOTER_LINKS_PER_COLUMN} liên kết. Để trống để giữ chân trang mặc định của mẫu
            giao diện.
          </CardDescription>
          <CardAction>
            <Badge variant="neutral" className="tabular-nums">
              {footerColumns.length}/{MAX_NAV_FOOTER_COLUMNS} cột
            </Badge>
          </CardAction>
        </CardHeader>

        <CardContent className="space-y-4">
          {footerColumns.length === 0 ? (
            <div className="rounded-xl border border-dashed border-border bg-muted/25 p-4 text-sm text-muted-foreground">
              <p className="font-medium text-foreground">Đang dùng chân trang mặc định</p>
              <p className="mt-1 text-xs leading-relaxed">
                Thêm cột chân trang để giới thiệu trang chính sách, hướng dẫn bảo quản, bộ sưu tập
                hoặc liên kết hỗ trợ khách hàng.
              </p>
              <div className="mt-3">
                <Button type="button" size="sm" disabled={disabled} onClick={handleAddFooterColumn}>
                  <Plus className="size-3.5" aria-hidden="true" />
                  <span>Thêm cột chân trang</span>
                </Button>
              </div>
            </div>
          ) : (
            <>
              <div className="space-y-4">
                {footerColumns.map((col, colIdx) => {
                  const colTitleUnsafe = checkUnsafeText(col.title);
                  const colTitleError = !col.title.trim()
                    ? "Vui lòng nhập tiêu đề cột."
                    : colTitleUnsafe
                      ? `Nội dung bị chặn vì ${colTitleUnsafe}.`
                      : null;

                  return (
                    <div
                      key={`footer-col-${colIdx}`}
                      className="space-y-3 rounded-xl border border-border bg-card p-3.5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-sm font-semibold text-foreground">
                          Cột chân trang {colIdx + 1}
                        </span>
                        <div className="flex items-center gap-1">
                          <Button
                            type="button"
                            variant="outline"
                            size="icon-xs"
                            disabled={disabled || colIdx === 0}
                            onClick={() => handleMoveFooterColumn(colIdx, -1)}
                            aria-label="Di chuyển cột lên trên"
                          >
                            <ArrowUp className="size-3" aria-hidden="true" />
                          </Button>
                          <Button
                            type="button"
                            variant="outline"
                            size="icon-xs"
                            disabled={disabled || colIdx === footerColumns.length - 1}
                            onClick={() => handleMoveFooterColumn(colIdx, 1)}
                            aria-label="Di chuyển cột xuống dưới"
                          >
                            <ArrowDown className="size-3" aria-hidden="true" />
                          </Button>
                          <Button
                            type="button"
                            variant="ghost"
                            size="xs"
                            disabled={disabled}
                            onClick={() =>
                              updateFooterColumns(footerColumns.filter((_, i) => i !== colIdx))
                            }
                            className="text-destructive hover:text-destructive"
                          >
                            <Trash2 className="size-3" aria-hidden="true" />
                            <span>Xóa cột</span>
                          </Button>
                        </div>
                      </div>

                      <Field className="gap-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <FieldLabel
                            htmlFor={`footer-col-title-${colIdx}`}
                            className="text-xs font-medium"
                          >
                            Tiêu đề cột
                          </FieldLabel>
                          <span className="text-xs text-muted-foreground tabular-nums">
                            {Array.from(col.title).length}/{MAX_NAV_COLUMN_TITLE_RUNES}
                          </span>
                        </div>
                        <Input
                          id={`footer-col-title-${colIdx}`}
                          type="text"
                          value={col.title}
                          maxLength={MAX_NAV_COLUMN_TITLE_RUNES}
                          disabled={disabled}
                          onChange={(e) =>
                            handleUpdateColumn(colIdx, { ...col, title: e.target.value })
                          }
                          placeholder="Ví dụ: Hỗ trợ khách hàng"
                          className="h-8 bg-card text-sm"
                        />
                        {colTitleError ? (
                          <FieldError className="text-xs">{colTitleError}</FieldError>
                        ) : null}
                      </Field>

                      <div className="space-y-2.5">
                        {col.links.map((link, linkIdx) => (
                          <NavigationLinkRow
                            key={link.id}
                            idPrefix={`footer-col-${colIdx}-link-${linkIdx}`}
                            link={link}
                            index={linkIdx}
                            total={col.links.length}
                            canDelete={col.links.length > 1}
                            sitePages={sitePages}
                            collections={collections}
                            products={products}
                            disabled={disabled}
                            onChange={(updated) =>
                              handleUpdateColumn(colIdx, {
                                ...col,
                                links: col.links.map((it, i) => (i === linkIdx ? updated : it)),
                              })
                            }
                            onMove={(delta) => {
                              const target = linkIdx + delta;
                              if (target < 0 || target >= col.links.length) return;
                              const copy = [...col.links];
                              const [moved] = copy.splice(linkIdx, 1);
                              copy.splice(target, 0, moved);
                              handleUpdateColumn(colIdx, { ...col, links: copy });
                            }}
                            onDelete={() => {
                              if (col.links.length <= 1) return;
                              handleUpdateColumn(colIdx, {
                                ...col,
                                links: col.links.filter((_, i) => i !== linkIdx),
                              });
                            }}
                          />
                        ))}
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <Button
                          type="button"
                          variant="outline"
                          size="xs"
                          disabled={disabled || col.links.length >= MAX_NAV_FOOTER_LINKS_PER_COLUMN}
                          onClick={() => {
                            const ids = new Set(col.links.map((it) => it.id));
                            handleUpdateColumn(colIdx, {
                              ...col,
                              links: [...col.links, createDefaultNavigationLink(ids, "builtin")],
                            });
                          }}
                        >
                          <Plus className="size-3" aria-hidden="true" />
                          <span>Thêm liên kết</span>
                        </Button>
                        <FieldDescription className="text-xs tabular-nums">
                          {col.links.length}/{MAX_NAV_FOOTER_LINKS_PER_COLUMN} liên kết (tối thiểu
                          1)
                        </FieldDescription>
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={disabled || footerColumns.length >= MAX_NAV_FOOTER_COLUMNS}
                  onClick={handleAddFooterColumn}
                >
                  <Plus className="size-3.5" aria-hidden="true" />
                  <span>Thêm cột chân trang</span>
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={disabled}
                  onClick={() => updateFooterColumns([])}
                  className="text-muted-foreground"
                >
                  Dùng lại chân trang mặc định
                </Button>
              </div>
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
