"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import {
  ChevronRight,
  LayoutGrid,
  Loader2,
  PackageOpen,
  SlidersHorizontal,
  TableProperties,
  X,
} from "lucide-react";
import type { CategoryInfo, Product } from "@/data/products";
import type { Voucher } from "@/data/vouchers";
import { EmptyState } from "@/components/app/EmptyState";
import { ErrorState } from "@/components/app/ErrorState";
import { Money } from "@/components/app/Money";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import {
  buildCategoryProductCounts,
  getCategoryAncestors,
  getCategoryChildren,
} from "@/lib/catalog-map";
import { formatInt } from "@/lib/format";
import { formatVariantLabel } from "@/lib/formatVariant";
import type { SitePublicShopDTO } from "@/lib/site/types";
import { cn } from "@/lib/utils";
import { CatalogFilterControls, type CatalogSortKey } from "./catalog/CatalogFilterControls";
import {
  buildCatalogApiQuery,
  buildCatalogUrl,
  CATALOG_SORT_LABELS,
  filterAndSortCatalogProducts,
  formatCatalogPriceRangeLabel,
  formatCatalogRatingLabel,
  mergeCatalogPages,
  normalizeCatalogSort,
  parseCatalogNonNegativeInt,
  resolveCatalogPageSize,
  selectRelatedNonEmptyCategories,
  VALID_CATALOG_SORTS,
} from "./catalog/catalogHelpers";
import { SiteProductCard } from "./SiteProductCard";
import type { CatalogPageConfig, SiteCardStyle, SiteTemplateConfig } from "./templateTypes";

const SiteRenderer = dynamic(() => import("./SiteRenderer").then((mod) => mod.SiteRenderer));

const CatalogFilterSheet = dynamic(
  () => import("./catalog/CatalogFilterSheet").then((mod) => mod.CatalogFilterSheet),
  { ssr: false }
);

export interface SiteCatalogViewProps {
  brandName: string;
  products: Product[];
  categories: CategoryInfo[];
  initialCategory?: string;
  initialQuery?: string;
  initialMinPrice?: number;
  initialMaxPrice?: number;
  initialMinRatingX100?: number;
  initialSort?: string;
  initialPage?: number;
  initialTotal?: number;
  initialHasMore?: boolean;
  initialCategoryCounts?: Record<string, number>;
  totalShopProducts?: number;
  initialRatingFilterUnavailable?: boolean;
  serverPaged?: boolean;
  pageConfig?: CatalogPageConfig;
  templateConfig?: SiteTemplateConfig;
  shop?: SitePublicShopDTO;
  vouchers?: Voucher[];
  previewMode?: boolean;
}

interface CatalogApiPageResponse {
  items?: Product[];
  page?: number;
  page_size?: number;
  total?: number;
  has_more?: boolean;
  rating_filter_unavailable?: boolean;
}

function resolveCatalogGridClass(
  layout: CatalogPageConfig["layout"],
  columns: number,
  count: number
): string {
  if (layout === "single-strip" || columns === 1) return "flex flex-col gap-3.5";
  if (count <= 1) return "grid grid-cols-1";
  if (count === 2) return "grid grid-cols-1 gap-5 sm:grid-cols-2 lg:gap-8";
  if (layout === "editorial-magazine" || layout === "luxury-curated" || columns === 2) {
    return "grid grid-cols-1 gap-5 sm:grid-cols-2 lg:gap-9";
  }
  if (count === 4 && (columns === 3 || layout === "sidebar-left" || layout === "minimal-gallery")) {
    return "grid grid-cols-2 gap-4 lg:gap-7";
  }
  if (layout === "minimal-gallery") {
    return "grid grid-cols-2 items-start gap-4 lg:grid-cols-3 lg:gap-8 lg:[&>*:nth-child(3n+2)]:mt-10";
  }
  if (columns === 5) {
    if (count === 3) return "grid grid-cols-2 gap-3.5 lg:grid-cols-3 lg:gap-5";
    if (count === 4) return "grid grid-cols-2 gap-3.5 md:grid-cols-4 lg:gap-4";
    return "grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5 lg:gap-4";
  }
  if (columns === 3 || count === 3) {
    return "grid grid-cols-2 gap-4 lg:grid-cols-3 lg:gap-6";
  }
  return "grid grid-cols-2 gap-4 md:grid-cols-3 lg:grid-cols-4 lg:gap-6";
}

