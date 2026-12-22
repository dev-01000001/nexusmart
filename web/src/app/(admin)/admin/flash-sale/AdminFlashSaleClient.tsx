"use client";

import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { AlertCircle, ArrowLeft, Info, Plus, RefreshCw, Search, Ticket, Zap } from "lucide-react";
import {
  DetailLayout,
  DiscardDialog,
  EmptyState,
  ErrorState,
  IndexRowCard,
  IndexTable,
  MetricStrip,
  Money,
  PageContainer,
  PageHeader,
  SaveBar,
  StatusBadge,
  type StatusTone,
} from "@/components/app";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Separator } from "@/components/ui/separator";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { api, getErrorMessage } from "@/lib/api";
import { roleHasCapability } from "@/lib/admin-rbac";
import {
  formatDateTimeVi,
  formatInt,
  formatVnIsoDate,
  formatVnd,
  formatVoucherBenefit,
} from "@/lib/format";
import type { GatewayCategory, GatewayVoucher, PaginatedResponse } from "@/lib/gateway-types";
import { isoToVnLocalInput, localVnInputToIso } from "@/features/admin/adminMeta";
import type {
  GwAdminFlashSaleExtended,
  GwAdminFlashSaleItemExtended,
} from "@/features/admin/adminApiTypes";
import {
  getVoucherScopeMeta,
  MAX_VOUCHER_INT32,
  validateAdminVoucherInput,
  validateAdminVoucherUpdateInput,
} from "@/features/admin/adminComplaintsTypes";
import {
  buildAdminVoucherCreatePayload,
  buildAdminVoucherUpdatePayload,
  buildPlatformVouchersSummary,
  canEndFlashSaleEarly,
  computeFlashDiscountPercent,
  createLatestRequestGuard,
  FLASH_SALE_AUTO_REFRESH_INTERVAL_MS,
  formatFlashSaleItemsNotice,
  getFlashSaleItemReviewState,
  getFlashSaleWindowMeta,
  hasLivePromotionCampaign,
  loadAdminFlashSaleItems,
  loadAdminFlashSaleWindows,
  MAX_FLASH_SALE_DISCOUNT_PERCENT,
  mergeFlashSaleItems,
  normalizeFlashSaleCampaignReport,
  validateCreateFlashSaleInput,
  type AdminFlashSaleReportResponse,
  type AdminVoucherFormState,
  type FlashSaleItemsLoadMeta,
  type LatestRequestGuard,
  type NormalizedFlashSaleReportView,
} from "@/features/admin/AdminFlashSaleHelpers";
import { AdminStateGate, AdminSuspenseFallback } from "@/features/admin/AdminStateGate";
import { useAdminContext } from "@/features/admin/AdminShell";
import { useAdminShopNames } from "@/features/admin/useAdminShopNames";
import {
  ConfirmActionDialog,
  DetailGrid,
  DetailItem,
  FilterSelect,
  TableLoadingSkeleton,
  flashItemStatusTone,
  flashWindowStateTone,
  pillToneToStatusTone,
} from "@/features/admin/config/adminUiHelpers";

type FlashTab = "slots" | "windows" | "vouchers" | "coins";
export type ItemFilter = "all" | "PENDING" | "APPROVED" | "REJECTED" | "ENDED";
type WindowStatusFilter = "" | "UPCOMING" | "ACTIVE" | "ENDED";

export interface AdminFlashSaleEntry {
  flashSale: GwAdminFlashSaleExtended;
  item: GwAdminFlashSaleItemExtended;
}

export interface AdminFlashSaleSlotCounts {
  PENDING: number;
  APPROVED: number;
  REJECTED: number;
  ENDED: number;
  all: number;
  live: number;
}

export function computeAdminFlashSaleSlotCounts(
  entries: readonly AdminFlashSaleEntry[],
  flashSales: readonly GwAdminFlashSaleExtended[],
  nowMs: number
): AdminFlashSaleSlotCounts {
  const byStatus = { PENDING: 0, APPROVED: 0, REJECTED: 0, ENDED: 0 };
  for (const { flashSale, item } of entries) {
    if (getFlashSaleWindowMeta(flashSale, nowMs).state === "ENDED") {
      byStatus.ENDED += 1;
      continue;
    }
    if (getFlashSaleItemReviewState(item, flashSale, nowMs).canReview) {
      byStatus.PENDING += 1;
      continue;
    }
    const s = item.status.toUpperCase();
    if (s === "APPROVED" || s === "REJECTED") {
      byStatus[s] += 1;
    }
  }
  const live = flashSales.filter(
    (fs) => getFlashSaleWindowMeta(fs, nowMs).state === "ACTIVE"
  ).length;
  return { ...byStatus, all: entries.length, live };
}

export function filterAdminFlashSaleEntries(
  entries: readonly AdminFlashSaleEntry[],
  itemFilter: ItemFilter,
  query: string,
  nowMs: number,
  shopLabelFn: (shopId: string | null | undefined) => string
): AdminFlashSaleEntry[] {
  const q = query.trim().toLowerCase();
  return entries.filter(({ flashSale, item }) => {
    const windowEnded = getFlashSaleWindowMeta(flashSale, nowMs).state === "ENDED";
    if (itemFilter === "PENDING") {
      if (!getFlashSaleItemReviewState(item, flashSale, nowMs).canReview) return false;
    } else if (itemFilter === "ENDED") {
      if (!windowEnded) return false;
    } else if (itemFilter !== "all") {
      if (windowEnded || item.status.toUpperCase() !== itemFilter) return false;
    }
    if (!q) return true;
    return (
      shopLabelFn(item.shop_id).toLowerCase().includes(q) ||
      (item.product_name ?? "").toLowerCase().includes(q) ||
      (item.sku_name ?? "").toLowerCase().includes(q) ||
      (item.sku_code ?? "").toLowerCase().includes(q) ||
      flashSale.name.toLowerCase().includes(q) ||
      item.sku_id.toLowerCase().includes(q) ||
      item.id.toLowerCase().includes(q)
    );
  });
}

const REJECT_REASON = "Giá Flash Sale hoặc số suất chưa phù hợp với khung giờ này";

export interface AdminFlashSaleClientProps {
  initialFlashSales: GwAdminFlashSaleExtended[];
  initialFlashSalesTotal?: number;
  shopNames: Record<string, string>;
  categories?: GatewayCategory[];
  initialVouchers?: GatewayVoucher[];
  loadError: string | null;
  initialItemsError?: string | null;
  initialItemsMeta?: FlashSaleItemsLoadMeta | null;
  serverNowMs?: number;
}

interface CreateFieldErrors {
  name?: string;
  start?: string;
  end?: string;
  minDiscount?: string;
  categories?: string;
}

function defaultWindowRange(baseMs: number): { startLocal: string; endLocal: string } {
  const datePart = formatVnIsoDate(baseMs + 24 * 3600_000);
  return {
    startLocal: `${datePart}T12:00`,
    endLocal: `${datePart}T14:00`,
  };
}

function defaultVoucherRange(baseMs: number): { startLocal: string; endLocal: string } {
  const startDate = formatVnIsoDate(baseMs);
  const endDate = formatVnIsoDate(baseMs + 7 * 24 * 3600_000);
  return {
    startLocal: `${startDate}T00:00`,
    endLocal: `${endDate}T23:59`,
  };
}

function getItemStatusMeta(
  status: string,
  windowEnded = false
): { label: string; tone: StatusTone } {
  const upper = status.toUpperCase();
  switch (upper) {
    case "APPROVED":
      return { label: "Đã duyệt", tone: flashItemStatusTone(upper) };
    case "REJECTED":
      return { label: "Đã từ chối", tone: flashItemStatusTone(upper) };
    case "PENDING":
      if (windowEnded) {
        return { label: "Khung giờ đã kết thúc", tone: "neutral" };
      }
      return { label: "Chờ duyệt", tone: flashItemStatusTone(upper) };
    default:
      return { label: "Đang xử lý", tone: "neutral" };
  }
}

function getVoucherStatusBadge(v: GatewayVoucher): { label: string; tone: StatusTone } {
  const st = (v.status ?? "").toUpperCase();
  if (st === "DELETED") return { label: "Đã xóa", tone: "critical" };
  if (st === "PAUSED" || !v.is_active) return { label: "Tạm dừng", tone: "neutral" };
  return { label: "Đang hoạt động", tone: "success" };
}

type SheetState =
  | { kind: "slot"; flashSaleId: string; itemId: string }
  | { kind: "window"; flashSaleId: string }
  | null;

