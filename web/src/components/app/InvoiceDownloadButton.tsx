"use client";

import * as React from "react";
import { Download } from "lucide-react";
import { Button } from "@/components/ui/button";
import { apiBlob, getErrorMessage, saveBlob } from "@/lib/api";

interface InvoiceDownloadButtonProps extends Pick<
  React.ComponentProps<typeof Button>,
  "variant" | "className"
> {
  /** BFF route that returns the PDF, e.g. `/api/orders/{id}/invoice`. */
  endpoint: string;
  orderCode: string;
  onError: (message: string) => void;
}

export function InvoiceDownloadButton({
  endpoint,
  orderCode,
  onError,
  variant = "outline",
  className,
}: InvoiceDownloadButtonProps) {
  const [busy, setBusy] = React.useState(false);

  const download = async () => {
    setBusy(true);
    try {
      saveBlob(await apiBlob(endpoint), `hoa-don-${orderCode}.pdf`);
    } catch (err) {
      onError(getErrorMessage(err, "Không thể tải hóa đơn. Vui lòng thử lại."));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Button
      type="button"
      variant={variant}
      size="sm"
      className={className}
      disabled={busy}
      onClick={() => void download()}
    >
      <Download className="size-3.5" aria-hidden="true" />
      <span>{busy ? "Đang tải..." : "Tải hóa đơn"}</span>
    </Button>
  );
}
