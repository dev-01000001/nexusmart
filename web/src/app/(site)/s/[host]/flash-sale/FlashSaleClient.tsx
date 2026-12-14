"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { AlertCircle, Clock, Flame, Loader2, ShoppingBag, Tag, Users, Zap } from "lucide-react";
import { FLASH_SALE_RULES, type FlashSaleSlot } from "@/data/flash-sale";
import type { Product } from "@/data/products";
import {
  listFlashSaleSkuOptions,
  pickDefaultFlashSlot,
  secondsUntilSlotEdge,
  type FlashSaleSkuOption,
  type SiteFlashSaleItem,
  type SiteFlashSaleSlot,
} from "@/lib/catalog-map";
import { formatDiscountPercent } from "@/lib/format";
import { ApiError, api } from "@/lib/api";
import { cn } from "@/lib/utils";
import { useSession } from "@/components/SessionProvider";
import { useStore } from "@/context/StoreContext";
import { EmptyState } from "@/components/app/EmptyState";
import { ErrorState } from "@/components/app/ErrorState";
import { Money } from "@/components/app/Money";
import { StatusBadge } from "@/components/app/StatusBadge";
import type { StatusTone } from "@/components/app/statusTone";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import {
  FLASH_SALE_ADMISSION_INVALID_MESSAGE,
  classifyFlashSaleQueueClientError,
  resolveAdmittedQueueToken,
  saveFlashAdmissionToken,
  type FlashSaleQueueStatusDTO,
} from "@/features/checkout/flashSaleQueue";
import { SiteLoadingSkeleton } from "@/features/commerce/ui/SiteLoadingSkeleton";
import { SitePageFrame, SitePageHeader } from "@/features/commerce/ui/SitePageFrame";
import {
  formatSlotWindowLabel,
  formatUpcomingFlashOpenLabel,
  resolveFlashBuyNextStep,
  validateFlashBuyAttempt,
} from "@/features/commerce/flashSaleHelpers";
import {
  buildFlashSaleUserRemainingMap,
  isFlashSaleItemQuotaExhaustedForUser,
} from "@/features/product/pdpFlashHelpers";
import { buildProductHref, resolveDisplayFlashQuota } from "@/features/site/homeDiscovery";
import type { ShopVacationState } from "@/features/site/shopTrustSignals";
import { computeLiveNowMs, decideSlotEdgeRefresh, resolveSlotEdgeKey } from "./slotRefresh";

export interface FlashSaleClientProps {
  brandName: string;
  slots: Array<FlashSaleSlot | SiteFlashSaleSlot>;
  queueEnabledBySlotId?: Record<string, boolean>;
  products: Product[];
  shopVacation?: ShopVacationState | null;
  loadError: string | null;
  serverNowMs: number;
}

function twoDigit(n: number): string {
  const safe = Math.max(0, Math.trunc(n));
  return safe < 10 ? `0${safe}` : `${safe}`;
}

function slotStatusTone(status: FlashSaleSlot["status"]): StatusTone {
  if (status === "live") return "warning";
  if (status === "upcoming") return "info";
  return "neutral";
}

