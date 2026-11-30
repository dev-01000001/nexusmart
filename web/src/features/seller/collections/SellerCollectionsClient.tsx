"use client";

import React, { useCallback, useMemo, useState } from "react";
import Link from "next/link";
import {
  ExternalLink,
  Eye,
  EyeOff,
  Layers,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import {
  EmptyState,
  ErrorState,
  IndexRowCard,
  IndexTable,
  PageHeader,
  StatusBadge,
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
import { Input } from "@/components/ui/input";
import {
  Pagination,
  PaginationContent,
  PaginationItem,
  PaginationLink,
  PaginationNext,
  PaginationPrevious,
} from "@/components/ui/pagination";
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
import { formatDateVi, formatInt } from "@/lib/format";
import type {
  GatewayCollection,
  GatewayCollectionMutationResponse,
  GatewayDeleteCollectionResponse,
  GatewayListCollectionsResponse,
  GatewayUpdateCollectionRequest,
} from "@/lib/gateway-types";
import { useSellerContext } from "../SellerShell";
import { MAX_COLLECTIONS_PER_SHOP } from "./collectionUtils";

type CollectionFilterTab = "all" | "MANUAL" | "SMART" | "HIDDEN";

const PAGE_SIZE = 20;

export interface SellerCollectionsClientProps {
  initialCollections: GatewayCollection[];
  initialTotal: number;
  loadError: string | null;
}

export function SellerCollectionsClient({
  initialCollections,
  initialTotal,
  loadError,
}: SellerCollectionsClientProps) {
  const { site, showToast } = useSellerContext();

  const [collections, setCollections] = useState<GatewayCollection[]>(initialCollections);
  const [totalCount, setTotalCount] = useState<number>(initialTotal);
  const [activeTab, setActiveTab] = useState<CollectionFilterTab>("all");
  const [searchInput, setSearchInput] = useState<string>("");
  const [appliedKeyword, setAppliedKeyword] = useState<string>("");
  const [page, setPage] = useState<number>(1);
  const [loading, setLoading] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(loadError);
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<GatewayCollection | null>(null);
  const [deleting, setDeleting] = useState<boolean>(false);

  const fetchCollections = useCallback(async (keyword: string) => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const qs = new URLSearchParams({ page: "1", page_size: String(MAX_COLLECTIONS_PER_SHOP) });
      if (keyword.trim()) qs.set("keyword", keyword.trim());
      const res = await api<GatewayListCollectionsResponse>(
        `/api/seller/collections?${qs.toString()}`
      );
      setCollections(res.items ?? []);
      setTotalCount(res.total ?? res.items?.length ?? 0);
      setPage(1);
    } catch (err) {
      setErrorMsg(getErrorMessage(err, "Không thể tải danh sách bộ sưu tập. Vui lòng thử lại."));
    } finally {
      setLoading(false);
    }
  }, []);

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = searchInput.trim();
    setAppliedKeyword(clean);
    void fetchCollections(clean);
  };

  const handleClearSearch = () => {
    setSearchInput("");
    setAppliedKeyword("");
    void fetchCollections("");
  };

  const tabCounts = useMemo(() => {
    let manual = 0;
    let smart = 0;
    let hidden = 0;
    for (const c of collections) {
      if (c.type === "SMART") smart += 1;
      else manual += 1;
      if (!c.is_visible) hidden += 1;
    }
    return { all: collections.length, manual, smart, hidden };
  }, [collections]);

  const filtered = useMemo(() => {
    return collections.filter((c) => {
      if (activeTab === "MANUAL") return c.type === "MANUAL";
      if (activeTab === "SMART") return c.type === "SMART";
      if (activeTab === "HIDDEN") return !c.is_visible;
      return true;
    });
  }, [collections, activeTab]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pagedItems = useMemo(() => {
    const start = (safePage - 1) * PAGE_SIZE;
    return filtered.slice(start, start + PAGE_SIZE);
  }, [filtered, safePage]);

  const handleToggleVisibility = async (col: GatewayCollection) => {
    setTogglingId(col.id);
    try {
      // Contract §9.5: PUT always forwards full text fields so description & cover are preserved.
      const body: GatewayUpdateCollectionRequest = {
        title: col.title,
        slug: col.slug,
        description: col.description ?? "",
        cover_image_url: col.cover_image_url ?? "",
        sort_order: (col.sort_order || (col.type === "SMART" ? "NEWEST" : "MANUAL")) as
          "MANUAL" | "NEWEST" | "PRICE_ASC" | "PRICE_DESC" | "RATING_DESC",
        is_visible: !col.is_visible,
        position: col.position,
      };
      const res = await api<GatewayCollectionMutationResponse>(
        `/api/seller/collections/${encodeURIComponent(col.id)}`,
        {
          method: "PUT",
          body,
        }
      );
      setCollections((prev) => prev.map((item) => (item.id === col.id ? res.collection : item)));
      showToast(
        res.collection.is_visible
          ? `Đã bật hiển thị bộ sưu tập "${res.collection.title}".`
          : `Đã ẩn bộ sưu tập "${res.collection.title}".`
      );
    } catch (err) {
      showToast(getErrorMessage(err, "Không thể cập nhật trạng thái hiển thị."));
    } finally {
      setTogglingId(null);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await api<GatewayDeleteCollectionResponse>(
        `/api/seller/collections/${encodeURIComponent(deleteTarget.id)}`,
        { method: "DELETE" }
      );
      setCollections((prev) => prev.filter((item) => item.id !== deleteTarget.id));
      setTotalCount((prev) => Math.max(0, prev - 1));
      showToast(`Đã xóa bộ sưu tập "${deleteTarget.title}".`);
      setDeleteTarget(null);
    } catch (err) {
      showToast(getErrorMessage(err, "Không thể xóa bộ sưu tập. Vui lòng thử lại."));
    } finally {
      setDeleting(false);
    }
  };

  const siteBaseUrl = site.url ? site.url.replace(/\/+$/, "") : "";
  const atLimit = totalCount >= MAX_COLLECTIONS_PER_SHOP;

  return (
    <div className="space-y-4">
      <PageHeader
        title="Bộ sưu tập"
        backHref="/seller/products"
        subtitle={
          <span className="tabular-nums">
            Nhóm sản phẩm thủ công hoặc tự động theo điều kiện để trưng bày trên website cửa hàng (
            {formatInt(totalCount)}/{formatInt(MAX_COLLECTIONS_PER_SHOP)}).
          </span>
        }
        primaryAction={
          <Button size="sm" asChild={!atLimit} disabled={atLimit}>
            {atLimit ? (
              <span>Đã đạt giới hạn 100 bộ sưu tập</span>
            ) : (
              <Link href="/seller/products/collections/new">
                <Plus className="size-4" aria-hidden="true" />
                <span>Tạo bộ sưu tập</span>
              </Link>
            )}
          </Button>
        }
      />

      {errorMsg ? (
        <ErrorState
          title="Không thể tải danh sách bộ sưu tập"
          description={errorMsg}
          onRetry={() => void fetchCollections(appliedKeyword)}
        />
      ) : (
        <IndexTable
          tabs={[
            { key: "all", label: "Tất cả", count: tabCounts.all },
            { key: "MANUAL", label: "Thủ công", count: tabCounts.manual },
            { key: "SMART", label: "Tự động", count: tabCounts.smart },
            { key: "HIDDEN", label: "Đang ẩn", count: tabCounts.hidden },
          ]}
          activeTab={activeTab}
          onTabChange={(key) => {
            setActiveTab(key as CollectionFilterTab);
            setPage(1);
          }}
          toolbar={
            <form onSubmit={handleSearchSubmit} className="flex flex-wrap items-center gap-2">
              <div className="relative min-w-[200px] sm:w-60">
                <Search
                  className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
                  aria-hidden="true"
                />
                <Input
                  type="search"
                  value={searchInput}
                  onChange={(e) => setSearchInput(e.target.value)}
                  placeholder="Tìm theo tên hoặc đường dẫn..."
                  aria-label="Tìm bộ sưu tập"
                  className="h-8 bg-card pr-7 pl-8 text-[13px]"
                />
                {searchInput ? (
                  <button
                    type="button"
                    onClick={handleClearSearch}
                    aria-label="Xóa từ khóa tìm kiếm"
                    className="absolute top-1/2 right-1.5 inline-flex size-6 -translate-y-1/2 items-center justify-center rounded-sm text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <X className="size-3.5" aria-hidden="true" />
                  </button>
                ) : null}
              </div>
              <Button type="submit" variant="secondary" size="sm" className="h-8">
                Tìm
              </Button>
              <Button
                type="button"
                variant="outline"
                size="icon-sm"
                className="h-8 w-8"
                aria-label="Tải lại danh sách bộ sưu tập"
                disabled={loading}
                onClick={() => void fetchCollections(appliedKeyword)}
              >
                <RefreshCw
                  className={loading ? "size-3.5 animate-spin" : "size-3.5"}
                  aria-hidden="true"
                />
              </Button>
            </form>
          }
          footer={
            filtered.length > 0 ? (
              <>
                <span className="tabular-nums">
                  Hiển thị {formatInt((safePage - 1) * PAGE_SIZE + 1)}–
                  {formatInt(Math.min(safePage * PAGE_SIZE, filtered.length))} trong{" "}
                  {formatInt(filtered.length)} bộ sưu tập
                </span>
                {totalPages > 1 ? (
                  <Pagination className="mx-0 w-auto">
                    <PaginationContent>
                      <PaginationItem>
                        <PaginationPrevious
                          href="#"
                          onClick={(e) => {
                            e.preventDefault();
                            if (safePage > 1) setPage(safePage - 1);
                          }}
                          aria-disabled={safePage <= 1}
                          className={safePage <= 1 ? "pointer-events-none opacity-50" : undefined}
                        />
                      </PaginationItem>
                      {Array.from({ length: totalPages }, (_, idx) => idx + 1).map((p) => (
                        <PaginationItem key={p}>
                          <PaginationLink
                            href="#"
                            isActive={p === safePage}
                            onClick={(e) => {
                              e.preventDefault();
                              setPage(p);
                            }}
                          >
                            {p}
                          </PaginationLink>
                        </PaginationItem>
                      ))}
                      <PaginationItem>
                        <PaginationNext
                          href="#"
                          onClick={(e) => {
                            e.preventDefault();
                            if (safePage < totalPages) setPage(safePage + 1);
                          }}
                          aria-disabled={safePage >= totalPages}
                          className={
                            safePage >= totalPages ? "pointer-events-none opacity-50" : undefined
                          }
                        />
                      </PaginationItem>
                    </PaginationContent>
                  </Pagination>
                ) : null}
              </>
            ) : undefined
          }
        >
          {loading ? (
            <div className="space-y-2.5 p-4" role="status" aria-label="Đang tải bộ sưu tập...">
              {Array.from({ length: 5 }).map((_, idx) => (
                <Skeleton key={idx} className="h-12 w-full" />
              ))}
            </div>
          ) : pagedItems.length === 0 ? (
            collections.length === 0 && !appliedKeyword ? (
              <EmptyState
                icon={Layers}
                title="Chưa có bộ sưu tập nào"
                description="Tạo bộ sưu tập thủ công hoặc tự động để nhóm sản phẩm nổi bật và gắn vào trang chủ website cửa hàng."
                action={
                  <Button size="sm" asChild>
                    <Link href="/seller/products/collections/new">
                      <Plus className="size-4" aria-hidden="true" />
                      <span>Tạo bộ sưu tập</span>
                    </Link>
                  </Button>
                }
                className="rounded-none shadow-none"
              />
            ) : (
              <EmptyState
                icon={Search}
                title="Không tìm thấy bộ sưu tập phù hợp"
                description="Thử từ khóa khác hoặc chuyển sang tab Tất cả để xem toàn bộ bộ sưu tập."
                action={
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      setActiveTab("all");
                      handleClearSearch();
                    }}
                  >
                    Xóa bộ lọc
                  </Button>
                }
                className="rounded-none shadow-none"
              />
            )
          ) : (
            <>
              {/* Desktop table */}
              <div className="hidden md:block">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Bộ sưu tập</TableHead>
                      <TableHead className="w-[120px]">Loại</TableHead>
                      <TableHead className="w-[110px] text-right">Sản phẩm</TableHead>
                      <TableHead className="w-[130px]">Trạng thái</TableHead>
                      <TableHead className="w-[120px]">Cập nhật</TableHead>
                      <TableHead className="w-[170px] text-right">Thao tác</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {pagedItems.map((col) => {
                      const isSmart = col.type === "SMART";
                      const publicHref =
                        siteBaseUrl && col.is_visible
                          ? `${siteBaseUrl}/collections/${encodeURIComponent(col.slug)}`
                          : "";
                      return (
                        <TableRow key={col.id}>
                          <TableCell className="max-w-[340px]">
                            <div className="flex items-center gap-3">
                              {col.cover_image_url ? (
                                <img
                                  src={col.cover_image_url}
                                  alt={col.title}
                                  width={44}
                                  height={44}
                                  className="size-11 shrink-0 rounded-md border border-border bg-muted object-cover"
                                />
                              ) : (
                                <div className="flex size-11 shrink-0 items-center justify-center rounded-md border border-border bg-muted text-muted-foreground">
                                  <Layers className="size-4" aria-hidden="true" />
                                </div>
                              )}
                              <div className="min-w-0">
                                <Link
                                  href={`/seller/products/collections/${col.id}`}
                                  className="block truncate text-sm font-medium text-foreground hover:text-brand hover:underline"
                                >
                                  {col.title}
                                </Link>
                                <div className="truncate text-xs text-muted-foreground">
                                  /collections/{col.slug}
                                </div>
                              </div>
                            </div>
                          </TableCell>
                          <TableCell>
                            <Badge variant={isSmart ? "info" : "neutral"} className="gap-1">
                              {isSmart ? <Sparkles className="size-3" aria-hidden="true" /> : null}
                              <span>{isSmart ? "Tự động" : "Thủ công"}</span>
                            </Badge>
                          </TableCell>
                          <TableCell className="text-right font-medium text-foreground tabular-nums">
                            {formatInt(col.product_count)}
                          </TableCell>
                          <TableCell>
                            <StatusBadge tone={col.is_visible ? "success" : "neutral"}>
                              {col.is_visible ? "Hiển thị" : "Đang ẩn"}
                            </StatusBadge>
                          </TableCell>
                          <TableCell className="text-[13px] text-muted-foreground tabular-nums">
                            {col.updated_at ? formatDateVi(col.updated_at) : "—"}
                          </TableCell>
                          <TableCell>
                            <div className="flex items-center justify-end gap-1">
                              <Button
                                type="button"
                                variant="ghost"
                                size="icon-sm"
                                disabled={togglingId === col.id}
                                aria-label={
                                  col.is_visible
                                    ? `Ẩn bộ sưu tập ${col.title}`
                                    : `Hiển thị bộ sưu tập ${col.title}`
                                }
                                title={col.is_visible ? "Ẩn khỏi website" : "Hiển thị trên website"}
                                onClick={() => void handleToggleVisibility(col)}
                              >
                                {col.is_visible ? (
                                  <EyeOff className="size-4" aria-hidden="true" />
                                ) : (
                                  <Eye className="size-4" aria-hidden="true" />
                                )}
                              </Button>
                              {publicHref ? (
                                <Button
                                  variant="ghost"
                                  size="icon-sm"
                                  asChild
                                  title="Xem trên website"
                                >
                                  <a
                                    href={publicHref}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    aria-label={`Xem bộ sưu tập ${col.title} trên website`}
                                  >
                                    <ExternalLink className="size-4" aria-hidden="true" />
                                  </a>
                                </Button>
                              ) : null}
                              <Button variant="ghost" size="icon-sm" asChild title="Chỉnh sửa">
                                <Link
                                  href={`/seller/products/collections/${col.id}`}
                                  aria-label={`Chỉnh sửa bộ sưu tập ${col.title}`}
                                >
                                  <Pencil className="size-4" aria-hidden="true" />
                                </Link>
                              </Button>
                              <Button
                                type="button"
                                variant="ghost"
                                size="icon-sm"
                                className="text-muted-foreground hover:text-destructive"
                                aria-label={`Xóa bộ sưu tập ${col.title}`}
                                title="Xóa"
                                onClick={() => setDeleteTarget(col)}
                              >
                                <Trash2 className="size-4" aria-hidden="true" />
                              </Button>
                            </div>
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </div>

              {/* Mobile card list (< 768px, zero horizontal overflow) */}
              <div className="md:hidden">
                {pagedItems.map((col) => {
                  const isSmart = col.type === "SMART";
                  return (
                    <IndexRowCard
                      key={col.id}
                      href={`/seller/products/collections/${col.id}`}
                      media={
                        col.cover_image_url ? (
                          <img
                            src={col.cover_image_url}
                            alt={col.title}
                            width={44}
                            height={44}
                            className="size-11 rounded-md border border-border bg-muted object-cover"
                          />
                        ) : (
                          <div className="flex size-11 items-center justify-center rounded-md border border-border bg-muted text-muted-foreground">
                            <Layers className="size-4" aria-hidden="true" />
                          </div>
                        )
                      }
                      title={col.title}
                      badge={
                        <StatusBadge tone={col.is_visible ? "success" : "neutral"}>
                          {col.is_visible ? "Hiển thị" : "Đang ẩn"}
                        </StatusBadge>
                      }
                      meta={
                        <>
                          <span>{isSmart ? "Tự động" : "Thủ công"}</span>
                          <span>•</span>
                          <span className="tabular-nums">
                            {formatInt(col.product_count)} sản phẩm
                          </span>
                          <span>•</span>
                          <span className="truncate">/collections/{col.slug}</span>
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

      <AlertDialog
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => {
          if (!open && !deleting) setDeleteTarget(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Xóa bộ sưu tập?</AlertDialogTitle>
            <AlertDialogDescription>
              Bộ sưu tập &ldquo;{deleteTarget?.title}&rdquo; sẽ bị xóa vĩnh viễn khỏi cửa hàng. Các
              sản phẩm bên trong vẫn được giữ nguyên.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleting}>Hủy</AlertDialogCancel>
            <AlertDialogAction
              disabled={deleting}
              onClick={(e) => {
                e.preventDefault();
                void handleConfirmDelete();
              }}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {deleting ? "Đang xóa..." : "Xóa"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
