"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { Money } from "@/components/app";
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
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { resolveRefundBankName } from "@/features/account/refundBankAccountView";
import { resolveStableReferenceKey, type StableReferenceCache } from "@/features/checkout/helpers";
import { useVisibleRefresh } from "@/hooks/use-visible-refresh";
import { api, getErrorMessage } from "@/lib/api";
import { formatDateTimeVi, formatVnd } from "@/lib/format";
import type {
  GatewayRefund,
  GatewaySellerDirectPayment,
  GatewaySellerDirectPaymentResponse,
} from "@/lib/gateway-types";
import type { GwSellerOrder } from "./sellerApiTypes";
import { useSellerContext } from "./SellerShell";

/**
 * VietQR money that went straight to the shop's bank account: the shop confirms it arrived, and
 * pays any refund back itself. Renders nothing for orders paid through the platform.
 */
export function SellerDirectPaymentCard({
  order,
  onConfirmed,
}: {
  order: Pick<GwSellerOrder, "id" | "status" | "payment_status" | "payment_method">;
  onConfirmed: () => Promise<void>;
}) {
  const { showToast } = useSellerContext();
  const isVietQr = (order.payment_method ?? "").toUpperCase() === "VIETQR";
  const [payment, setPayment] = useState<GatewaySellerDirectPayment | null>(null);
  const [refunds, setRefunds] = useState<GatewayRefund[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const seqRef = useRef(0);
  const orderUrl = `/api/seller/orders/${encodeURIComponent(order.id)}/direct-payment`;

  const load = useCallback(async () => {
    const seq = ++seqRef.current;
    try {
      const res = await api<GatewaySellerDirectPaymentResponse>(orderUrl);
      if (seq !== seqRef.current) return;
      setPayment(res.payment);
      setRefunds(res.refunds ?? []);
      setLoadError(null);
    } catch (err) {
      if (seq !== seqRef.current) return;
      setLoadError(getErrorMessage(err, "Không thể tải thông tin chuyển khoản. Vui lòng thử lại."));
    }
  }, [orderUrl]);

  useEffect(() => {
    if (isVietQr) void load();
  }, [isVietQr, load, order.status, order.payment_status]);
  useVisibleRefresh(() => void load(), isVietQr && !busy);

  if (!isVietQr) return null;
  if (loadError) {
    return (
      <Card>
        <CardContent className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-destructive" role="alert">
            {loadError}
          </p>
          <Button type="button" variant="outline" size="sm" onClick={() => void load()}>
            Thử lại
          </Button>
        </CardContent>
      </Card>
    );
  }

  const awaitingTransfer = payment?.status.toUpperCase() === "PENDING";
  const pendingRefunds = refunds.filter((r) => r.status.toUpperCase() === "PENDING");

  const handleConfirm = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await api(`${orderUrl}/confirm`, { method: "POST" });
      showToast("Đã xác nhận nhận tiền.");
      await Promise.all([load(), onConfirmed()]);
    } catch (err) {
      showToast(getErrorMessage(err, "Không thể xác nhận nhận tiền. Vui lòng thử lại."));
      void load();
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      {payment && awaitingTransfer ? (
        <Card aria-label="Chờ xác nhận chuyển khoản">
          <CardHeader>
            <CardTitle>Chờ xác nhận chuyển khoản</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <p className="text-sm text-muted-foreground">
              Khách chuyển khoản thẳng vào tài khoản ngân hàng của cửa hàng. Vui lòng kiểm tra ứng
              dụng ngân hàng, đúng số tiền và nội dung thì bấm Đã nhận tiền.
            </p>
            <dl className="grid grid-cols-1 gap-3 text-sm sm:grid-cols-3">
              <div>
                <dt className="text-muted-foreground">Số tiền</dt>
                <dd>
                  <Money vnd={payment.amount_vnd} />
                </dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Nội dung chuyển khoản</dt>
                <dd className="font-medium break-all text-foreground tabular-nums">
                  {payment.transfer_code}
                </dd>
              </div>
              {payment.expires_at ? (
                <div>
                  <dt className="text-muted-foreground">Hạn xác nhận</dt>
                  <dd className="font-medium text-foreground tabular-nums">
                    {formatDateTimeVi(payment.expires_at)}
                  </dd>
                </div>
              ) : null}
            </dl>
            <div className="flex flex-wrap items-center gap-3">
              <Button type="button" size="sm" disabled={busy} onClick={() => setConfirmOpen(true)}>
                {busy ? "Đang xác nhận..." : "Đã nhận tiền"}
              </Button>
              <p className="text-xs text-muted-foreground">
                Quá hạn mà chưa xác nhận, đơn hàng sẽ tự động hủy.
              </p>
            </div>
          </CardContent>
        </Card>
      ) : null}

      {pendingRefunds.map((refund) => (
        <DirectRefundCard
          key={refund.refund_id}
          refund={refund}
          onSettled={async () => {
            showToast(`Đã ghi nhận hoàn ${formatVnd(refund.amount_vnd)} cho khách.`);
            await Promise.all([load(), onConfirmed()]);
          }}
        />
      ))}

      <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              Xác nhận đã nhận {formatVnd(payment?.amount_vnd ?? 0)}?
            </AlertDialogTitle>
            <AlertDialogDescription>
              Đơn hàng sẽ chuyển sang đã thanh toán và không thể hoàn tác. Chỉ xác nhận khi tiền đã
              về tài khoản ngân hàng của cửa hàng.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Để sau</AlertDialogCancel>
            <AlertDialogAction onClick={() => void handleConfirm()}>Đã nhận tiền</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

function DirectRefundCard({
  refund,
  onSettled,
}: {
  refund: GatewayRefund;
  onSettled: () => Promise<void>;
}) {
  const [reference, setReference] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const keyCacheRef = useRef<StableReferenceCache | null>(null);
  const accountNumber = (refund.bank_account_number ?? "").trim();
  const refId = `direct-refund-ref-${refund.refund_id}`;
  const noteId = `direct-refund-note-${refund.refund_id}`;

  const handleSettle = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const body = { provider_refund_id: reference.trim(), note: note.trim() };
    if (body.provider_refund_id.length < 2) {
      setError("Vui lòng nhập mã giao dịch chuyển khoản hoàn tiền.");
      return;
    }
    if (!accountNumber && !body.note) {
      setError("Khách chưa gửi tài khoản. Vui lòng ghi rõ đã hoàn tiền bằng cách nào.");
      return;
    }
    setError(null);
    setBusy(true);
    try {
      const { key, cache } = resolveStableReferenceKey({
        prefix: "shop-settle",
        fingerprint: JSON.stringify([refund.refund_id, body]),
        cache: keyCacheRef.current,
      });
      keyCacheRef.current = cache;
      await api(`/api/seller/refunds/${encodeURIComponent(refund.refund_id)}/settle`, {
        method: "POST",
        headers: { "Idempotency-Key": key },
        body,
      });
      await onSettled();
    } catch (err) {
      setError(getErrorMessage(err, "Không thể ghi nhận hoàn tiền. Vui lòng thử lại."));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card aria-label="Cần hoàn tiền cho khách">
      <CardHeader>
        <CardTitle>Cần hoàn {formatVnd(refund.amount_vnd)} cho khách</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <p className="text-sm text-muted-foreground">
          Tiền đơn hàng đã về thẳng tài khoản cửa hàng nên cửa hàng tự chuyển khoản hoàn cho khách.
        </p>
        <div className="text-sm">
          <p className="text-muted-foreground">Tài khoản nhận hoàn tiền</p>
          {accountNumber ? (
            <p className="font-medium text-foreground tabular-nums">
              {[
                resolveRefundBankName(refund.bank_code),
                accountNumber,
                (refund.bank_account_name ?? "").trim(),
              ]
                .filter(Boolean)
                .join(" · ")}
            </p>
          ) : (
            <p className="font-medium text-foreground">
              Khách chưa gửi tài khoản. Vui lòng nhắn tin cho khách để lấy thông tin.
            </p>
          )}
        </div>
        <form onSubmit={(e) => void handleSettle(e)} className="space-y-4" noValidate>
          <Field>
            <FieldLabel htmlFor={refId}>Mã giao dịch chuyển khoản</FieldLabel>
            <Input
              id={refId}
              value={reference}
              maxLength={120}
              disabled={busy}
              onChange={(e) => setReference(e.target.value)}
              placeholder="Mã giao dịch trên ứng dụng ngân hàng"
            />
          </Field>
          {accountNumber ? null : (
            <Field>
              <FieldLabel htmlFor={noteId}>Đã hoàn tiền bằng cách nào</FieldLabel>
              <Input
                id={noteId}
                value={note}
                maxLength={500}
                disabled={busy}
                onChange={(e) => setNote(e.target.value)}
                placeholder="Ví dụ: chuyển vào tài khoản khách gửi qua tin nhắn"
              />
            </Field>
          )}
          {error ? <FieldError role="alert">{error}</FieldError> : null}
          <Button type="submit" size="sm" disabled={busy}>
            {busy ? "Đang ghi nhận..." : "Đã hoàn tiền"}
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}
