"use client";

import React, { useEffect, useMemo, useState } from "react";
import { AlertTriangle, Gift, Plus, Search } from "lucide-react";
import {
  DiscardDialog,
  EmptyState,
  ErrorState,
  IndexTable,
  MetricStrip,
  StatusBadge,
} from "@/components/app";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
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
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { formatPromotionErrorMessage } from "@/features/checkout/messages";
import { giftRuleLabel, type GwGiftProgram } from "@/features/commerce/gifts";
import { api } from "@/lib/api";
import { formatDateTimeVi, formatInt, formatVnd } from "@/lib/format";
import {
  describeGiftRule,
  giftLimitSummary,
  giftProgramPayload,
  giftProgramToForm,
  newGiftProgramForm,
  type GiftProgramForm,
} from "./giftProgramForm";
import { programStatusTone } from "./PromotionsDiscountProgramsTab";
import { foldVietnamese } from "@/lib/text";
import type { GwSellerProduct } from "./sellerApiTypes";
import { getDiscountProgramStatusMeta } from "./types";

const API = "/api/seller/gift-programs";
const STATUS_TABS = [
  { key: "ALL", label: "Tất cả" },
  { key: "ACTIVE", label: "Đang diễn ra" },
  { key: "SCHEDULED", label: "Sắp diễn ra" },
  { key: "ENDED", label: "Đã kết thúc" },
];
const LIMIT_FIELDS = [
  { key: "minOrderVnd", label: "Giá trị đơn tối thiểu (₫)", placeholder: "Không yêu cầu" },
  { key: "maxGiftsPerOrder", label: "Số quà tối đa mỗi đơn", placeholder: "Không giới hạn" },
  { key: "perUserLimit", label: "Số quà tối đa mỗi khách hàng", placeholder: "Không giới hạn" },
  { key: "totalLimit", label: "Tổng số quà của chương trình", placeholder: "Không giới hạn" },
] as const;

interface Props {
  programs: GwGiftProgram[];
  onProgramsChange: (programs: GwGiftProgram[]) => void;
  loadError: string | null;
  products: GwSellerProduct[];
  showForm: boolean;
  onShowFormChange: (open: boolean) => void;
  onNotify: (msg: string) => void;
}