export function FlashSaleClient({
  brandName,
  slots,
  queueEnabledBySlotId = {},
  products,
  shopVacation = null,
  loadError,
  serverNowMs,
}: FlashSaleClientProps) {
  const isShopOnVacation = Boolean(shopVacation?.isOnVacation);
  const searchParams = useSearchParams();
  const router = useRouter();

  const { isAuthenticated } = useSession();
  const { addToCart, cartItems, flashSaleItemBySku, showToast } = useStore();

  const stateParam = searchParams.get("state");
  const slotQuery = searchParams.get("slot");

  const productById = useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);
  const defaultSlot = useMemo(() => pickDefaultFlashSlot(slots, slotQuery), [slots, slotQuery]);

  const [activeSlotId, setActiveSlotId] = useState<string>(defaultSlot?.id ?? "");
  const [clock, setClock] = useState<{ anchorMs: number; offsetSec: number }>({
    anchorMs: serverNowMs,
    offsetSec: 0,
  });
  const [claimedCounts, setClaimedCounts] = useState<Record<string, number>>({});
  const [flashUserRemainingById, setFlashUserRemainingById] = useState<Record<string, number>>({});
  const [selectedSkuIds, setSelectedSkuIds] = useState<Record<string, string>>({});
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [queuePendingTarget, setQueuePendingTarget] = useState<{
    flashSaleId: string;
    item: SiteFlashSaleItem;
    option: FlashSaleSkuOption;
    productName: string;
    already: number;
  } | null>(null);
  const [queueState, setQueueState] = useState<FlashSaleQueueStatusDTO | null>(null);
  const [queueNextCheckSec, setQueueNextCheckSec] = useState<number>(0);
  const [queueError, setQueueError] = useState<{ title: string; message: string } | null>(null);
  const [queuePausedOnRateLimit, setQueuePausedOnRateLimit] = useState<boolean>(false);
  const queuePollTimerRef = useRef<number | null>(null);
  const slotEdgeRefreshRef = useRef<{ edgeKey: string | null; attempts: number }>({
    edgeKey: null,
    attempts: 0,
  });

  useEffect(() => {
    setClock({ anchorMs: serverNowMs, offsetSec: 0 });
    const id = window.setInterval(() => {
      setClock((prev) =>
        prev.anchorMs === serverNowMs
          ? { anchorMs: serverNowMs, offsetSec: prev.offsetSec + 1 }
          : { anchorMs: serverNowMs, offsetSec: 1 }
      );
    }, 1000);
    return () => window.clearInterval(id);
  }, [serverNowMs]);

  const hasLiveSlot = slots.some((s) => s.status === "live");
  useEffect(() => {
    if (!isAuthenticated || !hasLiveSlot || loadError) {
      setFlashUserRemainingById({});
      return;
    }
    let cancelled = false;
    api<{ items?: Array<{ id?: string; user_remaining?: number }> }>(
      "/api/checkout/flash-sales/usage",
      { retryOn401: false }
    )
      .then((res) => {
        if (!cancelled && Array.isArray(res.items)) {
          setFlashUserRemainingById(buildFlashSaleUserRemainingMap(res.items));
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [hasLiveSlot, isAuthenticated, loadError]);

  const activeSlot = useMemo(
    () => slots.find((s) => s.id === activeSlotId) ?? defaultSlot,
    [activeSlotId, defaultSlot, slots]
  );

  const liveNowMs = computeLiveNowMs(serverNowMs, clock);
  const secondsLeft = useMemo(
    () => secondsUntilSlotEdge(activeSlot, liveNowMs),
    [activeSlot, liveNowMs]
  );

  const slotEdgeKey = resolveSlotEdgeKey(activeSlot);
  const refreshDisabled = Boolean(
    loadError || stateParam === "loading" || stateParam === "error" || stateParam === "empty"
  );
  const isAtSlotEdge = Boolean(slotEdgeKey) && secondsLeft <= 0 && !refreshDisabled;

  // Refresh server-rendered slot status when an upcoming/live countdown crosses 00:00:00 (UC-B16).
  useEffect(() => {
    if (slotEdgeRefreshRef.current.edgeKey !== slotEdgeKey) {
      slotEdgeRefreshRef.current = { edgeKey: slotEdgeKey, attempts: 0 };
    }
    if (!isAtSlotEdge || !slotEdgeKey) {
      return;
    }

    let cancelled = false;
    let timerId: number | null = null;

    const scheduleNext = () => {
      if (cancelled) return;
      const decision = decideSlotEdgeRefresh({
        slot: activeSlot,
        secondsLeft: 0,
        attemptsForEdge: slotEdgeRefreshRef.current.attempts,
        disabled: refreshDisabled,
      });
      if (!decision.shouldSchedule) return;

      timerId = window.setTimeout(() => {
        timerId = null;
        if (cancelled) return;
        slotEdgeRefreshRef.current = {
          edgeKey: slotEdgeKey,
          attempts: decision.nextAttempt,
        };
        router.refresh();
        scheduleNext();
      }, decision.delayMs);
    };

    scheduleNext();

    return () => {
      cancelled = true;
      if (timerId !== null) {
        window.clearTimeout(timerId);
      }
    };
  }, [activeSlot, isAtSlotEdge, refreshDisabled, router, slotEdgeKey]);

  const flashCountInCart = useMemo(
    () =>
      cartItems
        .filter((it) => Boolean(flashSaleItemBySku[it.sku_id]))
        .reduce((sum, it) => sum + it.quantity, 0),
    [cartItems, flashSaleItemBySku]
  );

  const hrs = twoDigit(Math.floor(secondsLeft / 3600));
  const mins = twoDigit(Math.floor((secondsLeft % 3600) / 60));
  const secs = twoDigit(secondsLeft % 60);

  const completeAdmittedPurchase = useCallback(
    async (
      target: {
        flashSaleId: string;
        item: SiteFlashSaleItem;
        option: FlashSaleSkuOption;
        productName: string;
        already: number;
      },
      token: string,
      expiresAt: string | null
    ) => {
      saveFlashAdmissionToken({
        flashSaleId: target.flashSaleId,
        token,
        expiresAt,
      });
      setQueuePendingTarget(null);
      setQueueState(null);
      setQueueError(null);
      setQueuePausedOnRateLimit(false);
      setBusyKey(target.item.id);
      try {
        const res = await addToCart({
          skuId: target.option.skuId,
          quantity: 1,
          flashSaleItemId: target.option.detail.id,
          productName: target.productName,
          size: target.option.label,
          silentSuccessToast: true,
        });
        const step = resolveFlashBuyNextStep(res);
        if (step.kind === "login") {
          router.push(step.href);
          return;
        }
        if (step.kind === "checkout") {
          setClaimedCounts((prev) => ({
            ...prev,
            [target.option.detail.id]: target.already + 1,
          }));
          router.push(step.href);
        }
      } finally {
        setBusyKey(null);
      }
    },
    [addToCart, router]
  );

  const pollQueueOnce = useCallback(
    async (target: {
      flashSaleId: string;
      item: SiteFlashSaleItem;
      option: FlashSaleSkuOption;
      productName: string;
      already: number;
    }) => {
      try {
        const status = await api<FlashSaleQueueStatusDTO>(
          `/api/checkout/flash-sales/${encodeURIComponent(target.flashSaleId)}/queue`,
          { retryOn401: false }
        );
        setQueueError(null);
        setQueuePausedOnRateLimit(false);
        setQueueState(status);

        const resolved = await resolveAdmittedQueueToken({
          flashSaleId: target.flashSaleId,
          initial: status,
          rejoinQueue: () =>
            api<FlashSaleQueueStatusDTO>(
              `/api/checkout/flash-sales/${encodeURIComponent(target.flashSaleId)}/queue`,
              { method: "POST", retryOn401: false }
            ),
        });
        setQueueState(resolved.status);

        if (resolved.kind === "admitted" && resolved.token) {
          await completeAdmittedPurchase(target, resolved.token, resolved.expiresAt ?? null);
          return;
        }
        if (resolved.kind === "ended" || resolved.kind === "not_in_queue") {
          setQueuePendingTarget(null);
          showToast(
            resolved.kind === "ended"
              ? "Khung giờ Flash Sale đã kết thúc."
              : "Lượt xếp hàng đã hết hạn. Vui lòng thử xếp hàng lại."
          );
          return;
        }
        if (resolved.kind === "missing_token") {
          setQueuePendingTarget(null);
          setQueueError({
            title: "Không thể xếp hàng mua Flash Sale",
            message: FLASH_SALE_ADMISSION_INVALID_MESSAGE,
          });
          showToast(FLASH_SALE_ADMISSION_INVALID_MESSAGE);
          return;
        }
        setQueueNextCheckSec(
          Math.max(1, Math.ceil((resolved.status.retry_after_ms || 2000) / 1000))
        );
      } catch (err) {
        const decision = classifyFlashSaleQueueClientError({
          phase: "poll",
          status: err instanceof ApiError ? err.status : undefined,
          code: err instanceof ApiError ? err.code : undefined,
          message: err instanceof ApiError ? err.message : undefined,
        });
        if (decision.kind === "unauthenticated") {
          setQueuePendingTarget(null);
          router.push("/login?next=%2Fflash-sale");
          return;
        }
        if (!decision.keepPendingTarget) {
          setQueuePendingTarget(null);
          setQueueState(null);
        }
        setQueuePausedOnRateLimit(decision.pausePolling);
        setQueueError({ title: decision.title, message: decision.message });
        if (decision.kind === "queue_full") {
          showToast(decision.message);
        }
      }
    },
    [completeAdmittedPurchase, router, showToast]
  );

  // Automatic queue status polling while waiting (paused on 429 rate-limit).
  useEffect(() => {
    if (!queuePendingTarget || queueState?.status !== "WAITING" || queuePausedOnRateLimit) {
      return;
    }
    const delayMs = Math.max(1000, Math.min(15_000, queueState.retry_after_ms || 2000));
    setQueueNextCheckSec(Math.ceil(delayMs / 1000));
    const tickId = window.setInterval(() => {
      setQueueNextCheckSec((prev) => Math.max(0, prev - 1));
    }, 1000);
    queuePollTimerRef.current = window.setTimeout(() => {
      void pollQueueOnce(queuePendingTarget);
    }, delayMs);
    return () => {
      window.clearInterval(tickId);
      if (queuePollTimerRef.current !== null) {
        window.clearTimeout(queuePollTimerRef.current);
        queuePollTimerRef.current = null;
      }
    };
  }, [pollQueueOnce, queuePausedOnRateLimit, queuePendingTarget, queueState]);

  if (stateParam === "loading") {
    return (
      <SitePageFrame>
        <SitePageHeader
          title={`Flash Sale ${brandName}`}
          subtitle="Giá ưu đãi theo khung giờ, suất cập nhật trực tiếp."
        />
        <SiteLoadingSkeleton title="Đang tải khung giờ Flash Sale..." rows={4} variant="grid" />
      </SitePageFrame>
    );
  }

  if (loadError || stateParam === "error") {
    return (
      <SitePageFrame>
        <SitePageHeader
          title={`Flash Sale ${brandName}`}
          subtitle="Giá ưu đãi theo khung giờ, suất cập nhật trực tiếp."
        />
        <ErrorState
          title="Không thể tải phiên Flash Sale"
          description={loadError ?? "Hệ thống ưu đãi tạm gián đoạn. Vui lòng thử lại."}
          onRetry={() => (loadError ? router.refresh() : router.replace("/flash-sale"))}
          className="border border-border"
        />
      </SitePageFrame>
    );
  }

  if (stateParam === "empty" || !activeSlot) {
    return (
      <SitePageFrame>
        <SitePageHeader
          title={`Flash Sale ${brandName}`}
          subtitle="Giá ưu đãi theo khung giờ, suất cập nhật trực tiếp."
          action={
            <>
              <Button asChild variant="outline" className="min-h-10">
                <Link href="/vouchers">Mã giảm giá cửa hàng</Link>
              </Button>
              <Button asChild className="min-h-10">
                <Link href="/products">Tất cả sản phẩm</Link>
              </Button>
            </>
          }
        />
        <EmptyState
          icon={Zap}
          title={`${brandName} chưa mở khung Flash Sale`}
          description={`Xem toàn bộ sản phẩm hoặc lưu mã giảm giá riêng của ${brandName}.`}
          className="border border-border"
          action={
            <Button asChild className="min-h-10">
              <Link href="/products">Xem sản phẩm</Link>
            </Button>
          }
        />
      </SitePageFrame>
    );
  }

  const handleSelectSlot = (id: string) => {
    setActiveSlotId(id);
    router.replace(`/flash-sale?slot=${encodeURIComponent(id)}`, { scroll: false });
  };

  const handleQuickFlashBuy = async (
    item: SiteFlashSaleItem,
    option: FlashSaleSkuOption | null,
    liveRemaining: number
  ) => {
    if (isShopOnVacation) {
      showToast(shopVacation?.message || "Cửa hàng đang tạm nghỉ, hiện chưa nhận đơn hàng mới.");
      return;
    }
    if (busyKey) return;
    const product = productById.get(item.productId);
    if (!product) return;

    const flashItemId = option?.detail.id ?? "";
    const already = flashItemId ? (claimedCounts[flashItemId] ?? 0) : 0;
    const guard = validateFlashBuyAttempt({
      hasOption: Boolean(option && option.skuId && flashItemId),
      flashCountInCart,
      maxItemsPerOrder: FLASH_SALE_RULES.maxItemsPerOrder,
      limitPerBuyer: option?.detail.limitPerBuyer ?? 0,
      alreadyClaimed: already,
      liveRemaining,
      skuStock: option ? Math.max(0, option.sku.stock - already) : 0,
      optionLabel: option?.label ?? "",
    });
    if (!guard.ok) {
      showToast(guard.message);
      return;
    }
    if (!option) return;

    const slotUsesQueue = Boolean(activeSlot && queueEnabledBySlotId[activeSlot.id]);
    if (slotUsesQueue && activeSlot) {
      const target = {
        flashSaleId: activeSlot.id,
        item,
        option,
        productName: product.shortName,
        already,
      };
      setBusyKey(item.id);
      setQueueError(null);
      setQueuePausedOnRateLimit(false);
      try {
        const joined = await api<FlashSaleQueueStatusDTO>(
          `/api/checkout/flash-sales/${encodeURIComponent(activeSlot.id)}/queue`,
          { method: "POST", retryOn401: false }
        );
        const resolved = await resolveAdmittedQueueToken({
          flashSaleId: activeSlot.id,
          initial: joined,
          rejoinQueue: () =>
            api<FlashSaleQueueStatusDTO>(
              `/api/checkout/flash-sales/${encodeURIComponent(activeSlot.id)}/queue`,
              { method: "POST", retryOn401: false }
            ),
        });
        setQueueState(resolved.status);
        if (resolved.kind === "admitted" && resolved.token) {
          await completeAdmittedPurchase(target, resolved.token, resolved.expiresAt ?? null);
          return;
        }
        if (resolved.kind === "waiting") {
          setQueuePendingTarget(target);
          setQueueNextCheckSec(
            Math.max(1, Math.ceil((resolved.status.retry_after_ms || 2000) / 1000))
          );
          return;
        }
        if (resolved.kind === "missing_token") {
          setQueueError({
            title: "Không thể xếp hàng mua Flash Sale",
            message: FLASH_SALE_ADMISSION_INVALID_MESSAGE,
          });
          showToast(FLASH_SALE_ADMISSION_INVALID_MESSAGE);
          return;
        }
        showToast("Khung giờ Flash Sale hiện chưa mở hoặc đã kết thúc.");
      } catch (err) {
        const decision = classifyFlashSaleQueueClientError({
          phase: "join",
          status: err instanceof ApiError ? err.status : undefined,
          code: err instanceof ApiError ? err.code : undefined,
          message: err instanceof ApiError ? err.message : undefined,
        });
        if (decision.kind === "unauthenticated") {
          router.push("/login?next=%2Fflash-sale");
          return;
        }
        if (decision.keepPendingTarget) {
          setQueuePendingTarget(target);
        } else {
          setQueuePendingTarget(null);
          setQueueState(null);
        }
        setQueuePausedOnRateLimit(decision.pausePolling);
        setQueueError({ title: decision.title, message: decision.message });
        showToast(decision.message);
      } finally {
        setBusyKey(null);
      }
      return;
    }

    setBusyKey(item.id);
    try {
      const res = await addToCart({
        skuId: option.skuId,
        quantity: 1,
        flashSaleItemId: flashItemId,
        productName: product.shortName,
        size: option.label,
        silentSuccessToast: true,
      });
      const step = resolveFlashBuyNextStep(res);
      if (step.kind === "login") {
        router.push(step.href);
        return;
      }
      if (step.kind === "checkout") {
        setClaimedCounts((prev) => ({ ...prev, [flashItemId]: already + 1 }));
        router.push(step.href);
      }
    } finally {
      setBusyKey(null);
    }
  };

  const renderableItems = activeSlot.items
    .map((item) => {
      const product = productById.get(item.productId);
      if (!product) return null;
      const skuOptions = listFlashSaleSkuOptions(product, item);
      return { item: item as SiteFlashSaleItem, product, skuOptions };
    })
    .filter(
      (
        entry
      ): entry is {
        item: SiteFlashSaleItem;
        product: Product;
        skuOptions: FlashSaleSkuOption[];
      } => entry !== null && entry.skuOptions.length > 0
    );

  const gridClass =
    renderableItems.length === 1
      ? "grid grid-cols-1"
      : renderableItems.length === 2
        ? "grid grid-cols-1 gap-4 sm:grid-cols-2"
        : renderableItems.length === 3
          ? "grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3"
          : "grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4";

  const slotColsClass =
    slots.length <= 1
      ? "grid-cols-1"
      : slots.length === 2
        ? "grid-cols-1 sm:grid-cols-2"
        : slots.length === 3
          ? "grid-cols-1 sm:grid-cols-3"
          : "grid-cols-2 lg:grid-cols-4";

  const activeWindowLabel = formatSlotWindowLabel(activeSlot, liveNowMs);

  return (
    <SitePageFrame className="space-y-8">
      {/* Hero + live countdown + slot selector */}
      <section aria-label={`Flash Sale của ${brandName}`} className="space-y-4">
        <Card className="border border-border py-0">
          <CardContent className="grid grid-cols-1 gap-6 py-5 sm:p-6 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-center">
            <div className="min-w-0 space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <StatusBadge tone={slotStatusTone(activeSlot.status)} icon={Flame}>
                  {activeSlot.statusLabel}
                </StatusBadge>
                <span className="text-xs text-muted-foreground">{activeWindowLabel}</span>
              </div>

              <div className="space-y-1.5">
                <h1 className="text-2xl leading-tight font-semibold tracking-tight text-foreground sm:text-3xl">
                  Flash Sale {brandName}
                </h1>
                <p className="text-sm leading-relaxed text-muted-foreground">
                  Giá ưu đãi theo khung giờ, suất cập nhật trực tiếp.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2.5 pt-1">
                <Button asChild className="min-h-10">
                  <Link href="/vouchers">
                    <Tag className="size-4" aria-hidden="true" />
                    <span>Mã giảm giá cửa hàng</span>
                  </Link>
                </Button>
                <Button asChild variant="outline" className="min-h-10">
                  <Link href="/products">Tất cả sản phẩm</Link>
                </Button>
              </div>
            </div>

            {/* Countdown panel */}
            <div className="flex flex-col gap-3 rounded-xl border border-border bg-muted/40 p-4 sm:min-w-72">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="inline-flex items-center gap-1.5 font-semibold text-foreground">
                  <Clock className="size-3.5 text-brand" aria-hidden="true" />
                  <span>
                    {activeSlot.status === "live"
                      ? "Kết thúc sau"
                      : activeSlot.status === "upcoming"
                        ? "Mở bán sau"
                        : "Đã kết thúc"}
                  </span>
                </span>
                <span className="text-muted-foreground">
                  {activeSlot.statusLabel.toLowerCase()}
                </span>
              </div>

              <div
                className="flex items-center justify-center gap-1.5 tabular-nums"
                aria-live="off"
                aria-label={`${hrs} giờ ${mins} phút ${secs} giây`}
              >
                <span className="inline-flex min-w-14 items-center justify-center rounded-md border border-border bg-card px-2.5 py-2 text-2xl font-bold text-foreground">
                  {hrs}
                </span>
                <span className="text-xl font-bold text-muted-foreground" aria-hidden="true">
                  :
                </span>
                <span className="inline-flex min-w-14 items-center justify-center rounded-md border border-border bg-card px-2.5 py-2 text-2xl font-bold text-foreground">
                  {mins}
                </span>
                <span className="text-xl font-bold text-muted-foreground" aria-hidden="true">
                  :
                </span>
                <span className="inline-flex min-w-14 items-center justify-center rounded-md border border-border bg-card px-2.5 py-2 text-2xl font-bold text-foreground">
                  {secs}
                </span>
              </div>

              <div className="flex items-center justify-between gap-2 border-t border-border pt-2.5 text-xs text-muted-foreground">
                <span className="inline-flex items-center gap-1.5">
                  <ShoppingBag className="size-3.5" aria-hidden="true" />
                  <span>
                    Trong giỏ:{" "}
                    <strong className="font-semibold text-foreground tabular-nums">
                      {flashCountInCart}/{FLASH_SALE_RULES.maxItemsPerOrder}
                    </strong>{" "}
                    sản phẩm Flash Sale
                  </span>
                </span>
              </div>
            </div>
          </CardContent>
        </Card>

        {slots.length > 0 && (
          <nav className={cn("grid gap-2.5", slotColsClass)} aria-label="Chọn khung giờ Flash Sale">
            {slots.map((slot) => {
              const isActive = slot.id === activeSlot.id;
              return (
                <button
                  key={slot.id}
                  type="button"
                  onClick={() => handleSelectSlot(slot.id)}
                  aria-pressed={isActive}
                  className={cn(
                    "flex min-h-14 flex-col justify-between gap-1.5 rounded-xl border px-4 py-3 text-left shadow-card transition-colors",
                    isActive
                      ? "border-brand bg-card text-foreground ring-1 ring-brand"
                      : "border-border bg-card/70 text-foreground hover:bg-accent/60"
                  )}
                >
                  <span className="flex w-full items-center justify-between gap-2">
                    <span className="text-base font-semibold tabular-nums">{slot.label}</span>
                    <StatusBadge tone={slotStatusTone(slot.status)}>{slot.statusLabel}</StatusBadge>
                  </span>
                  <span className="text-xs text-muted-foreground tabular-nums">
                    {slot.items.length} sản phẩm, tối đa {slot.maxItemsPerOrder ?? 3} sản phẩm/đơn
                  </span>
                </button>
              );
            })}
          </nav>
        )}
      </section>

      {/* Flash sale waiting room status (UC-B16) */}
      {(queuePendingTarget || queueError) && (
        <section aria-label="Hàng đợi mua Flash Sale" data-flash-queue-panel="true">
          <Alert
            variant={queueError ? "destructive" : "default"}
            className="border border-brand/40 bg-card"
          >
            {queueError ? (
              <AlertCircle className="size-4" aria-hidden="true" />
            ) : (
              <Users className="size-4 text-brand" aria-hidden="true" />
            )}
            <AlertTitle className="flex flex-wrap items-center justify-between gap-2">
              <span>{queueError ? queueError.title : "Đang xếp hàng chờ lượt mua Flash Sale"}</span>
              {queueState?.status === "WAITING" && (
                <Badge variant="outline" className="tabular-nums">
                  Vị trí #{queueState.position} /{" "}
                  {Math.max(queueState.position, queueState.total_waiting)}
                </Badge>
              )}
            </AlertTitle>
            <AlertDescription className="space-y-3 pt-1 text-sm">
              {queuePendingTarget && (
                <p className="text-foreground">
                  Sản phẩm đã chọn:{" "}
                  <strong>
                    {queuePendingTarget.productName} ({queuePendingTarget.option.label})
                  </strong>
                </p>
              )}
              {queueError ? (
                <p>{queueError.message}</p>
              ) : (
                <p className="text-muted-foreground tabular-nums">
                  Hệ thống sẽ tự động chuyển bạn sang trang thanh toán ngay khi tới lượt. Kiểm tra
                  lại sau <strong>{queueNextCheckSec}s</strong>...
                </p>
              )}
              <div className="flex flex-wrap gap-2">
                {queuePendingTarget && queuePausedOnRateLimit && (
                  <Button
                    type="button"
                    size="sm"
                    className="min-h-9"
                    onClick={() => void pollQueueOnce(queuePendingTarget)}
                  >
                    Thử lại ngay
                  </Button>
                )}
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="min-h-9"
                  onClick={() => {
                    setQueuePendingTarget(null);
                    setQueueState(null);
                    setQueueError(null);
                    setQueuePausedOnRateLimit(false);
                  }}
                >
                  {queuePendingTarget ? "Đóng hàng đợi" : "Đóng"}
                </Button>
              </div>
            </AlertDescription>
          </Alert>
        </section>
      )}

      {/* Flash sale products grid */}
      <section className="space-y-4" aria-labelledby="flash-slot-heading">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 id="flash-slot-heading" className="text-lg font-semibold text-foreground">
            Khung {activeSlot.startTime} ({activeWindowLabel})
          </h2>
          <span className="text-xs text-muted-foreground tabular-nums">
            {renderableItems.length} sản phẩm, tối đa {FLASH_SALE_RULES.maxItemsPerOrder} sản
            phẩm/đơn
          </span>
        </div>

        {renderableItems.length === 0 ? (
          <EmptyState
            icon={Zap}
            title="Khung giờ này chưa có sản phẩm ưu đãi"
            description={`Chọn khung giờ khác phía trên hoặc xem toàn bộ sản phẩm của ${brandName}.`}
            className="border border-border"
            action={
              <Button asChild className="min-h-10">
                <Link href="/products">Xem sản phẩm</Link>
              </Button>
            }
          />
        ) : (
          <div className={gridClass}>
            {renderableItems.map(({ item, product, skuOptions }, idx) => {
              const defaultOption =
                skuOptions.find((o) => o.sku.stock > 0 && o.detail.remainingQuota > 0) ??
                skuOptions.find((o) => o.sku.stock > 0) ??
                skuOptions[0] ??
                null;
              const chosenOption =
                skuOptions.find((o) => o.skuId === selectedSkuIds[item.id]) ?? defaultOption;
              const detail = chosenOption?.detail;
              const flashPrice = detail?.flashPrice ?? item.flashPrice;
              const originalPrice = detail?.originalPrice ?? item.originalPrice;
              const totalQuota = detail?.totalQuota ?? item.totalQuota;
              const limitPerBuyer = detail?.limitPerBuyer ?? item.limitPerBuyer;
              const claimed = detail ? (claimedCounts[detail.id] ?? 0) : 0;
              const liveRemaining = detail ? Math.max(0, detail.remainingQuota - claimed) : 0;
              const effectiveSkuStock = chosenOption
                ? Math.max(0, chosenOption.sku.stock - claimed)
                : 0;
              const displayQuota = resolveDisplayFlashQuota({
                remainingQuota: liveRemaining,
                totalQuota,
                skuStock: chosenOption ? effectiveSkuStock : undefined,
              });
              const upcomingQuota = resolveDisplayFlashQuota({
                remainingQuota: totalQuota,
                totalQuota,
                skuStock: chosenOption?.sku.stock,
              });
              const soldCount = Math.max(0, totalQuota - liveRemaining);
              const effectiveTotal = soldCount + displayQuota.remainingSlots;
              const soldRatio =
                effectiveTotal > 0
                  ? Math.min(100, Math.round((soldCount / effectiveTotal) * 100))
                  : 0;

              const skuOutOfStock = !chosenOption || effectiveSkuStock <= 0;
              const userLimitExhausted = isFlashSaleItemQuotaExhaustedForUser(
                detail?.id,
                flashUserRemainingById
              );
              const productHref =
                activeSlot.status === "ended"
                  ? `/products/${product.slug}`
                  : buildProductHref(product.slug, chosenOption?.skuId);
              const upcomingOpenLabel = formatUpcomingFlashOpenLabel(activeSlot, liveNowMs);
              const hoverImage = product.onModelImage ?? product.gallery[1];
              const discountTag = formatDiscountPercent(originalPrice, flashPrice);
              const singleLayout = renderableItems.length === 1;

              return (
                <Card
                  key={item.id}
                  className={cn(
                    "overflow-hidden border border-border py-0",
                    singleLayout
                      ? "grid grid-cols-1 md:grid-cols-[minmax(0,320px)_minmax(0,1fr)]"
                      : "flex flex-col"
                  )}
                >
                  <Link
                    href={productHref}
                    className="group relative block aspect-[3/4] w-full overflow-hidden bg-muted"
                  >
                    <Image
                      src={product.image}
                      alt={product.name}
                      fill
                      sizes={
                        singleLayout
                          ? "(max-width: 768px) 100vw, 40vw"
                          : "(max-width: 1023px) 50vw, 25vw"
                      }
                      priority={idx < 4}
                      className={cn(
                        "object-cover object-top transition-opacity duration-200",
                        hoverImage && "group-hover:opacity-0"
                      )}
                    />
                    {hoverImage && (
                      <Image
                        src={hoverImage}
                        alt={`${product.name} khi mặc thực tế`}
                        fill
                        sizes={
                          singleLayout
                            ? "(max-width: 768px) 100vw, 40vw"
                            : "(max-width: 1023px) 50vw, 25vw"
                        }
                        className="object-cover object-top opacity-0 transition-opacity duration-200 group-hover:opacity-100"
                      />
                    )}
                    {discountTag && (
                      <Badge
                        variant="default"
                        className="absolute top-2.5 left-2.5 font-semibold tabular-nums"
                      >
                        {discountTag}
                      </Badge>
                    )}
                  </Link>

                  <CardContent className="flex flex-1 flex-col justify-between gap-4 p-4">
                    <div className="space-y-3">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <StatusBadge tone="warning" icon={Flame}>
                          Flash Sale
                        </StatusBadge>
                        {limitPerBuyer > 0 && (
                          <Badge variant="outline" className="tabular-nums">
                            Tối đa {limitPerBuyer} suất/sản phẩm
                          </Badge>
                        )}
                      </div>

                      <Link
                        href={productHref}
                        className="line-clamp-2 block text-base leading-snug font-semibold text-foreground transition-colors hover:text-brand"
                      >
                        {product.name}
                      </Link>

                      <Money vnd={flashPrice} compareAtVnd={originalPrice} size="lg" />

                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground tabular-nums">
                          <span className="font-medium text-foreground">
                            {activeSlot.status === "ended"
                              ? `Đã kết thúc (${totalQuota} suất)`
                              : activeSlot.status === "upcoming"
                                ? `${upcomingQuota.remainingSlots} suất lúc ${activeSlot.startTime}`
                                : displayQuota.showDenominator
                                  ? `Còn ${displayQuota.remainingSlots}/${displayQuota.totalSlots} suất`
                                  : `Còn ${displayQuota.remainingSlots} suất`}
                          </span>
                          <span>
                            {activeSlot.status === "upcoming" ? "0%" : `${soldRatio}% đã bán`}
                          </span>
                        </div>
                        <Progress
                          value={activeSlot.status === "upcoming" ? 0 : soldRatio}
                          aria-label={`Tiến độ suất ưu đãi ${product.shortName}`}
                          className={cn("h-2", activeSlot.status === "ended" && "opacity-50")}
                        />
                      </div>
                    </div>

                    <div className="space-y-2.5 pt-1">
                      {activeSlot.status === "live" && (
                        <>
                          <div
                            className="flex flex-wrap gap-1.5"
                            role="group"
                            aria-label={`Chọn phân loại ưu đãi ${product.shortName}`}
                          >
                            {skuOptions.map((opt) => {
                              const optClaimed = claimedCounts[opt.detail.id] ?? 0;
                              const optDisabled =
                                opt.sku.stock - optClaimed <= 0 ||
                                opt.detail.remainingQuota - optClaimed <= 0;
                              const active = chosenOption?.skuId === opt.skuId;
                              return (
                                <Button
                                  key={opt.skuId}
                                  type="button"
                                  size="sm"
                                  variant={active ? "default" : "outline"}
                                  disabled={optDisabled}
                                  onClick={() =>
                                    setSelectedSkuIds((prev) => ({ ...prev, [item.id]: opt.skuId }))
                                  }
                                  aria-pressed={active}
                                  className={cn(
                                    "h-auto min-h-9 max-w-full px-2.5 py-1.5 text-left text-xs leading-snug whitespace-normal",
                                    optDisabled && "line-through opacity-50"
                                  )}
                                >
                                  {opt.label}
                                </Button>
                              );
                            })}
                          </div>

                          <Button
                            type="button"
                            className="h-auto min-h-10 w-full px-4 py-2 text-center leading-snug whitespace-normal"
                            disabled={
                              isShopOnVacation ||
                              !chosenOption ||
                              userLimitExhausted ||
                              liveRemaining <= 0 ||
                              skuOutOfStock ||
                              busyKey === item.id
                            }
                            onClick={() =>
                              void handleQuickFlashBuy(item, chosenOption, liveRemaining)
                            }
                          >
                            {busyKey === item.id && (
                              <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                            )}
                            <span>
                              {isShopOnVacation
                                ? "Cửa hàng đang tạm nghỉ"
                                : userLimitExhausted
                                  ? "Đã dùng hết lượt"
                                  : liveRemaining <= 0
                                    ? "Đã hết suất"
                                    : skuOutOfStock
                                      ? "Hết hàng"
                                      : busyKey === item.id
                                        ? "Đang chuyển..."
                                        : `Mua ưu đãi (${chosenOption?.label ?? ""})`}
                            </span>
                          </Button>
                        </>
                      )}

                      {activeSlot.status === "upcoming" && (
                        <div className="space-y-2">
                          <div className="flex min-h-10 items-center justify-center gap-2 rounded-md border border-border bg-muted/45 px-3 py-2 text-center text-xs font-medium text-foreground tabular-nums">
                            <Clock className="size-3.5 shrink-0 text-brand" aria-hidden="true" />
                            <span>{upcomingOpenLabel}</span>
                          </div>
                          <Button asChild variant="outline" className="min-h-10 w-full">
                            <Link href={`/products/${product.slug}`}>Xem sản phẩm</Link>
                          </Button>
                        </div>
                      )}

                      {activeSlot.status === "ended" && (
                        <Button asChild variant="outline" className="min-h-10 w-full">
                          <Link href={`/products/${product.slug}`}>Xem giá thường</Link>
                        </Button>
                      )}
                    </div>
                  </CardContent>
                </Card>
              );
            })}
          </div>
        )}
      </section>
    </SitePageFrame>
  );
}
