"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  Check,
  Download,
  ExternalLink,
  Printer,
  RefreshCw,
  Search,
  ShoppingBag,
  SlidersHorizontal,
  Truck,
  X,
} from "lucide-react";
import {
  EmptyState,
  ErrorState,
  IndexTable,
  Money,
  PageHeader,
  StatusBadge,
  shipmentJobTone,
  type IndexTableTab,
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
import { Card, CardAction, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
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
import { useVisibleRefresh } from "@/hooks/use-visible-refresh";
import { api, apiBlob, getErrorMessage, saveBlob } from "@/lib/api";
import {
  GATEWAY_ORDER_STATUS_LABELS,
  GATEWAY_PAYMENT_METHOD_LABELS,
  formatCarrierLabel,
  formatDateTimeVi,
  formatInt,
  formatVnd,
} from "@/lib/format";
import {
  BATCH_POLL_MAX_OFF_PAGE_PER_TICK,
  BATCH_POLL_MAX_TICKS,
  MAX_BATCH_SHIP_ORDERS,
  SELLER_ORDERS_PAGE_SIZE,
  resolveClampedPageOnEmpty,
  selectOffPageOrdersToPoll,
  toggleBatchSelection,
  translateBatchShipReasonCode,
  type BatchShipOrdersResponse,
  type PickingListResponse,
  type SellerOrderStatusCount,
  type TrackedBatchOrderState,
} from "@/lib/a8-types";
import {
  getSalesChannelMeta,
  normalizeSalesChannel,
  parseSalesChannelFilter,
  type SalesChannelFilter,
} from "@/lib/salesChannel";
import { buildShippingLabelHref, hasOrderInvoice } from "@/features/account/orderMeta";
import { cn } from "@/lib/utils";
import { resolveSellerOrderTone } from "./ops/sellerTone";
import {
  CARRIER_OPTIONS,
  buildCarrierSelectOptions,
  canSellerConfirmOrder,
  canSellerShipOrder,
  parseUiState,
  resolveOrderShippingDefaults,
  translateSellerShipError,
} from "./types";
import {
  computeSellerNetReceivable,
  formatPaymentMethodVi,
  formatSellerMobileCardMeta,
  getNextBackendOrderAction,
  getSellerOrderStatusMeta,
  summarizeOrderItems,
  type GwSellerOrder,
} from "./sellerApiTypes";
import { SellerDeadline } from "./SellerDeadline";
import { SellerOrderQuickDrawer } from "./SellerOrderQuickDrawer";
import {
  SELLER_ORDERS_FILTER_DESKTOP_MEDIA_QUERY,
  adjustStatusCountsOnTransition,
  aggregateSellerOrderTabCounts,
  applyShippedOrderInPlace,
  buildBulkConfirmDialogCopy,
  buildOrdersViewKey,
  buildSellerOrdersApiQuery,
  buildSellerOrdersUrl,
  canPrintShippingLabel,
  collectPrintableBatchTrackingCodes,
  countActiveOrderFilters,
  formatBulkConfirmToast,
  formatOrderFilterButtonLabel,
  getBulkConfirmButtonState,
  mapStatusParamToFilter,
  mergeOrdersWithPinned,
  readOrderQueryParam,
  resolveShippedOrderRecord,
  selectConfirmableOrders,
  shouldHideStaleOrders,
  type PinnedShippedOrder,
  type SellerOrderTabKey,
} from "./sellerOrdersUi";
import { useSellerContext } from "./SellerShell";

interface SelectedOrderMeta {
  order_code: string;
  tracking_code: string;
  status: string;
  payment_status?: string;
  shipment_job_status?: string;
}

function toSelectedOrderMeta(order: GwSellerOrder): SelectedOrderMeta {
  return {
    order_code: order.order_code,
    tracking_code: order.tracking_code ?? "",
    status: order.status,
    payment_status: order.payment_status,
    shipment_job_status: order.shipment_job_status,
  };
}

export interface SellerOrdersClientProps {
  initialOrders: GwSellerOrder[];
  initialTotal: number;
  initialStatusCounts: SellerOrderStatusCount[];
  productImages: Record<string, string>;
  loadError: string | null;
}

function buildPaginationWindow(current: number, totalPages: number): number[] {
  if (totalPages <= 7) {
    return Array.from({ length: totalPages }, (_, i) => i + 1);
  }
  const pages = new Set<number>([1, totalPages, current]);
  for (let delta = -1; delta <= 1; delta += 1) {
    const p = current + delta;
    if (p > 1 && p < totalPages) pages.add(p);
  }
  return Array.from(pages).sort((a, b) => a - b);
}

const CHANNEL_ALL_VALUE = "__ALL__";
const CARRIER_KEEP_VALUE = "__KEEP__";

const INITIAL_SSR_ORDERS_VIEW_KEY = buildOrdersViewKey({
  page: 1,
  filter: "all",
  carrierCode: "all",
  paymentMethod: "all",
  salesChannel: "",
  keyword: "",
  dueBeforeDate: "",
});

const CHANNEL_FILTER_OPTIONS: ReadonlyArray<{ value: SalesChannelFilter; label: string }> = [
  { value: "", label: "Mọi kênh bán" },
  { value: "MARKETPLACE", label: "Sàn NexusMart" },
  { value: "STOREFRONT", label: "Website cửa hàng" },
];

export function SellerOrdersClient({
  initialOrders,
  initialTotal,
  initialStatusCounts,
  productImages,
  loadError,
}: SellerOrdersClientProps) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const uiState = parseUiState(searchParams.get("state"));
  const urlStatusParam = searchParams.get("status");
  const urlQueryParam = readOrderQueryParam(searchParams.get("q"));
  const initialFilter = mapStatusParamToFilter(urlStatusParam);
  const urlChannelParam: SalesChannelFilter =
    parseSalesChannelFilter(searchParams.get("sales_channel")) ?? "";

  const { showToast } = useSellerContext();

  const [orders, setOrders] = useState<GwSellerOrder[]>(initialOrders);
  const [total, setTotal] = useState(initialTotal);
  const [statusCounts, setStatusCounts] = useState<SellerOrderStatusCount[]>(initialStatusCounts);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(loadError);

  // Server-side filters & pagination
  const [page, setPage] = useState(1);
  const [filter, setFilter] = useState<SellerOrderTabKey>(initialFilter);
  const [queryInput, setQueryInput] = useState(urlQueryParam);
  const [debouncedQuery, setDebouncedQuery] = useState(urlQueryParam);
  const [carrierFilter, setCarrierFilter] = useState("all");
  const [paymentFilter, setPaymentFilter] = useState<"all" | "COD" | "VIETQR" | "ZALOPAY">("all");
  const [channelFilter, setChannelFilter] = useState<SalesChannelFilter>(urlChannelParam);
  const [dueBeforeDate, setDueBeforeDate] = useState("");
  const [filtersOpen, setFiltersOpen] = useState(false);

  const [busyOrderId, setBusyOrderId] = useState<string | null>(null);
  const [confirmBatchBusy, setConfirmBatchBusy] = useState(false);
  const [confirmBatchOpen, setConfirmBatchOpen] = useState(false);

  // Quick slide-over drawer + inline single-order ship form
  const [drawerOrderId, setDrawerOrderId] = useState<string | null>(null);
  const [shippingOrderId, setShippingOrderId] = useState<string | null>(null);
  const [carrierCode, setCarrierCode] = useState(CARRIER_OPTIONS[0].carrierCode);
  const [serviceCode, setServiceCode] = useState(CARRIER_OPTIONS[0].services[0].serviceCode);

  // Wave 3b-3 batch ship, picking list & merged PDF labels
  const [selectedOrderIds, setSelectedOrderIds] = useState<string[]>([]);
  const [selectedMetaById, setSelectedMetaById] = useState<Record<string, SelectedOrderMeta>>({});
  const [batchCarrierCode, setBatchCarrierCode] = useState("");
  const [batchServiceCode, setBatchServiceCode] = useState("");
  const [batchShipBusy, setBatchShipBusy] = useState(false);
  const [batchShipResult, setBatchShipResult] = useState<BatchShipOrdersResponse | null>(null);
  const [batchTrackedById, setBatchTrackedById] = useState<Record<string, TrackedBatchOrderState>>(
    {}
  );
  const [pollTickVersion, setPollTickVersion] = useState(0);
  const [pickingBusy, setPickingBusy] = useState(false);
  const [pickingList, setPickingList] = useState<PickingListResponse | null>(null);
  const [pdfBusy, setPdfBusy] = useState(false);
  const [invoicesBusy, setInvoicesBusy] = useState(false);

  const loadSeqRef = useRef(0);
  const pollCountRef = useRef(0);
  const offPagePollCursorRef = useRef(0);
  const didSkipInitialFetchRef = useRef(false);
  const tableWrapRef = useRef<HTMLDivElement | null>(null);
  const lastUrlQueryRef = useRef(urlQueryParam);
  const lastUrlStatusRef = useRef<SellerOrderTabKey>(initialFilter);
  const lastUrlChannelRef = useRef<SalesChannelFilter>(urlChannelParam);
  const currentViewKey = useMemo(
    () =>
      buildOrdersViewKey({
        page,
        filter,
        carrierCode: carrierFilter,
        paymentMethod: paymentFilter,
        salesChannel: channelFilter,
        keyword: debouncedQuery,
        dueBeforeDate,
      }),
    [page, filter, carrierFilter, paymentFilter, channelFilter, debouncedQuery, dueBeforeDate]
  );
  const [shownViewKey, setShownViewKey] = useState<string>(INITIAL_SSR_ORDERS_VIEW_KEY);
  const pinnedShippedRef = useRef<Record<string, PinnedShippedOrder<GwSellerOrder>>>({});
  const pinnedViewKeyRef = useRef(currentViewKey);

  useEffect(() => {
    if (pinnedViewKeyRef.current !== currentViewKey) {
      pinnedShippedRef.current = {};
      pinnedViewKeyRef.current = currentViewKey;
    }
  }, [currentViewKey]);

  const syncUrlParams = useCallback(
    (updates: { q?: string; status?: SellerOrderTabKey; salesChannel?: string }) => {
      if (typeof window === "undefined") return;
      const nextUrl = buildSellerOrdersUrl("/seller/orders", window.location.search, updates);
      const currentUrl = `${window.location.pathname}${window.location.search}`;
      if (nextUrl !== currentUrl) {
        window.history.replaceState(null, "", nextUrl);
      }
    },
    []
  );

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    if (window.matchMedia(SELLER_ORDERS_FILTER_DESKTOP_MEDIA_QUERY).matches) {
      setFiltersOpen(true);
    }
  }, []);

  useEffect(() => {
    if (urlQueryParam !== lastUrlQueryRef.current) {
      lastUrlQueryRef.current = urlQueryParam;
      setQueryInput(urlQueryParam);
      setDebouncedQuery(urlQueryParam);
      setPage(1);
    }
  }, [urlQueryParam]);

  useEffect(() => {
    const nextFilter = mapStatusParamToFilter(urlStatusParam);
    if (nextFilter !== lastUrlStatusRef.current) {
      lastUrlStatusRef.current = nextFilter;
      setFilter(nextFilter);
      setPage(1);
    }
  }, [urlStatusParam]);

  useEffect(() => {
    if (urlChannelParam !== lastUrlChannelRef.current) {
      lastUrlChannelRef.current = urlChannelParam;
      setChannelFilter(urlChannelParam);
      setPage(1);
    }
  }, [urlChannelParam]);

  useEffect(() => {
    const root = tableWrapRef.current;
    if (!root) return;
    const activeTabEl = root.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]');
    activeTabEl?.scrollIntoView({ inline: "nearest", block: "nearest" });
  }, [filter]);

  useEffect(() => {
    const trimmed = queryInput.trim();
    if (trimmed === debouncedQuery) return;
    const timer = window.setTimeout(() => {
      setDebouncedQuery(trimmed);
      setPage(1);
      if (trimmed !== lastUrlQueryRef.current) {
        lastUrlQueryRef.current = trimmed;
        syncUrlParams({ q: trimmed });
      }
    }, 250);
    return () => window.clearTimeout(timer);
  }, [queryInput, debouncedQuery, syncUrlParams]);

  const loadOrders = useCallback(
    async (opts?: { silent?: boolean }) => {
      const seq = ++loadSeqRef.current;
      if (!opts?.silent) {
        setLoading(true);
        setErrorMsg(null);
      }
      try {
        const qs = buildSellerOrdersApiQuery({
          page,
          pageSize: SELLER_ORDERS_PAGE_SIZE,
          filter,
          carrierCode: carrierFilter,
          paymentMethod: paymentFilter,
          salesChannel: channelFilter,
          keyword: debouncedQuery,
          dueBeforeDate,
          includeStatusCounts: true,
        });
        const res = await api<{
          items?: GwSellerOrder[];
          total?: number;
          status_counts?: SellerOrderStatusCount[];
        }>(`/api/seller/orders?${qs}`);

        if (loadSeqRef.current !== seq) return;
        const items = Array.isArray(res?.items) ? res.items : [];
        const resolvedTotal = typeof res?.total === "number" ? res.total : items.length;
        if (Array.isArray(res?.status_counts)) {
          setStatusCounts(res.status_counts);
        }
        const activePinned =
          opts?.silent && pinnedViewKeyRef.current === currentViewKey
            ? pinnedShippedRef.current
            : null;
        if (!activePinned) {
          pinnedShippedRef.current = {};
          pinnedViewKeyRef.current = currentViewKey;
        }
        const mergedItems = activePinned ? mergeOrdersWithPinned(items, activePinned) : items;
        const clampedPage = resolveClampedPageOnEmpty(
          page,
          mergedItems.length,
          resolvedTotal,
          SELLER_ORDERS_PAGE_SIZE
        );
        if (clampedPage !== null) {
          setTotal(resolvedTotal);
          setPage(clampedPage);
          return;
        }
        setOrders(mergedItems);
        setShownViewKey(currentViewKey);
        setTotal(resolvedTotal);
        setSelectedMetaById((prev) => {
          const next = { ...prev };
          for (const ord of mergedItems) {
            if (ord.id in next) {
              next[ord.id] = {
                order_code: ord.order_code,
                tracking_code: ord.tracking_code ?? "",
                status: ord.status,
                shipment_job_status: ord.shipment_job_status,
              };
            }
          }
          return next;
        });
        setBatchTrackedById((prev) => {
          let changed = false;
          const next = { ...prev };
          for (const ord of mergedItems) {
            if (ord.id in next) {
              next[ord.id] = {
                tracking_code: ord.tracking_code ?? "",
                status: ord.status,
                shipment_job_status: ord.shipment_job_status ?? "",
              };
              changed = true;
            }
          }
          return changed ? next : prev;
        });
      } catch (err) {
        if (loadSeqRef.current !== seq) return;
        if (!opts?.silent) {
          setErrorMsg(getErrorMessage(err, "Không thể tải danh sách đơn hàng. Vui lòng thử lại."));
        }
      } finally {
        if (loadSeqRef.current === seq && !opts?.silent) {
          setLoading(false);
        }
      }
    },
    [
      page,
      filter,
      carrierFilter,
      paymentFilter,
      channelFilter,
      debouncedQuery,
      dueBeforeDate,
      currentViewKey,
    ]
  );

  useEffect(() => {
    if (uiState) return;
    const isDefaultUnfiltered =
      page === 1 &&
      filter === "all" &&
      carrierFilter === "all" &&
      paymentFilter === "all" &&
      channelFilter === "" &&
      !debouncedQuery &&
      !dueBeforeDate;
    if (!didSkipInitialFetchRef.current && isDefaultUnfiltered && !loadError) {
      didSkipInitialFetchRef.current = true;
      return;
    }
    didSkipInitialFetchRef.current = true;
    void loadOrders();
  }, [
    uiState,
    loadOrders,
    page,
    filter,
    carrierFilter,
    paymentFilter,
    channelFilter,
    debouncedQuery,
    dueBeforeDate,
    loadError,
  ]);

  const ordersById = useMemo(() => {
    const map = new Map<string, GwSellerOrder>();
    for (const o of orders) map.set(o.id, o);
    return map;
  }, [orders]);

  const hasOnPageQueuedOrder = useMemo(
    () =>
      orders.some(
        (o) => !o.tracking_code && (o.shipment_job_status ?? "").trim().toUpperCase() === "QUEUED"
      ),
    [orders]
  );

  const offPagePendingCount = useMemo(() => {
    if (!batchShipResult) return 0;
    return selectOffPageOrdersToPoll(
      batchShipResult.results ?? [],
      ordersById,
      batchTrackedById,
      0,
      BATCH_POLL_MAX_OFF_PAGE_PER_TICK
    ).pendingCount;
  }, [batchShipResult, ordersById, batchTrackedById]);

  const hasQueuedShipmentJob = hasOnPageQueuedOrder || offPagePendingCount > 0;

  const pollBatchProgress = useCallback(async () => {
    const plan = batchShipResult
      ? selectOffPageOrdersToPoll(
          batchShipResult.results ?? [],
          ordersById,
          batchTrackedById,
          offPagePollCursorRef.current,
          BATCH_POLL_MAX_OFF_PAGE_PER_TICK
        )
      : { ids: [], pendingCount: 0, nextCursor: 0 };
    offPagePollCursorRef.current = plan.nextCursor;

    const tasks: Array<Promise<unknown>> = [loadOrders({ silent: true })];
    if (plan.ids.length > 0) {
      tasks.push(
        Promise.allSettled(
          plan.ids.map((id) =>
            api<{ order: GwSellerOrder }>(`/api/seller/orders/${encodeURIComponent(id)}`)
          )
        ).then((results) => {
          const fetched: GwSellerOrder[] = [];
          for (const r of results) {
            if (r.status === "fulfilled" && r.value?.order) {
              fetched.push(r.value.order);
            }
          }
          if (fetched.length === 0) return;
          setBatchTrackedById((prev) => {
            const next = { ...prev };
            for (const ord of fetched) {
              next[ord.id] = {
                tracking_code: ord.tracking_code ?? "",
                status: ord.status,
                shipment_job_status: ord.shipment_job_status ?? "",
              };
            }
            return next;
          });
          setSelectedMetaById((prev) => {
            let changed = false;
            const next = { ...prev };
            for (const ord of fetched) {
              if (ord.id in next) {
                next[ord.id] = {
                  order_code: ord.order_code,
                  tracking_code: ord.tracking_code ?? "",
                  status: ord.status,
                  shipment_job_status: ord.shipment_job_status,
                };
                changed = true;
              }
            }
            return changed ? next : prev;
          });
        })
      );
    }

    await Promise.all(tasks);
    setPollTickVersion((v) => v + 1);
  }, [batchShipResult, ordersById, batchTrackedById, loadOrders]);

  useEffect(() => {
    if (uiState || !hasQueuedShipmentJob) {
      pollCountRef.current = 0;
      return;
    }
    if (pollCountRef.current >= BATCH_POLL_MAX_TICKS) return;
    const timer = window.setTimeout(() => {
      pollCountRef.current += 1;
      void pollBatchProgress();
    }, 3000);
    return () => window.clearTimeout(timer);
  }, [uiState, hasQueuedShipmentJob, pollBatchProgress, pollTickVersion]);

  useVisibleRefresh(
    () => void loadOrders({ silent: true }),
    !uiState &&
      !loading &&
      !busyOrderId &&
      !confirmBatchBusy &&
      !batchShipBusy &&
      selectedOrderIds.length === 0
  );

  const counts = useMemo(
    () => aggregateSellerOrderTabCounts(statusCounts, total),
    [statusCounts, total]
  );

  const totalPages = Math.max(1, Math.ceil(total / SELLER_ORDERS_PAGE_SIZE));
  const startIndex = total === 0 ? 0 : (page - 1) * SELLER_ORDERS_PAGE_SIZE + 1;
  const endIndex = Math.min(total, (page - 1) * SELLER_ORDERS_PAGE_SIZE + orders.length);

  const pageOrderIds = useMemo(() => orders.map((o) => o.id), [orders]);
  const selectedSet = useMemo(() => new Set(selectedOrderIds), [selectedOrderIds]);
  const allPageSelected =
    pageOrderIds.length > 0 && pageOrderIds.every((id) => selectedSet.has(id));

  const selectedTrackingCodes = useMemo(() => {
    const entries = selectedOrderIds.map((id) => {
      const live = ordersById.get(id);
      const tracked = batchTrackedById[id];
      const cached = selectedMetaById[id];
      return {
        status: live?.status || tracked?.status || cached?.status || "",
        tracking_code: live?.tracking_code || tracked?.tracking_code || cached?.tracking_code || "",
      };
    });
    return collectPrintableBatchTrackingCodes(entries, MAX_BATCH_SHIP_ORDERS);
  }, [selectedOrderIds, ordersById, batchTrackedById, selectedMetaById]);

  const invoiceOrderIds = useMemo(
    () =>
      selectedOrderIds.filter((id) => {
        const order = ordersById.get(id) ?? selectedMetaById[id];
        return order && hasOrderInvoice(order.status, order.payment_status);
      }),
    [selectedOrderIds, ordersById, selectedMetaById]
  );

  const handleToggleSelectOrder = (order: GwSellerOrder) => {
    const { next, capped } = toggleBatchSelection(
      selectedOrderIds,
      order.id,
      MAX_BATCH_SHIP_ORDERS
    );
    if (capped) {
      showToast(`Chỉ được chọn tối đa ${MAX_BATCH_SHIP_ORDERS} đơn hàng mỗi lô.`);
      return;
    }
    setSelectedOrderIds(next);
    setSelectedMetaById((prev) => {
      const copy = { ...prev };
      if (next.includes(order.id)) {
        copy[order.id] = toSelectedOrderMeta(order);
      } else {
        delete copy[order.id];
      }
      return copy;
    });
  };

  const handleToggleSelectPage = () => {
    if (allPageSelected) {
      const pageSet = new Set(pageOrderIds);
      setSelectedOrderIds((prev) => prev.filter((id) => !pageSet.has(id)));
      setSelectedMetaById((prev) => {
        const copy = { ...prev };
        for (const id of pageOrderIds) delete copy[id];
        return copy;
      });
      return;
    }

    const nextIds = [...selectedOrderIds];
    const nextMeta = { ...selectedMetaById };
    let hitCap = false;
    for (const ord of orders) {
      if (nextIds.includes(ord.id)) continue;
      if (nextIds.length >= MAX_BATCH_SHIP_ORDERS) {
        hitCap = true;
        break;
      }
      nextIds.push(ord.id);
      nextMeta[ord.id] = toSelectedOrderMeta(ord);
    }
    setSelectedOrderIds(nextIds);
    setSelectedMetaById(nextMeta);
    if (hitCap) {
      showToast(`Đã đạt giới hạn tối đa ${MAX_BATCH_SHIP_ORDERS} đơn hàng mỗi lô.`);
    }
  };

  const handleClearSelection = () => {
    setSelectedOrderIds([]);
    setSelectedMetaById({});
  };

  const shippingOrder = useMemo(
    () => orders.find((o) => o.id === shippingOrderId) ?? null,
    [orders, shippingOrderId]
  );

  const carrierOptions = useMemo(() => buildCarrierSelectOptions(shippingOrder), [shippingOrder]);
  const activeCarrierOption = useMemo(
    () => carrierOptions.find((c) => c.carrierCode === carrierCode) ?? carrierOptions[0],
    [carrierOptions, carrierCode]
  );
  const activeBatchCarrier = useMemo(
    () => CARRIER_OPTIONS.find((c) => c.carrierCode === batchCarrierCode) ?? null,
    [batchCarrierCode]
  );

  const handleToggleShipDrawer = (order: GwSellerOrder) => {
    if (shippingOrderId === order.id) {
      setShippingOrderId(null);
      return;
    }
    const defaults = resolveOrderShippingDefaults(order);
    setCarrierCode(defaults.carrierCode);
    setServiceCode(defaults.serviceCode);
    setShippingOrderId(order.id);
  };

  const handleCarrierChange = (nextCarrier: string) => {
    setCarrierCode(nextCarrier);
    const opt = carrierOptions.find((c) => c.carrierCode === nextCarrier);
    if (opt && opt.services[0]) {
      setServiceCode(opt.services[0].serviceCode);
    }
  };

  const handleConfirmOrder = async (order: GwSellerOrder) => {
    if (!canSellerConfirmOrder(order.status, order.shipment_job_status) || busyOrderId) return;
    setBusyOrderId(order.id);
    try {
      await api<{ order: GwSellerOrder }>(
        `/api/seller/orders/${encodeURIComponent(order.id)}/confirm`,
        { method: "POST" }
      );
      await loadOrders();
      router.refresh();
      showToast(`Đã chuyển đơn ${order.order_code} sang Đang chuẩn bị.`);
    } catch (err) {
      showToast(getErrorMessage(err, "Không thể chuyển đơn sang Đang chuẩn bị. Vui lòng thử lại."));
    } finally {
      setBusyOrderId(null);
    }
  };

  const handleShipOrder = async (
    order: GwSellerOrder,
    override?: { carrier_code: string; service_code: string }
  ) => {
    if (!canSellerShipOrder(order.status, order.tracking_code) || busyOrderId) return;
    setBusyOrderId(order.id);
    try {
      const res = await api<{
        order: GwSellerOrder;
        tracking_code?: string;
        label_url?: string;
        queued?: boolean;
        shipment_job_id?: string;
      }>(`/api/seller/orders/${encodeURIComponent(order.id)}/ship`, {
        method: "POST",
        body: {
          carrier_code: override?.carrier_code ?? carrierCode,
          service_code: override?.service_code ?? serviceCode,
        },
      });
      setShippingOrderId(null);
      if (res.queued) {
        await loadOrders();
        router.refresh();
        showToast(
          `Đơn ${order.order_code} đang chờ tạo vận đơn với đơn vị vận chuyển. Có thể chọn Thử tạo lại ngay.`
        );
      } else {
        // Cancel any in-flight list fetch so a pre-ship response cannot drop this row.
        loadSeqRef.current += 1;
        const updatedOrder = resolveShippedOrderRecord(order, res);
        const basePinned =
          pinnedViewKeyRef.current === currentViewKey ? pinnedShippedRef.current : {};
        const applied = applyShippedOrderInPlace(orders, basePinned, updatedOrder);
        pinnedViewKeyRef.current = currentViewKey;
        pinnedShippedRef.current = applied.pinnedById;
        setOrders(applied.orders);
        setStatusCounts((prev) =>
          adjustStatusCountsOnTransition(prev, order.status, updatedOrder.status)
        );
        setSelectedMetaById((prev) =>
          order.id in prev
            ? {
                ...prev,
                [order.id]: {
                  order_code: updatedOrder.order_code,
                  tracking_code: updatedOrder.tracking_code ?? "",
                  status: updatedOrder.status,
                  shipment_job_status: updatedOrder.shipment_job_status,
                },
              }
            : prev
        );
        setBatchTrackedById((prev) =>
          order.id in prev
            ? {
                ...prev,
                [order.id]: {
                  tracking_code: updatedOrder.tracking_code ?? "",
                  status: updatedOrder.status,
                  shipment_job_status: updatedOrder.shipment_job_status ?? "",
                },
              }
            : prev
        );
        router.refresh();
        showToast(
          updatedOrder.tracking_code
            ? `Đã tạo vận đơn ${updatedOrder.tracking_code} cho đơn ${order.order_code}.`
            : `Đã tạo vận đơn cho đơn ${order.order_code}.`
        );
      }
    } catch (err) {
      showToast(translateSellerShipError(err));
    } finally {
      setBusyOrderId(null);
    }
  };

  const handleConfirmPagePending = async () => {
    const pending = selectConfirmableOrders(orders);
    if (pending.length === 0 || confirmBatchBusy) return;
    setConfirmBatchBusy(true);
    let succeededCount = 0;
    const failedOrderCodes: string[] = [];
    try {
      for (const order of pending) {
        try {
          await api<{ order: GwSellerOrder }>(
            `/api/seller/orders/${encodeURIComponent(order.id)}/confirm`,
            { method: "POST" }
          );
          succeededCount += 1;
        } catch {
          failedOrderCodes.push(order.order_code || order.id.slice(0, 8));
        }
      }
      showToast(formatBulkConfirmToast({ succeededCount, failedOrderCodes }));
      try {
        await loadOrders();
        router.refresh();
      } catch {
        // Reload error is handled inside loadOrders(); keep confirm result toast visible.
      }
    } finally {
      setConfirmBatchBusy(false);
    }
  };

  const handleBatchShip = async () => {
    if (selectedOrderIds.length === 0 || batchShipBusy) return;
    setBatchShipBusy(true);
    try {
      const res = await api<BatchShipOrdersResponse>("/api/seller/orders/batch-ship", {
        method: "POST",
        body: {
          order_ids: selectedOrderIds.slice(0, MAX_BATCH_SHIP_ORDERS),
          carrier_code: batchCarrierCode,
          service_code: batchServiceCode,
        },
      });
      setBatchShipResult(res);
      setBatchTrackedById(() => {
        const next: Record<string, TrackedBatchOrderState> = {};
        for (const row of res.results ?? []) {
          if (row.outcome === "QUEUED" || row.tracking_code) {
            next[row.order_id] = {
              tracking_code: row.tracking_code ?? "",
              status: "",
              shipment_job_status: row.outcome === "QUEUED" ? "QUEUED" : "",
            };
          }
        }
        return next;
      });
      pollCountRef.current = 0;
      offPagePollCursorRef.current = 0;
      await loadOrders();
      router.refresh();
      showToast(
        `Đã tiếp nhận tạo vận đơn cho ${formatInt(res.queued_count)} đơn (${formatInt(res.skipped_count)} bỏ qua).`
      );
    } catch (err) {
      showToast(getErrorMessage(err, "Không thể tạo vận đơn hàng loạt. Vui lòng thử lại."));
    } finally {
      setBatchShipBusy(false);
    }
  };

  const handleLoadPickingList = async () => {
    if (selectedOrderIds.length === 0 || pickingBusy) return;
    setPickingBusy(true);
    try {
      const res = await api<PickingListResponse>("/api/seller/orders/picking-list", {
        method: "POST",
        body: { order_ids: selectedOrderIds.slice(0, MAX_BATCH_SHIP_ORDERS) },
      });
      setPickingList(res);
    } catch (err) {
      showToast(getErrorMessage(err, "Không thể tạo danh sách soạn hàng. Vui lòng thử lại."));
    } finally {
      setPickingBusy(false);
    }
  };

  const handleBatchLabelsPdf = async () => {
    if (pdfBusy) return;
    if (selectedTrackingCodes.length === 0) {
      showToast("Các đơn đã chọn chưa có vận đơn đủ điều kiện in.");
      return;
    }
    setPdfBusy(true);
    try {
      const blob = await apiBlob("/api/shipping/labels/batch", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/pdf",
        },
        body: JSON.stringify({ tracking_codes: selectedTrackingCodes }),
      });
      saveBlob(blob, `phieu-van-don-gop-${selectedTrackingCodes.length}.pdf`);
      showToast(
        `Đã tải phiếu vận đơn gộp PDF cho ${formatInt(selectedTrackingCodes.length)} vận đơn.`
      );
    } catch (err) {
      showToast(getErrorMessage(err, "Không thể tải phiếu vận đơn gộp PDF. Vui lòng thử lại."));
    } finally {
      setPdfBusy(false);
    }
  };

  const handleInvoicesPdf = async () => {
    if (invoicesBusy) return;
    setInvoicesBusy(true);
    try {
      const blob = await apiBlob("/api/seller/orders/invoices", {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/pdf" },
        body: JSON.stringify({ order_ids: invoiceOrderIds }),
      });
      saveBlob(blob, `hoa-don-${invoiceOrderIds.length}-don.pdf`);
      showToast(`Đã tải hóa đơn của ${formatInt(invoiceOrderIds.length)} đơn hàng.`);
    } catch (err) {
      showToast(getErrorMessage(err, "Không thể tải hóa đơn. Vui lòng thử lại."));
    } finally {
      setInvoicesBusy(false);
    }
  };

  const activeFilterCount = countActiveOrderFilters({
    keyword: queryInput,
    carrierCode: carrierFilter,
    paymentMethod: paymentFilter,
    salesChannel: channelFilter,
    dueBeforeDate,
  });

  const hasActiveFilters = filter !== "all" || activeFilterCount > 0;

  const handleResetFilters = () => {
    setFilter("all");
    setQueryInput("");
    setDebouncedQuery("");
    setCarrierFilter("all");
    setPaymentFilter("all");
    setChannelFilter("");
    setDueBeforeDate("");
    setPage(1);
    lastUrlQueryRef.current = "";
    lastUrlStatusRef.current = "all";
    lastUrlChannelRef.current = "";
    syncUrlParams({
      q: "",
      status: "all",
      salesChannel: "",
    });
  };

  const orderTabs: IndexTableTab[] = [
    { key: "all", label: "Tất cả", count: counts.all },
    { key: "CONFIRMED", label: GATEWAY_ORDER_STATUS_LABELS.CONFIRMED, count: counts.CONFIRMED },
    { key: "PREPARING", label: GATEWAY_ORDER_STATUS_LABELS.PREPARING, count: counts.PREPARING },
    { key: "SHIPPING", label: GATEWAY_ORDER_STATUS_LABELS.SHIPPING, count: counts.SHIPPING },
    { key: "DONE", label: "Đã giao / Hoàn tất", count: counts.DONE },
    { key: "PENDING_PAYMENT", label: "Chờ thanh toán", count: counts.PENDING_PAYMENT },
    { key: "CANCELLED", label: "Đã hủy", count: counts.CANCELLED },
    { key: "RETURNS", label: "Trả hàng/Hoàn tiền", count: counts.RETURNS },
  ];

  const confirmablePageOrders = useMemo(() => selectConfirmableOrders(orders), [orders]);
  const bulkConfirmBtn = getBulkConfirmButtonState(orders, confirmBatchBusy);
  const bulkConfirmDialogCopy = buildBulkConfirmDialogCopy(confirmablePageOrders.length, "page");
  const pageButtons = buildPaginationWindow(page, totalPages);
  const drawerOrder = useMemo(
    () => (drawerOrderId ? (orders.find((o) => o.id === drawerOrderId) ?? null) : null),
    [orders, drawerOrderId]
  );

  const hideStaleOrders = shouldHideStaleOrders({
    loading,
    shownViewKey,
    currentViewKey,
  });
  const showEmptyLoadingSkeleton = !uiState && loading && orders.length === 0 && !hideStaleOrders;

  return (
    <div className="space-y-4">
      <PageHeader
        title="Đơn hàng"
        secondaryActions={
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={loading}
            onClick={() => void loadOrders()}
          >
            <RefreshCw className={cn("size-3.5", loading && "animate-spin")} aria-hidden="true" />
            <span>Làm mới</span>
          </Button>
        }
        primaryAction={
          bulkConfirmBtn.visible && !uiState ? (
            <Button
              type="button"
              size="sm"
              disabled={bulkConfirmBtn.disabled || loading}
              onClick={() => {
                if (confirmablePageOrders.length > 0) {
                  setConfirmBatchOpen(true);
                }
              }}
            >
              <Check className="size-4" aria-hidden="true" />
              <span>{bulkConfirmBtn.label}</span>
            </Button>
          ) : null
        }
      />

      {uiState === "loading" || showEmptyLoadingSkeleton ? (
        <Card role="status" aria-label="Đang tải danh sách đơn hàng...">
          <CardContent className="space-y-3 py-5">
            <Skeleton className="h-8 w-full" />
            {Array.from({ length: 5 }).map((_, idx) => (
              <Skeleton key={idx} className="h-12 w-full" />
            ))}
          </CardContent>
        </Card>
      ) : null}

      {uiState === "error" || (!uiState && !loading && errorMsg) ? (
        <ErrorState
          title="Không thể tải danh sách đơn hàng"
          description={errorMsg ?? "Kết nối đến hệ thống xử lý đơn hàng tạm gián đoạn."}
          onRetry={() => void loadOrders()}
        />
      ) : null}

      {uiState === "empty" ? (
        <EmptyState
          icon={ShoppingBag}
          title="Chưa có đơn hàng nào"
          description="Khi khách hàng đặt hàng từ cửa hàng, đơn sẽ xuất hiện tại đây."
          action={
            <Button size="sm" asChild>
              <Link href="/seller/products">Xem sản phẩm</Link>
            </Button>
          }
        />
      ) : null}

      {!uiState && !showEmptyLoadingSkeleton && !errorMsg ? (
        <>
          {/* Batch Ship Result Card */}
          {batchShipResult ? (
            <Card aria-label="Kết quả tạo vận đơn hàng loạt">
              <CardHeader>
                <CardTitle className="tabular-nums">
                  Kết quả lô vận đơn: {formatInt(batchShipResult.queued_count)} đã tiếp nhận ·{" "}
                  {formatInt(batchShipResult.skipped_count)} bỏ qua
                </CardTitle>
                <CardAction>
                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      size="xs"
                      onClick={() => {
                        pollCountRef.current = 0;
                        void pollBatchProgress();
                      }}
                    >
                      Cập nhật tiến độ
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="xs"
                      onClick={() => {
                        setBatchShipResult(null);
                        setBatchTrackedById({});
                      }}
                    >
                      Đóng
                    </Button>
                  </div>
                </CardAction>
              </CardHeader>
              <CardContent className="px-0 pb-0">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Mã đơn</TableHead>
                      <TableHead>Kết quả lô</TableHead>
                      <TableHead>Trạng thái xử lý</TableHead>
                      <TableHead>Chi tiết</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {(batchShipResult.results ?? []).map((item) => {
                      const liveOrder = ordersById.get(item.order_id);
                      const trackedOrder = batchTrackedById[item.order_id];
                      const liveTracking =
                        liveOrder?.tracking_code ||
                        trackedOrder?.tracking_code ||
                        item.tracking_code;
                      const liveJobStatus = (
                        liveOrder?.shipment_job_status ||
                        trackedOrder?.shipment_job_status ||
                        ""
                      ).toUpperCase();
                      const isQueuedOutcome = item.outcome === "QUEUED";

                      let progressLabel = "Bỏ qua";
                      let progressTone: StatusTone = "neutral";
                      if (liveTracking) {
                        progressLabel = `Đã có mã: ${liveTracking}`;
                        progressTone = "success";
                      } else if (liveJobStatus === "FAILED") {
                        progressLabel = "Tạo vận đơn thất bại";
                        progressTone = shipmentJobTone("FAILED");
                      } else if (isQueuedOutcome || liveJobStatus === "QUEUED") {
                        progressLabel = "Đang chờ tạo vận đơn";
                        progressTone = shipmentJobTone("QUEUED");
                      }

                      const detailText = isQueuedOutcome
                        ? liveTracking
                          ? "Đã tạo vận đơn."
                          : liveJobStatus === "FAILED"
                            ? "Tạo vận đơn thất bại. Mở chi tiết đơn để thử lại."
                            : "Đã tiếp nhận yêu cầu tạo vận đơn với đơn vị vận chuyển."
                        : translateBatchShipReasonCode(item.reason_code);

                      return (
                        <TableRow key={item.order_id}>
                          <TableCell>
                            <Link
                              href={`/seller/orders/${item.order_id}`}
                              className="font-semibold text-foreground hover:text-brand hover:underline"
                            >
                              {item.order_code || item.order_id.slice(0, 8)}
                            </Link>
                          </TableCell>
                          <TableCell>
                            <StatusBadge tone={isQueuedOutcome ? "info" : "critical"}>
                              {isQueuedOutcome ? "Đã tiếp nhận" : "Bỏ qua"}
                            </StatusBadge>
                          </TableCell>
                          <TableCell>
                            <StatusBadge tone={progressTone}>{progressLabel}</StatusBadge>
                          </TableCell>
                          <TableCell className="whitespace-normal text-sm text-muted-foreground">
                            {detailText}
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
          ) : null}

          <div ref={tableWrapRef} className="min-w-0">
            <IndexTable
              tabs={orderTabs}
              activeTab={filter}
              onTabChange={(nextKey) => {
                const nextFilter = nextKey as SellerOrderTabKey;
                setFilter(nextFilter);
                setPage(1);
                if (nextFilter !== lastUrlStatusRef.current) {
                  lastUrlStatusRef.current = nextFilter;
                  syncUrlParams({ status: nextFilter });
                }
              }}
              toolbar={
                <div className="flex w-full items-center justify-between gap-2 md:w-auto">
                  <span className="text-xs text-muted-foreground tabular-nums">
                    {loading
                      ? "Đang tải..."
                      : `Hiển thị ${formatInt(startIndex)}–${formatInt(endIndex)} / ${formatInt(total)}`}
                  </span>
                  <Button
                    type="button"
                    variant={filtersOpen ? "secondary" : "outline"}
                    size="sm"
                    aria-expanded={filtersOpen}
                    aria-controls="seller-orders-filters"
                    onClick={() => setFiltersOpen((v) => !v)}
                  >
                    <SlidersHorizontal className="size-4" aria-hidden="true" />
                    <span>{formatOrderFilterButtonLabel(activeFilterCount)}</span>
                  </Button>
                </div>
              }
              selection={
                selectedOrderIds.length > 0
                  ? {
                      count: selectedOrderIds.length,
                      onClear: handleClearSelection,
                      actions: (
                        <>
                          <span className="text-xs text-muted-foreground tabular-nums">
                            ({formatInt(selectedTrackingCodes.length)}/
                            {formatInt(selectedOrderIds.length)} đơn in được vận đơn)
                          </span>
                          <Select
                            value={batchCarrierCode || CARRIER_KEEP_VALUE}
                            onValueChange={(val) => {
                              const nextCarrier = val === CARRIER_KEEP_VALUE ? "" : val;
                              setBatchCarrierCode(nextCarrier);
                              const opt = CARRIER_OPTIONS.find(
                                (c) => c.carrierCode === nextCarrier
                              );
                              setBatchServiceCode(opt?.services[0]?.serviceCode ?? "");
                            }}
                          >
                            <SelectTrigger
                              aria-label="Đơn vị vận chuyển hàng loạt"
                              className="h-8 w-auto min-w-40 bg-card text-xs"
                            >
                              <SelectValue>
                                {batchCarrierCode
                                  ? (CARRIER_OPTIONS.find((c) => c.carrierCode === batchCarrierCode)
                                      ?.carrierLabel ?? batchCarrierCode)
                                  : "Giữ đơn vị vận chuyển theo từng đơn"}
                              </SelectValue>
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value={CARRIER_KEEP_VALUE}>
                                Giữ đơn vị vận chuyển theo từng đơn
                              </SelectItem>
                              {CARRIER_OPTIONS.map((c) => (
                                <SelectItem key={c.carrierCode} value={c.carrierCode}>
                                  {c.carrierLabel}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                          {activeBatchCarrier ? (
                            <Select value={batchServiceCode} onValueChange={setBatchServiceCode}>
                              <SelectTrigger
                                aria-label="Gói dịch vụ vận chuyển hàng loạt"
                                className="h-8 w-auto min-w-36 bg-card text-xs"
                              >
                                <SelectValue>
                                  {activeBatchCarrier.services.find(
                                    (s) => s.serviceCode === batchServiceCode
                                  )?.serviceLabel ?? batchServiceCode}
                                </SelectValue>
                              </SelectTrigger>
                              <SelectContent>
                                {activeBatchCarrier.services.map((s) => (
                                  <SelectItem key={s.serviceCode} value={s.serviceCode}>
                                    {s.serviceLabel}
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          ) : null}
                          <Button
                            type="button"
                            size="xs"
                            disabled={batchShipBusy}
                            onClick={() => void handleBatchShip()}
                          >
                            <Truck className="size-3.5" aria-hidden="true" />
                            <span>
                              {batchShipBusy ? "Đang tạo vận đơn..." : "Tạo vận đơn hàng loạt"}
                            </span>
                          </Button>
                          <Button
                            type="button"
                            variant="outline"
                            size="xs"
                            disabled={pickingBusy}
                            onClick={() => void handleLoadPickingList()}
                          >
                            {pickingBusy ? "Đang tổng hợp..." : "In danh sách soạn hàng"}
                          </Button>
                          <Button
                            type="button"
                            variant="outline"
                            size="xs"
                            disabled={pdfBusy || selectedTrackingCodes.length === 0}
                            onClick={() => void handleBatchLabelsPdf()}
                          >
                            <Printer className="size-3.5" aria-hidden="true" />
                            <span>
                              {pdfBusy
                                ? "Đang xuất PDF..."
                                : `In vận đơn gộp PDF (${formatInt(selectedTrackingCodes.length)})`}
                            </span>
                          </Button>
                          <Button
                            type="button"
                            variant="outline"
                            size="xs"
                            disabled={invoicesBusy || invoiceOrderIds.length === 0}
                            onClick={() => void handleInvoicesPdf()}
                          >
                            <Download className="size-3.5" aria-hidden="true" />
                            <span>
                              {invoicesBusy
                                ? "Đang tải hóa đơn..."
                                : `Tải hóa đơn (${formatInt(invoiceOrderIds.length)})`}
                            </span>
                          </Button>
                        </>
                      ),
                    }
                  : undefined
              }
              footer={
                orders.length > 0 ? (
                  <>
                    <span className="tabular-nums">
                      Trang {formatInt(page)} / {formatInt(totalPages)} · Tổng {formatInt(total)}{" "}
                      đơn
                    </span>
                    <div
                      className="flex flex-wrap items-center gap-1.5"
                      aria-label="Phân trang đơn hàng"
                    >
                      <Button
                        type="button"
                        variant="outline"
                        size="xs"
                        disabled={page <= 1 || loading}
                        onClick={() => setPage((p) => Math.max(1, p - 1))}
                      >
                        Trang trước
                      </Button>
                      {pageButtons.map((pNum, idx) => {
                        const prevNum = pageButtons[idx - 1];
                        const showGap = prevNum != null && pNum - prevNum > 1;
                        return (
                          <React.Fragment key={pNum}>
                            {showGap ? <span className="px-1 text-muted-foreground">…</span> : null}
                            <Button
                              type="button"
                              size="xs"
                              variant={pNum === page ? "default" : "outline"}
                              aria-current={pNum === page ? "page" : undefined}
                              disabled={loading}
                              onClick={() => setPage(pNum)}
                              className="min-w-7 tabular-nums"
                            >
                              {formatInt(pNum)}
                            </Button>
                          </React.Fragment>
                        );
                      })}
                      <Button
                        type="button"
                        variant="outline"
                        size="xs"
                        disabled={page >= totalPages || loading}
                        onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                      >
                        Trang sau
                      </Button>
                    </div>
                  </>
                ) : null
              }
            >
              {/* Search & Filters Bar */}
              {filtersOpen ? (
                <div
                  id="seller-orders-filters"
                  className="flex flex-wrap items-center gap-2 border-b border-border bg-muted/40 px-3 py-2.5 md:px-4"
                >
                  <div className="relative min-w-52 flex-1 sm:max-w-xs">
                    <Search
                      className="pointer-events-none absolute top-2 left-2.5 size-4 text-muted-foreground"
                      aria-hidden="true"
                    />
                    <Input
                      type="search"
                      value={queryInput}
                      onChange={(e) => setQueryInput(e.target.value)}
                      placeholder="Mã đơn, mã vận đơn"
                      aria-label="Tìm kiếm đơn hàng"
                      className="h-8 bg-card pl-8 text-sm"
                    />
                  </div>

                  <Select
                    value={carrierFilter}
                    onValueChange={(val) => {
                      setCarrierFilter(val);
                      setPage(1);
                    }}
                  >
                    <SelectTrigger
                      aria-label="Lọc theo đơn vị vận chuyển"
                      className="h-8 w-full bg-card text-sm sm:w-auto sm:min-w-40"
                    >
                      <SelectValue>
                        {carrierFilter === "all"
                          ? "Mọi đơn vị vận chuyển"
                          : (CARRIER_OPTIONS.find((c) => c.carrierCode === carrierFilter)
                              ?.carrierLabel ?? carrierFilter)}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">Mọi đơn vị vận chuyển</SelectItem>
                      {CARRIER_OPTIONS.map((c) => (
                        <SelectItem key={c.carrierCode} value={c.carrierCode}>
                          {c.carrierLabel}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>

                  <Select
                    value={paymentFilter}
                    onValueChange={(val) => {
                      setPaymentFilter(val as "all" | "COD" | "VIETQR" | "ZALOPAY");
                      setPage(1);
                    }}
                  >
                    <SelectTrigger
                      aria-label="Lọc theo phương thức thanh toán"
                      className="h-8 w-full bg-card text-sm sm:w-auto sm:min-w-44"
                    >
                      <SelectValue>
                        {paymentFilter === "all"
                          ? "Mọi phương thức thanh toán"
                          : paymentFilter === "COD"
                            ? GATEWAY_PAYMENT_METHOD_LABELS.COD
                            : paymentFilter === "VIETQR"
                              ? GATEWAY_PAYMENT_METHOD_LABELS.VIETQR
                              : GATEWAY_PAYMENT_METHOD_LABELS.ZALOPAY}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">Mọi phương thức thanh toán</SelectItem>
                      <SelectItem value="COD">{GATEWAY_PAYMENT_METHOD_LABELS.COD}</SelectItem>
                      <SelectItem value="VIETQR">{GATEWAY_PAYMENT_METHOD_LABELS.VIETQR}</SelectItem>
                      <SelectItem value="ZALOPAY">
                        {GATEWAY_PAYMENT_METHOD_LABELS.ZALOPAY}
                      </SelectItem>
                    </SelectContent>
                  </Select>

                  <Select
                    value={channelFilter || CHANNEL_ALL_VALUE}
                    onValueChange={(val) => {
                      const nextChannel = (
                        val === CHANNEL_ALL_VALUE ? "" : val
                      ) as SalesChannelFilter;
                      setChannelFilter(nextChannel);
                      setPage(1);
                      if (nextChannel !== lastUrlChannelRef.current) {
                        lastUrlChannelRef.current = nextChannel;
                        syncUrlParams({ salesChannel: nextChannel });
                      }
                    }}
                  >
                    <SelectTrigger
                      aria-label="Lọc theo kênh bán"
                      className="h-8 w-full bg-card text-sm sm:w-auto sm:min-w-36"
                    >
                      <SelectValue>
                        {CHANNEL_FILTER_OPTIONS.find(
                          (opt) =>
                            (opt.value || CHANNEL_ALL_VALUE) ===
                            (channelFilter || CHANNEL_ALL_VALUE)
                        )?.label ?? "Mọi kênh bán"}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      {CHANNEL_FILTER_OPTIONS.map((opt) => (
                        <SelectItem
                          key={opt.value || CHANNEL_ALL_VALUE}
                          value={opt.value || CHANNEL_ALL_VALUE}
                        >
                          {opt.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>

                  <label className="inline-flex w-full items-center gap-1.5 text-xs text-muted-foreground sm:w-auto">
                    <span className="shrink-0">Hạn xử lý trước:</span>
                    <Input
                      type="date"
                      value={dueBeforeDate}
                      onChange={(e) => {
                        setDueBeforeDate(e.target.value);
                        setPage(1);
                      }}
                      aria-label="Lọc theo hạn xử lý trước ngày"
                      className="h-8 flex-1 bg-card text-sm tabular-nums sm:w-auto"
                    />
                  </label>

                  {hasActiveFilters ? (
                    <Button type="button" variant="ghost" size="xs" onClick={handleResetFilters}>
                      <X className="size-3.5" aria-hidden="true" />
                      <span>Xóa bộ lọc</span>
                    </Button>
                  ) : null}
                </div>
              ) : null}

              {filter === "RETURNS" ? (
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-muted/30 px-3 py-2.5 text-sm md:px-4">
                  <span className="text-muted-foreground">
                    Xử lý phản hồi, nhận hàng trả và khiếu nại tại mục Trả hàng/Hoàn tiền.
                  </span>
                  <Link
                    href="/seller/returns"
                    className="inline-flex items-center gap-1 font-medium text-brand hover:underline"
                  >
                    <span>Xem yêu cầu trả hàng/hoàn tiền</span>
                    <ExternalLink className="size-3.5" aria-hidden="true" />
                  </Link>
                </div>
              ) : null}

              {hideStaleOrders ? (
                <div
                  role="status"
                  aria-live="polite"
                  aria-busy="true"
                  aria-label="Đang tải danh sách đơn hàng..."
                  className="min-w-0"
                >
                  <span className="sr-only">Đang tải danh sách đơn hàng...</span>
                  {/* Desktop Table Skeleton */}
                  <div className="hidden md:block">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead className="w-10" />
                          <TableHead>Đơn hàng</TableHead>
                          <TableHead>Người nhận</TableHead>
                          <TableHead>Sản phẩm &amp; vận chuyển</TableHead>
                          <TableHead className="text-right">Thực nhận</TableHead>
                          <TableHead>Trạng thái</TableHead>
                          <TableHead className="text-right">Thao tác</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {Array.from({ length: 5 }).map((_, idx) => (
                          <TableRow key={idx}>
                            <TableCell>
                              <Skeleton className="size-4 rounded" />
                            </TableCell>
                            <TableCell>
                              <div className="space-y-1.5">
                                <Skeleton className="h-4 w-32" />
                                <Skeleton className="h-3 w-24" />
                              </div>
                            </TableCell>
                            <TableCell>
                              <div className="space-y-1.5">
                                <Skeleton className="h-4 w-24" />
                                <Skeleton className="h-3 w-16" />
                              </div>
                            </TableCell>
                            <TableCell>
                              <div className="space-y-1.5">
                                <Skeleton className="h-4 w-44" />
                                <Skeleton className="h-3 w-32" />
                              </div>
                            </TableCell>
                            <TableCell className="text-right">
                              <div className="ml-auto space-y-1.5">
                                <Skeleton className="ml-auto h-4 w-20" />
                                <Skeleton className="ml-auto h-3 w-24" />
                              </div>
                            </TableCell>
                            <TableCell>
                              <Skeleton className="h-5 w-24 rounded-full" />
                            </TableCell>
                            <TableCell className="text-right">
                              <Skeleton className="ml-auto h-7 w-20 rounded-md" />
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>

                  {/* Mobile Card List Skeleton (< 768px) */}
                  <div className="divide-y divide-border md:hidden">
                    {Array.from({ length: 4 }).map((_, idx) => (
                      <div key={idx} className="space-y-2.5 px-4 py-3.5">
                        <div className="flex items-center justify-between gap-2">
                          <Skeleton className="h-4 w-36" />
                          <Skeleton className="h-5 w-24 rounded-full" />
                        </div>
                        <Skeleton className="h-3.5 w-28" />
                        <Skeleton className="h-3.5 w-full max-w-64" />
                        <div className="flex items-center gap-2 pt-1">
                          <Skeleton className="h-9 w-28 rounded-md" />
                          <Skeleton className="h-9 w-20 rounded-md" />
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              ) : orders.length === 0 ? (
                <div className="px-6 py-12 text-center">
                  <p className="text-sm text-muted-foreground">
                    {counts.all === 0
                      ? "Cửa hàng chưa phát sinh đơn hàng nào."
                      : "Không có đơn hàng nào khớp bộ lọc hiện tại."}
                  </p>
                  {hasActiveFilters ? (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="mt-3"
                      onClick={handleResetFilters}
                    >
                      Xóa bộ lọc
                    </Button>
                  ) : null}
                </div>
              ) : (
                <>
                  {/* Desktop Table */}
                  <div className="hidden md:block">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead className="w-10">
                            <Checkbox
                              checked={allPageSelected}
                              onCheckedChange={() => handleToggleSelectPage()}
                              aria-label="Chọn tất cả đơn hàng trên trang này"
                            />
                          </TableHead>
                          <TableHead>Đơn hàng</TableHead>
                          <TableHead>Người nhận</TableHead>
                          <TableHead>Sản phẩm &amp; vận chuyển</TableHead>
                          <TableHead className="text-right">Thực nhận</TableHead>
                          <TableHead>Trạng thái</TableHead>
                          <TableHead className="sticky right-0 z-10 border-l border-border bg-card text-right">
                            Thao tác
                          </TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {orders.map((o) => {
                          const meta = getSellerOrderStatusMeta(
                            o.status,
                            o.shipment_job_status,
                            o.tracking_code
                          );
                          const tone = resolveSellerOrderTone(
                            o.status,
                            o.shipment_job_status,
                            o.tracking_code
                          );
                          const netVnd = computeSellerNetReceivable(o);
                          const isBusy = busyOrderId === o.id;
                          const canConfirm = canSellerConfirmOrder(o.status, o.shipment_job_status);
                          const jobStatus = (o.shipment_job_status ?? "").trim().toUpperCase();
                          const isQueuedOrFailed =
                            !o.tracking_code && (jobStatus === "QUEUED" || jobStatus === "FAILED");
                          const canShip = canSellerShipOrder(o.status, o.tracking_code);
                          const showShipDrawer = shippingOrderId === o.id;
                          const isSelected = selectedSet.has(o.id);
                          const firstPid = o.items?.[0]?.product_id;
                          const thumb = firstPid ? productImages[firstPid] : undefined;
                          const channel = normalizeSalesChannel(o.sales_channel);
                          const channelBadge = getSalesChannelMeta(channel);
                          const labelHref = canPrintShippingLabel(o.status, o.tracking_code)
                            ? buildShippingLabelHref(o.tracking_code)
                            : null;
                          const subText = `${formatPaymentMethodVi(o.payment_method)}${
                            o.carrier_code ? ` · ${formatCarrierLabel(o.carrier_code)}` : ""
                          }${o.tracking_code ? ` · ${o.tracking_code}` : ""}`;

                          return (
                            <React.Fragment key={o.id}>
                              <TableRow
                                data-state={isSelected ? "selected" : undefined}
                                className="group cursor-pointer"
                                onClick={() => setDrawerOrderId(o.id)}
                              >
                                <TableCell onClick={(e) => e.stopPropagation()}>
                                  <Checkbox
                                    checked={isSelected}
                                    onCheckedChange={() => handleToggleSelectOrder(o)}
                                    aria-label={`Chọn đơn ${o.order_code}`}
                                  />
                                </TableCell>
                                <TableCell>
                                  <div className="flex items-center gap-2.5">
                                    {thumb ? (
                                      <img
                                        src={thumb}
                                        alt=""
                                        className="hidden size-9 shrink-0 rounded-md border border-border bg-muted object-cover xl:block"
                                      />
                                    ) : null}
                                    <div className="min-w-0">
                                      <button
                                        type="button"
                                        className="block font-semibold text-foreground hover:text-brand hover:underline"
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          setDrawerOrderId(o.id);
                                        }}
                                      >
                                        {o.order_code}
                                      </button>
                                      <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground tabular-nums">
                                        {o.created_at ? (
                                          <span>{formatDateTimeVi(o.created_at)}</span>
                                        ) : null}
                                        <Badge
                                          variant={channel === "STOREFRONT" ? "info" : "secondary"}
                                          className="rounded-md px-1.5 py-0 text-xs"
                                        >
                                          {channelBadge.shortLabel}
                                        </Badge>
                                      </div>
                                    </div>
                                  </div>
                                </TableCell>
                                <TableCell className="max-w-32">
                                  <div className="truncate font-medium text-foreground">
                                    {o.shipping_address?.recipient_name || "Khách hàng"}
                                  </div>
                                  <div className="truncate text-xs text-muted-foreground">
                                    {o.shipping_address?.province_name || "—"}
                                  </div>
                                </TableCell>
                                <TableCell className="max-w-52 xl:max-w-60">
                                  <div
                                    className="truncate text-foreground"
                                    title={summarizeOrderItems(o.items)}
                                  >
                                    {summarizeOrderItems(o.items)}
                                  </div>
                                  <div
                                    className="truncate text-xs text-muted-foreground"
                                    title={subText}
                                  >
                                    {subText}
                                  </div>
                                </TableCell>
                                <TableCell className="text-right tabular-nums">
                                  <Money vnd={netVnd} />
                                  <div className="text-xs text-muted-foreground">
                                    Tiền hàng: {formatVnd(o.subtotal_vnd)}
                                  </div>
                                </TableCell>
                                <TableCell className="pr-4 whitespace-nowrap">
                                  <div className="flex flex-col items-start gap-1">
                                    <StatusBadge tone={tone}>{meta.label}</StatusBadge>
                                    <SellerDeadline order={o} />
                                  </div>
                                </TableCell>
                                <TableCell
                                  className="sticky right-0 z-10 border-l border-border bg-card text-right group-hover:bg-[color-mix(in_oklab,var(--ui-accent)_55%,var(--ui-card))] group-data-[state=selected]:bg-[color-mix(in_oklab,var(--ui-accent)_70%,var(--ui-card))]"
                                  onClick={(e) => e.stopPropagation()}
                                >
                                  <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                                    {canConfirm ? (
                                      <Button
                                        type="button"
                                        variant={canShip ? "outline" : "default"}
                                        size="xs"
                                        disabled={isBusy}
                                        onClick={() => void handleConfirmOrder(o)}
                                      >
                                        {isBusy ? "Đang cập nhật..." : "Chuẩn bị hàng"}
                                      </Button>
                                    ) : null}
                                    {canShip ? (
                                      <Button
                                        type="button"
                                        size="xs"
                                        variant={showShipDrawer ? "secondary" : "default"}
                                        disabled={isBusy}
                                        onClick={() => handleToggleShipDrawer(o)}
                                      >
                                        {showShipDrawer
                                          ? "Đóng"
                                          : isQueuedOrFailed
                                            ? "Thử tạo lại ngay"
                                            : "Tạo vận đơn"}
                                      </Button>
                                    ) : null}
                                    {labelHref ? (
                                      <Button variant="outline" size="xs" asChild>
                                        <a
                                          href={labelHref}
                                          target="_blank"
                                          rel="noopener noreferrer"
                                          title="Mở phiếu vận đơn trong thẻ mới"
                                        >
                                          In vận đơn
                                        </a>
                                      </Button>
                                    ) : null}
                                    <Button variant="outline" size="xs" asChild>
                                      <Link href={`/seller/orders/${o.id}`}>Chi tiết</Link>
                                    </Button>
                                  </div>
                                </TableCell>
                              </TableRow>
                              {showShipDrawer ? (
                                <TableRow className="bg-muted/50 hover:bg-muted/50">
                                  <TableCell colSpan={7} className="py-3">
                                    <div className="flex flex-wrap items-center justify-between gap-3">
                                      <span className="text-sm text-muted-foreground">
                                        Tạo vận đơn cho đơn{" "}
                                        <strong className="text-foreground">{o.order_code}</strong>
                                        {carrierOptions.length === 1 ? (
                                          <span className="block text-xs">
                                            Khách đã chọn đơn vị vận chuyển này khi đặt hàng.
                                          </span>
                                        ) : null}
                                      </span>
                                      <div className="flex flex-wrap items-center gap-2">
                                        <Select
                                          value={carrierCode}
                                          disabled={carrierOptions.length === 1}
                                          onValueChange={handleCarrierChange}
                                        >
                                          <SelectTrigger
                                            aria-label="Chọn đơn vị vận chuyển"
                                            className="h-8 w-auto min-w-40 bg-card text-xs"
                                          >
                                            <SelectValue>
                                              {activeCarrierOption.carrierLabel}
                                            </SelectValue>
                                          </SelectTrigger>
                                          <SelectContent>
                                            {carrierOptions.map((c) => (
                                              <SelectItem key={c.carrierCode} value={c.carrierCode}>
                                                {c.carrierLabel}
                                              </SelectItem>
                                            ))}
                                          </SelectContent>
                                        </Select>
                                        <Select
                                          value={serviceCode}
                                          disabled={activeCarrierOption.services.length === 1}
                                          onValueChange={setServiceCode}
                                        >
                                          <SelectTrigger
                                            aria-label="Chọn gói dịch vụ vận chuyển"
                                            className="h-8 w-auto min-w-40 bg-card text-xs"
                                          >
                                            <SelectValue>
                                              {activeCarrierOption.services.find(
                                                (s) => s.serviceCode === serviceCode
                                              )?.serviceLabel ?? serviceCode}
                                            </SelectValue>
                                          </SelectTrigger>
                                          <SelectContent>
                                            {activeCarrierOption.services.map((s) => (
                                              <SelectItem key={s.serviceCode} value={s.serviceCode}>
                                                {s.serviceLabel}
                                              </SelectItem>
                                            ))}
                                          </SelectContent>
                                        </Select>
                                        <Button
                                          type="button"
                                          size="xs"
                                          disabled={isBusy}
                                          onClick={() => void handleShipOrder(o)}
                                        >
                                          {isBusy ? "Đang tạo..." : "Xác nhận tạo vận đơn"}
                                        </Button>
                                      </div>
                                    </div>
                                  </TableCell>
                                </TableRow>
                              ) : null}
                            </React.Fragment>
                          );
                        })}
                      </TableBody>
                    </Table>
                  </div>

                  {/* Mobile Card List (< 768px) */}
                  <div className="md:hidden">
                    <div className="flex items-center gap-2 border-b border-border bg-muted/30 px-4 py-2.5">
                      <Checkbox
                        id="mobile-select-all-orders"
                        checked={allPageSelected}
                        onCheckedChange={() => handleToggleSelectPage()}
                      />
                      <label
                        htmlFor="mobile-select-all-orders"
                        className="cursor-pointer text-sm font-medium text-foreground"
                      >
                        Chọn tất cả trang này ({formatInt(orders.length)})
                      </label>
                    </div>

                    {orders.map((o) => {
                      const meta = getSellerOrderStatusMeta(
                        o.status,
                        o.shipment_job_status,
                        o.tracking_code
                      );
                      const tone = resolveSellerOrderTone(
                        o.status,
                        o.shipment_job_status,
                        o.tracking_code
                      );
                      const isBusy = busyOrderId === o.id;
                      const canConfirm = canSellerConfirmOrder(o.status, o.shipment_job_status);
                      const jobStatus = (o.shipment_job_status ?? "").trim().toUpperCase();
                      const isQueuedOrFailed =
                        !o.tracking_code && (jobStatus === "QUEUED" || jobStatus === "FAILED");
                      const canShip = canSellerShipOrder(o.status, o.tracking_code);
                      const showShipDrawer = shippingOrderId === o.id;
                      const isSelected = selectedSet.has(o.id);
                      const labelHref = canPrintShippingLabel(o.status, o.tracking_code)
                        ? buildShippingLabelHref(o.tracking_code)
                        : null;
                      const recipientMeta = formatSellerMobileCardMeta([
                        o.shipping_address?.recipient_name || "Khách hàng",
                        o.shipping_address?.province_name,
                      ]);

                      return (
                        <div key={o.id} className="border-b border-border last:border-b-0">
                          <div className="flex min-h-14 items-start gap-3 px-4 pt-3 pb-2 transition-colors hover:bg-accent/55">
                            <div
                              className="shrink-0 pt-0.5"
                              onClick={(e) => e.stopPropagation()}
                              onKeyDown={(e) => e.stopPropagation()}
                            >
                              <Checkbox
                                checked={isSelected}
                                onCheckedChange={() => handleToggleSelectOrder(o)}
                                aria-label={`Chọn đơn ${o.order_code}`}
                              />
                            </div>
                            <button
                              type="button"
                              onClick={() => setDrawerOrderId(o.id)}
                              className="min-w-0 flex-1 space-y-1 text-left"
                            >
                              <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
                                <span className="shrink-0 text-sm font-semibold whitespace-nowrap text-foreground tabular-nums">
                                  {o.order_code}
                                </span>
                                <StatusBadge tone={tone}>{meta.label}</StatusBadge>
                                <SellerDeadline order={o} />
                              </div>
                              <div className="flex flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground">
                                <span>Thực nhận:</span>
                                <Money vnd={computeSellerNetReceivable(o)} size="sm" />
                              </div>
                              {recipientMeta ? (
                                <div className="text-xs text-muted-foreground">{recipientMeta}</div>
                              ) : null}
                            </button>
                          </div>
                          <div className="space-y-2 px-4 pb-3 pl-11">
                            <p className="line-clamp-2 text-xs text-muted-foreground">
                              {summarizeOrderItems(o.items)}
                              {o.tracking_code ? ` · ${o.tracking_code}` : ""}
                            </p>
                            <div className="flex flex-wrap items-center gap-2">
                              {canConfirm ? (
                                <Button
                                  type="button"
                                  variant={canShip ? "outline" : "default"}
                                  size="xs"
                                  className="min-h-10"
                                  disabled={isBusy}
                                  onClick={() => void handleConfirmOrder(o)}
                                >
                                  {isBusy ? "Đang cập nhật..." : "Chuẩn bị hàng"}
                                </Button>
                              ) : null}
                              {canShip ? (
                                <Button
                                  type="button"
                                  size="xs"
                                  className="min-h-10"
                                  variant={showShipDrawer ? "secondary" : "default"}
                                  disabled={isBusy}
                                  onClick={() => handleToggleShipDrawer(o)}
                                >
                                  {showShipDrawer
                                    ? "Đóng"
                                    : isQueuedOrFailed
                                      ? "Thử tạo lại ngay"
                                      : "Tạo vận đơn"}
                                </Button>
                              ) : null}
                              {labelHref ? (
                                <Button variant="outline" size="xs" className="min-h-10" asChild>
                                  <a href={labelHref} target="_blank" rel="noopener noreferrer">
                                    In vận đơn
                                  </a>
                                </Button>
                              ) : null}
                              <Button variant="outline" size="xs" className="min-h-10" asChild>
                                <Link href={`/seller/orders/${o.id}`}>Chi tiết</Link>
                              </Button>
                            </div>

                            {showShipDrawer ? (
                              <div className="space-y-2 rounded-lg border border-border bg-muted/50 p-3">
                                {carrierOptions.length === 1 ? (
                                  <p className="text-xs text-muted-foreground">
                                    Khách đã chọn đơn vị vận chuyển này khi đặt hàng.
                                  </p>
                                ) : null}
                                <Select
                                  value={carrierCode}
                                  disabled={carrierOptions.length === 1}
                                  onValueChange={handleCarrierChange}
                                >
                                  <SelectTrigger className="w-full bg-card">
                                    <SelectValue>{activeCarrierOption.carrierLabel}</SelectValue>
                                  </SelectTrigger>
                                  <SelectContent>
                                    {carrierOptions.map((c) => (
                                      <SelectItem key={c.carrierCode} value={c.carrierCode}>
                                        {c.carrierLabel}
                                      </SelectItem>
                                    ))}
                                  </SelectContent>
                                </Select>
                                <Select
                                  value={serviceCode}
                                  disabled={activeCarrierOption.services.length === 1}
                                  onValueChange={setServiceCode}
                                >
                                  <SelectTrigger className="w-full bg-card">
                                    <SelectValue>
                                      {activeCarrierOption.services.find(
                                        (s) => s.serviceCode === serviceCode
                                      )?.serviceLabel ?? serviceCode}
                                    </SelectValue>
                                  </SelectTrigger>
                                  <SelectContent>
                                    {activeCarrierOption.services.map((s) => (
                                      <SelectItem key={s.serviceCode} value={s.serviceCode}>
                                        {s.serviceLabel}
                                      </SelectItem>
                                    ))}
                                  </SelectContent>
                                </Select>
                                <Button
                                  type="button"
                                  size="sm"
                                  className="min-h-10 w-full"
                                  disabled={isBusy}
                                  onClick={() => void handleShipOrder(o)}
                                >
                                  {isBusy ? "Đang tạo..." : "Xác nhận tạo vận đơn"}
                                </Button>
                              </div>
                            ) : null}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </>
              )}
            </IndexTable>
          </div>
        </>
      ) : null}

      <AlertDialog open={confirmBatchOpen} onOpenChange={setConfirmBatchOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{bulkConfirmDialogCopy.title}</AlertDialogTitle>
            <AlertDialogDescription>{bulkConfirmDialogCopy.description}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{bulkConfirmDialogCopy.cancelLabel}</AlertDialogCancel>
            <AlertDialogAction onClick={() => void handleConfirmPagePending()}>
              {bulkConfirmDialogCopy.confirmLabel}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <SellerOrderQuickDrawer
        order={drawerOrder}
        actionBusy={drawerOrder ? busyOrderId === drawerOrder.id : false}
        onClose={() => setDrawerOrderId(null)}
        onAction={(order) => {
          const action = getNextBackendOrderAction(
            order.status,
            order.tracking_code,
            order.shipment_job_status
          );
          if (action?.kind === "confirm") {
            void handleConfirmOrder(order);
          } else if (action?.kind === "ship") {
            const defaults = resolveOrderShippingDefaults(order);
            void handleShipOrder(order, {
              carrier_code: defaults.carrierCode,
              service_code: defaults.serviceCode,
            });
          }
        }}
      />

      {/* Picking List Sheet */}
      <Sheet open={Boolean(pickingList)} onOpenChange={(open) => !open && setPickingList(null)}>
        <SheetContent side="right" className="w-full gap-0 p-0 sm:max-w-lg">
          <SheetHeader className="border-b border-border px-5 py-4 pr-12">
            <SheetTitle>Danh sách soạn hàng theo SKU</SheetTitle>
            {pickingList ? (
              <SheetDescription className="tabular-nums">
                {formatInt(pickingList.order_count)} đơn hàng · Tổng{" "}
                {formatInt(pickingList.total_units)} sản phẩm
              </SheetDescription>
            ) : null}
          </SheetHeader>
          <div className="flex-1 overflow-y-auto px-5 py-4">
            {pickingList && pickingList.items.length === 0 ? (
              <p className="py-8 text-center text-sm text-muted-foreground">
                Không có sản phẩm nào trong các đơn đã chọn.
              </p>
            ) : pickingList ? (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Sản phẩm &amp; biến thể</TableHead>
                    <TableHead className="text-right">Tổng số lượng</TableHead>
                    <TableHead className="text-right">Số đơn</TableHead>
                    <TableHead>Mã đơn</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {pickingList.items.map((item) => (
                    <TableRow key={item.sku_id}>
                      <TableCell className="whitespace-normal">
                        <div className="font-medium text-foreground">{item.product_name}</div>
                        <div className="text-xs text-muted-foreground">{item.sku_name}</div>
                      </TableCell>
                      <TableCell className="text-right font-semibold tabular-nums">
                        {formatInt(item.total_quantity)}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        {formatInt(item.order_count)}
                      </TableCell>
                      <TableCell className="break-words whitespace-normal text-xs text-muted-foreground">
                        {(item.order_codes ?? []).join(", ") || "—"}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            ) : null}
          </div>
          <SheetFooter className="flex-row justify-end gap-2 border-t border-border px-5 py-3.5">
            <Button type="button" variant="outline" size="sm" onClick={() => setPickingList(null)}>
              Đóng
            </Button>
            <Button type="button" size="sm" onClick={() => window.print()}>
              <Printer className="size-3.5" aria-hidden="true" />
              <span>In danh sách</span>
            </Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>
    </div>
  );
}
