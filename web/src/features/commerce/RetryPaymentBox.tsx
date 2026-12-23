"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertCircle, CheckCircle2, Clock, ExternalLink, Loader2, RefreshCw } from "lucide-react";
import type { Order } from "@/data/orders";
import type {
  GatewayOrder,
  GatewayPayment,
  GatewayPaymentMethod,
  GatewayPaymentMethodConfig,
  GatewayPaymentMethodsResponse,
  GatewayPaymentResponse,
  GatewayRetryPaymentResponse,
} from "@/lib/gateway-types";
import { ApiError, api, getErrorMessage } from "@/lib/api";
import { GATEWAY_PAYMENT_METHOD_LABELS, formatVnd } from "@/lib/format";
import { validateSafePayUrl } from "@/lib/payment-url";
import { ErrorState } from "@/components/app/ErrorState";
import { StatusBadge } from "@/components/app/StatusBadge";
import type { StatusTone } from "@/components/app/statusTone";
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
import { Separator } from "@/components/ui/separator";
import { VietQrPreview } from "./VietQrPreview";
import { startPaymentSseLifecycle } from "./paymentSseLifecycle";
import { SiteLoadingSkeleton } from "./ui/SiteLoadingSkeleton";
import { formatCountdown, getPaymentStatusView } from "@/features/checkout/messages";
import {
  type StableReferenceCache,
  isPaymentDeadlinePassed,
  isSyntheticPayment,
  isTerminalPaymentStatus,
  resolveRetryPaymentBoxViewState,
  resolveStableReferenceKey,
  shouldApplyPaymentFetchResult,
} from "@/features/checkout/helpers";
import type { GwPayment } from "./types";

export interface RetryPaymentBoxProps {
  paymentId?: string;
  order?: Order & { paymentId?: string; hasFlashSaleItem?: boolean };
  /** Fallback real order ID (e.g. `?order=`) when payment allocations use synthetic IDs. */
  fallbackOrderId?: string;
  /** Human-readable order code (e.g. `NM-...`) for synthetic payment context banner. */
  fallbackOrderCode?: string;
  /** True when any order covered by this payment contains a Flash Sale item (blocks COD switch). */
  hasFlashSaleItem?: boolean;
  /** Hide COD switch option (e.g. synthetic payments such as address surcharge / top-up). */
  disableCodSwitch?: boolean;
  onPaid?: () => void;
  /** Optional callback invoked whenever a fresh payment snapshot is fetched. */
  onPaymentChange?: (payment: GatewayPayment) => void;
  /** Optional server-fetched payment snapshot used by the dedicated waiting page. */
  initialPayment?: GatewayPayment | GwPayment | null;
  /** Optional callback invoked when retry generates a replacement payment ID. */
  onPaymentReplaced?: (nextPayment: GatewayPayment) => void;
  /** Backwards-compatible callback alias when retry generates a replacement payment. */
  onCompleted?: (nextPayment?: GatewayPayment) => void;
  /** Optional callback invoked when retry switches the order group to COD. */
  onSwitchedToCod?: (orders: GatewayOrder[]) => void;
  /** Optional close callback when displayed inline. */
  onCancel?: () => void;
  /** Hide shortcut link to `/checkout/pending/[paymentId]` when already on the waiting page. */
  hideWaitingPageLink?: boolean;
}

const POLL_INTERVAL_MS = 3500;
const SSE_FALLBACK_POLL_MS = 2500;
const METHOD_ORDER: readonly GatewayPaymentMethod[] = ["VIETQR", "ZALOPAY", "COD"];

function mapPaymentTone(tone: "pos" | "warn" | "neg" | "neutral"): StatusTone {
  if (tone === "pos") return "success";
  if (tone === "warn") return "warning";
  if (tone === "neg") return "critical";
  return "neutral";
}

function getMethodHeading(method: string): string {
  const key = method.trim().toUpperCase() as GatewayPaymentMethod;
  return GATEWAY_PAYMENT_METHOD_LABELS[key] ?? "Thanh toán trực tuyến";
}

function normalizeGatewayPayment(
  raw: GatewayPayment | GwPayment | null | undefined
): GatewayPayment | null {
  if (!raw?.payment_id) return null;
  return {
    payment_id: raw.payment_id,
    order_group_id: raw.order_group_id ?? "",
    order_id: raw.order_id ?? "",
    user_id: raw.user_id ?? "",
    amount_vnd: raw.amount_vnd ?? 0,
    method: raw.method ?? "VIETQR",
    status: raw.status ?? "PENDING",
    qr_url: raw.qr_url ?? "",
    qr_code: raw.qr_code ?? "",
    pay_url: raw.pay_url,
    provider: raw.provider ?? "",
    provider_ref: raw.provider_ref ?? "",
    shop_allocations: raw.shop_allocations ?? [],
    awaiting_topup:
      raw.awaiting_topup && raw.awaiting_topup.topup_payment_id
        ? {
            topup_payment_id: raw.awaiting_topup.topup_payment_id,
            received_vnd: Number(raw.awaiting_topup.received_vnd) || 0,
            shortfall_vnd: Number(raw.awaiting_topup.shortfall_vnd) || 0,
          }
        : undefined,
    expires_at: raw.expires_at,
    created_at: raw.created_at,
    updated_at: raw.updated_at,
  };
}

