"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { AlertCircle, RefreshCw, Search, Users, X } from "lucide-react";
import {
  EmptyState,
  ErrorState,
  IndexRowCard,
  IndexTable,
  Money,
  PageHeader,
  StatusBadge,
} from "@/components/app";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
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
import { api, getErrorMessage } from "@/lib/api";
import { formatDateTimeVi, formatInt } from "@/lib/format";
import type {
  GatewayListShopCustomersResponse,
  GatewayShopCustomer,
  GatewayShopCustomerSortBy,
} from "@/lib/gateway-types";
import { resolveSellerOrderTone } from "../ops/sellerTone";
import { getSellerOrderStatusMeta } from "../sellerApiTypes";
import { parseUiState } from "../types";
import {
  CUSTOMER_SORT_OPTIONS,
  DEFAULT_CUSTOMER_SORT,
  SELLER_CUSTOMERS_PAGE_SIZE,
  buildCustomerPaginationWindow,
  buildSellerCustomersQuery,
  formatCustomerLocality,
  parseMinOrdersFilterInput,
  parseVndFilterInput,
  validateCustomerKeyword,
} from "./customerUtils";

const EMPTY_DASH = "—";
const TAG_ALL_VALUE = "__ALL__";
const MAX_VISIBLE_ROW_TAGS = 3;

export interface SellerCustomersClientProps {
  initialItems: GatewayShopCustomer[];
  initialTotal: number;
  initialAvailableTags: string[];
  initialPage?: number;
  initialKeyword?: string;
  initialTag?: string;
  initialMinSpent?: string;
  initialMinOrders?: string;
  initialSortBy?: GatewayShopCustomerSortBy;
  loadError: string | null;
}

function formatOrderBreakdown(customer: GatewayShopCustomer): string {
  const parts: string[] = [];
  if (customer.completed_orders_count > 0) {
    parts.push(`${formatInt(customer.completed_orders_count)} hoàn tất`);
  }
  if (customer.returned_orders_count > 0) {
    parts.push(`${formatInt(customer.returned_orders_count)} trả hàng`);
  }
  if (customer.cancelled_orders_count > 0) {
    parts.push(`${formatInt(customer.cancelled_orders_count)} đã hủy`);
  }
  return parts.join(", ");
}

