"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import {
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
  History,
  Info,
  Package,
  Plus,
  RefreshCw,
  Search,
  SlidersHorizontal,
  Upload,
} from "lucide-react";
import {
  EmptyState,
  ErrorState,
  IndexTable,
  IndexTableSelectAllCheckbox,
  IndexTableSelectAllHead,
  IndexTableSelectCheckbox,
  IndexTableSelectRowCell,
  MetricStrip,
  PageHeader,
  StatusBadge,
  productStatusTone,
  type StatusTone,
} from "@/components/app";
import { Alert, AlertDescription } from "@/components/ui/alert";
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
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { FieldError } from "@/components/ui/field";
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
import { api, apiBlob, ApiError, getErrorMessage, saveBlob } from "@/lib/api";
import {
  MAX_IMPORT_CSV_ROWS,
  SELLER_PRODUCTS_PAGE_SIZE,
  SELLER_PRODUCT_TAB_FILTER_KEYS,
  STOCK_HISTORY_PAGE_SIZE,
  buildStockHistoryQuery,
  canConfirmImportJob,
  createInitialSellerProductTabCounts,
  deriveSellerProductTabCountsFromCompleteList,
  formatSellerProductsHeaderSummary,
  getImportJobStatusMeta,
  isImportJobPollingStatus,
  resolveClampedPageOnEmpty,
  settleSellerProductTabCounts,
  shouldResetImportJobOnModalOpen,
  translateProductImportJobError,
  validateImportCsvFile,
  type ConfirmProductImportJobResponse,
  type ProductImportJobResponse,
  type SellerProductFilterKey,
  type SellerProductTabCounts,
  type StockHistoryItem,
} from "@/lib/a8-types";
import { formatDateTimeVi, formatInt, formatSignedInt, formatVnd } from "@/lib/format";
import { cn } from "@/lib/utils";
import { useSellerContext } from "./SellerShell";
import {
  getSellerProductStatusMeta,
  type GwCategory,
  type GwSellerProduct,
  type GwSellerSku,
} from "./sellerApiTypes";
import {
  SELLER_PRODUCT_SORT_OPTIONS,
  applyStockUpdateToProducts,
  buildSellerProductsListContextKey,
  buildSellerProductsRequestQuery,
  buildSellerProductsUrlSearch,
  formatBulkVisibilityResultToast,
  formatCsvImportRowErrorDetail,
  formatStockHistoryReason,
  getImportModeLabel,
  getImportRowStatusMeta,
  getStockHistoryChangeMeta,
  normalizeSellerProductFilterParam,
  normalizeSellerProductsSortBy,
  partitionProductsForBulkVisibility,
  shouldApplyStockUpdateToList,
  shouldHideStaleProducts,
  stockDraftError,
  translateProductImportErrorExtended,
  translateProductImportRowErrorExtended,
  updateStockDraftForSavedSku,
  type BulkProductVisibilityAction,
  type ProductImportJobWithMode,
  type ProductImportMode,
  type ProductImportRowWithUpsert,
  type SellerProductSortBy,
} from "./SellerProductsHelpers";
import { parseUiState } from "./types";

function formatPriceRange(p: GwSellerProduct): string {
  const minP = p.min_price_vnd;
  const maxP = p.max_price_vnd;
  if (minP === maxP || maxP <= 0) return formatVnd(minP);
  return `${formatVnd(minP)} – ${formatVnd(maxP)}`;
}

function getCoverImage(p: GwSellerProduct): string {
  return (
    p.images?.[0] ||
    p.skus?.find((s) => Boolean(s.image_url))?.image_url ||
    "/products/ao-thun-cotton-trang.png"
  );
}

function totalAvailable(p: GwSellerProduct): number {
  return (p.skus ?? [])
    .filter((s) => s.is_active)
    .reduce((sum, s) => sum + Math.max(0, s.available_stock), 0);
}

function buildPageNumbers(current: number, totalPages: number): Array<number | "ellipsis"> {
  if (totalPages <= 7) {
    return Array.from({ length: totalPages }, (_, i) => i + 1);
  }
  const pages: Array<number | "ellipsis"> = [1];
  const start = Math.max(2, current - 1);
  const end = Math.min(totalPages - 1, current + 1);
  if (start > 2) pages.push("ellipsis");
  for (let p = start; p <= end; p += 1) pages.push(p);
  if (end < totalPages - 1) pages.push("ellipsis");
  pages.push(totalPages);
  return pages;
}

function mapLegacyTone(tone: string): StatusTone {
  switch (tone) {
    case "pos":
      return "success";
    case "neg":
      return "critical";
    case "warn":
      return "warning";
    default:
      return "neutral";
  }
}

export interface SellerProductsClientProps {
  initialProducts: GwSellerProduct[];
  initialTotal: number;
  initialTabCounts?: SellerProductTabCounts;
  initialFilter?: SellerProductFilterKey;
  initialQuery?: string;
  initialSort?: SellerProductSortBy;
  categories: GwCategory[];
  loadError: string | null;
}

