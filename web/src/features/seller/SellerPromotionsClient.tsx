"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Copy, Package, Percent, Plus, Search, Tag, X, Zap } from "lucide-react";
import {
  EmptyState,
  ErrorState,
  IndexRowCard,
  IndexTable,
  MetricStrip,
  Money,
  PageHeader,
  StatusBadge,
  type StatusTone,
} from "@/components/app";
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
import { Card, CardContent } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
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
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { api } from "@/lib/api";
import { formatDateTimeVi, formatDiscountPercent, formatInt, formatVnd } from "@/lib/format";
import { cn } from "@/lib/utils";
import {
  isoToVnLocalInput,
  localVnInputToIso,
  resolveSubmitVnDatetimeLocal,
} from "@/features/admin/adminMeta";
import { formatPromotionErrorMessage } from "@/features/checkout/messages";
import {
  buildFlashWindowTabs,
  buildSellerFlashRows,
  buildVoucherFilterSearchParams,
  countSellerVouchersByStatus,
  filterSellerFlashRows,
  filterSellerVouchers,
  getRawVoucherStatusKey,
  hasVoucherFieldErrors,
  isVoucherFormDirty,
  parseVoucherFilterStatus,
  resolveFlashWindowStatus,
  resolveVoucherDisplayBadge,
  shouldConfirmDiscard,
  validateSellerVoucherCreateFields,
  validateSellerVoucherEditFields,
  VOUCHER_FILTER_TAB_OPTIONS,
  type FlashWindowStatus,
  type VoucherFieldErrors,
  type VoucherFilterStatus,
  type VoucherFormField,
  type VoucherFormSnapshot,
} from "./promotionsHelpers";
import { useSellerContext } from "./SellerShell";
import type { GwGiftProgram } from "@/features/commerce/gifts";
import { PromotionsDiscountProgramsTab } from "./PromotionsDiscountProgramsTab";
import { PromotionsGiftProgramsTab } from "./PromotionsGiftProgramsTab";
import type {
  GwFlashSale,
  GwFlashSaleItem,
  GwSellerProduct,
  GwSellerSku,
  GwSellerVoucher,
  GwShopDiscountProgram,
} from "./sellerApiTypes";
import {
  buildSellerVoucherUpdatePayload,
  canEditVoucherField,
  formatDeletedSkuDisplay,
  getFlashItemStatusMeta,
  parseUiState,
} from "./types";

const PROMO_TABS = ["vouchers", "programs", "gifts", "flash"] as const;
type PromoTab = (typeof PROMO_TABS)[number];
type FlashItemStatusFilter = "ALL" | "PENDING" | "APPROVED" | "REJECTED";

function flashWindowStatusTone(status: FlashWindowStatus): StatusTone {
  switch (status) {
    case "live":
      return "success";
    case "upcoming":
      return "info";
    case "ended":
    default:
      return "neutral";
  }
}

function flashItemStatusTone(status: string): StatusTone {
  switch (status.toUpperCase()) {
    case "APPROVED":
      return "success";
    case "PENDING":
      return "attention";
    case "REJECTED":
      return "critical";
    default:
      return "neutral";
  }
}

function QuotaProgress({
  value,
  max,
  leftLabel,
  rightLabel,
}: {
  value: number;
  max: number;
  leftLabel: string;
  rightLabel: string;
}) {
  const pct = max > 0 ? Math.min(100, Math.max(0, Math.round((value / max) * 100))) : 0;
  return (
    <div className="min-w-34 space-y-1">
      <Progress value={pct} className="h-1.5" />
      <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground tabular-nums">
        <span>{leftLabel}</span>
        <span>{rightLabel}</span>
      </div>
    </div>
  );
}

export interface SellerPromotionsClientProps {
  initialVouchers: GwSellerVoucher[];
  initialFlashSales: GwFlashSale[];
  initialFlashItems: GwFlashSaleItem[];
  initialDiscountPrograms: GwShopDiscountProgram[];
  initialGiftPrograms: GwGiftProgram[];
  giftProgramsError: string | null;
  shopProducts: GwSellerProduct[];
  loadError: string | null;
  serverNowMs?: number;
}

