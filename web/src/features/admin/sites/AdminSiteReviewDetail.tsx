"use client";

import React, { useState } from "react";
import { useRouter } from "next/navigation";
import { AlertCircle } from "lucide-react";
import { toast } from "sonner";
import { PageHeader, StatusBadge } from "@/components/app";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Textarea } from "@/components/ui/textarea";
import type { CategoryInfo, Product } from "@/data/products";
import type { Voucher } from "@/data/vouchers";
import { api, ApiError } from "@/lib/api";
import { formatDateTimeVi } from "@/lib/format";
import type { GatewaySitePageBlock } from "@/lib/gateway-types";
import {
  siteReviewReasonText,
  siteReviewStatusMeta,
  siteReviewSubject,
  type SiteReview,
  type SiteReviewDecision,
} from "@/lib/site/review";
import type { SitePublicShopDTO } from "@/lib/site/types";
import { SiteShell } from "@/features/site";
import { SiteContentBlocks } from "@/features/site/SiteContentBlocks";
import type { SiteTemplateConfig, TemplatePageKey } from "@/features/site/templateTypes";
import { AdminConfirmActionDialog } from "@/features/admin/ops/AdminOpsPrimitives";
import { PreviewToolbar } from "@/features/seller/site/PreviewToolbar";
import { SitePreviewContent } from "@/features/seller/site/SitePreviewContent";
import { SitePreviewFrame, type DevicePreviewWidth } from "@/features/seller/site/SitePreviewFrame";

const MAX_REASON_LENGTH = 500;
const PREVIEW_PAGES: readonly TemplatePageKey[] = ["home", "catalog", "pdp", "cart", "info"];

export interface SiteReviewContent {
  /** Theme and layout to draw with; for a content page, those of the running site. */
  config: SiteTemplateConfig;
  page: { title: string; blocks: GatewaySitePageBlock[] } | null;
  metaTitle: string;
  metaDescription: string;
}

export interface AdminSiteReviewDetailProps {
  review: SiteReview;
  decisions: SiteReviewDecision[];
  pending: SiteReviewContent | null;
  live: SiteReviewContent | null;
  currentUserId: string;
  canDecide: boolean;
  siteSuspended: boolean;
  shop: SitePublicShopDTO;
  products: Product[];
  categories: CategoryInfo[];
  vouchers: Voucher[];
  hasFlashSale: boolean;
  platformOrigin: string;
}

/** Opens the preview on the page the first keyword was found in. */
function firstFlaggedPage(review: SiteReview): TemplatePageKey {
  const path = review.reasons.find((r) => r.field)?.field ?? "";
  const page = /^pages\.(\w+)/.exec(path)?.[1];
  return PREVIEW_PAGES.find((p) => p === page) ?? "home";
}