export function PromotionsGiftProgramsTab({
  programs,
  onProgramsChange,
  loadError,
  products,
  showForm,
  onShowFormChange,
  onNotify,
}: Props) {
  const [listError, setListError] = useState(loadError);
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [warnings, setWarnings] = useState<string[]>([]);
  const [editing, setEditing] = useState<GwGiftProgram | null>(null);
  const [confirmEnd, setConfirmEnd] = useState<GwGiftProgram | null>(null);
  const [ending, setEnding] = useState(false);
  const [formDirty, setFormDirty] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);

  const sellable = useMemo(
    () =>
      products
        .filter((p) => p.status === "APPROVED" || p.status === "PENDING")
        .map((p) => ({ ...p, skus: (p.skus ?? []).filter((s) => s.is_active) }))
        .filter((p) => p.skus.length > 0),
    [products]
  );

  const reload = async () => {
    try {
      const res = await api<{ items: GwGiftProgram[] }>(`${API}?page=1&page_size=50`);
      onProgramsChange(res.items);
      setListError(null);
    } catch (err) {
      setListError(
        formatPromotionErrorMessage(
          err,
          "seller_discount_program",
          "Không thể tải chương trình Mua X tặng Y. Vui lòng thử lại."
        )
      );
    }
  };

  const setFormOpen = (open: boolean) => {
    if (!open) setEditing(null);
    onShowFormChange(open);
  };

  const requestCloseForm = () => {
    if (formDirty) setConfirmDiscard(true);
    else setFormOpen(false);
  };

  const handleSaved = async (program: GwGiftProgram, nextWarnings: string[]) => {
    onNotify(`Đã ${editing ? "cập nhật" : "tạo"} chương trình "${program.name}".`);
    setWarnings(nextWarnings);
    setFormOpen(false);
    await reload();
  };

  const handleEnd = async (program: GwGiftProgram) => {
    setEnding(true);
    try {
      await api(`${API}/${encodeURIComponent(program.id)}/end`, { method: "POST" });
      onNotify(`Đã kết thúc chương trình "${program.name}".`);
      await reload();
    } catch (err) {
      onNotify(
        formatPromotionErrorMessage(
          err,
          "seller_discount_program",
          "Không thể kết thúc chương trình. Vui lòng thử lại."
        )
      );
    } finally {
      setEnding(false);
      setConfirmEnd(null);
    }
  };

  if (listError) {
    return (
      <ErrorState
        title="Không thể tải chương trình Mua X tặng Y"
        description={listError}
        onRetry={() => void reload()}
      />
    );
  }

  const countOf = (status: string) => programs.filter((p) => p.status === status).length;
  const visible = programs.filter((p) => statusFilter === "ALL" || p.status === statusFilter);

  return (
    <div className="space-y-4">
      <section aria-label="Tổng hợp chương trình Mua X tặng Y">
        <MetricStrip
          items={[
            { label: "Đang diễn ra", value: formatInt(countOf("ACTIVE")) },
            { label: "Sắp diễn ra", value: formatInt(countOf("SCHEDULED")) },
            {
              label: "Quà đã tặng",
              value: formatInt(programs.reduce((sum, p) => sum + p.gifted_count, 0)),
            },
          ]}
        />
      </section>

      {warnings.length > 0 && (
        <Alert>
          <AlertTriangle className="size-4" aria-hidden="true" />
          <AlertTitle className="flex flex-wrap items-center justify-between gap-2">
            <span>Chương trình đã lưu, có điểm cần lưu ý</span>
            <Button type="button" variant="ghost" size="xs" onClick={() => setWarnings([])}>
              Ẩn thông báo
            </Button>
          </AlertTitle>
          <AlertDescription>
            <ul className="list-disc space-y-1 pl-4">
              {warnings.map((w) => (
                <li key={w}>{w}</li>
              ))}
            </ul>
          </AlertDescription>
        </Alert>
      )}

      <section aria-label="Danh sách chương trình Mua X tặng Y">
        <IndexTable
          tabs={STATUS_TABS.map((t) => ({
            ...t,
            count: t.key === "ALL" ? programs.length : countOf(t.key),
          }))}
          activeTab={statusFilter}
          onTabChange={setStatusFilter}
        >
          {visible.length === 0 ? (
            <div className="p-4">
              <EmptyState
                icon={Gift}
                title={
                  programs.length === 0
                    ? "Chưa có chương trình Mua X tặng Y"
                    : "Không có chương trình nào ở trạng thái này"
                }
                description="Tặng thêm sản phẩm khi khách hàng mua đủ số lượng, ví dụ mua 1 tặng 1 hoặc mua 2 áo tặng 1 túi vải."
                action={
                  <Button size="sm" onClick={() => setFormOpen(true)}>
                    <Plus className="size-4" aria-hidden="true" />
                    <span>Tạo chương trình</span>
                  </Button>
                }
                className="shadow-none"
              />
            </div>
          ) : (
            <ul className="divide-y divide-border">
              {visible.map((p) => (
                <GiftProgramRow
                  key={p.id}
                  program={p}
                  onEdit={() => {
                    setEditing(p);
                    onShowFormChange(true);
                  }}
                  onEnd={() => setConfirmEnd(p)}
                />
              ))}
            </ul>
          )}
        </IndexTable>
      </section>

      <Sheet
        open={showForm}
        onOpenChange={(open) => (open ? setFormOpen(true) : requestCloseForm())}
      >
        <SheetContent side="right" className="w-full overflow-y-auto sm:max-w-2xl">
          {/* Mounted per opening, so the form always starts from the program being edited. */}
          <GiftProgramFormBody
            key={editing?.id ?? "new"}
            editing={editing}
            products={sellable}
            onDirtyChange={setFormDirty}
            onCancel={requestCloseForm}
            onSaved={handleSaved}
          />
        </SheetContent>
      </Sheet>

      <DiscardDialog
        open={confirmDiscard}
        onOpenChange={setConfirmDiscard}
        description="Các thay đổi chưa được lưu trong biểu mẫu chương trình Mua X tặng Y sẽ bị mất."
        onDiscard={() => setFormOpen(false)}
      />

      <AlertDialog open={Boolean(confirmEnd)} onOpenChange={(open) => !open && setConfirmEnd(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              Kết thúc chương trình &ldquo;{confirmEnd?.name}&rdquo;?
            </AlertDialogTitle>
            <AlertDialogDescription>
              Đơn hàng mới sẽ không còn được tặng quà. Đơn đã đặt vẫn giữ nguyên quà. Chương trình
              đã kết thúc không mở lại được.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Hủy</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={ending}
              onClick={(e) => {
                e.preventDefault();
                if (confirmEnd) void handleEnd(confirmEnd);
              }}
            >
              {ending ? "Đang kết thúc..." : "Kết thúc"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function GiftProgramRow({
  program: p,
  onEdit,
  onEnd,
}: {
  program: GwGiftProgram;
  onEdit: () => void;
  onEnd: () => void;
}) {
  const productCount = new Set(p.skus.map((s) => s.product_id)).size;
  const limits = giftLimitSummary(p);
  return (
    <li className="grid gap-3 px-4 py-4 md:grid-cols-[minmax(0,1fr)_10rem_9rem_9rem] md:items-center md:gap-6 md:px-5">
      <div className="min-w-0 space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-semibold text-foreground">{p.name}</span>
          <StatusBadge tone={programStatusTone(p.status)}>
            {getDiscountProgramStatusMeta(p.status).label}
          </StatusBadge>
        </div>
        <p className="text-sm text-foreground">
          {giftRuleLabel(p)}
          {p.gift ? "" : " cùng phân loại"}
        </p>
        <p className="text-xs text-muted-foreground tabular-nums">
          {formatInt(productCount)} sản phẩm, {formatInt(p.skus.length)} phân loại
          {limits ? ` · ${limits}` : ""}
        </p>
      </div>
      <p className="text-xs text-muted-foreground tabular-nums">
        {formatDateTimeVi(p.starts_at)}
        <span className="md:block"> đến {formatDateTimeVi(p.ends_at)}</span>
      </p>
      <div className="space-y-1.5 text-sm tabular-nums">
        <p>
          <span className="text-muted-foreground">Đã tặng </span>
          <span className="font-medium text-foreground">
            {formatInt(p.gifted_count)}
            {p.total_limit > 0 ? `/${formatInt(p.total_limit)}` : ""}
          </span>
        </p>
        {p.total_limit > 0 && (
          <Progress
            value={Math.min(100, Math.round((p.gifted_count * 100) / p.total_limit))}
            className="h-1.5"
            aria-label={`Đã tặng ${p.gifted_count} trên ${p.total_limit} quà`}
          />
        )}
      </div>
      {p.status === "ENDED" ? null : (
        <div className="flex gap-2 md:justify-end">
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="min-h-10 md:min-h-8"
            onClick={onEdit}
          >
            Sửa
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="min-h-10 text-destructive hover:text-destructive md:min-h-8"
            onClick={onEnd}
          >
            Kết thúc
          </Button>
        </div>
      )}
    </li>
  );
}

function GiftProgramFormBody({
  editing,
  products,
  onDirtyChange,
  onCancel,
  onSaved,
}: {
  editing: GwGiftProgram | null;
  products: GwSellerProduct[];
  onDirtyChange: (dirty: boolean) => void;
  onCancel: () => void;
  onSaved: (program: GwGiftProgram, warnings: string[]) => Promise<void>;
}) {
  const [form, setForm] = useState<GiftProgramForm>(() =>
    editing ? giftProgramToForm(editing) : newGiftProgramForm(Date.now())
  );
  const [initialForm] = useState(form);
  const [otherGift, setOtherGift] = useState(Boolean(editing?.gift));
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const set = (patch: Partial<GiftProgramForm>) => setForm((prev) => ({ ...prev, ...patch }));
  const dirty =
    otherGift !== Boolean(editing?.gift) || JSON.stringify(form) !== JSON.stringify(initialForm);

  useEffect(() => onDirtyChange(dirty), [dirty, onDirtyChange]);

  const giftOptions = useMemo(
    () => products.flatMap((product) => product.skus.map((sku) => ({ product, sku }))),
    [products]
  );
  const picked = giftOptions.find((o) => o.sku.id === form.giftSkuId);
  const gift = otherGift
    ? picked
      ? {
          product_name: picked.product.name,
          sku_name: picked.sku.name,
          unit_price_vnd: picked.sku.price_vnd,
        }
      : editing?.gift?.sku_id === form.giftSkuId
        ? (editing?.gift ?? null)
        : null
    : null;
  const defaultName = `Mua ${form.buyQuantity || "1"} tặng ${form.giftQuantity || "1"}`;
  const ruleText = otherGift && !gift ? "" : describeGiftRule(form, gift);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (otherGift && !form.giftSkuId) {
      setError("Vui lòng chọn sản phẩm làm quà tặng.");
      return;
    }
    setError(null);
    setSaving(true);
    try {
      const res = await api<{ program: GwGiftProgram; warnings: string[] }>(
        editing ? `${API}/${encodeURIComponent(editing.id)}` : API,
        {
          method: editing ? "PUT" : "POST",
          body: giftProgramPayload(
            {
              ...form,
              name: form.name.trim() || defaultName,
              giftSkuId: otherGift ? form.giftSkuId : "",
            },
            editing
          ),
        }
      );
      await onSaved(res.program, res.warnings);
    } catch (err) {
      setError(
        formatPromotionErrorMessage(
          err,
          "seller_discount_program",
          "Không thể lưu chương trình. Vui lòng thử lại."
        )
      );
      setSaving(false);
    }
  };

  return (
    <form
      onSubmit={(e) => void handleSubmit(e)}
      aria-label="Biểu mẫu chương trình Mua X tặng Y"
      noValidate
      className="flex min-h-full flex-col"
    >
      <SheetHeader>
        <SheetTitle>
          {editing ? "Chỉnh sửa chương trình Mua X tặng Y" : "Tạo chương trình Mua X tặng Y"}
        </SheetTitle>
        <SheetDescription>
          Quà được trừ vào tồn kho như hàng bán. Sản phẩm mua với giá Flash Sale không được tính.
        </SheetDescription>
      </SheetHeader>

      <FieldGroup className="flex-1 gap-6 px-4 pb-6">
        <FieldSet className="gap-3">
          <FieldLegend variant="label">Quy tắc tặng</FieldLegend>
          <div className="flex flex-wrap items-center gap-2 text-sm font-medium">
            <label htmlFor="gp-buy">Mua</label>
            <Input
              id="gp-buy"
              type="number"
              inputMode="numeric"
              min={1}
              max={100}
              value={form.buyQuantity}
              onChange={(e) => set({ buyQuantity: e.target.value })}
              className="w-20 text-center tabular-nums"
            />
            <label htmlFor="gp-gift">tặng</label>
            <Input
              id="gp-gift"
              type="number"
              inputMode="numeric"
              min={1}
              max={100}
              value={form.giftQuantity}
              onChange={(e) => set({ giftQuantity: e.target.value })}
              className="w-20 text-center tabular-nums"
            />
          </div>
          <RadioGroup
            value={otherGift ? "other" : "same"}
            onValueChange={(v) => setOtherGift(v === "other")}
            aria-label="Loại quà tặng"
            className="gap-0 divide-y divide-border rounded-md border border-border"
          >
            <label className="flex cursor-pointer items-start gap-3 p-3">
              <RadioGroupItem value="same" className="mt-0.5" />
              <span className="space-y-0.5 text-sm">
                <span className="block font-medium">Tặng chính sản phẩm khách hàng mua</span>
                <span className="block text-muted-foreground">
                  Tính riêng từng phân loại: mua áo trắng size M được tặng áo trắng size M.
                </span>
              </span>
            </label>
            <label className="flex cursor-pointer items-start gap-3 p-3">
              <RadioGroupItem value="other" className="mt-0.5" />
              <span className="space-y-0.5 text-sm">
                <span className="block font-medium">Tặng một sản phẩm khác</span>
                <span className="block text-muted-foreground">
                  Tính gộp mọi sản phẩm trong danh sách áp dụng.
                </span>
              </span>
            </label>
          </RadioGroup>
          {otherGift && (
            <Field>
              <FieldLabel htmlFor="gp-gift-sku">Sản phẩm làm quà</FieldLabel>
              <Select value={form.giftSkuId} onValueChange={(v) => set({ giftSkuId: v })}>
                <SelectTrigger id="gp-gift-sku" className="w-full">
                  <SelectValue placeholder="Chọn sản phẩm làm quà" />
                </SelectTrigger>
                <SelectContent>
                  {giftOptions.map(({ product, sku }) => (
                    <SelectItem key={sku.id} value={sku.id}>
                      {product.name} · {sku.name || sku.sku_code} (còn{" "}
                      {formatInt(sku.available_stock)})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
          )}
          {ruleText && (
            <p className="rounded-md bg-muted px-3 py-2.5 text-sm text-foreground" role="status">
              {ruleText}
            </p>
          )}
        </FieldSet>

        <GiftSkuPicker
          products={products}
          selected={form.skuIds}
          onChange={(skuIds) => set({ skuIds })}
        />

        <FieldSet className="gap-4">
          <FieldLegend variant="label">Thời gian và tên</FieldLegend>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field>
              <FieldLabel htmlFor="gp-start">Bắt đầu</FieldLabel>
              <Input
                id="gp-start"
                type="datetime-local"
                value={form.startsAt}
                onChange={(e) => set({ startsAt: e.target.value })}
                disabled={editing?.status === "ACTIVE"}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="gp-end">Kết thúc</FieldLabel>
              <Input
                id="gp-end"
                type="datetime-local"
                value={form.endsAt}
                onChange={(e) => set({ endsAt: e.target.value })}
              />
            </Field>
          </div>
          <Field>
            <FieldLabel htmlFor="gp-name">Tên chương trình</FieldLabel>
            <Input
              id="gp-name"
              value={form.name}
              maxLength={150}
              onChange={(e) => set({ name: e.target.value })}
              placeholder={defaultName}
            />
            <FieldDescription>
              Khách hàng nhìn thấy tên này. Để trống sẽ dùng &ldquo;{defaultName}&rdquo;.
            </FieldDescription>
          </Field>
        </FieldSet>

        <FieldSet className="gap-4">
          <FieldLegend variant="label">Điều kiện và giới hạn</FieldLegend>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            {LIMIT_FIELDS.map((f) => (
              <Field key={f.key}>
                <FieldLabel htmlFor={`gp-${f.key}`}>{f.label}</FieldLabel>
                <Input
                  id={`gp-${f.key}`}
                  type="number"
                  inputMode="numeric"
                  min={0}
                  value={form[f.key]}
                  onChange={(e) => set({ [f.key]: e.target.value })}
                  placeholder={f.placeholder}
                  className="tabular-nums"
                />
              </Field>
            ))}
          </div>
          <FieldDescription>
            Khi quà hoặc tồn kho không còn đủ, khách hàng nhận phần còn lại và được báo trước khi
            đặt hàng. Nếu giới hạn không đủ cho mọi quà, quà có giá thấp được tặng trước.
          </FieldDescription>
        </FieldSet>
      </FieldGroup>

      <SheetFooter className="sticky bottom-0 border-t border-border bg-background">
        {error ? <FieldError>{error}</FieldError> : null}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onCancel}>
            Hủy
          </Button>
          <Button type="submit" disabled={saving || form.skuIds.length === 0}>
            {saving ? "Đang lưu..." : editing ? "Lưu thay đổi" : "Tạo chương trình"}
          </Button>
        </div>
      </SheetFooter>
    </form>
  );
}

function GiftSkuPicker({
  products,
  selected,
  onChange,
}: {
  products: GwSellerProduct[];
  selected: string[];
  onChange: (skuIds: string[]) => void;
}) {
  const [query, setQuery] = useState("");
  const picked = new Set(selected);
  const known = new Set(products.flatMap((p) => p.skus.map((s) => s.id)));
  // Paused, deleted or not loaded: still part of the program, so the seller decides, not this list.
  const hiddenCount = selected.filter((id) => !known.has(id)).length;
  const q = foldVietnamese(query);
  const visible = products.filter(
    (p) => !q || foldVietnamese(`${p.name} ${p.skus.map((s) => s.sku_code).join(" ")}`).includes(q)
  );
  const toggle = (ids: string[], on: boolean) => {
    const rest = selected.filter((id) => !ids.includes(id));
    onChange(on ? [...rest, ...ids] : rest);
  };

  return (
    <FieldSet className="gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <FieldLegend variant="label" className="mb-0">
          Sản phẩm áp dụng
        </FieldLegend>
        <span className="text-xs text-muted-foreground tabular-nums" role="status">
          Đã chọn {formatInt(selected.length)} phân loại
        </span>
      </div>
      <div className="relative">
        <Search
          className="absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
          aria-hidden="true"
        />
        <Input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Tìm theo tên hoặc mã SKU"
          aria-label="Tìm sản phẩm áp dụng"
          className="pl-9"
        />
      </div>
      {visible.length === 0 ? (
        <p className="rounded-md border border-border px-3 py-6 text-center text-sm text-muted-foreground">
          {products.length === 0
            ? "Cửa hàng chưa có sản phẩm nào đang mở bán."
            : "Không tìm thấy sản phẩm phù hợp."}
        </p>
      ) : (
        <ul className="max-h-80 divide-y divide-border overflow-y-auto rounded-md border border-border">
          {visible.map((product) => {
            const ids = product.skus.map((s) => s.id);
            const count = ids.filter((id) => picked.has(id)).length;
            const image = product.images?.[0] || product.skus[0].image_url;
            return (
              <li key={product.id} className="px-3 py-2">
                <label className="flex min-h-10 cursor-pointer items-center gap-3">
                  <Checkbox
                    checked={count > 0}
                    onCheckedChange={(on) => toggle(ids, on === true)}
                    aria-label={`Chọn ${product.name}`}
                  />
                  {image ? (
                    <img
                      src={image}
                      alt=""
                      width={40}
                      height={40}
                      loading="lazy"
                      className="size-10 shrink-0 rounded-md border border-border bg-muted object-cover"
                    />
                  ) : null}
                  <span className="min-w-0 flex-1">
                    <span className="line-clamp-1 text-sm font-medium text-foreground">
                      {product.name}
                    </span>
                    <span className="block text-xs text-muted-foreground tabular-nums">
                      {formatVnd(product.min_price_vnd)} · {formatInt(count)}/
                      {formatInt(ids.length)} phân loại
                    </span>
                  </span>
                </label>
                {count > 0 && ids.length > 1 && (
                  <div className="flex flex-wrap gap-x-5 pl-7">
                    {product.skus.map((sku) => (
                      <label
                        key={sku.id}
                        className="flex min-h-9 cursor-pointer items-center gap-2 text-sm"
                      >
                        <Checkbox
                          checked={picked.has(sku.id)}
                          onCheckedChange={(on) => toggle([sku.id], on === true)}
                        />
                        <span>{sku.name || sku.sku_code}</span>
                      </label>
                    ))}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {hiddenCount > 0 && (
        <p className="flex flex-wrap items-center gap-2 text-sm text-badge-warning-ink">
          <span>
            {formatInt(hiddenCount)} phân loại trong chương trình đã ngừng bán hoặc không còn trong
            danh sách.
          </span>
          <Button
            type="button"
            variant="outline"
            size="xs"
            onClick={() => onChange(selected.filter((id) => known.has(id)))}
          >
            Bỏ khỏi chương trình
          </Button>
        </p>
      )}
    </FieldSet>
  );
}