export function RetryPaymentBox({
  paymentId,
  order,
  fallbackOrderId,
  fallbackOrderCode,
  hasFlashSaleItem = false,
  disableCodSwitch = false,
  onPaid,
  onPaymentChange,
  initialPayment,
  onPaymentReplaced,
  onCompleted,
  onSwitchedToCod,
  onCancel,
  hideWaitingPageLink = false,
}: RetryPaymentBoxProps) {
  const router = useRouter();
  const normalizedInitial = useMemo(
    () => normalizeGatewayPayment(initialPayment),
    [initialPayment]
  );
  const resolvedInitialId = (
    normalizedInitial?.payment_id ||
    paymentId ||
    order?.paymentId ||
    ""
  ).trim();

  const [activePaymentId, setActivePaymentId] = useState<string>(resolvedInitialId);
  const [payment, setPayment] = useState<GatewayPayment | null>(normalizedInitial);
  const [loading, setLoading] = useState<boolean>(!normalizedInitial && Boolean(resolvedInitialId));
  const [loadError, setLoadError] = useState<string | null>(null);
  const [retryingMethod, setRetryingMethod] = useState<GatewayPaymentMethod | null>(null);
  const [codConfirmOpen, setCodConfirmOpen] = useState<boolean>(false);
  const [retryFeedback, setRetryFeedback] = useState<{
    tone: "error" | "info" | "success";
    message: string;
    code?: string;
  } | null>(null);
  const [checkingStatus, setCheckingStatus] = useState<boolean>(false);
  const [sseDisconnected, setSseDisconnected] = useState<boolean>(false);
  const [nowMs, setNowMs] = useState<number | null>(null);
  const [enabledMethods, setEnabledMethods] = useState<GatewayPaymentMethodConfig[]>([]);

  const activePaymentIdRef = useRef<string>(resolvedInitialId);
  const fetchSeqRef = useRef<number>(0);
  const retryingRef = useRef<boolean>(false);
  const paidNotifiedRef = useRef<boolean>(
    (normalizedInitial?.status ?? "").toUpperCase() === "SUCCEEDED"
  );
  const retryIdempotencyCacheRef = useRef<StableReferenceCache | null>(null);
  const onPaidRef = useRef(onPaid);
  onPaidRef.current = onPaid;
  const onPaymentChangeRef = useRef(onPaymentChange);
  onPaymentChangeRef.current = onPaymentChange;

  useEffect(() => {
    const nextId = (normalizedInitial?.payment_id || paymentId || order?.paymentId || "").trim();
    if (normalizedInitial) {
      activePaymentIdRef.current = nextId;
      fetchSeqRef.current += 1;
      setActivePaymentId(nextId);
      setPayment(normalizedInitial);
      setLoading(false);
      setLoadError(null);
      paidNotifiedRef.current = normalizedInitial.status.toUpperCase() === "SUCCEEDED";
      return;
    }
    if (nextId === activePaymentIdRef.current) return;
    activePaymentIdRef.current = nextId;
    fetchSeqRef.current += 1;
    setActivePaymentId(nextId);
  }, [paymentId, order?.paymentId, normalizedInitial]);

  // Fetch active payment methods so buyer only sees enabled methods when switching/retrying
  useEffect(() => {
    let active = true;
    api<GatewayPaymentMethodsResponse>("/api/payment-methods", { retryOn401: false })
      .then((res) => {
        if (active && Array.isArray(res?.methods)) {
          setEnabledMethods(res.methods.filter((m) => m.enabled));
        }
      })
      .catch(() => {
        // Non-blocking: retry still works with current method even if config fetch fails transiently
      });
    return () => {
      active = false;
    };
  }, []);

  const applyPaymentUpdate = useCallback((next: GatewayPayment) => {
    setPayment(next);
    setLoadError(null);
    onPaymentChangeRef.current?.(next);
    if (next.status.toUpperCase() === "SUCCEEDED" && !paidNotifiedRef.current) {
      paidNotifiedRef.current = true;
      onPaidRef.current?.();
    }
  }, []);

  const fetchPayment = useCallback(
    async (targetId: string, silent = false) => {
      if (!targetId) return;
      const reqSeq = ++fetchSeqRef.current;
      if (!silent) {
        setLoading(true);
        setLoadError(null);
      }
      try {
        const res = await api<GatewayPaymentResponse>(
          `/api/payments/${encodeURIComponent(targetId)}`
        );
        if (
          !shouldApplyPaymentFetchResult({
            targetId,
            activePaymentId: activePaymentIdRef.current,
            requestSeq: reqSeq,
            latestSeq: fetchSeqRef.current,
          })
        ) {
          return;
        }
        if (res?.payment) {
          applyPaymentUpdate(res.payment);
        } else if (!silent) {
          setLoadError("Không tìm thấy thông tin giao dịch thanh toán.");
        }
      } catch (err) {
        if (
          !shouldApplyPaymentFetchResult({
            targetId,
            activePaymentId: activePaymentIdRef.current,
            requestSeq: reqSeq,
            latestSeq: fetchSeqRef.current,
          })
        ) {
          return;
        }
        if (!silent) {
          setLoadError(
            getErrorMessage(
              err,
              "Không thể tải thông tin thanh toán lúc này. Vui lòng thử lại sau."
            )
          );
        }
      } finally {
        if (
          !silent &&
          shouldApplyPaymentFetchResult({
            targetId,
            activePaymentId: activePaymentIdRef.current,
            requestSeq: reqSeq,
            latestSeq: fetchSeqRef.current,
          })
        ) {
          setLoading(false);
        }
      }
    },
    [applyPaymentUpdate]
  );

  // Initial load when no SSR snapshot is provided
  useEffect(() => {
    if (!activePaymentId) {
      setLoading(false);
      return;
    }
    if (normalizedInitial && normalizedInitial.payment_id === activePaymentId) {
      return;
    }
    void fetchPayment(activePaymentId, false);
  }, [activePaymentId, fetchPayment, normalizedInitial]);

  const normalizedStatus = (payment?.status ?? "").toUpperCase();
  const normalizedMethod = (payment?.method ?? "VIETQR").toUpperCase();
  const isZaloPay = normalizedMethod === "ZALOPAY";
  const isPending = normalizedStatus === "PENDING";
  const hasActiveAwaitingTopup =
    isPending &&
    !Boolean(disableCodSwitch || isSyntheticPayment(payment)) &&
    Boolean(
      payment?.awaiting_topup?.topup_payment_id && (payment.awaiting_topup.shortfall_vnd ?? 0) > 0
    );
  const tracksExpiry = (isPending || normalizedStatus === "FAILED") && !hasActiveAwaitingTopup;

  // Countdown tick while PENDING or FAILED (so expired FAILED payments cannot be retried)
  useEffect(() => {
    if (!tracksExpiry || !payment?.expires_at) return;
    setNowMs(Date.now());
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => window.clearInterval(timer);
  }, [tracksExpiry, payment?.expires_at]);

  // Live SSE subscription while PENDING via explicit BFF route.
  // Never rotates refresh tokens proactively on SSE errors (navigation/pagehide/disconnect);
  // repeated disconnects probe via regular api() GET so refresh only runs on a real HTTP 401.
  useEffect(() => {
    if (!isPending || !activePaymentId) return;
    if (typeof window === "undefined" || typeof EventSource === "undefined") {
      setSseDisconnected(true);
      return;
    }

    let closed = false;
    let lifecycle: { dispose: () => void; markTerminal: () => void } | null = null;

    const handleSsePayload = (rawData: string) => {
      if (closed) return;
      try {
        const parsed = JSON.parse(rawData) as { status?: string };
        const evtStatus = (parsed.status ?? "").toUpperCase();
        if (evtStatus && evtStatus !== "PENDING" && evtStatus !== "UNKNOWN") {
          if (isTerminalPaymentStatus(evtStatus)) {
            closed = true;
            lifecycle?.markTerminal();
          }
          void fetchPayment(activePaymentId, true);
        }
      } catch {
        // Ignore keep-alive or malformed event chunks
      }
    };

    const eventNames = [
      "payment.succeeded",
      "payment.failed",
      "payment.expired",
      "payment.refunded",
      "payment.pending",
      "payment.status",
    ];
    const onNamedEvent = (ev: Event) => {
      const msg = ev as MessageEvent<string>;
      if (typeof msg.data === "string") {
        handleSsePayload(msg.data);
      }
    };

    lifecycle = startPaymentSseLifecycle({
      windowObj: window,
      createSource: () => {
        const nextSource = new EventSource(
          `/api/payments/${encodeURIComponent(activePaymentId)}/events`,
          { withCredentials: true }
        );
        for (const name of eventNames) {
          nextSource.addEventListener(name, onNamedEvent);
        }
        nextSource.onmessage = (ev) => {
          if (typeof ev.data === "string") {
            handleSsePayload(ev.data);
          }
        };
        return nextSource;
      },
      onConnected: () => setSseDisconnected(false),
      onDisconnected: () => setSseDisconnected(true),
      onProbeViaApi: () => {
        void fetchPayment(activePaymentId, true);
      },
      onResume: () => {
        if (!closed) {
          void fetchPayment(activePaymentId, true);
        }
      },
    });

    return () => {
      closed = true;
      lifecycle?.dispose();
    };
  }, [activePaymentId, fetchPayment, isPending]);

  // Separate polling fallback effect while PENDING (suspends on pagehide, resumes on bfcache pageshow)
  useEffect(() => {
    if (!isPending || !activePaymentId) return;
    let disposed = false;
    let pollInterval: number | null = null;
    const intervalMs = sseDisconnected ? SSE_FALLBACK_POLL_MS : POLL_INTERVAL_MS;

    const startPolling = () => {
      if (disposed || pollInterval !== null) return;
      pollInterval = window.setInterval(() => {
        if (!disposed) {
          void fetchPayment(activePaymentId, true);
        }
      }, intervalMs);
    };

    const stopPolling = () => {
      if (pollInterval !== null) {
        window.clearInterval(pollInterval);
        pollInterval = null;
      }
    };

    const onPageHide = () => {
      stopPolling();
    };

    const onPageShow = (ev: PageTransitionEvent) => {
      if (!ev.persisted || disposed) return;
      if (typeof EventSource === "undefined") {
        void fetchPayment(activePaymentId, true);
      }
      startPolling();
    };

    startPolling();
    window.addEventListener("pagehide", onPageHide);
    window.addEventListener("pageshow", onPageShow);
    return () => {
      disposed = true;
      stopPolling();
      window.removeEventListener("pagehide", onPageHide);
      window.removeEventListener("pageshow", onPageShow);
    };
  }, [activePaymentId, fetchPayment, isPending, sseDisconnected]);

  const remainingSeconds = useMemo(() => {
    if (!payment?.expires_at || nowMs === null) return null;
    const expiresMs = Date.parse(payment.expires_at);
    if (Number.isNaN(expiresMs)) return null;
    return Math.max(0, Math.ceil((expiresMs - nowMs) / 1000));
  }, [payment?.expires_at, nowMs]);

  const countdownExpired =
    tracksExpiry && nowMs !== null && isPaymentDeadlinePassed(payment?.expires_at, nowMs);

  // Trigger a status refresh right when countdown reaches zero
  useEffect(() => {
    if (!countdownExpired || !activePaymentId) return;
    void fetchPayment(activePaymentId, true);
  }, [countdownExpired, activePaymentId, fetchPayment]);

  const handleManualCheck = async () => {
    setCheckingStatus(true);
    setRetryFeedback(null);
    await fetchPayment(activePaymentId, true);
    setCheckingStatus(false);
  };

  const handleRetryOrSwitch = async (targetMethod: GatewayPaymentMethod) => {
    if (retryingRef.current || retryingMethod || !activePaymentId) return;
    if (isPaymentDeadlinePassed(payment?.expires_at)) {
      setCodConfirmOpen(false);
      setNowMs(Date.now());
      return;
    }
    retryingRef.current = true;
    setRetryingMethod(targetMethod);
    setRetryFeedback(null);
    try {
      const { key: idempotencyKey, cache } = resolveStableReferenceKey({
        prefix: "nm-pay-retry",
        fingerprint: `${activePaymentId}:${targetMethod}`,
        cache: retryIdempotencyCacheRef.current,
      });
      retryIdempotencyCacheRef.current = cache;
      const res = await api<GatewayRetryPaymentResponse>(
        `/api/payments/${encodeURIComponent(activePaymentId)}/retry`,
        {
          method: "POST",
          headers: {
            "Idempotency-Key": idempotencyKey,
          },
          body: { method: targetMethod },
        }
      );

      retryIdempotencyCacheRef.current = null;
      setCodConfirmOpen(false);

      if (res?.switched_to_cod) {
        const orders = Array.isArray(res.orders) ? res.orders : [];
        setRetryFeedback({
          tone: "success",
          message:
            "Đã chuyển sang thanh toán khi nhận hàng (COD) và xác nhận đơn hàng. Đang chuyển tới trang đơn hàng...",
        });
        if (onSwitchedToCod) {
          onSwitchedToCod(orders);
        } else {
          const nextHref =
            orders.length === 1
              ? `/orders/${encodeURIComponent(orders[0].id)}`
              : order?.id
                ? `/orders/${encodeURIComponent(order.id)}`
                : "/orders";
          router.replace(nextHref);
        }
        return;
      }

      if (res?.payment) {
        const mergedPayment: GatewayPayment = {
          ...res.payment,
          pay_url: res.payment.pay_url || res.pay_url,
        };
        paidNotifiedRef.current = mergedPayment.status.toUpperCase() === "SUCCEEDED";
        activePaymentIdRef.current = mergedPayment.payment_id;
        fetchSeqRef.current += 1;
        setActivePaymentId(mergedPayment.payment_id);
        setPayment(mergedPayment);
        setRetryFeedback({
          tone: "success",
          message:
            targetMethod === "ZALOPAY"
              ? "Đã tạo liên kết thanh toán ZaloPay mới. Chọn Thanh toán qua ZaloPay trong thời hạn đếm ngược."
              : "Đã tạo mã VietQR mới. Vui lòng quét mã trong thời hạn đếm ngược trên màn hình.",
        });
        onPaymentReplaced?.(mergedPayment);
        onCompleted?.(mergedPayment);
      }
    } catch (err) {
      setCodConfirmOpen(false);
      if (
        err instanceof ApiError &&
        (err.code === "COD_PHONE_NOT_VERIFIED" ||
          err.code === "COD_AREA_NOT_SUPPORTED" ||
          err.code === "COD_REJECTED_LIMIT_EXCEEDED" ||
          err.code === "COD_LIMIT_EXCEEDED" ||
          err.code === "FLASH_SALE_COD_NOT_ALLOWED" ||
          err.code === "PAYMENT_METHOD_DISABLED" ||
          err.code === "ORDER_AMOUNT_OUT_OF_RANGE" ||
          err.code === "SHOP_SUSPENDED")
      ) {
        setRetryFeedback({
          tone: "error",
          message: err.message,
          code: err.code,
        });
      } else if (
        err instanceof ApiError &&
        (err.status === 409 || err.code === "FAILED_PRECONDITION")
      ) {
        setRetryFeedback({
          tone: "error",
          message:
            err.message ||
            "Giao dịch đã hết hạn hoặc không thể đổi phương thức lúc này. Vui lòng kiểm tra đơn hàng.",
        });
        await fetchPayment(activePaymentId, true);
      } else {
        setRetryFeedback({
          tone: "error",
          message: getErrorMessage(
            err,
            "Không thể xử lý yêu cầu thanh toán lúc này. Vui lòng thử lại sau."
          ),
        });
      }
    } finally {
      retryingRef.current = false;
      setRetryingMethod(null);
    }
  };

  if (loading) {
    return <SiteLoadingSkeleton title="Đang tải thông tin giao dịch thanh toán..." rows={3} />;
  }

  if (!activePaymentId || loadError || !payment) {
    return (
      <ErrorState
        title="Không thể tải thông tin thanh toán"
        description={loadError ?? "Giao dịch không tồn tại hoặc không thuộc tài khoản của bạn."}
        onRetry={activePaymentId ? () => void fetchPayment(activePaymentId, false) : undefined}
        retryHref={activePaymentId ? undefined : "/orders"}
        className="border border-border shadow-none"
      />
    );
  }

  // Money goes straight to the shop's bank account, so only the shop can confirm it.
  const directToShop = payment.provider === "shop_direct";
  const statusView = getPaymentStatusView(payment.status, payment.method, directToShop);
  const transferRef = payment.provider_ref || payment.order_group_id || payment.payment_id;
  const currentOrigin = typeof window !== "undefined" ? window.location.origin : undefined;
  const validatedPayUrl = isZaloPay ? validateSafePayUrl(payment.pay_url, currentOrigin) : null;

  const enabledMethodCodes = enabledMethods
    .map((m) => String(m.method).toUpperCase())
    .filter((m): m is GatewayPaymentMethod => m === "COD" || m === "VIETQR" || m === "ZALOPAY");
  const availableMethodSet = new Set<GatewayPaymentMethod>(
    enabledMethodCodes.length > 0 ? enabledMethodCodes : METHOD_ORDER
  );
  const currentRetryMethod: GatewayPaymentMethod = isZaloPay ? "ZALOPAY" : "VIETQR";
  const viewState = resolveRetryPaymentBoxViewState({
    payment,
    fallbackOrderId: fallbackOrderId || order?.id,
    fallbackOrderCode: fallbackOrderCode || order?.orderCode,
    enabledMethods: enabledMethodCodes,
    hasFlashSaleItem: Boolean(hasFlashSaleItem || order?.hasFlashSaleItem),
    flashSaleCodRejected: retryFeedback?.code === "FLASH_SALE_COD_NOT_ALLOWED",
    disableCodSwitch,
    countdownExpired,
    hideWaitingPageLink,
  });
  const {
    syntheticPayment,
    syntheticKind,
    orderIds,
    primaryOrderHref,
    awaitingTopup,
    isExpiredState,
    showQrOrWallet,
    canRetry,
    switchableMethods,
    codBlockedReason,
    showWaitingPageLink,
    showReorderFromCart,
    syntheticContextText,
    expiredStatusNote,
  } = viewState;
  const canRetryCurrentMethod = availableMethodSet.has(currentRetryMethod);

  const badgeTone: StatusTone = awaitingTopup ? "warning" : mapPaymentTone(statusView.tone);
  const badgeLabel = awaitingTopup ? "Chờ chuyển bù" : statusView.label;
  const resolvedDescription = awaitingTopup
    ? null
    : expiredStatusNote
      ? expiredStatusNote
      : syntheticKind === "topup" && normalizedStatus === "CANCELLED"
        ? "Mã chuyển bù đã bị hủy. Vui lòng kiểm tra trạng thái đơn hàng."
        : syntheticKind === "topup" && normalizedStatus === "FAILED"
          ? "Thanh toán chuyển bù không thành công. Bộ phận đối soát sẽ hoàn tiền hoặc gửi mã mới."
          : isExpiredState && isPending
            ? "Hạn giữ đơn đã qua và đơn hàng sẽ tự động hủy. Vui lòng kiểm tra trạng thái đơn hoặc đặt lại từ giỏ hàng."
            : statusView.description;

  const waitingHref =
    orderIds.length === 1
      ? `/checkout/pending/${encodeURIComponent(activePaymentId)}?order=${encodeURIComponent(orderIds[0])}`
      : `/checkout/pending/${encodeURIComponent(activePaymentId)}`;

  return (
    <div
      className="space-y-4 rounded-xl border border-border bg-card p-4 sm:p-5"
      role="region"
      aria-label={`Thông tin thanh toán ${getMethodHeading(payment.method)} ${transferRef}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <p className="text-base font-semibold text-foreground">
            {getMethodHeading(payment.method)} ·{" "}
            <span className="tabular-nums">{formatVnd(payment.amount_vnd)}</span>
          </p>
          <StatusBadge
            tone={badgeTone}
            icon={
              badgeTone === "success"
                ? CheckCircle2
                : badgeTone === "critical"
                  ? AlertCircle
                  : Clock
            }
          >
            {badgeLabel}
          </StatusBadge>
        </div>

        {tracksExpiry && remainingSeconds !== null && (
          <Badge
            variant={countdownExpired ? "critical" : "neutral"}
            className="gap-1.5 px-2.5 py-1 text-xs font-semibold tabular-nums"
          >
            <Clock className="size-3.5" aria-hidden="true" />
            <span>
              {countdownExpired
                ? "Đã quá hạn thanh toán"
                : `Còn lại ${formatCountdown(remainingSeconds)}`}
            </span>
          </Badge>
        )}
      </div>

      {syntheticContextText && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-muted/40 px-3.5 py-2.5 text-sm">
          <span className="font-medium text-foreground">{syntheticContextText}</span>
          <Button asChild variant="link" size="sm" className="h-auto px-0 text-brand">
            <Link href={primaryOrderHref}>
              <span>Xem đơn hàng</span>
              <ExternalLink className="size-3.5" aria-hidden="true" />
            </Link>
          </Button>
        </div>
      )}

      {resolvedDescription && (
        <p className="text-sm leading-relaxed text-muted-foreground">{resolvedDescription}</p>
      )}

      {awaitingTopup && (
        <div className="space-y-3 rounded-lg border border-badge-warning-ink/25 bg-badge-warning-bg/50 p-4">
          <p className="text-sm font-semibold text-foreground tabular-nums">
            {awaitingTopup.summaryText}
          </p>
          <p className="text-xs leading-relaxed text-muted-foreground">
            Hệ thống đã ghi nhận một phần tiền chuyển khoản cho giao dịch này. Vui lòng chuyển bù
            đúng phần còn thiếu để hoàn tất đơn hàng.
          </p>
          <div className="pt-0.5">
            <Button asChild className="min-h-10 shadow-none">
              <Link href={awaitingTopup.topupHref}>
                <span>{awaitingTopup.ctaLabel}</span>
                <ExternalLink className="size-4" aria-hidden="true" />
              </Link>
            </Button>
          </div>
        </div>
      )}

      {showQrOrWallet && isZaloPay && (
        <div className="space-y-3 rounded-lg border border-border bg-muted/40 p-4">
          <p className="text-sm font-semibold text-foreground">Liên kết thanh toán ví ZaloPay</p>
          <p className="text-xs leading-relaxed text-muted-foreground">
            Mã tham chiếu giao dịch:{" "}
            <strong className="font-semibold text-foreground tabular-nums">{transferRef}</strong> ·
            Số tiền:{" "}
            <strong className="font-semibold text-foreground tabular-nums">
              {formatVnd(payment.amount_vnd)}
            </strong>
          </p>
          {validatedPayUrl?.safe && validatedPayUrl.href ? (
            <div className="pt-1">
              <Button asChild className="min-h-10 shadow-none">
                <a
                  href={validatedPayUrl.href}
                  target={validatedPayUrl.isExternal ? "_blank" : undefined}
                  rel={validatedPayUrl.isExternal ? "noopener noreferrer" : undefined}
                >
                  <span>Thanh toán qua ZaloPay</span>
                  <ExternalLink className="size-4" aria-hidden="true" />
                </a>
              </Button>
            </div>
          ) : (
            <Alert variant="destructive" className="shadow-none">
              <AlertCircle className="size-4" aria-hidden="true" />
              <AlertDescription>
                Liên kết thanh toán ZaloPay chưa sẵn sàng hoặc không hợp lệ. Vui lòng tạo lại liên
                kết hoặc chọn phương thức thanh toán khác bên dưới.
              </AlertDescription>
            </Alert>
          )}
          <p className="text-xs text-muted-foreground" role="status" aria-live="polite">
            Đang tự động theo dõi trạng thái thanh toán từ ví ZaloPay...
          </p>
        </div>
      )}

      {showQrOrWallet && !isZaloPay && (
        <div className="space-y-3">
          <VietQrPreview
            amount={payment.amount_vnd}
            reference={transferRef}
            qrUrl={payment.qr_url}
            qrCode={payment.qr_code}
            expiresAt={payment.expires_at}
            directToShop={directToShop}
          />
          <p
            className="flex items-center gap-2 text-xs text-muted-foreground"
            role="status"
            aria-live="polite"
          >
            <span
              className="inline-block size-2 shrink-0 rounded-full bg-brand"
              aria-hidden="true"
            />
            <span>
              {directToShop
                ? "Đang chờ cửa hàng xác nhận. Nếu đã chuyển khoản, vui lòng không hủy đơn hoặc đổi phương thức thanh toán."
                : "Đang tự động theo dõi trạng thái chuyển khoản từ ngân hàng..."}
            </span>
          </p>
        </div>
      )}

      {retryFeedback && (
        <Alert
          variant={retryFeedback.tone === "error" ? "destructive" : "default"}
          className={
            retryFeedback.tone === "success"
              ? "border-badge-success-ink/25 bg-badge-success-bg text-badge-success-ink shadow-none"
              : retryFeedback.tone === "info"
                ? "border-badge-info-ink/25 bg-badge-info-bg text-badge-info-ink shadow-none"
                : "shadow-none"
          }
          role={retryFeedback.tone === "error" ? "alert" : "status"}
        >
          <AlertDescription
            className={
              retryFeedback.tone === "success"
                ? "text-badge-success-ink"
                : retryFeedback.tone === "info"
                  ? "text-badge-info-ink"
                  : undefined
            }
          >
            <p>{retryFeedback.message}</p>
            {retryFeedback.code === "COD_PHONE_NOT_VERIFIED" && (
              <div className="pt-2">
                <Button asChild variant="outline" size="sm" className="min-h-9 shadow-none">
                  <Link href="/account#verify-phone">Xác minh số điện thoại</Link>
                </Button>
              </div>
            )}
          </AlertDescription>
        </Alert>
      )}

      <Separator />

      <div className="flex flex-wrap items-center gap-2.5">
        {normalizedStatus === "SUCCEEDED" ? (
          <>
            <Button asChild className="min-h-10 shadow-none">
              <Link href={primaryOrderHref}>
                {orderIds.length > 1 ? "Xem các đơn hàng của bạn" : "Xem chi tiết đơn hàng"}
              </Link>
            </Button>
            <Button asChild variant="outline" className="min-h-10 shadow-none">
              <Link href="/products">Tiếp tục mua sắm</Link>
            </Button>
          </>
        ) : (
          <>
            {/* A new code would cancel the payment the buyer may already have transferred for. */}
            {canRetry && canRetryCurrentMethod && !(directToShop && isPending) && (
              <Button
                type="button"
                variant={isPending ? "outline" : "default"}
                className="min-h-10 whitespace-normal shadow-none"
                disabled={retryingMethod !== null}
                onClick={() => void handleRetryOrSwitch(currentRetryMethod)}
              >
                {retryingMethod === currentRetryMethod && (
                  <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                )}
                <span>
                  {retryingMethod === currentRetryMethod
                    ? isZaloPay
                      ? "Đang tạo liên kết ZaloPay..."
                      : "Đang tạo mã VietQR mới..."
                    : isPending
                      ? isZaloPay
                        ? "Tạo liên kết ZaloPay mới"
                        : "Tạo mã VietQR mới"
                      : isZaloPay
                        ? "Thanh toán lại qua ZaloPay"
                        : "Thanh toán lại qua VietQR"}
                </span>
              </Button>
            )}
            {canRetry &&
              switchableMethods.map((methodOption) => (
                <Button
                  key={methodOption}
                  type="button"
                  variant="outline"
                  className="min-h-10 whitespace-normal shadow-none"
                  disabled={retryingMethod !== null}
                  onClick={() => {
                    if (methodOption === "COD") {
                      if (!retryingRef.current) {
                        setCodConfirmOpen(true);
                      }
                      return;
                    }
                    void handleRetryOrSwitch(methodOption);
                  }}
                >
                  {retryingMethod === methodOption && (
                    <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                  )}
                  <span>
                    {retryingMethod === methodOption
                      ? "Đang chuyển phương thức..."
                      : methodOption === "COD"
                        ? "Đổi sang COD"
                        : methodOption === "ZALOPAY"
                          ? "Đổi sang ví ZaloPay"
                          : "Đổi sang VietQR"}
                  </span>
                </Button>
              ))}
            {isPending && (
              <Button
                type="button"
                variant="secondary"
                className="min-h-10 shadow-none"
                disabled={checkingStatus}
                onClick={() => void handleManualCheck()}
              >
                <RefreshCw
                  className={`size-4 ${checkingStatus ? "animate-spin" : ""}`}
                  aria-hidden="true"
                />
                <span>{checkingStatus ? "Đang kiểm tra..." : "Kiểm tra trạng thái"}</span>
              </Button>
            )}
            {showWaitingPageLink && (
              <Button asChild className="min-h-10 shadow-none">
                <Link href={waitingHref}>Mở trang chờ thanh toán</Link>
              </Button>
            )}
            {showReorderFromCart && (
              <Button asChild className="min-h-10 shadow-none">
                <Link href="/cart">Đặt lại từ giỏ hàng</Link>
              </Button>
            )}
            {syntheticPayment &&
              (isExpiredState ||
                normalizedStatus === "CANCELLED" ||
                normalizedStatus === "FAILED") && (
                <Button asChild className="min-h-10 shadow-none">
                  <Link href={primaryOrderHref}>Về chi tiết đơn hàng</Link>
                </Button>
              )}
            {!syntheticPayment && (isExpiredState || normalizedStatus === "CANCELLED") && (
              <Button asChild variant="outline" className="min-h-10 shadow-none">
                <Link href="/orders">Xem danh sách đơn hàng</Link>
              </Button>
            )}
            {onCancel && (
              <Button
                type="button"
                variant="ghost"
                className="min-h-10 shadow-none"
                onClick={onCancel}
              >
                Đóng
              </Button>
            )}
          </>
        )}
      </div>

      {canRetry && codBlockedReason && retryFeedback?.code !== "FLASH_SALE_COD_NOT_ALLOWED" && (
        <p className="text-xs leading-relaxed text-muted-foreground">{codBlockedReason}</p>
      )}

      <AlertDialog
        open={codConfirmOpen}
        onOpenChange={(nextOpen) => {
          if (!nextOpen && retryingRef.current) return;
          setCodConfirmOpen(nextOpen);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Xác nhận đổi sang thanh toán khi nhận hàng (COD)</AlertDialogTitle>
            <AlertDialogDescription>
              Sau khi xác nhận, đơn hàng sẽ chuyển sang trạng thái{" "}
              <strong className="font-semibold text-foreground">Đã xác nhận</strong> với hình thức
              thanh toán khi nhận hàng và không thể quay lại thanh toán trực tuyến.
            </AlertDialogDescription>
          </AlertDialogHeader>

          <ul className="space-y-2 rounded-lg border border-border bg-muted/40 p-3.5 text-sm">
            <li className="flex items-center justify-between gap-3">
              <span className="text-muted-foreground">Số tiền thanh toán khi nhận hàng</span>
              <strong className="font-semibold text-foreground tabular-nums">
                {formatVnd(payment.amount_vnd)}
              </strong>
            </li>
            <li className="flex items-center justify-between gap-3">
              <span className="text-muted-foreground">Hình thức mới</span>
              <strong className="font-semibold text-foreground">
                Thanh toán khi nhận hàng (COD)
              </strong>
            </li>
          </ul>

          <AlertDialogFooter>
            <AlertDialogCancel disabled={retryingMethod !== null} className="min-h-10 shadow-none">
              Quay lại
            </AlertDialogCancel>
            <AlertDialogAction
              disabled={retryingMethod !== null}
              className="min-h-10 shadow-none"
              onClick={(e) => {
                e.preventDefault();
                void handleRetryOrSwitch("COD");
              }}
            >
              {retryingMethod === "COD" ? "Đang xác nhận COD..." : "Xác nhận đổi sang COD"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