export function AdminSiteReviewDetail({
  review,
  decisions,
  pending,
  live,
  currentUserId,
  canDecide,
  siteSuspended,
  shop,
  products,
  categories,
  vouchers,
  hasFlashSale,
  platformOrigin,
}: AdminSiteReviewDetailProps) {
  const router = useRouter();
  const [device, setDevice] = useState<DevicePreviewWidth>("390");
  const [activePage, setActivePage] = useState<TemplatePageKey>(() => firstFlaggedPage(review));
  const [dialog, setDialog] = useState<"APPROVE" | "REJECT" | null>(null);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const status = siteReviewStatusMeta(review.status);
  const isPending = review.status === "PENDING";
  const isSubmitter = review.submitted_by === currentUserId;
  const alreadyDecided = decisions.some((d) => d.decided_by === currentUserId);
  const blockedNote = !canDecide
    ? "Tài khoản của bạn chỉ được xem yêu cầu duyệt."
    : siteSuspended
      ? "Website đang bị tạm khóa. Hãy mở khóa trước khi duyệt."
      : isSubmitter
        ? "Bạn là người gửi nên không thể tự duyệt yêu cầu này."
        : alreadyDecided
          ? "Bạn đã duyệt yêu cầu này. Cần thêm một người khác duyệt."
          : null;
  const lastApproval = review.approval_count + 1 >= review.required_approvals;

  const closeDialog = () => {
    setDialog(null);
    setError(null);
  };

  const decide = async (decision: "APPROVE" | "REJECT") => {
    if (decision === "REJECT" && !reason.trim()) {
      setError("Vui lòng nhập lý do từ chối.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await api<{ review: SiteReview }>(
        `/api/admin/site-publish-reviews/${encodeURIComponent(review.id)}/decide`,
        { method: "POST", body: { decision, reason: decision === "REJECT" ? reason.trim() : "" } }
      );
      toast(
        res.review.status === "APPROVED"
          ? "Đã duyệt. Nội dung đã hiển thị cho khách."
          : res.review.status === "REJECTED"
            ? "Đã từ chối và báo cho người bán."
            : `Đã ghi nhận lượt duyệt ${res.review.approval_count}/${res.review.required_approvals}.`
      );
      setDialog(null);
      router.refresh();
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : "Không thể xử lý yêu cầu. Vui lòng thử lại."
      );
    } finally {
      setBusy(false);
    }
  };

  const renderContent = (content: SiteReviewContent) =>
    content.page ? (
      <SiteShell
        config={content.config}
        shopName={shop.name}
        shopId={shop.id}
        platformOrigin={platformOrigin}
        previewMode
        hasFlashSale={hasFlashSale}
      >
        <SiteContentBlocks
          title={content.page.title}
          blocks={content.page.blocks}
          templateConfig={content.config}
        />
      </SiteShell>
    ) : (
      <SitePreviewContent
        config={content.config}
        page={activePage}
        shop={shop}
        products={products}
        categories={categories}
        vouchers={vouchers}
        platformOrigin={platformOrigin}
        hasFlashSale={hasFlashSale}
      />
    );

  const renderPane = (title: string, content: SiteReviewContent | null, empty: string) => (
    <section aria-label={title} className="min-w-0 space-y-3">
      <h2 className="text-sm font-semibold text-foreground">{title}</h2>
      {content ? (
        <>
          <SitePreviewFrame
            device={device}
            title={title}
            hostLabel={review.subdomain}
            showChromeBar
            resetScrollKey={`${activePage}:${device}`}
            viewportHeight={640}
          >
            {renderContent(content)}
          </SitePreviewFrame>
          <dl className="space-y-1 text-sm break-words">
            <div>
              <dt className="inline text-muted-foreground">Tiêu đề tìm kiếm: </dt>
              <dd className="inline text-foreground">{content.metaTitle || "Chưa đặt"}</dd>
            </div>
            <div>
              <dt className="inline text-muted-foreground">Mô tả tìm kiếm: </dt>
              <dd className="inline text-foreground">{content.metaDescription || "Chưa đặt"}</dd>
            </div>
          </dl>
        </>
      ) : (
        <p className="rounded-xl border border-dashed border-border px-4 py-10 text-center text-sm text-muted-foreground">
          {empty}
        </p>
      )}
    </section>
  );

  return (
    <div className="space-y-5">
      <PageHeader
        title={shop.name}
        backHref="/admin/sites/reviews"
        badges={<StatusBadge tone={status.tone}>{status.label}</StatusBadge>}
        subtitle={`${siteReviewSubject(review)}${
          review.created_at ? ` · gửi lúc ${formatDateTimeVi(review.created_at)}` : ""
        }`}
      />

      <Card className="gap-4 px-4 py-4 md:px-5">
        <div className="grid gap-4 md:grid-cols-2">
          <div className="min-w-0 space-y-1.5">
            <h2 className="text-sm font-semibold text-foreground">Lý do cần duyệt</h2>
            <ul className="list-disc space-y-1 pl-4 text-sm break-words text-foreground">
              {review.reasons.map((r, i) => (
                <li key={i}>{siteReviewReasonText(r)}</li>
              ))}
            </ul>
            {review.note ? (
              <p className="text-sm break-words text-muted-foreground">
                Ghi chú của người bán: {review.note}
              </p>
            ) : null}
          </div>
          <div className="min-w-0 space-y-1.5">
            <h2 className="text-sm font-semibold text-foreground">
              Lượt duyệt{" "}
              <span className="tabular-nums">
                {review.approval_count}/{review.required_approvals}
              </span>
            </h2>
            {decisions.length === 0 ? (
              <p className="text-sm text-muted-foreground">Chưa có ai xử lý.</p>
            ) : (
              <ul className="space-y-1 text-sm break-words text-foreground">
                {decisions.map((d, i) => (
                  <li key={`${d.decided_by}-${i}`}>
                    {d.decided_by === currentUserId ? "Bạn" : `Người duyệt ${i + 1}`}{" "}
                    {d.decision === "APPROVE" ? "đã duyệt" : "đã từ chối"}
                    {d.created_at ? ` lúc ${formatDateTimeVi(d.created_at)}` : ""}
                    {d.reason ? `: ${d.reason}` : ""}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>

        {isPending ? (
          <div className="space-y-2 border-t border-border pt-4">
            {blockedNote ? <p className="text-sm text-muted-foreground">{blockedNote}</p> : null}
            {canDecide && !isSubmitter ? (
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  disabled={siteSuspended || alreadyDecided}
                  onClick={() => setDialog("APPROVE")}
                  className="min-h-10 md:min-h-9"
                >
                  Duyệt
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setDialog("REJECT")}
                  className="min-h-10 md:min-h-9"
                >
                  Từ chối
                </Button>
              </div>
            ) : null}
          </div>
        ) : null}
      </Card>

      <Card className="gap-0 overflow-hidden py-0">
        {review.kind !== "PAGE" ? (
          <PreviewToolbar
            activePage={activePage}
            onPageChange={setActivePage}
            device={device}
            onDeviceChange={setDevice}
          />
        ) : null}
        <div className="grid gap-6 p-4 lg:grid-cols-2">
          {renderPane(
            isPending ? "Bản chờ duyệt" : "Bản đã gửi duyệt",
            pending,
            "Không đọc được nội dung đã gửi."
          )}
          {renderPane("Khách đang thấy", live, "Khách chưa thấy nội dung nào.")}
        </div>
      </Card>

      <AdminConfirmActionDialog
        open={dialog === "APPROVE"}
        title="Duyệt nội dung này?"
        description={
          lastApproval
            ? "Nội dung sẽ hiển thị cho khách ngay sau khi duyệt."
            : "Lượt duyệt của bạn được ghi nhận. Nội dung hiển thị khi có đủ người duyệt."
        }
        confirmLabel="Duyệt"
        confirmVariant="default"
        busy={busy}
        onConfirm={() => void decide("APPROVE")}
        onCancel={closeDialog}
      >
        {error ? <DialogError message={error} /> : null}
      </AdminConfirmActionDialog>

      <AdminConfirmActionDialog
        open={dialog === "REJECT"}
        title="Từ chối nội dung này?"
        description="Người bán nhận được lý do và có thể sửa rồi gửi lại."
        confirmLabel="Từ chối"
        busy={busy}
        onConfirm={() => void decide("REJECT")}
        onCancel={closeDialog}
      >
        <div className="space-y-2">
          <label htmlFor="reject-reason" className="block text-sm font-medium text-foreground">
            Lý do từ chối
          </label>
          <Textarea
            id="reject-reason"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            maxLength={MAX_REASON_LENGTH}
            rows={4}
            aria-required="true"
          />
          {error ? <DialogError message={error} /> : null}
        </div>
      </AdminConfirmActionDialog>
    </div>
  );
}

function DialogError({ message }: { message: string }) {
  return (
    <Alert variant="destructive">
      <AlertCircle className="size-4" aria-hidden="true" />
      <AlertDescription>{message}</AlertDescription>
    </Alert>
  );
}
