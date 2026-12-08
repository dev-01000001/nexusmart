"use client";

import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ChevronLeft,
  ChevronRight,
  Download,
  ExternalLink,
  FileText,
  Loader2,
  RefreshCw,
  Search,
  Store,
} from "lucide-react";
import {
  EmptyState,
  ErrorState,
  IndexRowCard,
  IndexTable,
  MetricStrip,
  PageHeader,
  StatusBadge,
  bankAccountStatusTone,
} from "@/components/app";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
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
import { roleHasCapability } from "@/lib/admin-rbac";
import { ApiError, api, getErrorMessage } from "@/lib/api";
import { formatDateTimeVi, formatInt } from "@/lib/format";
import type {
  GatewayShop,
  GatewayShopBankAccount,
  GatewayShopBankAccountResponse,
  GatewayUser,
  PaginatedResponse,
} from "@/lib/gateway-types";
import { cn } from "@/lib/utils";
import { EMPTY_DASH, formatShortTimeDateVi } from "./adminMeta";
import { AdminStateGate, AdminSuspenseFallback } from "./AdminStateGate";
import { useAdminContext } from "./AdminShell";
import {
  AdminConfirmActionDialog,
  AdminDetailField,
  AdminDetailGrid,
  AdminKbdHint,
  AdminPaginationBar,
  hasOpenRadixDialog,
  isEditableTarget,
} from "./ops/AdminOpsPrimitives";
import { adminShopStatusTone } from "./ops/adminTones";
import {
  ADMIN_SHOPS_PAGE_SIZE,
  DEFAULT_ADMIN_SHOPS_SORT,
  buildAdminShopLookupQuery,
  buildAdminShopsQuery,
  buildAdminShopTabCountsQuery,
  clampShopsPage,
  createEmptyShopTabCounts,
  normalizeShopTabCounts,
  resolveEmptyPageReset,
  resolveShopStepAction,
  truncateAdminShopsKeyword,
  type ShopFilterTab,
  type ShopSortKey,
  type ShopTabCounts,
} from "./AdminShopsHelpers";
import {
  buildKycBffUrl,
  getShopViolationKindMeta,
  getShopViolationRefHref,
  getShopViolationRefLabel,
  normalizeShopViolationsPage,
  parseKycDocKey,
  type ShopViolationDTO,
  type ShopViolationsPage,
} from "../seller/sellerKycHelpers";
import {
  type AdminShopOwnerState,
  buildAdminBankReviewPayload,
  canApproveShop,
  canReviewShopStatus,
  fetchShopOwnerById,
  getAdminShopStatusMeta,
  getDisplayedOwnerFullName,
  isAdminReviewConflictError,
  submitAdminShopReviewDecision,
} from "./types";

export interface AdminShopsClientProps {
  initialShops: GatewayShop[];
  initialTotal?: number;
  initialTabCounts?: ShopTabCounts;
  loadError: string | null;
}

type PendingShopDecisionConfirm = {
  shop: GatewayShop;
  decision: "APPROVE" | "REJECT";
};

type PendingBankDecisionConfirm = {
  shop: GatewayShop;
  bankAccount: GatewayShopBankAccount;
  decision: "APPROVE" | "REJECT";
};

