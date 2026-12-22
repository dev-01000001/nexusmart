"use client";

import React, { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  ExternalLink,
  Eye,
  EyeOff,
  FileText,
  Globe,
  Pencil,
  Plus,
  Search,
  Trash2,
} from "lucide-react";
import {
  EmptyState,
  ErrorState,
  IndexRowCard,
  IndexTable,
  PageHeader,
  StatusBadge,
} from "@/components/app";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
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
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { api, ApiError } from "@/lib/api";
import { formatDateTimeVi } from "@/lib/format";
import type { GatewaySitePage } from "@/lib/gateway-types";
import { siteReviewStatusMeta, type SitePublishOutcome, type SiteReview } from "@/lib/site/review";
import { useSellerContext } from "@/features/seller/SellerShell";
import type { GwSite } from "../siteEditorTypes";
import {
  MAX_SITE_PAGES,
  SYSTEM_PAGE_CARDS,
  getPublicPathForPageSlug,
  getSitePageStatusMeta,
} from "./pageBlockUtils";

/** Waiting or rejected review of a page, next to its display status. */
function PageReviewBadge({ review }: { review: SiteReview | undefined }) {
  if (!review) return null;
  const meta = siteReviewStatusMeta(review.status);
  return <StatusBadge tone={meta.tone}>{meta.label}</StatusBadge>;
}

type StatusFilter = "ALL" | "PUBLISHED" | "DRAFT" | "HIDDEN";

export interface SellerSitePagesListClientProps {
  initialPages: GatewaySitePage[];
  site: GwSite | null;
  publicSiteOrigin: string;
  loadError: string | null;
}

