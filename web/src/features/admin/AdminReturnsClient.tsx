"use client";

import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Flag,
  Info,
  MessageSquare,
  PackageCheck,
  RefreshCw,
  Search,
  ShieldAlert,
} from "lucide-react";
import {
  EmptyState,
  ErrorState,
  IndexTable,
  MetricStrip,
  Money,
  PageHeader,
  StatusBadge,
  Timeline,
} from "@/components/app";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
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
import { Textarea } from "@/components/ui/textarea";
import { api, ApiError, getErrorMessage } from "@/lib/api";
import { roleHasCapability } from "@/lib/admin-rbac";
import { formatDateTimeVi, formatInt, formatVnd } from "@/lib/format";
import type {
  GatewayReturnRequest,
  GatewayUser,
  PaginatedResponse,
  ReturnFeeBearer,
} from "@/lib/gateway-types";
import { cn } from "@/lib/utils";
import {
  buildShippingLabelHref,
  getTimelineEventTitle,
  isAddressUpdatedTimelineNote,
  localizeTimelineNote,
  parseSafeEvidenceUrl,
} from "@/features/account/orderMeta";
import { EMPTY_DASH, dropSearchParam, formatShortTimeDateVi } from "./adminMeta";
import type { GwAdminOrder } from "./adminApiTypes";
import { AdminStateGate, AdminSuspenseFallback } from "./AdminStateGate";
import { useAdminContext } from "./AdminShell";
import { getAdminOrderStatusMeta, getAdminReturnStatusMeta } from "./types";
import {
  buildAdminExchangeSkuOptions,
  canAdminResolveReturn,
  formatAdminBuyerDisplay,
  formatAdminExchangeSkuDisplay,
  getAdminReturnAmountDisplay,
  getAdminReturnCopy,
  getAdminReturnResolveToast,
  getReturnTypeLabelVi,
  getReturnFeeBearerLabelVi,
  isAdminExchangeReturn,
  isCaseConversationReadable,
  normalizeDisputeOrderItems,
  parsePrivateEvidenceKey,
  validateReturnResolveInput,
  type AdminCaseChatMessage,
  type AdminCaseConversationResponse,
  type AdminReturnDecision,
  type AdminReturnRequest,
  type AdminSkuSourceProduct,
} from "./AdminReturnsHelpers";
import { useAdminShopNames } from "./useAdminShopNames";
import {
  AdminDetailField,
  AdminDetailGrid,
  AdminKbdHint,
  AdminPaginationBar,
  hasOpenRadixDialog,
  isEditableTarget,
} from "./ops/AdminOpsPrimitives";
import { adminReturnStatusTone } from "./ops/adminTones";

type ReturnFilterTab =
  | ""
  | "ESCALATED"
  | "EVIDENCE_REQUESTED"
  | "PENDING"
  | "AWAITING_SHIPMENT"
  | "RECEIVED"
  | "REFUNDING"
  | "REFUNDED"
  | "EXCHANGED"
  | "CLOSED";

const PAGE_SIZE = 20;

const DECISION_OPTIONS: Array<{
  value: AdminReturnDecision;
  title: string;
  hint: string;
}> = [
  {
    value: "REFUND",
    title: "Hoàn tiền ngay",
    hint: "Tạo lệnh hoàn tiền trực tiếp, không yêu cầu gửi trả hàng.",
  },
  {
    value: "RETURN_AND_REFUND",
    title: "Trả hàng và hoàn tiền",
    hint: "Tạo vận đơn hoàn về cửa hàng, hoàn tiền sau khi nhận hàng.",
  },
  {
    value: "EXCHANGE",
    title: "Đổi hàng",
    hint: "Tạo đơn thay thế 0₫ cùng cửa hàng (giữ tồn kho phân loại đổi), không hoàn tiền.",
  },
  {
    value: "REQUEST_EVIDENCE",
    title: "Yêu cầu bổ sung bằng chứng",
    hint: "Gia hạn 3 ngày để khách hàng gửi thêm chứng từ xác minh.",
  },
  {
    value: "REJECT",
    title: "Từ chối khiếu nại",
    hint: "Đóng khiếu nại và chuyển đơn về trạng thái Hoàn tất.",
  },
];

interface CaseConversationState {
  loading: boolean;
  loadingMore: boolean;
  loaded: boolean;
  error: string | null;
  conversationId: string;
  items: AdminCaseChatMessage[];
  nextPageToken: string;
  hasMore: boolean;
}

function getSafeChatImageHref(raw: string | undefined): string | null {
  const trimmed = (raw ?? "").trim();
  if (!trimmed) return null;
  if (trimmed.startsWith("/media/") && !trimmed.includes("..") && !/[\s\\]/.test(trimmed)) {
    return trimmed;
  }
  return parseSafeEvidenceUrl(trimmed)?.href ?? null;
}

function getChatSenderLabel(msg: AdminCaseChatMessage): string {
  const role = (msg.sender_role ?? "").trim().toLowerCase();
  if (role === "support") return "Nhân viên hỗ trợ NexusMart";
  if (role === "seller") return msg.is_auto_reply ? "Cửa hàng (Tự động)" : "Cửa hàng";
  if (role === "buyer") return "Khách hàng";
  return "Hệ thống";
}

const FEE_BEARER_OPTIONS: Array<{ value: ReturnFeeBearer; label: string }> = [
  { value: "SELLER", label: "Cửa hàng chịu phí hoàn hàng" },
  { value: "BUYER", label: "Khách hàng chịu phí hoàn hàng" },
  { value: "PLATFORM", label: "Nền tảng hỗ trợ phí hoàn hàng" },
];

export interface AdminReturnsClientProps {
  initialItems: GatewayReturnRequest[];
  initialTotal: number;
  initialEscalatedCount: number;
  initialEvidenceCount: number;
  loadError: string | null;
}

