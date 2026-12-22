"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  ExternalLink,
  PackageCheck,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Trash2,
} from "lucide-react";
import {
  EmptyState,
  ErrorState,
  IndexTable,
  Money,
  PageHeader,
  StatusBadge,
  Timeline,
  type IndexTableTab,
  type TimelineItem,
} from "@/components/app";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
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
import { Textarea } from "@/components/ui/textarea";
import { ApiError, api, getErrorMessage } from "@/lib/api";
import { formatDateTimeVi, formatInt, formatVnd } from "@/lib/format";
import {
  MAX_EVIDENCE_URLS,
  buildShippingLabelHref,
  getReturnFeeBearerLabel,
  getReturnStatusInfo,
  localizeTimelineNote,
  normalizeEnumSuffix,
  parseSafeEvidenceUrl,
  validateEvidenceUrls,
} from "@/features/account/orderMeta";
import { cn } from "@/lib/utils";
import { resolveSellerReturnTone } from "./ops/sellerTone";
import type { GwSellerOrder, GwSellerProduct, GwSellerReturnRequest } from "./sellerApiTypes";
import {
  buildSellerExchangeSkuOptions,
  countSellerReturnsByFilter,
  formatSellerExchangeSkuDisplay,
  formatSellerReplacementOrderLabel,
  getSellerReturnAmountDisplay,
  getSellerReturnCopy,
  getSellerReturnRespondToast,
  getSellerReturnTypeLabelVi,
  isSellerExchangeReturn,
  matchesSellerReturnFilter,
  parseSellerPrivateEvidenceKey,
  type SellerReturnDecision,
  type SellerReturnFilterKey,
} from "./sellerReturnExchangeHelpers";
import { useSellerContext } from "./SellerShell";
import { SHOP_PICKUP_ADDRESS_REQUIRED_SELLER_MESSAGE, parseUiState } from "./types";

type ReturnFilterKey = SellerReturnFilterKey;

const EMPTY_DASH = "—";

export interface SellerReturnsClientProps {
  initialReturns: GwSellerReturnRequest[];
  loadError: string | null;
}