export function SellerProductsClient({
  initialProducts,
  initialTotal,
  initialTabCounts,
  initialFilter: initialFilterProp,
  initialQuery: initialQueryProp,
  initialSort: initialSortProp,
  categories,
  loadError,
}: SellerProductsClientProps) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const currentSearchString = searchParams.toString();
  const uiState = parseUiState(searchParams.get("state"));
  const initialFilter =
    initialFilterProp ?? normalizeSellerProductFilterParam(searchParams.get("filter"));
  const initialQuery = initialQueryProp ?? (searchParams.get("q") ?? "").trim();
  const initialSort = initialSortProp ?? normalizeSellerProductsSortBy(searchParams.get("sort"));
  const hasSsrMatchedInitialParams =
    initialFilterProp !== undefined ||
    initialQueryProp !== undefined ||
    initialSortProp !== undefined;
  const { shop, showToast } = useSellerContext();

  const [products, setProducts] = useState<GwSellerProduct[]>(initialProducts);
  const [totalProducts, setTotalProducts] = useState(initialTotal);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(loadError);
  const [conflictNotice, setConflictNotice] = useState<string | null>(null);

  const [tabCounts, setTabCounts] = useState<SellerProductTabCounts>(
    () =>
      initialTabCounts ?? {
        ...createInitialSellerProductTabCounts(),
        all: initialTotal,
      }
  );

  const [filter, setFilter] = useState<SellerProductFilterKey>(initialFilter);
  const [queryInput, setQueryInput] = useState(initialQuery);
  const [debouncedQuery, setDebouncedQuery] = useState(initialQuery);
  const [categoryFilter, setCategoryFilter] = useState("all");
  const [sortBy, setSortBy] = useState<SellerProductSortBy>(initialSort);
  const [showFilters, setShowFilters] = useState(true);
  const [selectedProductIds, setSelectedProductIds] = useState<string[]>([]);
  const [bulkConfirmAction, setBulkConfirmAction] = useState<BulkProductVisibilityAction | null>(
    null
  );
  const [bulkVisibilityBusy, setBulkVisibilityBusy] = useState(false);

  const [expandedProductIds, setExpandedProductIds] = useState<Record<string, boolean>>({});
  const [stockDrafts, setStockDrafts] = useState<Record<string, string>>(() => {
    const init: Record<string, string> = {};
    for (const p of initialProducts) {
      for (const s of p.skus ?? []) init[s.id] = String(s.stock);
    }
    return init;
  });
  // SKUs whose last save was refused; the message itself follows the draft being typed.
  const [stockSaveRefused, setStockSaveRefused] = useState<Record<string, boolean>>({});
  const [savingSkuId, setSavingSkuId] = useState<string | null>(null);
  const [confirmDeleteProduct, setConfirmDeleteProduct] = useState<GwSellerProduct | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [drawerProductId, setDrawerProductId] = useState<string | null>(null);

  // S03 Stock History Dialog state
  const [historyTarget, setHistoryTarget] = useState<{
    product: GwSellerProduct;
    sku: GwSellerSku;
  } | null>(null);
  const [historyItems, setHistoryItems] = useState<StockHistoryItem[]>([]);
  const [historyTotal, setHistoryTotal] = useState(0);
  const [historyPage, setHistoryPage] = useState(1);
  const [historyChangeType, setHistoryChangeType] = useState("all");
  const [historyFromDate, setHistoryFromDate] = useState("");
  const [historyToDate, setHistoryToDate] = useState("");
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState<string | null>(null);

  // UC-S13 2-Step CSV Import Dialog state
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [importCategoryId, setImportCategoryId] = useState("all");
  const [importMode, setImportMode] = useState<ProductImportMode>("CREATE");
  const [importFile, setImportFile] = useState<File | null>(null);
  const [importFileError, setImportFileError] = useState<string | null>(null);
  const [importUploading, setImportUploading] = useState(false);
  const [downloadingTemplate, setDownloadingTemplate] = useState(false);
  const [downloadingErrors, setDownloadingErrors] = useState(false);
  const [confirmingImport, setConfirmingImport] = useState(false);
  const [importJob, setImportJob] = useState<ProductImportJobWithMode | null>(null);
  const [importActionError, setImportActionError] = useState<string | null>(null);
  const [importErrorRows, setImportErrorRows] = useState<ProductImportRowWithUpsert[]>([]);
  const [importErrorTotal, setImportErrorTotal] = useState(0);
  const [importErrorPage, setImportErrorPage] = useState(1);
  const [importErrorLoading, setImportErrorLoading] = useState(false);
  const importFileInputRef = useRef<HTMLInputElement | null>(null);
  const completedRefreshedJobIdRef = useRef<string | null>(null);

  const productsLoadSeqRef = useRef(0);
  const historyLoadSeqRef = useRef(0);
  const tabCountsLoadSeqRef = useRef(0);
  const skippedInitialProductsFetchRef = useRef(
    hasSsrMatchedInitialParams ||
      (initialFilter === "all" && initialQuery === "" && initialSort === "newest")
  );
  const currentViewKey = useMemo(
    () =>
      buildSellerProductsRequestQuery({
        page,
        pageSize: SELLER_PRODUCTS_PAGE_SIZE,
        filter,
        categoryId: categoryFilter,
        keyword: debouncedQuery,
        sortBy,
      }),
    [page, filter, categoryFilter, debouncedQuery, sortBy]
  );
  const [shownViewKey, setShownViewKey] = useState<string>(() =>
    skippedInitialProductsFetchRef.current ? currentViewKey : ""
  );
  const lastSyncedSearchRef = useRef(currentSearchString);
  const isFirstUrlSyncRef = useRef(true);
  const listContextKey = buildSellerProductsListContextKey({
    page,
    filter,
    categoryId: categoryFilter,
    keyword: debouncedQuery,
    sortBy,
  });
  const listContextKeyRef = useRef(listContextKey);
  const productsRef = useRef(products);
  const totalProductsRef = useRef(totalProducts);
  listContextKeyRef.current = listContextKey;
  productsRef.current = products;
  totalProductsRef.current = totalProducts;

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedQuery(queryInput.trim());
    }, 250);
    return () => window.clearTimeout(timer);
  }, [queryInput]);

  // Sync external URL changes (e.g. ⌘K search navigation or browser Back/Forward).
  useEffect(() => {
    if (currentSearchString === lastSyncedSearchRef.current) return;
    lastSyncedSearchRef.current = currentSearchString;
    const nextFilter = normalizeSellerProductFilterParam(searchParams.get("filter"));
    const nextQuery = (searchParams.get("q") ?? "").trim();
    const nextSort = normalizeSellerProductsSortBy(searchParams.get("sort"));
    setFilter(nextFilter);
    setQueryInput(nextQuery);
    setDebouncedQuery(nextQuery);
    setSortBy(nextSort);
    setPage(1);
  }, [currentSearchString, searchParams]);

  // Reflect q, sort, and filter onto the URL synchronously via History API so force-dynamic RSC
  // round-trips cannot race with typing in the search input (C5, C6).
  useEffect(() => {
    if (isFirstUrlSyncRef.current) {
      isFirstUrlSyncRef.current = false;
      return;
    }
    const nextSearch = buildSellerProductsUrlSearch(lastSyncedSearchRef.current, {
      q: debouncedQuery,
      sort: sortBy,
      filter,
    });
    if (nextSearch === lastSyncedSearchRef.current) return;
    lastSyncedSearchRef.current = nextSearch;
    const nextUrl = nextSearch ? `${pathname}?${nextSearch}` : pathname;
    window.history.replaceState(null, "", nextUrl);
  }, [debouncedQuery, sortBy, filter, pathname]);

  // Clear row selection whenever page, filter, search, category, or sort changes (C9).
  useEffect(() => {
    setSelectedProductIds([]);
  }, [page, filter, categoryFilter, debouncedQuery, sortBy]);

  const loadTabCounts = useCallback(async () => {
    const seq = ++tabCountsLoadSeqRef.current;
    try {
      const res = await api<{ tab_counts?: Partial<SellerProductTabCounts> }>(
        "/api/seller/products?tab_counts_only=true"
      );
      if (seq !== tabCountsLoadSeqRef.current) return;
      const raw = res.tab_counts ?? {};
      setTabCounts(
        settleSellerProductTabCounts(
          SELLER_PRODUCT_TAB_FILTER_KEYS.map((key) => {
            const val = raw[key];
            return {
              key,
              result:
                typeof val === "number" && Number.isFinite(val)
                  ? { status: "fulfilled" as const, value: val }
                  : { status: "rejected" as const, reason: new Error("unavailable") },
            };
          })
        )
      );
    } catch {
      if (seq !== tabCountsLoadSeqRef.current) return;
      setTabCounts(createInitialSellerProductTabCounts());
    }
  }, []);

  const loadProducts = useCallback(
    async (opts?: { silent?: boolean }): Promise<boolean> => {
      const seq = ++productsLoadSeqRef.current;
      const qs = currentViewKey;
      if (!opts?.silent) setLoading(true);
      setErrorMsg(null);
      try {
        const prodRes = await api<{ items?: GwSellerProduct[]; total?: number }>(
          `/api/seller/products?${qs}`
        );
        if (seq !== productsLoadSeqRef.current) return false;
        const items = prodRes.items ?? [];
        const resolvedTotal = Math.max(0, Math.trunc(prodRes.total ?? items.length));
        const clampedPage = resolveClampedPageOnEmpty(
          page,
          items.length,
          resolvedTotal,
          SELLER_PRODUCTS_PAGE_SIZE
        );
        if (clampedPage !== null) {
          setTotalProducts(resolvedTotal);
          setPage(clampedPage);
          return false;
        }
        setProducts(items);
        setShownViewKey(qs);
        setTotalProducts(resolvedTotal);
        let derivedCompleteCounts = false;
        if (categoryFilter === "all" && !debouncedQuery) {
          const derived =
            page === 1 && filter === "all"
              ? deriveSellerProductTabCountsFromCompleteList(items, resolvedTotal)
              : null;
          if (derived) {
            setTabCounts(derived);
            derivedCompleteCounts = true;
          } else {
            setTabCounts((prev) => ({ ...prev, [filter]: resolvedTotal }));
          }
        }
        setStockDrafts((prev) => {
          const next = { ...prev };
          for (const p of items) {
            for (const s of p.skus ?? []) next[s.id] = String(s.stock);
          }
          return next;
        });
        return derivedCompleteCounts;
      } catch (err) {
        if (seq !== productsLoadSeqRef.current) return false;
        setErrorMsg(getErrorMessage(err, "Không thể tải danh sách sản phẩm. Vui lòng thử lại."));
        return false;
      } finally {
        if (!opts?.silent && seq === productsLoadSeqRef.current) {
          setLoading(false);
        }
      }
    },
    [currentViewKey, page, filter, categoryFilter, debouncedQuery]
  );

  useEffect(() => {
    if (uiState) return;
    if (skippedInitialProductsFetchRef.current) {
      skippedInitialProductsFetchRef.current = false;
      return;
    }
    void loadProducts();
  }, [uiState, loadProducts]);

  useEffect(() => {
    if (!uiState && !loadError && !initialTabCounts) {
      void loadTabCounts();
    }
  }, [uiState, loadError, initialTabCounts, loadTabCounts]);

  const refreshAll = useCallback(async () => {
    const derived = await loadProducts();
    if (!derived) {
      await loadTabCounts();
    }
  }, [loadProducts, loadTabCounts]);

  const loadStockHistory = useCallback(async () => {
    if (!historyTarget) return;
    const seq = ++historyLoadSeqRef.current;
    setHistoryLoading(true);
    setHistoryError(null);
    try {
      const qs = buildStockHistoryQuery({
        page: historyPage,
        pageSize: STOCK_HISTORY_PAGE_SIZE,
        changeType: historyChangeType,
        fromDate: historyFromDate,
        toDate: historyToDate,
      });
      const res = await api<{ items?: StockHistoryItem[]; total?: number }>(
        `/api/seller/skus/${encodeURIComponent(historyTarget.sku.id)}/stock-history?${qs}`
      );
      if (seq !== historyLoadSeqRef.current) return;
      const items = res.items ?? [];
      const resolvedTotal = Math.max(0, Math.trunc(res.total ?? items.length));
      const clampedPage = resolveClampedPageOnEmpty(
        historyPage,
        items.length,
        resolvedTotal,
        STOCK_HISTORY_PAGE_SIZE
      );
      if (clampedPage !== null) {
        setHistoryTotal(resolvedTotal);
        setHistoryPage(clampedPage);
        return;
      }
      setHistoryItems(items);
      setHistoryTotal(resolvedTotal);
    } catch (err) {
      if (seq !== historyLoadSeqRef.current) return;
      setHistoryError(getErrorMessage(err, "Không thể tải lịch sử biến động tồn kho SKU."));
    } finally {
      if (seq === historyLoadSeqRef.current) {
        setHistoryLoading(false);
      }
    }
  }, [historyTarget, historyPage, historyChangeType, historyFromDate, historyToDate]);

  useEffect(() => {
    if (historyTarget) {
      void loadStockHistory();
    }
  }, [historyTarget, loadStockHistory]);

  // CSV Import polling while QUEUED / VALIDATING / CONFIRMING
  const activeImportJobId = importJob?.id ?? null;
  const activeImportStatus = importJob?.status ?? "";
  useEffect(() => {
    if (!importModalOpen || !activeImportJobId || !isImportJobPollingStatus(activeImportStatus)) {
      return;
    }
    let cancelled = false;
    const timer = window.setInterval(() => {
      void api<ProductImportJobResponse>(
        `/api/seller/products/import/${encodeURIComponent(activeImportJobId)}`
      )
        .then((res) => {
          if (!cancelled && res.job) setImportJob(res.job);
        })
        .catch(() => {});
    }, 1500);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [importModalOpen, activeImportJobId, activeImportStatus]);

  const hasImportRowErrors = Boolean(
    importJob &&
    !isImportJobPollingStatus(importJob.status) &&
    (importJob.invalid_rows > 0 || importJob.failed_rows > 0)
  );

  useEffect(() => {
    if (!importModalOpen || !activeImportJobId || !hasImportRowErrors) return;
    let cancelled = false;
    setImportErrorLoading(true);
    void api<{ items?: ProductImportRowWithUpsert[]; total?: number }>(
      `/api/seller/products/import/${encodeURIComponent(activeImportJobId)}/rows?errors_only=true&page=${importErrorPage}&page_size=20`
    )
      .then((res) => {
        if (cancelled) return;
        const items = res.items ?? [];
        setImportErrorRows(items);
        setImportErrorTotal(Math.max(0, Math.trunc(res.total ?? items.length)));
      })
      .catch(() => {
        if (!cancelled) {
          setImportErrorRows([]);
          setImportErrorTotal(0);
        }
      })
      .finally(() => {
        if (!cancelled) setImportErrorLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [importModalOpen, activeImportJobId, activeImportStatus, hasImportRowErrors, importErrorPage]);

  useEffect(() => {
    if (
      importJob &&
      importJob.status === "COMPLETED" &&
      completedRefreshedJobIdRef.current !== importJob.id
    ) {
      completedRefreshedJobIdRef.current = importJob.id;
      void loadProducts({ silent: true }).then((derived) => {
        if (!derived) void loadTabCounts();
      });
    }
  }, [importJob, loadProducts, loadTabCounts]);

  const categoryNameById = useMemo(
    () => new Map(categories.map((c) => [c.id, c.name])),
    [categories]
  );

  const hideStaleProducts = shouldHideStaleProducts({
    loading,
    shownViewKey,
    currentViewKey,
  });
  const showEmptyLoadingSkeleton =
    !uiState && loading && products.length === 0 && !hideStaleProducts;
  const visibleProducts = useMemo(
    () => (hideStaleProducts ? [] : products),
    [hideStaleProducts, products]
  );

  const lowStockRows = useMemo(() => {
    const rows: Array<{ product: GwSellerProduct; sku: GwSellerSku }> = [];
    for (const product of visibleProducts) {
      for (const sku of product.skus ?? []) {
        if (sku.is_active && sku.available_stock <= 5) {
          rows.push({ product, sku });
        }
      }
    }
    return rows.sort((a, b) => a.sku.available_stock - b.sku.available_stock).slice(0, 8);
  }, [visibleProducts]);

  const drawerProduct = useMemo(
    () => (drawerProductId ? (products.find((p) => p.id === drawerProductId) ?? null) : null),
    [products, drawerProductId]
  );

  const countCards: Array<{ key: SellerProductFilterKey; label: string; count: number | null }> = [
    { key: "all", label: "Tất cả", count: tabCounts.all },
    { key: "APPROVED", label: "Đang bán", count: tabCounts.APPROVED },
    { key: "PENDING", label: "Chờ duyệt", count: tabCounts.PENDING },
    { key: "REJECTED", label: "Đã từ chối", count: tabCounts.REJECTED },
    { key: "HIDDEN", label: "Đang ẩn", count: tabCounts.HIDDEN },
    { key: "LOW_OOS", label: "Hết / Sắp hết", count: tabCounts.LOW_OOS },
  ];

  const indexTabs = countCards.map((c) => ({
    key: c.key,
    label: c.label,
    count: c.count !== null ? c.count : undefined,
  }));

  const totalPages = Math.max(1, Math.ceil(totalProducts / SELLER_PRODUCTS_PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const rangeStart = totalProducts === 0 ? 0 : (safePage - 1) * SELLER_PRODUCTS_PAGE_SIZE + 1;
  const rangeEnd = Math.min(totalProducts, safePage * SELLER_PRODUCTS_PAGE_SIZE);
  const pageNumbers = useMemo(() => buildPageNumbers(safePage, totalPages), [safePage, totalPages]);

  const historyTotalPages = Math.max(1, Math.ceil(historyTotal / STOCK_HISTORY_PAGE_SIZE));
  const importErrorTotalPages = Math.max(1, Math.ceil(importErrorTotal / 20));

  const handleSelectFilter = (next: SellerProductFilterKey) => {
    setFilter(next);
    setPage(1);
  };

  const toggleExpand = (productId: string) => {
    setExpandedProductIds((prev) => ({ ...prev, [productId]: !prev[productId] }));
  };

  const openStockHistory = (product: GwSellerProduct, sku: GwSellerSku) => {
    setDrawerProductId(null);
    setHistoryTarget({ product, sku });
    setHistoryPage(1);
    setHistoryChangeType("all");
    setHistoryFromDate("");
    setHistoryToDate("");
    setHistoryItems([]);
    setHistoryTotal(0);
    setHistoryError(null);
  };

  const closeStockHistory = () => {
    historyLoadSeqRef.current += 1;
    setHistoryTarget(null);
  };

  const handleSaveStockDraft = (sku: GwSellerSku, draft: string) => {
    const refused = stockDraftError(draft, sku.reserved_stock) !== null;
    setStockSaveRefused((prev) => ({ ...prev, [sku.id]: refused }));
    if (!refused) void handleUpdateSkuStock(sku, Number(draft));
  };

  const handleUpdateSkuStock = async (sku: GwSellerSku, newStock: number) => {
    setSavingSkuId(sku.id);
    setConflictNotice(null);
    const capturedContextKey = listContextKeyRef.current;
    const capturedLoadSeq = productsLoadSeqRef.current;
    try {
      const res = await api<{ sku?: GwSellerSku }>(
        `/api/seller/skus/${encodeURIComponent(sku.id)}/stock`,
        {
          method: "PATCH",
          body: {
            new_stock: newStock,
            expected_version: sku.version,
          },
        }
      );
      if (res.sku) {
        const updated = res.sku;
        const productId = updated.product_id || sku.product_id;
        let refreshedProduct: GwSellerProduct | null = null;
        if (productId) {
          try {
            const detail = await api<{ product?: GwSellerProduct | null }>(
              `/api/seller/products/${encodeURIComponent(productId)}`
            );
            refreshedProduct = detail.product ?? null;
          } catch {
            refreshedProduct = null;
          }
        }
        const canApplyToCurrentList = shouldApplyStockUpdateToList({
          capturedContextKey,
          currentContextKey: listContextKeyRef.current,
          capturedLoadSeq,
          currentLoadSeq: productsLoadSeqRef.current,
        });
        if (refreshedProduct) {
          const savedSku =
            (refreshedProduct.skus ?? []).find((item) => item.id === updated.id) ?? updated;
          setStockDrafts((prev) => updateStockDraftForSavedSku(prev, savedSku));
          setHistoryTarget((prev) =>
            prev && prev.sku.id === sku.id
              ? { ...prev, product: refreshedProduct, sku: savedSku }
              : prev
          );
          if (canApplyToCurrentList) {
            const canDerive =
              page === 1 && filter === "all" && categoryFilter === "all" && !debouncedQuery;
            const { nextTabCounts } = applyStockUpdateToProducts({
              products: productsRef.current,
              updatedSku: updated,
              refreshedProduct,
              totalProducts: totalProductsRef.current,
              canDeriveTabCounts: canDerive,
            });
            setProducts(
              (prev) =>
                applyStockUpdateToProducts({
                  products: prev,
                  updatedSku: updated,
                  refreshedProduct,
                  totalProducts: totalProductsRef.current,
                  canDeriveTabCounts: false,
                }).nextProducts
            );
            if (nextTabCounts) {
              setTabCounts(nextTabCounts);
            } else {
              void loadTabCounts();
            }
          } else {
            void loadTabCounts();
          }
        } else if (canApplyToCurrentList) {
          await refreshAll();
        } else {
          void loadTabCounts();
        }
      } else if (
        shouldApplyStockUpdateToList({
          capturedContextKey,
          currentContextKey: listContextKeyRef.current,
          capturedLoadSeq,
          currentLoadSeq: productsLoadSeqRef.current,
        })
      ) {
        await refreshAll();
      } else {
        void loadTabCounts();
      }
      showToast(`Đã cập nhật tồn kho ${sku.sku_code} thành ${formatInt(newStock)} sản phẩm.`);
    } catch (err) {
      if (err instanceof ApiError && (err.status === 409 || err.code === "ABORTED")) {
        const msg =
          "Dữ liệu vừa thay đổi ở phiên khác, hệ thống đã tải lại tồn kho mới nhất. Vui lòng kiểm tra và lưu lại.";
        setConflictNotice(msg);
        showToast("Dữ liệu vừa thay đổi, đang tải lại tồn kho mới nhất.");
        if (
          shouldApplyStockUpdateToList({
            capturedContextKey,
            currentContextKey: listContextKeyRef.current,
            capturedLoadSeq,
            currentLoadSeq: productsLoadSeqRef.current,
          })
        ) {
          await refreshAll();
        }
      } else {
        showToast(getErrorMessage(err, "Không thể cập nhật tồn kho SKU. Vui lòng thử lại."));
      }
    } finally {
      setSavingSkuId(null);
    }
  };

  const bulkHidePartition = useMemo(
    () => partitionProductsForBulkVisibility(visibleProducts, selectedProductIds, "hide"),
    [visibleProducts, selectedProductIds]
  );
  const bulkShowPartition = useMemo(
    () => partitionProductsForBulkVisibility(visibleProducts, selectedProductIds, "show"),
    [visibleProducts, selectedProductIds]
  );
  const activeBulkPartition =
    bulkConfirmAction === "hide"
      ? bulkHidePartition
      : bulkConfirmAction === "show"
        ? bulkShowPartition
        : null;

  const handleConfirmBulkVisibility = async () => {
    if (!bulkConfirmAction || !activeBulkPartition || bulkVisibilityBusy) return;
    const action = bulkConfirmAction;
    const { eligible, targetStatus } = activeBulkPartition;
    if (eligible.length === 0) {
      setBulkConfirmAction(null);
      return;
    }

    setBulkVisibilityBusy(true);
    let succeeded = 0;
    let failed = 0;
    const batchSize = 4;
    try {
      for (let i = 0; i < eligible.length; i += batchSize) {
        const chunk = eligible.slice(i, i + batchSize);
        const results = await Promise.allSettled(
          chunk.map((product) =>
            api(`/api/seller/products/${encodeURIComponent(product.id)}`, {
              method: "PUT",
              body: { status: targetStatus },
            })
          )
        );
        for (const res of results) {
          if (res.status === "fulfilled") succeeded += 1;
          else failed += 1;
        }
      }
      setBulkConfirmAction(null);
      setSelectedProductIds([]);
      showToast(formatBulkVisibilityResultToast(action, succeeded, failed));
      await refreshAll();
    } finally {
      setBulkVisibilityBusy(false);
    }
  };

  const handleDeleteProduct = async (product: GwSellerProduct) => {
    setDeletingId(product.id);
    try {
      await api(`/api/seller/products/${encodeURIComponent(product.id)}`, { method: "DELETE" });
      setConfirmDeleteProduct(null);
      showToast(`Đã xóa sản phẩm "${product.name}".`);
      if (products.length <= 1 && page > 1) {
        setPage((p) => Math.max(1, p - 1));
        void loadTabCounts();
      } else {
        await refreshAll();
      }
    } catch (err) {
      showToast(getErrorMessage(err, "Không thể xóa sản phẩm. Vui lòng thử lại."));
    } finally {
      setDeletingId(null);
    }
  };

  // CSV Import handlers
  const resetImportJobState = () => {
    setImportJob(null);
    setImportFile(null);
    setImportFileError(null);
    setImportActionError(null);
    setImportErrorRows([]);
    setImportErrorTotal(0);
    setImportErrorPage(1);
    completedRefreshedJobIdRef.current = null;
    if (importFileInputRef.current) {
      importFileInputRef.current.value = "";
    }
  };

  const openImportModal = () => {
    if (importJob && shouldResetImportJobOnModalOpen(importJob.status)) {
      resetImportJobState();
    } else {
      setImportActionError(null);
    }
    setImportModalOpen(true);
  };

  const handleDownloadTemplate = async () => {
    setDownloadingTemplate(true);
    setImportActionError(null);
    try {
      const templatePath =
        importCategoryId !== "all"
          ? `/api/seller/products/import/template?category_id=${encodeURIComponent(importCategoryId)}`
          : "/api/seller/products/import/template";
      const blob = await apiBlob(templatePath, { headers: { Accept: "text/csv" } });
      saveBlob(blob, "nexusmart-mau-nhap-san-pham.csv");
      showToast("Đã tải tệp mẫu CSV.");
    } catch (err) {
      setImportActionError(
        translateProductImportErrorExtended(err, "Không thể tải tệp mẫu CSV. Vui lòng thử lại.")
      );
    } finally {
      setDownloadingTemplate(false);
    }
  };

  const handleSelectCsvFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    setImportActionError(null);
    const chosen = e.target.files?.[0] ?? null;
    if (!chosen) {
      setImportFile(null);
      setImportFileError(null);
      return;
    }
    const validation = validateImportCsvFile(chosen);
    if (!validation.ok) {
      setImportFile(null);
      setImportFileError(validation.message);
      return;
    }
    setImportFile(chosen);
    setImportFileError(null);
  };

  const handleUploadCsv = async () => {
    if (!importFile) {
      setImportFileError("Vui lòng chọn tệp CSV trước khi tải lên.");
      return;
    }
    const validation = validateImportCsvFile(importFile);
    if (!validation.ok) {
      setImportFileError(validation.message);
      return;
    }
    setImportUploading(true);
    setImportActionError(null);
    setImportErrorRows([]);
    setImportErrorTotal(0);
    setImportErrorPage(1);
    try {
      const form = new FormData();
      form.append("file", importFile);
      const res = await api<ProductImportJobResponse>(
        `/api/seller/products/import?mode=${encodeURIComponent(importMode)}`,
        {
          method: "POST",
          body: form,
        }
      );
      if (res.job) {
        setImportJob(res.job as ProductImportJobWithMode);
        showToast("Đã tải tệp CSV lên hệ thống. Đang kiểm tra dữ liệu từng dòng.");
      }
    } catch (err) {
      setImportActionError(
        translateProductImportErrorExtended(
          err,
          "Không thể tải lên tệp CSV. Kiểm tra mã hóa UTF-8, cột tiêu đề và giới hạn 1.000 dòng."
        )
      );
    } finally {
      setImportUploading(false);
    }
  };

  const handleConfirmImport = async () => {
    if (!importJob || !canConfirmImportJob(importJob)) return;
    setConfirmingImport(true);
    setImportActionError(null);
    try {
      const res = await api<ConfirmProductImportJobResponse>(
        `/api/seller/products/import/${encodeURIComponent(importJob.id)}/confirm`,
        { method: "POST" }
      );
      if (res.job) setImportJob(res.job as ProductImportJobWithMode);
      if (res.already_confirmed) {
        showToast("Đợt nhập này đã được xác nhận trước đó, hệ thống đang tiếp tục xử lý.");
      } else {
        const activeMode =
          (res.job as ProductImportJobWithMode | undefined)?.mode ?? importJob.mode;
        showToast(
          activeMode === "UPSERT"
            ? "Đã xác nhận cập nhật/nhập các dòng hợp lệ theo mã SKU."
            : "Đã xác nhận nhập các dòng hợp lệ. Sản phẩm mới vào mục Chờ duyệt."
        );
      }
    } catch (err) {
      setImportActionError(
        translateProductImportErrorExtended(err, "Không thể xác nhận nhập CSV. Vui lòng thử lại.")
      );
    } finally {
      setConfirmingImport(false);
    }
  };

  const handleDownloadImportErrors = async () => {
    if (!importJob) return;
    setDownloadingErrors(true);
    setImportActionError(null);
    try {
      const blob = await apiBlob(
        `/api/seller/products/import/${encodeURIComponent(importJob.id)}/errors.csv`,
        { headers: { Accept: "text/csv" } }
      );
      saveBlob(blob, `nexusmart-loi-nhap-csv-${importJob.id.slice(0, 8)}.csv`);
    } catch (err) {
      setImportActionError(
        translateProductImportErrorExtended(
          err,
          "Không thể tải tệp danh sách lỗi. Vui lòng thử lại."
        )
      );
    } finally {
      setDownloadingErrors(false);
    }
  };

  const handleViewPendingTabAfterImport = () => {
    setImportModalOpen(false);
    setFilter("PENDING");
    setCategoryFilter("all");
    setQueryInput("");
    setDebouncedQuery("");
    setPage(1);
    void loadTabCounts();
  };

  const hasActiveFilters = filter !== "all" || categoryFilter !== "all" || debouncedQuery !== "";

  return (
    <div className="space-y-4">
      <PageHeader
        title="Sản phẩm"
        subtitle={formatSellerProductsHeaderSummary(shop?.name || "Cửa hàng", tabCounts, formatInt)}
        secondaryActions={
          <>
            <Button type="button" variant="secondary" size="sm" onClick={openImportModal}>
              <Upload className="size-3.5" aria-hidden="true" />
              <span>Nhập tệp CSV</span>
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={loading}
              onClick={() => void refreshAll()}
            >
              <RefreshCw className={cn("size-3.5", loading && "animate-spin")} aria-hidden="true" />
              <span>Làm mới</span>
            </Button>
          </>
        }
        primaryAction={
          <Button size="sm" asChild>
            <Link href="/seller/products/new">
              <Plus className="size-4" aria-hidden="true" />
              <span>Thêm sản phẩm</span>
            </Link>
          </Button>
        }
      />

      {conflictNotice && (
        <Alert variant="destructive">
          <AlertTriangle className="size-4" aria-hidden="true" />
          <AlertDescription className="flex flex-wrap items-center justify-between gap-2">
            <span>{conflictNotice}</span>
            <Button
              type="button"
              variant="outline"
              size="xs"
              onClick={() => setConflictNotice(null)}
            >
              Đã hiểu
            </Button>
          </AlertDescription>
        </Alert>
      )}

      {(uiState === "loading" || showEmptyLoadingSkeleton) && (
        <Card role="status" aria-label="Đang tải sản phẩm...">
          <CardContent className="space-y-3 py-6">
            <Skeleton className="h-6 w-48" />
            {Array.from({ length: 5 }).map((_, idx) => (
              <Skeleton key={idx} className="h-11 w-full" />
            ))}
          </CardContent>
        </Card>
      )}

      {(uiState === "error" || (errorMsg && !uiState)) && (
        <ErrorState
          title="Không thể tải sản phẩm"
          description={errorMsg ?? "Dịch vụ kho hàng chưa phản hồi."}
          onRetry={() => void refreshAll()}
        />
      )}

      {uiState === "empty" && (
        <EmptyState
          icon={Package}
          title="Cửa hàng chưa có sản phẩm nào"
          description="Chọn Thêm sản phẩm hoặc Nhập tệp CSV để đăng bán sản phẩm đầu tiên."
          action={
            <Button size="sm" asChild>
              <Link href="/seller/products/new">Thêm sản phẩm</Link>
            </Button>
          }
        />
      )}

      {!uiState && !showEmptyLoadingSkeleton && !errorMsg && (
        <>
          <div className="flex flex-col gap-4">
            <div className="order-2 md:order-1">
              <MetricStrip
                items={[
                  {
                    label: "Đang bán",
                    value: tabCounts.APPROVED !== null ? formatInt(tabCounts.APPROVED) : "—",
                  },
                  {
                    label: "Hết / Sắp hết",
                    value: tabCounts.LOW_OOS !== null ? formatInt(tabCounts.LOW_OOS) : "—",
                    hint: "Tồn khả dụng ≤ 5",
                  },
                  {
                    label: "Chờ duyệt",
                    value: tabCounts.PENDING !== null ? formatInt(tabCounts.PENDING) : "—",
                  },
                ]}
              />
            </div>

            <section aria-label="Danh sách sản phẩm" className="order-1 md:order-2">
              <IndexTable
                tabs={indexTabs}
                activeTab={filter}
                onTabChange={(k) => handleSelectFilter(k as SellerProductFilterKey)}
                selection={{
                  selectedIds: selectedProductIds,
                  onChange: setSelectedProductIds,
                  getRowId: (row: GwSellerProduct) => row.id,
                  rows: visibleProducts,
                  bulkActions: (
                    <>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={bulkVisibilityBusy || bulkHidePartition.eligible.length === 0}
                        title={
                          bulkHidePartition.eligible.length === 0
                            ? "Chỉ áp dụng cho sản phẩm đang bán hoặc hết hàng"
                            : undefined
                        }
                        onClick={() => setBulkConfirmAction("hide")}
                      >
                        Ẩn
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={bulkVisibilityBusy || bulkShowPartition.eligible.length === 0}
                        title={
                          bulkShowPartition.eligible.length === 0
                            ? "Chỉ áp dụng cho sản phẩm đang ẩn"
                            : undefined
                        }
                        onClick={() => setBulkConfirmAction("show")}
                      >
                        Hiện
                      </Button>
                    </>
                  ),
                }}
                toolbar={
                  <Button
                    type="button"
                    variant={showFilters ? "secondary" : "outline"}
                    size="icon-sm"
                    aria-label="Mở hoặc ẩn thanh tìm kiếm và bộ lọc"
                    aria-pressed={showFilters}
                    onClick={() => setShowFilters((prev) => !prev)}
                  >
                    <SlidersHorizontal className="size-4" aria-hidden="true" />
                  </Button>
                }
                footer={
                  <>
                    <span className="tabular-nums">
                      {loading
                        ? "Đang cập nhật..."
                        : totalProducts === 0
                          ? "0 sản phẩm"
                          : `Hiển thị ${formatInt(rangeStart)}–${formatInt(rangeEnd)} / ${formatInt(totalProducts)} sản phẩm`}
                    </span>
                    {totalPages > 1 && (
                      <nav
                        className="flex flex-wrap items-center gap-1.5"
                        aria-label="Phân trang sản phẩm"
                      >
                        <Button
                          type="button"
                          variant="outline"
                          size="xs"
                          disabled={safePage <= 1 || loading}
                          onClick={() => setPage((p) => Math.max(1, p - 1))}
                        >
                          Trước
                        </Button>
                        {pageNumbers.map((item, idx) =>
                          item === "ellipsis" ? (
                            <span key={`e-${idx}`} className="px-1 text-xs text-muted-foreground">
                              …
                            </span>
                          ) : (
                            <Button
                              key={item}
                              type="button"
                              variant={item === safePage ? "secondary" : "outline"}
                              size="xs"
                              aria-current={item === safePage ? "page" : undefined}
                              disabled={loading}
                              onClick={() => setPage(item)}
                              className="min-w-7 tabular-nums"
                            >
                              {item}
                            </Button>
                          )
                        )}
                        <Button
                          type="button"
                          variant="outline"
                          size="xs"
                          disabled={safePage >= totalPages || loading}
                          onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                        >
                          Sau
                        </Button>
                      </nav>
                    )}
                  </>
                }
              >
                {showFilters && (
                  <div className="flex flex-wrap items-center gap-2 border-b border-border bg-muted/35 px-3 py-2.5 md:px-4">
                    <div className="relative min-w-52 flex-1 sm:max-w-xs">
                      <Search
                        className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
                        aria-hidden="true"
                      />
                      <Input
                        type="search"
                        value={queryInput}
                        onChange={(e) => {
                          setQueryInput(e.target.value);
                          setPage(1);
                        }}
                        placeholder="Tìm tên sản phẩm hoặc mã SKU..."
                        aria-label="Tìm sản phẩm hoặc mã SKU"
                        className="h-8 bg-card pl-8"
                      />
                    </div>
                    <div className="grid w-full grid-cols-2 gap-2 sm:flex sm:w-auto sm:items-center">
                      <Select
                        value={categoryFilter}
                        onValueChange={(v) => {
                          setCategoryFilter(v);
                          setPage(1);
                        }}
                      >
                        <SelectTrigger
                          size="sm"
                          aria-label="Lọc theo danh mục"
                          className="w-full bg-card sm:w-48"
                        >
                          <SelectValue placeholder="Mọi danh mục">
                            {categoryFilter === "all"
                              ? "Mọi danh mục"
                              : (categories.find((cat) => cat.id === categoryFilter)?.name ??
                                "Mọi danh mục")}
                          </SelectValue>
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="all">Mọi danh mục</SelectItem>
                          {categories.map((cat) => (
                            <SelectItem key={cat.id} value={cat.id}>
                              {cat.name}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      <Select
                        value={sortBy}
                        onValueChange={(v) => {
                          setSortBy(normalizeSellerProductsSortBy(v));
                          setPage(1);
                        }}
                      >
                        <SelectTrigger
                          size="sm"
                          aria-label="Sắp xếp"
                          className="w-full bg-card sm:w-44"
                        >
                          <SelectValue placeholder="Sắp xếp">
                            {SELLER_PRODUCT_SORT_OPTIONS.find((opt) => opt.value === sortBy)
                              ?.label ?? "Mới nhất"}
                          </SelectValue>
                        </SelectTrigger>
                        <SelectContent>
                          {SELLER_PRODUCT_SORT_OPTIONS.map((opt) => (
                            <SelectItem key={opt.value} value={opt.value}>
                              {opt.label}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                    {hasActiveFilters && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => {
                          setFilter("all");
                          setCategoryFilter("all");
                          setQueryInput("");
                          setDebouncedQuery("");
                          setPage(1);
                        }}
                      >
                        Xóa bộ lọc
                      </Button>
                    )}
                  </div>
                )}

                {hideStaleProducts ? (
                  <div
                    role="status"
                    aria-live="polite"
                    aria-label="Đang tải sản phẩm..."
                    className="space-y-3 p-4"
                  >
                    <p className="text-sm text-muted-foreground">Đang tải…</p>
                    {Array.from({ length: 5 }).map((_, idx) => (
                      <Skeleton key={idx} className="h-11 w-full" />
                    ))}
                  </div>
                ) : visibleProducts.length === 0 ? (
                  <div className="p-4">
                    <EmptyState
                      icon={Package}
                      title={
                        !hasActiveFilters && tabCounts.all === 0
                          ? "Cửa hàng chưa có sản phẩm nào"
                          : "Không có sản phẩm khớp bộ lọc hiện tại"
                      }
                      description={
                        !hasActiveFilters && tabCounts.all === 0
                          ? "Chọn Thêm sản phẩm hoặc Nhập tệp CSV để bắt đầu."
                          : "Thử thay đổi từ khóa tìm kiếm, danh mục hoặc chuyển mục trạng thái."
                      }
                      action={
                        !hasActiveFilters && tabCounts.all === 0 ? (
                          <div className="flex flex-wrap items-center justify-center gap-2">
                            <Button size="sm" asChild>
                              <Link href="/seller/products/new">Thêm sản phẩm</Link>
                            </Button>
                            <Button size="sm" variant="secondary" onClick={openImportModal}>
                              Nhập tệp CSV
                            </Button>
                          </div>
                        ) : (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => {
                              setFilter("all");
                              setCategoryFilter("all");
                              setQueryInput("");
                              setDebouncedQuery("");
                              setPage(1);
                            }}
                          >
                            Xóa bộ lọc
                          </Button>
                        )
                      }
                      className="shadow-none"
                    />
                  </div>
                ) : (
                  <>
                    {/* Desktop Table */}
                    <div className="hidden lg:block">
                      <Table>
                        <TableHeader>
                          <TableRow>
                            <IndexTableSelectAllHead />
                            <TableHead>Sản phẩm</TableHead>
                            <TableHead>Trạng thái</TableHead>
                            <TableHead>Tồn kho</TableHead>
                            <TableHead>Danh mục</TableHead>
                            <TableHead className="text-right">Giá bán</TableHead>
                            <TableHead className="text-right">Thao tác</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {visibleProducts.map((p) => {
                            const allSkus = p.skus ?? [];
                            const availStock = allSkus.reduce(
                              (sum, s) => sum + Math.max(0, s.available_stock),
                              0
                            );
                            const totalStock = allSkus.reduce(
                              (sum, s) => sum + Math.max(0, s.stock),
                              0
                            );
                            const stMeta = getSellerProductStatusMeta(p.status);
                            const isExpanded = Boolean(expandedProductIds[p.id]);
                            const catName = categoryNameById.get(p.category_id) ?? "Chưa phân loại";
                            const cover = getCoverImage(p);

                            return (
                              <React.Fragment key={p.id}>
                                <TableRow
                                  className="cursor-pointer"
                                  onClick={() => setDrawerProductId(p.id)}
                                >
                                  <IndexTableSelectRowCell
                                    rowId={p.id}
                                    label={`Chọn sản phẩm ${p.name}`}
                                  />
                                  <TableCell className="max-w-xs whitespace-normal">
                                    <div className="flex items-center gap-3">
                                      <img
                                        src={cover}
                                        alt={p.name}
                                        className="size-10 shrink-0 rounded-md border border-border bg-muted object-cover"
                                        width={40}
                                        height={40}
                                      />
                                      <div className="min-w-0">
                                        <button
                                          type="button"
                                          className="line-clamp-2 text-left font-medium text-foreground hover:text-brand hover:underline"
                                          title={p.name}
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            setDrawerProductId(p.id);
                                          }}
                                        >
                                          {p.name}
                                        </button>
                                        <div className="truncate text-xs text-muted-foreground">
                                          {formatInt(allSkus.length)} SKU
                                          {p.slug ? ` · /${p.slug}` : ""}
                                        </div>
                                        {p.status === "REJECTED" && p.rejection_reason && (
                                          <div className="mt-0.5 text-xs text-destructive">
                                            Từ chối: {p.rejection_reason}
                                          </div>
                                        )}
                                      </div>
                                    </div>
                                  </TableCell>
                                  <TableCell>
                                    <StatusBadge tone={productStatusTone(p.status)}>
                                      {stMeta.label}
                                    </StatusBadge>
                                  </TableCell>
                                  <TableCell onClick={(e) => e.stopPropagation()}>
                                    <div className="flex items-center gap-2">
                                      <span
                                        className={cn(
                                          "tabular-nums",
                                          availStock === 0
                                            ? "font-semibold text-destructive"
                                            : "text-foreground"
                                        )}
                                      >
                                        {availStock === 0
                                          ? `0 còn / ${formatInt(totalStock)}`
                                          : `${formatInt(availStock)} còn / ${formatInt(totalStock)}`}
                                      </span>
                                      <Button
                                        type="button"
                                        variant="ghost"
                                        size="xs"
                                        aria-expanded={isExpanded}
                                        onClick={() => toggleExpand(p.id)}
                                      >
                                        <span>{isExpanded ? "Đóng" : "Sửa tồn kho"}</span>
                                        {isExpanded ? (
                                          <ChevronUp className="size-3.5" aria-hidden="true" />
                                        ) : (
                                          <ChevronDown className="size-3.5" aria-hidden="true" />
                                        )}
                                      </Button>
                                    </div>
                                  </TableCell>
                                  <TableCell className="max-w-40 truncate text-muted-foreground">
                                    <span title={catName}>{catName}</span>
                                  </TableCell>
                                  <TableCell className="text-right font-medium tabular-nums">
                                    {formatPriceRange(p)}
                                  </TableCell>
                                  <TableCell
                                    className="text-right"
                                    onClick={(e) => e.stopPropagation()}
                                  >
                                    <div className="inline-flex items-center justify-end gap-1">
                                      <Button variant="ghost" size="xs" asChild>
                                        <Link href={`/seller/products/${p.id}`}>Sửa</Link>
                                      </Button>
                                      <Button
                                        type="button"
                                        variant="ghost"
                                        size="xs"
                                        className="text-destructive hover:text-destructive"
                                        onClick={() => setConfirmDeleteProduct(p)}
                                      >
                                        Xóa
                                      </Button>
                                    </div>
                                  </TableCell>
                                </TableRow>

                                {isExpanded && (
                                  <TableRow className="bg-muted/45 hover:bg-muted/45">
                                    <TableCell colSpan={7} className="py-3 whitespace-normal">
                                      <div className="space-y-2 pl-2 lg:pl-12">
                                        {allSkus.length === 0 ? (
                                          <span className="text-xs text-muted-foreground">
                                            Sản phẩm chưa có biến thể SKU.
                                          </span>
                                        ) : (
                                          allSkus.map((sku) => {
                                            const draftVal =
                                              stockDrafts[sku.id] ?? String(sku.stock);
                                            const stockError = stockSaveRefused[sku.id]
                                              ? stockDraftError(draftVal, sku.reserved_stock)
                                              : null;
                                            const stockErrorId = `stock-error-${sku.id}`;
                                            const isSaving = savingSkuId === sku.id;
                                            return (
                                              <div
                                                key={sku.id}
                                                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-card px-3 py-2"
                                              >
                                                <div className="min-w-0">
                                                  <div className="flex flex-wrap items-center gap-2 text-xs">
                                                    <Badge
                                                      variant="secondary"
                                                      className="rounded-md font-mono"
                                                    >
                                                      {sku.sku_code}
                                                    </Badge>
                                                    <span className="font-medium text-foreground">
                                                      {sku.name}
                                                    </span>
                                                  </div>
                                                  <div className="mt-0.5 text-xs text-muted-foreground tabular-nums">
                                                    Giá {formatVnd(sku.price_vnd)} · Khả dụng{" "}
                                                    <span
                                                      className={cn(
                                                        sku.available_stock <= 0 &&
                                                          "font-semibold text-destructive"
                                                      )}
                                                    >
                                                      {formatInt(sku.available_stock)}
                                                    </span>{" "}
                                                    · Giữ {formatInt(sku.reserved_stock)} · Tổng{" "}
                                                    {formatInt(sku.stock)}
                                                  </div>
                                                </div>
                                                <div className="flex flex-wrap items-center gap-2">
                                                  <Input
                                                    type="number"
                                                    min={sku.reserved_stock}
                                                    step={1}
                                                    value={draftVal}
                                                    onChange={(e) =>
                                                      setStockDrafts((prev) => ({
                                                        ...prev,
                                                        [sku.id]: e.target.value,
                                                      }))
                                                    }
                                                    aria-label={`Tồn kho tổng của ${sku.sku_code}`}
                                                    aria-invalid={Boolean(stockError)}
                                                    aria-describedby={
                                                      stockError ? stockErrorId : undefined
                                                    }
                                                    className="h-8 w-20 bg-card text-right tabular-nums"
                                                  />
                                                  <Button
                                                    type="button"
                                                    variant="outline"
                                                    size="xs"
                                                    disabled={isSaving}
                                                    onClick={() =>
                                                      handleSaveStockDraft(sku, draftVal)
                                                    }
                                                  >
                                                    {isSaving ? "Đang lưu..." : "Lưu"}
                                                  </Button>
                                                  <Button
                                                    type="button"
                                                    variant="ghost"
                                                    size="xs"
                                                    onClick={() => openStockHistory(p, sku)}
                                                  >
                                                    <History
                                                      className="size-3.5"
                                                      aria-hidden="true"
                                                    />
                                                    <span>Lịch sử tồn kho</span>
                                                  </Button>
                                                </div>
                                                <FieldError
                                                  id={stockErrorId}
                                                  className="basis-full text-right text-xs"
                                                >
                                                  {stockError}
                                                </FieldError>
                                              </div>
                                            );
                                          })
                                        )}
                                      </div>
                                    </TableCell>
                                  </TableRow>
                                )}
                              </React.Fragment>
                            );
                          })}
                        </TableBody>
                      </Table>
                    </div>

                    {/* Mobile Product Cards */}
                    <div className="divide-y divide-border lg:hidden">
                      <div className="flex items-center justify-between bg-muted/20 px-4 py-1">
                        <IndexTableSelectAllCheckbox label="Chọn tất cả trên trang" />
                      </div>
                      {visibleProducts.map((p) => {
                        const allSkus = p.skus ?? [];
                        const availStock = allSkus.reduce(
                          (sum, s) => sum + Math.max(0, s.available_stock),
                          0
                        );
                        const stMeta = getSellerProductStatusMeta(p.status);
                        const isExpanded = Boolean(expandedProductIds[p.id]);
                        const cover = getCoverImage(p);
                        return (
                          <div key={p.id} className="space-y-2.5 px-4 py-3">
                            <div className="flex items-start gap-3">
                              <IndexTableSelectCheckbox
                                rowId={p.id}
                                label={`Chọn sản phẩm ${p.name}`}
                                className="mt-0.5"
                              />
                              <img
                                src={cover}
                                alt={p.name}
                                className="size-11 shrink-0 rounded-md border border-border bg-muted object-cover"
                                width={44}
                                height={44}
                              />
                              <div className="min-w-0 flex-1">
                                <button
                                  type="button"
                                  onClick={() => setDrawerProductId(p.id)}
                                  className="line-clamp-2 text-left text-sm font-medium text-foreground"
                                >
                                  {p.name}
                                </button>
                                <div className="mt-1 text-sm font-semibold text-foreground tabular-nums">
                                  {formatPriceRange(p)}
                                </div>
                                <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground tabular-nums">
                                  <span
                                    className={cn(
                                      availStock === 0 && "font-semibold text-destructive"
                                    )}
                                  >
                                    Khả dụng {formatInt(availStock)}
                                  </span>
                                  <span>·</span>
                                  <span>{formatInt(allSkus.length)} SKU</span>
                                </div>
                                {p.status === "REJECTED" && p.rejection_reason && (
                                  <div className="mt-1 text-xs text-destructive">
                                    Từ chối: {p.rejection_reason}
                                  </div>
                                )}
                              </div>
                            </div>

                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <StatusBadge tone={productStatusTone(p.status)}>
                                {stMeta.label}
                              </StatusBadge>
                              <div className="flex items-center gap-2">
                                <Button
                                  type="button"
                                  variant="outline"
                                  size="sm"
                                  className="min-h-10"
                                  aria-expanded={isExpanded}
                                  onClick={() => toggleExpand(p.id)}
                                >
                                  {isExpanded ? "Đóng" : "Sửa tồn kho"}
                                </Button>
                                <Button variant="ghost" size="sm" className="min-h-10" asChild>
                                  <Link href={`/seller/products/${p.id}`}>Sửa</Link>
                                </Button>
                              </div>
                            </div>

                            {isExpanded && allSkus.length > 0 && (
                              <div className="space-y-2 rounded-lg border border-border bg-muted/40 p-2.5">
                                {allSkus.map((sku) => {
                                  const draftVal = stockDrafts[sku.id] ?? String(sku.stock);
                                  const stockError = stockSaveRefused[sku.id]
                                    ? stockDraftError(draftVal, sku.reserved_stock)
                                    : null;
                                  const stockErrorId = `stock-error-mobile-${sku.id}`;
                                  const isSaving = savingSkuId === sku.id;
                                  return (
                                    <div
                                      key={sku.id}
                                      className="space-y-2 rounded-md border border-border bg-card p-2.5"
                                    >
                                      <div>
                                        <div className="font-mono text-xs font-semibold text-foreground">
                                          {sku.sku_code}
                                        </div>
                                        <div className="text-xs text-muted-foreground tabular-nums">
                                          {sku.name} · Khả dụng{" "}
                                          <span
                                            className={cn(
                                              sku.available_stock <= 0 &&
                                                "font-semibold text-destructive"
                                            )}
                                          >
                                            {formatInt(sku.available_stock)}
                                          </span>
                                        </div>
                                      </div>
                                      <div className="flex flex-wrap items-center gap-2">
                                        <Input
                                          type="number"
                                          min={sku.reserved_stock}
                                          step={1}
                                          value={draftVal}
                                          onChange={(e) =>
                                            setStockDrafts((prev) => ({
                                              ...prev,
                                              [sku.id]: e.target.value,
                                            }))
                                          }
                                          aria-label={`Tồn kho của ${sku.sku_code}`}
                                          aria-invalid={Boolean(stockError)}
                                          aria-describedby={stockError ? stockErrorId : undefined}
                                          className="h-10 w-24 text-right tabular-nums"
                                        />
                                        <Button
                                          type="button"
                                          variant="outline"
                                          size="sm"
                                          className="min-h-10"
                                          disabled={isSaving}
                                          onClick={() => handleSaveStockDraft(sku, draftVal)}
                                        >
                                          {isSaving ? "Đang lưu..." : "Lưu"}
                                        </Button>
                                        <Button
                                          type="button"
                                          variant="ghost"
                                          size="sm"
                                          className="min-h-10"
                                          onClick={() => openStockHistory(p, sku)}
                                        >
                                          Lịch sử tồn kho
                                        </Button>
                                      </div>
                                      <FieldError id={stockErrorId} className="text-xs">
                                        {stockError}
                                      </FieldError>
                                    </div>
                                  );
                                })}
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
          </div>

          {/* Low Stock Quick Restock Card */}
          {lowStockRows.length > 0 && (
            <Card aria-labelledby="restock-heading">
              <CardHeader>
                <CardTitle id="restock-heading">
                  SKU cần nhập kho ({formatInt(lowStockRows.length)})
                </CardTitle>
                <CardDescription>Tồn khả dụng ≤ 5 trên trang hiện tại</CardDescription>
              </CardHeader>
              <CardContent className="px-0 pb-0">
                <div className="hidden lg:block">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Sản phẩm &amp; biến thể</TableHead>
                        <TableHead>Mã SKU</TableHead>
                        <TableHead className="text-right">Đơn giá</TableHead>
                        <TableHead className="text-right">Tồn khả dụng</TableHead>
                        <TableHead className="text-right">Thao tác</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {lowStockRows.map(({ product, sku }) => {
                        const isSaving = savingSkuId === sku.id;
                        return (
                          <TableRow key={sku.id}>
                            <TableCell className="max-w-72 whitespace-normal">
                              <div className="flex items-center gap-3">
                                <img
                                  src={sku.image_url || getCoverImage(product)}
                                  alt={product.name}
                                  className="size-9 shrink-0 rounded-md border border-border bg-muted object-cover"
                                  width={36}
                                  height={36}
                                />
                                <div className="min-w-0">
                                  <Link
                                    href={`/seller/products/${product.id}`}
                                    className="line-clamp-1 font-medium text-foreground hover:text-brand hover:underline"
                                  >
                                    {product.name}
                                  </Link>
                                  <div className="text-xs text-muted-foreground">
                                    {sku.name || sku.sku_code}
                                  </div>
                                </div>
                              </div>
                            </TableCell>
                            <TableCell className="font-mono text-xs">{sku.sku_code}</TableCell>
                            <TableCell className="text-right tabular-nums">
                              {formatVnd(sku.price_vnd)}
                            </TableCell>
                            <TableCell className="text-right tabular-nums">
                              <span
                                className={cn(
                                  "font-medium",
                                  sku.available_stock <= 0 ? "text-destructive" : "text-foreground"
                                )}
                              >
                                {sku.available_stock <= 0
                                  ? "Hết hàng"
                                  : `Còn ${formatInt(sku.available_stock)} sản phẩm`}
                              </span>
                            </TableCell>
                            <TableCell className="text-right">
                              <div className="inline-flex items-center justify-end gap-1">
                                <Button
                                  type="button"
                                  variant="outline"
                                  size="xs"
                                  disabled={isSaving}
                                  onClick={() => void handleUpdateSkuStock(sku, sku.stock + 10)}
                                >
                                  {isSaving ? "Đang lưu..." : "+10 sản phẩm"}
                                </Button>
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="xs"
                                  onClick={() => openStockHistory(product, sku)}
                                >
                                  Lịch sử tồn kho
                                </Button>
                                <Button variant="ghost" size="xs" asChild>
                                  <Link href={`/seller/products/${product.id}`}>Sửa</Link>
                                </Button>
                              </div>
                            </TableCell>
                          </TableRow>
                        );
                      })}
                    </TableBody>
                  </Table>
                </div>

                <div className="divide-y divide-border lg:hidden">
                  {lowStockRows.map(({ product, sku }) => {
                    const isSaving = savingSkuId === sku.id;
                    return (
                      <div key={sku.id} className="space-y-2 px-4 py-3">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <Link
                              href={`/seller/products/${product.id}`}
                              className="line-clamp-1 text-sm font-medium text-foreground"
                            >
                              {product.name} ({sku.name || sku.sku_code})
                            </Link>
                            <div className="font-mono text-xs text-muted-foreground">
                              {sku.sku_code}
                            </div>
                          </div>
                          <span
                            className={cn(
                              "shrink-0 text-xs font-semibold tabular-nums",
                              sku.available_stock <= 0 ? "text-destructive" : "text-foreground"
                            )}
                          >
                            {sku.available_stock <= 0
                              ? "Hết hàng"
                              : `Còn ${formatInt(sku.available_stock)} sản phẩm`}
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-xs text-muted-foreground tabular-nums">
                            {formatVnd(sku.price_vnd)}
                          </span>
                          <div className="flex items-center gap-2">
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              className="min-h-10"
                              disabled={isSaving}
                              onClick={() => void handleUpdateSkuStock(sku, sku.stock + 10)}
                            >
                              {isSaving ? "Đang lưu..." : "+10 sản phẩm"}
                            </Button>
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              className="min-h-10"
                              onClick={() => openStockHistory(product, sku)}
                            >
                              Lịch sử tồn kho
                            </Button>
                            <Button variant="ghost" size="sm" className="min-h-10" asChild>
                              <Link href={`/seller/products/${product.id}`}>Sửa</Link>
                            </Button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </CardContent>
            </Card>
          )}
        </>
      )}

      {/* Slide-over Quick SKU Inventory Sheet */}
      <Sheet
        open={Boolean(drawerProduct)}
        onOpenChange={(open) => !open && setDrawerProductId(null)}
      >
        <SheetContent side="right" className="w-full overflow-y-auto sm:max-w-md">
          {drawerProduct ? (
            <>
              <SheetHeader>
                <div className="flex flex-wrap items-center gap-2 pr-6">
                  <SheetTitle className="text-base">{drawerProduct.name}</SheetTitle>
                  <StatusBadge tone={productStatusTone(drawerProduct.status)}>
                    {getSellerProductStatusMeta(drawerProduct.status).label}
                  </StatusBadge>
                </div>
                <SheetDescription>
                  {categoryNameById.get(drawerProduct.category_id) ?? "Chưa phân loại"} ·{" "}
                  {formatInt((drawerProduct.skus ?? []).filter((s) => s.is_active).length)} SKU
                </SheetDescription>
              </SheetHeader>

              <div className="flex-1 divide-y divide-border px-4">
                {(drawerProduct.skus ?? [])
                  .filter((s) => s.is_active)
                  .map((sku) => (
                    <div
                      key={sku.id}
                      className="flex items-center justify-between gap-3 py-3 text-sm"
                    >
                      <div className="min-w-0">
                        <div className="truncate font-medium text-foreground">
                          {sku.name || sku.sku_code}
                        </div>
                        <div className="text-xs text-muted-foreground tabular-nums">
                          {sku.sku_code} · {formatVnd(sku.price_vnd)}
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        <span
                          className={cn(
                            "text-xs font-medium tabular-nums",
                            sku.available_stock <= 0
                              ? "text-destructive"
                              : sku.available_stock <= 5
                                ? "text-badge-warning-ink"
                                : "text-foreground"
                          )}
                        >
                          {sku.available_stock <= 0
                            ? "Hết hàng"
                            : `Còn ${formatInt(sku.available_stock)} sản phẩm`}
                        </span>
                        <Button
                          type="button"
                          variant="ghost"
                          size="xs"
                          onClick={() => openStockHistory(drawerProduct, sku)}
                        >
                          Lịch sử
                        </Button>
                      </div>
                    </div>
                  ))}
              </div>

              <SheetFooter className="flex-row items-center justify-between gap-2 border-t border-border">
                <span className="text-xs text-muted-foreground tabular-nums">
                  Tổng khả dụng: {formatInt(totalAvailable(drawerProduct))}
                </span>
                <Button size="sm" asChild>
                  <Link
                    href={`/seller/products/${drawerProduct.id}`}
                    onClick={() => setDrawerProductId(null)}
                  >
                    <span>Chỉnh sửa sản phẩm</span>
                    <ArrowUpRight className="size-4" aria-hidden="true" />
                  </Link>
                </Button>
              </SheetFooter>
            </>
          ) : null}
        </SheetContent>
      </Sheet>

      {/* S03 Stock History Dialog */}
      <Dialog
        open={Boolean(historyTarget)}
        onOpenChange={(open) => {
          if (!open) closeStockHistory();
        }}
      >
        <DialogContent className="max-h-5/6 overflow-y-auto sm:max-w-3xl">
          {historyTarget ? (
            <>
              <DialogHeader>
                <DialogTitle>Lịch sử tồn kho SKU</DialogTitle>
                <DialogDescription className="space-y-0.5">
                  <span className="block">
                    {historyTarget.sku.sku_code} · {historyTarget.sku.name} —{" "}
                    {historyTarget.product.name}
                  </span>
                  <span className="block tabular-nums">
                    Hiện tại: Tổng {formatInt(historyTarget.sku.stock)} · Khả dụng{" "}
                    {formatInt(historyTarget.sku.available_stock)} · Đang giữ{" "}
                    {formatInt(historyTarget.sku.reserved_stock)}
                  </span>
                </DialogDescription>
              </DialogHeader>

              <div className="flex flex-wrap items-center gap-2">
                <Select
                  value={historyChangeType}
                  onValueChange={(v) => {
                    setHistoryChangeType(v);
                    setHistoryPage(1);
                  }}
                >
                  <SelectTrigger
                    size="sm"
                    aria-label="Lọc loại biến động tồn kho"
                    className="w-48 bg-card"
                  >
                    <SelectValue>
                      {historyChangeType === "all"
                        ? "Mọi loại biến động"
                        : getStockHistoryChangeMeta(historyChangeType).label}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">Mọi loại biến động</SelectItem>
                    <SelectItem value="MANUAL_UPDATE">Cập nhật thủ công</SelectItem>
                    <SelectItem value="RESERVE">Giữ tồn đặt hàng</SelectItem>
                    <SelectItem value="RELEASE">Hoàn tồn hủy đơn</SelectItem>
                    <SelectItem value="CONFIRM">Xuất kho xác nhận</SelectItem>
                    <SelectItem value="RESTOCK">Nhập lại kho</SelectItem>
                  </SelectContent>
                </Select>

                <Input
                  type="date"
                  value={historyFromDate}
                  onChange={(e) => {
                    setHistoryFromDate(e.target.value);
                    setHistoryPage(1);
                  }}
                  aria-label="Từ ngày"
                  className="h-8 w-36"
                />
                <Input
                  type="date"
                  value={historyToDate}
                  onChange={(e) => {
                    setHistoryToDate(e.target.value);
                    setHistoryPage(1);
                  }}
                  aria-label="Đến ngày"
                  className="h-8 w-36"
                />
                {(historyChangeType !== "all" || historyFromDate || historyToDate) && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      setHistoryChangeType("all");
                      setHistoryFromDate("");
                      setHistoryToDate("");
                      setHistoryPage(1);
                    }}
                  >
                    Đặt lại
                  </Button>
                )}
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={historyLoading}
                  onClick={() => void loadStockHistory()}
                >
                  Làm mới
                </Button>
              </div>

              {historyError && (
                <Alert variant="destructive">
                  <AlertTriangle className="size-4" aria-hidden="true" />
                  <AlertDescription>{historyError}</AlertDescription>
                </Alert>
              )}

              {historyLoading ? (
                <div className="space-y-2 py-2" role="status">
                  {Array.from({ length: 4 }).map((_, idx) => (
                    <Skeleton key={idx} className="h-9 w-full" />
                  ))}
                </div>
              ) : historyItems.length === 0 ? (
                <p className="py-6 text-center text-sm text-muted-foreground">
                  Chưa có bản ghi biến động tồn kho khớp bộ lọc.
                </p>
              ) : (
                <>
                  <div className="hidden overflow-hidden rounded-lg border border-border md:block">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Thời điểm</TableHead>
                          <TableHead>Loại biến động</TableHead>
                          <TableHead className="text-right">Thay đổi</TableHead>
                          <TableHead className="text-right">Tổng tồn</TableHead>
                          <TableHead className="text-right">Đang giữ</TableHead>
                          <TableHead>Lý do / đơn hàng</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {historyItems.map((item) => {
                          const meta = getStockHistoryChangeMeta(item.change_type);
                          return (
                            <TableRow key={item.id}>
                              <TableCell className="text-xs text-muted-foreground tabular-nums">
                                {item.created_at ? formatDateTimeVi(item.created_at) : "—"}
                              </TableCell>
                              <TableCell>
                                <StatusBadge tone={mapLegacyTone(meta.tone)}>
                                  {meta.label}
                                </StatusBadge>
                              </TableCell>
                              <TableCell className="text-right tabular-nums">
                                <strong
                                  className={cn(
                                    item.delta > 0
                                      ? "text-badge-success-ink"
                                      : item.delta < 0
                                        ? "text-destructive"
                                        : "text-foreground"
                                  )}
                                >
                                  {formatSignedInt(item.delta)}
                                </strong>
                              </TableCell>
                              <TableCell className="text-right text-xs tabular-nums">
                                {formatInt(item.stock_before)} → {formatInt(item.stock_after)}
                              </TableCell>
                              <TableCell className="text-right text-xs tabular-nums">
                                {formatInt(item.reserved_before)} → {formatInt(item.reserved_after)}
                              </TableCell>
                              <TableCell className="whitespace-normal text-xs">
                                <span>
                                  {formatStockHistoryReason(item.change_type, item.reason)}
                                </span>
                                {item.order_id && (
                                  <>
                                    {" · "}
                                    <Link
                                      href={`/seller/orders/${item.order_id}`}
                                      className="font-medium text-brand hover:underline"
                                      onClick={closeStockHistory}
                                    >
                                      Xem đơn hàng
                                    </Link>
                                  </>
                                )}
                              </TableCell>
                            </TableRow>
                          );
                        })}
                      </TableBody>
                    </Table>
                  </div>

                  <div className="divide-y divide-border rounded-lg border border-border md:hidden">
                    {historyItems.map((item) => {
                      const meta = getStockHistoryChangeMeta(item.change_type);
                      return (
                        <div key={item.id} className="space-y-1.5 p-3">
                          <div className="flex items-center justify-between gap-2">
                            <StatusBadge tone={mapLegacyTone(meta.tone)}>{meta.label}</StatusBadge>
                            <strong
                              className={cn(
                                "text-sm tabular-nums",
                                item.delta > 0
                                  ? "text-badge-success-ink"
                                  : item.delta < 0
                                    ? "text-destructive"
                                    : "text-foreground"
                              )}
                            >
                              {formatSignedInt(item.delta)}
                            </strong>
                          </div>
                          <div className="text-xs text-muted-foreground tabular-nums">
                            {item.created_at ? formatDateTimeVi(item.created_at) : "—"} · Tổng{" "}
                            {formatInt(item.stock_before)} → {formatInt(item.stock_after)}
                          </div>
                          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                            <span>{formatStockHistoryReason(item.change_type, item.reason)}</span>
                            {item.order_id && (
                              <Link
                                href={`/seller/orders/${item.order_id}`}
                                className="font-medium text-brand hover:underline"
                                onClick={closeStockHistory}
                              >
                                Xem đơn hàng
                              </Link>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {historyTotalPages > 1 && (
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-2 text-xs text-muted-foreground tabular-nums">
                      <span>
                        Trang {formatInt(historyPage)} / {formatInt(historyTotalPages)} ·{" "}
                        {formatInt(historyTotal)} bản ghi
                      </span>
                      <div className="flex items-center gap-1.5">
                        <Button
                          type="button"
                          variant="outline"
                          size="xs"
                          disabled={historyPage <= 1 || historyLoading}
                          onClick={() => setHistoryPage((p) => Math.max(1, p - 1))}
                        >
                          Trước
                        </Button>
                        <Button
                          type="button"
                          variant="outline"
                          size="xs"
                          disabled={historyPage >= historyTotalPages || historyLoading}
                          onClick={() => setHistoryPage((p) => Math.min(historyTotalPages, p + 1))}
                        >
                          Sau
                        </Button>
                      </div>
                    </div>
                  )}
                </>
              )}
            </>
          ) : null}
        </DialogContent>
      </Dialog>

      {/* UC-S13 2-Step CSV Import Dialog */}
      <Dialog
        open={importModalOpen}
        onOpenChange={(open) => {
          if (!open && !importUploading && !confirmingImport) {
            setImportModalOpen(false);
          }
        }}
      >
        <DialogContent className="max-h-5/6 grid-cols-1 overflow-x-hidden overflow-y-auto sm:max-w-3xl">
          <DialogHeader className="min-w-0 pr-8 text-left">
            <DialogTitle>Nhập sản phẩm hàng loạt bằng tệp CSV</DialogTitle>
            <DialogDescription>
              Tải tệp lên để kiểm tra từng dòng, sau đó xác nhận nhập các dòng hợp lệ.
            </DialogDescription>
          </DialogHeader>

          <Alert>
            <Info className="size-4" aria-hidden="true" />
            <AlertDescription>
              <p>
                Tệp CSV UTF-8 tối đa <strong>1 MB</strong> và{" "}
                <strong>{formatInt(MAX_IMPORT_CSV_ROWS)} dòng dữ liệu</strong>. Sản phẩm tạo mới sẽ
                vào mục <strong>Chờ duyệt</strong>.
              </p>
            </AlertDescription>
          </Alert>

          {importActionError && (
            <Alert variant="destructive">
              <AlertTriangle className="size-4" aria-hidden="true" />
              <AlertDescription>{importActionError}</AlertDescription>
            </Alert>
          )}

          {!importJob ? (
            <div className="min-w-0 space-y-4">
              <div className="space-y-2 rounded-lg border border-border bg-muted/35 p-3.5">
                <h3 className="text-sm font-semibold text-foreground">Bước 1: Tải tệp mẫu CSV</h3>
                <div className="flex flex-wrap items-center gap-2">
                  <Select value={importCategoryId} onValueChange={setImportCategoryId}>
                    <SelectTrigger
                      size="sm"
                      aria-label="Chọn danh mục điền sẵn trong mẫu CSV"
                      className="w-full bg-card sm:w-64"
                    >
                      <SelectValue>
                        {importCategoryId === "all"
                          ? "Không điền sẵn danh mục"
                          : (categories.find((cat) => cat.id === importCategoryId)?.name ??
                            "Không điền sẵn danh mục")}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">Không điền sẵn danh mục</SelectItem>
                      {categories
                        .filter((c) => !c.is_prohibited)
                        .map((cat) => (
                          <SelectItem key={cat.id} value={cat.id}>
                            {cat.name}
                          </SelectItem>
                        ))}
                    </SelectContent>
                  </Select>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={downloadingTemplate}
                    onClick={() => void handleDownloadTemplate()}
                  >
                    <Download className="size-3.5" aria-hidden="true" />
                    <span>{downloadingTemplate ? "Đang tải mẫu..." : "Tải mẫu CSV"}</span>
                  </Button>
                </div>
                <p className="text-xs text-muted-foreground">
                  Cột <code>stock</code> trong tệp: Tồn kho · Cột <code>slug</code>: Đường dẫn · Cột{" "}
                  <code>attributes</code>: Thuộc tính.
                </p>
              </div>

              <div className="space-y-2.5 rounded-lg border border-border bg-muted/35 p-3.5">
                <h3 className="text-sm font-semibold text-foreground">
                  Bước 2: Chọn chế độ nhập và tệp CSV
                </h3>
                <RadioGroup
                  value={importMode}
                  onValueChange={(v) => setImportMode(v === "UPSERT" ? "UPSERT" : "CREATE")}
                  className="grid grid-cols-1 gap-2 sm:grid-cols-2"
                  aria-label="Chế độ nhập tệp CSV"
                >
                  <Label
                    htmlFor="import-mode-create"
                    className={cn(
                      "flex cursor-pointer items-start gap-2.5 rounded-lg border p-2.5 transition-colors",
                      importMode === "CREATE"
                        ? "border-brand bg-card"
                        : "border-border bg-card/60 hover:bg-card"
                    )}
                  >
                    <RadioGroupItem id="import-mode-create" value="CREATE" className="mt-0.5" />
                    <span className="space-y-0.5">
                      <span className="block text-xs font-semibold text-foreground">Thêm mới</span>
                      <span className="block text-xs font-normal text-muted-foreground">
                        Tạo sản phẩm mới từ từng dòng hợp lệ; báo lỗi nếu trùng mã SKU hiện có.
                      </span>
                    </span>
                  </Label>
                  <Label
                    htmlFor="import-mode-upsert"
                    className={cn(
                      "flex cursor-pointer items-start gap-2.5 rounded-lg border p-2.5 transition-colors",
                      importMode === "UPSERT"
                        ? "border-brand bg-card"
                        : "border-border bg-card/60 hover:bg-card"
                    )}
                  >
                    <RadioGroupItem id="import-mode-upsert" value="UPSERT" className="mt-0.5" />
                    <span className="space-y-0.5">
                      <span className="block text-xs font-semibold text-foreground">
                        Cập nhật theo mã SKU
                      </span>
                      <span className="block text-xs font-normal text-muted-foreground">
                        Cập nhật giá, tồn kho và thông tin khi trùng mã SKU trong cửa hàng; mã mới
                        sẽ tạo mới.
                      </span>
                    </span>
                  </Label>
                </RadioGroup>
                <div className="space-y-2 rounded-lg border border-dashed border-input bg-card p-4">
                  <Input
                    ref={importFileInputRef}
                    type="file"
                    accept=".csv,text/csv"
                    onChange={handleSelectCsvFile}
                    aria-label="Chọn tệp CSV sản phẩm"
                    className="cursor-pointer"
                  />
                  {importFile && (
                    <p className="text-xs text-muted-foreground">
                      Đã chọn: <strong className="text-foreground">{importFile.name}</strong> (
                      {Math.max(1, Math.round(importFile.size / 1024))} KB)
                    </p>
                  )}
                  {importFileError && (
                    <p className="text-xs text-destructive" role="alert">
                      {importFileError}
                    </p>
                  )}
                </div>
              </div>

              <DialogFooter>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={importUploading}
                  onClick={() => setImportModalOpen(false)}
                >
                  Hủy
                </Button>
                <Button
                  type="button"
                  size="sm"
                  disabled={!importFile || importUploading}
                  onClick={() => void handleUploadCsv()}
                >
                  {importUploading ? "Đang tải lên..." : "Tải lên & kiểm tra"}
                </Button>
              </DialogFooter>
            </div>
          ) : (
            <div className="min-w-0 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-muted/35 p-3">
                <div className="min-w-0 space-y-0.5">
                  <div className="truncate text-sm font-semibold text-foreground">
                    {importJob.filename || "Tệp CSV đã tải lên"}
                  </div>
                  <div className="text-xs text-muted-foreground">
                    Chế độ:{" "}
                    <span className="font-medium text-foreground">
                      {getImportModeLabel(importJob.mode)}
                    </span>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  {(() => {
                    const jobMeta = getImportJobStatusMeta(importJob);
                    return (
                      <StatusBadge tone={mapLegacyTone(jobMeta.tone)}>{jobMeta.label}</StatusBadge>
                    );
                  })()}
                  {!isImportJobPollingStatus(importJob.status) && (
                    <Button type="button" variant="ghost" size="xs" onClick={resetImportJobState}>
                      Tải tệp khác
                    </Button>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2 sm:grid-cols-6">
                <div className="rounded-lg border border-border bg-card p-2.5 text-center">
                  <div className="text-xs text-muted-foreground">Tổng dòng</div>
                  <div className="mt-0.5 text-base font-semibold tabular-nums">
                    {formatInt(importJob.total_rows)}
                  </div>
                </div>
                <div className="rounded-lg border border-border bg-card p-2.5 text-center">
                  <div className="text-xs text-muted-foreground">Hợp lệ</div>
                  <div className="mt-0.5 text-base font-semibold text-badge-success-ink tabular-nums">
                    {formatInt(importJob.valid_rows)}
                  </div>
                </div>
                <div className="rounded-lg border border-border bg-card p-2.5 text-center">
                  <div className="text-xs text-muted-foreground">Lỗi kiểm tra</div>
                  <div
                    className={cn(
                      "mt-0.5 text-base font-semibold tabular-nums",
                      importJob.invalid_rows > 0 && "text-destructive"
                    )}
                  >
                    {formatInt(importJob.invalid_rows)}
                  </div>
                </div>
                <div className="rounded-lg border border-border bg-card p-2.5 text-center">
                  <div className="text-xs text-muted-foreground">Đã tạo mới</div>
                  <div className="mt-0.5 text-base font-semibold text-badge-success-ink tabular-nums">
                    {formatInt(importJob.created_rows)}
                  </div>
                </div>
                <div className="rounded-lg border border-border bg-card p-2.5 text-center">
                  <div className="text-xs text-muted-foreground">Đã cập nhật</div>
                  <div className="mt-0.5 text-base font-semibold text-badge-info-ink tabular-nums">
                    {formatInt(importJob.updated_rows ?? 0)}
                  </div>
                </div>
                <div className="rounded-lg border border-border bg-card p-2.5 text-center">
                  <div className="text-xs text-muted-foreground">Thất bại</div>
                  <div
                    className={cn(
                      "mt-0.5 text-base font-semibold tabular-nums",
                      importJob.failed_rows > 0 && "text-destructive"
                    )}
                  >
                    {formatInt(importJob.failed_rows)}
                  </div>
                </div>
              </div>

              {isImportJobPollingStatus(importJob.status) && (
                <Alert>
                  <RefreshCw className="size-4 animate-spin" aria-hidden="true" />
                  <AlertDescription>
                    Hệ thống đang xử lý tệp CSV, trạng thái sẽ cập nhật tự động...
                  </AlertDescription>
                </Alert>
              )}

              {importJob.error_message && (
                <Alert variant="destructive">
                  <AlertTriangle className="size-4" aria-hidden="true" />
                  <AlertDescription>
                    {translateProductImportJobError(importJob.error_message)}
                  </AlertDescription>
                </Alert>
              )}

              {importJob.status === "READY" && (
                <Alert>
                  {importJob.valid_rows > 0 ? (
                    <CheckCircle2 className="size-4 text-badge-success-ink" aria-hidden="true" />
                  ) : (
                    <AlertTriangle className="size-4" aria-hidden="true" />
                  )}
                  <AlertDescription>
                    {importJob.valid_rows > 0
                      ? (importJob.mode ?? "").toUpperCase() === "UPSERT"
                        ? `Có ${formatInt(importJob.valid_rows)} dòng hợp lệ sẵn sàng cập nhật theo mã SKU hoặc tạo mới.`
                        : `Có ${formatInt(importJob.valid_rows)} dòng hợp lệ sẵn sàng tạo mới (vào mục Chờ duyệt).`
                      : "Không có dòng hợp lệ nào để nhập. Tải tệp danh sách lỗi để chỉnh sửa rồi tải lên lại."}
                  </AlertDescription>
                </Alert>
              )}

              {importJob.status === "COMPLETED" && (
                <Alert>
                  <CheckCircle2 className="size-4 text-badge-success-ink" aria-hidden="true" />
                  <AlertDescription>
                    <p>
                      Hoàn tất nhập CSV: đã tạo{" "}
                      <strong className="tabular-nums">{formatInt(importJob.created_rows)}</strong>{" "}
                      sản phẩm mới
                      {(importJob.updated_rows ?? 0) > 0 ||
                      (importJob.mode ?? "").toUpperCase() === "UPSERT" ? (
                        <>
                          {" "}
                          và cập nhật{" "}
                          <strong className="tabular-nums">
                            {formatInt(importJob.updated_rows ?? 0)}
                          </strong>{" "}
                          dòng theo mã SKU
                        </>
                      ) : null}
                      .
                    </p>
                  </AlertDescription>
                </Alert>
              )}

              {hasImportRowErrors && (
                <div className="min-w-0 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-sm font-semibold text-foreground">
                      Danh sách dòng lỗi (
                      {formatInt(importJob.invalid_rows + importJob.failed_rows)})
                    </h3>
                    <Button
                      type="button"
                      variant="outline"
                      size="xs"
                      disabled={downloadingErrors}
                      onClick={() => void handleDownloadImportErrors()}
                    >
                      <Download className="size-3.5" aria-hidden="true" />
                      <span>{downloadingErrors ? "Đang tải..." : "Tải tệp danh sách lỗi"}</span>
                    </Button>
                  </div>

                  {importErrorLoading ? (
                    <div className="space-y-2">
                      <Skeleton className="h-9 w-full" />
                      <Skeleton className="h-9 w-full" />
                    </div>
                  ) : importErrorRows.length === 0 ? (
                    <p className="text-xs text-muted-foreground">
                      Không tải được chi tiết dòng lỗi, vui lòng tải tệp danh sách lỗi.
                    </p>
                  ) : (
                    <>
                      <div className="w-full min-w-0 overflow-x-auto rounded-lg border border-border">
                        <Table>
                          <TableHeader>
                            <TableRow>
                              <TableHead>Dòng dữ liệu</TableHead>
                              <TableHead>Tên sản phẩm</TableHead>
                              <TableHead>Mã SKU</TableHead>
                              <TableHead>Cột lỗi</TableHead>
                              <TableHead>Trạng thái</TableHead>
                              <TableHead>Chi tiết lỗi</TableHead>
                            </TableRow>
                          </TableHeader>
                          <TableBody>
                            {importErrorRows.map((row) => {
                              const rowMeta = getImportRowStatusMeta(row.status);
                              const errDetail = formatCsvImportRowErrorDetail(row);
                              const reasonText = translateProductImportRowErrorExtended(
                                row.error_code,
                                row.error_message
                              );
                              return (
                                <TableRow key={row.id || `${row.row_number}-${row.sku_code}`}>
                                  <TableCell className="whitespace-nowrap font-medium tabular-nums">
                                    {errDetail.rowLabel}
                                  </TableCell>
                                  <TableCell className="whitespace-normal">
                                    {row.product_name || "—"}
                                  </TableCell>
                                  <TableCell className="font-mono text-xs">
                                    {row.sku_code || "—"}
                                  </TableCell>
                                  <TableCell className="whitespace-normal text-xs font-medium text-foreground">
                                    {errDetail.columnLabel}
                                  </TableCell>
                                  <TableCell>
                                    <StatusBadge tone={mapLegacyTone(rowMeta.tone)}>
                                      {rowMeta.label}
                                    </StatusBadge>
                                  </TableCell>
                                  <TableCell
                                    className="whitespace-normal text-xs text-destructive"
                                    title={errDetail.summary}
                                  >
                                    {reasonText}
                                  </TableCell>
                                </TableRow>
                              );
                            })}
                          </TableBody>
                        </Table>
                      </div>

                      {importErrorTotalPages > 1 && (
                        <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground tabular-nums">
                          <span>
                            Trang {formatInt(importErrorPage)} / {formatInt(importErrorTotalPages)}
                          </span>
                          <div className="flex items-center gap-1.5">
                            <Button
                              type="button"
                              variant="outline"
                              size="xs"
                              disabled={importErrorPage <= 1 || importErrorLoading}
                              onClick={() => setImportErrorPage((p) => Math.max(1, p - 1))}
                            >
                              Trước
                            </Button>
                            <Button
                              type="button"
                              variant="outline"
                              size="xs"
                              disabled={
                                importErrorPage >= importErrorTotalPages || importErrorLoading
                              }
                              onClick={() =>
                                setImportErrorPage((p) => Math.min(importErrorTotalPages, p + 1))
                              }
                            >
                              Sau
                            </Button>
                          </div>
                        </div>
                      )}
                    </>
                  )}
                </div>
              )}

              <DialogFooter>
                {importJob.status === "READY" && (
                  <Button
                    type="button"
                    size="sm"
                    disabled={confirmingImport || !canConfirmImportJob(importJob)}
                    onClick={() => void handleConfirmImport()}
                  >
                    {confirmingImport ? "Đang xác nhận..." : "Xác nhận nhập dòng hợp lệ"}
                  </Button>
                )}
                {importJob.status === "COMPLETED" && (
                  <Button type="button" size="sm" onClick={handleViewPendingTabAfterImport}>
                    Xem mục Chờ duyệt
                  </Button>
                )}
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={confirmingImport}
                  onClick={() => setImportModalOpen(false)}
                >
                  Đóng
                </Button>
              </DialogFooter>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Bulk Hide / Show Products Confirmation Dialog (C9) */}
      <AlertDialog
        open={Boolean(bulkConfirmAction && activeBulkPartition)}
        onOpenChange={(open) => {
          if (!open && !bulkVisibilityBusy) setBulkConfirmAction(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {bulkConfirmAction === "hide"
                ? `Ẩn ${formatInt(activeBulkPartition?.eligible.length ?? 0)} sản phẩm?`
                : `Hiện ${formatInt(activeBulkPartition?.eligible.length ?? 0)} sản phẩm?`}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {bulkConfirmAction === "hide"
                ? "Sản phẩm sẽ không còn hiện trên website cửa hàng."
                : "Sản phẩm sẽ hiển thị trở lại trên website cửa hàng."}
              {activeBulkPartition && activeBulkPartition.ineligible.length > 0
                ? ` ${formatInt(activeBulkPartition.ineligible.length)} sản phẩm không đủ điều kiện sẽ được bỏ qua.`
                : ""}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={bulkVisibilityBusy}>Hủy</AlertDialogCancel>
            <AlertDialogAction
              disabled={bulkVisibilityBusy}
              onClick={(e) => {
                e.preventDefault();
                void handleConfirmBulkVisibility();
              }}
            >
              {bulkVisibilityBusy
                ? bulkConfirmAction === "hide"
                  ? "Đang ẩn..."
                  : "Đang hiện..."
                : bulkConfirmAction === "hide"
                  ? "Ẩn"
                  : "Hiện"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Delete Product Confirmation Dialog */}
      <AlertDialog
        open={Boolean(confirmDeleteProduct)}
        onOpenChange={(open) => !open && setConfirmDeleteProduct(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              Xóa sản phẩm &ldquo;{confirmDeleteProduct?.name}&rdquo;?
            </AlertDialogTitle>
            <AlertDialogDescription>
              Sản phẩm sẽ bị xóa vĩnh viễn khỏi cửa hàng và không thể khôi phục.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Hủy</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={!confirmDeleteProduct || deletingId === confirmDeleteProduct.id}
              onClick={() => {
                if (confirmDeleteProduct) {
                  void handleDeleteProduct(confirmDeleteProduct);
                }
              }}
            >
              {confirmDeleteProduct && deletingId === confirmDeleteProduct.id
                ? "Đang xóa..."
                : "Xóa"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