function FlashSaleWorkspace({
  initialFlashSales,
  initialFlashSalesTotal,
  shopNames,
  categories = [],
  initialVouchers = [],
  loadError,
  initialItemsError = null,
  initialItemsMeta = null,
  serverNowMs,
  initialQuery,
}: AdminFlashSaleClientProps & { initialQuery: string }) {
  const router = useRouter();
  const { user, showToast } = useAdminContext();

  const canWriteFlashSales = roleHasCapability(user.role, "flash_sales.write");
  const canApproveItems = roleHasCapability(user.role, "flash_sales.items.approve");
  const canReadVouchers = roleHasCapability(user.role, "vouchers.read");
  const canWriteVouchers = roleHasCapability(user.role, "vouchers.write");

  const [flashSales, setFlashSales] = useState<GwAdminFlashSaleExtended[]>(initialFlashSales);
  const [flashSalesTotal, setFlashSalesTotal] = useState<number>(
    Math.max(initialFlashSalesTotal ?? 0, initialFlashSales.length)
  );
  const [itemsError, setItemsError] = useState<string | null>(initialItemsError);
  const [itemsMeta, setItemsMeta] = useState<FlashSaleItemsLoadMeta | null>(initialItemsMeta);
  const [vouchers, setVouchers] = useState<GatewayVoucher[]>(initialVouchers);
  const [vouchersLoading, setVouchersLoading] = useState(false);
  const [vouchersError, setVouchersError] = useState<string | null>(null);

  // Platform voucher create / edit sheet state (UC-A07)
  const [voucherSheetOpen, setVoucherSheetOpen] = useState(false);
  const [editingVoucher, setEditingVoucher] = useState<GatewayVoucher | null>(null);
  const [voucherForm, setVoucherForm] = useState<AdminVoucherFormState>(() => {
    const range = defaultVoucherRange(serverNowMs ?? Date.now());
    return {
      code: "",
      name: "",
      scope: "PLATFORM",
      discountType: "FIXED",
      valueVnd: "20000",
      discountPercent: "10",
      maxDiscountVnd: "0",
      minOrderVnd: "0",
      quota: "100",
      perUserLimit: "1",
      budgetVnd: "0",
      startLocal: range.startLocal,
      endLocal: range.endLocal,
    };
  });
  const [voucherFormError, setVoucherFormError] = useState<string | null>(null);
  const [voucherSaving, setVoucherSaving] = useState(false);
  const [togglingVoucherId, setTogglingVoucherId] = useState<string | null>(null);

  const initialTotalItems = initialFlashSales.reduce((s, f) => s + (f.items?.length ?? 0), 0);
  const [activeTab, setActiveTab] = useState<FlashTab>(
    initialTotalItems > 0 || Boolean(initialItemsError) ? "slots" : "windows"
  );
  const [itemFilter, setItemFilter] = useState<ItemFilter>("all");
  const [windowStatusFilter, setWindowStatusFilter] = useState<WindowStatusFilter>("");
  const [windowsLoading, setWindowsLoading] = useState(false);
  const [query, setQuery] = useState(initialQuery);
  const [now, setNow] = useState(() => serverNowMs ?? Date.now());
  const autoRefreshingRef = useRef(false);
  const windowsLoadingRef = useRef(false);
  const flashSalesGuardRef = useRef<LatestRequestGuard | null>(null);

  const getFlashSalesGuard = useCallback(() => {
    if (!flashSalesGuardRef.current) {
      flashSalesGuardRef.current = createLatestRequestGuard();
    }
    return flashSalesGuardRef.current;
  }, []);

  useEffect(() => {
    return () => {
      flashSalesGuardRef.current?.next();
    };
  }, []);

  // A3 Create form view state (inline A3 view with SaveBar + per-field FieldError)
  const [mode, setMode] = useState<"list" | "create">("list");
  const defaultRange = useMemo(() => defaultWindowRange(now), [now]);
  const [name, setName] = useState("");
  const [startLocal, setStartLocal] = useState(defaultRange.startLocal);
  const [endLocal, setEndLocal] = useState(defaultRange.endLocal);
  const [minDiscountPercent, setMinDiscountPercent] = useState("10");
  const [selectedCategoryIds, setSelectedCategoryIds] = useState<string[]>([]);
  const [queueEnabled, setQueueEnabled] = useState(false);
  const [createDirty, setCreateDirty] = useState(false);
  const [confirmingClose, setConfirmingClose] = useState(false);
  const [creating, setCreating] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<CreateFieldErrors>({});
  const [submitError, setSubmitError] = useState<string | null>(null);

  const nameInputRef = useRef<HTMLInputElement | null>(null);
  const startInputRef = useRef<HTMLInputElement | null>(null);
  const endInputRef = useRef<HTMLInputElement | null>(null);
  const minDiscountInputRef = useRef<HTMLInputElement | null>(null);

  // Sheet inspection state
  const [sheet, setSheet] = useState<SheetState>(null);
  const [windowReportById, setWindowReportById] = useState<
    Record<
      string,
      {
        loading: boolean;
        error: string | null;
        report: NormalizedFlashSaleReportView | null;
      }
    >
  >({});
  const windowReportAbortRef = useRef<AbortController | null>(null);

  const loadWindowReport = useCallback(async (flashSaleId: string) => {
    const cleanId = flashSaleId.trim();
    if (!cleanId) return;
    windowReportAbortRef.current?.abort();
    const controller = new AbortController();
    windowReportAbortRef.current = controller;

    setWindowReportById((prev) => ({
      ...prev,
      [cleanId]: {
        loading: true,
        error: null,
        report: prev[cleanId]?.report ?? null,
      },
    }));

    try {
      const res = await api<AdminFlashSaleReportResponse>(
        `/api/admin/flash-sales/${encodeURIComponent(cleanId)}/report`,
        { signal: controller.signal }
      );
      if (controller.signal.aborted) return;
      setWindowReportById((prev) => ({
        ...prev,
        [cleanId]: {
          loading: false,
          error: null,
          report: normalizeFlashSaleCampaignReport(res),
        },
      }));
    } catch (err) {
      if (controller.signal.aborted) return;
      setWindowReportById((prev) => ({
        ...prev,
        [cleanId]: {
          loading: false,
          error: getErrorMessage(
            err,
            "Không thể tải báo cáo tổng kết khung giờ Flash Sale từ hệ thống."
          ),
          report: prev[cleanId]?.report ?? null,
        },
      }));
    }
  }, []);

  useEffect(() => {
    if (sheet?.kind === "window" && sheet.flashSaleId) {
      void loadWindowReport(sheet.flashSaleId);
    }
    return () => {
      windowReportAbortRef.current?.abort();
    };
  }, [sheet, loadWindowReport]);

  const [busyItemId, setBusyItemId] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<"approve" | "reject" | null>(null);
  const [rejectDraft, setRejectDraft] = useState("");

  const [confirmEndWindow, setConfirmEndWindow] = useState<GwAdminFlashSaleExtended | null>(null);
  const [endingWindow, setEndingWindow] = useState(false);

  const categoryNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const c of categories) map.set(c.id, c.name);
    return map;
  }, [categories]);

  const resetCreateForm = useCallback(() => {
    setName("");
    setStartLocal(defaultRange.startLocal);
    setEndLocal(defaultRange.endLocal);
    setMinDiscountPercent("10");
    setSelectedCategoryIds([]);
    setQueueEnabled(false);
    setFieldErrors({});
    setSubmitError(null);
    setCreateDirty(false);
  }, [defaultRange]);

  const openCreateView = () => {
    resetCreateForm();
    setMode("create");
  };

  const closeCreateView = () => {
    resetCreateForm();
    setMode("list");
  };

  const requestCloseCreateView = () => {
    if (createDirty) setConfirmingClose(true);
    else closeCreateView();
  };

  const reloadFlashSales = useCallback(
    async (statusFilter: WindowStatusFilter, opts?: { silent?: boolean }) => {
      const guard = getFlashSalesGuard();
      const reqSeq = guard.next();
      const silent = Boolean(opts?.silent);
      if (!silent) {
        windowsLoadingRef.current = true;
        setWindowsLoading(true);
      }
      try {
        const [salesSettled, itemsSettled] = await Promise.allSettled([
          loadAdminFlashSaleWindows((page, pageSize) => {
            const qs = new URLSearchParams({
              page: String(page),
              page_size: String(pageSize),
            });
            if (statusFilter) qs.set("status", statusFilter);
            return api<PaginatedResponse<GwAdminFlashSaleExtended>>(
              `/api/admin/flash-sales?${qs.toString()}`
            );
          }),
          loadAdminFlashSaleItems(({ status, page, pageSize }) => {
            const itemQs = new URLSearchParams({
              page: String(page),
              page_size: String(pageSize),
            });
            if (status) itemQs.set("status", status);
            return api<PaginatedResponse<GwAdminFlashSaleItemExtended>>(
              `/api/admin/flash-sale-items?${itemQs.toString()}`
            );
          }),
        ]);
        if (!guard.isLatest(reqSeq)) return;

        let itemsLoaded: Awaited<
          ReturnType<typeof loadAdminFlashSaleItems<GwAdminFlashSaleItemExtended>>
        > | null = null;
        if (itemsSettled.status === "fulfilled") {
          itemsLoaded = itemsSettled.value;
          setItemsMeta(itemsLoaded.meta);
          setItemsError(itemsLoaded.error);
        } else if (!silent) {
          setItemsError(
            getErrorMessage(
              itemsSettled.reason,
              "Không thể tải danh sách suất đăng ký Flash Sale. Vui lòng thử lại."
            )
          );
        }

        if (salesSettled.status === "fulfilled") {
          const nextSales = salesSettled.value.items ?? [];
          const mergedSales = itemsLoaded
            ? mergeFlashSaleItems(nextSales, itemsLoaded.items)
            : nextSales;
          setFlashSales(mergedSales);
          setFlashSalesTotal(Math.max(salesSettled.value.total, mergedSales.length));
        } else if (!silent) {
          showToast(
            getErrorMessage(
              salesSettled.reason,
              "Không thể tải danh sách khung giờ Flash Sale. Vui lòng thử lại."
            )
          );
          if (itemsLoaded && itemsLoaded.items.length > 0) {
            setFlashSales((prev) => mergeFlashSaleItems(prev, itemsLoaded.items));
          }
        }
      } finally {
        if (guard.isLatest(reqSeq)) {
          windowsLoadingRef.current = false;
          setWindowsLoading(false);
        }
      }
    },
    [getFlashSalesGuard, showToast]
  );

  const reloadVouchers = useCallback(
    async (opts?: { silent?: boolean }) => {
      if (!canReadVouchers) return;
      const silent = Boolean(opts?.silent);
      if (!silent) {
        setVouchersLoading(true);
        setVouchersError(null);
      }
      try {
        const res = await api<{ vouchers: GatewayVoucher[] }>(
          "/api/admin/vouchers?include_inactive=true"
        );
        setVouchers(res.vouchers ?? []);
        setVouchersError(null);
      } catch (err) {
        if (!silent) {
          const msg = getErrorMessage(
            err,
            "Không thể tải danh sách mã giảm giá của nền tảng. Vui lòng thử lại."
          );
          setVouchersError(msg);
          showToast(msg);
        }
      } finally {
        if (!silent) setVouchersLoading(false);
      }
    },
    [canReadVouchers, showToast]
  );

  const hasLiveCampaign = useMemo(
    () => hasLivePromotionCampaign(flashSales, vouchers, now),
    [flashSales, vouchers, now]
  );

  const vouchersSummary = useMemo(
    () => buildPlatformVouchersSummary(vouchers, now),
    [vouchers, now]
  );

  // UC-A07 B5: auto-refresh live campaigns every >=30s ONLY while tab is visible; clean up on unmount.
  useEffect(() => {
    if (!hasLiveCampaign || mode !== "list") return;
    const timer = window.setInterval(() => {
      if (typeof document !== "undefined" && document.visibilityState !== "visible") return;
      if (autoRefreshingRef.current || windowsLoadingRef.current || voucherSheetOpen) return;
      autoRefreshingRef.current = true;
      setNow(Date.now());
      void Promise.allSettled([
        reloadFlashSales(windowStatusFilter, { silent: true }),
        canReadVouchers ? reloadVouchers({ silent: true }) : Promise.resolve(),
      ]).finally(() => {
        autoRefreshingRef.current = false;
      });
    }, FLASH_SALE_AUTO_REFRESH_INTERVAL_MS);
    return () => {
      window.clearInterval(timer);
    };
  }, [
    hasLiveCampaign,
    mode,
    voucherSheetOpen,
    windowStatusFilter,
    canReadVouchers,
    reloadFlashSales,
    reloadVouchers,
  ]);

  const openCreateVoucherSheet = () => {
    const range = defaultVoucherRange(Date.now());
    setEditingVoucher(null);
    setVoucherForm({
      code: "",
      name: "",
      scope: "PLATFORM",
      discountType: "FIXED",
      valueVnd: "20000",
      discountPercent: "10",
      maxDiscountVnd: "0",
      minOrderVnd: "0",
      quota: "100",
      perUserLimit: "1",
      budgetVnd: "0",
      startLocal: range.startLocal,
      endLocal: range.endLocal,
    });
    setVoucherFormError(null);
    setVoucherSheetOpen(true);
  };

  const openEditVoucherSheet = (v: GatewayVoucher) => {
    const range = defaultVoucherRange(Date.now());
    const scopeUpper = v.scope.toUpperCase();
    const dtUpper = v.discount_type.toUpperCase();
    setEditingVoucher(v);
    setVoucherForm({
      code: v.code,
      name: v.name,
      scope: scopeUpper === "FREESHIP" ? "FREESHIP" : "PLATFORM",
      discountType: dtUpper === "PERCENT" ? "PERCENT" : "FIXED",
      valueVnd: String(Math.max(0, Math.trunc(v.value_vnd || 0))),
      discountPercent: String(Math.max(0, Math.trunc(v.discount_percent || 0))),
      maxDiscountVnd: String(Math.max(0, Math.trunc(v.max_discount_vnd || 0))),
      minOrderVnd: String(Math.max(0, Math.trunc(v.min_order_vnd || 0))),
      quota: String(Math.max(1, Math.trunc(v.quota || 1))),
      perUserLimit: String(Math.max(1, Math.trunc(v.per_user_limit || 1))),
      budgetVnd: String(Math.max(0, Math.trunc(v.budget_vnd || 0))),
      startLocal: isoToVnLocalInput(v.starts_at) || range.startLocal,
      endLocal: isoToVnLocalInput(v.ends_at) || range.endLocal,
    });
    setVoucherFormError(null);
    setVoucherSheetOpen(true);
  };

  const handleSubmitVoucher = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canWriteVouchers || voucherSaving) return;

    if (!editingVoucher) {
      const rawPayload = buildAdminVoucherCreatePayload(voucherForm);
      const check = validateAdminVoucherInput(rawPayload);
      if (!check.ok) {
        setVoucherFormError(check.message);
        return;
      }

      setVoucherSaving(true);
      setVoucherFormError(null);
      try {
        await api<{ voucher: GatewayVoucher }>("/api/admin/vouchers", {
          method: "POST",
          body: check.value,
        });
        showToast(`Đã tạo mã giảm giá ${check.value.code}.`);
        setVoucherSheetOpen(false);
        await reloadVouchers();
        router.refresh();
      } catch (err) {
        setVoucherFormError(
          getErrorMessage(err, "Không thể tạo mã giảm giá của nền tảng. Vui lòng thử lại.")
        );
      } finally {
        setVoucherSaving(false);
      }
      return;
    }

    const isUsed = editingVoucher.used_count > 0;
    const rawUpdate = buildAdminVoucherUpdatePayload(voucherForm, editingVoucher);

    const check = validateAdminVoucherUpdateInput(rawUpdate, {
      existingStartsAt: editingVoucher.starts_at,
      existingEndsAt: editingVoucher.ends_at,
      isUsed,
      minQuota: isUsed ? editingVoucher.quota : undefined,
      minBudgetVnd: isUsed ? editingVoucher.budget_vnd : undefined,
      minEndsAt: isUsed ? editingVoucher.ends_at : undefined,
    });
    if (!check.ok) {
      setVoucherFormError(check.message);
      return;
    }

    setVoucherSaving(true);
    setVoucherFormError(null);
    try {
      await api<{ voucher: GatewayVoucher }>(
        `/api/admin/vouchers/${encodeURIComponent(editingVoucher.id)}`,
        {
          method: "PUT",
          body: check.value,
        }
      );
      showToast(`Đã cập nhật mã giảm giá ${editingVoucher.code}.`);
      setVoucherSheetOpen(false);
      setEditingVoucher(null);
      await reloadVouchers();
      router.refresh();
    } catch (err) {
      setVoucherFormError(
        getErrorMessage(err, "Không thể cập nhật mã giảm giá. Vui lòng thử lại.")
      );
    } finally {
      setVoucherSaving(false);
    }
  };

  const handleToggleVoucherStatus = async (v: GatewayVoucher) => {
    if (!canWriteVouchers || togglingVoucherId) return;
    const isCurrentlyActive = (v.status ?? "").toUpperCase() !== "PAUSED" && v.is_active;
    const nextStatus = isCurrentlyActive ? "PAUSED" : "ACTIVE";
    setTogglingVoucherId(v.id);
    try {
      const res = await api<{ voucher?: GatewayVoucher }>(
        `/api/admin/vouchers/${encodeURIComponent(v.id)}/status`,
        {
          method: "PATCH",
          body: { status: nextStatus },
        }
      );
      setEditingVoucher((prev) =>
        prev && prev.id === v.id
          ? (res.voucher ?? { ...prev, status: nextStatus, is_active: nextStatus === "ACTIVE" })
          : prev
      );
      showToast(
        nextStatus === "PAUSED"
          ? `Đã tạm dừng mã giảm giá ${v.code}.`
          : `Đã kích hoạt lại mã giảm giá ${v.code}.`
      );
      await reloadVouchers();
    } catch (err) {
      showToast(getErrorMessage(err, "Không thể đổi trạng thái mã giảm giá. Vui lòng thử lại."));
    } finally {
      setTogglingVoucherId(null);
    }
  };

  const entries = useMemo<AdminFlashSaleEntry[]>(
    () => flashSales.flatMap((fs) => (fs.items ?? []).map((item) => ({ flashSale: fs, item }))),
    [flashSales]
  );

  const counts = useMemo(
    () => computeAdminFlashSaleSlotCounts(entries, flashSales, now),
    [entries, flashSales, now]
  );

  const entryShopIds = useMemo(() => entries.map(({ item }) => item.shop_id), [entries]);
  const { getShopName: shopLabel } = useAdminShopNames(entryShopIds, {
    initialNames: shopNames,
  });

  const visibleEntries = useMemo(
    () => filterAdminFlashSaleEntries(entries, itemFilter, query, now, shopLabel),
    [entries, itemFilter, query, now, shopLabel]
  );

  const visibleWindows = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return flashSales;
    return flashSales.filter(
      (fs) => fs.name.toLowerCase().includes(q) || fs.id.toLowerCase().includes(q)
    );
  }, [flashSales, query]);

  const visibleVouchers = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return vouchers;
    return vouchers.filter(
      (v) =>
        v.code.toLowerCase().includes(q) ||
        v.name.toLowerCase().includes(q) ||
        v.scope.toLowerCase().includes(q)
    );
  }, [vouchers, query]);

  const toggleCategory = (catId: string) => {
    setCreateDirty(true);
    setSelectedCategoryIds((prev) =>
      prev.includes(catId) ? prev.filter((id) => id !== catId) : [...prev, catId]
    );
    if (fieldErrors.categories) {
      setFieldErrors((prev) => ({ ...prev, categories: undefined }));
    }
  };

  const submitCreateForm = async () => {
    if (creating || !canWriteFlashSales) return;
    const startsIso = localVnInputToIso(startLocal);
    const endsIso = localVnInputToIso(endLocal);
    const nextErrors: CreateFieldErrors = {};

    const trimmedName = name.trim();
    if (trimmedName.length < 2 || trimmedName.length > 160) {
      nextErrors.name = "Tên khung giờ cần từ 2 đến 160 ký tự.";
    }
    if (!startsIso) {
      nextErrors.start = "Vui lòng chọn thời gian bắt đầu hợp lệ.";
    }
    if (!endsIso) {
      nextErrors.end = "Vui lòng chọn thời gian kết thúc hợp lệ.";
    } else if (startsIso && Date.parse(endsIso) <= Date.parse(startsIso)) {
      nextErrors.end = "Thời gian kết thúc phải sau thời gian bắt đầu.";
    }

    const parsedDiscount = minDiscountPercent === "" ? 0 : Number(minDiscountPercent);
    if (
      !Number.isInteger(parsedDiscount) ||
      parsedDiscount < 0 ||
      parsedDiscount > MAX_FLASH_SALE_DISCOUNT_PERCENT
    ) {
      nextErrors.minDiscount = `Mức giảm tối thiểu phải là số nguyên từ 0 đến ${MAX_FLASH_SALE_DISCOUNT_PERCENT}%.`;
    }

    const validated = validateCreateFlashSaleInput({
      name,
      starts_at: startsIso,
      ends_at: endsIso,
      min_discount_percent: parsedDiscount,
      category_ids: selectedCategoryIds,
      queue_enabled: queueEnabled,
    });

    if (!validated.ok) {
      if (validated.code === "INVALID_FLASH_SALE_NAME" && !nextErrors.name) {
        nextErrors.name = validated.message;
      } else if (
        validated.code === "INVALID_FLASH_SALE_WINDOW" &&
        !nextErrors.start &&
        !nextErrors.end
      ) {
        nextErrors.end = validated.message;
      } else if (validated.code === "INVALID_MIN_DISCOUNT" && !nextErrors.minDiscount) {
        nextErrors.minDiscount = validated.message;
      } else if (validated.code === "INVALID_CATEGORY_IDS") {
        nextErrors.categories = validated.message;
      }
      setFieldErrors(nextErrors);
      setSubmitError(null);
      if (nextErrors.name) {
        nameInputRef.current?.focus();
      } else if (nextErrors.start) {
        startInputRef.current?.focus();
      } else if (nextErrors.end) {
        endInputRef.current?.focus();
      } else if (nextErrors.minDiscount) {
        minDiscountInputRef.current?.focus();
      }
      return;
    }

    setFieldErrors({});
    setSubmitError(null);
    setCreating(true);
    try {
      const res = await api<{ flash_sale: GwAdminFlashSaleExtended }>("/api/admin/flash-sales", {
        method: "POST",
        body: validated.value,
      });
      const created: GwAdminFlashSaleExtended = {
        ...res.flash_sale,
        items: res.flash_sale.items ?? [],
      };
      setFlashSales((prev) => [created, ...prev]);
      setFlashSalesTotal((prev) => prev + 1);
      resetCreateForm();
      setMode("list");
      setActiveTab("windows");
      showToast(`Đã mở khung giờ "${created.name}".`);
    } catch (err) {
      const msg = getErrorMessage(err, "Không thể tạo khung giờ Flash Sale. Vui lòng thử lại.");
      setSubmitError(msg);
      showToast(msg);
    } finally {
      setCreating(false);
    }
  };

  const handleCreateSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void submitCreateForm();
  };

  const handleConfirmEndEarly = async () => {
    if (!confirmEndWindow || endingWindow || !canWriteFlashSales) return;
    setEndingWindow(true);
    try {
      const res = await api<{
        flash_sale?: GwAdminFlashSaleExtended;
        window?: GwAdminFlashSaleExtended;
        released_items?: number;
      }>(`/api/admin/flash-sales/${encodeURIComponent(confirmEndWindow.id)}/end`, {
        method: "POST",
      });
      const updated = res.flash_sale ?? res.window;
      setFlashSales((prev) =>
        prev.map((fs) =>
          fs.id === confirmEndWindow.id
            ? {
                ...fs,
                ...(updated ?? {}),
                status: updated?.status ?? "ENDED",
                ends_at: updated?.ends_at ?? new Date().toISOString(),
              }
            : fs
        )
      );
      const released = res.released_items ?? 0;
      showToast(
        released > 0
          ? `Đã kết thúc sớm "${confirmEndWindow.name}" và giải phóng ${formatInt(released)} suất.`
          : `Đã kết thúc sớm khung giờ "${confirmEndWindow.name}".`
      );
      setConfirmEndWindow(null);
      router.refresh();
    } catch (err) {
      showToast(getErrorMessage(err, "Không thể kết thúc sớm khung giờ. Vui lòng thử lại."));
    } finally {
      setEndingWindow(false);
    }
  };

  const handleDecision = async (
    item: GwAdminFlashSaleItemExtended,
    flashSale: GwAdminFlashSaleExtended,
    approve: boolean,
    customReason?: string
  ) => {
    if (busyItemId || !canApproveItems) return;
    if (!getFlashSaleItemReviewState(item, flashSale, now).canReview) return;
    setBusyItemId(item.id);
    setBusyAction(approve ? "approve" : "reject");
    try {
      const reason = approve ? "" : customReason?.trim() || REJECT_REASON;
      const res = await api<{ item: GwAdminFlashSaleItemExtended }>(
        `/api/admin/flash-sale-items/${encodeURIComponent(item.id)}/approve`,
        { method: "POST", body: { approve, reason } }
      );
      setFlashSales((prev) =>
        prev.map((fs) => ({
          ...fs,
          items: (fs.items ?? []).map((it) => (it.id === item.id ? { ...it, ...res.item } : it)),
        }))
      );
      setRejectDraft("");
      showToast(
        approve
          ? `Đã duyệt suất của ${shopLabel(item.shop_id)}.`
          : `Đã từ chối suất của ${shopLabel(item.shop_id)}.`
      );
    } catch (err) {
      showToast(
        getErrorMessage(err, "Không thể cập nhật trạng thái suất Flash Sale. Vui lòng thử lại.")
      );
    } finally {
      setBusyItemId(null);
      setBusyAction(null);
    }
  };

  if (loadError) {
    return (
      <div className="space-y-5">
        <PageHeader title="Flash Sale" />
        <ErrorState
          title="Không thể tải khung giờ Flash Sale"
          description={loadError}
          onRetry={() => router.refresh()}
        />
      </div>
    );
  }

  // --- A3: CREATE FLASH SALE WINDOW VIEW ---
  if (mode === "create" && canWriteFlashSales) {
    const startPreviewIso = localVnInputToIso(startLocal);
    const endPreviewIso = localVnInputToIso(endLocal);
    const parsedMinDiscount = Number(minDiscountPercent);

    return (
      <PageContainer size="detail" className="space-y-5">
        <SaveBar
          visible={createDirty}
          saving={creating}
          message="Khung giờ Flash Sale chưa lưu"
          onDiscard={closeCreateView}
          onSave={() => void submitCreateForm()}
        />
        <DiscardDialog
          open={confirmingClose}
          onOpenChange={setConfirmingClose}
          description="Các thay đổi chưa được lưu trong khung giờ Flash Sale này sẽ bị mất."
          onDiscard={closeCreateView}
        />

        <PageHeader
          title="Mở khung giờ Flash Sale"
          subtitle="Thiết lập thời gian (giờ Việt Nam GMT+7) và điều kiện tham gia cho cửa hàng."
          secondaryActions={
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={creating}
              onClick={requestCloseCreateView}
            >
              <ArrowLeft className="size-4" aria-hidden="true" />
              <span>Quay lại danh sách</span>
            </Button>
          }
          primaryAction={
            <Button
              type="button"
              size="sm"
              disabled={creating}
              onClick={() => void submitCreateForm()}
            >
              {creating ? "Đang tạo..." : "Mở khung giờ"}
            </Button>
          }
        />

        {submitError ? (
          <Alert variant="destructive">
            <AlertCircle className="size-4" aria-hidden="true" />
            <AlertDescription>{submitError}</AlertDescription>
          </Alert>
        ) : null}

        <form onSubmit={handleCreateSubmit} noValidate>
          <DetailLayout
            main={
              <>
                <Card>
                  <CardHeader>
                    <CardTitle>Thông tin khung giờ</CardTitle>
                    <CardDescription>
                      Tên và mốc thời gian hiển thị công khai trên trang Flash Sale của cửa hàng.
                    </CardDescription>
                  </CardHeader>
                  <CardContent>
                    <FieldGroup className="gap-4">
                      <Field data-invalid={Boolean(fieldErrors.name)}>
                        <FieldLabel htmlFor="fs-name">Tên khung giờ</FieldLabel>
                        <Input
                          ref={nameInputRef}
                          id="fs-name"
                          type="text"
                          value={name}
                          aria-invalid={Boolean(fieldErrors.name)}
                          onChange={(e) => {
                            setName(e.target.value);
                            setCreateDirty(true);
                            if (fieldErrors.name) {
                              setFieldErrors((prev) => ({ ...prev, name: undefined }));
                            }
                            if (submitError) setSubmitError(null);
                          }}
                          placeholder="Ví dụ: Flash Sale trưa 12:00 – 14:00"
                          className="bg-card"
                        />
                        <FieldError>{fieldErrors.name}</FieldError>
                      </Field>

                      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                        <Field data-invalid={Boolean(fieldErrors.start)}>
                          <FieldLabel htmlFor="fs-start">Bắt đầu</FieldLabel>
                          <Input
                            ref={startInputRef}
                            id="fs-start"
                            type="datetime-local"
                            value={startLocal}
                            aria-invalid={Boolean(fieldErrors.start)}
                            onChange={(e) => {
                              setStartLocal(e.target.value);
                              setCreateDirty(true);
                              if (fieldErrors.start || fieldErrors.end) {
                                setFieldErrors((prev) => ({
                                  ...prev,
                                  start: undefined,
                                  end: undefined,
                                }));
                              }
                            }}
                            className="bg-card tabular-nums"
                          />
                          <FieldError>{fieldErrors.start}</FieldError>
                        </Field>

                        <Field data-invalid={Boolean(fieldErrors.end)}>
                          <FieldLabel htmlFor="fs-end">Kết thúc</FieldLabel>
                          <Input
                            ref={endInputRef}
                            id="fs-end"
                            type="datetime-local"
                            value={endLocal}
                            aria-invalid={Boolean(fieldErrors.end)}
                            onChange={(e) => {
                              setEndLocal(e.target.value);
                              setCreateDirty(true);
                              if (fieldErrors.end) {
                                setFieldErrors((prev) => ({ ...prev, end: undefined }));
                              }
                            }}
                            className="bg-card tabular-nums"
                          />
                          <FieldError>{fieldErrors.end}</FieldError>
                        </Field>
                      </div>
                    </FieldGroup>
                  </CardContent>
                </Card>

                <Card>
                  <CardHeader>
                    <CardTitle>Điều kiện tham gia</CardTitle>
                    <CardDescription>
                      Giới hạn mức giảm tối thiểu và danh mục được phép đăng ký SKU.
                    </CardDescription>
                  </CardHeader>
                  <CardContent>
                    <FieldGroup className="gap-5">
                      <Field data-invalid={Boolean(fieldErrors.minDiscount)}>
                        <FieldLabel htmlFor="fs-min-discount">Mức giảm tối thiểu (%)</FieldLabel>
                        <Input
                          ref={minDiscountInputRef}
                          id="fs-min-discount"
                          type="number"
                          min={0}
                          max={MAX_FLASH_SALE_DISCOUNT_PERCENT}
                          step={1}
                          value={minDiscountPercent}
                          aria-invalid={Boolean(fieldErrors.minDiscount)}
                          onChange={(e) => {
                            setMinDiscountPercent(e.target.value);
                            setCreateDirty(true);
                            if (fieldErrors.minDiscount) {
                              setFieldErrors((prev) => ({ ...prev, minDiscount: undefined }));
                            }
                          }}
                          className="max-w-44 bg-card tabular-nums"
                        />
                        <FieldDescription>
                          Từ 0% đến {MAX_FLASH_SALE_DISCOUNT_PERCENT}%. Nhập 0 nếu không giới hạn
                          mức giảm tối thiểu.
                        </FieldDescription>
                        <FieldError>{fieldErrors.minDiscount}</FieldError>
                      </Field>

                      {categories.length > 0 ? (
                        <Field data-invalid={Boolean(fieldErrors.categories)}>
                          <FieldLabel>
                            Danh mục áp dụng ({formatInt(selectedCategoryIds.length)} đã chọn)
                          </FieldLabel>
                          <div className="grid max-h-56 grid-cols-1 gap-2 overflow-y-auto rounded-xl border border-border bg-muted/35 p-3 sm:grid-cols-2">
                            {categories.map((cat) => {
                              const checked = selectedCategoryIds.includes(cat.id);
                              const boxId = `fs-cat-${cat.id}`;
                              return (
                                <label
                                  key={cat.id}
                                  htmlFor={boxId}
                                  className="flex min-h-9 cursor-pointer items-center gap-2 rounded-md px-2 py-1 text-sm text-foreground transition-colors hover:bg-accent/55"
                                >
                                  <Checkbox
                                    id={boxId}
                                    checked={checked}
                                    onCheckedChange={() => toggleCategory(cat.id)}
                                  />
                                  <span className="min-w-0 truncate">{cat.name}</span>
                                </label>
                              );
                            })}
                          </div>
                          <FieldDescription>
                            Để trống nếu cho phép tất cả danh mục tham gia khung giờ.
                          </FieldDescription>
                          <FieldError>{fieldErrors.categories}</FieldError>
                        </Field>
                      ) : null}

                      <Field orientation="horizontal">
                        <label
                          htmlFor="fs-queue-enabled"
                          className="flex cursor-pointer items-start gap-2.5 text-sm leading-snug"
                        >
                          <Checkbox
                            id="fs-queue-enabled"
                            checked={queueEnabled}
                            onCheckedChange={(checked) => {
                              setQueueEnabled(checked === true);
                              setCreateDirty(true);
                            }}
                            className="mt-0.5"
                          />
                          <span className="space-y-0.5">
                            <span className="block font-medium text-foreground">Bật hàng chờ</span>
                            <span className="block text-xs text-muted-foreground">
                              Điều tiết lượt khách hàng vào mua theo hàng chờ trực tuyến khi khung
                              giờ mở bán.
                            </span>
                          </span>
                        </label>
                      </Field>
                    </FieldGroup>
                  </CardContent>
                </Card>
              </>
            }
            aside={
              <Card>
                <CardHeader>
                  <CardTitle>Tóm tắt khung giờ</CardTitle>
                </CardHeader>
                <CardContent className="space-y-4 text-sm">
                  <div className="space-y-2.5">
                    <div className="flex items-start justify-between gap-2">
                      <span className="text-muted-foreground">Tên</span>
                      <span className="text-right font-medium text-foreground">
                        {name.trim() || "Chưa đặt tên"}
                      </span>
                    </div>
                    <Separator />
                    <div className="flex items-start justify-between gap-2">
                      <span className="text-muted-foreground">Bắt đầu</span>
                      <span className="text-right tabular-nums">
                        {startPreviewIso ? formatDateTimeVi(startPreviewIso) : "Chưa chọn"}
                      </span>
                    </div>
                    <div className="flex items-start justify-between gap-2">
                      <span className="text-muted-foreground">Kết thúc</span>
                      <span className="text-right tabular-nums">
                        {endPreviewIso ? formatDateTimeVi(endPreviewIso) : "Chưa chọn"}
                      </span>
                    </div>
                    <Separator />
                    <div className="flex items-start justify-between gap-2">
                      <span className="text-muted-foreground">Giảm tối thiểu</span>
                      <span className="font-medium tabular-nums">
                        {Number.isFinite(parsedMinDiscount)
                          ? `${formatInt(parsedMinDiscount)}%`
                          : "—"}
                      </span>
                    </div>
                    <div className="flex items-start justify-between gap-2">
                      <span className="text-muted-foreground">Danh mục</span>
                      <span className="text-right">
                        {selectedCategoryIds.length > 0
                          ? `${formatInt(selectedCategoryIds.length)} danh mục`
                          : "Tất cả danh mục"}
                      </span>
                    </div>
                    <div className="flex items-start justify-between gap-2">
                      <span className="text-muted-foreground">Hàng chờ</span>
                      <span className="text-right font-medium text-foreground">
                        {queueEnabled ? "Bật" : "Tắt"}
                      </span>
                    </div>
                  </div>

                  <Separator />

                  <div className="flex flex-col gap-2">
                    <Button type="submit" disabled={creating} className="w-full">
                      {creating ? "Đang tạo..." : "Mở khung giờ"}
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      disabled={creating}
                      onClick={requestCloseCreateView}
                      className="w-full"
                    >
                      Hủy
                    </Button>
                  </div>
                </CardContent>
              </Card>
            }
          />
        </form>
      </PageContainer>
    );
  }

  // --- A1: LIST VIEW ---
  const decisionButtons = (
    item: GwAdminFlashSaleItemExtended,
    flashSale: GwAdminFlashSaleExtended
  ) => {
    const windowEnded = getFlashSaleWindowMeta(flashSale, now).state === "ENDED";
    if (!canApproveItems) return <span className="text-xs text-muted-foreground">Chỉ xem</span>;
    const review = getFlashSaleItemReviewState(item, flashSale, now);
    if (!review.canReview) {
      return (
        <span className="text-xs text-muted-foreground">
          {windowEnded ? "Chỉ xem" : review.statusLabel}
        </span>
      );
    }
    const anyBusy = Boolean(busyItemId);
    return (
      <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
        <Button
          type="button"
          size="xs"
          variant="outline"
          disabled={anyBusy}
          onClick={(e) => {
            e.stopPropagation();
            void handleDecision(item, flashSale, true);
          }}
        >
          Duyệt suất
        </Button>
        <Button
          type="button"
          size="xs"
          variant="destructive"
          disabled={anyBusy}
          onClick={(e) => {
            e.stopPropagation();
            void handleDecision(item, flashSale, false);
          }}
        >
          Từ chối
        </Button>
      </div>
    );
  };

  const sheetSlotData =
    sheet?.kind === "slot"
      ? (entries.find((e) => e.flashSale.id === sheet.flashSaleId && e.item.id === sheet.itemId) ??
        null)
      : null;

  const sheetWindowData =
    sheet?.kind === "window"
      ? (flashSales.find((fs) => fs.id === sheet.flashSaleId) ?? null)
      : null;

  const itemsNotice = formatFlashSaleItemsNotice(itemsMeta);

  return (
    <div className="space-y-5">
      <PageHeader
        title="Flash Sale"
        subtitle="Quản lý khung giờ, duyệt suất đăng ký và đối chiếu khuyến mãi theo giờ Việt Nam (GMT+7)."
        primaryAction={
          canWriteFlashSales ? (
            <Button type="button" size="sm" onClick={openCreateView}>
              <Plus className="size-4" aria-hidden="true" />
              <span>Mở khung giờ</span>
            </Button>
          ) : undefined
        }
      />

      <MetricStrip
        items={[
          {
            label: "Khung giờ",
            value: formatInt(Math.max(flashSalesTotal, flashSales.length)),
            hint: `${formatInt(counts.live)} đang diễn ra`,
          },
          {
            label: "Suất chờ duyệt",
            value: formatInt(counts.PENDING),
            hint: counts.ENDED > 0 ? "Chỉ tính khung chưa kết thúc" : "Cần thẩm định",
          },
          {
            label: "Suất đã duyệt",
            value: formatInt(counts.APPROVED),
            hint: "Hiển thị trên website",
          },
          {
            label: "Suất từ chối",
            value: formatInt(counts.REJECTED),
            hint:
              counts.ENDED > 0
                ? `${formatInt(counts.ENDED)} suất thuộc khung đã kết thúc`
                : `Trên tổng ${formatInt(counts.all)} suất`,
          },
        ]}
      />

      <Tabs
        value={activeTab}
        onValueChange={(v) => setActiveTab(v as FlashTab)}
        className="space-y-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="max-w-full overflow-x-auto pb-0.5">
            <TabsList aria-label="Chuyển giữa suất đăng ký, khung giờ và chế độ chỉ đọc">
              <TabsTrigger value="slots">
                <span>Suất cửa hàng đăng ký</span>
                <span className="text-xs text-muted-foreground tabular-nums">
                  {formatInt(entries.length)}
                </span>
              </TabsTrigger>
              <TabsTrigger value="windows">
                <span>Khung giờ Flash Sale</span>
                <span className="text-xs text-muted-foreground tabular-nums">
                  {formatInt(Math.max(flashSalesTotal, flashSales.length))}
                </span>
              </TabsTrigger>
              {canReadVouchers ? (
                <TabsTrigger value="vouchers">
                  <span>
                    {canWriteVouchers
                      ? "Mã giảm giá của nền tảng"
                      : "Mã giảm giá của nền tảng (chỉ đọc)"}
                  </span>
                  <span className="text-xs text-muted-foreground tabular-nums">
                    {formatInt(vouchers.length)}
                  </span>
                </TabsTrigger>
              ) : null}
              <TabsTrigger value="coins">Xu (chỉ đọc)</TabsTrigger>
            </TabsList>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            {hasLiveCampaign ? <Badge variant="success">Tự làm mới mỗi 30 giây</Badge> : null}
            <span>Giờ Việt Nam (GMT+7)</span>
          </div>
        </div>

        {/* TAB 1: SLOTS */}
        <TabsContent value="slots" className="space-y-3">
          {itemsError ? (
            <Alert variant="destructive">
              <AlertCircle className="size-4" aria-hidden="true" />
              <AlertDescription className="flex w-full flex-wrap items-center justify-between gap-2">
                <span>{itemsError}</span>
                <Button
                  type="button"
                  variant="outline"
                  size="xs"
                  disabled={windowsLoading}
                  onClick={() => void reloadFlashSales(windowStatusFilter)}
                >
                  Thử lại
                </Button>
              </AlertDescription>
            </Alert>
          ) : null}

          {itemsNotice ? (
            <Alert>
              <Info className="size-4" aria-hidden="true" />
              <AlertDescription>{itemsNotice}</AlertDescription>
            </Alert>
          ) : null}

          <IndexTable
            tabs={[
              { key: "all", label: "Tất cả", count: counts.all },
              { key: "PENDING", label: "Chờ duyệt", count: counts.PENDING },
              { key: "APPROVED", label: "Đã duyệt", count: counts.APPROVED },
              { key: "REJECTED", label: "Đã từ chối", count: counts.REJECTED },
              { key: "ENDED", label: "Khung đã kết thúc", count: counts.ENDED },
            ]}
            activeTab={itemFilter}
            onTabChange={(k) => setItemFilter(k as ItemFilter)}
            toolbar={
              <span className="text-xs text-muted-foreground tabular-nums">
                {formatInt(visibleEntries.length)} suất
              </span>
            }
          >
            {itemFilter === "ENDED" ? (
              <div className="border-b border-border bg-muted/25 px-4 py-2.5 text-xs text-muted-foreground">
                Các suất thuộc khung giờ đã kết thúc chỉ để xem, không thể duyệt hoặc từ chối.
              </div>
            ) : null}
            <div className="flex flex-wrap items-center gap-2 border-b border-border bg-muted/35 px-4 py-2.5">
              <div className="relative min-w-0 flex-1 sm:max-w-xs">
                <Search
                  className="pointer-events-none absolute top-2.5 left-2.5 size-4 text-muted-foreground"
                  aria-hidden="true"
                />
                <Input
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Tìm cửa hàng, mã SKU"
                  aria-label="Tìm kiếm Flash Sale và khuyến mãi"
                  className="h-9 bg-card pl-8"
                />
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={windowsLoading}
                onClick={() => void reloadFlashSales(windowStatusFilter)}
              >
                <RefreshCw className="size-3.5" aria-hidden="true" />
                <span>Làm mới</span>
              </Button>
            </div>

            {visibleEntries.length === 0 ? (
              itemsError ? null : (
                <div className="p-4">
                  <EmptyState
                    icon={Zap}
                    title="Chưa có suất đăng ký nào phù hợp bộ lọc"
                    description="Các suất SKU do cửa hàng đăng ký tham gia Flash Sale sẽ xuất hiện tại đây."
                    className="shadow-none"
                  />
                </div>
              )
            ) : (
              <>
                <div className="hidden md:block">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Sản phẩm &amp; cửa hàng</TableHead>
                        <TableHead>Khung giờ</TableHead>
                        <TableHead className="text-right">Giá Flash Sale</TableHead>
                        <TableHead className="text-right">Suất còn / tổng</TableHead>
                        <TableHead>Trạng thái</TableHead>
                        <TableHead className="text-right">Thao tác</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {visibleEntries.map(({ flashSale, item }) => {
                        const windowEnded =
                          getFlashSaleWindowMeta(flashSale, now).state === "ENDED";
                        const meta = getItemStatusMeta(item.status, windowEnded);
                        const selected = sheet?.kind === "slot" && sheet.itemId === item.id;
                        const discountPct = computeFlashDiscountPercent(
                          item.original_price_vnd,
                          item.flash_price_vnd
                        );
                        return (
                          <TableRow
                            key={item.id}
                            data-state={selected ? "selected" : undefined}
                            className="cursor-pointer"
                            onClick={() => {
                              setRejectDraft("");
                              setSheet({
                                kind: "slot",
                                flashSaleId: flashSale.id,
                                itemId: item.id,
                              });
                            }}
                          >
                            <TableCell className="max-w-xs whitespace-normal">
                              <button
                                type="button"
                                className="flex items-start gap-2.5 text-left focus-visible:underline focus-visible:outline-none"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setRejectDraft("");
                                  setSheet({
                                    kind: "slot",
                                    flashSaleId: flashSale.id,
                                    itemId: item.id,
                                  });
                                }}
                              >
                                {item.product_image ? (
                                  <img
                                    src={item.product_image}
                                    alt=""
                                    className="mt-0.5 size-9 shrink-0 rounded-md border border-border bg-muted object-cover"
                                  />
                                ) : null}
                                <span className="flex min-w-0 flex-col items-start">
                                  <span className="line-clamp-2 font-medium text-foreground">
                                    {item.product_name || shopLabel(item.shop_id)}
                                  </span>
                                  {item.product_name ? (
                                    <span className="text-xs text-muted-foreground">
                                      {item.sku_name ? `${item.sku_name} · ` : ""}
                                      {shopLabel(item.shop_id)}
                                    </span>
                                  ) : null}
                                  <span className="text-xs text-muted-foreground tabular-nums">
                                    {item.sku_code
                                      ? `SKU ${item.sku_code}`
                                      : `SKU ${item.sku_id.slice(0, 8)}`}{" "}
                                    · tối đa {formatInt(item.per_user_limit)} sản phẩm/người
                                  </span>
                                </span>
                              </button>
                            </TableCell>
                            <TableCell className="max-w-56 whitespace-normal">
                              {flashSale.name}
                            </TableCell>
                            <TableCell className="text-right">
                              <Money vnd={item.flash_price_vnd} />
                              {discountPct !== null ? (
                                <div className="text-xs font-medium text-badge-success-ink tabular-nums">
                                  -{discountPct}%
                                </div>
                              ) : null}
                            </TableCell>
                            <TableCell className="text-right tabular-nums">
                              {formatInt(item.remaining_slots)} / {formatInt(item.total_slots)}
                            </TableCell>
                            <TableCell>
                              <StatusBadge tone={meta.tone}>{meta.label}</StatusBadge>
                            </TableCell>
                            <TableCell className="text-right">
                              {decisionButtons(item, flashSale)}
                            </TableCell>
                          </TableRow>
                        );
                      })}
                    </TableBody>
                  </Table>
                </div>

                <div className="md:hidden">
                  {visibleEntries.map(({ flashSale, item }) => {
                    const windowEnded = getFlashSaleWindowMeta(flashSale, now).state === "ENDED";
                    const meta = getItemStatusMeta(item.status, windowEnded);
                    return (
                      <IndexRowCard
                        key={item.id}
                        media={
                          item.product_image ? (
                            <img
                              src={item.product_image}
                              alt=""
                              className="size-10 rounded-md border border-border bg-muted object-cover"
                            />
                          ) : undefined
                        }
                        title={item.product_name || shopLabel(item.shop_id)}
                        badge={<StatusBadge tone={meta.tone}>{meta.label}</StatusBadge>}
                        meta={
                          <>
                            <Money vnd={item.flash_price_vnd} size="sm" />
                            <span>·</span>
                            <span>
                              {item.product_name
                                ? `${shopLabel(item.shop_id)}${item.sku_name ? ` (${item.sku_name})` : ""}`
                                : flashSale.name}
                            </span>
                            <span>·</span>
                            <span className="tabular-nums">
                              {item.sku_code || `SKU ${item.sku_id.slice(0, 8)}`} · Còn{" "}
                              {formatInt(item.remaining_slots)}/{formatInt(item.total_slots)} suất
                            </span>
                          </>
                        }
                        onClick={() => {
                          setRejectDraft("");
                          setSheet({ kind: "slot", flashSaleId: flashSale.id, itemId: item.id });
                        }}
                      />
                    );
                  })}
                </div>
              </>
            )}
          </IndexTable>
        </TabsContent>

        {/* TAB 2: WINDOWS */}
        <TabsContent value="windows" className="space-y-3">
          <IndexTable
            toolbar={
              <span className="text-xs text-muted-foreground tabular-nums">
                {windowsLoading ? "Đang tải..." : `${formatInt(visibleWindows.length)} khung giờ`}
              </span>
            }
          >
            <div className="flex flex-wrap items-center gap-2 border-b border-border bg-muted/35 px-4 py-2.5">
              <div className="relative min-w-0 flex-1 sm:max-w-xs">
                <Search
                  className="pointer-events-none absolute top-2.5 left-2.5 size-4 text-muted-foreground"
                  aria-hidden="true"
                />
                <Input
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Tìm tên khung giờ..."
                  aria-label="Tìm kiếm Flash Sale và khuyến mãi"
                  className="h-9 bg-card pl-8"
                />
              </div>
              <div className="w-full sm:w-48">
                <FilterSelect
                  value={windowStatusFilter}
                  onValueChange={(next) => {
                    const typed = next as WindowStatusFilter;
                    setWindowStatusFilter(typed);
                    void reloadFlashSales(typed);
                  }}
                  ariaLabel="Lọc trạng thái khung giờ"
                  options={[
                    { value: "", label: "Tất cả trạng thái" },
                    { value: "ACTIVE", label: "Đang diễn ra" },
                    { value: "UPCOMING", label: "Sắp diễn ra" },
                    { value: "ENDED", label: "Đã kết thúc" },
                  ]}
                />
              </div>
            </div>

            {windowsLoading ? (
              <div className="p-4">
                <TableLoadingSkeleton rows={4} label="Đang tải danh sách khung giờ Flash Sale..." />
              </div>
            ) : visibleWindows.length === 0 ? (
              <div className="p-4">
                <EmptyState
                  icon={Zap}
                  title={
                    query.trim() || windowStatusFilter
                      ? "Không tìm thấy khung giờ phù hợp"
                      : "Chưa có khung giờ nào"
                  }
                  description={
                    query.trim() || windowStatusFilter
                      ? "Thử thay đổi bộ lọc trạng thái hoặc từ khóa tìm kiếm."
                      : "Mở khung giờ Flash Sale mới để các cửa hàng đăng ký sản phẩm ưu đãi."
                  }
                  action={
                    query.trim() || windowStatusFilter ? (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => {
                          setQuery("");
                          setWindowStatusFilter("");
                          void reloadFlashSales("");
                        }}
                      >
                        Xóa bộ lọc
                      </Button>
                    ) : canWriteFlashSales ? (
                      <Button type="button" size="sm" onClick={openCreateView}>
                        <Plus className="size-4" aria-hidden="true" />
                        <span>Mở khung giờ</span>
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
                        <TableHead>Khung giờ &amp; điều kiện</TableHead>
                        <TableHead>Thời gian</TableHead>
                        <TableHead>Trạng thái</TableHead>
                        <TableHead className="text-right">SKU / đã duyệt</TableHead>
                        <TableHead className="text-right">Thao tác</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {visibleWindows.map((fs) => {
                        const items = fs.items ?? [];
                        const approved = items.filter(
                          (it) => it.status.toUpperCase() === "APPROVED"
                        ).length;
                        const meta = getFlashSaleWindowMeta(fs, now);
                        const canEnd = canWriteFlashSales && canEndFlashSaleEarly(fs, now);
                        const selected = sheet?.kind === "window" && sheet.flashSaleId === fs.id;
                        const catNames = (fs.category_ids ?? [])
                          .map((id) => categoryNameById.get(id) ?? id.slice(0, 8))
                          .slice(0, 3);
                        return (
                          <TableRow
                            key={fs.id}
                            data-state={selected ? "selected" : undefined}
                            className="cursor-pointer"
                            onClick={() => setSheet({ kind: "window", flashSaleId: fs.id })}
                          >
                            <TableCell className="whitespace-normal">
                              <button
                                type="button"
                                className="flex flex-col items-start text-left focus-visible:underline focus-visible:outline-none"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setSheet({ kind: "window", flashSaleId: fs.id });
                                }}
                              >
                                <span className="inline-flex flex-wrap items-center gap-1.5">
                                  <span className="font-medium text-foreground">{fs.name}</span>
                                  {fs.queue_enabled ? <Badge variant="info">Hàng chờ</Badge> : null}
                                </span>
                                <span className="text-xs text-muted-foreground">
                                  Giảm tối thiểu {formatInt(fs.min_discount_percent ?? 0)}%
                                  {catNames.length > 0
                                    ? ` · ${catNames.join(", ")}`
                                    : " · Tất cả danh mục"}
                                </span>
                              </button>
                            </TableCell>
                            <TableCell className="tabular-nums">
                              <div className="text-sm text-foreground">
                                {fs.starts_at ? formatDateTimeVi(fs.starts_at) : "Chưa có"}
                              </div>
                              <div className="text-xs text-muted-foreground">
                                {fs.ends_at ? `đến ${formatDateTimeVi(fs.ends_at)}` : "Chưa có"}
                              </div>
                            </TableCell>
                            <TableCell>
                              <StatusBadge tone={flashWindowStateTone(meta.state)}>
                                {meta.label}
                              </StatusBadge>
                            </TableCell>
                            <TableCell className="text-right tabular-nums">
                              {formatInt(items.length)} / {formatInt(approved)}
                            </TableCell>
                            <TableCell className="text-right">
                              {canEnd ? (
                                <Button
                                  type="button"
                                  size="xs"
                                  variant="destructive"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setConfirmEndWindow(fs);
                                  }}
                                >
                                  Kết thúc sớm
                                </Button>
                              ) : (
                                <span className="text-xs text-muted-foreground">Xem chi tiết</span>
                              )}
                            </TableCell>
                          </TableRow>
                        );
                      })}
                    </TableBody>
                  </Table>
                </div>

                <div className="md:hidden">
                  {visibleWindows.map((fs) => {
                    const meta = getFlashSaleWindowMeta(fs, now);
                    return (
                      <IndexRowCard
                        key={fs.id}
                        title={fs.name}
                        badge={
                          <StatusBadge tone={flashWindowStateTone(meta.state)}>
                            {meta.label}
                          </StatusBadge>
                        }
                        meta={
                          <>
                            <span>Tối thiểu {formatInt(fs.min_discount_percent ?? 0)}%</span>
                            <span>·</span>
                            <span className="tabular-nums">
                              {formatInt((fs.items ?? []).length)} SKU
                            </span>
                            {fs.queue_enabled ? (
                              <>
                                <span>·</span>
                                <span>Có hàng chờ</span>
                              </>
                            ) : null}
                          </>
                        }
                        onClick={() => setSheet({ kind: "window", flashSaleId: fs.id })}
                      />
                    );
                  })}
                </div>
              </>
            )}
          </IndexTable>
        </TabsContent>

        {/* TAB 3: PLATFORM VOUCHERS (UC-A07) */}
        {canReadVouchers ? (
          <TabsContent value="vouchers" className="space-y-3">
            {!canWriteVouchers ? (
              <Alert>
                <Info className="size-4" aria-hidden="true" />
                <AlertDescription>
                  Tài khoản hiện tại chỉ có quyền xem mã giảm giá của nền tảng.
                </AlertDescription>
              </Alert>
            ) : null}

            {vouchers.length > 0 ? (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div className="rounded-xl border border-border bg-card p-3.5">
                  <div className="text-xs text-muted-foreground">Ngân sách đã dùng</div>
                  <div className="mt-1 text-base font-semibold text-foreground tabular-nums">
                    {formatVnd(vouchersSummary.totalUsedBudgetVnd)}
                  </div>
                  <div className="mt-0.5 text-xs text-muted-foreground tabular-nums">
                    {vouchersSummary.totalCappedBudgetVnd > 0
                      ? `Hạn mức có trần ${formatVnd(vouchersSummary.totalCappedBudgetVnd)}${vouchersSummary.hasUnlimitedBudgetVoucher ? " (+ mã không giới hạn)" : ""}`
                      : "Các mã hiện không đặt trần ngân sách"}
                  </div>
                </div>
                <div className="rounded-xl border border-border bg-card p-3.5">
                  <div className="text-xs text-muted-foreground">Lượt sử dụng</div>
                  <div className="mt-1 text-base font-semibold text-foreground tabular-nums">
                    {formatInt(vouchersSummary.totalUsedCount)} /{" "}
                    {formatInt(vouchersSummary.totalQuota)}
                  </div>
                  <div className="mt-0.5 text-xs text-muted-foreground tabular-nums">
                    {vouchersSummary.totalQuota > 0
                      ? `${Math.round((vouchersSummary.totalUsedCount * 100) / vouchersSummary.totalQuota)}% tổng lượt phát hành`
                      : "Chưa có lượt phát hành"}
                  </div>
                </div>
                <div className="rounded-xl border border-border bg-card p-3.5">
                  <div className="text-xs text-muted-foreground">Tình trạng chương trình</div>
                  <div className="mt-1 text-base font-semibold text-foreground tabular-nums">
                    {formatInt(vouchersSummary.liveCount)} đang chạy
                  </div>
                  <div className="mt-0.5 text-xs text-muted-foreground tabular-nums">
                    {formatInt(vouchersSummary.endedCount)} đã kết thúc ·{" "}
                    {formatInt(vouchersSummary.totalCount)} tổng mã
                  </div>
                </div>
              </div>
            ) : null}

            {vouchersError ? (
              <Alert variant="destructive">
                <AlertCircle className="size-4" aria-hidden="true" />
                <AlertDescription className="flex w-full flex-wrap items-center justify-between gap-2">
                  <span>{vouchersError}</span>
                  <Button
                    type="button"
                    variant="outline"
                    size="xs"
                    disabled={vouchersLoading}
                    onClick={() => void reloadVouchers()}
                  >
                    Thử lại
                  </Button>
                </AlertDescription>
              </Alert>
            ) : null}

            <IndexTable
              toolbar={
                <div className="flex flex-wrap items-center gap-2">
                  {canWriteVouchers ? (
                    <Button type="button" size="xs" onClick={openCreateVoucherSheet}>
                      <Plus className="size-3.5" aria-hidden="true" />
                      <span>Tạo mã giảm giá</span>
                    </Button>
                  ) : null}
                  <Button
                    type="button"
                    variant="outline"
                    size="xs"
                    disabled={vouchersLoading}
                    onClick={() => void reloadVouchers()}
                  >
                    <RefreshCw className="size-3.5" aria-hidden="true" />
                    <span>{vouchersLoading ? "Đang tải..." : "Làm mới"}</span>
                  </Button>
                </div>
              }
            >
              <div className="flex flex-wrap items-center gap-2 border-b border-border bg-muted/35 px-4 py-2.5">
                <div className="relative min-w-0 flex-1 sm:max-w-xs">
                  <Search
                    className="pointer-events-none absolute top-2.5 left-2.5 size-4 text-muted-foreground"
                    aria-hidden="true"
                  />
                  <Input
                    type="search"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Tìm mã giảm giá, tên chương trình..."
                    aria-label="Tìm kiếm Flash Sale và khuyến mãi"
                    className="h-9 bg-card pl-8"
                  />
                </div>
                <span className="text-xs text-muted-foreground tabular-nums">
                  {formatInt(visibleVouchers.length)} mã giảm giá
                </span>
              </div>

              {vouchersLoading ? (
                <div className="p-4">
                  <TableLoadingSkeleton
                    rows={4}
                    label="Đang tải danh sách mã giảm giá của nền tảng..."
                  />
                </div>
              ) : visibleVouchers.length === 0 ? (
                <div className="p-4">
                  <EmptyState
                    icon={Ticket}
                    title={
                      query.trim() && vouchers.length > 0
                        ? "Không tìm thấy mã giảm giá phù hợp"
                        : "Chưa có mã giảm giá nào của nền tảng"
                    }
                    description={
                      query.trim() && vouchers.length > 0
                        ? "Thử từ khóa khác hoặc xóa từ khóa tìm kiếm để xem toàn bộ danh sách."
                        : canWriteVouchers
                          ? "Tạo mã giảm giá toàn nền tảng hoặc miễn phí vận chuyển đầu tiên."
                          : undefined
                    }
                    action={
                      query.trim() && vouchers.length > 0 ? (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => setQuery("")}
                        >
                          Xóa từ khóa
                        </Button>
                      ) : canWriteVouchers ? (
                        <Button type="button" size="sm" onClick={openCreateVoucherSheet}>
                          <Plus className="size-4" aria-hidden="true" />
                          <span>Tạo mã giảm giá</span>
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
                          <TableHead className="px-2">Mã &amp; tên</TableHead>
                          <TableHead className="px-2">Phạm vi</TableHead>
                          <TableHead className="px-2">Ưu đãi</TableHead>
                          <TableHead className="px-2 text-right">Lượt dùng</TableHead>
                          <TableHead className="px-2 text-right">Ngân sách</TableHead>
                          <TableHead className="px-2">Hiệu lực</TableHead>
                          <TableHead className="px-2">Trạng thái</TableHead>
                          {canWriteVouchers ? (
                            <TableHead className="px-2 text-right">Thao tác</TableHead>
                          ) : null}
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {visibleVouchers.map((v) => {
                          const scopeMeta = getVoucherScopeMeta(v.scope);
                          const statusMeta = getVoucherStatusBadge(v);
                          const isDeleted = (v.status ?? "").toUpperCase() === "DELETED";
                          const isPlatformEditable =
                            !isDeleted &&
                            (v.scope.toUpperCase() === "PLATFORM" ||
                              v.scope.toUpperCase() === "FREESHIP");
                          const isPaused =
                            (v.status ?? "").toUpperCase() === "PAUSED" || !v.is_active;
                          return (
                            <TableRow key={v.id}>
                              <TableCell className="max-w-48 px-2 whitespace-normal">
                                <div className="break-all font-semibold text-foreground">
                                  {v.code}
                                </div>
                                <div className="text-xs text-muted-foreground">{v.name}</div>
                              </TableCell>
                              <TableCell className="px-2">
                                <StatusBadge tone={pillToneToStatusTone(scopeMeta.tone)}>
                                  {scopeMeta.label}
                                </StatusBadge>
                              </TableCell>
                              <TableCell className="max-w-36 px-2 whitespace-normal">
                                <div className="text-sm font-medium text-foreground">
                                  {formatVoucherBenefit(v)}
                                </div>
                                {v.min_order_vnd > 0 ? (
                                  <div className="text-xs text-muted-foreground tabular-nums">
                                    Đơn từ {formatVnd(v.min_order_vnd)}
                                  </div>
                                ) : null}
                              </TableCell>
                              <TableCell className="px-2 text-right tabular-nums">
                                {formatInt(v.used_count)} / {formatInt(v.quota)}
                              </TableCell>
                              <TableCell className="px-2 text-right tabular-nums">
                                <div className="font-medium text-foreground">
                                  {formatVnd(v.used_budget_vnd ?? 0)}
                                </div>
                                <div className="text-xs text-muted-foreground">
                                  {v.budget_vnd > 0
                                    ? `/ ${formatVnd(v.budget_vnd)}`
                                    : "Không giới hạn"}
                                </div>
                              </TableCell>
                              <TableCell className="px-2 text-xs text-muted-foreground tabular-nums">
                                <div>{v.starts_at ? formatDateTimeVi(v.starts_at) : "—"}</div>
                                <div>đến {v.ends_at ? formatDateTimeVi(v.ends_at) : "—"}</div>
                              </TableCell>
                              <TableCell className="px-2">
                                <StatusBadge tone={statusMeta.tone}>{statusMeta.label}</StatusBadge>
                              </TableCell>
                              {canWriteVouchers ? (
                                <TableCell className="px-2 text-right">
                                  {isPlatformEditable ? (
                                    <div className="inline-flex items-center justify-end gap-1">
                                      <Button
                                        type="button"
                                        variant="outline"
                                        size="xs"
                                        onClick={() => openEditVoucherSheet(v)}
                                      >
                                        Sửa
                                      </Button>
                                      <Button
                                        type="button"
                                        variant="ghost"
                                        size="xs"
                                        disabled={togglingVoucherId === v.id}
                                        onClick={() => void handleToggleVoucherStatus(v)}
                                      >
                                        {togglingVoucherId === v.id
                                          ? "Đang lưu..."
                                          : isPaused
                                            ? "Kích hoạt"
                                            : "Tạm dừng"}
                                      </Button>
                                    </div>
                                  ) : (
                                    <span className="text-xs text-muted-foreground">—</span>
                                  )}
                                </TableCell>
                              ) : null}
                            </TableRow>
                          );
                        })}
                      </TableBody>
                    </Table>
                  </div>

                  <div className="md:hidden">
                    {visibleVouchers.map((v) => {
                      const statusMeta = getVoucherStatusBadge(v);
                      const isDeleted = (v.status ?? "").toUpperCase() === "DELETED";
                      const isPlatformEditable =
                        canWriteVouchers &&
                        !isDeleted &&
                        (v.scope.toUpperCase() === "PLATFORM" ||
                          v.scope.toUpperCase() === "FREESHIP");
                      const isPaused = (v.status ?? "").toUpperCase() === "PAUSED" || !v.is_active;
                      return (
                        <div key={v.id} className="border-b border-border last:border-b-0">
                          <IndexRowCard
                            className="border-b-0"
                            title={v.code}
                            badge={
                              <StatusBadge tone={statusMeta.tone}>{statusMeta.label}</StatusBadge>
                            }
                            meta={
                              <>
                                <span>{formatVoucherBenefit(v)}</span>
                                <span>·</span>
                                <span className="tabular-nums">
                                  {formatInt(v.used_count)}/{formatInt(v.quota)} lượt
                                </span>
                                <span>·</span>
                                <span className="tabular-nums">
                                  Đã dùng {formatVnd(v.used_budget_vnd ?? 0)}
                                  {v.budget_vnd > 0 ? ` / ${formatVnd(v.budget_vnd)}` : ""}
                                </span>
                              </>
                            }
                            onClick={isPlatformEditable ? () => openEditVoucherSheet(v) : undefined}
                          />
                          {isPlatformEditable ? (
                            <div className="flex items-center justify-end gap-2 px-4 pb-3">
                              <Button
                                type="button"
                                variant="outline"
                                size="xs"
                                onClick={() => openEditVoucherSheet(v)}
                              >
                                Sửa
                              </Button>
                              <Button
                                type="button"
                                variant="ghost"
                                size="xs"
                                disabled={togglingVoucherId === v.id}
                                onClick={() => void handleToggleVoucherStatus(v)}
                              >
                                {togglingVoucherId === v.id
                                  ? "Đang lưu..."
                                  : isPaused
                                    ? "Kích hoạt lại"
                                    : "Tạm dừng"}
                              </Button>
                            </div>
                          ) : null}
                        </div>
                      );
                    })}
                  </div>
                </>
              )}
            </IndexTable>
          </TabsContent>
        ) : null}

        {/* TAB 4: COINS (READ-ONLY) */}
        <TabsContent value="coins">
          <Card aria-labelledby="coins-readonly-heading">
            <CardHeader className="flex flex-row items-center justify-between gap-2">
              <CardTitle id="coins-readonly-heading">Xu thành viên (chỉ đọc)</CardTitle>
              <Badge variant="neutral">Chỉ đọc</Badge>
            </CardHeader>
            <CardContent>
              <Alert>
                <Info className="size-4" aria-hidden="true" />
                <AlertDescription>
                  Chức năng cộng Xu thành viên thủ công từ Trang quản trị đã tạm khóa theo chính
                  sách vận hành hiện tại. Lịch sử biến động Xu được ghi nhận trong Nhật ký hoạt
                  động.
                </AlertDescription>
              </Alert>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      {/* Sheet: Inspect Slot / Inspect Window */}
      <Sheet open={Boolean(sheet)} onOpenChange={(open) => !open && setSheet(null)}>
        <SheetContent side="right" className="w-full overflow-y-auto sm:max-w-lg">
          {sheetSlotData ? (
            <>
              <SheetHeader className="border-b border-border pb-4">
                <div className="flex flex-wrap items-center gap-2 pr-6">
                  <SheetTitle>
                    {sheetSlotData.item.product_name || shopLabel(sheetSlotData.item.shop_id)}
                  </SheetTitle>
                  <StatusBadge
                    tone={
                      getItemStatusMeta(
                        sheetSlotData.item.status,
                        getFlashSaleWindowMeta(sheetSlotData.flashSale, now).state === "ENDED"
                      ).tone
                    }
                  >
                    {
                      getItemStatusMeta(
                        sheetSlotData.item.status,
                        getFlashSaleWindowMeta(sheetSlotData.flashSale, now).state === "ENDED"
                      ).label
                    }
                  </StatusBadge>
                </div>
                <SheetDescription>{sheetSlotData.flashSale.name}</SheetDescription>
              </SheetHeader>

              <div className="space-y-4 px-4 pb-6">
                {sheetSlotData.item.product_image || sheetSlotData.item.product_name ? (
                  <div className="flex items-center gap-3 rounded-xl border border-border bg-muted/35 p-3">
                    {sheetSlotData.item.product_image ? (
                      <img
                        src={sheetSlotData.item.product_image}
                        alt={sheetSlotData.item.product_name ?? ""}
                        className="size-12 shrink-0 rounded-md border border-border bg-muted object-cover"
                      />
                    ) : null}
                    <div className="min-w-0 flex-1">
                      <div className="font-medium text-foreground">
                        {sheetSlotData.item.product_name || "Sản phẩm"}
                      </div>
                      {sheetSlotData.item.sku_name ? (
                        <div className="text-xs text-muted-foreground">
                          Phân loại: {sheetSlotData.item.sku_name}
                        </div>
                      ) : null}
                    </div>
                  </div>
                ) : null}
                <DetailGrid>
                  <DetailItem label="Cửa hàng">{shopLabel(sheetSlotData.item.shop_id)}</DetailItem>
                  <DetailItem label="Giá Flash Sale" numeric>
                    {formatVnd(sheetSlotData.item.flash_price_vnd)}
                    {sheetSlotData.item.original_price_vnd
                      ? ` (gốc ${formatVnd(sheetSlotData.item.original_price_vnd)})`
                      : ""}
                  </DetailItem>
                  <DetailItem label="Mã SKU" numeric>
                    {sheetSlotData.item.sku_code ? (
                      <span title={sheetSlotData.item.sku_id}>{sheetSlotData.item.sku_code}</span>
                    ) : (
                      <span title={sheetSlotData.item.sku_id}>
                        SKU {sheetSlotData.item.sku_id.slice(0, 8)}
                      </span>
                    )}
                  </DetailItem>
                  <DetailItem label="Suất còn / tổng" numeric>
                    {formatInt(sheetSlotData.item.remaining_slots)} /{" "}
                    {formatInt(sheetSlotData.item.total_slots)}
                  </DetailItem>
                  <DetailItem label="Giới hạn mỗi người" numeric>
                    {formatInt(sheetSlotData.item.per_user_limit)} sản phẩm
                  </DetailItem>
                  <DetailItem label="Khung giờ">{sheetSlotData.flashSale.name}</DetailItem>
                  {sheetSlotData.item.rejection_reason ? (
                    <DetailItem label="Lý do từ chối" wide>
                      <span className="font-medium text-destructive">
                        {sheetSlotData.item.rejection_reason}
                      </span>
                    </DetailItem>
                  ) : null}
                </DetailGrid>

                {canApproveItems
                  ? (() => {
                      const slotReview = getFlashSaleItemReviewState(
                        sheetSlotData.item,
                        sheetSlotData.flashSale,
                        now
                      );
                      if (!slotReview.canReview) {
                        return (
                          <div className="rounded-xl border border-border bg-muted/35 p-3 text-xs text-muted-foreground">
                            Trạng thái:{" "}
                            <span className="font-medium text-foreground">
                              {slotReview.statusLabel}
                            </span>
                          </div>
                        );
                      }
                      return (
                        <div className="space-y-3 rounded-xl border border-border bg-card p-4">
                          <Field className="gap-1.5">
                            <FieldLabel htmlFor="fs-reject-reason">
                              Lý do từ chối (tùy chọn)
                            </FieldLabel>
                            <Input
                              id="fs-reject-reason"
                              type="text"
                              value={rejectDraft}
                              onChange={(e) => setRejectDraft(e.target.value)}
                              placeholder={REJECT_REASON}
                              className="bg-card"
                            />
                          </Field>
                          <div className="flex flex-wrap items-center gap-2">
                            <Button
                              type="button"
                              size="sm"
                              disabled={Boolean(busyItemId)}
                              onClick={() =>
                                void handleDecision(
                                  sheetSlotData.item,
                                  sheetSlotData.flashSale,
                                  true
                                )
                              }
                            >
                              {busyItemId === sheetSlotData.item.id && busyAction === "approve"
                                ? "Đang duyệt..."
                                : "Duyệt suất"}
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              variant="destructive"
                              disabled={Boolean(busyItemId)}
                              onClick={() =>
                                void handleDecision(
                                  sheetSlotData.item,
                                  sheetSlotData.flashSale,
                                  false,
                                  rejectDraft
                                )
                              }
                            >
                              {busyItemId === sheetSlotData.item.id && busyAction === "reject"
                                ? "Đang từ chối..."
                                : "Từ chối"}
                            </Button>
                          </div>
                        </div>
                      );
                    })()
                  : null}
              </div>
            </>
          ) : null}

          {sheetWindowData ? (
            <>
              <SheetHeader className="border-b border-border pb-4">
                <div className="flex flex-wrap items-center gap-2 pr-6">
                  <SheetTitle>{sheetWindowData.name}</SheetTitle>
                  <StatusBadge
                    tone={flashWindowStateTone(getFlashSaleWindowMeta(sheetWindowData, now).state)}
                  >
                    {getFlashSaleWindowMeta(sheetWindowData, now).label}
                  </StatusBadge>
                </div>
                <SheetDescription className="tabular-nums">
                  {formatInt((sheetWindowData.items ?? []).length)} SKU đăng ký
                </SheetDescription>
              </SheetHeader>

              <div className="space-y-4 px-4 pb-6">
                <DetailGrid>
                  <DetailItem label="Bắt đầu" numeric>
                    {sheetWindowData.starts_at
                      ? formatDateTimeVi(sheetWindowData.starts_at)
                      : "Chưa có"}
                  </DetailItem>
                  <DetailItem label="Kết thúc" numeric>
                    {sheetWindowData.ends_at
                      ? formatDateTimeVi(sheetWindowData.ends_at)
                      : "Chưa có"}
                  </DetailItem>
                  <DetailItem label="Mức giảm tối thiểu" numeric>
                    {formatInt(sheetWindowData.min_discount_percent ?? 0)}%
                  </DetailItem>
                  <DetailItem label="Danh mục áp dụng">
                    {(sheetWindowData.category_ids?.length ?? 0) > 0
                      ? (sheetWindowData.category_ids ?? [])
                          .map((id) => categoryNameById.get(id) ?? id.slice(0, 8))
                          .join(", ")
                      : "Tất cả danh mục"}
                  </DetailItem>
                  <DetailItem label="Hàng chờ">
                    {sheetWindowData.queue_enabled ? "Đang bật" : "Tắt"}
                  </DetailItem>
                </DetailGrid>

                {(() => {
                  const windowMeta = getFlashSaleWindowMeta(sheetWindowData, now);
                  const reportState = windowReportById[sheetWindowData.id];
                  const backendReport = reportState?.report ?? null;
                  const summaryHeading =
                    windowMeta.state === "ENDED"
                      ? "Báo cáo tổng kết khung giờ"
                      : "Báo cáo trực tiếp khung giờ";
                  return (
                    <div className="space-y-3 rounded-xl border border-border bg-muted/30 p-3.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h3 className="text-xs font-semibold text-foreground">{summaryHeading}</h3>
                        <Button
                          type="button"
                          variant="outline"
                          size="xs"
                          disabled={Boolean(reportState?.loading)}
                          onClick={() => void loadWindowReport(sheetWindowData.id)}
                        >
                          <RefreshCw
                            className={`size-3 ${reportState?.loading ? "animate-spin" : ""}`}
                            aria-hidden="true"
                          />
                          <span>{reportState?.loading ? "Đang tải..." : "Cập nhật báo cáo"}</span>
                        </Button>
                      </div>

                      {reportState?.loading && !backendReport ? (
                        <p className="text-xs text-muted-foreground">
                          Đang tải số liệu báo cáo thực tế từ hệ thống...
                        </p>
                      ) : reportState?.error && !backendReport ? (
                        <div className="space-y-2 rounded-md border border-destructive/30 bg-badge-critical-bg/25 p-2.5 text-xs text-badge-critical-ink">
                          <p>{reportState.error}</p>
                          <Button
                            type="button"
                            variant="outline"
                            size="xs"
                            onClick={() => void loadWindowReport(sheetWindowData.id)}
                          >
                            Thử lại
                          </Button>
                        </div>
                      ) : backendReport ? (
                        <>
                          <div className="grid grid-cols-2 gap-2.5">
                            <div className="rounded-md border border-border bg-card p-2.5">
                              <div className="text-xs text-muted-foreground">
                                Doanh thu ròng (sau hủy/hoàn)
                              </div>
                              <div className="mt-0.5 text-sm font-semibold text-foreground tabular-nums">
                                {formatVnd(backendReport.netVnd)}
                              </div>
                              <div className="text-xs text-muted-foreground tabular-nums">
                                Doanh số gộp {formatVnd(backendReport.grossVnd)}
                              </div>
                            </div>
                            <div className="rounded-md border border-border bg-card p-2.5">
                              <div className="text-xs text-muted-foreground">
                                Đơn hàng &amp; khách hàng mua
                              </div>
                              <div className="mt-0.5 text-sm font-semibold text-foreground tabular-nums">
                                {formatInt(backendReport.ordersCount)} đơn
                              </div>
                              <div className="text-xs text-muted-foreground tabular-nums">
                                {formatInt(backendReport.uniqueBuyers)} khách hàng ·{" "}
                                {formatInt(backendReport.unitsSold)} sản phẩm bán ra
                              </div>
                            </div>
                            <div className="rounded-md border border-border bg-card p-2.5">
                              <div className="text-xs text-muted-foreground">Suất đã bán</div>
                              <div className="mt-0.5 text-sm font-semibold text-foreground tabular-nums">
                                {formatInt(backendReport.soldSlots)} /{" "}
                                {formatInt(backendReport.totalSlots)}
                              </div>
                              <div className="text-xs text-muted-foreground tabular-nums">
                                Tỷ lệ bán {formatInt(backendReport.sellThroughPercent)}% · Còn{" "}
                                {formatInt(backendReport.remainingSlots)} suất
                              </div>
                            </div>
                            <div className="rounded-md border border-border bg-card p-2.5">
                              <div className="text-xs text-muted-foreground">
                                Trợ giá chương trình
                              </div>
                              <div className="mt-0.5 text-sm font-semibold text-foreground tabular-nums">
                                {formatVnd(backendReport.subsidyVnd)}
                              </div>
                              <div className="text-xs text-muted-foreground tabular-nums">
                                {formatInt(backendReport.approvedItems)} /{" "}
                                {formatInt(backendReport.totalItems)} SKU đã duyệt
                              </div>
                            </div>
                          </div>

                          {backendReport.items.length > 0 ? (
                            <div className="space-y-1.5">
                              <div className="text-xs font-semibold text-muted-foreground">
                                Hiệu quả theo từng suất SKU
                              </div>
                              <ul className="divide-y divide-border rounded-md border border-border bg-card">
                                {backendReport.items.map((row) => (
                                  <li
                                    key={row.itemId}
                                    className="flex flex-wrap items-center justify-between gap-2 px-2.5 py-2 text-xs"
                                  >
                                    <div className="min-w-0">
                                      <div className="font-mono text-xs font-medium text-foreground">
                                        SKU {row.skuId.slice(0, 8)} · {formatVnd(row.flashPriceVnd)}
                                      </div>
                                      <div className="text-xs text-muted-foreground tabular-nums">
                                        Suất {formatInt(row.soldSlots)}/{formatInt(row.totalSlots)}{" "}
                                        · {formatInt(row.ordersCount)} đơn (
                                        {formatInt(row.unitsSold)} sản phẩm)
                                      </div>
                                    </div>
                                    <div className="text-right tabular-nums">
                                      <div className="font-semibold text-foreground">
                                        {formatVnd(row.netVnd)}
                                      </div>
                                      <div className="text-xs text-muted-foreground">
                                        Trợ giá {formatVnd(row.subsidyVnd)}
                                      </div>
                                    </div>
                                  </li>
                                ))}
                              </ul>
                            </div>
                          ) : null}
                        </>
                      ) : null}
                    </div>
                  );
                })()}

                {canWriteFlashSales && canEndFlashSaleEarly(sheetWindowData, now) ? (
                  <div>
                    <Button
                      type="button"
                      size="sm"
                      variant="destructive"
                      onClick={() => setConfirmEndWindow(sheetWindowData)}
                    >
                      Kết thúc sớm khung giờ
                    </Button>
                  </div>
                ) : null}

                {(sheetWindowData.items ?? []).length === 0 ? (
                  <p className="rounded-xl border border-border bg-muted/35 p-4 text-center text-sm text-muted-foreground">
                    Chưa có cửa hàng đăng ký SKU cho khung giờ này.
                  </p>
                ) : (
                  <ul className="space-y-2.5">
                    {(sheetWindowData.items ?? []).map((it) => {
                      const windowEnded =
                        getFlashSaleWindowMeta(sheetWindowData, now).state === "ENDED";
                      const meta = getItemStatusMeta(it.status, windowEnded);
                      const review = getFlashSaleItemReviewState(it, sheetWindowData, now);
                      return (
                        <li
                          key={it.id}
                          className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-border bg-card p-3"
                        >
                          <div className="min-w-0 space-y-0.5">
                            <div className="font-medium text-foreground">
                              {it.product_name || shopLabel(it.shop_id)}
                            </div>
                            {it.product_name ? (
                              <div className="text-xs text-muted-foreground">
                                {it.sku_name ? `${it.sku_name} · ` : ""}
                                {shopLabel(it.shop_id)}
                              </div>
                            ) : null}
                            <div className="text-xs text-muted-foreground tabular-nums">
                              {formatVnd(it.flash_price_vnd)}, còn {formatInt(it.remaining_slots)}/
                              {formatInt(it.total_slots)} suất
                            </div>
                          </div>
                          <div className="flex flex-wrap items-center gap-2">
                            <StatusBadge tone={meta.tone}>{meta.label}</StatusBadge>
                            {review.canReview ? (
                              decisionButtons(it, sheetWindowData)
                            ) : windowEnded ? (
                              <span className="text-xs text-muted-foreground">Chỉ xem</span>
                            ) : null}
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            </>
          ) : null}
        </SheetContent>
      </Sheet>

      {/* Sheet: Create / Edit Platform Voucher (UC-A07) */}
      <Sheet
        open={voucherSheetOpen}
        onOpenChange={(open) => {
          if (!open && !voucherSaving) {
            setVoucherSheetOpen(false);
            setEditingVoucher(null);
            setVoucherFormError(null);
          }
        }}
      >
        <SheetContent side="right" className="w-full overflow-y-auto sm:max-w-lg">
          <SheetHeader className="border-b border-border pb-4">
            <SheetTitle>
              {editingVoucher
                ? `Sửa mã giảm giá ${editingVoucher.code}`
                : "Tạo mã giảm giá của nền tảng"}
            </SheetTitle>
            <SheetDescription>
              {editingVoucher
                ? editingVoucher.used_count > 0
                  ? `Mã đã có ${formatInt(editingVoucher.used_count)} lượt dùng (${formatVnd(editingVoucher.used_budget_vnd ?? 0)}). Chỉ được đổi tên, tăng lượt/ngân sách và gia hạn kết thúc.`
                  : "Cập nhật điều kiện áp dụng, số lượt và thời gian hiệu lực của mã giảm giá."
                : "Thiết lập mã giảm giá toàn nền tảng hoặc miễn phí vận chuyển với số tiền VND nguyên."}
            </SheetDescription>
          </SheetHeader>

          <form
            className="space-y-4 px-4 pb-6"
            onSubmit={(e) => void handleSubmitVoucher(e)}
            noValidate
          >
            {(() => {
              const lockCoreFields = Boolean(editingVoucher && editingVoucher.used_count > 0);
              const lockUnlimitedBudget = Boolean(
                lockCoreFields && editingVoucher && editingVoucher.budget_vnd === 0
              );
              const hasUsedFiniteBudget = Boolean(
                lockCoreFields && editingVoucher && editingVoucher.budget_vnd > 0
              );
              return (
                <FieldGroup className="gap-3.5">
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <Field>
                      <FieldLabel htmlFor="admin-voucher-code">Mã giảm giá</FieldLabel>
                      <Input
                        id="admin-voucher-code"
                        type="text"
                        value={voucherForm.code}
                        disabled={Boolean(editingVoucher) || voucherSaving}
                        onChange={(e) =>
                          setVoucherForm((prev) => ({
                            ...prev,
                            code: e.target.value.toUpperCase(),
                          }))
                        }
                        placeholder="Ví dụ: SAN20K"
                        className="bg-card uppercase"
                      />
                    </Field>
                    <Field>
                      <FieldLabel htmlFor="admin-voucher-scope">Phạm vi</FieldLabel>
                      <FilterSelect
                        ariaLabel="Phạm vi mã giảm giá"
                        value={voucherForm.scope}
                        onValueChange={(val) => {
                          if (editingVoucher) return;
                          setVoucherForm((prev) => ({
                            ...prev,
                            scope: val === "FREESHIP" ? "FREESHIP" : "PLATFORM",
                          }));
                        }}
                        options={[
                          { value: "PLATFORM", label: "Toàn nền tảng" },
                          { value: "FREESHIP", label: "Miễn phí vận chuyển" },
                        ]}
                      />
                    </Field>
                  </div>

                  <Field>
                    <FieldLabel htmlFor="admin-voucher-name">Tên chương trình</FieldLabel>
                    <Input
                      id="admin-voucher-name"
                      type="text"
                      value={voucherForm.name}
                      disabled={voucherSaving}
                      onChange={(e) =>
                        setVoucherForm((prev) => ({ ...prev, name: e.target.value }))
                      }
                      placeholder="Ví dụ: Ưu đãi cuối tuần toàn nền tảng"
                      className="bg-card"
                    />
                  </Field>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <Field>
                      <FieldLabel htmlFor="admin-voucher-type">Loại giảm giá</FieldLabel>
                      <FilterSelect
                        ariaLabel="Loại giảm giá"
                        value={voucherForm.discountType}
                        onValueChange={(val) => {
                          if (lockCoreFields) return;
                          setVoucherForm((prev) => ({
                            ...prev,
                            discountType: val === "PERCENT" ? "PERCENT" : "FIXED",
                          }));
                        }}
                        options={[
                          { value: "FIXED", label: "Số tiền cố định (VND)" },
                          { value: "PERCENT", label: "Phần trăm (%)" },
                        ]}
                      />
                    </Field>

                    {voucherForm.discountType === "FIXED" ? (
                      <Field>
                        <FieldLabel htmlFor="admin-voucher-value">Mức giảm (VND)</FieldLabel>
                        <Input
                          id="admin-voucher-value"
                          type="number"
                          min={1}
                          step={1}
                          value={voucherForm.valueVnd}
                          disabled={lockCoreFields || voucherSaving}
                          onChange={(e) =>
                            setVoucherForm((prev) => ({ ...prev, valueVnd: e.target.value }))
                          }
                          className="bg-card tabular-nums"
                        />
                      </Field>
                    ) : (
                      <Field>
                        <FieldLabel htmlFor="admin-voucher-percent">Phần trăm giảm (%)</FieldLabel>
                        <Input
                          id="admin-voucher-percent"
                          type="number"
                          min={1}
                          max={100}
                          step={1}
                          value={voucherForm.discountPercent}
                          disabled={lockCoreFields || voucherSaving}
                          onChange={(e) =>
                            setVoucherForm((prev) => ({
                              ...prev,
                              discountPercent: e.target.value,
                            }))
                          }
                          className="bg-card tabular-nums"
                        />
                      </Field>
                    )}
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    {voucherForm.discountType === "PERCENT" ? (
                      <Field>
                        <FieldLabel htmlFor="admin-voucher-max-disc">Giảm tối đa (VND)</FieldLabel>
                        <Input
                          id="admin-voucher-max-disc"
                          type="number"
                          min={1}
                          step={1}
                          value={voucherForm.maxDiscountVnd}
                          disabled={lockCoreFields || voucherSaving}
                          onChange={(e) =>
                            setVoucherForm((prev) => ({
                              ...prev,
                              maxDiscountVnd: e.target.value,
                            }))
                          }
                          className="bg-card tabular-nums"
                        />
                      </Field>
                    ) : null}
                    <Field>
                      <FieldLabel htmlFor="admin-voucher-min-order">Đơn tối thiểu (VND)</FieldLabel>
                      <Input
                        id="admin-voucher-min-order"
                        type="number"
                        min={0}
                        step={1}
                        value={voucherForm.minOrderVnd}
                        disabled={lockCoreFields || voucherSaving}
                        onChange={(e) =>
                          setVoucherForm((prev) => ({ ...prev, minOrderVnd: e.target.value }))
                        }
                        className="bg-card tabular-nums"
                      />
                    </Field>
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                    <Field>
                      <FieldLabel htmlFor="admin-voucher-quota">Tổng lượt</FieldLabel>
                      <Input
                        id="admin-voucher-quota"
                        type="number"
                        min={
                          editingVoucher && editingVoucher.used_count > 0 ? editingVoucher.quota : 1
                        }
                        max={MAX_VOUCHER_INT32}
                        step={1}
                        value={voucherForm.quota}
                        disabled={voucherSaving}
                        onChange={(e) =>
                          setVoucherForm((prev) => ({ ...prev, quota: e.target.value }))
                        }
                        className="bg-card tabular-nums"
                      />
                    </Field>
                    <Field>
                      <FieldLabel htmlFor="admin-voucher-per-user">Mỗi người</FieldLabel>
                      <Input
                        id="admin-voucher-per-user"
                        type="number"
                        min={1}
                        max={MAX_VOUCHER_INT32}
                        step={1}
                        value={voucherForm.perUserLimit}
                        disabled={lockCoreFields || voucherSaving}
                        onChange={(e) =>
                          setVoucherForm((prev) => ({ ...prev, perUserLimit: e.target.value }))
                        }
                        className="bg-card tabular-nums"
                      />
                    </Field>
                    <Field>
                      <FieldLabel htmlFor="admin-voucher-budget">Ngân sách tối đa (VND)</FieldLabel>
                      <Input
                        id="admin-voucher-budget"
                        type="number"
                        min={hasUsedFiniteBudget && editingVoucher ? editingVoucher.budget_vnd : 0}
                        step={1}
                        value={voucherForm.budgetVnd}
                        disabled={lockUnlimitedBudget || voucherSaving}
                        onChange={(e) =>
                          setVoucherForm((prev) => ({ ...prev, budgetVnd: e.target.value }))
                        }
                        className="bg-card tabular-nums"
                      />
                      {lockUnlimitedBudget ? (
                        <FieldDescription>
                          Mã đang không giới hạn ngân sách và đã có lượt dùng nên không thể đặt trần
                          mới.
                        </FieldDescription>
                      ) : hasUsedFiniteBudget ? (
                        <FieldDescription>
                          Chỉ được giữ nguyên hoặc tăng ngân sách tối đa khi mã đã có lượt dùng.
                        </FieldDescription>
                      ) : null}
                    </Field>
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <Field>
                      <FieldLabel htmlFor="admin-voucher-start">Bắt đầu (giờ VN)</FieldLabel>
                      <Input
                        id="admin-voucher-start"
                        type="datetime-local"
                        value={voucherForm.startLocal}
                        disabled={lockCoreFields || voucherSaving}
                        onChange={(e) =>
                          setVoucherForm((prev) => ({ ...prev, startLocal: e.target.value }))
                        }
                        className="bg-card tabular-nums"
                      />
                    </Field>
                    <Field>
                      <FieldLabel htmlFor="admin-voucher-end">Kết thúc (giờ VN)</FieldLabel>
                      <Input
                        id="admin-voucher-end"
                        type="datetime-local"
                        value={voucherForm.endLocal}
                        disabled={voucherSaving}
                        onChange={(e) =>
                          setVoucherForm((prev) => ({ ...prev, endLocal: e.target.value }))
                        }
                        className="bg-card tabular-nums"
                      />
                    </Field>
                  </div>

                  {editingVoucher ? (
                    <div className="rounded-xl border border-border bg-muted/35 p-3 text-xs text-muted-foreground tabular-nums">
                      Đã dùng:{" "}
                      <strong className="text-foreground">
                        {formatInt(editingVoucher.used_count)}
                      </strong>{" "}
                      / {formatInt(editingVoucher.quota)} lượt · Ngân sách đã chi:{" "}
                      <strong className="text-foreground">
                        {formatVnd(editingVoucher.used_budget_vnd ?? 0)}
                      </strong>
                    </div>
                  ) : null}

                  {voucherFormError ? <FieldError>{voucherFormError}</FieldError> : null}

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
                    <div>
                      {editingVoucher &&
                      canWriteVouchers &&
                      (editingVoucher.status ?? "").toUpperCase() !== "DELETED" &&
                      (editingVoucher.scope.toUpperCase() === "PLATFORM" ||
                        editingVoucher.scope.toUpperCase() === "FREESHIP") ? (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          disabled={voucherSaving || togglingVoucherId === editingVoucher.id}
                          onClick={() => void handleToggleVoucherStatus(editingVoucher)}
                        >
                          {togglingVoucherId === editingVoucher.id
                            ? "Đang lưu..."
                            : (editingVoucher.status ?? "").toUpperCase() === "PAUSED" ||
                                !editingVoucher.is_active
                              ? "Kích hoạt lại"
                              : "Tạm dừng"}
                        </Button>
                      ) : null}
                    </div>
                    <div className="flex items-center justify-end gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={voucherSaving}
                        onClick={() => {
                          setVoucherSheetOpen(false);
                          setEditingVoucher(null);
                        }}
                      >
                        Hủy
                      </Button>
                      <Button type="submit" size="sm" disabled={voucherSaving}>
                        {voucherSaving
                          ? "Đang lưu..."
                          : editingVoucher
                            ? "Lưu thay đổi"
                            : "Tạo mã giảm giá"}
                      </Button>
                    </div>
                  </div>
                </FieldGroup>
              );
            })()}
          </form>
        </SheetContent>
      </Sheet>

      <ConfirmActionDialog
        open={Boolean(confirmEndWindow)}
        title="Xác nhận kết thúc sớm khung giờ Flash Sale"
        description={
          confirmEndWindow
            ? `Khung giờ "${confirmEndWindow.name}" sẽ dừng ngay lập tức và giải phóng các suất còn lại. Tiếp tục kết thúc sớm khung giờ này?`
            : ""
        }
        confirmLabel="Kết thúc sớm"
        confirmVariant="destructive"
        busy={endingWindow}
        onConfirm={() => void handleConfirmEndEarly()}
        onCancel={() => {
          if (!endingWindow) setConfirmEndWindow(null);
        }}
      />
    </div>
  );
}

function AdminFlashSaleRoute(props: AdminFlashSaleClientProps) {
  return (
    <AdminStateGate
      title="Flash Sale"
      emptyTitle="Chưa có khung giờ Flash Sale"
      emptyMessage="Mở khung giờ đầu tiên để cửa hàng đăng ký SKU."
      errorTitle="Không thể tải khung giờ Flash Sale"
      errorMessage="Dịch vụ khuyến mãi tạm gián đoạn. Vui lòng thử lại."
      loadingRows={5}
    >
      {({ initialQuery }) => <FlashSaleWorkspace {...props} initialQuery={initialQuery} />}
    </AdminStateGate>
  );
}

export default function AdminFlashSaleClient(props: AdminFlashSaleClientProps) {
  return (
    <Suspense fallback={<AdminSuspenseFallback title="Flash Sale" />}>
      <AdminFlashSaleRoute {...props} />
    </Suspense>
  );
}
