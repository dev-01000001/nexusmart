import { getSseReconnectDelayMs } from "../checkout/helpers.ts";

/**
 * Consecutive SSE disconnect threshold before probing payment state via a regular `api()` GET.
 * Routing suspected session expiry through `api()` guarantees refresh-token rotation ONLY runs
 * when the server actually returns HTTP 401 (via single-flight `/api/auth/refresh`), never
 * proactively on navigation/pagehide or transient SSE resets.
 */
export const SSE_AUTH_PROBE_ERROR_THRESHOLD = 2;

export interface PaymentSseErrorInput {
  /** True when unmounted, payment reached terminal status, or page is unloading (`pagehide`). */
  closed: boolean;
  /** Number of consecutive SSE errors since the last `onopen` (0-based before this error). */
  consecutiveErrors: number;
  /** Whether an `api()` probe has already run during the current disconnect streak. */
  probedDuringDisconnect: boolean;
}

export type PaymentSseErrorDecision =
  | {
      action: "ignore";
      shouldRefreshDirectly: false;
      shouldProbeViaApi: false;
      nextConsecutiveErrors: number;
      nextProbedDuringDisconnect: boolean;
    }
  | {
      action: "reconnect";
      delayMs: number;
      shouldRefreshDirectly: false;
      shouldProbeViaApi: boolean;
      nextConsecutiveErrors: number;
      nextProbedDuringDisconnect: boolean;
    };

/**
 * Pure decision rule for `EventSource.onerror` in `RetryPaymentBox`:
 * - NEVER rotates refresh tokens directly (`shouldRefreshDirectly` is always `false`).
 * - Ignores disconnects when `closed` is true (unmount, terminal payment, or `pagehide`).
 * - Schedules exponential backoff reconnects; after repeated consecutive failures, triggers ONE
 *   regular `api()` GET so true 401 expiry goes through the single-flight 401 -> refresh path.
 */
export function decidePaymentSseErrorAction(input: PaymentSseErrorInput): PaymentSseErrorDecision {
  if (input.closed) {
    return {
      action: "ignore",
      shouldRefreshDirectly: false,
      shouldProbeViaApi: false,
      nextConsecutiveErrors: input.consecutiveErrors,
      nextProbedDuringDisconnect: input.probedDuringDisconnect,
    };
  }

  const attempt = Math.max(0, Math.trunc(input.consecutiveErrors));
  const nextConsecutiveErrors = attempt + 1;
  const delayMs = getSseReconnectDelayMs(attempt);
  const shouldProbeViaApi =
    !input.probedDuringDisconnect && nextConsecutiveErrors >= SSE_AUTH_PROBE_ERROR_THRESHOLD;

  return {
    action: "reconnect",
    delayMs,
    shouldRefreshDirectly: false,
    shouldProbeViaApi,
    nextConsecutiveErrors,
    nextProbedDuringDisconnect: input.probedDuringDisconnect || shouldProbeViaApi,
  };
}

export interface PaymentSseLike {
  onopen: ((ev: Event) => unknown) | null;
  onerror: ((ev: Event) => unknown) | null;
  close(): void;
}

export interface PageTransitionEventLike {
  persisted?: boolean;
}

export interface PaymentSseWindowLike {
  addEventListener(type: "pagehide", listener: (ev: PageTransitionEventLike) => void): void;
  addEventListener(type: "pageshow", listener: (ev: PageTransitionEventLike) => void): void;
  removeEventListener(type: "pagehide", listener: (ev: PageTransitionEventLike) => void): void;
  removeEventListener(type: "pageshow", listener: (ev: PageTransitionEventLike) => void): void;
  setTimeout(fn: () => void, ms: number): number;
  clearTimeout(id: number): void;
}

/**
 * Stateful SSE reconnect & lifecycle driver shared between `RetryPaymentBox` and unit tests.
 * - `pagehide` suspends the stream immediately and suppresses any late `onerror` callbacks so
 *   navigating away never triggers reconnects, probes, or token refreshes.
 * - `pageshow` with `event.persisted === true` (bfcache restore, e.g. returning from a banking
 *   app or Back button) resumes the stream and triggers `onResume` via regular `api()` GET.
 * - `pageshow` with `event.persisted !== true` is a no-op.
 * - `markTerminal()` and `dispose()` stop the lifecycle permanently (even across bfcache).
 */
