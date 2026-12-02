"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Bell, CheckCheck, ExternalLink, RefreshCw } from "lucide-react";
import { ApiError, api } from "@/lib/api";
import { formatDateTimeVi } from "@/lib/format";
import { cn } from "@/lib/utils";
import { EmptyState } from "@/components/app/EmptyState";
import { ErrorState } from "@/components/app/ErrorState";
import { StatusBadge } from "@/components/app/StatusBadge";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import {
  applyMarkReadLocally,
  buildMarkNotificationReadKeepaliveInit,
  getNotificationCategoryLabel,
  normalizeBuyerNotificationsResponse,
  reconcileNotificationMarkRead,
  type BuyerNotificationCategory,
  type BuyerNotificationItem,
  type BuyerNotificationsState,
} from "@/features/account/accountTypes";

type NotificationFilter = "ALL" | BuyerNotificationCategory;

const FILTER_OPTIONS: ReadonlyArray<{ value: NotificationFilter; label: string }> = [
  { value: "ALL", label: "Tất cả" },
  { value: "ORDER", label: "Đơn hàng" },
  { value: "PROMOTION", label: "Khuyến mãi" },
  { value: "SYSTEM", label: "Hệ thống" },
];

const EMPTY_STATE: BuyerNotificationsState = {
  items: [],
  unreadCount: 0,
  total: 0,
  page: 1,
  pageSize: 20,
};

function categoryTone(category: BuyerNotificationCategory): "info" | "warning" | "neutral" {
  if (category === "ORDER") return "info";
  if (category === "PROMOTION") return "warning";
  return "neutral";
}

export interface SiteNotificationSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onUnreadCountChange: (count: number) => void;
  /** Configured platform root origin or hostname (passed from server config). */
  rootHost?: string;
}