function ReturnsWorkspace({
  initialItems,
  initialTotal,
  initialEscalatedCount,
  initialEvidenceCount,
  loadError: initialLoadError,
  initialQuery,
  initialSelected,
}: AdminReturnsClientProps & {
  initialQuery: string;
  initialSelected: string | null;
}) {
  const router = useRouter();
  const { user, showToast } = useAdminContext();

  const canResolve = roleHasCapability(user.role, "returns.resolve");
  const canOpenRefunds = roleHasCapability(user.role, "refunds.read");
  const canReadOrders = roleHasCapability(user.role, "orders.read");
  const canReadProducts = roleHasCapability(user.role, "products.read");
  const canReadShops = roleHasCapability(user.role, "shops.read");
  const canReadUsers = roleHasCapability(user.role, "users.read");

  const [items, setItems] = useState<AdminReturnRequest[]>(initialItems);
  const [total, setTotal] = useState(initialTotal);
  const [escalatedCount, setEscalatedCount] = useState(initialEscalatedCount);
  const [evidenceCount, setEvidenceCount] = useState(initialEvidenceCount);
  const [statusTab, setStatusTab] = useState<ReturnFilterTab>("");
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(initialLoadError);

  const [query, setQuery] = useState(initialQuery);
  const [selectedId, setSelectedId] = useState<string | null>(initialSelected);
  const [detailById, setDetailById] = useState<Record<string, AdminReturnRequest>>({});
  const [loadingDetailId, setLoadingDetailId] = useState<string | null>(null);
  const [orderById, setOrderById] = useState<Record<string, GwAdminOrder>>({});
  const [loadingOrderId, setLoadingOrderId] = useState<string | null>(null);
  const [orderErrorById, setOrderErrorById] = useState<Record<string, string>>({});
  const [productById, setProductById] = useState<Record<string, AdminSkuSourceProduct>>({});
  const productCacheRef = useRef<Record<string, AdminSkuSourceProduct>>({});
  const productFetchedRef = useRef<Set<string>>(new Set());
  const [loadingExchangeSku, setLoadingExchangeSku] = useState(false);
  const [buyerById, setBuyerById] = useState<
    Record<string, Pick<GatewayUser, "id" | "full_name" | "email">>
  >({});
  const buyerLookedUpRef = useRef<Set<string>>(new Set());
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [inspectorTab, setInspectorTab] = useState<"detail" | "conversation">("detail");
  const [conversationById, setConversationById] = useState<Record<string, CaseConversationState>>(
    {}
  );

  const [decision, setDecision] = useState<AdminReturnDecision>("REFUND");
  const [exchangeSkuId, setExchangeSkuId] = useState("");
  const [exchangeOutOfStock, setExchangeOutOfStock] = useState(false);
  const [feeBearer, setFeeBearer] = useState<ReturnFeeBearer>("SELLER");
  const [note, setNote] = useState("");
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const listAbortRef = useRef<AbortController | null>(null);
  const detailAbortRef = useRef<AbortController | null>(null);
  const orderAbortRef = useRef<AbortController | null>(null);
  const conversationAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      listAbortRef.current?.abort();
      detailAbortRef.current?.abort();
      orderAbortRef.current?.abort();
      conversationAbortRef.current?.abort();
    };
  }, []);

  const loadList = useCallback(async (nextStatus: ReturnFilterTab, nextPage: number) => {
    listAbortRef.current?.abort();
    const controller = new AbortController();
    listAbortRef.current = controller;

    setLoading(true);
    setLoadError(null);
    try {
      const qs = new URLSearchParams({
        page: String(nextPage),
        page_size: String(PAGE_SIZE),
      });
      if (nextStatus) qs.set("status", nextStatus);
      const res = await api<PaginatedResponse<GatewayReturnRequest>>(
        `/api/admin/returns?${qs.toString()}`,
        { signal: controller.signal }
      );
      if (controller.signal.aborted) return;
      const list = Array.isArray(res.items) ? res.items : [];
      setItems(list);
      setTotal(res.total ?? list.length);
      if (nextStatus === "ESCALATED") setEscalatedCount(res.total ?? list.length);
      if (nextStatus === "EVIDENCE_REQUESTED") setEvidenceCount(res.total ?? list.length);
      setSelectedId((prev) => (prev && list.some((r) => r.id === prev) ? prev : null));
    } catch (err) {
      if (controller.signal.aborted) return;
      setLoadError(
        getErrorMessage(
          err,
          "Không thể tải danh sách khiếu nại và trả hàng/hoàn tiền. Vui lòng thử lại."
        )
      );
    } finally {
      if (!controller.signal.aborted) {
        setLoading(false);
      }
    }
  }, []);

  const fetchDetail = useCallback(async (returnId: string) => {
    detailAbortRef.current?.abort();
    const controller = new AbortController();
    detailAbortRef.current = controller;

    setLoadingDetailId(returnId);
    try {
      const res = await api<{ return_request: GatewayReturnRequest }>(
        `/api/admin/returns/${encodeURIComponent(returnId)}`,
        { signal: controller.signal }
      );
      if (controller.signal.aborted || !res?.return_request) return;
      setDetailById((prev) => ({ ...prev, [returnId]: res.return_request }));
      setItems((prev) =>
        prev.map((it) => (it.id === returnId ? { ...it, ...res.return_request } : it))
      );
    } catch {
      // Keep list-level snapshot if detail refresh fails.
    } finally {
      if (!controller.signal.aborted) {
        setLoadingDetailId((cur) => (cur === returnId ? null : cur));
      }
    }
  }, []);

  const fetchOrderDetail = useCallback(async (orderId: string) => {
    const cleanId = orderId.trim();
    if (!cleanId) return;
    orderAbortRef.current?.abort();
    const controller = new AbortController();
    orderAbortRef.current = controller;

    setLoadingOrderId(cleanId);
    setOrderErrorById((prev) => {
      if (!(cleanId in prev)) return prev;
      const next = { ...prev };
      delete next[cleanId];
      return next;
    });
    try {
      const res = await api<{ order: GwAdminOrder }>(
        `/api/admin/orders/${encodeURIComponent(cleanId)}`,
        { signal: controller.signal }
      );
      if (controller.signal.aborted || !res?.order) return;
      setOrderById((prev) => ({ ...prev, [cleanId]: res.order }));
    } catch (err) {
      if (controller.signal.aborted) return;
      setOrderErrorById((prev) => ({
        ...prev,
        [cleanId]: getErrorMessage(err, "Không thể tải danh sách sản phẩm của đơn hàng."),
      }));
    } finally {
      if (!controller.signal.aborted) {
        setLoadingOrderId((cur) => (cur === cleanId ? null : cur));
      }
    }
  }, []);

  const filteredItems = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return items;
    return items.filter(
      (r) =>
        r.id.toLowerCase().includes(q) ||
        (r.order_code ?? "").toLowerCase().includes(q) ||
        r.order_id.toLowerCase().includes(q) ||
        r.buyer_id.toLowerCase().includes(q) ||
        r.shop_id.toLowerCase().includes(q) ||
        (r.reason ?? "").toLowerCase().includes(q) ||
        (r.dispute_reason ?? "").toLowerCase().includes(q) ||
        (r.return_tracking_code ?? "").toLowerCase().includes(q)
    );
  }, [items, query]);

  const activeIndex = useMemo(() => {
    if (!selectedId) return -1;
    return filteredItems.findIndex((r) => r.id === selectedId);
  }, [filteredItems, selectedId]);

  const activeListItem = useMemo(() => {
    if (!selectedId) return null;
    return (
      filteredItems.find((r) => r.id === selectedId) ??
      items.find((r) => r.id === selectedId) ??
      detailById[selectedId] ??
      null
    );
  }, [filteredItems, items, detailById, selectedId]);

  const activeReturn = activeListItem ? (detailById[activeListItem.id] ?? activeListItem) : null;

  const visibleShopIds = useMemo(() => {
    const ids = items.map((r) => r.shop_id);
    if (activeReturn?.shop_id) ids.push(activeReturn.shop_id);
    return ids;
  }, [items, activeReturn?.shop_id]);
  const { shopNames, getShopName } = useAdminShopNames(visibleShopIds, { enabled: canReadShops });

  const fetchCaseConversation = useCallback(
    async (returnId: string, pageToken = "", append = false) => {
      const cleanId = returnId.trim();
      if (!cleanId) return;
      conversationAbortRef.current?.abort();
      const controller = new AbortController();
      conversationAbortRef.current = controller;

      setConversationById((prev) => {
        const cur = prev[cleanId];
        return {
          ...prev,
          [cleanId]: {
            loading: !append,
            loadingMore: append,
            loaded: cur?.loaded ?? false,
            error: null,
            conversationId: cur?.conversationId ?? "",
            items: cur?.items ?? [],
            nextPageToken: cur?.nextPageToken ?? "",
            hasMore: cur?.hasMore ?? false,
          },
        };
      });

      try {
        const qs = new URLSearchParams({ page_size: "50" });
        if (pageToken) qs.set("page_token", pageToken);
        const res = await api<AdminCaseConversationResponse>(
          `/api/admin/returns/${encodeURIComponent(cleanId)}/conversation?${qs.toString()}`,
          { signal: controller.signal }
        );
        if (controller.signal.aborted) return;
        const incoming = Array.isArray(res.items) ? res.items : [];
        setConversationById((prev) => {
          const cur = prev[cleanId];
          const merged = append ? [...(cur?.items ?? []), ...incoming] : incoming;
          const seen = new Set<string>();
          const deduped = merged.filter((m) => {
            if (!m?.id || seen.has(m.id)) return false;
            seen.add(m.id);
            return true;
          });
          return {
            ...prev,
            [cleanId]: {
              loading: false,
              loadingMore: false,
              loaded: true,
              error: null,
              conversationId: res.conversation?.id ?? cur?.conversationId ?? "",
              items: deduped,
              nextPageToken: res.next_page_token ?? "",
              hasMore: Boolean(res.has_more && res.next_page_token),
            },
          };
        });
      } catch (err) {
        if (controller.signal.aborted) return;
        const msg = getErrorMessage(
          err,
          "Không thể tải lịch sử trao đổi giữa khách hàng và cửa hàng."
        );
        setConversationById((prev) => {
          const cur = prev[cleanId];
          return {
            ...prev,
            [cleanId]: {
              loading: false,
              loadingMore: false,
              loaded: true,
              error: msg,
              conversationId: cur?.conversationId ?? "",
              items: cur?.items ?? [],
              nextPageToken: cur?.nextPageToken ?? "",
              hasMore: cur?.hasMore ?? false,
            },
          };
        });
      }
    },
    []
  );

  // Open the case a link names (?selected=), also when the link is followed on this page. The rows
  // are the newest cases, so the linked one is fetched rather than looked up.
  useEffect(() => {
    if (!initialSelected) return;
    setSelectedId(initialSelected);
    void fetchDetail(initialSelected).then(() => setDrawerOpen(true));
  }, [initialSelected, fetchDetail]);

  useEffect(() => {
    if (!drawerOpen || !activeListItem) {
      if (!activeListItem && drawerOpen) setDrawerOpen(false);
      return;
    }
    if (!detailById[activeListItem.id]) {
      void fetchDetail(activeListItem.id);
    }
    if (
      canReadOrders &&
      activeListItem.order_id &&
      !orderById[activeListItem.order_id] &&
      !orderErrorById[activeListItem.order_id]
    ) {
      void fetchOrderDetail(activeListItem.order_id);
    }
    const replacementOrderId = (activeReturn?.replacement_order_id ?? "").trim();
    if (
      canReadOrders &&
      replacementOrderId &&
      !orderById[replacementOrderId] &&
      !orderErrorById[replacementOrderId]
    ) {
      void fetchOrderDetail(replacementOrderId);
    }
    const buyerId = (activeListItem.buyer_id ?? "").trim();
    if (canReadUsers && buyerId && !buyerLookedUpRef.current.has(buyerId)) {
      buyerLookedUpRef.current.add(buyerId);
      void api<PaginatedResponse<GatewayUser>>(
        `/api/admin/users?query=${encodeURIComponent(buyerId)}&page=1&page_size=1`
      )
        .then((res) => {
          const match = (res?.items ?? []).find((u) => u.id === buyerId);
          if (match) {
            setBuyerById((prev) => ({
              ...prev,
              [buyerId]: { id: match.id, full_name: match.full_name, email: match.email },
            }));
          }
        })
        .catch(() => {
          // Non-fatal: fallback to order recipient name or generic buyer label + short code.
        });
    }
  }, [
    activeListItem,
    activeReturn?.replacement_order_id,
    canReadOrders,
    canReadUsers,
    detailById,
    drawerOpen,
    fetchDetail,
    fetchOrderDetail,
    orderById,
    orderErrorById,
  ]);

  useEffect(() => {
    setInspectorTab("detail");
    setFormError(null);
    setExchangeOutOfStock(false);
    setNote("");
    const isExchangeRequest = isAdminExchangeReturn({
      return_type: activeReturn?.return_type,
      status: activeReturn?.status,
    });
    setDecision(isExchangeRequest ? "EXCHANGE" : "REFUND");
    setExchangeSkuId("");
    setFeeBearer("SELLER");
  }, [
    activeReturn?.id,
    activeReturn?.return_type,
    activeReturn?.status,
    activeReturn?.exchange_sku_id,
  ]);

  const activeLinkedOrder = activeReturn?.order_id ? orderById[activeReturn.order_id] : undefined;
  const activeReplacementOrder = (activeReturn?.replacement_order_id ?? "").trim()
    ? orderById[(activeReturn?.replacement_order_id ?? "").trim()]
    : undefined;

  useEffect(() => {
    if (!drawerOpen || !canReadProducts || !activeReturn) return;
    const needsSkuLabels =
      isAdminExchangeReturn(activeReturn) ||
      Boolean((activeReturn.exchange_sku_id ?? "").trim()) ||
      decision === "EXCHANGE";
    if (!needsSkuLabels) return;

    const productIds = Array.from(
      new Set(
        [...(activeLinkedOrder?.items ?? []), ...(activeReplacementOrder?.items ?? [])]
          .map((it) => (it.product_id ?? "").trim())
          .filter(Boolean)
      )
    );
    const missingIds = productIds.filter(
      (pid) => !productCacheRef.current[pid] && !productFetchedRef.current.has(pid)
    );
    if (missingIds.length === 0) return;

    let cancelled = false;
    for (const pid of missingIds) productFetchedRef.current.add(pid);
    setLoadingExchangeSku(true);
    void Promise.allSettled(
      missingIds.map((pid) =>
        api<{ product?: AdminSkuSourceProduct }>(`/api/admin/products/${encodeURIComponent(pid)}`)
      )
    )
      .then((settled) => {
        const fetched: AdminSkuSourceProduct[] = [];
        for (const entry of settled) {
          if (entry.status === "fulfilled" && entry.value?.product?.id) {
            const p = entry.value.product;
            productCacheRef.current[p.id!] = p;
            fetched.push(p);
          }
        }
        if (!cancelled && fetched.length > 0) {
          setProductById((prev) => {
            const next = { ...prev };
            for (const p of fetched) {
              if (p.id) next[p.id] = p;
            }
            return next;
          });
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingExchangeSku(false);
      });

    return () => {
      cancelled = true;
    };
  }, [
    drawerOpen,
    canReadProducts,
    activeReturn,
    activeLinkedOrder,
    activeReplacementOrder,
    decision,
  ]);

  const handleInspectorTabChange = useCallback(
    (nextTab: string, target: AdminReturnRequest) => {
      const normalized = nextTab === "conversation" ? "conversation" : "detail";
      setInspectorTab(normalized);
      if (
        normalized === "conversation" &&
        isCaseConversationReadable(target.status) &&
        !conversationById[target.id]?.loaded &&
        !conversationById[target.id]?.loading
      ) {
        void fetchCaseConversation(target.id);
      }
    },
    [conversationById, fetchCaseConversation]
  );

  const openReturnSheet = useCallback((item: GatewayReturnRequest) => {
    setSelectedId(item.id);
    setDrawerOpen(true);
  }, []);

  const stepSelection = useCallback(
    (delta: 1 | -1) => {
      if (filteredItems.length === 0) return;
      const cur = activeIndex >= 0 ? activeIndex : 0;
      const nextIdx = Math.max(0, Math.min(filteredItems.length - 1, cur + delta));
      const nextItem = filteredItems[nextIdx];
      if (!nextItem) return;
      setSelectedId(nextItem.id);
    },
    [filteredItems, activeIndex]
  );

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.metaKey ||
        e.ctrlKey ||
        e.altKey ||
        isEditableTarget(e.target) ||
        hasOpenRadixDialog()
      ) {
        return;
      }
      const key = e.key.toLowerCase();
      if (key === "j") {
        e.preventDefault();
        stepSelection(1);
        setDrawerOpen(true);
      } else if (key === "k") {
        e.preventDefault();
        stepSelection(-1);
        setDrawerOpen(true);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [stepSelection]);

  const handleTabChange = (nextTab: ReturnFilterTab) => {
    setStatusTab(nextTab);
    setPage(1);
    void loadList(nextTab, 1);
  };

  const handlePageChange = (nextPage: number) => {
    setPage(nextPage);
    void loadList(statusTab, nextPage);
  };

  const handleResolveSubmit = async (e: React.FormEvent, target: AdminReturnRequest) => {
    e.preventDefault();
    if (submitting || !canResolve) return;

    const effectiveExchangeSku = exchangeSkuId.trim() || (target.exchange_sku_id ?? "").trim();
    const validated = validateReturnResolveInput(
      {
        decision,
        note,
        return_fee_bearer:
          decision === "REFUND" || decision === "RETURN_AND_REFUND" ? feeBearer : "",
        exchange_sku_id: decision === "EXCHANGE" ? effectiveExchangeSku : "",
      },
      {
        goodsReceived: Boolean(target.goods_received),
        requireExchangeSkuId: decision === "EXCHANGE" && !(target.exchange_sku_id ?? "").trim(),
      }
    );
    if (!validated.ok) {
      setFormError(validated.message);
      return;
    }

    setFormError(null);
    setExchangeOutOfStock(false);
    setSubmitting(true);
    try {
      const res = await api<{ return_request: AdminReturnRequest }>(
        `/api/admin/returns/${encodeURIComponent(target.id)}/resolve`,
        {
          method: "POST",
          body: validated.value,
        }
      );
      const updated = res.return_request;
      setDetailById((prev) => ({ ...prev, [target.id]: updated }));
      setItems((prev) => prev.map((it) => (it.id === target.id ? updated : it)));
      setNote("");
      showToast(
        getAdminReturnResolveToast(
          target.order_code || target.order_id.slice(0, 8),
          validated.value.decision,
          target.return_type
        )
      );
      router.refresh();
    } catch (err) {
      const msg = getErrorMessage(err, "Không thể gửi quyết định phân xử. Vui lòng thử lại.");
      const isOutOfStock =
        (err instanceof ApiError &&
          (err.code === "EXCHANGE_OUT_OF_STOCK" || err.code === "INSUFFICIENT_STOCK")) ||
        msg.toLowerCase().includes("hết hàng");
      setExchangeOutOfStock(isOutOfStock && decision === "EXCHANGE");
      setFormError(msg);
      showToast(msg);
    } finally {
      setSubmitting(false);
    }
  };

  const renderEvidenceLinks = (
    label: string,
    urls: string[] | undefined,
    privateKeys: string[] | undefined,
    orderId: string
  ) => {
    const privateImages = (privateKeys ?? [])
      .map((key) => parsePrivateEvidenceKey(key, orderId))
      .filter((item): item is NonNullable<typeof item> => item !== null);
    const safeLinks = (urls ?? [])
      .map((raw) => parseSafeEvidenceUrl(raw))
      .filter((item): item is NonNullable<typeof item> => item !== null);
    const totalCount = privateImages.length + safeLinks.length;
    return (
      <div className="space-y-2">
        <div className="text-xs font-medium text-muted-foreground">
          {label} ({formatInt(totalCount)})
        </div>
        {totalCount === 0 ? (
          <p className="text-xs text-muted-foreground">Chưa đính kèm bằng chứng.</p>
        ) : (
          <div className="space-y-2">
            {privateImages.length > 0 && (
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                {privateImages.map((img, idx) => (
                  <div
                    key={img.key}
                    className="overflow-hidden rounded-xl border border-border bg-card"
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
                        alt={`${label} #${idx + 1}`}
                        loading="lazy"
                        className="size-full object-cover"
                      />
                    </a>
                    <div className="flex items-center justify-between gap-1 border-t border-border px-2 py-1 text-xs">
                      <span className="truncate text-muted-foreground">Ảnh #{idx + 1}</span>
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
            )}
            {safeLinks.length > 0 && (
              <ul className="flex flex-wrap gap-2">
                {safeLinks.map((link, idx) => (
                  <li key={`${link.href}-${idx}`}>
                    <a
                      href={link.href}
                      target="_blank"
                      rel="noopener noreferrer nofollow"
                      className="inline-flex items-center gap-1.5 rounded-md border border-border bg-card px-2.5 py-1 text-xs font-medium text-brand hover:bg-accent"
                    >
                      <span>Bằng chứng #{privateImages.length + idx + 1}</span>
                      <span className="text-muted-foreground">({link.hostname})</span>
                      <ExternalLink className="size-3 shrink-0" aria-hidden="true" />
                    </a>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>
    );
  };

  const renderInspector = (ret: AdminReturnRequest) => {
    const resolvable = canAdminResolveReturn(ret.status);
    const labelHref = buildShippingLabelHref(ret.return_tracking_code, ret.order_id);
    const isRefundingStage =
      ret.status.toUpperCase() === "REFUNDING" || ret.status.toUpperCase() === "REFUNDED";
    const noteId = `ret-note-drawer-${ret.id}`;
    const feeId = `ret-fee-drawer-${ret.id}`;
    const exchangeSkuInputId = `ret-exchange-sku-${ret.id}`;

    const linkedOrder = ret.order_id ? orderById[ret.order_id] : undefined;
    const replacementOrderId = (ret.replacement_order_id ?? "").trim();
    const replacementOrder = replacementOrderId ? orderById[replacementOrderId] : undefined;
    const orderItems = normalizeDisputeOrderItems(linkedOrder);
    const amountDisplay = getAdminReturnAmountDisplay(ret);
    const returnCopy = getAdminReturnCopy(ret);
    const linkedProductIds = Array.from(
      new Set(
        [...(linkedOrder?.items ?? []), ...(replacementOrder?.items ?? [])]
          .map((it) => (it.product_id ?? "").trim())
          .filter(Boolean)
      )
    );
    const linkedProducts = linkedProductIds
      .map((pid) => productById[pid])
      .filter((p): p is AdminSkuSourceProduct => Boolean(p));
    const skuOptions = buildAdminExchangeSkuOptions({
      products: linkedProducts,
      orderItems: [...(linkedOrder?.items ?? []), ...(replacementOrder?.items ?? [])],
    });
    const exchangeSkuDisplay = formatAdminExchangeSkuDisplay(ret.exchange_sku_id, skuOptions);
    const orderError = ret.order_id ? orderErrorById[ret.order_id] : undefined;
    const isLoadingOrder = Boolean(ret.order_id && loadingOrderId === ret.order_id);
    const buyerDisplay = formatAdminBuyerDisplay({
      buyerId: ret.buyer_id,
      user: buyerById[ret.buyer_id] ?? null,
      recipientName: linkedOrder?.shipping_address?.recipient_name,
    });
    const resolvedShopName = shopNames[ret.shop_id];
    const shopDisplayName = getShopName(ret.shop_id);
    const caseConv = conversationById[ret.id];
    const canReadCaseConv = isCaseConversationReadable(ret.status);

    const timelineItems = (ret.events ?? []).map((ev) => {
      const evMeta = getAdminReturnStatusMeta(ev.to_status);
      const title = isAddressUpdatedTimelineNote(ev.note)
        ? getTimelineEventTitle({
            from_status: ev.from_status,
            to_status: ev.to_status,
            note: ev.note,
          })
        : evMeta.label;
      return {
        id: ev.id,
        at: ev.created_at ? formatShortTimeDateVi(ev.created_at) : EMPTY_DASH,
        title,
        description: ev.note ? localizeTimelineNote(ev.note) : undefined,
      };
    });
    timelineItems.reverse();

    return (
      <div key={ret.id} className="space-y-4 px-4 pb-6">
        <Tabs
          value={inspectorTab}
          onValueChange={(val) => handleInspectorTabChange(val, ret)}
          className="space-y-4"
        >
          <TabsList className="w-full justify-start">
            <TabsTrigger value="detail">Hồ sơ khiếu nại</TabsTrigger>
            <TabsTrigger value="conversation" className="gap-1.5">
              <MessageSquare className="size-3.5" aria-hidden="true" />
              <span>Trao đổi giữa hai bên</span>
            </TabsTrigger>
          </TabsList>

          <TabsContent value="detail" className="mt-0 space-y-5">
            <AdminDetailGrid>
              <AdminDetailField label="Loại yêu cầu">
                <span className="font-medium text-foreground">
                  {getReturnTypeLabelVi(ret.return_type)}
                </span>
              </AdminDetailField>
              <AdminDetailField label={amountDisplay.detailTerm} mono={!amountDisplay.isExchange}>
                {amountDisplay.isExchange ? (
                  <span className="font-medium text-foreground">{amountDisplay.detailValue}</span>
                ) : amountDisplay.refundAmountVnd > 0 ? (
                  <Money vnd={amountDisplay.refundAmountVnd} size="sm" />
                ) : (
                  EMPTY_DASH
                )}
              </AdminDetailField>
              <AdminDetailField label="Phí hoàn hàng">
                {ret.return_fee_vnd > 0 ? `${formatVnd(ret.return_fee_vnd)} · ` : ""}
                {getReturnFeeBearerLabelVi(ret.return_fee_bearer)}
              </AdminDetailField>
              <AdminDetailField label="Khách hàng">
                <div className="min-w-0">
                  <div className="font-medium text-foreground">{buyerDisplay.label}</div>
                  {buyerDisplay.shortCode ? (
                    <div
                      className="font-mono text-xs text-muted-foreground tabular-nums"
                      title={ret.buyer_id}
                    >
                      Mã {buyerDisplay.shortCode}
                    </div>
                  ) : null}
                </div>
              </AdminDetailField>
              <AdminDetailField label="Cửa hàng">
                <div className="min-w-0">
                  {canReadShops && resolvedShopName ? (
                    <>
                      <Link
                        href={`/admin/shops?selected=${encodeURIComponent(ret.shop_id)}`}
                        className="font-medium text-brand hover:underline"
                      >
                        {resolvedShopName}
                      </Link>
                      <div
                        className="font-mono text-xs text-muted-foreground tabular-nums"
                        title={ret.shop_id}
                      >
                        Mã {ret.shop_id.slice(0, 8)}
                      </div>
                    </>
                  ) : (
                    <div className="font-medium text-foreground" title={ret.shop_id}>
                      {shopDisplayName}
                    </div>
                  )}
                </div>
              </AdminDetailField>
              <AdminDetailField label="Tình trạng hàng trả">
                {ret.goods_received ? "Cửa hàng đã nhận hàng trả" : "Chưa nhận hàng trả"}
              </AdminDetailField>
              <AdminDetailField label="Hạn xử lý" mono>
                {ret.deadline_at ? formatDateTimeVi(ret.deadline_at) : EMPTY_DASH}
              </AdminDetailField>
              {exchangeSkuDisplay ? (
                <AdminDetailField label="Phân loại yêu cầu đổi" wide>
                  <span
                    className="font-medium text-foreground"
                    title={exchangeSkuDisplay.isFallback ? exchangeSkuDisplay.skuId : undefined}
                  >
                    {exchangeSkuDisplay.label}
                  </span>
                  {exchangeSkuDisplay.skuCode ? (
                    <span className="ml-1.5 font-mono text-xs text-muted-foreground">
                      ({exchangeSkuDisplay.skuCode})
                    </span>
                  ) : null}
                  {loadingExchangeSku && exchangeSkuDisplay.isFallback ? (
                    <span className="ml-1.5 text-xs text-muted-foreground">(đang tải...)</span>
                  ) : null}
                </AdminDetailField>
              ) : null}
              {ret.return_tracking_code && (
                <AdminDetailField label="Vận đơn hoàn hàng" mono wide>
                  <span>{ret.return_tracking_code}</span>
                  {labelHref && (
                    <>
                      {" · "}
                      <a
                        href={labelHref}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="font-medium text-brand hover:underline"
                        title="Mở nhãn vận đơn ở thẻ mới để in"
                      >
                        In nhãn vận đơn
                      </a>
                    </>
                  )}
                </AdminDetailField>
              )}
            </AdminDetailGrid>

            {replacementOrderId ? (
              <div className="space-y-1.5 rounded-xl border border-badge-success-ink/25 bg-badge-success-bg/35 p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-badge-success-ink">
                    <PackageCheck className="size-4 shrink-0" aria-hidden="true" />
                    <span>Đơn thay thế (0₫)</span>
                  </div>
                  {replacementOrder ? (
                    <StatusBadge tone="success">
                      {getAdminOrderStatusMeta(replacementOrder.status).label}
                    </StatusBadge>
                  ) : null}
                </div>
                <div className="text-sm font-medium text-foreground tabular-nums">
                  {replacementOrder?.order_code
                    ? `Đơn ${replacementOrder.order_code}`
                    : `Mã đơn ${replacementOrderId.slice(0, 8)}`}
                </div>
                <div
                  className="text-xs text-muted-foreground tabular-nums"
                  title={replacementOrderId}
                >
                  <span className="font-mono">Mã {replacementOrderId.slice(0, 8)}</span>
                  {replacementOrder?.created_at
                    ? ` · Tạo lúc ${formatDateTimeVi(replacementOrder.created_at)}`
                    : ""}
                </div>
              </div>
            ) : null}

            {/* Order line items (UC-A05) */}
            {canReadOrders && ret.order_id && (
              <div className="space-y-2 rounded-xl border border-border bg-card p-3">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-xs font-semibold text-foreground">Sản phẩm trong đơn hàng</h3>
                  {linkedOrder ? (
                    <span className="text-xs text-muted-foreground tabular-nums">
                      {formatInt(orderItems.length)} dòng
                      {linkedOrder.total_payable_vnd > 0
                        ? ` · Tổng đơn ${formatVnd(linkedOrder.total_payable_vnd)}`
                        : ""}
                    </span>
                  ) : null}
                </div>
                {isLoadingOrder ? (
                  <div className="space-y-2" aria-label="Đang tải danh sách sản phẩm trong đơn">
                    <Skeleton className="h-9 w-full" />
                    <Skeleton className="h-9 w-full" />
                  </div>
                ) : orderError ? (
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                    <span>{orderError}</span>
                    <Button
                      type="button"
                      variant="outline"
                      size="xs"
                      onClick={() => void fetchOrderDetail(ret.order_id)}
                    >
                      Thử lại
                    </Button>
                  </div>
                ) : orderItems.length > 0 ? (
                  <ul className="divide-y divide-border">
                    {orderItems.map((line) => (
                      <li
                        key={line.id}
                        className="flex items-start justify-between gap-3 py-2 first:pt-0 last:pb-0"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="text-sm font-medium text-foreground [overflow-wrap:anywhere]">
                            {line.productName}
                          </div>
                          <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
                            {line.isGift ? (
                              <StatusBadge tone="success">Quà tặng</StatusBadge>
                            ) : null}
                            {line.variantName ? <span>Phân loại: {line.variantName}</span> : null}
                            <span className="tabular-nums">
                              Số lượng: {formatInt(line.quantity)}
                            </span>
                            <span className="tabular-nums">
                              Đơn giá: {formatVnd(line.unitPriceVnd)}
                            </span>
                          </div>
                        </div>
                        <div className="shrink-0 text-right text-sm font-medium text-foreground tabular-nums">
                          {formatVnd(line.lineTotalVnd)}
                        </div>
                      </li>
                    ))}
                  </ul>
                ) : linkedOrder ? (
                  <p className="text-xs text-muted-foreground">
                    Đơn hàng không có thông tin dòng sản phẩm.
                  </p>
                ) : null}
              </div>
            )}

            {/* Statements */}
            <div className="space-y-2.5">
              <div className="rounded-xl border border-border bg-muted/30 p-3">
                <div className="text-xs font-medium text-muted-foreground">
                  {returnCopy.reasonHeading}
                </div>
                <p className="mt-1 text-sm text-foreground [overflow-wrap:anywhere]">
                  {ret.reason || "Chưa có mô tả chi tiết."}
                </p>
              </div>
              {ret.seller_response && (
                <div className="rounded-xl border border-border bg-muted/30 p-3">
                  <div className="text-xs font-medium text-muted-foreground">
                    Phản hồi từ cửa hàng
                  </div>
                  <p className="mt-1 text-sm text-foreground [overflow-wrap:anywhere]">
                    {ret.seller_response}
                  </p>
                </div>
              )}
              {ret.dispute_reason && (
                <div className="rounded-xl border border-border bg-badge-critical-bg/30 p-3">
                  <div className="text-xs font-medium text-badge-critical-ink">
                    Nội dung khiếu nại lên nền tảng
                  </div>
                  <p className="mt-1 text-sm text-foreground [overflow-wrap:anywhere]">
                    {ret.dispute_reason}
                  </p>
                </div>
              )}
              {ret.admin_note && (
                <div className="rounded-xl border border-border bg-muted/30 p-3">
                  <div className="text-xs font-medium text-muted-foreground">
                    Ghi chú quản trị viên
                  </div>
                  <p className="mt-1 text-sm text-foreground [overflow-wrap:anywhere]">
                    {ret.admin_note}
                  </p>
                </div>
              )}
            </div>

            {/* Evidence */}
            <div className="space-y-3">
              {renderEvidenceLinks(
                "Bằng chứng khách hàng",
                ret.evidence_urls,
                ret.evidence_keys,
                ret.order_id
              )}
              {renderEvidenceLinks(
                "Bằng chứng cửa hàng",
                ret.seller_evidence_urls,
                ret.seller_evidence_keys,
                ret.order_id
              )}
            </div>

            {isRefundingStage && (
              <Alert>
                <Info className="size-4 text-brand" aria-hidden="true" />
                <AlertDescription className="space-y-1.5">
                  <p>
                    Các lệnh hoàn tiền giá trị lớn tự động chuyển sang quy trình phê duyệt 2 người
                    trước khi tất toán.
                  </p>
                  {canOpenRefunds && (
                    <Link
                      href="/admin/reconciliation?tab=refunds"
                      className="inline-block font-medium text-brand hover:underline"
                    >
                      Theo dõi &amp; duyệt lệnh hoàn tiền tại Đối soát &amp; sổ cái →
                    </Link>
                  )}
                </AlertDescription>
              </Alert>
            )}

            {loadingDetailId === ret.id && (
              <p className="text-xs text-muted-foreground">Đang tải chi tiết lịch sử xử lý...</p>
            )}

            {timelineItems.length > 0 && (
              <>
                <Separator />
                <div className="space-y-2.5">
                  <h3 className="text-sm font-semibold text-foreground">Diễn biến xử lý</h3>
                  <Timeline items={timelineItems} />
                </div>
              </>
            )}

            {resolvable && canResolve && (
              <>
                <Separator />
                <form
                  className="space-y-4 rounded-xl border border-border bg-card p-4"
                  onSubmit={(e) => void handleResolveSubmit(e, ret)}
                  noValidate
                >
                  <h3 className="text-sm font-semibold text-foreground">Quyết định phân xử</h3>

                  <RadioGroup
                    value={decision}
                    onValueChange={(val) => {
                      setDecision(val as AdminReturnDecision);
                      setFormError(null);
                      setExchangeOutOfStock(false);
                    }}
                    aria-label={returnCopy.radioAriaLabel}
                    className="space-y-2"
                  >
                    {DECISION_OPTIONS.map((opt) => {
                      const disabled =
                        opt.value === "RETURN_AND_REFUND" && Boolean(ret.goods_received);
                      const checked = decision === opt.value;
                      const optId = `ret-decision-${ret.id}-${opt.value}`;
                      return (
                        <Label
                          key={opt.value}
                          htmlFor={optId}
                          className={cn(
                            "flex cursor-pointer items-start gap-3 rounded-xl border border-border p-3 font-normal transition-colors",
                            checked && "border-brand bg-brand/5",
                            disabled && "cursor-not-allowed opacity-55"
                          )}
                        >
                          <RadioGroupItem
                            id={optId}
                            value={opt.value}
                            disabled={disabled || submitting}
                            className="mt-0.5 shrink-0"
                          />
                          <span className="min-w-0 flex-1 space-y-0.5">
                            <span className="block text-sm font-medium text-foreground">
                              {opt.title}
                            </span>
                            <span className="block text-xs text-muted-foreground">
                              {disabled
                                ? "Cửa hàng đã nhận hàng trả nên không tạo lại vận đơn."
                                : opt.hint}
                            </span>
                          </span>
                        </Label>
                      );
                    })}
                  </RadioGroup>

                  {(decision === "REFUND" || decision === "RETURN_AND_REFUND") && (
                    <Field>
                      <FieldLabel htmlFor={feeId}>Bên chịu phí hoàn hàng</FieldLabel>
                      <Select
                        value={feeBearer}
                        disabled={submitting}
                        onValueChange={(val) => setFeeBearer(val as ReturnFeeBearer)}
                      >
                        <SelectTrigger id={feeId} className="w-full bg-card">
                          <SelectValue>
                            {FEE_BEARER_OPTIONS.find((opt) => opt.value === feeBearer)?.label}
                          </SelectValue>
                        </SelectTrigger>
                        <SelectContent>
                          {FEE_BEARER_OPTIONS.map((opt) => (
                            <SelectItem key={opt.value} value={opt.value}>
                              {opt.label}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      <FieldDescription>
                        Lệnh hoàn tiền vượt ngưỡng tự động chuyển phê duyệt 2 người tại mục Đối soát
                        &amp; sổ cái.
                      </FieldDescription>
                    </Field>
                  )}

                  {decision === "EXCHANGE" && (
                    <Field>
                      <FieldLabel htmlFor={exchangeSkuInputId}>
                        Phân loại sản phẩm thay thế
                        {!(ret.exchange_sku_id ?? "").trim()
                          ? " (bắt buộc)"
                          : " (tùy chọn thay đổi)"}
                      </FieldLabel>
                      {skuOptions.length > 0 ? (
                        (() => {
                          const selectedSkuId =
                            exchangeSkuId.trim() || (ret.exchange_sku_id ?? "").trim();
                          const selectedOpt = skuOptions.find(
                            (opt) => opt.skuId.toLowerCase() === selectedSkuId.toLowerCase()
                          );
                          const selectValue = selectedOpt?.skuId ?? "";
                          return (
                            <Select
                              value={selectValue}
                              disabled={submitting}
                              onValueChange={(val) => {
                                setExchangeSkuId(val);
                                setFormError(null);
                                setExchangeOutOfStock(false);
                              }}
                            >
                              <SelectTrigger id={exchangeSkuInputId} className="w-full bg-card">
                                <SelectValue
                                  placeholder={
                                    exchangeSkuDisplay?.shortLabel ??
                                    "Chọn phân loại sản phẩm thay thế"
                                  }
                                >
                                  {selectedOpt
                                    ? formatAdminExchangeSkuDisplay(selectedOpt.skuId, skuOptions)
                                        ?.label
                                    : exchangeSkuDisplay?.label}
                                </SelectValue>
                              </SelectTrigger>
                              <SelectContent>
                                {skuOptions.map((opt) => {
                                  const optDisplay = formatAdminExchangeSkuDisplay(
                                    opt.skuId,
                                    skuOptions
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
                          );
                        })()
                      ) : (
                        <Input
                          id={exchangeSkuInputId}
                          value={exchangeSkuId}
                          disabled={submitting}
                          onChange={(e) => {
                            setExchangeSkuId(e.target.value);
                            setFormError(null);
                            setExchangeOutOfStock(false);
                          }}
                          placeholder={
                            exchangeSkuDisplay?.placeholder ?? "Nhập mã phân loại thay thế"
                          }
                          className="bg-card text-xs"
                        />
                      )}
                      <FieldDescription>
                        Mặc định giữ phân loại khách hàng đã chọn. Hệ thống giữ tồn kho phân loại
                        đổi trong cùng cửa hàng và tạo đơn thay thế 0₫, không hoàn tiền.
                      </FieldDescription>
                    </Field>
                  )}

                  <Field>
                    <FieldLabel htmlFor={noteId}>
                      {decision === "REQUEST_EVIDENCE"
                        ? "Nội dung yêu cầu bổ sung bằng chứng (bắt buộc)"
                        : decision === "REJECT"
                          ? "Lý do từ chối khiếu nại (bắt buộc)"
                          : "Ghi chú phân xử (lưu nhật ký hoạt động)"}
                    </FieldLabel>
                    <Textarea
                      id={noteId}
                      rows={3}
                      value={note}
                      disabled={submitting}
                      onChange={(e) => {
                        setNote(e.target.value);
                        setFormError(null);
                      }}
                      placeholder={
                        decision === "REQUEST_EVIDENCE"
                          ? "Nêu rõ ảnh/video cần khách hàng bổ sung trong 3 ngày..."
                          : "Ghi rõ căn cứ bằng chứng và hướng xử lý..."
                      }
                    />
                  </Field>

                  {formError && (
                    <div className="space-y-2">
                      <FieldError>{formError}</FieldError>
                      {exchangeOutOfStock && (
                        <Button
                          type="button"
                          variant="outline"
                          size="xs"
                          disabled={submitting}
                          onClick={() => {
                            setDecision("REFUND");
                            setFormError(null);
                            setExchangeOutOfStock(false);
                          }}
                        >
                          Chuyển sang hoàn tiền ngay
                        </Button>
                      )}
                    </div>
                  )}

                  <div className="flex items-center justify-end gap-2">
                    <Button type="submit" size="sm" disabled={submitting}>
                      {submitting
                        ? "Đang gửi..."
                        : decision === "EXCHANGE"
                          ? "Xác nhận đổi hàng"
                          : "Xác nhận phân xử"}
                    </Button>
                  </div>
                </form>
              </>
            )}

            {resolvable && !canResolve && (
              <p className="text-xs text-muted-foreground">
                Tài khoản hiện tại chỉ có quyền xem hồ sơ khiếu nại.
              </p>
            )}
          </TabsContent>

          <TabsContent value="conversation" className="mt-0 space-y-3">
            <Alert>
              <ShieldAlert className="size-4 text-brand" aria-hidden="true" />
              <AlertDescription className="text-xs">
                Chế độ chỉ đọc — hiển thị tin nhắn giữa khách hàng và cửa hàng để đối chiếu tranh
                chấp. <strong>Lượt xem được ghi nhật ký</strong> hoạt động.
              </AlertDescription>
            </Alert>

            {!canReadCaseConv ? (
              <div className="rounded-xl border border-border bg-muted/30 p-4 text-xs text-muted-foreground">
                {returnCopy.closedConversationNotice}
              </div>
            ) : caseConv?.loading ? (
              <div className="space-y-2" role="status" aria-live="polite">
                <p className="text-xs text-muted-foreground">
                  Đang tải lịch sử trao đổi giữa hai bên...
                </p>
                <Skeleton className="h-14 w-full rounded-xl" />
                <Skeleton className="h-14 w-full rounded-xl" />
                <Skeleton className="h-14 w-full rounded-xl" />
              </div>
            ) : caseConv?.error ? (
              <div className="space-y-2 rounded-xl border border-destructive/30 bg-badge-critical-bg/25 p-3">
                <p className="text-xs text-badge-critical-ink">{caseConv.error}</p>
                <Button
                  type="button"
                  variant="outline"
                  size="xs"
                  onClick={() => void fetchCaseConversation(ret.id)}
                >
                  Thử lại
                </Button>
              </div>
            ) : !caseConv || caseConv.items.length === 0 ? (
              <div className="space-y-2 rounded-xl border border-border bg-muted/25 p-4 text-center">
                <p className="text-xs text-muted-foreground">
                  Chưa có tin nhắn trao đổi nào giữa khách hàng và cửa hàng.
                </p>
                <Button
                  type="button"
                  variant="outline"
                  size="xs"
                  onClick={() => void fetchCaseConversation(ret.id)}
                >
                  Tải lại
                </Button>
              </div>
            ) : (
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs text-muted-foreground tabular-nums">
                    {formatInt(caseConv.items.length)} tin nhắn
                  </span>
                  <Button
                    type="button"
                    variant="outline"
                    size="xs"
                    disabled={caseConv.loading || caseConv.loadingMore}
                    onClick={() => void fetchCaseConversation(ret.id)}
                  >
                    Làm mới
                  </Button>
                </div>
                <ul className="space-y-2.5">
                  {caseConv.items.map((msg) => {
                    const role = (msg.sender_role ?? "").trim().toLowerCase();
                    const isSeller = role === "seller";
                    const isSupport = role === "support";
                    const kind = (msg.kind ?? "text").trim().toLowerCase();
                    return (
                      <li
                        key={msg.id}
                        className={cn(
                          "rounded-xl border p-3 text-sm",
                          isSupport
                            ? "border-brand/40 bg-brand/5"
                            : isSeller
                              ? "border-border bg-card"
                              : "border-border bg-muted/35"
                        )}
                      >
                        <div className="mb-1 flex flex-wrap items-center justify-between gap-2 text-xs">
                          <span className="font-semibold text-foreground">
                            {getChatSenderLabel(msg)}
                          </span>
                          <span className="text-muted-foreground tabular-nums">
                            {msg.created_at ? formatDateTimeVi(msg.created_at) : EMPTY_DASH}
                          </span>
                        </div>
                        {kind === "image" && getSafeChatImageHref(msg.body) ? (
                          <a
                            href={getSafeChatImageHref(msg.body) ?? undefined}
                            target="_blank"
                            rel="noopener noreferrer nofollow"
                            className="inline-flex items-center gap-1 text-xs font-medium text-brand hover:underline"
                          >
                            <span>Ảnh đính kèm</span>
                            <ExternalLink className="size-3" aria-hidden="true" />
                          </a>
                        ) : kind === "voucher" ? (
                          <div className="rounded-md border border-border bg-muted/40 px-2.5 py-1.5 text-xs">
                            <span className="font-medium text-foreground">Thẻ mã giảm giá: </span>
                            <span className="font-mono">{msg.body}</span>
                          </div>
                        ) : (
                          <p className="whitespace-pre-wrap text-foreground [overflow-wrap:anywhere]">
                            {msg.body || "(Không có nội dung)"}
                          </p>
                        )}
                      </li>
                    );
                  })}
                </ul>
                {caseConv.hasMore && caseConv.nextPageToken && (
                  <div className="flex justify-center">
                    <Button
                      type="button"
                      variant="outline"
                      size="xs"
                      disabled={caseConv.loadingMore}
                      onClick={() =>
                        void fetchCaseConversation(ret.id, caseConv.nextPageToken, true)
                      }
                    >
                      {caseConv.loadingMore ? "Đang tải..." : "Tải thêm tin nhắn"}
                    </Button>
                  </div>
                )}
              </div>
            )}
          </TabsContent>
        </Tabs>
      </div>
    );
  };

  const tabs = [
    { key: "", label: "Tất cả", count: statusTab === "" ? total : undefined },
    { key: "ESCALATED", label: "Cần phân xử", count: escalatedCount },
    { key: "EVIDENCE_REQUESTED", label: "Cần bổ sung bằng chứng", count: evidenceCount },
    { key: "PENDING", label: "Chờ cửa hàng phản hồi" },
    { key: "AWAITING_SHIPMENT", label: "Chờ gửi trả hàng" },
    { key: "RECEIVED", label: "Cửa hàng đã nhận" },
    { key: "REFUNDING", label: "Đang hoàn tiền" },
    { key: "REFUNDED", label: "Đã hoàn tiền" },
    { key: "EXCHANGED", label: "Đã đổi hàng" },
    { key: "CLOSED", label: "Đã đóng" },
  ];

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  return (
    <div className="space-y-5">
      <PageHeader
        title="Khiếu nại & trả hàng/hoàn tiền"
        subtitle="Xem chứng từ của khách hàng và cửa hàng, phân xử hoàn tiền hoặc trả hàng."
        primaryAction={
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={loading}
            onClick={() => void loadList(statusTab, page)}
          >
            <RefreshCw className={cn("size-4", loading && "animate-spin")} aria-hidden="true" />
            <span>{loading ? "Đang tải..." : "Làm mới"}</span>
          </Button>
        }
      />

      <MetricStrip
        items={[
          { label: "Hồ sơ trong bộ lọc", value: formatInt(total) },
          {
            label: "Cần phân xử",
            value: (
              <span className={escalatedCount > 0 ? "text-destructive" : undefined}>
                {formatInt(escalatedCount)}
              </span>
            ),
          },
          { label: "Chờ bằng chứng", value: formatInt(evidenceCount) },
        ]}
      />

      <IndexTable
        footer={
          !loadError && !loading && filteredItems.length > 0 ? (
            <AdminPaginationBar
              page={page}
              totalPages={totalPages}
              totalItems={total}
              itemLabel="hồ sơ"
              disabled={loading}
              onPageChange={handlePageChange}
            />
          ) : undefined
        }
      >
        <div
          role="tablist"
          aria-label="Lọc hồ sơ khiếu nại theo trạng thái"
          className="flex flex-wrap items-center gap-1 border-b border-border px-3 py-2.5 md:px-4"
        >
          {tabs.map((tab) => {
            const isActive = tab.key === statusTab;
            return (
              <button
                key={tab.key}
                type="button"
                role="tab"
                aria-selected={isActive}
                onClick={() => handleTabChange(tab.key as ReturnFilterTab)}
                className={cn(
                  "inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md px-3 text-sm font-medium whitespace-nowrap transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
                  isActive
                    ? "bg-secondary font-semibold text-foreground"
                    : "text-muted-foreground hover:bg-secondary/60 hover:text-foreground"
                )}
              >
                <span>{tab.label}</span>
                {typeof tab.count === "number" ? (
                  <span className="text-xs text-muted-foreground tabular-nums">{tab.count}</span>
                ) : null}
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-muted/35 px-4 py-2.5">
          <div className="relative min-w-0 flex-1 sm:max-w-md">
            <Search
              className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
              aria-hidden="true"
            />
            <Input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Tìm mã đơn, mã vận đơn"
              aria-label="Tìm kiếm hồ sơ khiếu nại và trả hàng"
              className="h-9 bg-card pl-8"
            />
          </div>
          <div className="flex shrink-0 items-center gap-3">
            <AdminKbdHint label="chuyển hồ sơ" />
            <span className="text-xs text-muted-foreground tabular-nums">
              {formatInt(total)} hồ sơ
            </span>
          </div>
        </div>

        {loadError ? (
          <div className="p-4">
            <ErrorState
              title="Không thể tải danh sách khiếu nại"
              description={loadError}
              onRetry={() => void loadList(statusTab, page)}
              className="shadow-none"
            />
          </div>
        ) : loading ? (
          <div className="space-y-2.5 p-5" role="status" aria-live="polite">
            <p className="text-xs text-muted-foreground">Đang tải danh sách khiếu nại...</p>
            {Array.from({ length: 5 }).map((_, i) => (
              <Skeleton key={i} className="h-10 w-full rounded-md" />
            ))}
          </div>
        ) : filteredItems.length === 0 ? (
          <div className="p-4">
            <EmptyState
              icon={Flag}
              title="Không có yêu cầu trả hàng hoặc khiếu nại phù hợp"
              description="Thử chuyển sang trạng thái khác hoặc xóa từ khóa tìm kiếm."
              className="shadow-none"
            />
          </div>
        ) : (
          <>
            <div className="hidden md:block">
              <Table aria-label="Danh sách khiếu nại trả hàng">
                <TableHeader>
                  <TableRow>
                    <TableHead>Đơn hàng</TableHead>
                    <TableHead>Trạng thái</TableHead>
                    <TableHead className="hidden xl:table-cell">Lý do / khiếu nại</TableHead>
                    <TableHead className="hidden text-right lg:table-cell">Hoàn dự kiến</TableHead>
                    <TableHead className="hidden lg:table-cell">Tạo lúc</TableHead>
                    <TableHead className="text-right">Thao tác</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filteredItems.map((item) => {
                    const meta = getAdminReturnStatusMeta(item.status);
                    const amountDisplay = getAdminReturnAmountDisplay(item);
                    const isSelected = drawerOpen && activeReturn?.id === item.id;
                    return (
                      <TableRow
                        key={item.id}
                        data-state={isSelected ? "selected" : undefined}
                        className="cursor-pointer"
                        onClick={() => openReturnSheet(item)}
                      >
                        <TableCell>
                          <div className="flex flex-wrap items-center gap-1.5 font-medium text-foreground">
                            <span>Đơn {item.order_code || item.order_id.slice(0, 8)}</span>
                            {amountDisplay.isExchange ? (
                              <StatusBadge tone="info">Đổi hàng</StatusBadge>
                            ) : null}
                          </div>
                          <div className="text-xs text-muted-foreground tabular-nums">
                            {item.id.slice(0, 12)}
                            {amountDisplay.isExchange ? (
                              <span className="lg:hidden">
                                {" · "}
                                {amountDisplay.tableLabel}
                              </span>
                            ) : amountDisplay.refundAmountVnd > 0 ? (
                              <span className="lg:hidden">
                                {" · "}
                                {formatVnd(amountDisplay.refundAmountVnd)}
                              </span>
                            ) : null}
                          </div>
                        </TableCell>
                        <TableCell>
                          <StatusBadge tone={adminReturnStatusTone(item.status)}>
                            {meta.label}
                          </StatusBadge>
                        </TableCell>
                        <TableCell className="hidden max-w-72 whitespace-normal xl:table-cell">
                          <span className="line-clamp-2 text-sm text-foreground">
                            {item.dispute_reason || item.reason || "Chưa có lý do"}
                          </span>
                        </TableCell>
                        <TableCell className="hidden text-right lg:table-cell">
                          {amountDisplay.isExchange ? (
                            <span className="text-xs font-medium text-muted-foreground">
                              {amountDisplay.tableLabel}
                            </span>
                          ) : amountDisplay.refundAmountVnd > 0 ? (
                            <Money vnd={amountDisplay.refundAmountVnd} />
                          ) : (
                            <span className="text-xs text-muted-foreground">{EMPTY_DASH}</span>
                          )}
                        </TableCell>
                        <TableCell className="hidden text-xs text-muted-foreground tabular-nums lg:table-cell">
                          {item.created_at ? formatShortTimeDateVi(item.created_at) : EMPTY_DASH}
                        </TableCell>
                        <TableCell className="text-right" onClick={(e) => e.stopPropagation()}>
                          <Button
                            type="button"
                            variant="outline"
                            size="xs"
                            onClick={() => openReturnSheet(item)}
                          >
                            {canAdminResolveReturn(item.status) && canResolve
                              ? "Phân xử"
                              : "Xem chi tiết"}
                          </Button>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>

            <div className="divide-y divide-border md:hidden">
              {filteredItems.map((item) => {
                const meta = getAdminReturnStatusMeta(item.status);
                const amountDisplay = getAdminReturnAmountDisplay(item);
                const orderLabel = `Đơn ${item.order_code || item.order_id.slice(0, 8)}`;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => openReturnSheet(item)}
                    className="block w-full space-y-1.5 px-4 py-3 text-left transition-colors hover:bg-accent/55"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
                      <span className="inline-flex flex-wrap items-center gap-1.5">
                        <span className="shrink-0 text-sm font-semibold whitespace-nowrap text-foreground tabular-nums">
                          {orderLabel}
                        </span>
                        {amountDisplay.isExchange ? (
                          <StatusBadge tone="info">Đổi hàng</StatusBadge>
                        ) : null}
                      </span>
                      <StatusBadge tone={adminReturnStatusTone(item.status)}>
                        {meta.label}
                      </StatusBadge>
                    </div>
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground tabular-nums">
                      <span>
                        {amountDisplay.isExchange
                          ? amountDisplay.mobileLabel
                          : amountDisplay.refundAmountVnd > 0
                            ? formatVnd(amountDisplay.refundAmountVnd)
                            : EMPTY_DASH}
                      </span>
                      {item.created_at ? (
                        <>
                          <span>·</span>
                          <span>{formatShortTimeDateVi(item.created_at)}</span>
                        </>
                      ) : null}
                    </div>
                    <p className="line-clamp-1 text-xs text-muted-foreground">
                      {item.dispute_reason || item.reason || "Chưa có lý do"}
                    </p>
                  </button>
                );
              })}
            </div>
          </>
        )}
      </IndexTable>

      <Sheet
        open={drawerOpen && Boolean(activeReturn)}
        onOpenChange={(open) => {
          setDrawerOpen(open);
          if (!open) dropSearchParam("selected");
        }}
      >
        <SheetContent side="right" className="w-full overflow-y-auto sm:max-w-xl">
          {activeReturn ? (
            <>
              <SheetHeader className="border-b border-border pr-12">
                <div className="flex flex-wrap items-center gap-2">
                  <SheetTitle>
                    {getAdminReturnCopy(activeReturn).sheetTitlePrefix} · Đơn{" "}
                    {activeReturn.order_code || activeReturn.order_id.slice(0, 8)}
                  </SheetTitle>
                  <StatusBadge tone={adminReturnStatusTone(activeReturn.status)}>
                    {getAdminReturnStatusMeta(activeReturn.status).label}
                  </StatusBadge>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <SheetDescription className="tabular-nums">
                    Mã yêu cầu {activeReturn.id.slice(0, 12)}
                    {activeReturn.created_at
                      ? ` · Tạo lúc ${formatDateTimeVi(activeReturn.created_at)}`
                      : ""}
                  </SheetDescription>
                  {activeIndex >= 0 && (
                    <div className="flex items-center gap-1">
                      <Button
                        type="button"
                        variant="outline"
                        size="icon-xs"
                        disabled={activeIndex <= 0}
                        onClick={() => stepSelection(-1)}
                        aria-label="Hồ sơ trước (K)"
                      >
                        <ChevronLeft className="size-3.5" aria-hidden="true" />
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        size="icon-xs"
                        disabled={activeIndex >= filteredItems.length - 1}
                        onClick={() => stepSelection(1)}
                        aria-label="Hồ sơ tiếp theo (J)"
                      >
                        <ChevronRight className="size-3.5" aria-hidden="true" />
                      </Button>
                    </div>
                  )}
                </div>
              </SheetHeader>
              {renderInspector(activeReturn)}
            </>
          ) : null}
        </SheetContent>
      </Sheet>
    </div>
  );
}

export function AdminReturnsClient(props: AdminReturnsClientProps) {
  return (
    <Suspense fallback={<AdminSuspenseFallback title="Khiếu nại & trả hàng/hoàn tiền" />}>
      <AdminStateGate
        title="Khiếu nại & trả hàng/hoàn tiền"
        emptyTitle="Chưa có yêu cầu trả hàng hoặc khiếu nại"
        emptyMessage="Hồ sơ tranh chấp từ khách hàng sẽ xuất hiện tại đây."
        errorTitle="Không thể tải danh sách khiếu nại"
        errorMessage="Dịch vụ đơn hàng tạm gián đoạn. Vui lòng thử lại."
        loadingRows={5}
      >
        {({ initialQuery, initialSelected }) => (
          <ReturnsWorkspace
            {...props}
            initialQuery={initialQuery}
            initialSelected={initialSelected}
          />
        )}
      </AdminStateGate>
    </Suspense>
  );
}