export function startPaymentSseLifecycle(opts: {
  createSource: () => PaymentSseLike | null;
  windowObj: PaymentSseWindowLike;
  onConnected?: () => void;
  onDisconnected?: () => void;
  onProbeViaApi: () => void;
  onResume?: () => void;
}): { dispose: () => void; markTerminal: () => void } {
  let permanentlyStopped = false;
  let hidden = false;
  let source: PaymentSseLike | null = null;
  let reconnectTimer: number | null = null;
  let consecutiveErrors = 0;
  let probedDuringDisconnect = false;

  const isClosed = () => permanentlyStopped || hidden;

  const suspendActive = () => {
    if (reconnectTimer !== null) {
      opts.windowObj.clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    if (source) {
      const current = source;
      source = null;
      current.close();
    }
  };

  const stopPermanently = () => {
    permanentlyStopped = true;
    suspendActive();
  };

  const handleDisconnect = (failedSource?: PaymentSseLike) => {
    if (failedSource) {
      failedSource.close();
      if (source === failedSource) {
        source = null;
      }
    }
    const decision = decidePaymentSseErrorAction({
      closed: isClosed(),
      consecutiveErrors,
      probedDuringDisconnect,
    });
    if (decision.action === "ignore") {
      return;
    }
    consecutiveErrors = decision.nextConsecutiveErrors;
    probedDuringDisconnect = decision.nextProbedDuringDisconnect;
    opts.onDisconnected?.();
    if (decision.shouldProbeViaApi) {
      opts.onProbeViaApi();
    }
    if (reconnectTimer !== null) {
      opts.windowObj.clearTimeout(reconnectTimer);
    }
    reconnectTimer = opts.windowObj.setTimeout(() => {
      reconnectTimer = null;
      connect();
    }, decision.delayMs);
  };

  const connect = () => {
    if (isClosed()) return;
    try {
      const nextSource = opts.createSource();
      if (!nextSource) {
        opts.onDisconnected?.();
        return;
      }
      source = nextSource;
      nextSource.onopen = () => {
        if (isClosed()) return;
        consecutiveErrors = 0;
        probedDuringDisconnect = false;
        opts.onConnected?.();
      };
      nextSource.onerror = () => {
        handleDisconnect(nextSource);
      };
    } catch {
      handleDisconnect();
    }
  };

  const onPageHide = () => {
    hidden = true;
    suspendActive();
  };

  const onPageShow = (ev: PageTransitionEventLike) => {
    if (!ev?.persisted || permanentlyStopped || !hidden) return;
    hidden = false;
    consecutiveErrors = 0;
    probedDuringDisconnect = false;
    opts.onResume?.();
    connect();
  };

  opts.windowObj.addEventListener("pagehide", onPageHide);
  opts.windowObj.addEventListener("pageshow", onPageShow);
  connect();

  return {
    markTerminal: stopPermanently,
    dispose: () => {
      stopPermanently();
      opts.windowObj.removeEventListener("pagehide", onPageHide);
      opts.windowObj.removeEventListener("pageshow", onPageShow);
    },
  };
}

/**
 * Resolves the buyer "Tiếp tục thanh toán" href on order detail: points directly to the active
 * top-up waiting page when the pending original payment is in `awaiting_topup` state.
 */
export function resolveOrderContinuePaymentHref(input: {
  orderId: string;
  paymentId: string;
  awaitingTopupPaymentId?: string | null;
}): string {
  const cleanOrderId = input.orderId.trim();
  const targetPaymentId = (input.awaitingTopupPaymentId ?? "").trim() || input.paymentId.trim();
  if (!targetPaymentId) return "/orders";
  return cleanOrderId
    ? `/checkout/pending/${encodeURIComponent(targetPaymentId)}?order=${encodeURIComponent(cleanOrderId)}`
    : `/checkout/pending/${encodeURIComponent(targetPaymentId)}`;
}

/**
 * Extracts the active `awaiting_topup.topup_payment_id` from a payment snapshot when the payment
 * is still `PENDING` with a positive shortfall; otherwise returns `null`.
 */
export function extractActiveAwaitingTopupPaymentId(
  payment:
    | {
        status?: string | null;
        awaiting_topup?: {
          topup_payment_id?: string | null;
          shortfall_vnd?: number | null;
        } | null;
      }
    | null
    | undefined
): string | null {
  if (!payment) return null;
  if ((payment.status ?? "").trim().toUpperCase() !== "PENDING") return null;
  const topupId = (payment.awaiting_topup?.topup_payment_id ?? "").trim();
  const shortfall = Number(payment.awaiting_topup?.shortfall_vnd ?? 0) || 0;
  return topupId && shortfall > 0 ? topupId : null;
}
