"use client";

import React, { useState } from "react";
import { Clock, XCircle } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { api, ApiError } from "@/lib/api";
import { formatDateTimeVi } from "@/lib/format";
import { siteReviewReasonText, type SiteReview } from "@/lib/site/review";

/** Tells the seller that submitted content is waiting or was refused, and what visitors see meanwhile. */
export function SiteReviewNotice({
  review,
  liveText,
  onWithdrawn,
  onError,
}: {
  review: SiteReview | null | undefined;
  /** What visitors see while the request waits. */
  liveText: string;
  onWithdrawn: () => void;
  onError: (message: string) => void;
}) {
  const [withdrawing, setWithdrawing] = useState(false);

  if (review?.status === "REJECTED") {
    return (
      <Alert variant="destructive">
        <XCircle className="size-4" aria-hidden="true" />
        <AlertTitle>Nội dung gửi duyệt đã bị từ chối</AlertTitle>
        <AlertDescription>
          <p>Lý do: {review.closed_reason}</p>
          <p>{liveText} Bạn hãy sửa bản nháp rồi chọn Xuất bản để gửi duyệt lại.</p>
        </AlertDescription>
      </Alert>
    );
  }
  if (review?.status !== "PENDING") return null;

  const withdraw = async () => {
    setWithdrawing(true);
    try {
      await api(`/api/seller/site/publish-reviews/${encodeURIComponent(review.id)}/cancel`, {
        method: "POST",
      });
      onWithdrawn();
    } catch (err) {
      onError(
        err instanceof ApiError ? err.message : "Không thể rút yêu cầu duyệt. Vui lòng thử lại."
      );
    } finally {
      setWithdrawing(false);
    }
  };

  return (
    <Alert>
      <Clock className="size-4" aria-hidden="true" />
      <AlertTitle>
        Đang chờ duyệt{review.created_at ? `, gửi lúc ${formatDateTimeVi(review.created_at)}` : ""}
      </AlertTitle>
      <AlertDescription>
        <p>{liveText}</p>
        <ul className="list-disc pl-4">
          {review.reasons.map((reason, i) => (
            <li key={i}>{siteReviewReasonText(reason)}</li>
          ))}
        </ul>
        <p>Thay đổi sau khi gửi chưa nằm trong yêu cầu này. Xuất bản lại để gửi bản mới nhất.</p>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={withdrawing}
          onClick={() => void withdraw()}
          className="mt-1 min-h-10 md:min-h-8"
        >
          {withdrawing ? "Đang rút..." : "Rút yêu cầu"}
        </Button>
      </AlertDescription>
    </Alert>
  );
}
