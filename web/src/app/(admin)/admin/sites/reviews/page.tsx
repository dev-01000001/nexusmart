import React from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { ShieldCheck } from "lucide-react";
import { EmptyState, ErrorState, IndexTable, PageHeader, StatusBadge } from "@/components/app";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatDateTimeVi } from "@/lib/format";
import {
  siteReviewReasonText,
  siteReviewStatusMeta,
  siteReviewSubject,
  type SiteReview,
  type SiteReviewStatus,
} from "@/lib/site/review";
import { AdminSitesTabs } from "@/features/admin/sites/AdminSitesTabs";
import { guardAdminSitesPage } from "@/features/admin/sites/AdminSitesGuard";
import {
  loadPendingSiteReviewCount,
  loadSiteReviews,
  SITE_REVIEWS_PAGE_SIZE,
} from "@/features/admin/sites/adminSiteReviewsServer";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Duyệt nội dung website",
};

const BASE = "/admin/sites/reviews";

const FILTERS: Array<{ key: SiteReviewStatus | "ALL"; label: string }> = [
  { key: "PENDING", label: "Chờ duyệt" },
  { key: "APPROVED", label: "Đã duyệt" },
  { key: "REJECTED", label: "Đã từ chối" },
  { key: "ALL", label: "Tất cả" },
];

function hrefFor(status: string, page = 1): string {
  const q = new URLSearchParams();
  if (status !== "PENDING") q.set("status", status);
  if (page > 1) q.set("page", String(page));
  const s = q.toString();
  return s ? `${BASE}?${s}` : BASE;
}

function shopLabel(review: SiteReview): string {
  return review.shop_name || review.subdomain || "Cửa hàng";
}

function ReasonList({ review }: { review: SiteReview }) {
  return (
    <ul className="space-y-0.5 text-sm break-words text-muted-foreground">
      {review.reasons.slice(0, 2).map((reason, i) => (
        <li key={i}>{siteReviewReasonText(reason)}</li>
      ))}
      {review.reasons.length > 2 ? <li>và {review.reasons.length - 2} lý do khác</li> : null}
    </ul>
  );
}

function ReviewStatus({ review }: { review: SiteReview }) {
  const meta = siteReviewStatusMeta(review.status);
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <StatusBadge tone={meta.tone}>{meta.label}</StatusBadge>
      {review.status === "PENDING" && review.required_approvals > 1 ? (
        <span className="text-xs text-muted-foreground tabular-nums">
          {review.approval_count}/{review.required_approvals} lượt duyệt
        </span>
      ) : null}
    </div>
  );
}

export default async function AdminSiteReviewsPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string | string[]; page?: string | string[] }>;
}) {
  const guard = await guardAdminSitesPage("Duyệt nội dung website", BASE);
  if (guard.denied) return guard.denied;

  const sp = await searchParams;
  const status = FILTERS.find((f) => f.key === sp.status)?.key ?? "PENDING";
  const page = Math.min(Math.max(Math.trunc(Number(sp.page)) || 1, 1), 10_000);
  const [res, pendingCount] = await Promise.all([
    loadSiteReviews(status, page),
    loadPendingSiteReviewCount(guard.session.user.role),
  ]);
  const totalPages = Math.max(1, Math.ceil((res.data?.total ?? 0) / SITE_REVIEWS_PAGE_SIZE));

  return (
    <div className="space-y-5">
      <PageHeader
        title="Duyệt nội dung website"
        subtitle="Nội dung chỉ hiển thị cho khách sau khi được duyệt."
      />
      <AdminSitesTabs active="reviews" pendingCount={pendingCount} />
      {res.error !== null ? (
        <ErrorState
          title="Không thể tải danh sách yêu cầu duyệt"
          description={res.error}
          retryHref={hrefFor(status, page)}
        />
      ) : (
        <IndexTable
          tabs={FILTERS.map((f) => ({
            key: f.key,
            label: f.label,
            href: hrefFor(f.key),
            count: f.key === "PENDING" ? pendingCount : undefined,
          }))}
          activeTab={status}
          footer={
            totalPages > 1 ? (
              <>
                <span className="tabular-nums">
                  Trang {page} / {totalPages} ({res.data.total} yêu cầu)
                </span>
                <div className="flex items-center gap-1.5">
                  {page > 1 ? (
                    <Button variant="outline" size="sm" className="min-h-10 md:min-h-8" asChild>
                      <Link href={hrefFor(status, page - 1)}>Trang trước</Link>
                    </Button>
                  ) : null}
                  {page < totalPages ? (
                    <Button variant="outline" size="sm" className="min-h-10 md:min-h-8" asChild>
                      <Link href={hrefFor(status, page + 1)}>Trang sau</Link>
                    </Button>
                  ) : null}
                </div>
              </>
            ) : undefined
          }
        >
          {res.data.reviews.length === 0 ? (
            <EmptyState
              icon={ShieldCheck}
              title={status === "PENDING" ? "Không có yêu cầu chờ duyệt" : "Chưa có yêu cầu nào"}
              description="Yêu cầu xuất hiện ở đây khi người bán xuất bản nội dung cần duyệt."
            />
          ) : (
            <>
              <div className="hidden md:block">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Cửa hàng</TableHead>
                      <TableHead>Nội dung</TableHead>
                      <TableHead>Lý do cần duyệt</TableHead>
                      <TableHead>Gửi lúc</TableHead>
                      <TableHead>Trạng thái</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {res.data.reviews.map((review) => (
                      <TableRow key={review.id}>
                        <TableCell className="align-top">
                          <Link
                            href={`${BASE}/${review.id}`}
                            className="font-medium text-foreground underline-offset-4 hover:underline"
                          >
                            {shopLabel(review)}
                          </Link>
                          {review.subdomain ? (
                            <p className="text-xs text-muted-foreground">{review.subdomain}</p>
                          ) : null}
                        </TableCell>
                        <TableCell className="align-top whitespace-normal">
                          {siteReviewSubject(review)}
                        </TableCell>
                        <TableCell className="max-w-sm align-top whitespace-normal">
                          <ReasonList review={review} />
                        </TableCell>
                        <TableCell className="align-top tabular-nums">
                          {review.created_at ? formatDateTimeVi(review.created_at) : ""}
                        </TableCell>
                        <TableCell className="align-top">
                          <ReviewStatus review={review} />
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
              <ul className="divide-y divide-border md:hidden">
                {res.data.reviews.map((review) => (
                  <li key={review.id}>
                    <Link href={`${BASE}/${review.id}`} className="block space-y-1.5 px-4 py-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-medium text-foreground">{shopLabel(review)}</span>
                        <ReviewStatus review={review} />
                      </div>
                      <p className="text-sm text-foreground">{siteReviewSubject(review)}</p>
                      <ReasonList review={review} />
                      <p className="text-xs text-muted-foreground tabular-nums">
                        {review.created_at ? formatDateTimeVi(review.created_at) : ""}
                      </p>
                    </Link>
                  </li>
                ))}
              </ul>
            </>
          )}
        </IndexTable>
      )}
    </div>
  );
}