export function SiteCatalogView({
  brandName,
  products,
  categories,
  initialCategory = "",
  initialQuery = "",
  initialMinPrice,
  initialMaxPrice,
  initialMinRatingX100,
  initialSort = "newest",
  initialPage = 1,
  initialTotal,
  initialHasMore,
  initialCategoryCounts,
  totalShopProducts,
  initialRatingFilterUnavailable = false,
  serverPaged = false,
  pageConfig,
  templateConfig,
  shop,
  vouchers = [],
  previewMode = false,
}: SiteCatalogViewProps) {
  const useServerPaging = Boolean(serverPaged && !previewMode);
  const layout = pageConfig?.layout ?? templateConfig?.pages.catalog.layout ?? "top-bar";
  const columns = pageConfig?.columns ?? templateConfig?.pages.catalog.columns ?? 4;
  const showFilters =
    pageConfig?.show_filters ?? templateConfig?.pages.catalog.show_filters ?? true;
  const showSearch = pageConfig?.show_search ?? templateConfig?.pages.catalog.show_search ?? true;
  const showSkuMatrix =
    pageConfig?.show_sku_matrix ??
    templateConfig?.pages.catalog.show_sku_matrix ??
    layout === "sku-table";
  const introTitle =
    pageConfig?.intro_title?.trim() ||
    templateConfig?.pages.catalog.intro_title?.trim() ||
    `Sản phẩm ${brandName}`;
  const introSubtitle =
    pageConfig?.intro_subtitle?.trim() ||
    templateConfig?.pages.catalog.intro_subtitle?.trim() ||
    "";
  const extraSections = pageConfig?.sections ?? templateConfig?.pages.catalog.sections ?? [];

  const cardStyle: SiteCardStyle =
    layout === "single-strip"
      ? "compact-row"
      : layout === "luxury-curated"
        ? "luxury"
        : layout === "editorial-magazine"
          ? "editorial"
          : (templateConfig?.layout.card_style ?? "minimal");

  const pageSize = resolveCatalogPageSize(layout, columns);

  const [selectedCategory, setSelectedCategory] = useState<string>(initialCategory);
  const [query, setQuery] = useState<string>(initialQuery);
  const [debouncedQuery, setDebouncedQuery] = useState<string>(initialQuery);
  const [minPrice, setMinPrice] = useState<number | undefined>(() =>
    parseCatalogNonNegativeInt(initialMinPrice)
  );
  const [maxPrice, setMaxPrice] = useState<number | undefined>(() =>
    parseCatalogNonNegativeInt(initialMaxPrice)
  );
  const [minPriceInput, setMinPriceInput] = useState<string>(() => {
    const v = parseCatalogNonNegativeInt(initialMinPrice);
    return v !== undefined ? String(v) : "";
  });
  const [maxPriceInput, setMaxPriceInput] = useState<string>(() => {
    const v = parseCatalogNonNegativeInt(initialMaxPrice);
    return v !== undefined ? String(v) : "";
  });
  const [priceInputError, setPriceInputError] = useState<string | null>(null);
  const [minRatingX100, setMinRatingX100] = useState<number | undefined>(() =>
    typeof initialMinRatingX100 === "number" && initialMinRatingX100 > 0
      ? Math.trunc(initialMinRatingX100)
      : undefined
  );
  const [sort, setSort] = useState<CatalogSortKey>(() => normalizeCatalogSort(initialSort));
  const [currentPage, setCurrentPage] = useState<number>(Math.max(1, initialPage));

  // Server-paged state hydrated directly from SSR
  const [serverItems, setServerItems] = useState<Product[]>(products);
  const [serverTotal, setServerTotal] = useState<number>(
    typeof initialTotal === "number" ? initialTotal : products.length
  );
  const [serverHasMore, setServerHasMore] = useState<boolean>(
    typeof initialHasMore === "boolean"
      ? initialHasMore
      : typeof initialTotal === "number"
        ? products.length < initialTotal
        : false
  );
  const [serverRatingUnavailable, setServerRatingUnavailable] = useState<boolean>(
    initialRatingFilterUnavailable
  );
  const [loadingList, setLoadingList] = useState<boolean>(false);
  const [loadingMore, setLoadingMore] = useState<boolean>(false);
  const [listError, setListError] = useState<string | null>(null);
  const [loadMoreError, setLoadMoreError] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState<number>(0);

  const [viewMode, setViewMode] = useState<"grid" | "sku-table">(
    layout === "sku-table" || showSkuMatrix ? "sku-table" : "grid"
  );
  const [sheetOpen, setSheetOpen] = useState(false);
  const [sheetMounted, setSheetMounted] = useState(false);
  const hasMountedUrlRef = useRef(false);
  const hasMountedFetchRef = useRef(false);
  const loadMoreInFlightRef = useRef(false);
  const loadMoreSentinelRef = useRef<HTMLDivElement | null>(null);

  // Debounce free-text query slightly for server requests while keeping preview instant.
  useEffect(() => {
    if (!useServerPaging) {
      setDebouncedQuery(query);
      return;
    }
    const timer = window.setTimeout(() => setDebouncedQuery(query), 250);
    return () => window.clearTimeout(timer);
  }, [query, useServerPaging]);

  // Refetch page 1 from BFF `/api/products` whenever filters/sort change in live server-paged mode.
  useEffect(() => {
    if (!useServerPaging) return;
    if (!hasMountedFetchRef.current) {
      hasMountedFetchRef.current = true;
      return;
    }
    const controller = new AbortController();
    setLoadingList(true);
    setListError(null);
    setLoadMoreError(null);

    const qs = buildCatalogApiQuery({
      cat: selectedCategory,
      q: debouncedQuery,
      minPrice,
      maxPrice,
      minRatingX100,
      sort,
      page: 1,
      pageSize,
    });

    fetch(`/api/products?${qs}`, {
      method: "GET",
      headers: { Accept: "application/json" },
      cache: "no-store",
      signal: controller.signal,
    })
      .then(async (res) => {
        if (!res.ok) throw new Error(`HTTP_${res.status}`);
        return (await res.json()) as CatalogApiPageResponse;
      })
      .then((data) => {
        if (controller.signal.aborted) return;
        const nextItems = Array.isArray(data.items) ? data.items : [];
        const nextTotal = typeof data.total === "number" ? data.total : nextItems.length;
        setServerItems(nextItems);
        setServerTotal(nextTotal);
        setServerHasMore(Boolean(data.has_more));
        setServerRatingUnavailable(Boolean(data.rating_filter_unavailable));
        setCurrentPage(1);
        setListError(null);
      })
      .catch(() => {
        if (controller.signal.aborted) return;
        setListError("Không thể tải danh sách sản phẩm lúc này. Vui lòng thử lại.");
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setLoadingList(false);
        }
      });

    return () => controller.abort();
  }, [
    useServerPaging,
    selectedCategory,
    debouncedQuery,
    minPrice,
    maxPrice,
    minRatingX100,
    sort,
    pageSize,
    reloadTick,
  ]);

  const categoryLabelMap = useMemo(
    () => new Map<string, string>(categories.map((c) => [c.slug, c.name])),
    [categories]
  );

  const categoryCounts = useMemo(() => {
    if (initialCategoryCounts && Object.keys(initialCategoryCounts).length > 0) {
      return new Map<string, number>(Object.entries(initialCategoryCounts));
    }
    return buildCategoryProductCounts(categories, products);
  }, [initialCategoryCounts, categories, products]);

  const rootCategories = useMemo(() => getCategoryChildren(categories, null), [categories]);

  const categoryTrail = useMemo(
    () => (selectedCategory ? getCategoryAncestors(categories, selectedCategory) : []),
    [categories, selectedCategory]
  );

  const activeCategoryNode = categoryTrail[categoryTrail.length - 1] ?? null;
  const activeRootSlug = categoryTrail[0]?.slug ?? selectedCategory;

  const directChildCategories = useMemo(
    () => (activeCategoryNode ? getCategoryChildren(categories, activeCategoryNode.slug) : []),
    [categories, activeCategoryNode]
  );

  const subChipParent = useMemo(() => {
    if (!activeCategoryNode) return null;
    if (directChildCategories.length > 0) return activeCategoryNode;
    return categoryTrail.length >= 2 ? (categoryTrail[categoryTrail.length - 2] ?? null) : null;
  }, [activeCategoryNode, directChildCategories.length, categoryTrail]);

  const subCategoryChips = useMemo(
    () => (subChipParent ? getCategoryChildren(categories, subChipParent.slug) : []),
    [categories, subChipParent]
  );

  // Client/preview filtering when not server-paged
  const clientCatalog = useMemo(() => {
    if (useServerPaging) {
      return { items: [] as Product[], ratingFilterUnavailable: false };
    }
    return filterAndSortCatalogProducts(
      products,
      {
        cat: selectedCategory,
        q: debouncedQuery,
        minPrice,
        maxPrice,
        minRatingX100,
        sort,
      },
      categories
    );
  }, [
    useServerPaging,
    products,
    selectedCategory,
    debouncedQuery,
    minPrice,
    maxPrice,
    minRatingX100,
    sort,
    categories,
  ]);

  const displayedProducts = useMemo(() => {
    if (useServerPaging) return serverItems;
    return clientCatalog.items.slice(0, currentPage * pageSize);
  }, [useServerPaging, serverItems, clientCatalog.items, currentPage, pageSize]);

  const matchedTotal = useServerPaging ? serverTotal : clientCatalog.items.length;
  const hasMore = useServerPaging
    ? serverHasMore
    : displayedProducts.length < clientCatalog.items.length;
  const ratingFilterUnavailable = useServerPaging
    ? serverRatingUnavailable
    : clientCatalog.ratingFilterUnavailable;
  const allProductsCount =
    typeof totalShopProducts === "number" && totalShopProducts >= 0
      ? totalShopProducts
      : products.length;

  const relatedNonEmptyCategories = useMemo(
    () =>
      selectRelatedNonEmptyCategories({
        selectedCategorySlug: selectedCategory,
        categories,
        categoryCounts,
        limit: 6,
      }),
    [selectedCategory, categories, categoryCounts]
  );

  const handleLoadMore = useCallback(async () => {
    if (!hasMore || loadingList || loadingMore || loadMoreInFlightRef.current) return;
    if (!useServerPaging) {
      setCurrentPage((p) => p + 1);
      return;
    }
    const nextPage = currentPage + 1;
    loadMoreInFlightRef.current = true;
    setLoadingMore(true);
    setLoadMoreError(null);
    try {
      const qs = buildCatalogApiQuery({
        cat: selectedCategory,
        q: debouncedQuery,
        minPrice,
        maxPrice,
        minRatingX100,
        sort,
        page: nextPage,
        pageSize,
      });
      const res = await fetch(`/api/products?${qs}`, {
        method: "GET",
        headers: { Accept: "application/json" },
        cache: "no-store",
      });
      if (!res.ok) throw new Error(`HTTP_${res.status}`);
      const data = (await res.json()) as CatalogApiPageResponse;
      const incoming = Array.isArray(data.items) ? data.items : [];
      setServerItems((prev) => mergeCatalogPages(prev, incoming));
      if (typeof data.total === "number") setServerTotal(data.total);
      setServerHasMore(Boolean(data.has_more) && incoming.length > 0);
      setCurrentPage(nextPage);
    } catch {
      setLoadMoreError("Không thể tải thêm sản phẩm. Vui lòng thử lại.");
    } finally {
      loadMoreInFlightRef.current = false;
      setLoadingMore(false);
    }
  }, [
    hasMore,
    loadingList,
    loadingMore,
    useServerPaging,
    currentPage,
    selectedCategory,
    debouncedQuery,
    minPrice,
    maxPrice,
    minRatingX100,
    sort,
    pageSize,
  ]);

  // Infinite scroll trigger via IntersectionObserver (manual button stays available as fallback).
  useEffect(() => {
    if (!hasMore || loadingList || loadingMore || loadMoreError) return;
    if (showSkuMatrix && viewMode === "sku-table") return;
    if (typeof IntersectionObserver === "undefined") return;
    const node = loadMoreSentinelRef.current;
    if (!node) return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          void handleLoadMore();
        }
      },
      { rootMargin: "240px 0px" }
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [hasMore, loadingList, loadingMore, loadMoreError, showSkuMatrix, viewMode, handleLoadMore]);

  // Keep shareable URL query string synchronized without full server reloads.
  useEffect(() => {
    if (previewMode) return;
    if (!hasMountedUrlRef.current) {
      hasMountedUrlRef.current = true;
      return;
    }
    const nextUrl = buildCatalogUrl({
      cat: selectedCategory,
      q: debouncedQuery,
      minPrice,
      maxPrice,
      minRatingX100,
      sort,
      page: currentPage,
    });
    if (typeof window !== "undefined") {
      window.history.replaceState(window.history.state, "", nextUrl);
    }
  }, [
    previewMode,
    selectedCategory,
    debouncedQuery,
    minPrice,
    maxPrice,
    minRatingX100,
    sort,
    currentPage,
  ]);

  const skuMatrixRows = useMemo(() => {
    const source = useServerPaging ? displayedProducts : clientCatalog.items;
    return source.flatMap((product) => {
      const colorMap = new Map(product.colors.map((c) => [c.code, c]));
      return product.skus.map((sku) => {
        const color = colorMap.get(sku.colorCode);
        const isRealColor = Boolean(
          color && color.code !== "mac-dinh" && color.name !== "Mặc định"
        );
        const skuSize = String(sku.size ?? "").trim();
        const isRealSize = Boolean(
          skuSize && skuSize !== "Mặc định" && !/^default$/i.test(skuSize)
        );
        const attrs = isRealColor
          ? {
              color: color!.name,
              ...(isRealSize ? { size: skuSize } : {}),
            }
          : undefined;
        const variantLabel = formatVariantLabel({
          attributes: attrs,
          skuName: isRealSize ? skuSize : "",
          fallback: "Mặc định",
        });
        return {
          key: `${product.id}-${sku.skuCode}-${sku.colorCode}-${sku.size}`,
          product,
          sku,
          variantLabel,
        };
      });
    });
  }, [useServerPaging, displayedProducts, clientCatalog.items]);

  const hasPriceFilter = minPrice !== undefined || maxPrice !== undefined;
  const activeFilterCount =
    (selectedCategory ? 1 : 0) +
    (query.trim() ? 1 : 0) +
    (hasPriceFilter ? 1 : 0) +
    (minRatingX100 !== undefined ? 1 : 0) +
    (sort !== "newest" ? 1 : 0);
  const sheetFilterCount =
    (showFilters && selectedCategory ? 1 : 0) +
    (showFilters && hasPriceFilter ? 1 : 0) +
    (showFilters && minRatingX100 !== undefined ? 1 : 0) +
    (showSearch && query.trim() ? 1 : 0) +
    (sort !== "newest" ? 1 : 0);

  const useSidebar = layout === "sidebar-left" || layout === "sku-table";
  const isTopBar = layout === "top-bar";
  const isCenteredHead = layout === "luxury-curated" || layout === "minimal-gallery";
  const gridClass = resolveCatalogGridClass(layout, columns, displayedProducts.length);

  const handleOpenSheet = () => {
    setSheetMounted(true);
    setSheetOpen(true);
  };

  const handleSelectPricePreset = (nextMin?: number, nextMax?: number) => {
    setPriceInputError(null);
    setMinPrice(nextMin);
    setMaxPrice(nextMax);
    setMinPriceInput(nextMin !== undefined ? String(nextMin) : "");
    setMaxPriceInput(nextMax !== undefined ? String(nextMax) : "");
    setCurrentPage(1);
  };

  const handleApplyCustomPrice = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanMin = minPriceInput.replace(/[^\d]/g, "");
    const cleanMax = maxPriceInput.replace(/[^\d]/g, "");
    const nextMin = cleanMin ? parseCatalogNonNegativeInt(cleanMin) : undefined;
    const nextMax = cleanMax ? parseCatalogNonNegativeInt(cleanMax) : undefined;
    if (nextMin !== undefined && nextMax !== undefined && nextMin > nextMax) {
      setPriceInputError("Giá tối thiểu không được lớn hơn giá tối đa.");
      return;
    }
    setPriceInputError(null);
    setMinPrice(nextMin);
    setMaxPrice(nextMax);
    setMinPriceInput(nextMin !== undefined ? String(nextMin) : "");
    setMaxPriceInput(nextMax !== undefined ? String(nextMax) : "");
    setCurrentPage(1);
  };

  const resetFilters = () => {
    setSelectedCategory("");
    setQuery("");
    setDebouncedQuery("");
    setMinPrice(undefined);
    setMaxPrice(undefined);
    setMinPriceInput("");
    setMaxPriceInput("");
    setPriceInputError(null);
    setMinRatingX100(undefined);
    setSort("newest");
    setCurrentPage(1);
  };

  const resetSheetFilters = () => {
    if (showFilters) {
      setSelectedCategory("");
      setMinPrice(undefined);
      setMaxPrice(undefined);
      setMinPriceInput("");
      setMaxPriceInput("");
      setPriceInputError(null);
      setMinRatingX100(undefined);
    }
    if (showSearch) {
      setQuery("");
      setDebouncedQuery("");
    }
    setSort("newest");
    setCurrentPage(1);
  };

  const sharedFilterProps = {
    showFilters,
    showSearch,
    categories,
    categoryCounts,
    totalProductCount: allProductsCount,
    selectedCategory,
    onSelectCategory: (slug: string) => {
      setSelectedCategory(slug);
      setCurrentPage(1);
    },
    query,
    onQueryChange: (val: string) => {
      setQuery(val);
      setCurrentPage(1);
    },
    sort,
    onSortChange: (next: CatalogSortKey) => {
      setSort(next);
      setCurrentPage(1);
    },
    minPrice,
    maxPrice,
    minPriceInput,
    maxPriceInput,
    priceInputError,
    onMinPriceInputChange: (val: string) => {
      setMinPriceInput(val);
      if (priceInputError) setPriceInputError(null);
    },
    onMaxPriceInputChange: (val: string) => {
      setMaxPriceInput(val);
      if (priceInputError) setPriceInputError(null);
    },
    onApplyCustomPrice: handleApplyCustomPrice,
    onSelectPricePreset: handleSelectPricePreset,
    minRatingX100,
    onSelectMinRating: (next?: number) => {
      setMinRatingX100(next);
      setCurrentPage(1);
    },
  };

  const renderViewToggle = () => {
    if (!showSkuMatrix) return null;
    return (
      <ToggleGroup
        type="single"
        variant="outline"
        value={viewMode}
        onValueChange={(val) => {
          if (val === "sku-table" || val === "grid") setViewMode(val);
        }}
        aria-label="Chế độ xem"
        className="bg-card"
      >
        <ToggleGroupItem
          value="sku-table"
          className="h-10 gap-1.5 px-3 text-sm data-[state=on]:bg-primary data-[state=on]:text-primary-foreground"
        >
          <TableProperties className="size-4" aria-hidden="true" />
          <span>Bảng SKU</span>
        </ToggleGroupItem>
        <ToggleGroupItem
          value="grid"
          className="h-10 gap-1.5 px-3 text-sm data-[state=on]:bg-primary data-[state=on]:text-primary-foreground"
        >
          <LayoutGrid className="size-4" aria-hidden="true" />
          <span>Lưới thẻ</span>
        </ToggleGroupItem>
      </ToggleGroup>
    );
  };

  const renderActiveChips = () => {
    if (activeFilterCount === 0) return null;
    const categoryLabel = categoryLabelMap.get(selectedCategory) ?? selectedCategory;
    const priceLabel = formatCatalogPriceRangeLabel(minPrice, maxPrice);
    const ratingLabel = minRatingX100 !== undefined ? formatCatalogRatingLabel(minRatingX100) : "";

    return (
      <div className="mb-5 flex flex-wrap items-center gap-2">
        {selectedCategory && (
          <Button
            type="button"
            variant="secondary"
            size="sm"
            className="min-h-9 gap-1.5 rounded-full px-3 text-[13px] shadow-none"
            aria-label={`Bỏ lọc danh mục ${categoryLabel}`}
            onClick={() => {
              setSelectedCategory("");
              setCurrentPage(1);
            }}
          >
            <span>{categoryLabel}</span>
            <X className="size-3.5" aria-hidden="true" />
          </Button>
        )}
        {hasPriceFilter && priceLabel && (
          <Button
            type="button"
            variant="secondary"
            size="sm"
            className="min-h-9 gap-1.5 rounded-full px-3 text-[13px] tabular-nums shadow-none"
            aria-label={`Bỏ lọc khoảng giá ${priceLabel}`}
            onClick={() => handleSelectPricePreset(undefined, undefined)}
          >
            <span>{priceLabel}</span>
            <X className="size-3.5" aria-hidden="true" />
          </Button>
        )}
        {minRatingX100 !== undefined && (
          <Button
            type="button"
            variant="secondary"
            size="sm"
            className="min-h-9 gap-1.5 rounded-full px-3 text-[13px] tabular-nums shadow-none"
            aria-label={`Bỏ lọc đánh giá ${ratingLabel}`}
            onClick={() => {
              setMinRatingX100(undefined);
              setCurrentPage(1);
            }}
          >
            <span>{ratingLabel}</span>
            <X className="size-3.5" aria-hidden="true" />
          </Button>
        )}
        {query.trim() && (
          <Button
            type="button"
            variant="secondary"
            size="sm"
            className="min-h-9 gap-1.5 rounded-full px-3 text-[13px] shadow-none"
            aria-label={`Bỏ lọc từ khóa ${query.trim()}`}
            onClick={() => {
              setQuery("");
              setDebouncedQuery("");
              setCurrentPage(1);
            }}
          >
            <span>“{query.trim()}”</span>
            <X className="size-3.5" aria-hidden="true" />
          </Button>
        )}
        {sort !== "newest" && (
          <Button
            type="button"
            variant="secondary"
            size="sm"
            className="min-h-9 gap-1.5 rounded-full px-3 text-[13px] shadow-none"
            aria-label={`Bỏ lọc sắp xếp ${CATALOG_SORT_LABELS[sort]}`}
            onClick={() => {
              setSort("newest");
              setCurrentPage(1);
            }}
          >
            <span>{CATALOG_SORT_LABELS[sort]}</span>
            <X className="size-3.5" aria-hidden="true" />
          </Button>
        )}
        <Button
          type="button"
          variant="link"
          size="sm"
          className="min-h-9 px-2 text-[13px] font-semibold text-brand"
          onClick={resetFilters}
        >
          Xóa bộ lọc
        </Button>
      </div>
    );
  };

  const renderSkuMatrixTable = () => (
    <>
      <ul className="space-y-2.5 md:hidden" aria-label="Danh sách SKU">
        {skuMatrixRows.map((row) => {
          const productHref = `/products/${encodeURIComponent(row.product.slug)}`;
          return (
            <li
              key={row.key}
              className="flex flex-col gap-2 rounded-lg border border-border bg-card p-3.5"
            >
              <div className="min-w-0">
                {previewMode ? (
                  <span className="block text-[15px] leading-snug font-semibold text-foreground">
                    {row.product.name}
                  </span>
                ) : (
                  <Link
                    href={productHref}
                    className="block text-[15px] leading-snug font-semibold text-foreground underline-offset-4 hover:text-brand hover:underline"
                  >
                    {row.product.name}
                  </Link>
                )}
                <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs text-muted-foreground">
                  <span className="font-mono">{row.sku.skuCode}</span>
                  <span>{row.variantLabel}</span>
                </div>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/60 pt-2">
                <div className="flex flex-wrap items-center gap-2">
                  <Money vnd={row.sku.price} size="sm" />
                  <Badge
                    variant={row.sku.stock > 0 ? "success" : "neutral"}
                    className="rounded-sm tabular-nums"
                  >
                    {row.sku.stock > 0 ? `Còn ${formatInt(row.sku.stock)}` : "Hết hàng"}
                  </Badge>
                </div>
                {previewMode ? (
                  <span className="inline-flex min-h-10 items-center text-sm font-semibold text-brand">
                    Chọn
                  </span>
                ) : (
                  <Link
                    href={productHref}
                    className="inline-flex min-h-10 items-center px-1 text-sm font-semibold text-brand underline-offset-4 hover:underline"
                  >
                    Đặt mua
                  </Link>
                )}
              </div>
            </li>
          );
        })}
      </ul>

      <div className="hidden overflow-hidden rounded-lg border border-border bg-card md:block">
        <Table>
          <TableHeader>
            <TableRow className="bg-muted/50 hover:bg-muted/50">
              <TableHead>Sản phẩm</TableHead>
              <TableHead>SKU</TableHead>
              <TableHead>Phân loại</TableHead>
              <TableHead>Đơn giá</TableHead>
              <TableHead>Tồn kho</TableHead>
              <TableHead>Đặt mua</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {skuMatrixRows.map((row) => {
              const productHref = `/products/${encodeURIComponent(row.product.slug)}`;
              return (
                <TableRow key={row.key}>
                  <TableCell className="font-semibold whitespace-normal text-foreground">
                    {previewMode ? (
                      row.product.name
                    ) : (
                      <Link
                        href={productHref}
                        className="text-foreground underline-offset-4 hover:text-brand hover:underline"
                      >
                        {row.product.name}
                      </Link>
                    )}
                  </TableCell>
                  <TableCell className="font-mono text-xs text-muted-foreground">
                    {row.sku.skuCode}
                  </TableCell>
                  <TableCell className="whitespace-normal">{row.variantLabel}</TableCell>
                  <TableCell>
                    <Money vnd={row.sku.price} size="sm" />
                  </TableCell>
                  <TableCell>
                    <Badge
                      variant={row.sku.stock > 0 ? "success" : "neutral"}
                      className="rounded-sm tabular-nums"
                    >
                      {row.sku.stock > 0 ? `Còn ${formatInt(row.sku.stock)}` : "Hết hàng"}
                    </Badge>
                  </TableCell>
                  <TableCell>
                    {previewMode ? (
                      <span className="text-sm font-semibold text-brand">Chọn</span>
                    ) : (
                      <Link
                        href={productHref}
                        className="text-sm font-semibold text-brand underline-offset-4 hover:underline"
                      >
                        Đặt mua
                      </Link>
                    )}
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </div>
    </>
  );

  const renderResultsArea = () => {
    if (listError && displayedProducts.length === 0) {
      return (
        <ErrorState
          title="Không thể tải danh sách sản phẩm"
          description={listError}
          onRetry={() => setReloadTick((t) => t + 1)}
          className="rounded-lg border border-border shadow-none"
        />
      );
    }

    if (loadingList && displayedProducts.length === 0) {
      return (
        <div
          className="grid grid-cols-2 gap-4 md:grid-cols-3 lg:grid-cols-4 lg:gap-6"
          aria-label="Đang tải danh sách sản phẩm"
        >
          {Array.from({ length: Math.min(pageSize, 8) }).map((_, idx) => (
            <div key={idx} className="flex flex-col gap-2.5">
              <Skeleton className="aspect-[3/4] w-full rounded-lg" />
              <Skeleton className="h-4 w-5/6" />
              <Skeleton className="h-4 w-1/2" />
            </div>
          ))}
        </div>
      );
    }

    if (displayedProducts.length === 0) {
      const hasSiblingSuggestion = relatedNonEmptyCategories.some((c) => c.relation === "sibling");
      const isEmptyCategoryOnly =
        Boolean(selectedCategory) &&
        !query.trim() &&
        !hasPriceFilter &&
        minRatingX100 === undefined;

      return (
        <div className="space-y-6">
          <EmptyState
            icon={PackageOpen}
            title={
              isEmptyCategoryOnly
                ? "Danh mục này hiện chưa có sản phẩm"
                : "Không tìm thấy sản phẩm phù hợp"
            }
            description={
              isEmptyCategoryOnly
                ? `Bạn có thể khám phá các danh mục khác có hàng tại ${brandName}.`
                : `Thử điều chỉnh bộ lọc hoặc xem toàn bộ sản phẩm của ${brandName}.`
            }
            className="rounded-lg border border-border shadow-none"
            action={
              <Button type="button" className="min-h-10 shadow-none" onClick={resetFilters}>
                Xem tất cả sản phẩm
              </Button>
            }
          />

          {relatedNonEmptyCategories.length > 0 && (
            <section
              aria-labelledby="catalog-related-categories-heading"
              className="rounded-lg border border-border bg-card p-5"
            >
              <h2
                id="catalog-related-categories-heading"
                className="text-sm font-semibold text-foreground"
              >
                {hasSiblingSuggestion
                  ? "Danh mục cùng nhóm có sản phẩm"
                  : "Danh mục khác có sản phẩm"}
              </h2>
              <p className="mt-1 text-xs text-muted-foreground">
                Chọn một danh mục bên dưới để xem các sản phẩm đang sẵn hàng.
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                {relatedNonEmptyCategories.map((cat) => (
                  <Button
                    key={cat.slug}
                    type="button"
                    variant="outline"
                    size="sm"
                    className="min-h-9 rounded-full px-3.5 text-[13px] shadow-none"
                    onClick={() => {
                      setSelectedCategory(cat.slug);
                      setQuery("");
                      setDebouncedQuery("");
                      setMinPrice(undefined);
                      setMaxPrice(undefined);
                      setMinPriceInput("");
                      setMaxPriceInput("");
                      setPriceInputError(null);
                      setMinRatingX100(undefined);
                      setCurrentPage(1);
                    }}
                  >
                    <span>{cat.name}</span>
                    <span className="text-xs text-muted-foreground tabular-nums">
                      ({formatInt(cat.count)})
                    </span>
                  </Button>
                ))}
              </div>
            </section>
          )}
        </div>
      );
    }

    if (showSkuMatrix && viewMode === "sku-table") {
      return (
        <>
          {renderSkuMatrixTable()}
          {hasMore && (
            <div className="mt-6 flex flex-col items-center gap-2 border-t border-border pt-5">
              <span className="text-sm text-muted-foreground tabular-nums">
                Đang hiển thị {formatInt(displayedProducts.length)} / {formatInt(matchedTotal)} sản
                phẩm
              </span>
              <Button
                type="button"
                variant="outline"
                className="min-h-10 shadow-none"
                disabled={loadingMore}
                onClick={() => void handleLoadMore()}
              >
                {loadingMore ? (
                  <>
                    <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                    <span>Đang tải thêm...</span>
                  </>
                ) : (
                  "Xem thêm sản phẩm"
                )}
              </Button>
            </div>
          )}
        </>
      );
    }

    return (
      <>
        <div
          className={cn(gridClass, loadingList && "opacity-60 transition-opacity duration-150")}
          aria-busy={loadingList || loadingMore}
        >
          {displayedProducts.map((product, idx) => (
            <SiteProductCard
              key={product.id}
              product={product}
              previewMode={previewMode}
              index={idx}
              cardStyle={cardStyle}
              layoutMode={displayedProducts.length === 1 ? "single-wide" : "default"}
              showExcerpt={layout === "editorial-magazine" || layout === "single-strip"}
            />
          ))}
        </div>

        {(hasMore || matchedTotal > pageSize) && (
          <div className="mt-8 flex flex-col items-center gap-3 border-t border-border pt-5">
            <span className="text-sm text-muted-foreground tabular-nums">
              Đang hiển thị {formatInt(displayedProducts.length)} / {formatInt(matchedTotal)} sản
              phẩm
            </span>
            {loadMoreError && (
              <p className="text-xs text-destructive" role="alert">
                {loadMoreError}
              </p>
            )}
            {hasMore && (
              <>
                <div ref={loadMoreSentinelRef} className="h-1 w-full" aria-hidden="true" />
                <Button
                  type="button"
                  variant="outline"
                  className="min-h-10 min-w-[180px] shadow-none"
                  disabled={loadingMore || loadingList}
                  onClick={() => void handleLoadMore()}
                >
                  {loadingMore ? (
                    <>
                      <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                      <span>Đang tải thêm...</span>
                    </>
                  ) : loadMoreError ? (
                    "Thử tải lại"
                  ) : (
                    "Xem thêm sản phẩm"
                  )}
                </Button>
              </>
            )}
          </div>
        )}
      </>
    );
  };

  return (
    <div data-catalog-layout={layout} className="w-full text-foreground">
      <section
        className="w-full pt-[clamp(24px,3.2vw,44px)] pb-6"
        aria-labelledby="site-catalog-heading"
      >
        <div
          className={cn(
            "mx-auto flex w-full max-w-[var(--site-max-w,1260px)] flex-col gap-2.5 px-[clamp(1rem,2.2vw,2rem)]",
            isCenteredHead && "items-center text-center"
          )}
        >
          {categoryTrail.length > 0 && (
            <nav aria-label="Đường dẫn danh mục">
              <ol
                className={cn(
                  "flex flex-wrap items-center gap-1.5 text-sm text-muted-foreground",
                  isCenteredHead && "justify-center"
                )}
              >
                <li>
                  <button
                    type="button"
                    className="inline-flex min-h-8 items-center rounded px-1 text-muted-foreground transition-colors hover:text-foreground hover:underline"
                    onClick={() => {
                      setSelectedCategory("");
                      setCurrentPage(1);
                    }}
                  >
                    Tất cả sản phẩm
                  </button>
                </li>
                {categoryTrail.map((crumb, idx) => {
                  const isCurrent = idx === categoryTrail.length - 1;
                  return (
                    <li key={crumb.slug} className="inline-flex items-center gap-1.5">
                      <ChevronRight
                        className="size-3.5 shrink-0 text-muted-foreground/70"
                        aria-hidden="true"
                      />
                      {isCurrent ? (
                        <span aria-current="page" className="font-medium text-foreground">
                          {crumb.name}
                        </span>
                      ) : (
                        <button
                          type="button"
                          className="inline-flex min-h-8 items-center rounded px-1 text-muted-foreground transition-colors hover:text-foreground hover:underline"
                          onClick={() => {
                            setSelectedCategory(crumb.slug);
                            setCurrentPage(1);
                          }}
                        >
                          {crumb.name}
                        </button>
                      )}
                    </li>
                  );
                })}
              </ol>
            </nav>
          )}

          <h1
            id="site-catalog-heading"
            className={cn(
              "text-[clamp(28px,4vw,46px)] leading-[1.08] tracking-[-0.025em] text-foreground",
              layout === "luxury-curated" ? "font-normal tracking-[0.02em]" : "font-semibold"
            )}
          >
            {activeCategoryNode ? activeCategoryNode.name : introTitle}
          </h1>
          {(activeCategoryNode?.description || introSubtitle) && (
            <p className="max-w-[62ch] text-[15px] leading-6 text-muted-foreground">
              {activeCategoryNode?.description || introSubtitle}
            </p>
          )}

          {subChipParent && subCategoryChips.length > 0 && (
            <div
              className={cn(
                "flex flex-wrap items-center gap-2 pt-1.5",
                isCenteredHead && "justify-center"
              )}
              role="group"
              aria-label={`Danh mục con của ${subChipParent.name}`}
            >
              <Button
                type="button"
                size="sm"
                variant={selectedCategory === subChipParent.slug ? "default" : "outline"}
                aria-pressed={selectedCategory === subChipParent.slug}
                className="min-h-9 rounded-full px-3.5 text-[13px] shadow-none"
                onClick={() => {
                  setSelectedCategory(subChipParent.slug);
                  setCurrentPage(1);
                }}
              >
                <span>Tất cả {subChipParent.name}</span>
                {typeof categoryCounts.get(subChipParent.slug) === "number" && (
                  <span className="text-xs opacity-80 tabular-nums">
                    ({formatInt(categoryCounts.get(subChipParent.slug)!)})
                  </span>
                )}
              </Button>
              {subCategoryChips.map((child) => {
                const isChildActive = selectedCategory === child.slug;
                const childCount = categoryCounts.get(child.slug);
                return (
                  <Button
                    key={child.slug}
                    type="button"
                    size="sm"
                    variant={isChildActive ? "default" : "outline"}
                    aria-pressed={isChildActive}
                    className="min-h-9 rounded-full px-3.5 text-[13px] shadow-none"
                    onClick={() => {
                      setSelectedCategory(child.slug);
                      setCurrentPage(1);
                    }}
                  >
                    <span>{child.name}</span>
                    {typeof childCount === "number" && (
                      <span className="text-xs opacity-80 tabular-nums">
                        ({formatInt(childCount)})
                      </span>
                    )}
                  </Button>
                );
              })}
            </div>
          )}
        </div>
      </section>

      <section className="w-full pb-[clamp(48px,6vw,80px)]">
        <div className="mx-auto w-full max-w-[var(--site-max-w,1260px)] px-[clamp(1rem,2.2vw,2rem)]">
          {ratingFilterUnavailable && minRatingX100 !== undefined && !listError && (
            <p
              className="mb-4 rounded-lg border border-border bg-muted px-4 py-3 text-sm text-muted-foreground"
              role="status"
            >
              Bộ lọc theo số sao tạm thời chưa áp dụng được lúc này; danh sách bên dưới chưa lọc
              theo đánh giá.
            </p>
          )}

          {useSidebar ? (
            <div className="grid grid-cols-1 items-start gap-7 lg:grid-cols-[248px_minmax(0,1fr)]">
              <aside
                className="sticky top-20 hidden rounded-lg border border-border bg-card p-5 lg:block"
                aria-label="Bộ lọc danh mục"
              >
                <CatalogFilterControls idPrefix="catalog-sidebar" {...sharedFilterProps} />
              </aside>

              <div className="min-w-0">
                <div className="mb-4 flex flex-wrap items-center justify-between gap-3 border-b border-border pb-3.5">
                  <div className="flex flex-wrap items-center gap-3">
                    {(showFilters || showSearch) && (
                      <Button
                        type="button"
                        variant="outline"
                        className="min-h-10 gap-2 shadow-none lg:hidden"
                        aria-expanded={sheetOpen}
                        onClick={handleOpenSheet}
                      >
                        <SlidersHorizontal className="size-4" aria-hidden="true" />
                        <span>Bộ lọc</span>
                        {activeFilterCount > 0 && (
                          <Badge variant="default" className="px-1.5 py-0 text-[11px] tabular-nums">
                            {activeFilterCount}
                          </Badge>
                        )}
                      </Button>
                    )}
                    <span className="text-sm text-muted-foreground tabular-nums">
                      {viewMode === "sku-table" && showSkuMatrix
                        ? `${formatInt(skuMatrixRows.length)} SKU (${formatInt(matchedTotal)} sản phẩm)`
                        : `${formatInt(matchedTotal)} sản phẩm`}
                    </span>
                  </div>

                  {renderViewToggle()}
                </div>

                {renderActiveChips()}
                {renderResultsArea()}
              </div>
            </div>
          ) : (
            <>
              <div className="sticky top-14 z-20 mb-5 flex flex-wrap items-center justify-between gap-3 border-b border-border bg-background/95 py-3 backdrop-blur-xs">
                <div className="flex flex-wrap items-center gap-2.5">
                  {(showFilters || showSearch) && (
                    <Button
                      type="button"
                      variant="outline"
                      className="min-h-10 gap-2 shadow-none"
                      aria-expanded={sheetOpen}
                      onClick={handleOpenSheet}
                    >
                      <SlidersHorizontal className="size-4" aria-hidden="true" />
                      <span>Bộ lọc</span>
                      {activeFilterCount > 0 && (
                        <Badge variant="default" className="px-1.5 py-0 text-[11px] tabular-nums">
                          {activeFilterCount}
                        </Badge>
                      )}
                    </Button>
                  )}

                  {isTopBar && showFilters && (
                    <div
                      className="hidden flex-wrap items-center gap-1.5 lg:flex"
                      role="group"
                      aria-label="Lọc theo danh mục"
                    >
                      <Button
                        type="button"
                        size="sm"
                        variant={selectedCategory === "" ? "default" : "outline"}
                        className="min-h-9 shadow-none"
                        onClick={() => {
                          setSelectedCategory("");
                          setCurrentPage(1);
                        }}
                      >
                        Tất cả ({formatInt(allProductsCount)})
                      </Button>
                      {rootCategories.map((cat) => {
                        const isActiveRoot = selectedCategory !== "" && activeRootSlug === cat.slug;
                        return (
                          <Button
                            key={cat.slug}
                            type="button"
                            size="sm"
                            variant={isActiveRoot ? "default" : "outline"}
                            className="min-h-9 shadow-none"
                            onClick={() => {
                              setSelectedCategory(cat.slug);
                              setCurrentPage(1);
                            }}
                          >
                            {cat.name}
                          </Button>
                        );
                      })}
                    </div>
                  )}

                  <span className="text-sm text-muted-foreground tabular-nums">
                    {formatInt(matchedTotal)} sản phẩm
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-2.5">
                  {isTopBar && showSearch && (
                    <div className="hidden lg:block">
                      <label htmlFor="site-catalog-topbar-search" className="sr-only">
                        Lọc từ khóa
                      </label>
                      <Input
                        id="site-catalog-topbar-search"
                        type="search"
                        className="h-10 w-52 bg-card"
                        placeholder="Lọc theo tên, danh mục..."
                        value={query}
                        onChange={(e) => {
                          setQuery(e.target.value);
                          setCurrentPage(1);
                        }}
                      />
                    </div>
                  )}

                  <label htmlFor="site-catalog-sort-bar" className="sr-only">
                    Sắp xếp
                  </label>
                  <Select
                    value={sort}
                    onValueChange={(v) => {
                      setSort(v as CatalogSortKey);
                      setCurrentPage(1);
                    }}
                  >
                    <SelectTrigger
                      id="site-catalog-sort-bar"
                      aria-label="Sắp xếp sản phẩm"
                      className="h-10 min-w-[168px] bg-card shadow-none"
                    >
                      <SelectValue placeholder="Sắp xếp" />
                    </SelectTrigger>
                    <SelectContent>
                      {VALID_CATALOG_SORTS.map((key) => (
                        <SelectItem key={key} value={key}>
                          {CATALOG_SORT_LABELS[key]}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>

                  {renderViewToggle()}
                </div>
              </div>

              {renderActiveChips()}
              {renderResultsArea()}
            </>
          )}
        </div>
      </section>

      {/* Lazy-loaded Filter Sheet Drawer */}
      {sheetMounted && (
        <CatalogFilterSheet
          open={sheetOpen}
          onOpenChange={setSheetOpen}
          sheetFilterCount={sheetFilterCount}
          matchedCount={matchedTotal}
          onResetSheetFilters={resetSheetFilters}
          {...sharedFilterProps}
        />
      )}

      {templateConfig && extraSections.length > 0 && (
        <SiteRenderer
          config={templateConfig}
          shop={shop ?? { id: "", name: brandName }}
          products={displayedProducts}
          vouchers={vouchers}
          categories={categories}
          previewMode={previewMode}
          sectionsOverride={extraSections}
        />
      )}
    </div>
  );
}
