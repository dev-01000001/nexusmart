"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  ChevronLeft,
  ChevronRight,
  MessageSquare,
  RefreshCw,
  ShieldAlert,
  ThumbsDown,
  ThumbsUp,
  Ticket,
} from "lucide-react";
import { EmptyState, ErrorState, MetricStrip, StatusBadge } from "@/components/app";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Separator } from "@/components/ui/separator";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { useSellerContext } from "@/features/seller/SellerShell";
import { api, getErrorMessage } from "@/lib/api";
import { formatDateTimeVi, formatInt, formatPercent } from "@/lib/format";
import { cn } from "@/lib/utils";
import {
  getHandoffTicketStatusMeta,
  normalizeConversationDetail,
  normalizeConversationsPage,
  normalizeHandoffTicketItem,
  type AssistantConversationDetail,
  type AssistantConversationsPage,
  type ConversationFilter,
  type TicketUpdateStatus,
} from "./assistantHelpers";

const DAY_OPTIONS: ReadonlyArray<{ value: 7 | 30 | 90; label: string }> = [
  { value: 7, label: "7 ngày" },
  { value: 30, label: "30 ngày" },
  { value: 90, label: "90 ngày" },
];

const FILTER_OPTIONS: ReadonlyArray<{ value: ConversationFilter; label: string }> = [
  { value: "", label: "Tất cả" },
  { value: "handed_off", label: "Đã chuyển cho nhân viên" },
  { value: "disliked", label: "Khách hàng chưa hài lòng" },
  { value: "blocked", label: "Bị chặn" },
];

const PAGE_SIZE = 20;

function formatTicketCode(code: string): string {
  const clean = code.trim();
  if (!clean) return "";
  return clean.startsWith("#") ? clean : `#${clean}`;
}

export interface AssistantConversationsTabProps {
  active: boolean;
}