export function SiteNotificationSheet({
  open,
  onOpenChange,
  onUnreadCountChange,
  rootHost,
}: SiteNotificationSheetProps) {
  const router = useRouter();
  const [filter, setFilter] = useState<NotificationFilter>("ALL");
  const [state, setState] = useState<BuyerNotificationsState>(EMPTY_STATE);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [markingIds, setMarkingIds] = useState<ReadonlySet<string>>(() => new Set());
  const [markingAll, setMarkingAll] = useState(false);
  const seqRef = useRef(0);
  const mutationSeqRef = useRef(0);
  const markingIdsRef = useRef<Map<string, number>>(new Map());
  const stateRef = useRef<BuyerNotificationsState>(state);
  stateRef.current = state;
  const hasSyncedUnreadRef = useRef(false);

  useEffect(() => {
    if (!hasSyncedUnreadRef.current) return;
    onUnreadCountChange(state.unreadCount);
  }, [onUnreadCountChange, state.unreadCount]);

  const loadNotifications = useCallback(
    async (category: NotificationFilter) => {
      const seq = ++seqRef.current;
      mutationSeqRef.current += 1;
      markingIdsRef.current.clear();
      setMarkingIds(new Set());
      setLoading(true);
      setError(null);
      try {
        const qs = new URLSearchParams({ page: "1", page_size: "20" });
        if (category !== "ALL") qs.set("category", category);
        const res = await api<unknown>(`/api/notifications?${qs.toString()}`);
        if (seq !== seqRef.current) return;
        const currentHost = typeof window !== "undefined" ? window.location.host : undefined;
        const currentProtocol =
          typeof window !== "undefined" ? window.location.protocol : undefined;
        const normalized = normalizeBuyerNotificationsResponse(res, {
          currentHost,
          currentProtocol,
          rootHost,
        });
        hasSyncedUnreadRef.current = true;
        setState(normalized);
      } catch (err) {
        if (seq !== seqRef.current) return;
        setError(
          err instanceof ApiError
            ? err.message
            : "Không thể tải danh sách thông báo lúc này. Vui lòng thử lại."
        );
      } finally {
        if (seq === seqRef.current) setLoading(false);
      }
    },
    [rootHost]
  );

  useEffect(() => {
    if (!open) return;
    void loadNotifications(filter);
  }, [open, filter, loadNotifications]);

  const handleSelectFilter = useCallback(
    (nextFilter: NotificationFilter) => {
      if (filter === nextFilter) return;
      seqRef.current += 1;
      mutationSeqRef.current += 1;
      markingIdsRef.current.clear();
      setMarkingIds(new Set());
      setFilter(nextFilter);
    },
    [filter]
  );

  const handleMarkOneRead = useCallback(
    async (item: BuyerNotificationItem) => {
      if (item.isRead || markingIdsRef.current.has(item.id) || markingAll) return;
      const startedSeq = seqRef.current;
      const mutationSeq = ++mutationSeqRef.current;
      markingIdsRef.current.set(item.id, mutationSeq);
      setMarkingIds(new Set(markingIdsRef.current.keys()));
      hasSyncedUnreadRef.current = true;
      setState((curr) => applyMarkReadLocally(curr, { notificationIds: [item.id] }));

      const releaseMarkingId = () => {
        if (markingIdsRef.current.get(item.id) === mutationSeq) {
          markingIdsRef.current.delete(item.id);
          setMarkingIds(new Set(markingIdsRef.current.keys()));
        }
      };

      try {
        const res = await api<{ updated_count: number; unread_count: number }>(
          "/api/notifications/read",
          {
            method: "POST",
            body: { notification_ids: [item.id], mark_all: false },
          }
        );
        releaseMarkingId();
        setState((curr) =>
          reconcileNotificationMarkRead(curr, {
            startedSeq,
            currentSeq: seqRef.current,
            mutationSeq,
            latestMutationSeq: mutationSeqRef.current,
            hasOtherInFlight: startedSeq === seqRef.current && markingIdsRef.current.size > 0,
            notificationIds: [item.id],
            phase: "confirm",
            serverUnreadCount: res.unread_count,
          })
        );
      } catch {
        releaseMarkingId();
        setState((curr) =>
          reconcileNotificationMarkRead(curr, {
            startedSeq,
            currentSeq: seqRef.current,
            mutationSeq,
            latestMutationSeq: mutationSeqRef.current,
            notificationIds: [item.id],
            phase: "revert",
          })
        );
      } finally {
        releaseMarkingId();
      }
    },
    [markingAll]
  );

  const handleMarkAllRead = useCallback(async () => {
    const snapshot = stateRef.current;
    if (markingAll || snapshot.unreadCount === 0) return;
    const startedSeq = ++seqRef.current;
    const mutationSeq = ++mutationSeqRef.current;
    markingIdsRef.current.clear();
    setMarkingIds(new Set());
    const unreadIds = snapshot.items.filter((it) => !it.isRead).map((it) => it.id);
    const prevUnreadCount = snapshot.unreadCount;
    setMarkingAll(true);
    setError(null);
    hasSyncedUnreadRef.current = true;
    setState((curr) => applyMarkReadLocally(curr, { markAll: true, serverUnreadCount: 0 }));
    try {
      const res = await api<{ updated_count: number; unread_count: number }>(
        "/api/notifications/read",
        {
          method: "POST",
          body: { mark_all: true },
        }
      );
      setState((curr) =>
        reconcileNotificationMarkRead(curr, {
          startedSeq,
          currentSeq: seqRef.current,
          mutationSeq,
          latestMutationSeq: mutationSeqRef.current,
          markAll: true,
          phase: "confirm",
          serverUnreadCount: res.unread_count,
        })
      );
    } catch (err) {
      setState((curr) =>
        reconcileNotificationMarkRead(curr, {
          startedSeq,
          currentSeq: seqRef.current,
          mutationSeq,
          latestMutationSeq: mutationSeqRef.current,
          notificationIds: unreadIds,
          phase: "revert",
          minimumUnreadCount: prevUnreadCount,
        })
      );
      if (seqRef.current === startedSeq) {
        setError(
          err instanceof ApiError
            ? err.message
            : "Không thể đánh dấu tất cả đã đọc. Vui lòng thử lại."
        );
      }
    } finally {
      setMarkingAll(false);
    }
  }, [markingAll]);

  const handleOpenNotification = useCallback(
    (item: BuyerNotificationItem) => {
      if (!item.link) {
        if (!item.isRead) void handleMarkOneRead(item);
        return;
      }
      if (item.link.startsWith("/")) {
        if (!item.isRead) void handleMarkOneRead(item);
        onOpenChange(false);
        router.push(item.link);
        return;
      }
      if (/^https?:\/\//i.test(item.link)) {
        if (!item.isRead) {
          mutationSeqRef.current += 1;
          hasSyncedUnreadRef.current = true;
          setState((curr) => applyMarkReadLocally(curr, { notificationIds: [item.id] }));
          void fetch(
            "/api/notifications/read",
            buildMarkNotificationReadKeepaliveInit(item.id)
          ).catch(() => {});
        }
        onOpenChange(false);
        window.location.assign(item.link);
      }
    },
    [handleMarkOneRead, onOpenChange, router]
  );

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="right"
        className="flex w-full max-w-[420px] flex-col gap-0 p-0"
        aria-label="Trung tâm thông báo"
      >
        <SheetHeader className="space-y-3 border-b border-border px-4 py-4 pr-12">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <SheetTitle className="text-base font-semibold">Thông báo</SheetTitle>
              <SheetDescription className="text-xs">
                {state.unreadCount > 0 ? (
                  <>
                    Có <strong className="tabular-nums">{state.unreadCount}</strong> thông báo chưa
                    đọc
                  </>
                ) : (
                  "Bạn đã xem hết thông báo mới."
                )}
              </SheetDescription>
            </div>
            <div className="flex items-center gap-1.5">
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="size-10 sm:size-8"
                disabled={loading || markingAll}
                onClick={() => void loadNotifications(filter)}
                aria-label="Làm mới thông báo"
              >
                <RefreshCw className={cn("size-4", loading && "animate-spin")} aria-hidden="true" />
              </Button>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                className="min-h-10 px-2.5 text-xs shadow-none sm:min-h-8"
                disabled={state.unreadCount === 0 || markingAll || loading}
                onClick={() => void handleMarkAllRead()}
              >
                <CheckCheck className="size-3.5" aria-hidden="true" />
                <span>{markingAll ? "Đang cập nhật..." : "Đọc tất cả"}</span>
              </Button>
            </div>
          </div>

          <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Lọc nhóm thông báo">
            {FILTER_OPTIONS.map((opt) => {
              const active = filter === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => handleSelectFilter(opt.value)}
                  className={cn(
                    "inline-flex min-h-10 items-center rounded-full border px-3 text-xs font-medium transition-colors sm:min-h-8",
                    active
                      ? "border-primary bg-primary text-primary-foreground"
                      : "border-border bg-background text-muted-foreground hover:bg-accent hover:text-foreground"
                  )}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </SheetHeader>

        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
          {loading && state.items.length === 0 ? (
            <div className="space-y-2.5" aria-busy="true" aria-label="Đang tải thông báo">
              <Skeleton className="h-20 w-full rounded-lg" />
              <Skeleton className="h-20 w-full rounded-lg" />
              <Skeleton className="h-20 w-full rounded-lg" />
            </div>
          ) : error && state.items.length === 0 ? (
            <ErrorState
              title="Không thể tải thông báo"
              description={error}
              onRetry={() => void loadNotifications(filter)}
              className="border border-border shadow-none"
            />
          ) : state.items.length === 0 ? (
            <EmptyState
              icon={Bell}
              title="Chưa có thông báo"
              description="Cập nhật đơn hàng, ưu đãi và thông báo tài khoản sẽ xuất hiện tại đây."
              className="border border-border py-10 shadow-none"
            />
          ) : (
            <ul className="space-y-2" aria-label="Danh sách thông báo">
              {state.items.map((item) => {
                const isExternalRoot = Boolean(item.link && /^https?:\/\//i.test(item.link));
                return (
                  <li
                    key={item.id}
                    className={cn(
                      "rounded-lg border border-border p-3 transition-colors",
                      item.isRead ? "bg-card" : "bg-accent/45"
                    )}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                        {!item.isRead && (
                          <span
                            className="size-2 shrink-0 rounded-full bg-brand"
                            aria-label="Chưa đọc"
                          />
                        )}
                        <StatusBadge tone={categoryTone(item.category)}>
                          {getNotificationCategoryLabel(item.category)}
                        </StatusBadge>
                        {item.siteLabel && (
                          <StatusBadge tone="neutral">{item.siteLabel}</StatusBadge>
                        )}
                      </div>
                      {item.createdAt && (
                        <span className="text-[11px] text-muted-foreground tabular-nums">
                          {formatDateTimeVi(item.createdAt)}
                        </span>
                      )}
                    </div>

                    <p
                      className={cn(
                        "mt-2 text-sm leading-snug text-foreground",
                        item.isRead ? "font-medium" : "font-semibold"
                      )}
                    >
                      {item.title}
                    </p>
                    {item.body && (
                      <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                        {item.body}
                      </p>
                    )}

                    {(item.link || !item.isRead) && (
                      <div className="mt-2.5 flex flex-wrap items-center gap-2">
                        {item.link && (
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            className="min-h-10 gap-1.5 text-xs shadow-none sm:min-h-8"
                            onClick={() => void handleOpenNotification(item)}
                          >
                            <span>Xem chi tiết</span>
                            {isExternalRoot && (
                              <ExternalLink className="size-3.5" aria-hidden="true" />
                            )}
                          </Button>
                        )}
                        {!item.isRead && (
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            className="min-h-10 text-xs text-muted-foreground sm:min-h-8"
                            disabled={markingIds.has(item.id) || markingAll || loading}
                            onClick={() => void handleMarkOneRead(item)}
                          >
                            Đánh dấu đã đọc
                          </Button>
                        )}
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <div className="shrink-0 border-t border-border bg-card px-4 py-3">
          <Button
            asChild
            variant="ghost"
            className="min-h-10 w-full justify-center text-xs font-semibold text-brand"
          >
            <Link href="/account?tab=notifications" onClick={() => onOpenChange(false)}>
              Xem tất cả &amp; cài đặt thông báo
            </Link>
          </Button>
        </div>
      </SheetContent>
    </Sheet>
  );
}