function ShopApprovalContent({
  initialShops,
  initialTotal,
  initialTabCounts,
  loadError,
  initialQuery,
  initialSelected,
}: AdminShopsClientProps & {
  initialQuery: string;
  initialSelected: string | null;
}) {
  const router = useRouter();
  const { user, showToast } = useAdminContext();
  const role = user.role;

  const canReviewShop = roleHasCapability(role, "shops.review");
  const canReadBank = roleHasCapability(role, "shops.bank.read");
  const canReviewBank = roleHasCapability(role, "shops.bank.review");
  const canRequestSuspend = roleHasCapability(role, "shops.suspend.request");
  const canUnsuspend = roleHasCapability(role, "shops.unsuspend");
  const canReadUsers = roleHasCapability(role, "users.read");

  const [shops, setShops] = useState<GatewayShop[]>(initialShops);
  const [totalItems, setTotalItems] = useState<number>(initialTotal ?? initialShops.length);
  const [tabCounts, setTabCounts] = useState<ShopTabCounts>(() =>
    normalizeShopTabCounts(initialTabCounts, {
      ...createEmptyShopTabCounts(),
      all: initialTotal ?? initialShops.length,
    })
  );
  const [refreshing, setRefreshing] = useState(false);

  const [activeTab, setActiveTab] = useState<ShopFilterTab>("all");
  const [query, setQuery] = useState(initialQuery);
  const [debouncedQuery, setDebouncedQuery] = useState(() =>
    truncateAdminShopsKeyword(initialQuery)
  );
  const [sortBy, setSortBy] = useState<ShopSortKey>(DEFAULT_ADMIN_SHOPS_SORT);
  const [page, setPage] = useState(1);
  const cleanInitialSelected = (initialSelected ?? "").trim() || null;
  const [selectedId, setSelectedId] = useState<string | null>(cleanInitialSelected);
  const [selectedShopSnapshot, setSelectedShopSnapshot] = useState<GatewayShop | null>(() =>
    cleanInitialSelected ? (initialShops.find((s) => s.id === cleanInitialSelected) ?? null) : null
  );
  const [drawerOpen, setDrawerOpen] = useState(
    Boolean(cleanInitialSelected && initialShops.some((s) => s.id === cleanInitialSelected))
  );

  const [reasonDrafts, setReasonDrafts] = useState<Record<string, string>>({});
  const [reasonErrorId, setReasonErrorId] = useState<string | null>(null);
  const [submittingByShopId, setSubmittingByShopId] = useState<Record<string, boolean>>({});
  const [conflictNoticeByShopId, setConflictNoticeByShopId] = useState<Record<string, string>>({});
  const [confirmShopDecision, setConfirmShopDecision] = useState<PendingShopDecisionConfirm | null>(
    null
  );

  // Owner lookup for D6 expected_owner_name optimistic lock
  const [ownerByUserId, setOwnerByUserId] = useState<Record<string, AdminShopOwnerState>>({});

  // Bank account inspection & review
  const [bankByShopId, setBankByShopId] = useState<
    Record<string, { loading: boolean; account: GatewayShopBankAccount | null; error?: string }>
  >({});
  const [bankReasonDrafts, setBankReasonDrafts] = useState<Record<string, string>>({});
  const [bankSubmittingByShopId, setBankSubmittingByShopId] = useState<Record<string, boolean>>({});
  const [confirmBankDecision, setConfirmBankDecision] = useState<PendingBankDecisionConfirm | null>(
    null
  );

  // Shop violations history (UC-A02 / UC-S04)
  const [violationsByShopId, setViolationsByShopId] = useState<
    Record<string, { loading: boolean; items: ShopViolationDTO[]; total: number; error?: string }>
  >({});

  // 2-person suspension request & unsuspension
  const [suspendReasonDrafts, setSuspendReasonDrafts] = useState<Record<string, string>>({});
  const [suspendBusyByShopId, setSuspendBusyByShopId] = useState<Record<string, boolean>>({});
  const [confirmSuspendShop, setConfirmSuspendShop] = useState<GatewayShop | null>(null);
  const [confirmUnsuspendShop, setConfirmUnsuspendShop] = useState<GatewayShop | null>(null);

  const ownerReqSeqRef = useRef<Record<string, number>>({});
  const bankReqSeqRef = useRef<Record<string, number>>({});
  const violationsReqSeqRef = useRef<Record<string, number>>({});
  const ownerByUserIdRef = useRef(ownerByUserId);
  const bankByShopIdRef = useRef(bankByShopId);
  const violationsByShopIdRef = useRef(violationsByShopId);
  ownerByUserIdRef.current = ownerByUserId;
  bankByShopIdRef.current = bankByShopId;
  violationsByShopIdRef.current = violationsByShopId;

  const fetchSeqRef = useRef(0);
  const abortControllerRef = useRef<AbortController | null>(null);
  const tabCountsSeqRef = useRef(0);
  const tabCountsAbortRef = useRef<AbortController | null>(null);
  const selectedLookupAbortRef = useRef<AbortController | null>(null);
  const deepLinkHandledRef = useRef<string | null>(
    cleanInitialSelected && initialShops.some((s) => s.id === cleanInitialSelected)
      ? cleanInitialSelected
      : null
  );
  const selectedIdRef = useRef(selectedId);
  selectedIdRef.current = selectedId;
  const didSkipInitialFetchRef = useRef(false);
  const didSkipInitialTabCountsRef = useRef(false);
  const pendingEdgeSelectRef = useRef<"first" | "last" | null>(null);

  // Deep-link `/admin/shops?selected=<id>` when the target shop is not on page 1:
  // look it up via exact-UUID keyword query without altering the visible table filters.
  useEffect(() => {
    const cleanId = cleanInitialSelected;
    if (!cleanId || deepLinkHandledRef.current === cleanId) return;
    const qs = buildAdminShopLookupQuery(cleanId);
    if (!qs) return;

    selectedLookupAbortRef.current?.abort();
    const controller = new AbortController();
    selectedLookupAbortRef.current = controller;

    void api<PaginatedResponse<GatewayShop>>(`/api/admin/shops?${qs}`, {
      signal: controller.signal,
    })
      .then((res) => {
        if (controller.signal.aborted) return;
        deepLinkHandledRef.current = cleanId;
        if (selectedIdRef.current !== cleanId) return;
        const matched = (res.items ?? []).find((s) => s.id === cleanId) ?? null;
        if (matched) {
          setSelectedId(matched.id);
          setSelectedShopSnapshot(matched);
          setDrawerOpen(true);
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          deepLinkHandledRef.current = cleanId;
        }
      });

    return () => {
      controller.abort();
    };
  }, [cleanInitialSelected]);

  // Debounce server-side keyword search (~300ms) and reset to page 1.
  useEffect(() => {
    const clean = truncateAdminShopsKeyword(query);
    if (clean === debouncedQuery) return;
    const timer = window.setTimeout(() => {
      pendingEdgeSelectRef.current = null;
      setDebouncedQuery(clean);
      setPage(1);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [query, debouncedQuery]);

  const reloadTabCounts = useCallback(async (keyword?: string) => {
    tabCountsAbortRef.current?.abort();
    const controller = new AbortController();
    tabCountsAbortRef.current = controller;
    const seq = ++tabCountsSeqRef.current;
    try {
      const qs = buildAdminShopTabCountsQuery(keyword);
      const res = await api<{ tab_counts?: Partial<ShopTabCounts> }>(`/api/admin/shops?${qs}`, {
        signal: controller.signal,
      });
      if (seq !== tabCountsSeqRef.current) return;
      if (res?.tab_counts) {
        setTabCounts((prev) => normalizeShopTabCounts(res.tab_counts, prev));
      }
    } catch {
      // Non-fatal tab badge refresh failure (including AbortError).
    }
  }, []);

  const fetchShopsPage = useCallback(
    async (opts: {
      tab: ShopFilterTab;
      keyword: string;
      sort: ShopSortKey;
      page: number;
      selectEdge?: "first" | "last" | null;
    }): Promise<GatewayShop[] | null> => {
      abortControllerRef.current?.abort();
      const controller = new AbortController();
      abortControllerRef.current = controller;
      const seq = ++fetchSeqRef.current;

      setRefreshing(true);
      try {
        const qs = buildAdminShopsQuery({
          tab: opts.tab,
          keyword: opts.keyword,
          sort: opts.sort,
          page: opts.page,
          pageSize: ADMIN_SHOPS_PAGE_SIZE,
        });
        const res = await api<PaginatedResponse<GatewayShop>>(`/api/admin/shops?${qs}`, {
          signal: controller.signal,
        });
        if (seq !== fetchSeqRef.current) return null;

        const nextItems = res.items ?? [];
        const nextTotal =
          typeof res.total === "number" ? Math.max(0, Math.trunc(res.total)) : nextItems.length;

        const resetPage = resolveEmptyPageReset(
          opts.page,
          nextItems.length,
          nextTotal,
          ADMIN_SHOPS_PAGE_SIZE
        );
        if (resetPage !== null) {
          pendingEdgeSelectRef.current = null;
          setShops([]);
          setTotalItems(nextTotal);
          setTabCounts((prev) => ({ ...prev, [opts.tab]: nextTotal }));
          setPage(resetPage);
          return null;
        }

        setShops(nextItems);
        setTotalItems(nextTotal);
        setTabCounts((prev) => ({ ...prev, [opts.tab]: nextTotal }));

        const edge = opts.selectEdge ?? pendingEdgeSelectRef.current;
        if (edge) {
          pendingEdgeSelectRef.current = null;
          if (nextItems.length > 0) {
            const target = edge === "first" ? nextItems[0] : nextItems[nextItems.length - 1];
            setSelectedId(target.id);
            setSelectedShopSnapshot(target);
          }
        }
        return nextItems;
      } catch (err) {
        if (controller.signal.aborted || seq !== fetchSeqRef.current) return null;
        showToast(getErrorMessage(err, "Không thể tải danh sách cửa hàng. Vui lòng thử lại."));
        return null;
      } finally {
        if (seq === fetchSeqRef.current) {
          setRefreshing(false);
        }
      }
    },
    [showToast]
  );

  useEffect(() => {
    if (
      !didSkipInitialFetchRef.current &&
      activeTab === "all" &&
      debouncedQuery === "" &&
      sortBy === DEFAULT_ADMIN_SHOPS_SORT &&
      page === 1
    ) {
      didSkipInitialFetchRef.current = true;
      return;
    }
    didSkipInitialFetchRef.current = true;
    void fetchShopsPage({ tab: activeTab, keyword: debouncedQuery, sort: sortBy, page });
  }, [activeTab, debouncedQuery, sortBy, page, fetchShopsPage]);

  useEffect(() => {
    if (!didSkipInitialTabCountsRef.current && debouncedQuery === "") {
      didSkipInitialTabCountsRef.current = true;
      return;
    }
    didSkipInitialTabCountsRef.current = true;
    void reloadTabCounts(debouncedQuery);
  }, [debouncedQuery, reloadTabCounts]);

  useEffect(() => {
    return () => {
      abortControllerRef.current?.abort();
      tabCountsAbortRef.current?.abort();
      selectedLookupAbortRef.current?.abort();
    };
  }, []);

  const loadShops = useCallback(async () => {
    await Promise.all([
      fetchShopsPage({ tab: activeTab, keyword: debouncedQuery, sort: sortBy, page }),
      reloadTabCounts(debouncedQuery),
    ]);
  }, [activeTab, debouncedQuery, sortBy, page, fetchShopsPage, reloadTabCounts]);

  const loadShopOwner = useCallback(
    async (ownerUserId: string) => {
      const cleanId = (ownerUserId ?? "").trim();
      if (!cleanId || !canReadUsers) return;
      const seq = (ownerReqSeqRef.current[cleanId] ?? 0) + 1;
      ownerReqSeqRef.current[cleanId] = seq;
      setOwnerByUserId((prev) => ({
        ...prev,
        [cleanId]: { loading: true, user: prev[cleanId]?.user ?? null },
      }));
      try {
        const matched = await fetchShopOwnerById(cleanId, (path) =>
          api<PaginatedResponse<GatewayUser>>(`/api/${path.replace(/^\/+/, "")}`)
        );
        if (ownerReqSeqRef.current[cleanId] !== seq) return;
        if (matched && matched.full_name.trim()) {
          setOwnerByUserId((prev) => ({
            ...prev,
            [cleanId]: { loading: false, user: matched },
          }));
        } else {
          setOwnerByUserId((prev) => ({
            ...prev,
            [cleanId]: {
              loading: false,
              user: null,
              error: "Không thể tra cứu họ tên chủ cửa hàng để đối chiếu.",
            },
          }));
        }
      } catch (err) {
        if (ownerReqSeqRef.current[cleanId] !== seq) return;
        setOwnerByUserId((prev) => ({
          ...prev,
          [cleanId]: {
            loading: false,
            user: null,
            error: getErrorMessage(err, "Không thể tải họ tên chủ cửa hàng. Vui lòng thử lại."),
          },
        }));
      }
    },
    [canReadUsers]
  );

  const loadShopBankAccount = useCallback(async (shopId: string) => {
    const seq = (bankReqSeqRef.current[shopId] ?? 0) + 1;
    bankReqSeqRef.current[shopId] = seq;
    setBankByShopId((prev) => ({
      ...prev,
      [shopId]: { loading: true, account: prev[shopId]?.account ?? null },
    }));
    try {
      const res = await api<GatewayShopBankAccountResponse>(
        `/api/admin/shops/${encodeURIComponent(shopId)}/bank-account`
      );
      if (bankReqSeqRef.current[shopId] !== seq) return;
      setBankByShopId((prev) => ({
        ...prev,
        [shopId]: { loading: false, account: res?.bank_account ?? null },
      }));
    } catch (err) {
      if (bankReqSeqRef.current[shopId] !== seq) return;
      if (err instanceof ApiError && err.status === 404) {
        setBankByShopId((prev) => ({
          ...prev,
          [shopId]: { loading: false, account: null },
        }));
        return;
      }
      setBankByShopId((prev) => ({
        ...prev,
        [shopId]: {
          loading: false,
          account: null,
          error: getErrorMessage(
            err,
            "Không thể tải thông tin tài khoản ngân hàng của cửa hàng. Vui lòng thử lại."
          ),
        },
      }));
    }
  }, []);

  const loadShopViolations = useCallback(async (shopId: string) => {
    const seq = (violationsReqSeqRef.current[shopId] ?? 0) + 1;
    violationsReqSeqRef.current[shopId] = seq;
    setViolationsByShopId((prev) => ({
      ...prev,
      [shopId]: {
        loading: true,
        items: prev[shopId]?.items ?? [],
        total: prev[shopId]?.total ?? 0,
      },
    }));
    try {
      const res = await api<ShopViolationsPage>(
        `/api/admin/shops/${encodeURIComponent(shopId)}/violations?page=1&page_size=20`
      );
      if (violationsReqSeqRef.current[shopId] !== seq) return;
      const normalized = normalizeShopViolationsPage(res);
      setViolationsByShopId((prev) => ({
        ...prev,
        [shopId]: { loading: false, items: normalized.items, total: normalized.total },
      }));
    } catch (err) {
      if (violationsReqSeqRef.current[shopId] !== seq) return;
      setViolationsByShopId((prev) => ({
        ...prev,
        [shopId]: {
          loading: false,
          items: prev[shopId]?.items ?? [],
          total: prev[shopId]?.total ?? 0,
          error: getErrorMessage(
            err,
            "Không thể tải danh sách vi phạm của cửa hàng. Vui lòng thử lại."
          ),
        },
      }));
    }
  }, []);

  const counts = tabCounts;
  const visibleShops = shops;

  const { page: safePage, totalPages } = useMemo(
    () => clampShopsPage(page, totalItems, ADMIN_SHOPS_PAGE_SIZE),
    [page, totalItems]
  );

  const activeIndex = useMemo(() => {
    if (!selectedId) return -1;
    return visibleShops.findIndex((s) => s.id === selectedId);
  }, [visibleShops, selectedId]);

  const activeShop = useMemo(() => {
    if (!selectedId) return null;
    return (
      visibleShops.find((s) => s.id === selectedId) ??
      shops.find((s) => s.id === selectedId) ??
      (selectedShopSnapshot?.id === selectedId ? selectedShopSnapshot : null)
    );
  }, [visibleShops, shops, selectedId, selectedShopSnapshot]);

  const activeShopId = drawerOpen ? (activeShop?.id ?? null) : null;
  const activeOwnerId = drawerOpen ? (activeShop?.owner_user_id ?? "") : "";

  useEffect(() => {
    if (!activeShopId || !canReadBank) return;
    const existing = bankByShopIdRef.current[activeShopId];
    if (existing && !existing.error) return;
    void loadShopBankAccount(activeShopId);
  }, [activeShopId, canReadBank, loadShopBankAccount]);

  useEffect(() => {
    if (!activeShopId) return;
    const existing = violationsByShopIdRef.current[activeShopId];
    if (existing && !existing.error) return;
    void loadShopViolations(activeShopId);
  }, [activeShopId, loadShopViolations]);

  useEffect(() => {
    if (!activeOwnerId || !canReadUsers) return;
    const existing = ownerByUserIdRef.current[activeOwnerId];
    if (existing && !existing.error) return;
    void loadShopOwner(activeOwnerId);
  }, [activeOwnerId, canReadUsers, loadShopOwner]);

  useEffect(() => {
    if (!activeShop && drawerOpen) {
      setDrawerOpen(false);
    }
  }, [activeShop, drawerOpen]);

  const openShopSheet = useCallback((shop: GatewayShop) => {
    pendingEdgeSelectRef.current = null;
    selectedLookupAbortRef.current?.abort();
    setReasonErrorId(null);
    setSelectedId(shop.id);
    setSelectedShopSnapshot(shop);
    setDrawerOpen(true);
  }, []);

  const stepSelection = useCallback(
    (delta: 1 | -1) => {
      const action = resolveShopStepAction({
        activeIndex,
        pageLength: visibleShops.length,
        page: safePage,
        totalPages,
        delta,
      });
      if (action.kind === "select") {
        const nextShop = visibleShops[action.index];
        if (!nextShop) return;
        setReasonErrorId(null);
        setSelectedId(nextShop.id);
        setSelectedShopSnapshot(nextShop);
      } else if (action.kind === "page") {
        pendingEdgeSelectRef.current = action.edge;
        setReasonErrorId(null);
        setPage(action.page);
      }
    },
    [visibleShops, activeIndex, safePage, totalPages]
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

  if (loadError) {
    return (
      <div className="space-y-5">
        <PageHeader title="Duyệt cửa hàng" />
        <ErrorState
          title="Không thể tải hồ sơ cửa hàng"
          description={loadError}
          onRetry={() => router.refresh()}
        />
      </div>
    );
  }

  const handleRefreshAll = async () => {
    const tasks: Array<Promise<unknown>> = [loadShops()];
    if (activeShopId && canReadBank) tasks.push(loadShopBankAccount(activeShopId));
    if (activeOwnerId && canReadUsers) tasks.push(loadShopOwner(activeOwnerId));
    await Promise.all(tasks);
  };

  const handleDecisionRequest = (
    shop: GatewayShop,
    decision: "APPROVE" | "REQUEST_INFO" | "REJECT"
  ) => {
    if (!canReviewShop || submittingByShopId[shop.id]) return;
    if (!canReviewShopStatus(shop.status)) return;
    const noteText = (reasonDrafts[shop.id] ?? "").trim();
    if ((decision === "REJECT" || decision === "REQUEST_INFO") && !noteText) {
      setReasonErrorId(shop.id);
      return;
    }
    const ownerState = shop.owner_user_id ? ownerByUserId[shop.owner_user_id] : undefined;
    if (decision === "APPROVE" && !canApproveShop(shop.status, ownerState)) {
      return;
    }
    setReasonErrorId(null);
    if (decision === "APPROVE" || decision === "REJECT") {
      setConfirmShopDecision({ shop, decision });
      return;
    }
    void handleDecision(shop, decision);
  };

  const handleDecision = async (
    shop: GatewayShop,
    decision: "APPROVE" | "REQUEST_INFO" | "REJECT"
  ) => {
    if (!canReviewShop || submittingByShopId[shop.id]) return;
    if (!canReviewShopStatus(shop.status)) return;
    const noteText = (reasonDrafts[shop.id] ?? "").trim();
    if ((decision === "REJECT" || decision === "REQUEST_INFO") && !noteText) {
      setReasonErrorId(shop.id);
      setConfirmShopDecision(null);
      return;
    }
    const ownerState = shop.owner_user_id ? ownerByUserId[shop.owner_user_id] : undefined;
    if (decision === "APPROVE" && !canApproveShop(shop.status, ownerState)) {
      setConfirmShopDecision(null);
      return;
    }
    const displayedOwnerName = getDisplayedOwnerFullName(ownerState);
    setReasonErrorId(null);
    setConflictNoticeByShopId((prev) => {
      if (!prev[shop.id]) return prev;
      const next = { ...prev };
      delete next[shop.id];
      return next;
    });
    setSubmittingByShopId((prev) => ({ ...prev, [shop.id]: true }));
    try {
      const outcome = await submitAdminShopReviewDecision({
        shopId: shop.id,
        decision,
        reason: noteText,
        displayedOwnerName,
        postReview: (path, payload) =>
          api<{ shop: GatewayShop }>(`/api/${path.replace(/^\/+/, "")}`, {
            method: "POST",
            json: payload,
          }),
        onConflictReload: async () => {
          const tasks: Array<Promise<unknown>> = [loadShops()];
          if (canReadBank) tasks.push(loadShopBankAccount(shop.id));
          if (shop.owner_user_id && canReadUsers) tasks.push(loadShopOwner(shop.owner_user_id));
          await Promise.all(tasks);
        },
      });
      setConfirmShopDecision(null);
      if (outcome.status === "blocked_missing_owner") return;
      if (outcome.status === "conflict") {
        setConflictNoticeByShopId((prev) => ({ ...prev, [shop.id]: outcome.message }));
        showToast(outcome.message);
        return;
      }
      if (outcome.shop) {
        setShops((prev) => prev.map((item) => (item.id === shop.id ? outcome.shop! : item)));
        setSelectedShopSnapshot(outcome.shop);
      }
      await loadShops();
      setReasonDrafts((prev) => ({ ...prev, [shop.id]: "" }));
      const msg =
        decision === "APPROVE"
          ? `Đã phê duyệt cửa hàng "${shop.name}".`
          : decision === "REQUEST_INFO"
            ? `Đã yêu cầu bổ sung hồ sơ cho "${shop.name}".`
            : `Đã từ chối hồ sơ "${shop.name}".`;
      showToast(msg);
      router.refresh();
    } catch (err) {
      setConfirmShopDecision(null);
      showToast(
        getErrorMessage(err, "Không thể cập nhật kết quả thẩm định cửa hàng. Vui lòng thử lại.")
      );
    } finally {
      setSubmittingByShopId((prev) => {
        const next = { ...prev };
        delete next[shop.id];
        return next;
      });
    }
  };

  const handleRequestSuspendClick = (shop: GatewayShop) => {
    if (!canRequestSuspend || suspendBusyByShopId[shop.id]) return;
    const reason = (suspendReasonDrafts[shop.id] ?? "").trim();
    if (reason.length < 4) {
      showToast("Vui lòng nhập lý do đề xuất tạm khóa cửa hàng (tối thiểu 4 ký tự).");
      return;
    }
    setConfirmSuspendShop(shop);
  };

  const handleConfirmSuspendRequest = async (shop: GatewayShop) => {
    if (!canRequestSuspend || suspendBusyByShopId[shop.id]) return;
    const reason = (suspendReasonDrafts[shop.id] ?? "").trim();
    if (reason.length < 4) {
      setConfirmSuspendShop(null);
      return;
    }
    setSuspendBusyByShopId((prev) => ({ ...prev, [shop.id]: true }));
    try {
      await api(`/api/admin/shops/${encodeURIComponent(shop.id)}/suspend`, {
        method: "POST",
        json: { reason },
      });
      setSuspendReasonDrafts((prev) => ({ ...prev, [shop.id]: "" }));
      setConfirmSuspendShop(null);
      showToast(`Đã gửi yêu cầu tạm khóa cửa hàng "${shop.name}" sang hàng đợi phê duyệt 2 người.`);
      await loadShops();
      router.refresh();
    } catch (err) {
      if (
        err instanceof ApiError &&
        (err.status === 409 || err.code === "ALREADY_EXISTS") &&
        (!err.message || err.message === "Thông tin đã tồn tại trong hệ thống.")
      ) {
        showToast("Cửa hàng này đã có yêu cầu tạm khóa đang chờ phê duyệt.");
      } else {
        showToast(
          getErrorMessage(err, "Không thể tạo yêu cầu tạm khóa cửa hàng. Vui lòng thử lại.")
        );
      }
      setConfirmSuspendShop(null);
    } finally {
      setSuspendBusyByShopId((prev) => {
        const next = { ...prev };
        delete next[shop.id];
        return next;
      });
    }
  };

  const handleRequestUnsuspendClick = (shop: GatewayShop) => {
    if (!canUnsuspend || suspendBusyByShopId[shop.id]) return;
    const reason = (suspendReasonDrafts[shop.id] ?? "").trim();
    if (reason.length < 4) {
      showToast("Vui lòng nhập lý do mở khóa cửa hàng (tối thiểu 4 ký tự).");
      return;
    }
    setConfirmUnsuspendShop(shop);
  };

  const handleUnsuspendShop = async (shop: GatewayShop) => {
    if (!canUnsuspend || suspendBusyByShopId[shop.id]) return;
    const reason = (suspendReasonDrafts[shop.id] ?? "").trim();
    if (reason.length < 4) {
      setConfirmUnsuspendShop(null);
      return;
    }
    setSuspendBusyByShopId((prev) => ({ ...prev, [shop.id]: true }));
    try {
      const res = await api<{ shop?: GatewayShop }>(
        `/api/admin/shops/${encodeURIComponent(shop.id)}/unsuspend`,
        {
          method: "POST",
          json: { reason },
        }
      );
      if (res?.shop) {
        setShops((prev) => prev.map((item) => (item.id === shop.id ? res.shop! : item)));
        setSelectedShopSnapshot(res.shop);
      }
      await loadShops();
      setSuspendReasonDrafts((prev) => ({ ...prev, [shop.id]: "" }));
      setConfirmUnsuspendShop(null);
      showToast(`Đã mở khóa cửa hàng "${shop.name}".`);
      router.refresh();
    } catch (err) {
      setConfirmUnsuspendShop(null);
      showToast(getErrorMessage(err, "Không thể mở khóa cửa hàng. Vui lòng thử lại."));
    } finally {
      setSuspendBusyByShopId((prev) => {
        const next = { ...prev };
        delete next[shop.id];
        return next;
      });
    }
  };

  const handleBankReviewRequest = (
    shop: GatewayShop,
    bankAccount: GatewayShopBankAccount,
    decision: "APPROVE" | "REJECT"
  ) => {
    if (!canReviewBank || bankSubmittingByShopId[shop.id]) return;
    const reason = (bankReasonDrafts[shop.id] ?? "").trim();
    if (decision === "REJECT" && reason.length < 3) {
      showToast("Vui lòng nhập lý do từ chối tài khoản ngân hàng (tối thiểu 3 ký tự).");
      return;
    }
    setConfirmBankDecision({ shop, bankAccount, decision });
  };

  const handleBankReview = async (
    shop: GatewayShop,
    bankAccount: GatewayShopBankAccount,
    decision: "APPROVE" | "REJECT"
  ) => {
    if (!canReviewBank || bankSubmittingByShopId[shop.id]) return;
    const reason = (bankReasonDrafts[shop.id] ?? "").trim();
    if (decision === "REJECT" && reason.length < 3) {
      showToast("Vui lòng nhập lý do từ chối tài khoản ngân hàng (tối thiểu 3 ký tự).");
      setConfirmBankDecision(null);
      return;
    }
    let payload: ReturnType<typeof buildAdminBankReviewPayload>;
    try {
      payload = buildAdminBankReviewPayload({
        bankAccountId: bankAccount.id,
        decision,
        reason,
      });
    } catch {
      const staleMsg =
        "Dữ liệu đã thay đổi — thiếu mã bản ghi tài khoản ngân hàng. Hệ thống đã tải lại thông tin mới nhất.";
      setConflictNoticeByShopId((prev) => ({ ...prev, [shop.id]: staleMsg }));
      showToast(staleMsg);
      setConfirmBankDecision(null);
      await loadShopBankAccount(shop.id);
      return;
    }
    setConflictNoticeByShopId((prev) => {
      if (!prev[shop.id]) return prev;
      const next = { ...prev };
      delete next[shop.id];
      return next;
    });
    setBankSubmittingByShopId((prev) => ({ ...prev, [shop.id]: true }));
    try {
      const res = await api<GatewayShopBankAccountResponse>(
        `/api/admin/shops/${encodeURIComponent(shop.id)}/bank-account/review`,
        {
          method: "POST",
          json: payload,
        }
      );
      bankReqSeqRef.current[shop.id] = (bankReqSeqRef.current[shop.id] ?? 0) + 1;
      setBankByShopId((prev) => ({
        ...prev,
        [shop.id]: { loading: false, account: res?.bank_account ?? null },
      }));
      setBankReasonDrafts((prev) => ({ ...prev, [shop.id]: "" }));
      setConfirmBankDecision(null);
      await loadShops();
      showToast(
        decision === "APPROVE"
          ? `Đã phê duyệt tài khoản ngân hàng của "${shop.name}".`
          : `Đã từ chối tài khoản ngân hàng của "${shop.name}".`
      );
      router.refresh();
    } catch (err) {
      setConfirmBankDecision(null);
      if (isAdminReviewConflictError(err)) {
        const conflictMsg =
          "Dữ liệu đã thay đổi — tài khoản ngân hàng vừa được cập nhật hoặc không còn chờ duyệt. Hệ thống đã tải lại thông tin mới nhất, vui lòng kiểm tra lại.";
        setConflictNoticeByShopId((prev) => ({ ...prev, [shop.id]: conflictMsg }));
        showToast(conflictMsg);
        await Promise.all([loadShopBankAccount(shop.id), loadShops()]);
      } else {
        showToast(
          getErrorMessage(err, "Không thể xử lý thẩm định tài khoản ngân hàng. Vui lòng thử lại.")
        );
      }
    } finally {
      setBankSubmittingByShopId((prev) => {
        const next = { ...prev };
        delete next[shop.id];
        return next;
      });
    }
  };

  const renderInspectorBody = (shop: GatewayShop) => {
    const draftValue = reasonDrafts[shop.id] ?? "";
    const showReasonError = reasonErrorId === shop.id;
    const isBusy = Boolean(submittingByShopId[shop.id]);
    const ownerState = shop.owner_user_id ? ownerByUserId[shop.owner_user_id] : undefined;
    const ownerUser = ownerState?.user ?? null;
    const displayedOwnerName = getDisplayedOwnerFullName(ownerState);
    const isPendingShop = canReviewShopStatus(shop.status);
    const canApprove = canApproveShop(shop.status, ownerState);
    const conflictNotice = conflictNoticeByShopId[shop.id];

    const bankState = bankByShopId[shop.id];
    const bankAcc = bankState?.account ?? null;
    const bankBusy = Boolean(bankSubmittingByShopId[shop.id]);
    const violationState = violationsByShopId[shop.id];
    const violationItems = violationState?.items ?? [];
    const violationTotal = violationState?.total ?? 0;
    const rawKycKeys = (shop as GatewayShop & { kyc_doc_keys?: string[] }).kyc_doc_keys ?? [];
    const parsedKycDocs = rawKycKeys
      .map((key) => parseKycDocKey(key))
      .filter((doc): doc is NonNullable<ReturnType<typeof parseKycDocKey>> => doc !== null);
    const normalizedBankStatus = (bankAcc?.status ?? "").trim().toUpperCase();
    const bankStatusLabel =
      normalizedBankStatus === "VERIFIED"
        ? "Đã xác minh"
        : normalizedBankStatus === "PENDING_ADMIN_REVIEW"
          ? "Chờ duyệt"
          : normalizedBankStatus === "PENDING_OTP"
            ? "Chờ xác thực OTP"
            : normalizedBankStatus === "REJECTED"
              ? "Đã từ chối"
              : "Chờ cập nhật";

    return (
      <div key={shop.id} className="space-y-5 px-4 pb-6">
        {conflictNotice && (
          <Alert variant="destructive">
            <AlertDescription>{conflictNotice}</AlertDescription>
          </Alert>
        )}

        <AdminDetailGrid>
          <AdminDetailField label="Chủ sở hữu">
            {ownerState?.loading
              ? "Đang tải họ tên chủ cửa hàng..."
              : displayedOwnerName
                ? `${displayedOwnerName}${ownerUser?.email ? ` (${ownerUser.email})` : ""}`
                : shop.owner_user_id || EMPTY_DASH}
          </AdminDetailField>
          <AdminDetailField label="Số điện thoại liên hệ" mono>
            {shop.contact_phone || EMPTY_DASH}
          </AdminDetailField>
          <AdminDetailField label="Giấy phép kinh doanh / hồ sơ" wide>
            {parsedKycDocs.length > 0 ? (
              <div className="space-y-2.5 pt-0.5">
                {shop.business_license_doc ? (
                  <p className="text-xs text-muted-foreground">
                    Mã số / ghi chú:{" "}
                    <span className="text-foreground">{shop.business_license_doc}</span>
                  </p>
                ) : null}
                {canReviewShop ? (
                  <ul className="space-y-2">
                    {parsedKycDocs.map((doc, idx) => {
                      const viewUrl = buildKycBffUrl(doc.key, "admin");
                      const downloadUrl = buildKycBffUrl(doc.key, "admin", { download: true });
                      if (!viewUrl || !downloadUrl) return null;
                      return (
                        <li
                          key={doc.key}
                          className="flex flex-wrap items-center justify-between gap-2.5 rounded-lg border border-border bg-card p-2.5"
                        >
                          <div className="flex min-w-0 items-center gap-2.5">
                            {doc.isImage ? (
                              <a
                                href={viewUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="shrink-0"
                              >
                                <img
                                  src={viewUrl}
                                  alt={`Giấy tờ xác minh #${idx + 1}`}
                                  className="size-12 rounded-md border border-border bg-muted object-cover"
                                />
                              </a>
                            ) : (
                              <span className="flex size-12 shrink-0 items-center justify-center rounded-md border border-border bg-muted text-muted-foreground">
                                <FileText className="size-5" aria-hidden="true" />
                              </span>
                            )}
                            <div className="min-w-0">
                              <div className="truncate text-xs font-medium text-foreground">
                                Giấy tờ xác minh #{idx + 1} ({doc.ext.toUpperCase()})
                              </div>
                              <div className="truncate text-[11px] text-muted-foreground tabular-nums">
                                {doc.filename}
                              </div>
                            </div>
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5">
                            {doc.isImage ? (
                              <>
                                <Button variant="outline" size="xs" asChild>
                                  <a href={viewUrl} target="_blank" rel="noopener noreferrer">
                                    <ExternalLink className="size-3.5" aria-hidden="true" />
                                    <span>Xem ảnh</span>
                                  </a>
                                </Button>
                                <Button variant="ghost" size="xs" asChild>
                                  <a href={downloadUrl}>
                                    <Download className="size-3.5" aria-hidden="true" />
                                    <span>Tải xuống</span>
                                  </a>
                                </Button>
                              </>
                            ) : (
                              <Button variant="outline" size="xs" asChild>
                                <a href={downloadUrl}>
                                  <Download className="size-3.5" aria-hidden="true" />
                                  <span>Tải xuống</span>
                                </a>
                              </Button>
                            )}
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                ) : (
                  <p className="text-xs text-muted-foreground">
                    Đã đính kèm {formatInt(parsedKycDocs.length)} tệp giấy tờ xác minh (cần quyền
                    thẩm định cửa hàng để mở xem).
                  </p>
                )}
              </div>
            ) : (
              shop.business_license_doc || EMPTY_DASH
            )}
          </AdminDetailField>
          <AdminDetailField label="Mã cửa hàng" mono>
            {shop.id}
          </AdminDetailField>
          <AdminDetailField label="Thời điểm đăng ký" mono>
            {shop.created_at ? formatDateTimeVi(shop.created_at) : EMPTY_DASH}
          </AdminDetailField>
          <AdminDetailField label="Cập nhật gần nhất" mono>
            {shop.updated_at ? formatDateTimeVi(shop.updated_at) : EMPTY_DASH}
          </AdminDetailField>
          <AdminDetailField label="Mô tả cửa hàng" wide>
            {shop.description || EMPTY_DASH}
          </AdminDetailField>
          {shop.rejection_reason && (
            <AdminDetailField label="Ghi chú thẩm định gần nhất" wide>
              <span className="font-medium text-badge-warning-ink">{shop.rejection_reason}</span>
            </AdminDetailField>
          )}
          {shop.suspended_reason && (
            <AdminDetailField label="Lý do tạm khóa cửa hàng" wide>
              <span className="font-medium text-destructive">
                {shop.suspended_reason}
                {shop.suspended_at ? ` · Từ ${formatDateTimeVi(shop.suspended_at)}` : ""}
              </span>
            </AdminDetailField>
          )}
        </AdminDetailGrid>

        {/* Shop approval review (PENDING only, D6 expected_owner_name lock) */}
        {canReviewShop && isPendingShop && (
          <div className="space-y-3 rounded-lg border border-border bg-card p-4">
            <Field>
              <FieldLabel htmlFor={`drawer-shop-note-${shop.id}`}>
                Ghi chú thẩm định hoặc lý do từ chối
              </FieldLabel>
              <Input
                id={`drawer-shop-note-${shop.id}`}
                type="text"
                value={draftValue}
                onChange={(e) => {
                  setReasonDrafts((prev) => ({ ...prev, [shop.id]: e.target.value }));
                  if (showReasonError) setReasonErrorId(null);
                }}
                placeholder="Bắt buộc nhập lý do khi từ chối hoặc yêu cầu bổ sung..."
              />
              {showReasonError && (
                <FieldError>
                  Vui lòng nhập lý do cụ thể trước khi từ chối hoặc yêu cầu bổ sung.
                </FieldError>
              )}
            </Field>

            {!canApprove && (
              <div
                className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-muted/40 px-3 py-2 text-xs"
                role={ownerState?.loading ? "status" : "alert"}
              >
                <span
                  className={ownerState?.loading ? "text-muted-foreground" : "text-destructive"}
                >
                  {ownerState?.loading
                    ? "Đang tải họ tên chủ cửa hàng để đối chiếu..."
                    : `${ownerState?.error ?? "Chưa có họ tên chủ cửa hàng để đối chiếu."} Chưa thể phê duyệt cho đến khi họ tên chủ cửa hàng hiển thị.`}
                </span>
                {shop.owner_user_id && canReadUsers && (
                  <Button
                    type="button"
                    variant="outline"
                    size="xs"
                    disabled={ownerState?.loading}
                    onClick={() => void loadShopOwner(shop.owner_user_id)}
                  >
                    Làm mới
                  </Button>
                )}
              </div>
            )}

            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                size="sm"
                disabled={isBusy || !canApprove}
                onClick={() => handleDecisionRequest(shop, "APPROVE")}
              >
                {isBusy ? "Đang xử lý..." : "Phê duyệt"}
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={isBusy}
                onClick={() => handleDecisionRequest(shop, "REQUEST_INFO")}
              >
                Yêu cầu bổ sung
              </Button>
              <Button
                type="button"
                variant="destructive"
                size="sm"
                disabled={isBusy}
                onClick={() => handleDecisionRequest(shop, "REJECT")}
              >
                Từ chối
              </Button>
            </div>
          </div>
        )}

        {/* 2-person shop suspension request */}
        {shop.status.toUpperCase() === "ACTIVE" && canRequestSuspend && (
          <div className="space-y-3 rounded-lg border border-border bg-card p-4">
            <Field>
              <FieldLabel htmlFor={`drawer-suspend-note-${shop.id}`}>
                Đề xuất tạm khóa cửa hàng (phê duyệt 2 người)
              </FieldLabel>
              <Input
                id={`drawer-suspend-note-${shop.id}`}
                type="text"
                value={suspendReasonDrafts[shop.id] ?? ""}
                onChange={(e) =>
                  setSuspendReasonDrafts((prev) => ({ ...prev, [shop.id]: e.target.value }))
                }
                placeholder="Nhập lý do vi phạm cần tạm khóa..."
              />
            </Field>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="destructive"
                size="sm"
                disabled={Boolean(suspendBusyByShopId[shop.id])}
                onClick={() => handleRequestSuspendClick(shop)}
              >
                {suspendBusyByShopId[shop.id] ? "Đang gửi..." : "Đề xuất tạm khóa cửa hàng"}
              </Button>
            </div>
          </div>
        )}

        {/* Unsuspend shop */}
        {shop.status.toUpperCase() === "SUSPENDED" && canUnsuspend && (
          <div className="space-y-3 rounded-lg border border-border bg-card p-4">
            <Field>
              <FieldLabel htmlFor={`drawer-unsuspend-note-${shop.id}`}>Mở khóa cửa hàng</FieldLabel>
              <Input
                id={`drawer-unsuspend-note-${shop.id}`}
                type="text"
                value={suspendReasonDrafts[shop.id] ?? ""}
                onChange={(e) =>
                  setSuspendReasonDrafts((prev) => ({ ...prev, [shop.id]: e.target.value }))
                }
                placeholder="Nhập lý do mở khóa cửa hàng..."
              />
            </Field>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                size="sm"
                disabled={Boolean(suspendBusyByShopId[shop.id])}
                onClick={() => handleRequestUnsuspendClick(shop)}
              >
                {suspendBusyByShopId[shop.id] ? "Đang xử lý..." : "Mở khóa cửa hàng"}
              </Button>
            </div>
          </div>
        )}

        {/* Shop Bank Account Inspection & Approval */}
        {canReadBank && (
          <>
            <Separator />
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-foreground">
                  Tài khoản ngân hàng nhận giải ngân
                </h3>
                <div className="flex items-center gap-2">
                  {bankAcc ? (
                    <StatusBadge tone={bankAccountStatusTone(bankAcc.status)}>
                      {bankStatusLabel}
                    </StatusBadge>
                  ) : (
                    !bankState?.loading &&
                    !bankState?.error && <StatusBadge tone="neutral">Chưa khai báo</StatusBadge>
                  )}
                  <Button
                    type="button"
                    variant="outline"
                    size="xs"
                    onClick={() => void loadShopBankAccount(shop.id)}
                  >
                    Làm mới
                  </Button>
                </div>
              </div>

              {!bankState || bankState.loading ? (
                <p className="text-xs text-muted-foreground">
                  Đang tải thông tin tài khoản ngân hàng...
                </p>
              ) : bankState.error ? (
                <p className="text-xs text-destructive" role="alert">
                  {bankState.error}
                </p>
              ) : !bankAcc ? (
                <p className="text-xs text-muted-foreground">
                  Chưa khai báo tài khoản ngân hàng nhận giải ngân.
                </p>
              ) : (
                <div className="space-y-3">
                  <AdminDetailGrid>
                    <AdminDetailField label="Ngân hàng">
                      {bankAcc.bank_code} · {bankAcc.bank_name}
                    </AdminDetailField>
                    <AdminDetailField label="Số tài khoản" mono>
                      {bankAcc.account_number_masked}
                    </AdminDetailField>
                    <AdminDetailField label="Chủ tài khoản" wide>
                      {bankAcc.account_holder_name} (
                      {bankAcc.holder_name_matched
                        ? "Khớp tên chủ cửa hàng"
                        : "Khác tên chủ cửa hàng"}
                      )
                    </AdminDetailField>
                    {bankAcc.payout_locked_until && (
                      <AdminDetailField label="Tạm khóa giải ngân đến" mono wide>
                        {formatDateTimeVi(bankAcc.payout_locked_until)}
                      </AdminDetailField>
                    )}
                    {bankAcc.review_note && (
                      <AdminDetailField
                        label={
                          bankAcc.status === "REJECTED"
                            ? "Lý do từ chối ngân hàng"
                            : "Ghi chú thẩm định ngân hàng"
                        }
                        wide
                      >
                        <span
                          className={
                            bankAcc.status === "REJECTED"
                              ? "font-medium text-destructive"
                              : "text-foreground"
                          }
                        >
                          {bankAcc.review_note}
                        </span>
                      </AdminDetailField>
                    )}
                  </AdminDetailGrid>

                  {bankAcc.status === "PENDING_ADMIN_REVIEW" && canReviewBank && (
                    <div className="space-y-3 rounded-lg border border-border bg-card p-4">
                      <Field>
                        <FieldLabel htmlFor={`drawer-bank-note-${shop.id}`}>
                          Ghi chú thẩm định tài khoản ngân hàng
                        </FieldLabel>
                        <Input
                          id={`drawer-bank-note-${shop.id}`}
                          type="text"
                          value={bankReasonDrafts[shop.id] ?? ""}
                          onChange={(e) =>
                            setBankReasonDrafts((prev) => ({
                              ...prev,
                              [shop.id]: e.target.value,
                            }))
                          }
                          placeholder="Bắt buộc nhập lý do khi từ chối tài khoản ngân hàng..."
                        />
                      </Field>
                      <div className="flex flex-wrap items-center gap-2">
                        <Button
                          type="button"
                          size="sm"
                          disabled={bankBusy}
                          onClick={() => handleBankReviewRequest(shop, bankAcc, "APPROVE")}
                        >
                          {bankBusy ? "Đang xử lý..." : "Duyệt tài khoản ngân hàng"}
                        </Button>
                        <Button
                          type="button"
                          variant="destructive"
                          size="sm"
                          disabled={bankBusy}
                          onClick={() => handleBankReviewRequest(shop, bankAcc, "REJECT")}
                        >
                          Từ chối tài khoản
                        </Button>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          </>
        )}

        {/* Shop Violations (UC-A02 / UC-S04) */}
        <Separator />
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-foreground">Vi phạm của cửa hàng</h3>
            <div className="flex items-center gap-2">
              {!violationState?.loading && !violationState?.error ? (
                <StatusBadge tone={violationTotal > 0 ? "critical" : "neutral"}>
                  {violationTotal > 0 ? `${formatInt(violationTotal)} vi phạm` : "Chưa có vi phạm"}
                </StatusBadge>
              ) : null}
              <Button
                type="button"
                variant="outline"
                size="xs"
                disabled={Boolean(violationState?.loading)}
                onClick={() => void loadShopViolations(shop.id)}
              >
                Làm mới
              </Button>
            </div>
          </div>

          {!violationState || violationState.loading ? (
            <p className="text-xs text-muted-foreground">Đang tải danh sách vi phạm...</p>
          ) : violationState.error ? (
            <p className="text-xs text-destructive" role="alert">
              {violationState.error}
            </p>
          ) : violationItems.length === 0 ? (
            <p className="text-xs text-muted-foreground">
              Cửa hàng chưa ghi nhận vi phạm vận hành nào.
            </p>
          ) : (
            <ul className="space-y-2">
              {violationItems.map((v) => {
                const kindMeta = getShopViolationKindMeta(v.kind);
                const refHref = getShopViolationRefHref(v, "admin");
                const refLabel = getShopViolationRefLabel(v.ref_type);
                return (
                  <li
                    key={v.id}
                    className="space-y-1.5 rounded-lg border border-border bg-card p-3 text-xs"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <StatusBadge tone={kindMeta.tone}>{kindMeta.label}</StatusBadge>
                      <span className="text-[11px] text-muted-foreground tabular-nums">
                        {v.created_at ? formatDateTimeVi(v.created_at) : EMPTY_DASH}
                      </span>
                    </div>
                    {v.note ? <p className="text-foreground">{v.note}</p> : null}
                    <div className="flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground tabular-nums">
                      {v.ref_id ? (
                        refHref ? (
                          <Link href={refHref} className="font-medium text-brand hover:underline">
                            {refLabel}: {v.ref_id.slice(0, 12)}
                          </Link>
                        ) : (
                          <span>
                            {refLabel}: {v.ref_id.slice(0, 12)}
                          </span>
                        )
                      ) : null}
                      {v.created_by_service ? <span>· Nguồn: {v.created_by_service}</span> : null}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
          {!violationState?.loading &&
          !violationState?.error &&
          violationTotal > violationItems.length ? (
            <p className="text-[11px] text-muted-foreground tabular-nums">
              Hiển thị {formatInt(violationItems.length)} / {formatInt(violationTotal)} vi phạm gần
              nhất.
            </p>
          ) : null}
        </div>
      </div>
    );
  };

  const tabs = [
    { key: "all", label: "Tất cả", count: counts.all },
    { key: "PENDING", label: "Chờ duyệt", count: counts.PENDING },
    ...(canReadBank
      ? [
          {
            key: "BANK_REVIEW_PENDING",
            label: "Chờ duyệt tài khoản ngân hàng",
            count: counts.BANK_REVIEW_PENDING,
          },
        ]
      : []),
    { key: "ACTIVE", label: "Đang hoạt động", count: counts.ACTIVE },
    { key: "REJECTED", label: "Đã từ chối", count: counts.REJECTED },
    { key: "SUSPENDED", label: "Tạm khóa", count: counts.SUSPENDED },
  ];

  const activeShopOwnerName = activeShop?.owner_user_id
    ? getDisplayedOwnerFullName(ownerByUserId[activeShop.owner_user_id])
    : "";

  const sortByLabel =
    sortBy === "newest"
      ? "Mới đăng ký gần nhất"
      : sortBy === "name"
        ? "Tên cửa hàng (A đến Z)"
        : "Ưu tiên chờ duyệt";

  const canStepPrev = activeIndex > 0 || safePage > 1;
  const canStepNext =
    (activeIndex >= 0 && activeIndex < visibleShops.length - 1) || safePage < totalPages;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Duyệt cửa hàng"
        subtitle="Thẩm định hồ sơ mở cửa hàng, tài khoản ngân hàng và yêu cầu tạm khóa phê duyệt 2 người."
        primaryAction={
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={refreshing}
            onClick={() => void handleRefreshAll()}
          >
            <RefreshCw className={cn("size-4", refreshing && "animate-spin")} aria-hidden="true" />
            <span>{refreshing ? "Đang tải..." : "Làm mới"}</span>
          </Button>
        }
      />

      <MetricStrip
        className="md:grid-flow-row md:grid-cols-2 md:divide-x-0 lg:grid-flow-col lg:auto-cols-fr lg:divide-x"
        items={[
          { label: "Tổng cửa hàng", value: formatInt(counts.all) },
          {
            label: "Chờ duyệt hồ sơ",
            value: (
              <span className={counts.PENDING > 0 ? "text-badge-attention-ink" : undefined}>
                {formatInt(counts.PENDING)}
              </span>
            ),
          },
          ...(canReadBank
            ? [
                {
                  label: "Chờ duyệt ngân hàng",
                  value: formatInt(counts.BANK_REVIEW_PENDING),
                },
              ]
            : []),
          { label: "Đang hoạt động", value: formatInt(counts.ACTIVE) },
        ]}
      />

      <IndexTable
        tabs={tabs}
        activeTab={activeTab}
        onTabChange={(next) => {
          pendingEdgeSelectRef.current = null;
          setActiveTab(next as ShopFilterTab);
          setPage(1);
        }}
        toolbar={
          <div className="flex items-center gap-3">
            <AdminKbdHint label="chuyển hồ sơ" />
            <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground tabular-nums">
              {refreshing && (
                <Loader2 className="size-3.5 animate-spin text-brand" aria-hidden="true" />
              )}
              <span>{formatInt(totalItems)} cửa hàng</span>
            </span>
          </div>
        }
        footer={
          totalItems > 0 ? (
            <AdminPaginationBar
              page={safePage}
              totalPages={totalPages}
              totalItems={totalItems}
              itemLabel="cửa hàng"
              disabled={refreshing}
              onPageChange={(nextPage) => {
                pendingEdgeSelectRef.current = null;
                setPage(nextPage);
              }}
            />
          ) : undefined
        }
      >
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-muted/35 px-4 py-2.5">
          <div className="relative min-w-0 flex-1 sm:max-w-sm">
            <Search
              className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
              aria-hidden="true"
            />
            <Input
              type="search"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
              }}
              placeholder="Tìm theo tên hoặc đường dẫn cửa hàng..."
              aria-label="Tìm kiếm hồ sơ cửa hàng"
              className="h-9 bg-card pl-8"
            />
          </div>

          <Select
            value={sortBy}
            onValueChange={(val) => {
              pendingEdgeSelectRef.current = null;
              setSortBy(val as ShopSortKey);
              setPage(1);
            }}
          >
            <SelectTrigger className="w-full bg-card sm:w-52" aria-label="Sắp xếp hồ sơ cửa hàng">
              <SelectValue>{sortByLabel}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="pending_first">Ưu tiên chờ duyệt</SelectItem>
              <SelectItem value="newest">Mới đăng ký gần nhất</SelectItem>
              <SelectItem value="name">Tên cửa hàng (A đến Z)</SelectItem>
            </SelectContent>
          </Select>
        </div>

        {visibleShops.length === 0 ? (
          <div className="p-4">
            {refreshing ? (
              <div
                className="flex items-center justify-center gap-2 py-10 text-sm text-muted-foreground"
                role="status"
              >
                <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                <span>Đang tải danh sách cửa hàng...</span>
              </div>
            ) : (
              <EmptyState
                icon={Store}
                title="Không tìm thấy hồ sơ cửa hàng phù hợp"
                description="Thử đổi bộ lọc trạng thái hoặc từ khóa tìm kiếm."
                className="shadow-none"
              />
            )}
          </div>
        ) : (
          <div className={refreshing ? "opacity-60 transition-opacity" : undefined}>
            <div className="hidden md:block">
              <Table aria-label="Danh sách hồ sơ cửa hàng">
                <TableHeader>
                  <TableRow>
                    <TableHead>Cửa hàng</TableHead>
                    <TableHead className="hidden lg:table-cell">
                      Liên hệ &amp; giấy phép kinh doanh
                    </TableHead>
                    <TableHead>Trạng thái</TableHead>
                    <TableHead className="hidden lg:table-cell">Đăng ký</TableHead>
                    <TableHead className="text-right">Thao tác</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {visibleShops.map((shop) => {
                    const meta = getAdminShopStatusMeta(shop.status, shop.rejection_reason);
                    const isSelected = drawerOpen && activeShop?.id === shop.id;
                    return (
                      <TableRow
                        key={shop.id}
                        data-state={isSelected ? "selected" : undefined}
                        className="cursor-pointer"
                        onClick={() => openShopSheet(shop)}
                      >
                        <TableCell className="max-w-[280px] whitespace-normal">
                          <div className="font-medium text-foreground">{shop.name}</div>
                          <div className="text-xs text-muted-foreground tabular-nums">
                            {shop.slug ? `/${shop.slug} · ` : ""}
                            {shop.id.slice(0, 12)}
                          </div>
                        </TableCell>
                        <TableCell className="hidden max-w-[260px] whitespace-normal lg:table-cell">
                          <div className="text-[13px] text-foreground tabular-nums">
                            {shop.contact_phone || EMPTY_DASH}
                          </div>
                          <div className="truncate text-xs text-muted-foreground">
                            {shop.business_license_doc || "Chưa đính kèm giấy phép kinh doanh"}
                          </div>
                        </TableCell>
                        <TableCell>
                          <div className="flex flex-wrap items-center gap-1.5">
                            <StatusBadge
                              tone={adminShopStatusTone(shop.status, shop.rejection_reason)}
                            >
                              {meta.label}
                            </StatusBadge>
                            {shop.bank_review_pending && (
                              <StatusBadge tone="attention">Chờ duyệt ngân hàng</StatusBadge>
                            )}
                          </div>
                        </TableCell>
                        <TableCell className="hidden text-xs text-muted-foreground tabular-nums lg:table-cell">
                          {shop.created_at ? formatShortTimeDateVi(shop.created_at) : EMPTY_DASH}
                        </TableCell>
                        <TableCell className="text-right" onClick={(e) => e.stopPropagation()}>
                          <Button
                            type="button"
                            variant="outline"
                            size="xs"
                            onClick={() => openShopSheet(shop)}
                          >
                            Xem chi tiết
                          </Button>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>

            <div className="md:hidden">
              {visibleShops.map((shop) => {
                const meta = getAdminShopStatusMeta(shop.status, shop.rejection_reason);
                return (
                  <IndexRowCard
                    key={shop.id}
                    title={shop.name}
                    badge={
                      <div className="flex flex-wrap items-center gap-1">
                        <StatusBadge tone={adminShopStatusTone(shop.status, shop.rejection_reason)}>
                          {meta.label}
                        </StatusBadge>
                        {shop.bank_review_pending && (
                          <StatusBadge tone="attention">Chờ duyệt ngân hàng</StatusBadge>
                        )}
                      </div>
                    }
                    meta={
                      <>
                        <span className="tabular-nums">
                          {shop.contact_phone || shop.id.slice(0, 12)}
                        </span>
                        {shop.created_at && (
                          <>
                            <span>·</span>
                            <span className="tabular-nums">
                              {formatShortTimeDateVi(shop.created_at)}
                            </span>
                          </>
                        )}
                        <span>·</span>
                        <span>
                          {shop.business_license_doc || "Chưa đính kèm giấy phép kinh doanh"}
                        </span>
                      </>
                    }
                    onClick={() => openShopSheet(shop)}
                  />
                );
              })}
            </div>
          </div>
        )}
      </IndexTable>

      {/* Detail Sheet */}
      <Sheet
        open={drawerOpen && Boolean(activeShop)}
        onOpenChange={(open) => {
          if (!open) {
            pendingEdgeSelectRef.current = null;
            selectedLookupAbortRef.current?.abort();
          }
          setDrawerOpen(open);
        }}
      >
        <SheetContent side="right" className="w-full overflow-y-auto sm:max-w-xl">
          {activeShop ? (
            <>
              <SheetHeader className="border-b border-border pr-12">
                <div className="flex flex-wrap items-center gap-2">
                  <SheetTitle>
                    {activeShop.name}
                    {activeShop.slug ? ` (/${activeShop.slug})` : ""}
                  </SheetTitle>
                  <StatusBadge
                    tone={adminShopStatusTone(activeShop.status, activeShop.rejection_reason)}
                  >
                    {getAdminShopStatusMeta(activeShop.status, activeShop.rejection_reason).label}
                  </StatusBadge>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <SheetDescription className="tabular-nums">
                    Mã {activeShop.id.slice(0, 12)}
                    {activeShop.created_at
                      ? ` · Tạo lúc ${formatDateTimeVi(activeShop.created_at)}`
                      : ""}
                  </SheetDescription>
                  {visibleShops.length > 0 && (
                    <div className="flex items-center gap-1">
                      <Button
                        type="button"
                        variant="outline"
                        size="icon-xs"
                        disabled={!canStepPrev || refreshing}
                        onClick={() => stepSelection(-1)}
                        aria-label="Hồ sơ trước (K)"
                      >
                        <ChevronLeft className="size-3.5" aria-hidden="true" />
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        size="icon-xs"
                        disabled={!canStepNext || refreshing}
                        onClick={() => stepSelection(1)}
                        aria-label="Hồ sơ tiếp theo (J)"
                      >
                        <ChevronRight className="size-3.5" aria-hidden="true" />
                      </Button>
                    </div>
                  )}
                </div>
              </SheetHeader>
              {renderInspectorBody(activeShop)}
            </>
          ) : null}
        </SheetContent>
      </Sheet>

      {/* AlertDialog: Confirm shop APPROVE / REJECT */}
      <AdminConfirmActionDialog
        open={Boolean(confirmShopDecision)}
        title={
          confirmShopDecision?.decision === "APPROVE"
            ? "Xác nhận phê duyệt cửa hàng"
            : "Xác nhận từ chối hồ sơ cửa hàng"
        }
        description={
          confirmShopDecision?.decision === "APPROVE"
            ? `Phê duyệt cửa hàng "${confirmShopDecision.shop.name}"${activeShopOwnerName ? ` (chủ sở hữu: ${activeShopOwnerName})` : ""}? Cửa hàng sẽ chuyển sang trạng thái Đang hoạt động.`
            : confirmShopDecision
              ? `Từ chối hồ sơ cửa hàng "${confirmShopDecision.shop.name}"? Lý do từ chối sẽ được gửi tới người bán.`
              : ""
        }
        confirmLabel={
          confirmShopDecision?.decision === "APPROVE" ? "Xác nhận phê duyệt" : "Xác nhận từ chối"
        }
        confirmVariant={confirmShopDecision?.decision === "APPROVE" ? "default" : "destructive"}
        busy={Boolean(confirmShopDecision && submittingByShopId[confirmShopDecision.shop.id])}
        onCancel={() => setConfirmShopDecision(null)}
        onConfirm={() => {
          if (confirmShopDecision) {
            void handleDecision(confirmShopDecision.shop, confirmShopDecision.decision);
          }
        }}
      >
        {confirmShopDecision && reasonDrafts[confirmShopDecision.shop.id]?.trim() ? (
          <div className="rounded-md border border-border bg-muted/40 px-3 py-2 text-xs">
            Ghi chú: {reasonDrafts[confirmShopDecision.shop.id].trim()}
          </div>
        ) : null}
      </AdminConfirmActionDialog>

      {/* AlertDialog: Confirm bank account APPROVE / REJECT */}
      <AdminConfirmActionDialog
        open={Boolean(confirmBankDecision)}
        title={
          confirmBankDecision?.decision === "APPROVE"
            ? "Xác nhận duyệt tài khoản ngân hàng"
            : "Xác nhận từ chối tài khoản ngân hàng"
        }
        description={
          confirmBankDecision
            ? confirmBankDecision.decision === "APPROVE"
              ? `Phê duyệt tài khoản ${confirmBankDecision.bankAccount.bank_code} (${confirmBankDecision.bankAccount.account_number_masked}) cho cửa hàng "${confirmBankDecision.shop.name}"?`
              : `Từ chối tài khoản ngân hàng của cửa hàng "${confirmBankDecision.shop.name}"?`
            : ""
        }
        confirmLabel={
          confirmBankDecision?.decision === "APPROVE" ? "Xác nhận duyệt" : "Xác nhận từ chối"
        }
        confirmVariant={confirmBankDecision?.decision === "APPROVE" ? "default" : "destructive"}
        busy={Boolean(confirmBankDecision && bankSubmittingByShopId[confirmBankDecision.shop.id])}
        onCancel={() => setConfirmBankDecision(null)}
        onConfirm={() => {
          if (confirmBankDecision) {
            void handleBankReview(
              confirmBankDecision.shop,
              confirmBankDecision.bankAccount,
              confirmBankDecision.decision
            );
          }
        }}
      />

      {/* AlertDialog: Confirm 2-person suspend request */}
      <AdminConfirmActionDialog
        open={Boolean(confirmSuspendShop)}
        title="Xác nhận đề xuất tạm khóa cửa hàng"
        description={
          confirmSuspendShop
            ? `Gửi yêu cầu tạm khóa cửa hàng "${confirmSuspendShop.name}" sang hàng đợi phê duyệt 2 người?`
            : ""
        }
        confirmLabel="Gửi đề xuất tạm khóa"
        confirmVariant="destructive"
        busy={Boolean(confirmSuspendShop && suspendBusyByShopId[confirmSuspendShop.id])}
        onCancel={() => setConfirmSuspendShop(null)}
        onConfirm={() => {
          if (confirmSuspendShop) void handleConfirmSuspendRequest(confirmSuspendShop);
        }}
      >
        {confirmSuspendShop && suspendReasonDrafts[confirmSuspendShop.id]?.trim() ? (
          <div className="rounded-md border border-border bg-muted/40 px-3 py-2 text-xs">
            Lý do: {suspendReasonDrafts[confirmSuspendShop.id].trim()}
          </div>
        ) : null}
      </AdminConfirmActionDialog>

      {/* AlertDialog: Confirm unsuspend */}
      <AdminConfirmActionDialog
        open={Boolean(confirmUnsuspendShop)}
        title="Xác nhận mở khóa cửa hàng"
        description={
          confirmUnsuspendShop
            ? `Mở khóa hoạt động trở lại cho cửa hàng "${confirmUnsuspendShop.name}"?`
            : ""
        }
        confirmLabel="Xác nhận mở khóa"
        confirmVariant="default"
        busy={Boolean(confirmUnsuspendShop && suspendBusyByShopId[confirmUnsuspendShop.id])}
        onCancel={() => setConfirmUnsuspendShop(null)}
        onConfirm={() => {
          if (confirmUnsuspendShop) void handleUnsuspendShop(confirmUnsuspendShop);
        }}
      />
    </div>
  );
}

export function AdminShopsClient(props: AdminShopsClientProps) {
  return (
    <Suspense fallback={<AdminSuspenseFallback title="Duyệt cửa hàng" />}>
      <AdminStateGate
        title="Duyệt cửa hàng"
        emptyTitle="Hàng đợi duyệt cửa hàng đang trống"
        emptyMessage="Tất cả hồ sơ đăng ký mở cửa hàng đã được xử lý."
        errorTitle="Không thể tải hồ sơ cửa hàng"
        errorMessage="Không thể kết nối tới dịch vụ cửa hàng. Vui lòng thử lại."
        loadingRows={5}
      >
        {({ initialQuery, initialSelected }) => (
          <ShopApprovalContent
            initialShops={props.initialShops}
            initialTotal={props.initialTotal}
            initialTabCounts={props.initialTabCounts}
            loadError={props.loadError}
            initialQuery={initialQuery}
            initialSelected={initialSelected}
          />
        )}
      </AdminStateGate>
    </Suspense>
  );
}