export function AssistantConversationsTab({ active }: AssistantConversationsTabProps) {
  const { showToast } = useSellerContext();

  const [days, setDays] = useState<7 | 30 | 90>(30);
  const [filter, setFilter] = useState<ConversationFilter>("");
  const [page, setPage] = useState(1);

  const [data, setData] = useState<AssistantConversationsPage | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hasLoadedOnce, setHasLoadedOnce] = useState(false);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<AssistantConversationDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);

  const [ticketUpdating, setTicketUpdating] = useState<TicketUpdateStatus | null>(null);
  const [ticketError, setTicketError] = useState("");

  const [isDesktop, setIsDesktop] = useState(true);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const mq = window.matchMedia("(min-width: 1024px)");
    const sync = () => setIsDesktop(mq.matches);
    sync();
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, []);

  const loadConversations = useCallback(
    async (signal?: AbortSignal) => {
      setLoading(true);
      setError(null);
      try {
        const params = new URLSearchParams({
          days: String(days),
          page: String(page),
          page_size: String(PAGE_SIZE),
        });
        if (filter) params.set("filter", filter);
        const raw = await api<unknown>(`/api/seller/assistant/conversations?${params.toString()}`, {
          signal,
        });
        if (signal?.aborted) return;
        setData(normalizeConversationsPage(raw));
        setHasLoadedOnce(true);
      } catch (err) {
        if (signal?.aborted) return;
        setError(
          getErrorMessage(err, "Không thể tải danh sách hội thoại Trợ lý AI. Vui lòng thử lại.")
        );
      } finally {
        if (!signal?.aborted) setLoading(false);
      }
    },
    [days, filter, page]
  );

  useEffect(() => {
    if (!active && !hasLoadedOnce) return;
    const ctrl = new AbortController();
    void loadConversations(ctrl.signal);
    return () => ctrl.abort();
  }, [active, hasLoadedOnce, loadConversations]);

  const loadConversationDetail = useCallback(async (id: string, signal?: AbortSignal) => {
    setDetailLoading(true);
    setDetailError(null);
    setTicketError("");
    try {
      const raw = await api<unknown>(
        `/api/seller/assistant/conversations/${encodeURIComponent(id)}`,
        { signal }
      );
      if (signal?.aborted) return;
      const normalized = normalizeConversationDetail(raw);
      if (!normalized) {
        setDetail(null);
        setDetailError(
          "Không tìm thấy nội dung hội thoại này. Vui lòng tải lại danh sách hoặc chọn hội thoại khác."
        );
      } else {
        setDetail(normalized);
      }
    } catch (err) {
      if (signal?.aborted) return;
      setDetail(null);
      setDetailError(getErrorMessage(err, "Không thể tải chi tiết hội thoại. Vui lòng thử lại."));
    } finally {
      if (!signal?.aborted) setDetailLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!selectedId) {
      setDetail(null);
      setDetailError(null);
      setTicketError("");
      return;
    }
    const ctrl = new AbortController();
    void loadConversationDetail(selectedId, ctrl.signal);
    return () => ctrl.abort();
  }, [selectedId, loadConversationDetail]);

  const handleUpdateTicketStatus = async (ticketId: string, nextStatus: TicketUpdateStatus) => {
    if (!ticketId || ticketUpdating) return;
    setTicketUpdating(nextStatus);
    setTicketError("");
    try {
      const raw = await api<unknown>(
        `/api/seller/assistant/tickets/${encodeURIComponent(ticketId)}`,
        {
          method: "PATCH",
          body: { status: nextStatus },
        }
      );
      const updatedTicket = normalizeHandoffTicketItem(raw);
      const resolvedStatus = updatedTicket.status || nextStatus;

      setDetail((prev) => {
        if (!prev || prev.conversation.ticket_id !== ticketId) return prev;
        return {
          ...prev,
          conversation: {
            ...prev.conversation,
            ticket_status: resolvedStatus,
          },
        };
      });

      setData((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          items: prev.items.map((item) =>
            item.ticket_id === ticketId ? { ...item, ticket_status: resolvedStatus } : item
          ),
        };
      });

      showToast(
        resolvedStatus === "resolved"
          ? "Đã chuyển phiếu hỗ trợ sang trạng thái Đã xong."
          : "Đã chuyển phiếu hỗ trợ sang trạng thái Đang xử lý."
      );
    } catch (err) {
      setTicketError(
        getErrorMessage(err, "Không thể cập nhật trạng thái phiếu hỗ trợ. Vui lòng thử lại.")
      );
    } finally {
      setTicketUpdating(null);
    }
  };

  const stats = data?.stats;
  const items = data?.items ?? [];
  const total = data?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const rangeStart = total === 0 ? 0 : (page - 1) * PAGE_SIZE + 1;
  const rangeEnd = Math.min(total, page * PAGE_SIZE);

  const detailContent = (
    <ConversationDetailBody
      loading={detailLoading}
      error={detailError}
      detail={detail}
      ticketUpdating={ticketUpdating}
      ticketError={ticketError}
      onRetry={selectedId ? () => void loadConversationDetail(selectedId) : undefined}
      onUpdateTicket={(ticketId, status) => void handleUpdateTicketStatus(ticketId, status)}
    />
  );

  return (
    <div className="space-y-4">
      {/* Top toolbar: days window + refresh */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div
          role="group"
          aria-label="Chọn khoảng thời gian thống kê hội thoại"
          className="inline-flex items-center gap-1 rounded-md border border-border bg-card p-1 shadow-card"
        >
          {DAY_OPTIONS.map((opt) => {
            const isSelected = days === opt.value;
            return (
              <Button
                key={opt.value}
                type="button"
                size="sm"
                variant={isSelected ? "secondary" : "ghost"}
                aria-pressed={isSelected}
                onClick={() => {
                  setDays(opt.value);
                  setPage(1);
                }}
                className={cn(
                  "min-h-10 px-2.5 text-sm md:h-8 md:min-h-0",
                  isSelected && "font-semibold"
                )}
              >
                {opt.label}
              </Button>
            );
          })}
        </div>

        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={loading}
          onClick={() => void loadConversations()}
          className="min-h-10 md:min-h-8"
        >
          <RefreshCw className="size-4" aria-hidden="true" />
          <span>{loading ? "Đang tải..." : "Tải lại"}</span>
        </Button>
      </div>

      {/* 4 KPI metrics */}
      {loading && !data ? (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Skeleton className="h-20 w-full rounded-xl" />
          <Skeleton className="h-20 w-full rounded-xl" />
          <Skeleton className="h-20 w-full rounded-xl" />
          <Skeleton className="h-20 w-full rounded-xl" />
        </div>
      ) : stats ? (
        <section aria-label="Thống kê hội thoại Trợ lý AI">
          <MetricStrip
            items={[
              {
                label: "Số hội thoại",
                value: formatInt(stats.conversations),
              },
              {
                label: "Tỷ lệ chuyển cho nhân viên cửa hàng",
                value: formatPercent(stats.handoff_rate_pct, 1, false),
                hint: `${formatInt(stats.handed_off)} hội thoại`,
              },
              {
                label: "Tỷ lệ khách hàng hài lòng",
                value:
                  stats.feedback_total > 0
                    ? formatPercent(stats.helpful_rate_pct, 1, false)
                    : "Chưa có",
                hint: `${formatInt(stats.helpful)}/${formatInt(stats.feedback_total)} đánh giá`,
              },
              {
                label: "Số câu bị chặn",
                value: formatInt(stats.blocked),
              },
            ]}
          />
        </section>
      ) : null}

      {/* Filter buttons */}
      <div
        role="group"
        aria-label="Lọc danh sách hội thoại"
        className="flex flex-wrap items-center gap-2"
      >
        {FILTER_OPTIONS.map((opt) => {
          const isSelected = filter === opt.value;
          return (
            <Button
              key={opt.value || "all"}
              type="button"
              size="sm"
              variant={isSelected ? "default" : "outline"}
              aria-pressed={isSelected}
              onClick={() => {
                setFilter(opt.value);
                setPage(1);
              }}
              className="min-h-10 md:min-h-8"
            >
              {opt.label}
            </Button>
          );
        })}
      </div>

      {/* Main 2-column area on desktop (list + side panel); mobile uses Sheet */}
      {error ? (
        <ErrorState
          title="Không thể tải danh sách hội thoại"
          description={error}
          onRetry={() => void loadConversations()}
        />
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)] lg:items-start">
          {/* Conversation list */}
          <Card className="min-w-0">
            <CardHeader>
              <CardTitle>Danh sách hội thoại</CardTitle>
              <CardDescription className="tabular-nums">
                {total > 0
                  ? `Hiển thị ${formatInt(rangeStart)}–${formatInt(rangeEnd)} trên ${formatInt(total)} hội thoại`
                  : "Theo dõi câu hỏi khách hàng và trạng thái phiếu hỗ trợ"}
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              {loading && items.length === 0 ? (
                <div className="space-y-2.5">
                  <Skeleton className="h-20 w-full rounded-md" />
                  <Skeleton className="h-20 w-full rounded-md" />
                  <Skeleton className="h-20 w-full rounded-md" />
                </div>
              ) : items.length === 0 ? (
                <EmptyState
                  icon={MessageSquare}
                  title="Chưa có hội thoại nào trong khoảng này."
                  description="Khi khách hàng nhắn tin với Trợ lý AI trên website, hội thoại sẽ hiển thị tại đây."
                />
              ) : (
                <ul className="space-y-2" aria-label="Hội thoại giữa khách hàng và Trợ lý AI">
                  {items.map((item) => {
                    const isSelected = selectedId === item.id;
                    const ticketMeta = item.handed_off
                      ? getHandoffTicketStatusMeta(item.ticket_status)
                      : null;
                    return (
                      <li key={item.id}>
                        <button
                          type="button"
                          onClick={() => setSelectedId(item.id)}
                          aria-current={isSelected ? "true" : undefined}
                          className={cn(
                            "flex w-full flex-col gap-2 rounded-md border p-3 text-left transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
                            isSelected
                              ? "border-brand bg-secondary/50"
                              : "border-border bg-card hover:bg-muted/40"
                          )}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="truncate text-sm font-semibold text-foreground">
                              {item.customer_label}
                            </span>
                            <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                              {item.last_message_at ? formatDateTimeVi(item.last_message_at) : ""}
                            </span>
                          </div>

                          <p className="line-clamp-2 text-sm text-muted-foreground break-words">
                            {item.first_question || "Hội thoại không có nội dung mở đầu."}
                          </p>

                          <div className="flex flex-wrap items-center gap-1.5 text-xs">
                            <span className="text-muted-foreground tabular-nums">
                              {formatInt(item.message_count)} tin nhắn
                            </span>

                            {item.handed_off && ticketMeta ? (
                              <>
                                <StatusBadge tone={ticketMeta.tone}>
                                  {item.ticket_code
                                    ? `${formatTicketCode(item.ticket_code)} · ${ticketMeta.label}`
                                    : ticketMeta.label}
                                </StatusBadge>
                              </>
                            ) : null}

                            {item.disliked ? (
                              <Badge variant="warning">
                                <ThumbsDown aria-hidden="true" />
                                Chưa hài lòng
                              </Badge>
                            ) : null}

                            {item.blocked ? (
                              <StatusBadge tone="critical" icon={ShieldAlert}>
                                Bị chặn
                              </StatusBadge>
                            ) : null}
                          </div>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}

              {/* Pagination */}
              {total > PAGE_SIZE ? (
                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
                  <span className="text-xs text-muted-foreground tabular-nums">
                    Trang {formatInt(page)} / {formatInt(totalPages)}
                  </span>
                  <div className="flex items-center gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={page <= 1 || loading}
                      onClick={() => setPage((p) => Math.max(1, p - 1))}
                      className="min-h-10 md:min-h-8"
                    >
                      <ChevronLeft className="size-4" aria-hidden="true" />
                      <span>Trước</span>
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={page >= totalPages || loading}
                      onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                      className="min-h-10 md:min-h-8"
                    >
                      <span>Sau</span>
                      <ChevronRight className="size-4" aria-hidden="true" />
                    </Button>
                  </div>
                </div>
              ) : null}
            </CardContent>
          </Card>

          {/* Desktop detail side panel */}
          <div className="sticky top-20 hidden min-w-0 lg:block">
            <Card className="max-h-[calc(100svh-6rem)] overflow-y-auto">
              <CardHeader>
                <CardTitle>Chi tiết hội thoại</CardTitle>
                <CardDescription>
                  Nội dung email và số điện thoại đã được che tự động khi lưu.
                </CardDescription>
              </CardHeader>
              <CardContent>
                {selectedId ? (
                  detailContent
                ) : (
                  <div className="rounded-md border border-dashed border-border bg-muted/30 p-6 text-center text-sm text-muted-foreground">
                    Chọn một hội thoại bên trái để xem nội dung trao đổi và cập nhật phiếu hỗ trợ.
                  </div>
                )}
              </CardContent>
            </Card>
          </div>
        </div>
      )}

      {/* Mobile / tablet Sheet for conversation detail */}
      {!isDesktop ? (
        <Sheet
          open={Boolean(selectedId)}
          onOpenChange={(open) => {
            if (!open) setSelectedId(null);
          }}
        >
          <SheetContent side="right" className="flex w-full flex-col gap-0 p-0 sm:max-w-lg">
            <SheetHeader className="border-b border-border pr-12">
              <SheetTitle>{detail?.conversation.customer_label || "Chi tiết hội thoại"}</SheetTitle>
              <SheetDescription>
                Nội dung email và số điện thoại đã được che tự động khi lưu.
              </SheetDescription>
            </SheetHeader>
            <div className="flex-1 overflow-y-auto p-4">{detailContent}</div>
          </SheetContent>
        </Sheet>
      ) : null}
    </div>
  );
}

interface ConversationDetailBodyProps {
  loading: boolean;
  error: string | null;
  detail: AssistantConversationDetail | null;
  ticketUpdating: TicketUpdateStatus | null;
  ticketError: string;
  onRetry?: () => void;
  onUpdateTicket: (ticketId: string, status: TicketUpdateStatus) => void;
}

function ConversationDetailBody({
  loading,
  error,
  detail,
  ticketUpdating,
  ticketError,
  onRetry,
  onUpdateTicket,
}: ConversationDetailBodyProps) {
  if (loading) {
    return (
      <div className="space-y-3">
        <Skeleton className="h-16 w-full rounded-md" />
        <Skeleton className="h-20 w-4/5 rounded-xl" />
        <Skeleton className="ml-auto h-24 w-4/5 rounded-xl" />
        <Skeleton className="h-16 w-3/4 rounded-xl" />
      </div>
    );
  }

  if (error) {
    return (
      <ErrorState title="Không thể tải chi tiết hội thoại" description={error} onRetry={onRetry} />
    );
  }

  if (!detail) return null;

  const { conversation, messages } = detail;
  const ticketMeta = getHandoffTicketStatusMeta(conversation.ticket_status);
  const currentTicketStatus = conversation.ticket_status.trim().toLowerCase();
  const canMarkInProgress =
    Boolean(conversation.ticket_id) &&
    currentTicketStatus !== "in_progress" &&
    currentTicketStatus !== "resolved" &&
    currentTicketStatus !== "closed";
  const canMarkResolved =
    Boolean(conversation.ticket_id) &&
    currentTicketStatus !== "resolved" &&
    currentTicketStatus !== "closed";

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
        <div>
          <div className="font-semibold text-foreground">{conversation.customer_label}</div>
          <div className="text-xs text-muted-foreground tabular-nums">
            {conversation.started_at
              ? `Bắt đầu lúc ${formatDateTimeVi(conversation.started_at)}`
              : ""}
            {conversation.started_at ? " · " : ""}
            {formatInt(conversation.message_count)} tin nhắn
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {conversation.disliked ? (
            <Badge variant="warning">
              <ThumbsDown aria-hidden="true" />
              Chưa hài lòng
            </Badge>
          ) : null}
          {conversation.blocked ? (
            <StatusBadge tone="critical" icon={ShieldAlert}>
              Bị chặn
            </StatusBadge>
          ) : null}
        </div>
      </div>

      {/* Handoff ticket panel */}
      {conversation.handed_off || conversation.ticket_id ? (
        <div className="space-y-3 rounded-md border border-border bg-muted/40 p-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <Ticket className="size-4 text-muted-foreground" aria-hidden="true" />
              <span className="text-sm font-semibold text-foreground">
                Phiếu hỗ trợ{" "}
                {conversation.ticket_code ? formatTicketCode(conversation.ticket_code) : ""}
              </span>
            </div>
            <StatusBadge tone={ticketMeta.tone}>{ticketMeta.label}</StatusBadge>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {conversation.ticket_id ? (
              <>
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  disabled={!canMarkInProgress || ticketUpdating !== null}
                  onClick={() => onUpdateTicket(conversation.ticket_id, "in_progress")}
                  className="min-h-10 md:min-h-8"
                >
                  {ticketUpdating === "in_progress" ? "Đang cập nhật..." : "Bắt đầu xử lý"}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="default"
                  disabled={!canMarkResolved || ticketUpdating !== null}
                  onClick={() => onUpdateTicket(conversation.ticket_id, "resolved")}
                  className="min-h-10 md:min-h-8"
                >
                  {ticketUpdating === "resolved" ? "Đang cập nhật..." : "Đánh dấu đã xong"}
                </Button>
              </>
            ) : null}

            <Button variant="outline" size="sm" asChild className="min-h-10 md:min-h-8">
              <Link href="/seller/chat">Mở Tin nhắn</Link>
            </Button>
          </div>

          {ticketError ? (
            <Alert variant="destructive">
              <AlertDescription>{ticketError}</AlertDescription>
            </Alert>
          ) : null}
        </div>
      ) : null}

      <Separator />

      {/* Message transcript */}
      {messages.length === 0 ? (
        <p className="text-sm text-muted-foreground">Không có tin nhắn nào trong hội thoại này.</p>
      ) : (
        <div
          className="max-h-96 space-y-3 overflow-y-auto pr-1 lg:max-h-136"
          aria-label="Nội dung hội thoại"
        >
          {messages.map((msg) => {
            const isCustomer = msg.role === "customer";
            return (
              <div
                key={msg.id}
                className={cn("flex flex-col gap-1", isCustomer ? "items-start" : "items-end")}
              >
                <div className="flex items-center gap-2 text-xs text-muted-foreground">
                  <span className="font-medium text-foreground">
                    {isCustomer ? "Khách hàng" : "Trợ lý AI"}
                  </span>
                  {msg.created_at ? (
                    <span className="tabular-nums">{formatDateTimeVi(msg.created_at)}</span>
                  ) : null}
                </div>

                <div
                  className={cn(
                    "max-w-full rounded-xl px-3.5 py-2.5 text-sm leading-relaxed whitespace-pre-wrap break-words sm:max-w-11/12",
                    isCustomer
                      ? "bg-muted text-foreground"
                      : "border border-border bg-card text-foreground shadow-card"
                  )}
                >
                  {msg.content}
                </div>

                {!isCustomer && msg.feedback === "up" ? (
                  <Badge variant="success">
                    <ThumbsUp aria-hidden="true" />
                    Hữu ích
                  </Badge>
                ) : null}
                {!isCustomer && msg.feedback === "down" ? (
                  <Badge variant="warning">
                    <ThumbsDown aria-hidden="true" />
                    Chưa hài lòng
                  </Badge>
                ) : null}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