export function SellerSitePagesListClient({
  initialPages,
  site,
  publicSiteOrigin,
  loadError,
}: SellerSitePagesListClientProps) {
  const router = useRouter();
  const { showToast } = useSellerContext();

  const [pages, setPages] = useState<GatewaySitePage[]>(initialPages);
  const [keyword, setKeyword] = useState("");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("ALL");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<GatewaySitePage | null>(null);

  const isSuspended = (site?.status ?? "").toUpperCase() === "SUSPENDED";
  const isSitePublished =
    (site?.status ?? "").toUpperCase() === "PUBLISHED" && Boolean(publicSiteOrigin);
  const atLimit = pages.length >= MAX_SITE_PAGES;

  const systemPagesBySlug = useMemo(() => {
    const map = new Map<string, GatewaySitePage>();
    for (const p of pages) {
      if (p.is_system || p.slug === "about" || p.slug === "policies") {
        map.set(p.slug, p);
      }
    }
    return map;
  }, [pages]);

  const customPages = useMemo(
    () => pages.filter((p) => !p.is_system && p.slug !== "about" && p.slug !== "policies"),
    [pages]
  );

  const filteredCustomPages = useMemo(() => {
    const q = keyword.trim().toLowerCase();
    return customPages.filter((p) => {
      if (statusFilter !== "ALL" && p.status.toUpperCase() !== statusFilter) {
        return false;
      }
      if (!q) return true;
      return p.title.toLowerCase().includes(q) || p.slug.toLowerCase().includes(q);
    });
  }, [customPages, keyword, statusFilter]);

  const counts = useMemo(() => {
    let published = 0;
    let draft = 0;
    let hidden = 0;
    for (const p of customPages) {
      const st = p.status.toUpperCase();
      if (st === "PUBLISHED") published += 1;
      else if (st === "HIDDEN") hidden += 1;
      else draft += 1;
    }
    return { all: customPages.length, published, draft, hidden };
  }, [customPages]);

  const handleTogglePublish = async (page: GatewaySitePage) => {
    if (isSuspended || busyId) return;
    const isPub = page.status.toUpperCase() === "PUBLISHED";
    const endpoint = isPub
      ? `/api/seller/site/pages/${encodeURIComponent(page.id)}/unpublish`
      : `/api/seller/site/pages/${encodeURIComponent(page.id)}/publish`;
    setBusyId(page.id);
    try {
      const res = await api<{ page: GatewaySitePage | null; outcome?: SitePublishOutcome }>(
        endpoint,
        { method: "POST" }
      );
      if (res.page) {
        setPages((prev) => prev.map((it) => (it.id === page.id ? res.page! : it)));
      }
      const done = isPub
        ? "Đã ẩn trang"
        : res.outcome === "PENDING_REVIEW"
          ? "Đã gửi duyệt trang"
          : "Đã xuất bản trang";
      showToast(`${done} "${page.title}".`);
      router.refresh();
    } catch (err) {
      const msg =
        err instanceof ApiError
          ? err.message
          : "Không thể cập nhật trạng thái trang. Vui lòng thử lại.";
      showToast(msg);
    } finally {
      setBusyId(null);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget || isSuspended) return;
    const target = deleteTarget;
    setBusyId(target.id);
    try {
      await api<{ ok: boolean }>(`/api/seller/site/pages/${encodeURIComponent(target.id)}`, {
        method: "DELETE",
      });
      setPages((prev) => prev.filter((it) => it.id !== target.id));
      setDeleteTarget(null);
      showToast(`Đã xóa trang "${target.title}".`);
      router.refresh();
    } catch (err) {
      const msg =
        err instanceof ApiError ? err.message : "Không thể xóa trang nội dung. Vui lòng thử lại.";
      showToast(msg);
    } finally {
      setBusyId(null);
    }
  };

  if (loadError) {
    return (
      <div className="space-y-4">
        <PageHeader title="Trang nội dung" backHref="/seller/site" />
        <ErrorState
          title="Không thể tải danh sách trang nội dung"
          description={loadError}
          onRetry={() => router.refresh()}
        />
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="Trang nội dung"
        backHref="/seller/site"
        subtitle="Quản lý trang Giới thiệu, Chính sách bán hàng và các trang thông tin tùy chỉnh trên website cửa hàng."
        badges={
          <Badge variant="neutral" className="tabular-nums">
            {pages.length}/{MAX_SITE_PAGES} trang
          </Badge>
        }
        secondaryActions={
          <Button variant="outline" size="sm" asChild>
            <Link href="/seller/site?tab=navigation">Menu điều hướng</Link>
          </Button>
        }
        primaryAction={
          site && !atLimit ? (
            <Button size="sm" asChild>
              <Link href="/seller/site/pages/new">
                <Plus className="size-4" aria-hidden="true" />
                <span>Tạo trang mới</span>
              </Link>
            </Button>
          ) : (
            <Button type="button" size="sm" disabled>
              <Plus className="size-4" aria-hidden="true" />
              <span>Tạo trang mới</span>
            </Button>
          )
        }
      />

      {!site ? (
        <EmptyState
          icon={Globe}
          title="Chưa khởi tạo website cửa hàng"
          description="Hãy chọn mẫu giao diện và lưu bản nháp website trước khi tạo các trang nội dung riêng."
          action={
            <Button size="sm" asChild>
              <Link href="/seller/site">Thiết kế website</Link>
            </Button>
          }
        />
      ) : (
        <>
          {isSuspended ? (
            <Alert variant="destructive">
              <AlertTriangle className="size-4" aria-hidden="true" />
              <AlertTitle>Website cửa hàng hiện đang bị tạm khóa</AlertTitle>
              <AlertDescription>
                Không thể tạo mới, chỉnh sửa hoặc xuất bản trang nội dung cho tới khi website được
                mở khóa lại.
              </AlertDescription>
            </Alert>
          ) : null}

          {/* Pinned System Pages: about & policies */}
          <section aria-labelledby="system-pages-heading" className="space-y-3">
            <div>
              <h2 id="system-pages-heading" className="text-sm font-semibold text-foreground">
                Trang hệ thống cố định
              </h2>
              <p className="text-xs text-muted-foreground">
                Hai trang mặc định của website cửa hàng. Khi chưa xuất bản bản tùy chỉnh, website sẽ
                hiển thị nội dung mặc định từ hồ sơ cửa hàng.
              </p>
            </div>

            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              {SYSTEM_PAGE_CARDS.map((card) => {
                const existing = systemPagesBySlug.get(card.slug);
                const statusMeta = existing ? getSitePageStatusMeta(existing.status) : null;
                const publicUrl =
                  isSitePublished && existing?.status.toUpperCase() === "PUBLISHED"
                    ? `${publicSiteOrigin}${card.publicPath}`
                    : "";

                return (
                  <Card key={card.slug}>
                    <CardHeader className="pb-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <CardTitle>{existing?.title || card.defaultTitle}</CardTitle>
                        <div className="flex flex-wrap items-center gap-1.5">
                          {statusMeta ? (
                            <StatusBadge tone={statusMeta.tone}>{statusMeta.label}</StatusBadge>
                          ) : (
                            <StatusBadge tone="neutral">Đang dùng mặc định</StatusBadge>
                          )}
                          <PageReviewBadge review={existing?.latest_review} />
                        </div>
                      </div>
                      <CardDescription className="space-y-1">
                        <span className="block font-mono text-xs text-muted-foreground">
                          {card.publicPath}
                        </span>
                        <span className="block text-xs leading-relaxed">{card.description}</span>
                      </CardDescription>
                    </CardHeader>

                    <CardContent className="space-y-3 pt-1">
                      {existing?.has_unpublished_changes ? (
                        <p className="text-xs font-medium text-badge-warning-ink">
                          Có thay đổi trong bản nháp chưa xuất bản.
                        </p>
                      ) : null}

                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-xs text-muted-foreground tabular-nums">
                          {existing?.updated_at
                            ? `Cập nhật ${formatDateTimeVi(existing.updated_at)}`
                            : "Chưa tùy chỉnh"}
                        </span>

                        <div className="flex items-center gap-2">
                          {publicUrl ? (
                            <Button variant="ghost" size="sm" asChild>
                              <a href={publicUrl} target="_blank" rel="noopener noreferrer">
                                <ExternalLink className="size-3.5" aria-hidden="true" />
                                <span>Xem</span>
                              </a>
                            </Button>
                          ) : null}
                          {existing ? (
                            <Button variant="outline" size="sm" asChild>
                              <Link href={`/seller/site/pages/${existing.id}`}>
                                <Pencil className="size-3.5" aria-hidden="true" />
                                <span>Chỉnh sửa</span>
                              </Link>
                            </Button>
                          ) : isSuspended ? (
                            <Button type="button" variant="outline" size="sm" disabled>
                              <Pencil className="size-3.5" aria-hidden="true" />
                              <span>Tùy chỉnh</span>
                            </Button>
                          ) : (
                            <Button variant="outline" size="sm" asChild>
                              <Link href={`/seller/site/pages/new?system=${card.slug}`}>
                                <Pencil className="size-3.5" aria-hidden="true" />
                                <span>Tùy chỉnh</span>
                              </Link>
                            </Button>
                          )}
                        </div>
                      </div>
                    </CardContent>
                  </Card>
                );
              })}
            </div>
          </section>

          {/* Custom Content Pages */}
          <section aria-labelledby="custom-pages-heading" className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 id="custom-pages-heading" className="text-sm font-semibold text-foreground">
                  Trang tùy chỉnh
                </h2>
                <p className="text-xs text-muted-foreground">
                  Trang nội dung mở rộng hiển thị tại địa chỉ /pages/[duong-dan] và có thể gắn vào
                  menu điều hướng.
                </p>
              </div>
            </div>

            {customPages.length === 0 ? (
              <EmptyState
                icon={FileText}
                title="Chưa có trang nội dung tùy chỉnh"
                description="Tạo trang hướng dẫn sử dụng, bảo quản sản phẩm, bảng quy đổi kích thước hoặc hỏi đáp để hỗ trợ khách hàng."
                action={
                  !atLimit && !isSuspended ? (
                    <Button size="sm" asChild>
                      <Link href="/seller/site/pages/new">
                        <Plus className="size-4" aria-hidden="true" />
                        <span>Tạo trang mới</span>
                      </Link>
                    </Button>
                  ) : undefined
                }
              />
            ) : (
              <IndexTable
                tabs={[
                  { key: "ALL", label: "Tất cả", count: counts.all },
                  { key: "PUBLISHED", label: "Đã xuất bản", count: counts.published },
                  { key: "DRAFT", label: "Bản nháp", count: counts.draft },
                  { key: "HIDDEN", label: "Đang ẩn", count: counts.hidden },
                ]}
                activeTab={statusFilter}
                onTabChange={(v) => setStatusFilter(v as StatusFilter)}
                toolbar={
                  <div className="relative w-full max-w-xs">
                    <Search
                      className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
                      aria-hidden="true"
                    />
                    <Input
                      type="search"
                      value={keyword}
                      onChange={(e) => setKeyword(e.target.value)}
                      placeholder="Tiêu đề, đường dẫn"
                      aria-label="Tìm trang nội dung"
                      className="h-8 bg-card pl-8 text-sm"
                    />
                  </div>
                }
                footer={
                  <>
                    <span className="tabular-nums">
                      Hiển thị {filteredCustomPages.length} / {customPages.length} trang tùy chỉnh
                    </span>
                    <span className="tabular-nums">
                      Tổng toàn website: {pages.length}/{MAX_SITE_PAGES} trang
                    </span>
                  </>
                }
              >
                {filteredCustomPages.length === 0 ? (
                  <div className="px-4 py-8 text-center text-sm text-muted-foreground">
                    Không có trang nào khớp điều kiện lọc hiện tại.
                  </div>
                ) : (
                  <>
                    {/* Desktop table */}
                    <div className="hidden md:block">
                      <Table>
                        <TableHeader>
                          <TableRow className="hover:bg-transparent">
                            <TableHead>Tiêu đề trang</TableHead>
                            <TableHead>Đường dẫn</TableHead>
                            <TableHead>Trạng thái</TableHead>
                            <TableHead>Cập nhật</TableHead>
                            <TableHead className="text-right">Thao tác</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {filteredCustomPages.map((page) => {
                            const st = getSitePageStatusMeta(page.status);
                            const isPub = page.status.toUpperCase() === "PUBLISHED";
                            const isBusy = busyId === page.id;
                            const publicPath = getPublicPathForPageSlug(page.slug);
                            const publicUrl =
                              isPub && isSitePublished ? `${publicSiteOrigin}${publicPath}` : "";

                            return (
                              <TableRow key={page.id}>
                                <TableCell className="max-w-64 whitespace-normal">
                                  <Link
                                    href={`/seller/site/pages/${page.id}`}
                                    className="font-medium text-foreground hover:text-brand hover:underline"
                                  >
                                    {page.title}
                                  </Link>
                                  {page.has_unpublished_changes ? (
                                    <span className="mt-0.5 block text-xs text-badge-warning-ink">
                                      Có thay đổi chưa xuất bản
                                    </span>
                                  ) : null}
                                </TableCell>
                                <TableCell className="font-mono text-xs text-muted-foreground">
                                  {publicPath}
                                </TableCell>
                                <TableCell>
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <StatusBadge tone={st.tone}>{st.label}</StatusBadge>
                                    <PageReviewBadge review={page.latest_review} />
                                  </div>
                                </TableCell>
                                <TableCell className="text-sm text-muted-foreground tabular-nums">
                                  {page.updated_at ? formatDateTimeVi(page.updated_at) : "—"}
                                </TableCell>
                                <TableCell className="text-right">
                                  <div className="inline-flex items-center justify-end gap-1.5">
                                    {publicUrl ? (
                                      <Button
                                        variant="ghost"
                                        size="icon-sm"
                                        asChild
                                        aria-label={`Xem trang ${page.title} trên website`}
                                      >
                                        <a
                                          href={publicUrl}
                                          target="_blank"
                                          rel="noopener noreferrer"
                                        >
                                          <ExternalLink className="size-3.5" aria-hidden="true" />
                                        </a>
                                      </Button>
                                    ) : null}
                                    <Button variant="outline" size="xs" asChild>
                                      <Link href={`/seller/site/pages/${page.id}`}>Chỉnh sửa</Link>
                                    </Button>
                                    <Button
                                      type="button"
                                      variant="outline"
                                      size="xs"
                                      disabled={isSuspended || isBusy}
                                      onClick={() => void handleTogglePublish(page)}
                                    >
                                      {isPub ? (
                                        <>
                                          <EyeOff className="size-3" aria-hidden="true" />
                                          <span>Ẩn</span>
                                        </>
                                      ) : (
                                        <>
                                          <Eye className="size-3" aria-hidden="true" />
                                          <span>Xuất bản</span>
                                        </>
                                      )}
                                    </Button>
                                    <Button
                                      type="button"
                                      variant="ghost"
                                      size="icon-xs"
                                      disabled={isSuspended || isBusy}
                                      onClick={() => setDeleteTarget(page)}
                                      aria-label={`Xóa trang ${page.title}`}
                                      className="text-destructive hover:text-destructive"
                                    >
                                      <Trash2 className="size-3.5" aria-hidden="true" />
                                    </Button>
                                  </div>
                                </TableCell>
                              </TableRow>
                            );
                          })}
                        </TableBody>
                      </Table>
                    </div>

                    {/* Mobile row cards */}
                    <div className="md:hidden">
                      {filteredCustomPages.map((page) => {
                        const st = getSitePageStatusMeta(page.status);
                        const isPub = page.status.toUpperCase() === "PUBLISHED";
                        const isBusy = busyId === page.id;
                        const publicPath = getPublicPathForPageSlug(page.slug);

                        return (
                          <IndexRowCard
                            key={page.id}
                            title={page.title}
                            badge={
                              <div className="flex flex-wrap items-center justify-end gap-1.5">
                                <StatusBadge tone={st.tone}>{st.label}</StatusBadge>
                                <PageReviewBadge review={page.latest_review} />
                              </div>
                            }
                            meta={
                              <div className="flex w-full flex-col gap-2 pt-1">
                                <span className="font-mono text-xs text-muted-foreground">
                                  {publicPath}
                                </span>
                                <span className="text-xs text-muted-foreground tabular-nums">
                                  {page.updated_at
                                    ? `Cập nhật ${formatDateTimeVi(page.updated_at)}`
                                    : ""}
                                </span>
                                <div className="flex flex-wrap gap-2">
                                  <Button variant="outline" size="sm" asChild>
                                    <Link href={`/seller/site/pages/${page.id}`}>Chỉnh sửa</Link>
                                  </Button>
                                  <Button
                                    type="button"
                                    variant="outline"
                                    size="sm"
                                    disabled={isSuspended || isBusy}
                                    onClick={() => void handleTogglePublish(page)}
                                  >
                                    {isPub ? "Ẩn" : "Xuất bản"}
                                  </Button>
                                  <Button
                                    type="button"
                                    variant="ghost"
                                    size="sm"
                                    disabled={isSuspended || isBusy}
                                    onClick={() => setDeleteTarget(page)}
                                    className="text-destructive hover:text-destructive"
                                  >
                                    Xóa
                                  </Button>
                                </div>
                              </div>
                            }
                          />
                        );
                      })}
                    </div>
                  </>
                )}
              </IndexTable>
            )}
          </section>
        </>
      )}

      {/* Delete confirmation dialog */}
      <AlertDialog
        open={deleteTarget !== null}
        onOpenChange={(open) => {
          if (!open && !busyId) setDeleteTarget(null);
        }}
      >
        <AlertDialogContent>
          {deleteTarget ? (
            <>
              <AlertDialogHeader>
                <AlertDialogTitle>Xóa trang &quot;{deleteTarget.title}&quot;?</AlertDialogTitle>
                <AlertDialogDescription>
                  Trang nội dung và toàn bộ khối bên trong sẽ bị xóa vĩnh viễn khỏi website. Nếu chỉ
                  muốn tạm ngừng hiển thị, vui lòng chọn Ẩn trang.
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel disabled={Boolean(busyId)}>Hủy</AlertDialogCancel>
                <AlertDialogAction
                  disabled={Boolean(busyId)}
                  onClick={(e) => {
                    e.preventDefault();
                    void handleConfirmDelete();
                  }}
                >
                  {busyId ? "Đang xóa..." : "Xóa trang"}
                </AlertDialogAction>
              </AlertDialogFooter>
            </>
          ) : null}
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