export function SellerReturnsClient({ initialReturns, loadError }: SellerReturnsClientProps) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const uiState = parseUiState(searchParams.get("state"));
  const initialSelectedParam = searchParams.get("selected");
  const initialStatusParam = (searchParams.get("status") ?? "").trim().toUpperCase();

  const { showToast } = useSellerContext();

  const [returns, setReturns] = useState<GwSellerReturnRequest[]>(initialReturns);
  const [refreshing, setRefreshing] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(loadError);
  const [filter, setFilter] = useState<ReturnFilterKey>(() => {
    if (["PENDING", "RETURNING", "RECEIVED", "ESCALATED", "DONE"].includes(initialStatusParam)) {
      return initialStatusParam as ReturnFilterKey;
    }
    return "all";
  });
  const [query, setQuery] = useState("");
  const [drawerReturnId, setDrawerReturnId] = useState<string | null>(initialSelectedParam);

  // Action form state inside Sheet
  const [responseNote, setResponseNote] = useState("");
  const [exchangeSkuOverride, setExchangeSkuOverride] = useState("");
  const [evidenceUrls, setEvidenceUrls] = useState<string[]>([""]);
  const [disputeReason, setDisputeReason] = useState("");
  const [disputeUrls, setDisputeUrls] = useState<string[]>([""]);
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Lazy lookup cache for order items & product SKUs (to resolve readable variant names for EXCHANGE)
  const [orderById, setOrderById] = useState<Record<string, GwSellerOrder>>({});
  const [productById, setProductById] = useState<Record<string, GwSellerProduct>>({});
  const [loadingExchangeSku, setLoadingExchangeSku] = useState(false);
  const orderCacheRef = useRef<Record<string, GwSellerOrder>>({});
  const productCacheRef = useRef<Record<string, GwSellerProduct>>({});
  const orderFetchedRef = useRef<Set<string>>(new Set());
  const productFetchedRef = useRef<Set<string>>(new Set());
  const catalogFallbackLoadedRef = useRef(false);

  useEffect(() => {
    setReturns(initialReturns);
  }, [initialReturns]);

  const reloadReturns = useCallback(async () => {
    setRefreshing(true);
    setErrorMsg(null);
    try {
      const res = await api<{ items?: GwSellerReturnRequest[] }>(
        "/api/seller/returns?page=1&page_size=100"
      );
      setReturns(res.items ?? []);
    } catch (err) {
      setErrorMsg(
        getErrorMessage(
          err,
          "Không thể tải danh sách yêu cầu trả hàng/hoàn tiền. Vui lòng thử lại."
        )
      );
    } finally {
      setRefreshing(false);
    }
  }, []);

  const counts = useMemo(() => countSellerReturnsByFilter(returns), [returns]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return returns.filter((r) => {
      if (!matchesSellerReturnFilter(r.status, filter)) return false;
      if (!q) return true;
      return (
        (r.order_code ?? "").toLowerCase().includes(q) ||
        (r.reason ?? "").toLowerCase().includes(q) ||
        (r.return_tracking_code ?? "").toLowerCase().includes(q) ||
        (r.exchange_sku_id ?? "").toLowerCase().includes(q)
      );
    });
  }, [returns, filter, query]);

  const activeReturn = useMemo(
    () => (drawerReturnId ? (returns.find((r) => r.id === drawerReturnId) ?? null) : null),
    [returns, drawerReturnId]
  );

  useEffect(() => {
    setExchangeSkuOverride("");
  }, [activeReturn?.id, activeReturn?.exchange_sku_id]);

  const activeReturnId = activeReturn?.id ?? "";
  const activeOrderId = activeReturn?.order_id ?? "";
  const activeExchangeSkuId = (activeReturn?.exchange_sku_id ?? "").trim();
  const activeReplacementOrderId = (activeReturn?.replacement_order_id ?? "").trim();
  const activeReturnType = activeReturn?.return_type ?? "";
  const activeReturnStatus = activeReturn?.status ?? "";

  useEffect(() => {
    if (!activeReturnId) return;
    const isExchange = isSellerExchangeReturn({
      return_type: activeReturnType,
      status: activeReturnStatus,
    });
    const needsExchangeContext =
      isExchange || Boolean(activeExchangeSkuId) || Boolean(activeReplacementOrderId);

    let cancelled = false;
    const loadExchangeContext = async () => {
      setLoadingExchangeSku(Boolean(isExchange || activeExchangeSkuId));
      try {
        let linkedOrder = orderCacheRef.current[activeOrderId];
        if (!linkedOrder && activeOrderId && !orderFetchedRef.current.has(activeOrderId)) {
          orderFetchedRef.current.add(activeOrderId);
          try {
            const res = await api<{ order?: GwSellerOrder }>(
              `/api/seller/orders/${encodeURIComponent(activeOrderId)}`
            );
            if (res?.order) {
              linkedOrder = res.order;
              orderCacheRef.current[activeOrderId] = res.order;
              if (!cancelled) {
                setOrderById((prev) => ({ ...prev, [activeOrderId]: res.order! }));
              }
            }
          } catch {
            // Non-fatal: fallback label handles missing order detail cleanly.
          }
        }
        if (!needsExchangeContext) return;

        if (
          activeReplacementOrderId &&
          !orderCacheRef.current[activeReplacementOrderId] &&
          !orderFetchedRef.current.has(activeReplacementOrderId)
        ) {
          orderFetchedRef.current.add(activeReplacementOrderId);
          void api<{ order?: GwSellerOrder }>(
            `/api/seller/orders/${encodeURIComponent(activeReplacementOrderId)}`
          )
            .then((res) => {
              if (res?.order) {
                orderCacheRef.current[activeReplacementOrderId] = res.order;
                if (!cancelled) {
                  setOrderById((prev) => ({ ...prev, [activeReplacementOrderId]: res.order! }));
                }
              }
            })
            .catch(() => {});
        }

        const productIds = Array.from(
          new Set(
            (linkedOrder?.items ?? []).map((it) => (it.product_id ?? "").trim()).filter(Boolean)
          )
        );
        const missingProductIds = productIds.filter(
          (pid) => !productCacheRef.current[pid] && !productFetchedRef.current.has(pid)
        );

        if (missingProductIds.length > 0) {
          for (const pid of missingProductIds) productFetchedRef.current.add(pid);
          const settled = await Promise.allSettled(
            missingProductIds.map((pid) =>
              api<{ product?: GwSellerProduct }>(`/api/seller/products/${encodeURIComponent(pid)}`)
            )
          );
          const newlyFetched: GwSellerProduct[] = [];
          for (const entry of settled) {
            if (entry.status === "fulfilled" && entry.value?.product?.id) {
              productCacheRef.current[entry.value.product.id] = entry.value.product;
              newlyFetched.push(entry.value.product);
            }
          }
          if (!cancelled && newlyFetched.length > 0) {
            setProductById((prev) => {
              const next = { ...prev };
              for (const p of newlyFetched) next[p.id] = p;
              return next;
            });
          }
        }

        if (activeExchangeSkuId && !cancelled && !catalogFallbackLoadedRef.current) {
          const foundInProducts = Object.values(productCacheRef.current).some((p) =>
            (p.skus ?? []).some(
              (s) => s.id.trim().toLowerCase() === activeExchangeSkuId.toLowerCase()
            )
          );
          if (!foundInProducts) {
            catalogFallbackLoadedRef.current = true;
            try {
              const catalogRes = await api<{ items?: GwSellerProduct[] }>(
                "/api/seller/products?page=1&page_size=100"
              );
              if (Array.isArray(catalogRes?.items) && catalogRes.items.length > 0) {
                for (const p of catalogRes.items) {
                  if (p?.id) productCacheRef.current[p.id] = p;
                }
                if (!cancelled) {
                  setProductById((prev) => {
                    const next = { ...prev };
                    for (const p of catalogRes.items!) {
                      if (p?.id) next[p.id] = p;
                    }
                    return next;
                  });
                }
              }
            } catch {
              // Non-fatal: fallback label renders short code without raw UUID.
            }
          }
        }
      } finally {
        if (!cancelled) setLoadingExchangeSku(false);
      }
    };

    void loadExchangeContext();
    return () => {
      cancelled = true;
    };
  }, [
    activeReturnId,
    activeOrderId,
    activeExchangeSkuId,
    activeReplacementOrderId,
    activeReturnType,
    activeReturnStatus,
  ]);

  const openReturnDrawer = (ret: GwSellerReturnRequest) => {
    setDrawerReturnId(ret.id);
    setResponseNote("");
    setExchangeSkuOverride("");
    setEvidenceUrls([""]);
    setDisputeReason("");
    setDisputeUrls([""]);
    setFormError(null);
  };

  const closeDrawer = () => {
    setDrawerReturnId(null);
    setFormError(null);
  };

  const handleRespond = async (ret: GwSellerReturnRequest, decision: SellerReturnDecision) => {
    if (busy) return;
    const cleanNote = responseNote.trim();
    if (decision === "REJECT" && cleanNote.length < 5) {
      setFormError("Vui lòng nhập lý do từ chối tối thiểu 5 ký tự.");
      return;
    }
    const urlCheck = validateEvidenceUrls(evidenceUrls);
    if (!urlCheck.ok) {
      setFormError(urlCheck.error ?? "Liên kết bằng chứng chưa hợp lệ.");
      return;
    }
    const effectiveExchangeSku =
      decision === "EXCHANGE"
        ? exchangeSkuOverride.trim() || (ret.exchange_sku_id ?? "").trim()
        : "";
    setFormError(null);
    setBusy(true);
    try {
      const res = await api<{ return_request?: GwSellerReturnRequest }>(
        `/api/seller/returns/${encodeURIComponent(ret.id)}/respond`,
        {
          method: "POST",
          body: {
            decision,
            note: cleanNote,
            evidence_urls: urlCheck.urls,
            ...(effectiveExchangeSku ? { exchange_sku_id: effectiveExchangeSku } : {}),
          },
        }
      );
      if (res?.return_request) {
        setReturns((prev) => prev.map((item) => (item.id === ret.id ? res.return_request! : item)));
      } else {
        await reloadReturns();
      }
      setResponseNote("");
      setExchangeSkuOverride("");
      setEvidenceUrls([""]);
      router.refresh();
      showToast(getSellerReturnRespondToast(decision, ret.return_type));
    } catch (err) {
      if (err instanceof ApiError && err.code === "SHOP_PICKUP_ADDRESS_REQUIRED") {
        setFormError(SHOP_PICKUP_ADDRESS_REQUIRED_SELLER_MESSAGE);
      } else if (
        err instanceof ApiError &&
        (err.code === "EXCHANGE_OUT_OF_STOCK" || err.code === "INSUFFICIENT_STOCK")
      ) {
        setFormError("Sản phẩm cần đổi đã hết hàng. Vui lòng chuyển sang hoàn tiền.");
      } else {
        setFormError(getErrorMessage(err, "Không thể gửi phản hồi. Vui lòng thử lại."));
      }
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmReceived = async (ret: GwSellerReturnRequest) => {
    if (busy) return;
    setFormError(null);
    setBusy(true);
    try {
      const res = await api<{ return_request?: GwSellerReturnRequest }>(
        `/api/seller/returns/${encodeURIComponent(ret.id)}/confirm-received`,
        { method: "POST" }
      );
      if (res?.return_request) {
        setReturns((prev) => prev.map((item) => (item.id === ret.id ? res.return_request! : item)));
      } else {
        await reloadReturns();
      }
      router.refresh();
      showToast(`Đã xác nhận nhận hàng trả cho đơn ${ret.order_code}.`);
    } catch (err) {
      setFormError(getErrorMessage(err, "Không thể xác nhận đã nhận hàng trả. Vui lòng thử lại."));
    } finally {
      setBusy(false);
    }
  };

  const handleDisputeGoods = async (ret: GwSellerReturnRequest) => {
    if (busy) return;
    const reason = disputeReason.trim();
    if (reason.length < 5) {
      setFormError("Vui lòng mô tả lý do hàng trả không đúng (tối thiểu 5 ký tự).");
      return;
    }
    const urlCheck = validateEvidenceUrls(disputeUrls);
    if (!urlCheck.ok) {
      setFormError(urlCheck.error ?? "Liên kết bằng chứng chưa hợp lệ.");
      return;
    }
    setFormError(null);
    setBusy(true);
    try {
      const res = await api<{ return_request?: GwSellerReturnRequest }>(
        `/api/seller/returns/${encodeURIComponent(ret.id)}/dispute`,
        {
          method: "POST",
          body: {
            reason,
            evidence_urls: urlCheck.urls,
          },
        }
      );
      if (res?.return_request) {
        setReturns((prev) => prev.map((item) => (item.id === ret.id ? res.return_request! : item)));
      } else {
        await reloadReturns();
      }
      setDisputeReason("");
      setDisputeUrls([""]);
      router.refresh();
      showToast(`Đã gửi khiếu nại hàng trả cho đơn ${ret.order_code}.`);
    } catch (err) {
      setFormError(getErrorMessage(err, "Không thể gửi khiếu nại hàng trả. Vui lòng thử lại."));
    } finally {
      setBusy(false);
    }
  };

  const returnTabs: IndexTableTab[] = [
    { key: "all", label: "Tất cả", count: counts.all },
    { key: "PENDING", label: "Chờ cửa hàng phản hồi", count: counts.PENDING },
    { key: "RETURNING", label: "Đang vận chuyển hàng trả", count: counts.RETURNING },
    { key: "RECEIVED", label: "Cửa hàng đã nhận", count: counts.RECEIVED },
    { key: "ESCALATED", label: "Đang khiếu nại", count: counts.ESCALATED },
    { key: "DONE", label: "Đã xong", count: counts.DONE },
  ];

  const activeStatusKey = activeReturn
    ? normalizeEnumSuffix(activeReturn.status, "RETURN_STATUS_")
    : "";

  const activeAmountDisplay = activeReturn ? getSellerReturnAmountDisplay(activeReturn) : null;
  const activeCopy = activeReturn ? getSellerReturnCopy(activeReturn) : null;
  const activeLinkedOrder = activeReturn?.order_id ? orderById[activeReturn.order_id] : undefined;
  const activeReplacementOrder = activeReturn?.replacement_order_id
    ? orderById[activeReturn.replacement_order_id]
    : undefined;

  const activeOrderSkuOptions = useMemo(() => {
    const orderProductIds = Array.from(
      new Set(
        (activeLinkedOrder?.items ?? []).map((it) => (it.product_id ?? "").trim()).filter(Boolean)
      )
    );
    const linkedProducts = orderProductIds
      .map((pid) => productById[pid])
      .filter((p): p is GwSellerProduct => Boolean(p));
    return buildSellerExchangeSkuOptions({
      products: linkedProducts,
      orderItems: activeLinkedOrder?.items ?? [],
    });
  }, [activeLinkedOrder, productById]);

  const allCachedSkuOptions = useMemo(
    () =>
      buildSellerExchangeSkuOptions({
        products: Object.values(productById),
        orderItems: [...(activeLinkedOrder?.items ?? []), ...(activeReplacementOrder?.items ?? [])],
      }),
    [activeLinkedOrder, activeReplacementOrder, productById]
  );

  const activeExchangeSkuDisplay = useMemo(
    () => formatSellerExchangeSkuDisplay(activeReturn?.exchange_sku_id, allCachedSkuOptions),
    [activeReturn?.exchange_sku_id, allCachedSkuOptions]
  );

  const selectableExchangeSkus = useMemo(() => {
    const base = [...activeOrderSkuOptions];
    const requestedId = (activeReturn?.exchange_sku_id ?? "").trim();
    if (requestedId && !base.some((opt) => opt.skuId.toLowerCase() === requestedId.toLowerCase())) {
      const fromCatalog = allCachedSkuOptions.find(
        (opt) => opt.skuId.toLowerCase() === requestedId.toLowerCase()
      );
      if (fromCatalog) base.unshift(fromCatalog);
    }
    return base;
  }, [activeOrderSkuOptions, activeReturn?.exchange_sku_id, allCachedSkuOptions]);

  const activeTimelineItems: TimelineItem[] = (activeReturn?.events ?? []).map((ev) => {
    const toInfo = getReturnStatusInfo(ev.to_status);
    const localized = localizeTimelineNote(ev.note);
    return {
      id: ev.id,
      at: ev.created_at ? formatDateTimeVi(ev.created_at) : EMPTY_DASH,
      title: toInfo.label,
      description: localized || undefined,
    };
  });
  activeTimelineItems.reverse();

  return (
    <div className="space-y-4">
      <PageHeader
        title="Trả hàng/Hoàn tiền"
        secondaryActions={
          <Button variant="secondary" size="sm" asChild>
            <Link href="/seller/orders">
              <span>Đơn hàng</span>
              <ExternalLink className="size-3.5" aria-hidden="true" />
            </Link>
          </Button>
        }
        primaryAction={
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={refreshing}
            onClick={() => void reloadReturns()}
          >
            <RefreshCw
              className={cn("size-3.5", refreshing && "animate-spin")}
              aria-hidden="true"
            />
            <span>{refreshing ? "Đang tải..." : "Làm mới"}</span>
          </Button>
        }
      />

      {uiState === "loading" ? (
        <Card role="status" aria-label="Đang tải danh sách yêu cầu trả hàng/hoàn tiền...">
          <CardContent className="space-y-3 py-5">
            {Array.from({ length: 5 }).map((_, idx) => (
              <Skeleton key={idx} className="h-12 w-full" />
            ))}
          </CardContent>
        </Card>
      ) : null}

      {uiState === "error" || (!uiState && errorMsg) ? (
        <ErrorState
          title="Không thể tải danh sách trả hàng/hoàn tiền"
          description={errorMsg ?? "Hệ thống xử lý trả hàng/hoàn tiền tạm gián đoạn."}
          onRetry={() => void reloadReturns()}
        />
      ) : null}

      {uiState === "empty" ? (
        <EmptyState
          icon={RotateCcw}
          title="Chưa có yêu cầu trả hàng/hoàn tiền nào"
          description="Khi khách hàng gửi yêu cầu trả hàng/hoàn tiền, hồ sơ sẽ hiển thị tại đây."
          action={
            <Button size="sm" asChild>
              <Link href="/seller/orders">Xem đơn hàng</Link>
            </Button>
          }
        />
      ) : null}

      {!uiState && !errorMsg ? (
        <IndexTable
          tabs={returnTabs}
          activeTab={filter}
          onTabChange={(nextKey) => setFilter(nextKey as ReturnFilterKey)}
          toolbar={
            <span className="text-xs text-muted-foreground tabular-nums">
              {formatInt(filtered.length)} / {formatInt(returns.length)} yêu cầu
            </span>
          }
        >
          <div className="border-b border-border bg-muted/40 px-3 py-2.5 md:px-4">
            <div className="relative max-w-sm">
              <Search
                className="pointer-events-none absolute top-2 left-2.5 size-4 text-muted-foreground"
                aria-hidden="true"
              />
              <Input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Tìm mã đơn, lý do, mã vận đơn trả..."
                aria-label="Tìm yêu cầu trả hàng/hoàn tiền"
                className="h-8 bg-card pl-8 text-sm"
              />
            </div>
          </div>

          {filtered.length === 0 ? (
            <div className="px-6 py-12 text-center text-sm text-muted-foreground">
              {returns.length === 0
                ? "Chưa có yêu cầu trả hàng/hoàn tiền nào."
                : "Không có yêu cầu trả hàng/hoàn tiền nào khớp bộ lọc hiện tại."}
            </div>
          ) : (
            <>
              {/* Desktop Table */}
              <div className="hidden md:block">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Mã đơn &amp; lý do</TableHead>
                      <TableHead className="text-right">Hoàn dự kiến</TableHead>
                      <TableHead>Vận đơn trả</TableHead>
                      <TableHead>Hạn xử lý</TableHead>
                      <TableHead>Trạng thái</TableHead>
                      <TableHead className="text-right">Thao tác</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {filtered.map((ret) => {
                      const meta = getReturnStatusInfo(ret.status);
                      const tone = resolveSellerReturnTone(ret.status);
                      const amountDisplay = getSellerReturnAmountDisplay(ret);
                      const isSelected = drawerReturnId === ret.id;
                      return (
                        <TableRow
                          key={ret.id}
                          data-state={isSelected ? "selected" : undefined}
                          className="cursor-pointer"
                          onClick={() => openReturnDrawer(ret)}
                        >
                          <TableCell className="max-w-72">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <button
                                type="button"
                                className="font-semibold text-foreground hover:text-brand hover:underline"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  openReturnDrawer(ret);
                                }}
                              >
                                {ret.order_code || ret.order_id.slice(0, 8)}
                              </button>
                              {amountDisplay.isExchange ? (
                                <StatusBadge tone="info">Đổi hàng</StatusBadge>
                              ) : null}
                            </div>
                            <div className="truncate text-xs text-muted-foreground">
                              {ret.reason}
                            </div>
                          </TableCell>
                          <TableCell className="text-right">
                            {amountDisplay.isExchange ? (
                              <span className="text-xs font-medium text-muted-foreground">
                                {amountDisplay.tableLabel}
                              </span>
                            ) : (
                              <Money vnd={amountDisplay.refundAmountVnd} />
                            )}
                          </TableCell>
                          <TableCell className="font-mono text-xs text-foreground">
                            {ret.return_tracking_code || EMPTY_DASH}
                          </TableCell>
                          <TableCell className="text-xs text-muted-foreground tabular-nums">
                            {ret.deadline_at ? formatDateTimeVi(ret.deadline_at) : EMPTY_DASH}
                          </TableCell>
                          <TableCell>
                            <StatusBadge tone={tone}>{meta.label}</StatusBadge>
                          </TableCell>
                          <TableCell className="text-right" onClick={(e) => e.stopPropagation()}>
                            <Button
                              type="button"
                              variant="outline"
                              size="xs"
                              onClick={() => openReturnDrawer(ret)}
                            >
                              Chi tiết
                            </Button>
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </div>

              {/* Mobile Card List */}
              <div className="md:hidden">
                {filtered.map((ret) => {
                  const meta = getReturnStatusInfo(ret.status);
                  const tone = resolveSellerReturnTone(ret.status);
                  const amountDisplay = getSellerReturnAmountDisplay(ret);
                  const reasonText = (ret.reason ?? "").trim();
                  return (
                    <div key={ret.id} className="border-b border-border last:border-b-0">
                      <button
                        type="button"
                        onClick={() => openReturnDrawer(ret)}
                        className="block w-full space-y-1 px-4 pt-3 pb-2 text-left transition-colors hover:bg-accent/55"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
                          <span className="inline-flex flex-wrap items-center gap-1.5">
                            <span className="shrink-0 text-sm font-semibold whitespace-nowrap text-foreground tabular-nums">
                              {ret.order_code || ret.order_id.slice(0, 8)}
                            </span>
                            {amountDisplay.isExchange ? (
                              <StatusBadge tone="info">Đổi hàng</StatusBadge>
                            ) : null}
                          </span>
                          <StatusBadge tone={tone}>{meta.label}</StatusBadge>
                        </div>
                        <div className="flex flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground">
                          {amountDisplay.isExchange ? (
                            <span>{amountDisplay.mobileLabel}</span>
                          ) : (
                            <>
                              <span>Hoàn:</span>
                              <Money vnd={amountDisplay.refundAmountVnd} size="sm" />
                            </>
                          )}
                        </div>
                        {reasonText ? (
                          <p className="line-clamp-2 text-xs text-muted-foreground">{reasonText}</p>
                        ) : null}
                      </button>
                      <div className="flex justify-end px-4 pb-3">
                        <Button
                          type="button"
                          variant="outline"
                          size="xs"
                          className="min-h-10"
                          onClick={() => openReturnDrawer(ret)}
                        >
                          Chi tiết
                        </Button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </IndexTable>
      ) : null}

      {/* Detail & Actions Sheet */}
      <Sheet open={Boolean(activeReturn)} onOpenChange={(open) => !open && closeDrawer()}>
        <SheetContent side="right" className="w-full gap-0 p-0 sm:max-w-lg">
          {activeReturn ? (
            <>
              <SheetHeader className="border-b border-border px-5 py-4 pr-12">
                <div className="flex flex-wrap items-center gap-2">
                  <SheetTitle className="text-base font-semibold">
                    {activeCopy?.sheetTitlePrefix ?? "Yêu cầu trả hàng/hoàn tiền"} ·{" "}
                    {activeReturn.order_code}
                  </SheetTitle>
                  <StatusBadge tone={resolveSellerReturnTone(activeReturn.status)}>
                    {getReturnStatusInfo(activeReturn.status).label}
                  </StatusBadge>
                </div>
                <SheetDescription className="text-xs">
                  {getReturnStatusInfo(activeReturn.status).label}
                </SheetDescription>
              </SheetHeader>

              <div className="flex-1 space-y-5 overflow-y-auto px-5 py-4 text-sm">
                {/* Summary metadata */}
                <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <dt className="text-xs text-muted-foreground">Loại yêu cầu</dt>
                    <dd className="mt-0.5 text-sm font-medium text-foreground">
                      {getSellerReturnTypeLabelVi(activeReturn.return_type)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted-foreground">
                      {activeAmountDisplay?.detailTerm ?? "Hoàn dự kiến"}
                    </dt>
                    <dd className="mt-0.5">
                      {activeAmountDisplay?.isExchange ? (
                        <span className="text-sm font-medium text-foreground">
                          {activeAmountDisplay.detailValue}
                        </span>
                      ) : (
                        <Money
                          vnd={
                            activeAmountDisplay?.refundAmountVnd ?? activeReturn.refund_amount_vnd
                          }
                        />
                      )}
                    </dd>
                  </div>
                  {activeExchangeSkuDisplay ? (
                    <div className="sm:col-span-2">
                      <dt className="text-xs text-muted-foreground">Phân loại cần đổi</dt>
                      <dd
                        className="mt-0.5 text-sm font-medium text-foreground"
                        title={
                          activeExchangeSkuDisplay.isFallback
                            ? activeExchangeSkuDisplay.skuId
                            : undefined
                        }
                      >
                        <span>{activeExchangeSkuDisplay.label}</span>
                        {activeExchangeSkuDisplay.skuCode ? (
                          <span className="ml-1.5 font-mono text-xs font-normal text-muted-foreground">
                            ({activeExchangeSkuDisplay.skuCode})
                          </span>
                        ) : null}
                        {loadingExchangeSku && activeExchangeSkuDisplay.isFallback ? (
                          <span className="ml-1.5 text-xs font-normal text-muted-foreground">
                            (đang tải...)
                          </span>
                        ) : null}
                      </dd>
                    </div>
                  ) : null}
                  <div>
                    <dt className="text-xs text-muted-foreground">Hạn xử lý kế tiếp</dt>
                    <dd className="mt-0.5 text-sm font-medium text-foreground tabular-nums">
                      {activeReturn.deadline_at
                        ? formatDateTimeVi(activeReturn.deadline_at)
                        : EMPTY_DASH}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted-foreground">Phí trả hàng</dt>
                    <dd className="mt-0.5 text-sm font-medium text-foreground tabular-nums">
                      {activeReturn.return_fee_vnd > 0
                        ? `${formatVnd(activeReturn.return_fee_vnd)} · `
                        : ""}
                      {getReturnFeeBearerLabel(activeReturn.return_fee_bearer)}
                    </dd>
                  </div>
                  <div className="sm:col-span-2">
                    <dt className="text-xs text-muted-foreground">Vận đơn chiều trả</dt>
                    <dd className="mt-0.5 text-sm font-medium text-foreground">
                      {activeReturn.return_tracking_code ? (
                        <span className="inline-flex flex-wrap items-center gap-1.5">
                          <span className="font-mono text-xs">
                            {activeReturn.return_tracking_code}
                          </span>
                          {(() => {
                            const labelHref = buildShippingLabelHref(
                              activeReturn.return_tracking_code
                            );
                            if (!labelHref) return null;
                            return (
                              <a
                                href={labelHref}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="text-xs font-medium text-brand hover:underline"
                                title="Mở phiếu vận đơn trả hàng trong thẻ mới"
                              >
                                In vận đơn trả hàng
                              </a>
                            );
                          })()}
                        </span>
                      ) : (
                        EMPTY_DASH
                      )}
                    </dd>
                  </div>
                </dl>

                {activeReturn.replacement_order_id ? (
                  <div className="space-y-1.5 rounded-lg border border-badge-success-ink/25 bg-badge-success-bg/35 p-3">
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-badge-success-ink">
                      <PackageCheck className="size-4 shrink-0" aria-hidden="true" />
                      <span>Đơn thay thế (0₫)</span>
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                      <span
                        className="font-medium text-foreground tabular-nums"
                        title={activeReturn.replacement_order_id}
                      >
                        {formatSellerReplacementOrderLabel(
                          activeReturn.replacement_order_id,
                          activeReplacementOrder?.order_code
                        )}
                      </span>
                      <Link
                        href={`/seller/orders/${encodeURIComponent(activeReturn.replacement_order_id)}`}
                        onClick={closeDrawer}
                        className="inline-flex items-center gap-1 text-xs font-medium text-brand hover:underline"
                      >
                        <span>Xem đơn thay thế</span>
                        <ExternalLink className="size-3" aria-hidden="true" />
                      </Link>
                    </div>
                  </div>
                ) : null}

                <Separator />

                {(activeLinkedOrder?.items ?? []).length > 0 ? (
                  <div className="space-y-2 text-sm">
                    <h3 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                      Sản phẩm trong đơn
                    </h3>
                    <ul className="divide-y divide-border rounded-lg border border-border">
                      {activeLinkedOrder!.items!.map((item) => (
                        <li
                          key={item.id}
                          className="flex items-start justify-between gap-3 px-3.5 py-2.5"
                        >
                          <span className="min-w-0">
                            <span className="block font-medium text-foreground">
                              {item.product_name}
                            </span>
                            <span className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                              {item.gift_program_id ? (
                                <StatusBadge tone="success">Quà tặng</StatusBadge>
                              ) : null}
                              {item.sku_name}
                            </span>
                          </span>
                          <span className="shrink-0 tabular-nums">
                            × {formatInt(item.quantity)}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}

                {/* Buyer & seller notes */}
                <div className="space-y-2.5 rounded-lg border border-border bg-muted/40 p-3.5 text-sm">
                  <h3 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                    Nội dung từ khách hàng
                  </h3>
                  <p className="text-foreground">{activeReturn.reason}</p>

                  {(() => {
                    const buyerPrivateImages = (activeReturn.evidence_keys ?? [])
                      .map((k) => parseSellerPrivateEvidenceKey(k, activeReturn.order_id))
                      .filter((x): x is NonNullable<typeof x> => x !== null);
                    const buyerLinks = (activeReturn.evidence_urls ?? [])
                      .map((u) => parseSafeEvidenceUrl(u))
                      .filter((x): x is NonNullable<typeof x> => x !== null);
                    if (buyerPrivateImages.length === 0 && buyerLinks.length === 0) return null;
                    return (
                      <div className="space-y-2 pt-1">
                        <div className="text-xs text-muted-foreground">
                          Bằng chứng khách hàng (
                          {formatInt(buyerPrivateImages.length + buyerLinks.length)})
                        </div>
                        {buyerPrivateImages.length > 0 ? (
                          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                            {buyerPrivateImages.map((img, idx) => (
                              <div
                                key={img.key}
                                className="overflow-hidden rounded-lg border border-border bg-card"
                              >
                                <a
                                  href={img.href}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="block aspect-square bg-muted/40 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                                  title={`Xem ảnh bằng chứng #${idx + 1}`}
                                >
                                  <img
                                    src={img.href}
                                    alt={`Bằng chứng khách hàng #${idx + 1}`}
                                    loading="lazy"
                                    className="size-full object-cover"
                                  />
                                </a>
                                <div className="flex items-center justify-between gap-1 border-t border-border px-2 py-1 text-xs">
                                  <span className="truncate text-muted-foreground">
                                    Ảnh #{idx + 1}
                                  </span>
                                  <a
                                    href={`${img.href}?download=1`}
                                    className="shrink-0 font-medium text-brand hover:underline"
                                  >
                                    Tải về
                                  </a>
                                </div>
                              </div>
                            ))}
                          </div>
                        ) : null}
                        {buyerLinks.map((ev, idx) => (
                          <a
                            key={`${ev.href}-${idx}`}
                            href={ev.href}
                            target="_blank"
                            rel="noopener noreferrer nofollow"
                            className="block break-all text-xs font-medium text-brand hover:underline"
                          >
                            Bằng chứng #{buyerPrivateImages.length + idx + 1} ({ev.hostname})
                          </a>
                        ))}
                      </div>
                    );
                  })()}

                  {activeReturn.seller_response || activeReturn.seller_note ? (
                    <p className="pt-1 text-foreground">
                      <strong>Phản hồi cửa hàng:</strong>{" "}
                      {activeReturn.seller_response || activeReturn.seller_note}
                    </p>
                  ) : null}

                  {(() => {
                    const sellerPrivateImages = (activeReturn.seller_evidence_keys ?? [])
                      .map((k) => parseSellerPrivateEvidenceKey(k, activeReturn.order_id))
                      .filter((x): x is NonNullable<typeof x> => x !== null);
                    const sellerLinks = (activeReturn.seller_evidence_urls ?? [])
                      .map((u) => parseSafeEvidenceUrl(u))
                      .filter((x): x is NonNullable<typeof x> => x !== null);
                    if (sellerPrivateImages.length === 0 && sellerLinks.length === 0) return null;
                    return (
                      <div className="space-y-2 pt-1">
                        <div className="text-xs text-muted-foreground">
                          Chứng từ cửa hàng (
                          {formatInt(sellerPrivateImages.length + sellerLinks.length)})
                        </div>
                        {sellerPrivateImages.length > 0 ? (
                          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                            {sellerPrivateImages.map((img, idx) => (
                              <div
                                key={img.key}
                                className="overflow-hidden rounded-lg border border-border bg-card"
                              >
                                <a
                                  href={img.href}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="block aspect-square bg-muted/40 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                                  title={`Xem ảnh chứng từ #${idx + 1}`}
                                >
                                  <img
                                    src={img.href}
                                    alt={`Chứng từ cửa hàng #${idx + 1}`}
                                    loading="lazy"
                                    className="size-full object-cover"
                                  />
                                </a>
                                <div className="flex items-center justify-between gap-1 border-t border-border px-2 py-1 text-xs">
                                  <span className="truncate text-muted-foreground">
                                    Ảnh #{idx + 1}
                                  </span>
                                  <a
                                    href={`${img.href}?download=1`}
                                    className="shrink-0 font-medium text-brand hover:underline"
                                  >
                                    Tải về
                                  </a>
                                </div>
                              </div>
                            ))}
                          </div>
                        ) : null}
                        {sellerLinks.map((ev, idx) => (
                          <a
                            key={`${ev.href}-${idx}`}
                            href={ev.href}
                            target="_blank"
                            rel="noopener noreferrer nofollow"
                            className="block break-all text-xs font-medium text-brand hover:underline"
                          >
                            Chứng từ #{sellerPrivateImages.length + idx + 1} ({ev.hostname})
                          </a>
                        ))}
                      </div>
                    );
                  })()}

                  {activeReturn.dispute_reason ? (
                    <p className="pt-1 text-foreground">
                      <strong>Nội dung tranh chấp:</strong> {activeReturn.dispute_reason}
                    </p>
                  ) : null}

                  {activeReturn.admin_note ? (
                    <p className="pt-1 text-foreground">
                      <strong>Kết luận quản trị viên:</strong> {activeReturn.admin_note}
                    </p>
                  ) : null}
                </div>

                {/* PENDING: EXCHANGE (when return_type=EXCHANGE), ACCEPT_RETURN, ACCEPT_REFUND, or REJECT */}
                {activeStatusKey === "PENDING" ? (
                  <div className="space-y-3 rounded-lg border border-border bg-card p-3.5">
                    <h3 className="text-sm font-semibold text-foreground">
                      {activeCopy?.respondHeading ?? "Phản hồi yêu cầu"}
                    </h3>
                    {activeCopy?.isExchange ? (
                      <Field>
                        <FieldLabel htmlFor="seller-ret-exchange-sku">
                          Phân loại sản phẩm thay thế
                        </FieldLabel>
                        {selectableExchangeSkus.length > 0 ? (
                          (() => {
                            const selectedSkuId =
                              exchangeSkuOverride.trim() ||
                              (activeReturn.exchange_sku_id ?? "").trim();
                            const selectedOpt = selectableExchangeSkus.find(
                              (opt) => opt.skuId.toLowerCase() === selectedSkuId.toLowerCase()
                            );
                            const selectValue = selectedOpt?.skuId ?? "";
                            return (
                              <>
                                <Select
                                  value={selectValue}
                                  disabled={busy}
                                  onValueChange={(val) => {
                                    setExchangeSkuOverride(val);
                                    setFormError(null);
                                  }}
                                >
                                  <SelectTrigger
                                    id="seller-ret-exchange-sku"
                                    className="w-full bg-card"
                                  >
                                    <SelectValue
                                      placeholder={
                                        activeExchangeSkuDisplay?.shortLabel ??
                                        "Chọn phân loại sản phẩm thay thế"
                                      }
                                    >
                                      {selectedOpt
                                        ? formatSellerExchangeSkuDisplay(
                                            selectedOpt.skuId,
                                            selectableExchangeSkus
                                          )?.label
                                        : activeExchangeSkuDisplay?.label}
                                    </SelectValue>
                                  </SelectTrigger>
                                  <SelectContent>
                                    {selectableExchangeSkus.map((opt) => {
                                      const optDisplay = formatSellerExchangeSkuDisplay(
                                        opt.skuId,
                                        selectableExchangeSkus
                                      );
                                      const stockSuffix =
                                        opt.availableStock !== null
                                          ? opt.availableStock > 0
                                            ? ` · Còn ${formatInt(opt.availableStock)}`
                                            : " · Hết hàng"
                                          : "";
                                      return (
                                        <SelectItem key={opt.skuId} value={opt.skuId}>
                                          {optDisplay?.label ?? opt.skuCode}
                                          {stockSuffix}
                                        </SelectItem>
                                      );
                                    })}
                                  </SelectContent>
                                </Select>
                                <FieldDescription>
                                  Mặc định giữ phân loại khách hàng đã chọn. Chấp nhận đổi hàng sẽ
                                  tạo đơn thay thế 0₫ và không hoàn tiền.
                                </FieldDescription>
                              </>
                            );
                          })()
                        ) : (
                          <>
                            <Input
                              id="seller-ret-exchange-sku"
                              type="text"
                              value={exchangeSkuOverride}
                              onChange={(e) => setExchangeSkuOverride(e.target.value)}
                              placeholder={
                                activeExchangeSkuDisplay?.placeholder ??
                                "Nhập mã phân loại thay thế"
                              }
                              disabled={busy}
                            />
                            <FieldDescription>
                              Chấp nhận đổi hàng sẽ tạo đơn thay thế 0₫ và không hoàn tiền.
                            </FieldDescription>
                          </>
                        )}
                      </Field>
                    ) : null}
                    <Field>
                      <FieldLabel htmlFor="seller-ret-note">
                        Ghi chú phản hồi (bắt buộc nếu từ chối)
                      </FieldLabel>
                      <Textarea
                        id="seller-ret-note"
                        rows={3}
                        value={responseNote}
                        onChange={(e) => setResponseNote(e.target.value)}
                        placeholder={
                          activeCopy?.notePlaceholder ??
                          "Nhập hướng dẫn gửi trả hoặc lý do từ chối..."
                        }
                        disabled={busy}
                      />
                    </Field>

                    <Field>
                      <FieldLabel>Liên kết chứng từ (tối đa {MAX_EVIDENCE_URLS})</FieldLabel>
                      <div className="space-y-2">
                        {evidenceUrls.map((url, idx) => (
                          <div key={`sel-ev-${idx}`} className="flex items-center gap-2">
                            <Input
                              type="url"
                              value={url}
                              onChange={(e) => {
                                const next = [...evidenceUrls];
                                next[idx] = e.target.value;
                                setEvidenceUrls(next);
                              }}
                              placeholder="https://..."
                              aria-label={`Liên kết chứng từ ${idx + 1}`}
                              disabled={busy}
                            />
                            {evidenceUrls.length > 1 ? (
                              <Button
                                type="button"
                                variant="outline"
                                size="icon-sm"
                                disabled={busy}
                                aria-label="Xóa liên kết chứng từ"
                                onClick={() =>
                                  setEvidenceUrls(evidenceUrls.filter((_, i) => i !== idx))
                                }
                              >
                                <Trash2 className="size-3.5" aria-hidden="true" />
                              </Button>
                            ) : null}
                          </div>
                        ))}
                        {evidenceUrls.length < MAX_EVIDENCE_URLS ? (
                          <Button
                            type="button"
                            variant="outline"
                            size="xs"
                            disabled={busy}
                            onClick={() => setEvidenceUrls([...evidenceUrls, ""])}
                          >
                            <Plus className="size-3.5" aria-hidden="true" />
                            <span>Thêm liên kết</span>
                          </Button>
                        ) : null}
                      </div>
                    </Field>

                    {formError ? <FieldError role="alert">{formError}</FieldError> : null}

                    <p className="text-xs text-muted-foreground">
                      Chọn Yêu cầu gửi hàng về để chấp nhận yêu cầu và tạo phiếu vận đơn cho khách
                      hàng gửi trả hàng về cửa hàng.
                    </p>

                    <div className="flex flex-wrap justify-end gap-2 pt-1">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={busy}
                        onClick={() => void handleRespond(activeReturn, "REJECT")}
                      >
                        Từ chối
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={busy}
                        onClick={() => void handleRespond(activeReturn, "ACCEPT_REFUND")}
                      >
                        Hoàn tiền ngay
                      </Button>
                      {activeCopy?.isExchange ? (
                        <>
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            disabled={busy}
                            onClick={() => void handleRespond(activeReturn, "ACCEPT_RETURN")}
                          >
                            Yêu cầu gửi hàng về
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            disabled={busy}
                            onClick={() => void handleRespond(activeReturn, "EXCHANGE")}
                          >
                            {busy ? "Đang xử lý..." : "Chấp nhận đổi hàng"}
                          </Button>
                        </>
                      ) : (
                        <Button
                          type="button"
                          size="sm"
                          disabled={busy}
                          onClick={() => void handleRespond(activeReturn, "ACCEPT_RETURN")}
                        >
                          {busy ? "Đang xử lý..." : "Yêu cầu gửi hàng về"}
                        </Button>
                      )}
                    </div>
                  </div>
                ) : null}

                {/* RECEIVED: Confirm received or Dispute */}
                {activeStatusKey === "RECEIVED" ? (
                  <div className="space-y-3 rounded-lg border border-border bg-card p-3.5">
                    <h3 className="text-sm font-semibold text-foreground">
                      Kiểm tra hàng trả về kho
                    </h3>
                    {activeLinkedOrder?.items?.some((item) => item.gift_program_id) ? (
                      <p className="text-sm text-muted-foreground">
                        Đơn này có quà tặng. Kiểm tra kiện trả có đủ cả quà trước khi xác nhận.
                      </p>
                    ) : null}
                    <Field>
                      <FieldLabel htmlFor="seller-dispute-reason">
                        Lý do khiếu nại hàng trả (chỉ nhập khi hàng trả không đúng)
                      </FieldLabel>
                      <Textarea
                        id="seller-dispute-reason"
                        rows={3}
                        value={disputeReason}
                        onChange={(e) => setDisputeReason(e.target.value)}
                        placeholder="Mô tả sai khác giữa kiện hàng nhận về và đơn gốc..."
                        disabled={busy}
                      />
                    </Field>

                    <Field>
                      <FieldLabel>Bằng chứng mở kiện trả (tối đa {MAX_EVIDENCE_URLS})</FieldLabel>
                      <div className="space-y-2">
                        {disputeUrls.map((url, idx) => (
                          <div key={`sel-disp-${idx}`} className="flex items-center gap-2">
                            <Input
                              type="url"
                              value={url}
                              onChange={(e) => {
                                const next = [...disputeUrls];
                                next[idx] = e.target.value;
                                setDisputeUrls(next);
                              }}
                              placeholder="https://..."
                              aria-label={`Liên kết bằng chứng khiếu nại hàng trả ${idx + 1}`}
                              disabled={busy}
                            />
                            {disputeUrls.length > 1 ? (
                              <Button
                                type="button"
                                variant="outline"
                                size="icon-sm"
                                disabled={busy}
                                aria-label="Xóa liên kết bằng chứng"
                                onClick={() =>
                                  setDisputeUrls(disputeUrls.filter((_, i) => i !== idx))
                                }
                              >
                                <Trash2 className="size-3.5" aria-hidden="true" />
                              </Button>
                            ) : null}
                          </div>
                        ))}
                        {disputeUrls.length < MAX_EVIDENCE_URLS ? (
                          <Button
                            type="button"
                            variant="outline"
                            size="xs"
                            disabled={busy}
                            onClick={() => setDisputeUrls([...disputeUrls, ""])}
                          >
                            <Plus className="size-3.5" aria-hidden="true" />
                            <span>Thêm liên kết</span>
                          </Button>
                        ) : null}
                      </div>
                    </Field>

                    {formError ? <FieldError role="alert">{formError}</FieldError> : null}

                    <div className="flex flex-wrap justify-end gap-2 pt-1">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={busy}
                        onClick={() => void handleDisputeGoods(activeReturn)}
                      >
                        Khiếu nại hàng trả
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        disabled={busy}
                        onClick={() => void handleConfirmReceived(activeReturn)}
                      >
                        {busy ? "Đang xử lý..." : "Xác nhận đã nhận đúng hàng"}
                      </Button>
                    </div>
                  </div>
                ) : null}

                {/* Timeline */}
                {activeTimelineItems.length > 0 ? (
                  <div className="space-y-2.5">
                    <h3 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                      Lịch sử xử lý
                    </h3>
                    <Timeline items={activeTimelineItems} />
                  </div>
                ) : null}
              </div>

              <SheetFooter className="flex-row items-center justify-between gap-2 border-t border-border bg-card px-5 py-3.5">
                <Button variant="outline" size="sm" asChild>
                  <Link
                    href={`/seller/orders/${encodeURIComponent(activeReturn.order_id)}`}
                    onClick={closeDrawer}
                  >
                    <span>Xem chi tiết đơn hàng</span>
                    <ExternalLink className="size-3.5" aria-hidden="true" />
                  </Link>
                </Button>
                <Button type="button" variant="ghost" size="sm" onClick={closeDrawer}>
                  Đóng
                </Button>
              </SheetFooter>
            </>
          ) : null}
        </SheetContent>
      </Sheet>
    </div>
  );
}