export function SellerCustomersClient({
  initialItems,
  initialTotal,
  initialAvailableTags,
  initialPage = 1,
  initialKeyword = "",
  initialTag = "",
  initialMinSpent = "",
  initialMinOrders = "",
  initialSortBy = DEFAULT_CUSTOMER_SORT,
  loadError,
}: SellerCustomersClientProps) {
  const searchParams = useSearchParams();
  const uiState = parseUiState(searchParams.get("state"));

  const [customers, setCustomers] = useState<GatewayShopCustomer[]>(initialItems);
  const [total, setTotal] = useState<number>(initialTotal);
  const [availableTags, setAvailableTags] = useState<string[]>(initialAvailableTags);
  const [loading, setLoading] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(loadError);

  // Filter inputs (debounced for text/numeric fields)
  const [keywordInput, setKeywordInput] = useState<string>(initialKeyword);
  const [debouncedKeyword, setDebouncedKeyword] = useState<string>(initialKeyword);
  const [tagFilter, setTagFilter] = useState<string>(initialTag);
  const [minSpentInput, setMinSpentInput] = useState<string>(initialMinSpent);
  const [debouncedMinSpent, setDebouncedMinSpent] = useState<string>(initialMinSpent);
  const [minOrdersInput, setMinOrdersInput] = useState<string>(initialMinOrders);
  const [debouncedMinOrders, setDebouncedMinOrders] = useState<string>(initialMinOrders);
  const [sortBy, setSortBy] = useState<GatewayShopCustomerSortBy>(initialSortBy);
  const [page, setPage] = useState<number>(initialPage);

  const isFirstMountRef = useRef<boolean>(true);
  const requestSeqRef = useRef<number>(0);
  const abortRef = useRef<AbortController | null>(null);

  // Debounce text & numeric inputs
  useEffect(() => {
    const timer = window.setTimeout(() => {
      const next = keywordInput.trim();
      setDebouncedKeyword((prev) => {
        if (prev !== next) setPage(1);
        return next;
      });
    }, 300);
    return () => window.clearTimeout(timer);
  }, [keywordInput]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      const next = minSpentInput.trim();
      setDebouncedMinSpent((prev) => {
        if (prev !== next) setPage(1);
        return next;
      });
    }, 300);
    return () => window.clearTimeout(timer);
  }, [minSpentInput]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      const next = minOrdersInput.trim();
      setDebouncedMinOrders((prev) => {
        if (prev !== next) setPage(1);
        return next;
      });
    }, 300);
    return () => window.clearTimeout(timer);
  }, [minOrdersInput]);

  const keywordValidation = useMemo(() => validateCustomerKeyword(keywordInput), [keywordInput]);
  const minSpentValidation = useMemo(() => parseVndFilterInput(minSpentInput), [minSpentInput]);
  const minOrdersValidation = useMemo(
    () => parseMinOrdersFilterInput(minOrdersInput),
    [minOrdersInput]
  );

  const filterValidationError = useMemo(() => {
    if (!keywordValidation.ok) return keywordValidation.message;
    if (!minSpentValidation.ok) return minSpentValidation.message;
    if (!minOrdersValidation.ok) return minOrdersValidation.message;
    return null;
  }, [keywordValidation, minSpentValidation, minOrdersValidation]);

  const fetchCustomers = useCallback(
    async (opts?: {
      keyword?: string;
      tag?: string;
      minSpentRaw?: string;
      minOrdersRaw?: string;
      sort?: GatewayShopCustomerSortBy;
      pageNum?: number;
    }) => {
      const kwRaw = opts?.keyword ?? debouncedKeyword;
      const tagVal = opts?.tag ?? tagFilter;
      const spentRaw = opts?.minSpentRaw ?? debouncedMinSpent;
      const ordersRaw = opts?.minOrdersRaw ?? debouncedMinOrders;
      const sortVal = opts?.sort ?? sortBy;
      const pageVal = opts?.pageNum ?? page;

      const kwCheck = validateCustomerKeyword(kwRaw);
      const spentCheck = parseVndFilterInput(spentRaw);
      const ordersCheck = parseMinOrdersFilterInput(ordersRaw);
      if (!kwCheck.ok || !spentCheck.ok || !ordersCheck.ok) {
        return;
      }

      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      const seq = requestSeqRef.current + 1;
      requestSeqRef.current = seq;

      setLoading(true);
      setErrorMsg(null);
      try {
        const qs = buildSellerCustomersQuery({
          keyword: kwCheck.value,
          tag: tagVal,
          minSpentVnd: spentCheck.value,
          minOrders: ordersCheck.value,
          sortBy: sortVal,
          page: pageVal,
          pageSize: SELLER_CUSTOMERS_PAGE_SIZE,
        });
        const res = await api<GatewayListShopCustomersResponse>(
          qs ? `/api/seller/customers?${qs}` : "/api/seller/customers",
          { signal: controller.signal }
        );
        if (requestSeqRef.current !== seq) return;
        const items = res.items ?? [];
        const nextTotal = res.total ?? 0;
        const maxPage = Math.max(1, Math.ceil(nextTotal / SELLER_CUSTOMERS_PAGE_SIZE));
        if (items.length === 0 && nextTotal > 0 && pageVal > maxPage) {
          setPage(maxPage);
          return;
        }
        setCustomers(items);
        setTotal(nextTotal);
        setAvailableTags(res.available_tags ?? []);
      } catch (err) {
        if (controller.signal.aborted || requestSeqRef.current !== seq) return;
        setErrorMsg(
          getErrorMessage(err, "Không thể tải danh sách khách hàng. Vui lòng thử lại sau.")
        );
      } finally {
        if (requestSeqRef.current === seq) {
          setLoading(false);
        }
      }
    },
    [debouncedKeyword, tagFilter, debouncedMinSpent, debouncedMinOrders, sortBy, page]
  );

  useEffect(() => {
    if (isFirstMountRef.current) {
      isFirstMountRef.current = false;
      return;
    }
    if (uiState) return;
    void fetchCustomers();
  }, [fetchCustomers, uiState]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  const tagOptions = useMemo(() => {
    const set = new Set<string>(availableTags);
    if (tagFilter) set.add(tagFilter);
    return Array.from(set).sort((a, b) => a.localeCompare(b, "vi"));
  }, [availableTags, tagFilter]);

  const activeSortLabel = useMemo(
    () =>
      CUSTOMER_SORT_OPTIONS.find((opt) => opt.value === sortBy)?.label ??
      CUSTOMER_SORT_OPTIONS[0].label,
    [sortBy]
  );

  const hasActiveFilters = Boolean(
    keywordInput.trim() ||
    tagFilter ||
    minSpentInput.trim() ||
    minOrdersInput.trim() ||
    sortBy !== DEFAULT_CUSTOMER_SORT
  );

  const handleResetFilters = () => {
    setKeywordInput("");
    setDebouncedKeyword("");
    setTagFilter("");
    setMinSpentInput("");
    setDebouncedMinSpent("");
    setMinOrdersInput("");
    setDebouncedMinOrders("");
    setSortBy(DEFAULT_CUSTOMER_SORT);
    setPage(1);
  };

  const handleCommitInputsImmediately = () => {
    const nextKw = keywordInput.trim();
    const nextSpent = minSpentInput.trim();
    const nextOrders = minOrdersInput.trim();
    setDebouncedKeyword(nextKw);
    setDebouncedMinSpent(nextSpent);
    setDebouncedMinOrders(nextOrders);
    setPage(1);
    void fetchCustomers({
      keyword: nextKw,
      minSpentRaw: nextSpent,
      minOrdersRaw: nextOrders,
      pageNum: 1,
    });
  };

  const totalPages = Math.max(1, Math.ceil(total / SELLER_CUSTOMERS_PAGE_SIZE));
  const pageButtons = useMemo(
    () => buildCustomerPaginationWindow(page, totalPages),
    [page, totalPages]
  );
  const startIndex = total === 0 ? 0 : (page - 1) * SELLER_CUSTOMERS_PAGE_SIZE + 1;
  const endIndex = Math.min(total, (page - 1) * SELLER_CUSTOMERS_PAGE_SIZE + customers.length);

  return (
    <div className="space-y-4">
      <PageHeader
        title="Danh sách khách hàng"
        subtitle="Theo dõi lịch sử mua hàng, tổng chi tiêu và ghi chú chăm sóc khách hàng của cửa hàng."
        secondaryActions={
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={loading}
            onClick={() => void fetchCustomers()}
          >
            <RefreshCw
              className={loading ? "size-3.5 animate-spin" : "size-3.5"}
              aria-hidden="true"
            />
            <span>Làm mới</span>
          </Button>
        }
      />

      {uiState === "loading" ? (
        <Card role="status" aria-label="Đang tải danh sách khách hàng...">
          <CardContent className="space-y-3 py-5">
            <Skeleton className="h-8 w-full" />
            {Array.from({ length: 5 }).map((_, idx) => (
              <Skeleton key={idx} className="h-12 w-full" />
            ))}
          </CardContent>
        </Card>
      ) : uiState === "error" || (errorMsg && customers.length === 0) ? (
        <ErrorState
          title="Không thể tải danh sách khách hàng"
          description={errorMsg ?? "Hệ thống tạm thời chưa phản hồi. Vui lòng thử lại sau ít phút."}
          onRetry={() => void fetchCustomers()}
        />
      ) : (
        <IndexTable
          toolbar={
            <span className="text-xs text-muted-foreground tabular-nums">
              {loading
                ? "Đang tải..."
                : total === 0
                  ? "0 khách hàng"
                  : `Hiển thị ${formatInt(startIndex)}–${formatInt(endIndex)} / ${formatInt(total)} khách hàng`}
            </span>
          }
          footer={
            customers.length > 0 && uiState !== "empty" ? (
              <>
                <span className="tabular-nums">
                  Trang {formatInt(page)} / {formatInt(totalPages)} — Tổng {formatInt(total)} khách
                  hàng
                </span>
                <div
                  className="flex flex-wrap items-center gap-1.5"
                  aria-label="Phân trang danh sách khách hàng"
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
          {/* Search, Filter & Sort Bar */}
          <div className="space-y-2 border-b border-border bg-muted/40 px-3 py-2.5 md:px-4">
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative min-w-[200px] flex-1 sm:max-w-xs">
                <Search
                  className="pointer-events-none absolute top-2 left-2.5 size-4 text-muted-foreground"
                  aria-hidden="true"
                />
                <Input
                  type="search"
                  value={keywordInput}
                  onChange={(e) => setKeywordInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      handleCommitInputsImmediately();
                    }
                  }}
                  placeholder="Tìm theo tên hoặc 4 số cuối số điện thoại..."
                  aria-label="Tìm theo tên hoặc 4 số cuối số điện thoại"
                  aria-invalid={!keywordValidation.ok}
                  className="h-8 bg-card pl-8 text-[13px]"
                />
              </div>

              <Select
                value={tagFilter || TAG_ALL_VALUE}
                onValueChange={(val) => {
                  setTagFilter(val === TAG_ALL_VALUE ? "" : val);
                  setPage(1);
                }}
              >
                <SelectTrigger
                  aria-label="Lọc theo tag"
                  className="h-8 w-full bg-card text-[13px] sm:w-auto sm:min-w-[140px]"
                >
                  <SelectValue>{tagFilter || "Tất cả tag"}</SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={TAG_ALL_VALUE}>Tất cả tag</SelectItem>
                  {tagOptions.map((tag) => (
                    <SelectItem key={tag} value={tag}>
                      {tag}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>

              <Input
                type="number"
                min={0}
                step={1}
                inputMode="numeric"
                value={minSpentInput}
                onChange={(e) => setMinSpentInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    handleCommitInputsImmediately();
                  }
                }}
                placeholder="Chi tiêu tối thiểu (₫)"
                aria-label="Chi tiêu tối thiểu (₫)"
                aria-invalid={!minSpentValidation.ok}
                className="h-8 w-full bg-card text-[13px] tabular-nums sm:w-[175px]"
              />

              <Input
                type="number"
                min={0}
                step={1}
                inputMode="numeric"
                value={minOrdersInput}
                onChange={(e) => setMinOrdersInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    handleCommitInputsImmediately();
                  }
                }}
                placeholder="Số đơn tối thiểu"
                aria-label="Số đơn tối thiểu"
                aria-invalid={!minOrdersValidation.ok}
                className="h-8 w-full bg-card text-[13px] tabular-nums sm:w-[140px]"
              />

              <Select
                value={sortBy}
                onValueChange={(val) => {
                  setSortBy(val as GatewayShopCustomerSortBy);
                  setPage(1);
                }}
              >
                <SelectTrigger
                  aria-label="Sắp xếp khách hàng"
                  className="h-8 w-full bg-card text-[13px] sm:w-auto sm:min-w-[160px]"
                >
                  <SelectValue>{activeSortLabel}</SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {CUSTOMER_SORT_OPTIONS.map((opt) => (
                    <SelectItem key={opt.value} value={opt.value}>
                      {opt.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>

              {hasActiveFilters ? (
                <Button type="button" variant="ghost" size="xs" onClick={handleResetFilters}>
                  <X className="size-3.5" aria-hidden="true" />
                  <span>Xóa bộ lọc</span>
                </Button>
              ) : null}
            </div>

            {filterValidationError ? (
              <div
                role="alert"
                className="flex items-center gap-1.5 text-xs font-medium text-destructive"
              >
                <AlertCircle className="size-3.5 shrink-0" aria-hidden="true" />
                <span>{filterValidationError}</span>
              </div>
            ) : null}

            {errorMsg && customers.length > 0 ? (
              <div
                role="alert"
                className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-destructive/30 bg-badge-critical-bg px-3 py-2 text-xs text-badge-critical-ink"
              >
                <span>{errorMsg}</span>
                <Button
                  type="button"
                  variant="outline"
                  size="xs"
                  onClick={() => void fetchCustomers()}
                >
                  Thử lại
                </Button>
              </div>
            ) : null}
          </div>

          {uiState === "empty" || (!loading && customers.length === 0) ? (
            <EmptyState
              icon={Users}
              title={
                hasActiveFilters
                  ? "Không tìm thấy khách hàng phù hợp"
                  : "Cửa hàng chưa có khách hàng nào"
              }
              description={
                hasActiveFilters
                  ? "Thử điều chỉnh từ khóa, tag hoặc điều kiện lọc để xem thêm kết quả."
                  : "Khách hàng sẽ tự động xuất hiện tại đây ngay khi cửa hàng phát sinh đơn hàng đầu tiên."
              }
              action={
                hasActiveFilters ? (
                  <Button type="button" variant="outline" size="sm" onClick={handleResetFilters}>
                    Xóa bộ lọc
                  </Button>
                ) : undefined
              }
              className="rounded-none shadow-none"
            />
          ) : loading && customers.length === 0 ? (
            <div
              role="status"
              aria-label="Đang tải danh sách khách hàng..."
              className="space-y-2.5 p-4"
            >
              {Array.from({ length: 5 }).map((_, idx) => (
                <Skeleton key={idx} className="h-12 w-full" />
              ))}
            </div>
          ) : (
            <>
              {/* Desktop Table */}
              <div className="hidden md:block">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Khách hàng</TableHead>
                      <TableHead>Tag</TableHead>
                      <TableHead className="text-right">Số đơn</TableHead>
                      <TableHead className="text-right">Tổng chi tiêu</TableHead>
                      <TableHead>Đơn gần nhất</TableHead>
                      <TableHead className="text-right">Thao tác</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {customers.map((customer) => {
                      const detailHref = `/seller/customers/${encodeURIComponent(customer.buyer_id)}`;
                      const displayName = customer.display_name.trim() || "Khách hàng";
                      const locality = formatCustomerLocality(customer.last_shipping_address);
                      const breakdown = formatOrderBreakdown(customer);
                      const statusMeta = getSellerOrderStatusMeta(customer.last_order_status);
                      const statusTone = resolveSellerOrderTone(customer.last_order_status);
                      const tags = customer.tags ?? [];
                      const visibleTags = tags.slice(0, MAX_VISIBLE_ROW_TAGS);
                      const hiddenTagCount = Math.max(0, tags.length - visibleTags.length);

                      return (
                        <TableRow key={customer.buyer_id}>
                          <TableCell className="whitespace-normal">
                            <div className="min-w-[180px] space-y-0.5">
                              <Link
                                href={detailHref}
                                className="font-medium text-foreground underline-offset-4 hover:text-brand hover:underline"
                              >
                                {displayName}
                              </Link>
                              <div className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
                                <span className="tabular-nums">
                                  {customer.phone_masked || EMPTY_DASH}
                                </span>
                                {locality ? <span>{locality}</span> : null}
                              </div>
                            </div>
                          </TableCell>

                          <TableCell className="whitespace-normal">
                            {visibleTags.length > 0 ? (
                              <div className="flex max-w-[220px] flex-wrap gap-1">
                                {visibleTags.map((tag) => (
                                  <Badge
                                    key={tag}
                                    variant="secondary"
                                    className="rounded-sm px-2 py-0.5 text-[11px]"
                                  >
                                    {tag}
                                  </Badge>
                                ))}
                                {hiddenTagCount > 0 ? (
                                  <Badge
                                    variant="neutral"
                                    className="rounded-sm px-1.5 py-0.5 text-[11px] tabular-nums"
                                  >
                                    +{formatInt(hiddenTagCount)}
                                  </Badge>
                                ) : null}
                              </div>
                            ) : (
                              <span className="text-xs text-muted-foreground">{EMPTY_DASH}</span>
                            )}
                          </TableCell>

                          <TableCell className="text-right tabular-nums">
                            <div className="font-medium text-foreground">
                              {formatInt(customer.orders_count)}
                            </div>
                            {breakdown ? (
                              <div className="text-xs text-muted-foreground">{breakdown}</div>
                            ) : null}
                          </TableCell>

                          <TableCell className="text-right tabular-nums">
                            <Money vnd={customer.total_spent_vnd} size="sm" />
                          </TableCell>

                          <TableCell className="whitespace-normal">
                            <div className="space-y-1">
                              <div className="flex flex-wrap items-center gap-1.5">
                                {customer.last_order_id && customer.last_order_code ? (
                                  <Link
                                    href={`/seller/orders/${encodeURIComponent(customer.last_order_id)}`}
                                    className="text-[13px] font-medium text-foreground underline-offset-4 hover:text-brand hover:underline"
                                  >
                                    {customer.last_order_code}
                                  </Link>
                                ) : (
                                  <span className="text-[13px] text-muted-foreground">
                                    {customer.last_order_code || EMPTY_DASH}
                                  </span>
                                )}
                                {customer.last_order_status ? (
                                  <StatusBadge tone={statusTone}>{statusMeta.label}</StatusBadge>
                                ) : null}
                              </div>
                              <div className="text-xs text-muted-foreground tabular-nums">
                                {customer.last_order_at
                                  ? formatDateTimeVi(customer.last_order_at)
                                  : EMPTY_DASH}
                              </div>
                            </div>
                          </TableCell>

                          <TableCell className="text-right">
                            <Button variant="outline" size="xs" asChild>
                              <Link href={detailHref}>Xem hồ sơ</Link>
                            </Button>
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </div>

              {/* Mobile Card List (< 768px) */}
              <div className="md:hidden">
                {customers.map((customer) => {
                  const detailHref = `/seller/customers/${encodeURIComponent(customer.buyer_id)}`;
                  const displayName = customer.display_name.trim() || "Khách hàng";
                  const tags = customer.tags ?? [];
                  const visibleTags = tags.slice(0, MAX_VISIBLE_ROW_TAGS);
                  const hiddenTagCount = Math.max(0, tags.length - visibleTags.length);

                  return (
                    <IndexRowCard
                      key={customer.buyer_id}
                      href={detailHref}
                      title={displayName}
                      badge={<Money vnd={customer.total_spent_vnd} size="sm" />}
                      meta={
                        <>
                          <span className="tabular-nums">
                            {customer.phone_masked || EMPTY_DASH}
                          </span>
                          <span className="tabular-nums">
                            {formatInt(customer.orders_count)} đơn
                          </span>
                          {customer.last_order_at ? (
                            <span className="tabular-nums">
                              Mua gần nhất {formatDateTimeVi(customer.last_order_at)}
                            </span>
                          ) : null}
                          {visibleTags.length > 0 ? (
                            <span className="flex w-full flex-wrap gap-1 pt-1">
                              {visibleTags.map((tag) => (
                                <Badge
                                  key={tag}
                                  variant="secondary"
                                  className="rounded-sm px-1.5 py-0 text-[11px]"
                                >
                                  {tag}
                                </Badge>
                              ))}
                              {hiddenTagCount > 0 ? (
                                <Badge
                                  variant="neutral"
                                  className="rounded-sm px-1.5 py-0 text-[11px] tabular-nums"
                                >
                                  +{formatInt(hiddenTagCount)}
                                </Badge>
                              ) : null}
                            </span>
                          ) : null}
                        </>
                      }
                    />
                  );
                })}
              </div>
            </>
          )}
        </IndexTable>
      )}
    </div>
  );
}
