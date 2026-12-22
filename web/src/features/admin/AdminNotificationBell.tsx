"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { Bell, CheckCheck } from "lucide-react";
import { toast } from "sonner";
import { EmptyState, ErrorState } from "@/components/app";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import {
  NOTIFICATION_PAGE_SIZE,
  bellBadgeReserveClass,
  formatBellAriaLabel,
  formatBellBadge,
  loadNextNotifications,
  normalizeSellerNotifications,
  type SellerNotification,
} from "@/features/seller/sellerReturns";
import { useVisibleRefresh } from "@/hooks/use-visible-refresh";
import { api, getErrorMessage } from "@/lib/api";
import { formatDateTimeVi, formatInt } from "@/lib/format";
import { cn } from "@/lib/utils";

const fetchPage = (page: number, pageSize: number) =>
  api<unknown>(`/api/admin/notifications?page=${page}&page_size=${pageSize}`);

/** The bell in the admin top bar: how many notifications are unread, and the list behind it. */
export function AdminNotificationBell() {
  const [open, setOpen] = useState(false);
  const [unread, setUnread] = useState(0);
  const [list, setList] = useState<Awaited<ReturnType<typeof loadNextNotifications>> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const refreshUnread = () => {
    fetchPage(1, 1)
      .then((res) => setUnread(normalizeSellerNotifications(res).unreadCount))
      .catch(() => {
        // Keep the last known count; opening the panel reports the error.
      });
  };
  useEffect(refreshUnread, []);
  useVisibleRefresh(refreshUnread, true);

  /** Loads what follows `shown` (none = the first page). */
  const load = async (shown: readonly SellerNotification[]) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const next = await loadNextNotifications(shown, (page) =>
        fetchPage(page, NOTIFICATION_PAGE_SIZE)
      );
      setList(next);
      setUnread(next.unreadCount);
    } catch (err) {
      const message = getErrorMessage(err, "Không thể tải thông báo. Vui lòng thử lại.");
      if (list) toast(message);
      else setError(message);
    } finally {
      setBusy(false);
    }
  };

  /** Marks one notification as read, or all of them when no id is given. */
  const markRead = async (id?: string) => {
    setBusy(true);
    try {
      const res = await api<{ unread_count: number }>("/api/admin/notifications/read", {
        method: "POST",
        body: id ? { notification_ids: [id] } : { mark_all: true },
      });
      setUnread(res.unread_count);
      setList(
        (prev) =>
          prev && {
            ...prev,
            items: prev.items.map((n) => (!id || n.id === id ? { ...n, is_read: true } : n)),
          }
      );
    } catch (err) {
      toast(getErrorMessage(err, "Không thể đánh dấu đã đọc. Vui lòng thử lại."));
    } finally {
      setBusy(false);
    }
  };

  const badge = formatBellBadge(unread);

  return (
    <Sheet
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) void load([]);
      }}
    >
      <SheetTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label={formatBellAriaLabel(unread)}
          className={cn(
            "size-10 shrink-0 text-topbar-foreground hover:bg-topbar-input hover:text-white md:size-8",
            bellBadgeReserveClass(badge)
          )}
        >
          <span className="relative inline-flex items-center justify-center">
            <Bell className="size-4" aria-hidden="true" />
            {badge ? (
              <span
                aria-hidden="true"
                className="pointer-events-none absolute -top-2 left-2.5 inline-flex min-w-4 items-center justify-center rounded-full bg-brand px-1 text-xs leading-4 font-semibold text-brand-foreground tabular-nums"
              >
                {badge}
              </span>
            ) : null}
          </span>
        </Button>
      </SheetTrigger>

      <SheetContent className="w-full max-w-md gap-0 sm:max-w-md">
        <SheetHeader className="flex-row flex-wrap items-center justify-between gap-2 border-b border-border pr-14">
          <div>
            <SheetTitle>Thông báo</SheetTitle>
            <SheetDescription className="text-xs">
              {unread > 0
                ? `Có ${formatInt(unread)} thông báo chưa đọc`
                : list
                  ? "Bạn đã xem hết thông báo mới."
                  : "Phiếu hỗ trợ và khiếu nại"}
            </SheetDescription>
          </div>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            className="min-h-10 sm:min-h-8"
            disabled={busy || unread === 0}
            onClick={() => void markRead()}
          >
            <CheckCheck className="size-3.5" aria-hidden="true" />
            Đọc tất cả
          </Button>
        </SheetHeader>

        <div className="min-h-0 flex-1 space-y-2 overflow-y-auto p-4" aria-busy={busy}>
          {error ? (
            <ErrorState
              title="Không thể tải thông báo"
              description={error}
              onRetry={() => void load([])}
            />
          ) : !list ? (
            <>
              <Skeleton className="h-24 w-full rounded-xl" />
              <Skeleton className="h-24 w-full rounded-xl" />
              <Skeleton className="h-24 w-full rounded-xl" />
            </>
          ) : list.items.length === 0 ? (
            <EmptyState
              icon={Bell}
              title="Chưa có thông báo"
              description="Phiếu hỗ trợ mới và khiếu nại cần xử lý sẽ hiện ở đây."
            />
          ) : (
            <ul className="space-y-2">
              {list.items.map((n) => (
                <li
                  key={n.id}
                  className={cn("rounded-xl p-3 shadow-card", n.is_read ? "bg-card" : "bg-muted")}
                >
                  <div className="flex items-start gap-2">
                    <p
                      className={cn(
                        "min-w-0 flex-1 text-sm break-words text-foreground",
                        n.is_read ? "font-medium" : "font-semibold"
                      )}
                    >
                      {n.title}
                    </p>
                    {n.is_read ? null : (
                      <span
                        role="img"
                        aria-label="Chưa đọc"
                        className="mt-1.5 size-2 shrink-0 rounded-full bg-brand"
                      />
                    )}
                  </div>
                  {n.body ? (
                    <p className="mt-1 text-sm break-words text-muted-foreground">{n.body}</p>
                  ) : null}
                  <p className="mt-1 text-xs text-muted-foreground tabular-nums">
                    {formatDateTimeVi(n.created_at)}
                  </p>
                  {n.link || !n.is_read ? (
                    <div className="mt-2 flex flex-wrap gap-2">
                      {n.link ? (
                        <Button asChild variant="outline" size="sm" className="min-h-10 sm:min-h-8">
                          <Link
                            href={n.link}
                            prefetch={false}
                            onClick={() => {
                              setOpen(false);
                              if (!n.is_read) void markRead(n.id);
                            }}
                          >
                            Xem chi tiết
                          </Link>
                        </Button>
                      ) : null}
                      {n.is_read ? null : (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="min-h-10 sm:min-h-8"
                          disabled={busy}
                          onClick={() => void markRead(n.id)}
                        >
                          Đánh dấu đã đọc
                        </Button>
                      )}
                    </div>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
          {list?.hasMore && !error ? (
            <Button
              type="button"
              variant="outline"
              className="min-h-10 w-full"
              disabled={busy}
              onClick={() => void load(list.items)}
            >
              Xem thêm thông báo
            </Button>
          ) : null}
        </div>
      </SheetContent>
    </Sheet>
  );
}