export function SellerPromotionsClient({
  initialVouchers,
  initialFlashSales,
  initialFlashItems,
  initialDiscountPrograms,
  initialGiftPrograms,
  giftProgramsError,
  shopProducts,
  loadError,
  serverNowMs,
}: SellerPromotionsClientProps) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const uiState = parseUiState(searchParams.get("state"));
  const initialTab = searchParams.get("tab") as PromoTab | null;
  const { user, shop, showToast } = useSellerContext();

  const [vouchers, setVouchers] = useState<GwSellerVoucher[]>(initialVouchers);
  const [flashSales] = useState<GwFlashSale[]>(initialFlashSales);
  const [sellerFlashItems, setSellerFlashItems] = useState<GwFlashSaleItem[]>(() => {
    if (initialFlashItems.length > 0) return initialFlashItems;
    const embedded: GwFlashSaleItem[] = [];
    for (const fs of initialFlashSales) {
      for (const item of fs.items ?? []) {
        if (item.shop_id === user.shopId) embedded.push(item);
      }
    }
    return embedded;
  });
  const [programsCount, setProgramsCount] = useState(initialDiscountPrograms.length);
  const [giftPrograms, setGiftPrograms] = useState(initialGiftPrograms);
  const [showGiftForm, setShowGiftForm] = useState(false);

  const [tab, setTab] = useState<PromoTab>(
    initialTab && PROMO_TABS.includes(initialTab) ? initialTab : "vouchers"
  );
  const [showVoucherForm, setShowVoucherForm] = useState(false);
  const [editingVoucher, setEditingVoucher] = useState<GwSellerVoucher | null>(null);
  const [voucherActionBusyId, setVoucherActionBusyId] = useState<string | null>(null);
  const [confirmDeleteVoucher, setConfirmDeleteVoucher] = useState<GwSellerVoucher | null>(null);
  const [drawerVoucherId, setDrawerVoucherId] = useState<string | null>(null);
  const urlVoucherStatus = parseVoucherFilterStatus(searchParams.get("voucher_status"));
  const urlVoucherQuery = searchParams.get("voucher_q") ?? "";
  const [voucherStatusFilter, setVoucherStatusFilter] =
    useState<VoucherFilterStatus>(urlVoucherStatus);
  const [voucherQuery, setVoucherQuery] = useState<string>(urlVoucherQuery);

  const prevUrlFilterRef = useRef({ status: urlVoucherStatus, query: urlVoucherQuery });
  const lastWrittenUrlFilterRef = useRef<{ status: VoucherFilterStatus; query: string } | null>(
    null
  );

  useEffect(() => {
    const prev = prevUrlFilterRef.current;
    if (prev.status === urlVoucherStatus && prev.query === urlVoucherQuery) {
      return;
    }
    prevUrlFilterRef.current = { status: urlVoucherStatus, query: urlVoucherQuery };
    const lastWritten = lastWrittenUrlFilterRef.current;
    if (
      lastWritten &&
      lastWritten.status === urlVoucherStatus &&
      lastWritten.query === urlVoucherQuery
    ) {
      lastWrittenUrlFilterRef.current = null;
      return;
    }
    lastWrittenUrlFilterRef.current = null;
    setVoucherStatusFilter(urlVoucherStatus);
    setVoucherQuery(urlVoucherQuery);
  }, [urlVoucherStatus, urlVoucherQuery]);

  const replaceVoucherFilterUrl = useCallback(
    (nextStatus: VoucherFilterStatus, nextQuery: string) => {
      if (typeof window === "undefined") return;
      const current = window.location.search.replace(/^\?/, "");
      const nextQs = buildVoucherFilterSearchParams(current, {
        status: nextStatus,
        query: nextQuery,
      });
      if (nextQs === current) return;
      lastWrittenUrlFilterRef.current = { status: nextStatus, query: nextQuery.trim() };
      window.history.replaceState(null, "", nextQs ? `${pathname}?${nextQs}` : pathname);
    },
    [pathname]
  );

  const isFirstVoucherQuerySyncRef = useRef(true);
  useEffect(() => {
    if (isFirstVoucherQuerySyncRef.current) {
      isFirstVoucherQuerySyncRef.current = false;
      return;
    }
    const timer = window.setTimeout(() => {
      replaceVoucherFilterUrl(voucherStatusFilter, voucherQuery);
    }, 200);
    return () => window.clearTimeout(timer);
  }, [voucherQuery, voucherStatusFilter, replaceVoucherFilterUrl]);

  const handleVoucherStatusChange = (nextStatus: VoucherFilterStatus) => {
    setVoucherStatusFilter(nextStatus);
    replaceVoucherFilterUrl(nextStatus, voucherQuery);
  };

  const handleResetVoucherFilters = () => {
    setVoucherStatusFilter("all");
    setVoucherQuery("");
    replaceVoucherFilterUrl("all", "");
  };

  const [showProgramForm, setShowProgramForm] = useState(false);
  const [showFlashForm, setShowFlashForm] = useState(false);
  const [selectedSlotId, setSelectedSlotId] = useState<string>("all");
  const [flashStatusFilter, setFlashStatusFilter] = useState<FlashItemStatusFilter>("ALL");

  const [nowMs] = useState<number>(() => serverNowMs ?? Date.now());
  const defaultStarts = useMemo(() => isoToVnLocalInput(new Date(nowMs).toISOString()), [nowMs]);
  const defaultEnds = useMemo(
    () => isoToVnLocalInput(new Date(nowMs + 14 * 24 * 3600 * 1000).toISOString()),
    [nowMs]
  );

  // Voucher create/edit state
  const [vCode, setVCode] = useState("");
  const [vName, setVName] = useState("");
  const [vType, setVType] = useState<"FIXED" | "PERCENT">("FIXED");
  const [vValue, setVValue] = useState("25000");
  const [vMaxDiscount, setVMaxDiscount] = useState("50000");
  const [vMinOrder, setVMinOrder] = useState("300000");
  const [vQuota, setVQuota] = useState("100");
  const [vPerUser, setVPerUser] = useState("1");
  const [vBudget, setVBudget] = useState("2500000");
  const [vStartsAt, setVStartsAt] = useState(defaultStarts);
  const [vEndsAt, setVEndsAt] = useState(defaultEnds);
  const [vNewUserOnly, setVNewUserOnly] = useState(false);
  const [vBusy, setVBusy] = useState(false);
  const [vError, setVError] = useState<string | null>(null);
  const [vFieldErrors, setVFieldErrors] = useState<VoucherFieldErrors>({});
  const [confirmDiscardVoucher, setConfirmDiscardVoucher] = useState(false);
  const defaultVoucherSnapshot = useMemo<VoucherFormSnapshot>(
    () => ({
      code: "",
      name: "",
      type: "FIXED",
      value: "25000",
      maxDiscount: "50000",
      minOrder: "300000",
      quota: "100",
      perUser: "1",
      budget: "2500000",
      startsAt: defaultStarts,
      endsAt: defaultEnds,
      newUserOnly: false,
    }),
    [defaultStarts, defaultEnds]
  );
  const [voucherBaseline, setVoucherBaseline] = useState<VoucherFormSnapshot>(
    () => defaultVoucherSnapshot
  );

  const isVoucherDirty = useMemo(
    () =>
      isVoucherFormDirty(
        {
          code: vCode,
          name: vName,
          type: vType,
          value: vValue,
          maxDiscount: vMaxDiscount,
          minOrder: vMinOrder,
          quota: vQuota,
          perUser: vPerUser,
          budget: vBudget,
          startsAt: vStartsAt,
          endsAt: vEndsAt,
          newUserOnly: vNewUserOnly,
        },
        voucherBaseline
      ),
    [
      vCode,
      vName,
      vType,
      vValue,
      vMaxDiscount,
      vMinOrder,
      vQuota,
      vPerUser,
      vBudget,
      vStartsAt,
      vEndsAt,
      vNewUserOnly,
      voucherBaseline,
    ]
  );

  const clearVoucherFieldError = (field: VoucherFormField) => {
    setVFieldErrors((prev) => {
      if (!prev[field]) return prev;
      const next = { ...prev };
      delete next[field];
      return next;
    });
  };

  const allSkus = useMemo(() => {
    const out: Array<{ product: GwSellerProduct; sku: GwSellerSku }> = [];
    for (const product of shopProducts) {
      for (const sku of product.skus ?? []) {
        out.push({ product, sku });
      }
    }
    return out;
  }, [shopProducts]);

  const selectableFlashSkus = useMemo(
    () =>
      shopProducts
        .filter((p) => p.status === "APPROVED")
        .flatMap((product) =>
          (product.skus ?? [])
            .filter((sku) => sku.is_active && sku.available_stock > 0)
            .map((sku) => ({ product, sku }))
        ),
    [shopProducts]
  );

  const skuById = useMemo(() => new Map(allSkus.map((entry) => [entry.sku.id, entry])), [allSkus]);

  const openFlashSales = useMemo(
    () => flashSales.filter((fs) => resolveFlashWindowStatus(fs, nowMs) !== "ended"),
    [flashSales, nowMs]
  );

  const [fSlotId, setFSlotId] = useState(openFlashSales[0]?.id ?? "");
  const [fSkuId, setFSkuId] = useState(selectableFlashSkus[0]?.sku.id ?? "");
  const [fPriceStr, setFPriceStr] = useState("149000");
  const [fQuotaStr, setFQuotaStr] = useState("20");
  const [fLimitStr, setFLimitStr] = useState("2");
  const [fBusy, setFBusy] = useState(false);
  const [fError, setFError] = useState<string | null>(null);

  const selectedFlashWindow = useMemo(
    () => flashSales.find((w) => w.id === fSlotId) ?? null,
    [flashSales, fSlotId]
  );
  const selectedFlashSkuEntry = useMemo(
    () => selectableFlashSkus.find((x) => x.sku.id === fSkuId) ?? null,
    [selectableFlashSkus, fSkuId]
  );

  const flashRows = useMemo(
    () =>
      buildSellerFlashRows({
        items: sellerFlashItems,
        flashSales,
        skuById,
        nowMs,
        formatDeletedSku: formatDeletedSkuDisplay,
      }),
    [sellerFlashItems, flashSales, skuById, nowMs]
  );

  const flashWindowTabs = useMemo(
    () => buildFlashWindowTabs(flashSales, sellerFlashItems, nowMs),
    [flashSales, sellerFlashItems, nowMs]
  );

  const flashItemCounts = useMemo(() => {
    const counts = { ALL: sellerFlashItems.length, PENDING: 0, APPROVED: 0, REJECTED: 0 };
    for (const item of sellerFlashItems) {
      const st = item.status.toUpperCase();
      if (st === "PENDING") counts.PENDING += 1;
      else if (st === "APPROVED") counts.APPROVED += 1;
      else if (st === "REJECTED") counts.REJECTED += 1;
    }
    return counts;
  }, [sellerFlashItems]);

  const filteredFlashRows = useMemo(
    () => filterSellerFlashRows(flashRows, selectedSlotId, flashStatusFilter),
    [flashRows, selectedSlotId, flashStatusFilter]
  );

  const drawerVoucher = useMemo(
    () => (drawerVoucherId ? (vouchers.find((v) => v.id === drawerVoucherId) ?? null) : null),
    [vouchers, drawerVoucherId]
  );

  const voucherCounts = useMemo(
    () => countSellerVouchersByStatus(vouchers, nowMs),
    [vouchers, nowMs]
  );
  const filteredVouchers = useMemo(
    () =>
      filterSellerVouchers(vouchers, {
        status: voucherStatusFilter,
        query: voucherQuery,
        nowMs,
      }),
    [vouchers, voucherStatusFilter, voucherQuery, nowMs]
  );
  const hasVoucherFilter = voucherStatusFilter !== "all" || voucherQuery.trim().length > 0;
  const activeVoucherCount = voucherCounts.active;
  const voucherUsedTotal = vouchers.reduce((s, v) => s + v.used_count, 0);
  const voucherQuotaTotal = vouchers.reduce((s, v) => s + v.quota, 0);
  const voucherBudgetUsedTotal = vouchers.reduce((s, v) => s + v.used_budget_vnd, 0);

  const reloadVouchers = async () => {
    try {
      const res = await api<{ vouchers?: GwSellerVoucher[] }>(
        "/api/seller/vouchers?include_inactive=true"
      );
      if (res.vouchers) setVouchers(res.vouchers);
    } catch {
      router.refresh();
    }
  };

  const reloadFlashItems = async () => {
    try {
      const res = await api<{ items?: GwFlashSaleItem[] }>(
        "/api/seller/flash-sales/items?page=1&page_size=50"
      );
      if (Array.isArray(res.items)) setSellerFlashItems(res.items);
    } catch {
      router.refresh();
    }
  };

  const resetVoucherForm = () => {
    setEditingVoucher(null);
    setVCode(defaultVoucherSnapshot.code);
    setVName(defaultVoucherSnapshot.name);
    setVType(defaultVoucherSnapshot.type);
    setVValue(defaultVoucherSnapshot.value);
    setVMaxDiscount(defaultVoucherSnapshot.maxDiscount);
    setVMinOrder(defaultVoucherSnapshot.minOrder);
    setVQuota(defaultVoucherSnapshot.quota);
    setVPerUser(defaultVoucherSnapshot.perUser);
    setVBudget(defaultVoucherSnapshot.budget);
    setVStartsAt(defaultVoucherSnapshot.startsAt);
    setVEndsAt(defaultVoucherSnapshot.endsAt);
    setVNewUserOnly(defaultVoucherSnapshot.newUserOnly);
    setVoucherBaseline(defaultVoucherSnapshot);
    setVFieldErrors({});
    setVError(null);
  };

  const handleRequestCloseVoucherForm = () => {
    if (shouldConfirmDiscard(isVoucherDirty)) {
      setConfirmDiscardVoucher(true);
      return;
    }
    resetVoucherForm();
    setShowVoucherForm(false);
  };

  const handleOpenEditVoucher = (v: GwSellerVoucher) => {
    const nextSnap: VoucherFormSnapshot = {
      code: v.code,
      name: v.name,
      type: v.discount_type.toUpperCase() === "PERCENT" ? "PERCENT" : "FIXED",
      value: String(v.discount_type.toUpperCase() === "PERCENT" ? v.discount_percent : v.value_vnd),
      maxDiscount: String(v.max_discount_vnd ?? 0),
      minOrder: String(v.min_order_vnd ?? 0),
      quota: String(v.quota),
      perUser: String(v.per_user_limit || 1),
      budget: String(v.budget_vnd ?? 0),
      startsAt: v.starts_at ? isoToVnLocalInput(v.starts_at) || defaultStarts : defaultStarts,
      endsAt: v.ends_at ? isoToVnLocalInput(v.ends_at) || defaultEnds : defaultEnds,
      newUserOnly: Boolean(v.new_user_only),
    };
    setEditingVoucher(v);
    setVCode(nextSnap.code);
    setVName(nextSnap.name);
    setVType(nextSnap.type);
    setVValue(nextSnap.value);
    setVMaxDiscount(nextSnap.maxDiscount);
    setVMinOrder(nextSnap.minOrder);
    setVQuota(nextSnap.quota);
    setVPerUser(nextSnap.perUser);
    setVBudget(nextSnap.budget);
    setVStartsAt(nextSnap.startsAt);
    setVEndsAt(nextSnap.endsAt);
    setVNewUserOnly(nextSnap.newUserOnly);
    setVoucherBaseline(nextSnap);
    setVFieldErrors({});
    setVError(null);
    setShowVoucherForm(true);
  };

  const handleCopyCode = (code: string) => {
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      navigator.clipboard.writeText(code).catch(() => {});
    }
    showToast(`Đã sao chép mã ${code}.`);
  };

  const handleSaveVoucher = async (e: React.FormEvent) => {
    e.preventDefault();
    const code = vCode.trim().toUpperCase().replace(/\s+/g, "");
    const val = Math.trunc(Number(vValue) || 0);
    const minOrder = Math.max(0, Math.trunc(Number(vMinOrder) || 0));
    const quota = Math.trunc(Number(vQuota) || 0);
    const perUser = Math.max(1, Math.trunc(Number(vPerUser) || 1));
    const budgetVnd = Math.max(0, Math.trunc(Number(vBudget) || 0));
    const maxDisc = vType === "PERCENT" ? Math.max(0, Math.trunc(Number(vMaxDiscount) || 0)) : 0;

    if (editingVoucher) {
      const editFieldErrors = validateSellerVoucherEditFields(
        {
          discountType: vType,
          value: val,
          quota,
          budgetVnd,
          startsIso: resolveSubmitVnDatetimeLocal(vStartsAt, editingVoucher.starts_at),
          endsIso: resolveSubmitVnDatetimeLocal(vEndsAt, editingVoucher.ends_at),
        },
        editingVoucher
      );
      if (hasVoucherFieldErrors(editFieldErrors)) {
        setVFieldErrors(editFieldErrors);
        setVError(null);
        return;
      }

      const built = buildSellerVoucherUpdatePayload(
        {
          name: vName,
          discountType: vType,
          value: val,
          maxDiscountVnd: maxDisc,
          minOrderVnd: minOrder,
          quota,
          perUserLimit: perUser,
          budgetVnd,
          startsAtLocal: vStartsAt,
          endsAtLocal: vEndsAt,
          newUserOnly: vNewUserOnly,
        },
        editingVoucher
      );
      if (!built.ok) {
        setVError(built.error);
        return;
      }

      setVFieldErrors({});
      setVError(null);
      setVBusy(true);
      try {
        const res = await api<{ voucher?: GwSellerVoucher }>(
          `/api/seller/vouchers/${encodeURIComponent(editingVoucher.id)}`,
          {
            method: "PUT",
            body: built.payload,
          }
        );
        if (res.voucher) {
          setVouchers((prev) => prev.map((it) => (it.id === res.voucher!.id ? res.voucher! : it)));
        } else {
          await reloadVouchers();
        }
        resetVoucherForm();
        setShowVoucherForm(false);
        showToast(`Đã cập nhật mã giảm giá ${editingVoucher.code}.`);
      } catch (err) {
        setVError(
          formatPromotionErrorMessage(
            err,
            "seller_voucher",
            "Không thể lưu mã giảm giá. Vui lòng thử lại."
          )
        );
      } finally {
        setVBusy(false);
      }
      return;
    }

    const startIso = localVnInputToIso(vStartsAt);
    const endIso = localVnInputToIso(vEndsAt);
    const createFieldErrors = validateSellerVoucherCreateFields({
      code,
      discountType: vType,
      value: val,
      quota,
      startIso,
      endIso,
    });
    if (hasVoucherFieldErrors(createFieldErrors)) {
      setVFieldErrors(createFieldErrors);
      setVError(null);
      return;
    }

    setVFieldErrors({});
    setVError(null);
    setVBusy(true);
    try {
      const discountLabel = vType === "FIXED" ? formatVnd(val) : `${val}%`;
      const displayName = vName.trim() || `Giảm ${discountLabel} đơn từ ${formatVnd(minOrder)}`;

      const res = await api<{ voucher?: GwSellerVoucher }>("/api/seller/vouchers", {
        method: "POST",
        body: {
          code,
          name: displayName,
          discount_type: vType,
          value_vnd: vType === "FIXED" ? val : 0,
          discount_percent: vType === "PERCENT" ? val : 0,
          max_discount_vnd: maxDisc,
          min_order_vnd: minOrder,
          quota,
          per_user_limit: perUser,
          budget_vnd: budgetVnd,
          starts_at: startIso,
          ends_at: endIso,
          new_user_only: vNewUserOnly,
        },
      });
      if (res.voucher) {
        setVouchers((prev) => [res.voucher!, ...prev]);
      } else {
        await reloadVouchers();
      }
      resetVoucherForm();
      setShowVoucherForm(false);
      showToast(`Đã tạo mã giảm giá ${code}.`);
    } catch (err) {
      setVError(
        formatPromotionErrorMessage(
          err,
          "seller_voucher",
          "Không thể lưu mã giảm giá. Vui lòng thử lại."
        )
      );
    } finally {
      setVBusy(false);
    }
  };

  const handleToggleVoucherStatus = async (v: GwSellerVoucher) => {
    const currentStatus = getRawVoucherStatusKey(v);
    if (currentStatus === "DELETED") return;
    const nextStatus = currentStatus === "ACTIVE" ? "PAUSED" : "ACTIVE";
    setVoucherActionBusyId(v.id);
    try {
      const res = await api<{ voucher?: GwSellerVoucher }>(
        `/api/seller/vouchers/${encodeURIComponent(v.id)}/status`,
        {
          method: "PATCH",
          body: { status: nextStatus },
        }
      );
      if (res.voucher) {
        setVouchers((prev) => prev.map((it) => (it.id === v.id ? res.voucher! : it)));
      } else {
        await reloadVouchers();
      }
      showToast(
        nextStatus === "PAUSED"
          ? `Đã tạm dừng mã giảm giá ${v.code}.`
          : `Đã kích hoạt lại mã giảm giá ${v.code}.`
      );
    } catch (err) {
      showToast(
        formatPromotionErrorMessage(
          err,
          "seller_voucher",
          "Không thể cập nhật trạng thái mã giảm giá. Vui lòng thử lại."
        )
      );
    } finally {
      setVoucherActionBusyId(null);
    }
  };

  const handleDeleteVoucher = async (v: GwSellerVoucher) => {
    setVoucherActionBusyId(v.id);
    try {
      await api(`/api/seller/vouchers/${encodeURIComponent(v.id)}`, { method: "DELETE" });
      setConfirmDeleteVoucher(null);
      await reloadVouchers();
      showToast(`Đã xóa mã giảm giá ${v.code}.`);
    } catch (err) {
      showToast(
        formatPromotionErrorMessage(
          err,
          "seller_voucher",
          "Không thể xóa mã giảm giá. Vui lòng thử lại."
        )
      );
    } finally {
      setVoucherActionBusyId(null);
    }
  };

  const handleRegisterFlash = async (e: React.FormEvent) => {
    e.preventDefault();
    const entry = selectableFlashSkus.find((x) => x.sku.id === fSkuId);
    const slot = flashSales.find((s) => s.id === fSlotId);
    if (!entry || !slot) {
      setFError("Vui lòng chọn khung giờ và SKU hợp lệ.");
      return;
    }
    const flashPrice = Math.trunc(Number(fPriceStr) || 0);
    const totalSlots = Math.trunc(Number(fQuotaStr) || 0);
    const limitPerBuyer = Math.max(1, Math.trunc(Number(fLimitStr) || 1));

    if (flashPrice <= 0 || flashPrice >= entry.sku.price_vnd) {
      setFError(`Giá Flash Sale phải nhỏ hơn ${formatVnd(entry.sku.price_vnd)}.`);
      return;
    }
    const minDiscountPct = slot.min_discount_percent ?? 0;
    if (minDiscountPct > 0) {
      const has30dMin =
        typeof entry.sku.min_price_30d_vnd === "number" && entry.sku.min_price_30d_vnd > 0;
      const basePrice = has30dMin
        ? Math.min(entry.sku.price_vnd, entry.sku.min_price_30d_vnd!)
        : entry.sku.price_vnd;
      const maxAllowedPrice = Math.trunc((basePrice * (100 - minDiscountPct)) / 100);
      if (flashPrice > maxAllowedPrice) {
        setFError(
          `Khung giờ yêu cầu giảm tối thiểu ${minDiscountPct}% so với giá thấp nhất 30 ngày (${formatVnd(basePrice)} → giá tối đa ${formatVnd(maxAllowedPrice)}).`
        );
        return;
      }
    }
    if (totalSlots < 1 || totalSlots > entry.sku.available_stock) {
      setFError(`Số suất phải từ 1 đến ${formatInt(entry.sku.available_stock)}.`);
      return;
    }

    setFError(null);
    setFBusy(true);
    try {
      await api<{ item?: GwFlashSaleItem }>(
        `/api/seller/flash-sales/${encodeURIComponent(slot.id)}/items`,
        {
          method: "POST",
          body: {
            sku_id: entry.sku.id,
            flash_price_vnd: flashPrice,
            total_slots: totalSlots,
            per_user_limit: limitPerBuyer,
          },
        }
      );
      setShowFlashForm(false);
      setSelectedSlotId(slot.id);
      showToast(`Đã gửi đăng ký ${entry.sku.sku_code} vào ${slot.name} (Chờ duyệt).`);
      await reloadFlashItems();
    } catch (err) {
      setFError(
        formatPromotionErrorMessage(
          err,
          "seller_flash_sale",
          "Không thể đăng ký Flash Sale. Vui lòng thử lại."
        )
      );
    } finally {
      setFBusy(false);
    }
  };

  const primaryAction =
    tab === "vouchers" ? (
      <Button
        type="button"
        size="sm"
        onClick={() => {
          resetVoucherForm();
          setShowVoucherForm(true);
        }}
      >
        <Plus className="size-4" aria-hidden="true" />
        <span>Tạo mã giảm giá</span>
      </Button>
    ) : tab === "programs" || tab === "gifts" ? (
      <Button
        type="button"
        size="sm"
        onClick={() => (tab === "gifts" ? setShowGiftForm(true) : setShowProgramForm(true))}
      >
        <Plus className="size-4" aria-hidden="true" />
        <span>Tạo chương trình</span>
      </Button>
    ) : (
      <Button
        type="button"
        size="sm"
        disabled={openFlashSales.length === 0 || selectableFlashSkus.length === 0}
        onClick={() => {
          setFError(null);
          setShowFlashForm(true);
        }}
      >
        <Plus className="size-4" aria-hidden="true" />
        <span>Đăng ký Flash Sale</span>
      </Button>
    );

  return (
    <div className="space-y-5">
      <PageHeader
        title="Khuyến mãi"
        subtitle="Quản lý mã giảm giá, chương trình giảm giá, Mua X tặng Y và suất Flash Sale."
        primaryAction={!uiState && !loadError ? primaryAction : undefined}
      />

      {uiState === "loading" && (
        <Card role="status" aria-label="Đang tải khuyến mãi...">
          <CardContent className="space-y-3 py-6">
            <Skeleton className="h-6 w-40" />
            {Array.from({ length: 5 }).map((_, idx) => (
              <Skeleton key={idx} className="h-10 w-full" />
            ))}
          </CardContent>
        </Card>
      )}

      {(uiState === "error" || (loadError && !uiState)) && (
        <ErrorState
          title="Không thể tải khuyến mãi"
          description={loadError ?? "Hệ thống khuyến mãi tạm gián đoạn."}
          onRetry={() => router.refresh()}
        />
      )}

      {!uiState && !loadError && (
        <Tabs value={tab} onValueChange={(v) => setTab(v as PromoTab)} className="space-y-5">
          <div className="-mx-1 overflow-x-auto px-1">
            <TabsList
              aria-label="Loại khuyến mãi"
              className="h-auto w-max min-w-full justify-start border-b border-border bg-transparent pb-2"
            >
              <TabsTrigger value="vouchers" className="min-h-10 gap-1.5 md:min-h-8">
                <span>Mã giảm giá</span>
                <span className="text-xs text-muted-foreground tabular-nums">
                  {formatInt(vouchers.length)}
                </span>
              </TabsTrigger>
              <TabsTrigger value="programs" className="min-h-10 gap-1.5 md:min-h-8">
                <span>Chương trình giảm giá</span>
                <span className="text-xs text-muted-foreground tabular-nums">
                  {formatInt(programsCount)}
                </span>
              </TabsTrigger>
              <TabsTrigger value="gifts" className="min-h-10 gap-1.5 md:min-h-8">
                <span>Mua X tặng Y</span>
                <span className="text-xs text-muted-foreground tabular-nums">
                  {formatInt(giftPrograms.length)}
                </span>
              </TabsTrigger>
              <TabsTrigger value="flash" className="min-h-10 gap-1.5 md:min-h-8">
                <span>Flash Sale</span>
                <span className="text-xs text-muted-foreground tabular-nums">
                  {formatInt(sellerFlashItems.length)}
                </span>
              </TabsTrigger>
            </TabsList>
          </div>

          <TabsContent value="vouchers" className="space-y-4">
            <section aria-label="Tổng hợp mã giảm giá">
              <MetricStrip
                items={[
                  { label: "Đang chạy", value: formatInt(activeVoucherCount) },
                  {
                    label: "Đã dùng / phát hành",
                    value: `${formatInt(voucherUsedTotal)} / ${formatInt(voucherQuotaTotal)}`,
                  },
                  {
                    label: "Ngân sách đã chi",
                    value: <Money vnd={voucherBudgetUsedTotal} size="lg" />,
                  },
                ]}
              />
            </section>

            <section aria-label="Danh sách mã giảm giá">
              <IndexTable
                tabs={VOUCHER_FILTER_TAB_OPTIONS.map((opt) => ({
                  key: opt.key,
                  label: opt.label,
                  count: voucherCounts[opt.key],
                }))}
                activeTab={voucherStatusFilter}
                onTabChange={(k) => handleVoucherStatusChange(k as VoucherFilterStatus)}
                toolbar={
                  vouchers.length > 0 ? (
                    <div className="flex w-full items-center gap-2 md:w-auto">
                      <div className="relative flex-1 md:w-64">
                        <Search
                          className="pointer-events-none absolute top-2.5 left-2.5 size-4 text-muted-foreground md:top-2"
                          aria-hidden="true"
                        />
                        <Input
                          type="search"
                          value={voucherQuery}
                          onChange={(e) => setVoucherQuery(e.target.value)}
                          placeholder="Tìm theo mã hoặc tên..."
                          aria-label="Tìm mã giảm giá theo mã hoặc tên"
                          className="h-10 bg-card pl-8 text-sm md:h-8"
                        />
                      </div>
                      {hasVoucherFilter ? (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="min-h-10 shrink-0 md:h-8 md:min-h-0"
                          onClick={handleResetVoucherFilters}
                        >
                          <X className="size-3.5" aria-hidden="true" />
                          <span>Xóa bộ lọc</span>
                        </Button>
                      ) : null}
                    </div>
                  ) : undefined
                }
              >
                {vouchers.length === 0 ? (
                  <div className="p-4">
                    <EmptyState
                      icon={Tag}
                      title="Chưa có mã giảm giá nào"
                      description="Tạo mã giảm giá để tăng chuyển đổi đơn hàng trên website cửa hàng."
                      action={
                        <Button
                          size="sm"
                          onClick={() => {
                            resetVoucherForm();
                            setShowVoucherForm(true);
                          }}
                        >
                          <Plus className="size-4" aria-hidden="true" />
                          <span>Tạo mã giảm giá</span>
                        </Button>
                      }
                      className="shadow-none"
                    />
                  </div>
                ) : filteredVouchers.length === 0 ? (
                  <div className="p-4">
                    <EmptyState
                      icon={Tag}
                      title="Không có mã giảm giá nào khớp bộ lọc."
                      description="Thử thay đổi từ khóa hoặc chọn trạng thái khác để xem mã giảm giá."
                      action={
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={handleResetVoucherFilters}
                        >
                          Xóa bộ lọc
                        </Button>
                      }
                      className="shadow-none"
                    />
                  </div>
                ) : (
                  <>
                    <div className="hidden md:block">
                      <Table>
                        <TableHeader>
                          <TableRow>
                            <TableHead>Mã giảm giá</TableHead>
                            <TableHead>Điều kiện</TableHead>
                            <TableHead className="text-right">Mức giảm</TableHead>
                            <TableHead>Lượt đã dùng</TableHead>
                            <TableHead className="text-right">Ngân sách</TableHead>
                            <TableHead>Trạng thái</TableHead>
                            <TableHead className="text-right">Thao tác</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {filteredVouchers.map((v) => {
                            const rawStatusKey = getRawVoucherStatusKey(v);
                            const badgeMeta = resolveVoucherDisplayBadge(v, nowMs);
                            const isDeleted = rawStatusKey === "DELETED";
                            const isBusy = voucherActionBusyId === v.id;
                            const isPct = v.discount_type.toUpperCase() === "PERCENT";
                            const discountStr = isPct
                              ? `${v.discount_percent}%`
                              : formatVnd(v.value_vnd);
                            return (
                              <TableRow
                                key={v.id}
                                className="cursor-pointer"
                                onClick={() => setDrawerVoucherId(v.id)}
                              >
                                <TableCell>
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <button
                                      type="button"
                                      className="text-left font-semibold text-brand hover:underline"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        setDrawerVoucherId(v.id);
                                      }}
                                    >
                                      {v.code}
                                    </button>
                                    {v.new_user_only ? (
                                      <Badge variant="info">Khách mới</Badge>
                                    ) : null}
                                  </div>
                                  {v.ends_at && (
                                    <div className="text-xs text-muted-foreground tabular-nums">
                                      Đến {formatDateTimeVi(v.ends_at)}
                                    </div>
                                  )}
                                </TableCell>
                                <TableCell className="max-w-64 whitespace-normal">
                                  <div
                                    className="line-clamp-1 font-medium text-foreground"
                                    title={v.name}
                                  >
                                    {v.name}
                                  </div>
                                  <div className="text-xs text-muted-foreground tabular-nums">
                                    Đơn từ {formatVnd(v.min_order_vnd)}
                                    {isPct && v.max_discount_vnd > 0
                                      ? `, tối đa ${formatVnd(v.max_discount_vnd)}`
                                      : ""}
                                  </div>
                                </TableCell>
                                <TableCell className="text-right font-semibold tabular-nums">
                                  {discountStr}
                                </TableCell>
                                <TableCell>
                                  <QuotaProgress
                                    value={v.used_count}
                                    max={Math.max(1, v.quota)}
                                    leftLabel={`${formatInt(v.used_count)} / ${formatInt(v.quota)}`}
                                    rightLabel={`Còn ${formatInt(v.remaining_quota)} lượt`}
                                  />
                                </TableCell>
                                <TableCell className="text-right tabular-nums">
                                  <div>{formatVnd(v.used_budget_vnd)}</div>
                                  {v.budget_vnd > 0 && (
                                    <div className="text-xs text-muted-foreground">
                                      / {formatVnd(v.budget_vnd)}
                                    </div>
                                  )}
                                </TableCell>
                                <TableCell>
                                  <StatusBadge tone={badgeMeta.tone}>{badgeMeta.label}</StatusBadge>
                                </TableCell>
                                <TableCell
                                  className="text-right"
                                  onClick={(e) => e.stopPropagation()}
                                >
                                  {isDeleted ? (
                                    <span className="text-xs text-muted-foreground">—</span>
                                  ) : (
                                    <div className="inline-flex items-center justify-end gap-1">
                                      <Button
                                        type="button"
                                        variant="ghost"
                                        size="xs"
                                        disabled={isBusy}
                                        onClick={() => handleOpenEditVoucher(v)}
                                      >
                                        Sửa
                                      </Button>
                                      <Button
                                        type="button"
                                        variant="ghost"
                                        size="xs"
                                        disabled={isBusy}
                                        onClick={() => void handleToggleVoucherStatus(v)}
                                      >
                                        {rawStatusKey === "ACTIVE" ? "Tạm dừng" : "Kích hoạt lại"}
                                      </Button>
                                      <Button
                                        type="button"
                                        variant="ghost"
                                        size="xs"
                                        disabled={isBusy}
                                        className="text-destructive hover:text-destructive"
                                        onClick={() => setConfirmDeleteVoucher(v)}
                                      >
                                        Xóa
                                      </Button>
                                    </div>
                                  )}
                                </TableCell>
                              </TableRow>
                            );
                          })}
                        </TableBody>
                      </Table>
                    </div>

                    <div className="divide-y divide-border md:hidden">
                      {filteredVouchers.map((v) => {
                        const rawStatusKey = getRawVoucherStatusKey(v);
                        const badgeMeta = resolveVoucherDisplayBadge(v, nowMs);
                        const isDeleted = rawStatusKey === "DELETED";
                        const isBusy = voucherActionBusyId === v.id;
                        return (
                          <div key={v.id} className="space-y-2.5 px-4 py-3">
                            <div className="flex items-start justify-between gap-2">
                              <button
                                type="button"
                                onClick={() => setDrawerVoucherId(v.id)}
                                className="min-w-0 text-left"
                              >
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span className="font-semibold text-brand">{v.code}</span>
                                  {v.new_user_only ? <Badge variant="info">Khách mới</Badge> : null}
                                </div>
                                <div className="truncate text-xs text-muted-foreground">
                                  {v.name}
                                </div>
                              </button>
                              <StatusBadge tone={badgeMeta.tone}>{badgeMeta.label}</StatusBadge>
                            </div>
                            <QuotaProgress
                              value={v.used_count}
                              max={Math.max(1, v.quota)}
                              leftLabel={`${formatInt(v.used_count)}/${formatInt(v.quota)}`}
                              rightLabel={`Còn ${formatInt(v.remaining_quota)} lượt`}
                            />
                            {!isDeleted && (
                              <div className="flex flex-wrap items-center gap-2 pt-0.5">
                                <Button
                                  type="button"
                                  variant="outline"
                                  size="sm"
                                  className="min-h-10"
                                  disabled={isBusy}
                                  onClick={() => handleOpenEditVoucher(v)}
                                >
                                  Sửa
                                </Button>
                                <Button
                                  type="button"
                                  variant="outline"
                                  size="sm"
                                  className="min-h-10"
                                  disabled={isBusy}
                                  onClick={() => void handleToggleVoucherStatus(v)}
                                >
                                  {rawStatusKey === "ACTIVE" ? "Tạm dừng" : "Kích hoạt lại"}
                                </Button>
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="sm"
                                  disabled={isBusy}
                                  className="min-h-10 text-destructive hover:text-destructive"
                                  onClick={() => setConfirmDeleteVoucher(v)}
                                >
                                  Xóa
                                </Button>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </>
                )}
              </IndexTable>
            </section>
          </TabsContent>

          <TabsContent value="programs">
            <PromotionsDiscountProgramsTab
              shopName={shop?.name || "Cửa hàng"}
              initialPrograms={initialDiscountPrograms}
              products={shopProducts}
              showForm={showProgramForm}
              onOpenForm={() => setShowProgramForm(true)}
              onCloseForm={() => setShowProgramForm(false)}
              onNotify={showToast}
              onCountChange={setProgramsCount}
            />
          </TabsContent>

          <TabsContent value="gifts">
            <PromotionsGiftProgramsTab
              programs={giftPrograms}
              onProgramsChange={setGiftPrograms}
              loadError={giftProgramsError}
              products={shopProducts}
              showForm={showGiftForm}
              onShowFormChange={setShowGiftForm}
              onNotify={showToast}
            />
          </TabsContent>

          <TabsContent value="flash" className="space-y-4">
            {flashWindowTabs.length > 0 && (
              <div
                className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4"
                role="tablist"
                aria-label="Khung giờ Flash Sale"
              >
                {flashWindowTabs.map((slot) => {
                  const selected = selectedSlotId === slot.id;
                  return (
                    <button
                      key={slot.id}
                      type="button"
                      role="tab"
                      aria-selected={selected}
                      onClick={() =>
                        setSelectedSlotId((prev) => (prev === slot.id ? "all" : slot.id))
                      }
                      className={cn(
                        "flex flex-col items-start gap-1 rounded-xl border bg-card px-4 py-3 text-left shadow-card transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                        selected
                          ? "border-brand bg-brand/5"
                          : "border-transparent hover:border-border hover:bg-accent/40"
                      )}
                    >
                      <span className="line-clamp-2 text-xs text-muted-foreground">
                        {slot.isUnloadedFallback
                          ? slot.name
                          : `${slot.name} (${slot.statusLabel}${slot.minDiscountPercent ? `, ≥${slot.minDiscountPercent}%` : ""})`}
                      </span>
                      <span className="text-lg font-semibold text-foreground tabular-nums">
                        {formatInt(slot.itemCount)} SKU
                      </span>
                    </button>
                  );
                })}
              </div>
            )}

            <section aria-label="SKU tham gia Flash Sale">
              <IndexTable
                tabs={[
                  { key: "ALL", label: "Tất cả", count: flashItemCounts.ALL },
                  { key: "PENDING", label: "Chờ duyệt", count: flashItemCounts.PENDING },
                  { key: "APPROVED", label: "Đã duyệt", count: flashItemCounts.APPROVED },
                  { key: "REJECTED", label: "Đã từ chối", count: flashItemCounts.REJECTED },
                ]}
                activeTab={flashStatusFilter}
                onTabChange={(k) => setFlashStatusFilter(k as FlashItemStatusFilter)}
                toolbar={
                  selectedSlotId !== "all" ? (
                    <Button
                      type="button"
                      variant="ghost"
                      size="xs"
                      onClick={() => setSelectedSlotId("all")}
                    >
                      Xem tất cả
                    </Button>
                  ) : undefined
                }
              >
                {filteredFlashRows.length === 0 ? (
                  <div className="p-4">
                    <EmptyState
                      icon={Zap}
                      title="Chưa có SKU đăng ký khớp bộ lọc hiện tại"
                      description="Chọn khung giờ đang mở và đăng ký SKU đủ tồn kho để tham gia Flash Sale."
                      action={
                        openFlashSales.length > 0 && selectableFlashSkus.length > 0 ? (
                          <Button
                            size="sm"
                            onClick={() => {
                              setFError(null);
                              setShowFlashForm(true);
                            }}
                          >
                            <Plus className="size-4" aria-hidden="true" />
                            <span>Đăng ký Flash Sale</span>
                          </Button>
                        ) : undefined
                      }
                      className="shadow-none"
                    />
                  </div>
                ) : (
                  <>
                    <div className="hidden md:block">
                      <Table>
                        <TableHeader>
                          <TableRow>
                            <TableHead>Sản phẩm &amp; SKU</TableHead>
                            <TableHead>Khung giờ</TableHead>
                            <TableHead className="text-right">Giá Flash Sale</TableHead>
                            <TableHead>Suất bán</TableHead>
                            <TableHead>Trạng thái</TableHead>
                            <TableHead>Lý do từ chối</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {filteredFlashRows.map((row) => {
                            const stMeta = getFlashItemStatusMeta(row.item.status);
                            const soldPct =
                              row.totalSlots > 0
                                ? Math.min(
                                    100,
                                    Math.max(0, Math.round((row.soldSlots / row.totalSlots) * 100))
                                  )
                                : 0;
                            return (
                              <TableRow key={row.item.id}>
                                <TableCell className="max-w-72 whitespace-normal">
                                  <div className="flex items-center gap-3">
                                    {row.thumb ? (
                                      <img
                                        src={row.thumb}
                                        alt={row.productName}
                                        className="size-10 shrink-0 rounded-md border border-border bg-muted object-cover"
                                        width={40}
                                        height={40}
                                      />
                                    ) : (
                                      <span
                                        className="flex size-10 shrink-0 items-center justify-center rounded-md border border-border bg-muted text-muted-foreground"
                                        aria-hidden="true"
                                      >
                                        <Package className="size-4" />
                                      </span>
                                    )}
                                    <div className="min-w-0">
                                      <div
                                        className="line-clamp-1 font-medium text-foreground"
                                        title={row.productName}
                                      >
                                        {row.productName}
                                      </div>
                                      <div className="text-xs text-muted-foreground">
                                        {row.skuCode}, tối đa {formatInt(row.item.per_user_limit)}
                                        /khách hàng
                                      </div>
                                    </div>
                                  </div>
                                </TableCell>
                                <TableCell className="max-w-64 whitespace-normal">
                                  <div className="space-y-1">
                                    <div className="font-medium text-foreground">
                                      {row.windowName}
                                    </div>
                                    <div className="flex flex-wrap items-center gap-1.5">
                                      <StatusBadge tone={flashWindowStatusTone(row.windowStatus)}>
                                        {row.windowStatusLabel}
                                      </StatusBadge>
                                      {row.windowStartsAt && row.windowEndsAt ? (
                                        <span className="text-xs text-muted-foreground tabular-nums">
                                          {formatDateTimeVi(row.windowStartsAt)} –{" "}
                                          {formatDateTimeVi(row.windowEndsAt)}
                                        </span>
                                      ) : null}
                                    </div>
                                  </div>
                                </TableCell>
                                <TableCell className="text-right tabular-nums">
                                  <div className="flex items-center justify-end gap-1.5">
                                    <Money vnd={row.item.flash_price_vnd} />
                                    {row.originalPrice > row.item.flash_price_vnd && (
                                      <Badge variant="warning">
                                        {formatDiscountPercent(
                                          row.originalPrice,
                                          row.item.flash_price_vnd
                                        )}
                                      </Badge>
                                    )}
                                  </div>
                                </TableCell>
                                <TableCell>
                                  {row.windowStatus === "ended" ? (
                                    <div className="min-w-34 space-y-1">
                                      <Progress value={soldPct} className="h-1.5" />
                                      <div className="text-xs text-muted-foreground tabular-nums">
                                        Đã kết thúc · {row.slotSummaryLabel}
                                      </div>
                                    </div>
                                  ) : (
                                    <QuotaProgress
                                      value={row.soldSlots}
                                      max={Math.max(1, row.totalSlots)}
                                      leftLabel={`${formatInt(row.soldSlots)}/${formatInt(row.totalSlots)}`}
                                      rightLabel={row.slotSummaryLabel}
                                    />
                                  )}
                                </TableCell>
                                <TableCell>
                                  <StatusBadge tone={flashItemStatusTone(row.item.status)}>
                                    {stMeta.label}
                                  </StatusBadge>
                                </TableCell>
                                <TableCell className="max-w-52 whitespace-normal">
                                  {row.item.rejection_reason ? (
                                    <span className="text-xs text-destructive">
                                      {row.item.rejection_reason}
                                    </span>
                                  ) : (
                                    <span className="text-xs text-muted-foreground">—</span>
                                  )}
                                </TableCell>
                              </TableRow>
                            );
                          })}
                        </TableBody>
                      </Table>
                    </div>

                    <div className="md:hidden">
                      {filteredFlashRows.map((row) => {
                        const stMeta = getFlashItemStatusMeta(row.item.status);
                        return (
                          <IndexRowCard
                            key={row.item.id}
                            media={
                              row.thumb ? (
                                <img
                                  src={row.thumb}
                                  alt={row.productName}
                                  className="size-10 rounded-md border border-border bg-muted object-cover"
                                />
                              ) : (
                                <span
                                  className="flex size-10 items-center justify-center rounded-md border border-border bg-muted text-muted-foreground"
                                  aria-hidden="true"
                                >
                                  <Percent className="size-4" />
                                </span>
                              )
                            }
                            title={row.productName}
                            badge={
                              <StatusBadge tone={flashItemStatusTone(row.item.status)}>
                                {stMeta.label}
                              </StatusBadge>
                            }
                            meta={
                              <>
                                <Money vnd={row.item.flash_price_vnd} size="sm" />
                                <span>·</span>
                                {row.windowStatus === "ended" ? (
                                  <span className="tabular-nums">
                                    Đã kết thúc · {row.slotSummaryLabel}
                                  </span>
                                ) : (
                                  <span className="tabular-nums">
                                    {row.slotSummaryLabel} ({formatInt(row.soldSlots)}/
                                    {formatInt(row.totalSlots)})
                                  </span>
                                )}
                                <span>·</span>
                                <span>
                                  {row.isUnloadedWindow
                                    ? row.windowName
                                    : `${row.windowName} (${row.windowStatusLabel})`}
                                </span>
                                {row.item.rejection_reason && (
                                  <span className="w-full text-destructive">
                                    {row.item.rejection_reason}
                                  </span>
                                )}
                              </>
                            }
                          />
                        );
                      })}
                    </div>
                  </>
                )}
              </IndexTable>
            </section>
          </TabsContent>
        </Tabs>
      )}

      {/* Voucher Create / Edit Sheet */}
      <Sheet
        open={showVoucherForm}
        onOpenChange={(open) => {
          if (!open) {
            handleRequestCloseVoucherForm();
          }
        }}
      >
        <SheetContent side="right" className="w-full overflow-y-auto sm:max-w-lg">
          <form
            onSubmit={(e) => void handleSaveVoucher(e)}
            aria-label="Biểu mẫu mã giảm giá"
            noValidate
            className="flex min-h-full flex-col"
          >
            <SheetHeader>
              <SheetTitle>
                {editingVoucher
                  ? `Chỉnh sửa mã giảm giá ${editingVoucher.code}`
                  : "Tạo mã giảm giá mới"}
              </SheetTitle>
              <SheetDescription>
                {editingVoucher && editingVoucher.used_count > 0
                  ? `Mã giảm giá đã có ${formatInt(editingVoucher.used_count)} lượt sử dụng — chỉ được sửa tên hiển thị, tăng tổng lượt/ngân sách và gia hạn kết thúc.`
                  : "Thiết lập điều kiện áp dụng, mức giảm và ngân sách cho mã giảm giá của cửa hàng."}
              </SheetDescription>
            </SheetHeader>

            <div className="flex-1 px-4 pb-4">
              <FieldGroup className="gap-4">
                {vError ? <FieldError>{vError}</FieldError> : null}

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <Field data-invalid={Boolean(vFieldErrors.code) || undefined}>
                    <FieldLabel htmlFor="v-code">Mã giảm giá</FieldLabel>
                    <Input
                      id="v-code"
                      type="text"
                      value={vCode}
                      onChange={(e) => {
                        setVCode(e.target.value);
                        clearVoucherFieldError("code");
                      }}
                      placeholder="GIAM30K"
                      disabled={Boolean(editingVoucher)}
                      aria-invalid={Boolean(vFieldErrors.code) || undefined}
                      aria-describedby={vFieldErrors.code ? "v-code-error" : undefined}
                    />
                    {vFieldErrors.code ? (
                      <FieldError id="v-code-error">{vFieldErrors.code}</FieldError>
                    ) : null}
                  </Field>

                  <Field>
                    <FieldLabel htmlFor="v-name">Tên hiển thị (tùy chọn)</FieldLabel>
                    <Input
                      id="v-name"
                      type="text"
                      value={vName}
                      onChange={(e) => setVName(e.target.value)}
                      placeholder="Ví dụ: Giảm 25.000₫"
                    />
                  </Field>
                </div>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <Field>
                    <FieldLabel htmlFor="v-type">Kiểu giảm</FieldLabel>
                    <Select
                      value={vType}
                      onValueChange={(val) => {
                        setVType(val as "FIXED" | "PERCENT");
                        clearVoucherFieldError("value");
                      }}
                      disabled={
                        Boolean(editingVoucher) &&
                        !canEditVoucherField(editingVoucher!, "discount_type")
                      }
                    >
                      <SelectTrigger id="v-type" className="w-full bg-card">
                        <SelectValue>
                          {vType === "FIXED" ? "Số tiền cố định (₫)" : "Theo phần trăm (%)"}
                        </SelectValue>
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="FIXED">Số tiền cố định (₫)</SelectItem>
                        <SelectItem value="PERCENT">Theo phần trăm (%)</SelectItem>
                      </SelectContent>
                    </Select>
                  </Field>

                  <Field data-invalid={Boolean(vFieldErrors.value) || undefined}>
                    <FieldLabel htmlFor="v-val">
                      {vType === "FIXED" ? "Mức giảm (₫)" : "Phần trăm (%)"}
                    </FieldLabel>
                    <Input
                      id="v-val"
                      type="number"
                      step={1}
                      value={vValue}
                      onChange={(e) => {
                        setVValue(e.target.value);
                        clearVoucherFieldError("value");
                      }}
                      disabled={
                        Boolean(editingVoucher) &&
                        !canEditVoucherField(
                          editingVoucher!,
                          vType === "FIXED" ? "value_vnd" : "discount_percent"
                        )
                      }
                      aria-invalid={Boolean(vFieldErrors.value) || undefined}
                      aria-describedby={vFieldErrors.value ? "v-val-error" : undefined}
                      className="tabular-nums"
                    />
                    {vFieldErrors.value ? (
                      <FieldError id="v-val-error">{vFieldErrors.value}</FieldError>
                    ) : null}
                  </Field>
                </div>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  {vType === "PERCENT" && (
                    <Field>
                      <FieldLabel htmlFor="v-max">Giảm tối đa (₫)</FieldLabel>
                      <Input
                        id="v-max"
                        type="number"
                        min={0}
                        step={1}
                        value={vMaxDiscount}
                        onChange={(e) => setVMaxDiscount(e.target.value)}
                        disabled={
                          Boolean(editingVoucher) &&
                          !canEditVoucherField(editingVoucher!, "max_discount_vnd")
                        }
                        className="tabular-nums"
                      />
                    </Field>
                  )}

                  <Field>
                    <FieldLabel htmlFor="v-min">Đơn tối thiểu (₫)</FieldLabel>
                    <Input
                      id="v-min"
                      type="number"
                      min={0}
                      step={1}
                      value={vMinOrder}
                      onChange={(e) => setVMinOrder(e.target.value)}
                      disabled={
                        Boolean(editingVoucher) &&
                        !canEditVoucherField(editingVoucher!, "min_order_vnd")
                      }
                      className="tabular-nums"
                    />
                  </Field>

                  <Field data-invalid={Boolean(vFieldErrors.quota) || undefined}>
                    <FieldLabel htmlFor="v-quota">Tổng lượt phát hành</FieldLabel>
                    <Input
                      id="v-quota"
                      type="number"
                      min={
                        editingVoucher
                          ? Math.max(
                              1,
                              editingVoucher.used_count > 0
                                ? editingVoucher.quota
                                : editingVoucher.used_count
                            )
                          : 1
                      }
                      step={1}
                      value={vQuota}
                      onChange={(e) => {
                        setVQuota(e.target.value);
                        clearVoucherFieldError("quota");
                      }}
                      aria-invalid={Boolean(vFieldErrors.quota) || undefined}
                      aria-describedby={vFieldErrors.quota ? "v-quota-error" : undefined}
                      className="tabular-nums"
                    />
                    {vFieldErrors.quota ? (
                      <FieldError id="v-quota-error">{vFieldErrors.quota}</FieldError>
                    ) : null}
                  </Field>

                  <Field>
                    <FieldLabel htmlFor="v-per-user">Giới hạn mỗi khách hàng</FieldLabel>
                    <Input
                      id="v-per-user"
                      type="number"
                      min={1}
                      step={1}
                      value={vPerUser}
                      onChange={(e) => setVPerUser(e.target.value)}
                      disabled={
                        Boolean(editingVoucher) &&
                        !canEditVoucherField(editingVoucher!, "per_user_limit")
                      }
                      className="tabular-nums"
                    />
                  </Field>

                  <Field data-invalid={Boolean(vFieldErrors.budget) || undefined}>
                    <FieldLabel htmlFor="v-budget">Ngân sách tối đa (₫)</FieldLabel>
                    <Input
                      id="v-budget"
                      type="number"
                      min={
                        editingVoucher &&
                        editingVoucher.used_count > 0 &&
                        (editingVoucher.budget_vnd ?? 0) > 0
                          ? editingVoucher.budget_vnd
                          : 0
                      }
                      step={1}
                      value={vBudget}
                      onChange={(e) => {
                        setVBudget(e.target.value);
                        clearVoucherFieldError("budget");
                      }}
                      disabled={
                        Boolean(editingVoucher) &&
                        editingVoucher!.used_count > 0 &&
                        (editingVoucher!.budget_vnd ?? 0) === 0
                      }
                      aria-invalid={Boolean(vFieldErrors.budget) || undefined}
                      aria-describedby={vFieldErrors.budget ? "v-budget-error" : undefined}
                      className="tabular-nums"
                    />
                    {vFieldErrors.budget ? (
                      <FieldError id="v-budget-error">{vFieldErrors.budget}</FieldError>
                    ) : null}
                  </Field>
                </div>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <Field>
                    <FieldLabel htmlFor="v-start">Bắt đầu áp dụng</FieldLabel>
                    <Input
                      id="v-start"
                      type="datetime-local"
                      value={vStartsAt}
                      onChange={(e) => {
                        setVStartsAt(e.target.value);
                        clearVoucherFieldError("ends_at");
                      }}
                      disabled={
                        Boolean(editingVoucher) &&
                        !canEditVoucherField(editingVoucher!, "starts_at")
                      }
                    />
                  </Field>

                  <Field data-invalid={Boolean(vFieldErrors.ends_at) || undefined}>
                    <FieldLabel htmlFor="v-end">Kết thúc áp dụng</FieldLabel>
                    <Input
                      id="v-end"
                      type="datetime-local"
                      value={vEndsAt}
                      onChange={(e) => {
                        setVEndsAt(e.target.value);
                        clearVoucherFieldError("ends_at");
                      }}
                      aria-invalid={Boolean(vFieldErrors.ends_at) || undefined}
                      aria-describedby={vFieldErrors.ends_at ? "v-end-error" : undefined}
                    />
                    {vFieldErrors.ends_at ? (
                      <FieldError id="v-end-error">{vFieldErrors.ends_at}</FieldError>
                    ) : null}
                  </Field>
                </div>

                <Field orientation="horizontal">
                  <label
                    htmlFor="v-new-user-only"
                    className="flex cursor-pointer items-start gap-2.5 text-sm leading-snug"
                  >
                    <Checkbox
                      id="v-new-user-only"
                      checked={vNewUserOnly}
                      onCheckedChange={(checked) => setVNewUserOnly(checked === true)}
                      disabled={
                        Boolean(editingVoucher) &&
                        !canEditVoucherField(editingVoucher!, "new_user_only")
                      }
                      className="mt-0.5"
                    />
                    <span className="space-y-0.5">
                      <span className="block font-medium text-foreground">
                        Chỉ áp dụng cho khách hàng mới
                      </span>
                      <span className="block text-xs text-muted-foreground">
                        Chỉ khách hàng chưa từng đặt hàng thành công tại cửa hàng mới lưu và áp dụng
                        được mã này.
                      </span>
                    </span>
                  </label>
                </Field>
              </FieldGroup>
            </div>

            <SheetFooter className="flex-row justify-end gap-2 border-t border-border">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={handleRequestCloseVoucherForm}
              >
                Hủy
              </Button>
              <Button type="submit" size="sm" disabled={vBusy}>
                {vBusy ? "Đang lưu..." : editingVoucher ? "Lưu thay đổi" : "Tạo mã giảm giá"}
              </Button>
            </SheetFooter>
          </form>
        </SheetContent>
      </Sheet>

      {/* Flash Sale Registration Sheet */}
      <Sheet open={showFlashForm} onOpenChange={(open) => !open && setShowFlashForm(false)}>
        <SheetContent side="right" className="w-full overflow-y-auto sm:max-w-lg">
          <form
            onSubmit={(e) => void handleRegisterFlash(e)}
            aria-label="Đăng ký SKU vào Flash Sale"
            noValidate
            className="flex min-h-full flex-col"
          >
            <SheetHeader>
              <SheetTitle>Đăng ký suất Flash Sale</SheetTitle>
              <SheetDescription>
                {selectedFlashWindow?.min_discount_percent
                  ? `Khung giờ yêu cầu giảm tối thiểu ${selectedFlashWindow.min_discount_percent}%`
                  : "Quản trị viên duyệt suất Flash Sale trước khi mở bán."}
              </SheetDescription>
            </SheetHeader>

            <div className="flex-1 px-4 pb-4">
              <FieldGroup className="gap-4">
                {fError ? <FieldError>{fError}</FieldError> : null}

                <Field>
                  <FieldLabel htmlFor="f-slot">Khung giờ</FieldLabel>
                  <Select value={fSlotId || undefined} onValueChange={setFSlotId}>
                    <SelectTrigger id="f-slot" className="w-full bg-card">
                      <SelectValue placeholder="Chọn khung giờ Flash Sale">
                        {(() => {
                          const slot = openFlashSales.find((s) => s.id === fSlotId);
                          if (!slot) return null;
                          return `${slot.name}${slot.min_discount_percent ? ` (giảm ≥${slot.min_discount_percent}%)` : ""}`;
                        })()}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      {openFlashSales.map((slot) => (
                        <SelectItem key={slot.id} value={slot.id}>
                          {slot.name}
                          {slot.min_discount_percent
                            ? ` (giảm ≥${slot.min_discount_percent}%)`
                            : ""}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </Field>

                <Field>
                  <FieldLabel htmlFor="f-sku">Biến thể SKU</FieldLabel>
                  <Select value={fSkuId || undefined} onValueChange={setFSkuId}>
                    <SelectTrigger id="f-sku" className="w-full bg-card">
                      <SelectValue placeholder="Chọn biến thể SKU">
                        {selectedFlashSkuEntry
                          ? `${selectedFlashSkuEntry.product.name} (${selectedFlashSkuEntry.sku.sku_code}, ${formatVnd(selectedFlashSkuEntry.sku.price_vnd)}, tồn kho ${formatInt(selectedFlashSkuEntry.sku.available_stock)})`
                          : null}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      {selectableFlashSkus.map(({ product, sku }) => (
                        <SelectItem key={sku.id} value={sku.id}>
                          {product.name} ({sku.sku_code}, {formatVnd(sku.price_vnd)}, tồn kho{" "}
                          {formatInt(sku.available_stock)})
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  {selectedFlashSkuEntry && (
                    <FieldDescription className="text-xs tabular-nums">
                      Giá gốc: {formatVnd(selectedFlashSkuEntry.sku.price_vnd)}
                      {selectedFlashSkuEntry.sku.min_price_30d_vnd
                        ? ` · Thấp nhất 30 ngày: ${formatVnd(selectedFlashSkuEntry.sku.min_price_30d_vnd)}`
                        : ""}
                    </FieldDescription>
                  )}
                </Field>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <Field>
                    <FieldLabel htmlFor="f-price">Giá Flash Sale (₫)</FieldLabel>
                    <Input
                      id="f-price"
                      type="number"
                      min={1}
                      step={1}
                      value={fPriceStr}
                      onChange={(e) => setFPriceStr(e.target.value)}
                      className="tabular-nums"
                    />
                  </Field>

                  <Field>
                    <FieldLabel htmlFor="f-quota">Suất cam kết</FieldLabel>
                    <Input
                      id="f-quota"
                      type="number"
                      min={1}
                      step={1}
                      value={fQuotaStr}
                      onChange={(e) => setFQuotaStr(e.target.value)}
                      className="tabular-nums"
                    />
                  </Field>
                </div>

                <Field>
                  <FieldLabel htmlFor="f-limit">Giới hạn mỗi khách hàng</FieldLabel>
                  <Input
                    id="f-limit"
                    type="number"
                    min={1}
                    max={10}
                    step={1}
                    value={fLimitStr}
                    onChange={(e) => setFLimitStr(e.target.value)}
                    className="tabular-nums"
                  />
                </Field>
              </FieldGroup>
            </div>

            <SheetFooter className="flex-row justify-end gap-2 border-t border-border">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setShowFlashForm(false)}
              >
                Hủy
              </Button>
              <Button type="submit" size="sm" disabled={fBusy}>
                {fBusy ? "Đang gửi..." : "Đăng ký suất"}
              </Button>
            </SheetFooter>
          </form>
        </SheetContent>
      </Sheet>

      {/* Quick Voucher Detail Sheet */}
      <Sheet
        open={Boolean(drawerVoucher)}
        onOpenChange={(open) => !open && setDrawerVoucherId(null)}
      >
        <SheetContent side="right" className="w-full overflow-y-auto sm:max-w-md">
          {drawerVoucher ? (
            <>
              <SheetHeader>
                <div className="flex flex-wrap items-center gap-2 pr-6">
                  <SheetTitle>{drawerVoucher.code}</SheetTitle>
                  {(() => {
                    const badge = resolveVoucherDisplayBadge(drawerVoucher, nowMs);
                    return <StatusBadge tone={badge.tone}>{badge.label}</StatusBadge>;
                  })()}
                </div>
                <SheetDescription>{drawerVoucher.name}</SheetDescription>
              </SheetHeader>

              <div className="px-4">
                <dl className="divide-y divide-border text-sm">
                  <div className="flex items-center justify-between gap-4 py-2.5">
                    <dt className="text-sm text-muted-foreground">Mức giảm</dt>
                    <dd className="font-semibold text-foreground tabular-nums">
                      {drawerVoucher.discount_type.toUpperCase() === "PERCENT"
                        ? `${drawerVoucher.discount_percent}%`
                        : formatVnd(drawerVoucher.value_vnd)}
                    </dd>
                  </div>
                  {drawerVoucher.max_discount_vnd > 0 && (
                    <div className="flex items-center justify-between gap-4 py-2.5">
                      <dt className="text-sm text-muted-foreground">Giảm tối đa</dt>
                      <dd className="text-foreground tabular-nums">
                        {formatVnd(drawerVoucher.max_discount_vnd)}
                      </dd>
                    </div>
                  )}
                  <div className="flex items-center justify-between gap-4 py-2.5">
                    <dt className="text-sm text-muted-foreground">Đơn tối thiểu</dt>
                    <dd className="text-foreground tabular-nums">
                      {formatVnd(drawerVoucher.min_order_vnd)}
                    </dd>
                  </div>
                  <div className="flex items-center justify-between gap-4 py-2.5">
                    <dt className="text-sm text-muted-foreground">Đã dùng / phát hành</dt>
                    <dd className="text-foreground tabular-nums">
                      {formatInt(drawerVoucher.used_count)} / {formatInt(drawerVoucher.quota)}
                    </dd>
                  </div>
                  <div className="flex items-center justify-between gap-4 py-2.5">
                    <dt className="text-sm text-muted-foreground">Ngân sách đã dùng</dt>
                    <dd className="text-foreground tabular-nums">
                      {formatVnd(drawerVoucher.used_budget_vnd)}
                      {drawerVoucher.budget_vnd > 0
                        ? ` / ${formatVnd(drawerVoucher.budget_vnd)}`
                        : ""}
                    </dd>
                  </div>
                  <div className="flex items-center justify-between gap-4 py-2.5">
                    <dt className="text-sm text-muted-foreground">Đối tượng áp dụng</dt>
                    <dd className="text-foreground">
                      {drawerVoucher.new_user_only ? "Chỉ khách hàng mới" : "Tất cả khách hàng"}
                    </dd>
                  </div>
                  <div className="flex items-center justify-between gap-4 py-2.5">
                    <dt className="text-sm text-muted-foreground">Giới hạn mỗi khách hàng</dt>
                    <dd className="text-foreground tabular-nums">
                      {formatInt(drawerVoucher.per_user_limit)} lượt
                    </dd>
                  </div>
                  {drawerVoucher.starts_at && (
                    <div className="flex items-center justify-between gap-4 py-2.5">
                      <dt className="text-sm text-muted-foreground">Bắt đầu</dt>
                      <dd className="text-foreground tabular-nums">
                        {formatDateTimeVi(drawerVoucher.starts_at)}
                      </dd>
                    </div>
                  )}
                  {drawerVoucher.ends_at && (
                    <div className="flex items-center justify-between gap-4 py-2.5">
                      <dt className="text-sm text-muted-foreground">Kết thúc</dt>
                      <dd className="text-foreground tabular-nums">
                        {formatDateTimeVi(drawerVoucher.ends_at)}
                      </dd>
                    </div>
                  )}
                </dl>
              </div>

              <SheetFooter className="flex-row justify-end gap-2 border-t border-border">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => handleCopyCode(drawerVoucher.code)}
                >
                  <Copy className="size-3.5" aria-hidden="true" />
                  <span>Sao chép mã</span>
                </Button>
                {getRawVoucherStatusKey(drawerVoucher) !== "DELETED" && (
                  <Button
                    type="button"
                    size="sm"
                    onClick={() => {
                      const target = drawerVoucher;
                      setDrawerVoucherId(null);
                      handleOpenEditVoucher(target);
                    }}
                  >
                    Chỉnh sửa
                  </Button>
                )}
              </SheetFooter>
            </>
          ) : null}
        </SheetContent>
      </Sheet>

      {/* Discard Voucher Form Changes Confirmation */}
      <AlertDialog open={confirmDiscardVoucher} onOpenChange={setConfirmDiscardVoucher}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Bỏ thay đổi?</AlertDialogTitle>
            <AlertDialogDescription>
              Các thay đổi chưa được lưu trong biểu mẫu mã giảm giá sẽ bị mất.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Tiếp tục chỉnh sửa</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                setConfirmDiscardVoucher(false);
                resetVoucherForm();
                setShowVoucherForm(false);
              }}
            >
              Bỏ thay đổi
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Delete Voucher Confirmation */}
      <AlertDialog
        open={Boolean(confirmDeleteVoucher)}
        onOpenChange={(open) => !open && setConfirmDeleteVoucher(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Xóa mã giảm giá {confirmDeleteVoucher?.code}?</AlertDialogTitle>
            <AlertDialogDescription>
              Mã giảm giá sau khi xóa sẽ ngừng áp dụng trên cửa hàng và không thể khôi phục.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Hủy</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={!confirmDeleteVoucher || voucherActionBusyId === confirmDeleteVoucher.id}
              onClick={() => {
                if (confirmDeleteVoucher) {
                  void handleDeleteVoucher(confirmDeleteVoucher);
                }
              }}
            >
              Xóa
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
