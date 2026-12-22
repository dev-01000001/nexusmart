"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import {
  CheckCircle2,
  Headset,
  MessageSquare,
  RefreshCw,
  Search,
  Send,
  UserCheck,
} from "lucide-react";
import {
  EmptyState,
  ErrorState,
  IndexTable,
  MetricStrip,
  PageHeader,
  StatusBadge,
} from "@/components/app";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { api, getErrorMessage } from "@/lib/api";
import { roleHasCapability } from "@/lib/admin-rbac";
import { formatDateTimeVi, formatInt } from "@/lib/format";
import type {
  GatewaySupportTicket,
  GatewaySupportTicketsResponse,
  GatewayUpdateSupportTicketResponse,
} from "@/lib/gateway-types";
import { EMPTY_DASH, dropSearchParam, formatShortTimeDateVi } from "./adminMeta";
import { useAdminContext } from "./AdminShell";
import {
  canMutateSupportTicket,
  canStaffChatInSupportTicket,
  filterSupportTicketsLocally,
  formatSupportMessageSenderLabel,
  getSupportTicketStatusMeta,
  isWaitingSupportTicket,
  mergeSupportMessages,
  parseSupportTicketId,
  SUPPORT_STAFF_SENDER_LABEL,
  validateSupportMessageInput,
  validateUpdateSupportTicketInput,
  type AdminSupportChatMessage,
  type AdminSupportMessagesResponse,
  type SupportTicketUpdateStatus,
} from "./adminSupportHelpers";
import { AdminDetailField, AdminDetailGrid, AdminPaginationBar } from "./ops/AdminOpsPrimitives";
import { AdminAssistantQualityPanel } from "./AdminAssistantQualityPanel";
import { useAdminShopNames } from "./useAdminShopNames";

type SupportFilterTab = "" | "active" | "in_progress" | "resolved" | "closed";

const PAGE_SIZE = 20;

export interface AdminSupportTicketsClientProps {
  initialItems: GatewaySupportTicket[];
  initialTotal: number;
  initialWaitingCount: number;
  initialInProgressCount: number;
  loadError: string | null;
}

export function AdminSupportTicketsClient({
  initialItems,
  initialTotal,
  initialWaitingCount,
  initialInProgressCount,
  loadError: initialLoadError,
}: AdminSupportTicketsClientProps) {
  const { user, showToast } = useAdminContext();
  const router = useRouter();
  const canWrite = roleHasCapability(user.role, "support_tickets.write");
  const canReadShops = roleHasCapability(user.role, "shops.read");
  const linkedTicketId = parseSupportTicketId(useSearchParams().get("ticket_id"));

  const [activeSection, setActiveSection] = useState<"tickets" | "quality">("tickets");
  const [items, setItems] = useState<GatewaySupportTicket[]>(initialItems);
  const [total, setTotal] = useState(initialTotal);
  const [waitingCount, setWaitingCount] = useState(initialWaitingCount);
  const [inProgressCount, setInProgressCount] = useState(initialInProgressCount);
  const [statusTab, setStatusTab] = useState<SupportFilterTab>("");
  const [page, setPage] = useState(1);
  const [searchQuery, setSearchQuery] = useState("");
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(initialLoadError);

  const [selectedTicket, setSelectedTicket] = useState<GatewaySupportTicket | null>(null);
  const [targetStatus, setTargetStatus] = useState<SupportTicketUpdateStatus>("in_progress");
  const [resolutionNote, setResolutionNote] = useState("");
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const [chatMessages, setChatMessages] = useState<AdminSupportChatMessage[]>([]);
  const [chatLoading, setChatLoading] = useState(false);
  const [chatLoadingMore, setChatLoadingMore] = useState(false);
  const [chatError, setChatError] = useState<string | null>(null);
  const [chatNextBefore, setChatNextBefore] = useState("");
  const [chatHasMore, setChatHasMore] = useState(false);
  const [chatLatestCursor, setChatLatestCursor] = useState("");
  const [chatDraft, setChatDraft] = useState("");
  const [chatSending, setChatSending] = useState(false);
  const [chatSendError, setChatSendError] = useState<string | null>(null);
  const chatAbortRef = useRef<AbortController | null>(null);
  const chatLatestCursorRef = useRef("");
  const chatEndRef = useRef<HTMLDivElement | null>(null);

  const chatEligibility = useMemo(
    () => canStaffChatInSupportTicket(selectedTicket, user.id, canWrite),
    [selectedTicket, user.id, canWrite]
  );

  const fetchTicketMessages = useCallback(
    async (
      ticketId: string,
      opts: { before?: string; after?: string; mode: "initial" | "older" | "poll" }
    ) => {
      if (opts.mode === "initial") {
        chatAbortRef.current?.abort();
        setChatLoading(true);
        setChatError(null);
      } else if (opts.mode === "older") {
        setChatLoadingMore(true);
      }
      const controller = new AbortController();
      if (opts.mode === "initial") {
        chatAbortRef.current = controller;
      }

      try {
        const params = new URLSearchParams({ limit: "50" });
        if (opts.before) params.set("before", opts.before);
        if (opts.after) params.set("after", opts.after);
        const res = await api<AdminSupportMessagesResponse>(
          `/api/admin/support-tickets/${encodeURIComponent(ticketId)}/messages?${params.toString()}`,
          { signal: controller.signal }
        );
        if (controller.signal.aborted) return;
        const incoming = Array.isArray(res.items) ? res.items : [];
        setChatMessages((prev) =>
          opts.mode === "initial"
            ? mergeSupportMessages([], incoming)
            : mergeSupportMessages(prev, incoming)
        );
        if (opts.mode === "initial" || opts.mode === "older") {
          setChatNextBefore(res.next_before ?? "");
          setChatHasMore(Boolean(res.has_more && res.next_before));
        }
        if (res.latest_cursor) {
          chatLatestCursorRef.current = res.latest_cursor;
          setChatLatestCursor(res.latest_cursor);
        }
        if (opts.mode === "initial" && incoming.length > 0) {
          requestAnimationFrame(() => {
            chatEndRef.current?.scrollIntoView({ block: "end" });
          });
        }
      } catch (err) {
        if (controller.signal.aborted) return;
        if (opts.mode !== "poll") {
          setChatError(getErrorMessage(err, "Không thể tải tin nhắn của phiếu hỗ trợ."));
        }
      } finally {
        if (!controller.signal.aborted) {
          if (opts.mode === "initial") setChatLoading(false);
          if (opts.mode === "older") setChatLoadingMore(false);
        }
      }
    },
    []
  );

  useEffect(() => {
    const ticketId = selectedTicket?.id ?? "";
    setChatMessages([]);
    setChatError(null);
    setChatSendError(null);
    setChatNextBefore("");
    setChatHasMore(false);
    setChatLatestCursor("");
    chatLatestCursorRef.current = "";

    if (!ticketId || !chatEligibility.canRead) {
      chatAbortRef.current?.abort();
      return;
    }

    void fetchTicketMessages(ticketId, { mode: "initial" });
    const intervalId = window.setInterval(() => {
      const after = chatLatestCursorRef.current;
      void fetchTicketMessages(ticketId, { after: after || undefined, mode: "poll" });
    }, 4000);

    return () => {
      window.clearInterval(intervalId);
      chatAbortRef.current?.abort();
    };
  }, [selectedTicket?.id, chatEligibility.canRead, fetchTicketMessages]);

  const handleSendChatMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedTicket || !chatEligibility.canSend || chatSending) return;
    const validated = validateSupportMessageInput({ kind: "text", body: chatDraft });
    if (!validated.ok) {
      setChatSendError(validated.message);
      return;
    }

    setChatSending(true);
    setChatSendError(null);
    try {
      const clientMsgId =
        typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
          ? crypto.randomUUID()
          : `sup-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const res = await api<{ message: AdminSupportChatMessage }>(
        `/api/admin/support-tickets/${encodeURIComponent(selectedTicket.id)}/messages`,
        {
          method: "POST",
          body: { ...validated.value, client_msg_id: clientMsgId },
        }
      );
      if (res.message) {
        setChatMessages((prev) => mergeSupportMessages(prev, [res.message]));
        if (typeof res.message.seq === "number" && res.message.seq > 0) {
          const nextCursor = String(res.message.seq);
          chatLatestCursorRef.current = nextCursor;
          setChatLatestCursor(nextCursor);
        }
      }
      setChatDraft("");
      requestAnimationFrame(() => {
        chatEndRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
      });
    } catch (err) {
      setChatSendError(getErrorMessage(err, "Không thể gửi tin nhắn. Vui lòng thử lại."));
    } finally {
      setChatSending(false);
    }
  };

  const selectedShopId = selectedTicket?.shop_id ?? "";
  const shopIds = useMemo(
    () =>
      Array.from(new Set([...items.map((item) => item.shop_id), selectedShopId].filter(Boolean))),
    [items, selectedShopId]
  );
  const { getShopName } = useAdminShopNames(shopIds, { enabled: canReadShops });

  const visibleItems = useMemo(
    () => filterSupportTicketsLocally(items, searchQuery),
    [items, searchQuery]
  );

  const fetchTickets = useCallback(async (nextTab: SupportFilterTab, nextPage: number) => {
    setLoading(true);
    setLoadError(null);
    try {
      const params = new URLSearchParams();
      if (nextTab) params.set("status", nextTab);
      params.set("page", String(nextPage));
      params.set("page_size", String(PAGE_SIZE));

      const [listRes, waitingRes, inProgRes] = await Promise.all([
        api<GatewaySupportTicketsResponse>(`/api/admin/support-tickets?${params.toString()}`),
        api<GatewaySupportTicketsResponse>(
          "/api/admin/support-tickets?status=active&page=1&page_size=1"
        ).catch(() => null),
        api<GatewaySupportTicketsResponse>(
          "/api/admin/support-tickets?status=in_progress&page=1&page_size=1"
        ).catch(() => null),
      ]);

      setItems(listRes.items ?? []);
      setTotal(listRes.total ?? 0);
      if (waitingRes) setWaitingCount(waitingRes.total ?? 0);
      if (inProgRes) setInProgressCount(inProgRes.total ?? 0);
    } catch (err) {
      setLoadError(getErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, []);

  const handleTabChange = (key: string) => {
    const nextTab = key as SupportFilterTab;
    setStatusTab(nextTab);
    setPage(1);
    void fetchTickets(nextTab, 1);
  };

  const handlePageChange = (nextPage: number) => {
    setPage(nextPage);
    void fetchTickets(statusTab, nextPage);
  };

  const openTicketDrawer = useCallback((ticket: GatewaySupportTicket) => {
    setSelectedTicket(ticket);
    setFormError(null);
    const norm = ticket.status.trim().toLowerCase();
    if (norm === "in_progress") {
      setTargetStatus("resolved");
    } else if (norm === "resolved") {
      setTargetStatus("closed");
    } else {
      setTargetStatus("in_progress");
    }
    setResolutionNote(ticket.resolution_note ?? "");
  }, []);

  const closeTicketDrawer = () => {
    setSelectedTicket(null);
    setFormError(null);
    dropSearchParam("ticket_id");
  };

  // Open the ticket a notification links to, also when the link is followed on this page.
  useEffect(() => {
    if (!linkedTicketId) return;
    let current = true;
    api<{ ticket: GatewaySupportTicket }>(
      `/api/admin/support-tickets/${encodeURIComponent(linkedTicketId)}`
    )
      .then(({ ticket }) => {
        if (!current) return;
        setActiveSection("tickets");
        openTicketDrawer(ticket);
      })
      .catch((err) => {
        if (!current) return;
        showToast(getErrorMessage(err, "Không thể mở phiếu hỗ trợ. Vui lòng thử lại."));
        dropSearchParam("ticket_id");
      });
    return () => {
      current = false;
    };
  }, [linkedTicketId, openTicketDrawer, showToast]);

  const submitUpdate = async (
    ticket: GatewaySupportTicket,
    payload: { status?: SupportTicketUpdateStatus; resolution_note?: string }
  ) => {
    const validated = validateUpdateSupportTicketInput(payload);
    if (!validated.ok) {
      setFormError(validated.message);
      return;
    }

    setSubmitting(true);
    setFormError(null);
    try {
      const res = await api<GatewayUpdateSupportTicketResponse>(
        `/api/admin/support-tickets/${encodeURIComponent(ticket.id)}`,
        {
          method: "PATCH",
          body: validated.value,
        }
      );
      const updated = res.ticket;
      setSelectedTicket(updated);
      setItems((prev) => prev.map((row) => (row.id === updated.id ? updated : row)));
      showToast(`Đã cập nhật phiếu ${updated.ticket_code || ticket.ticket_code}.`);
      void fetchTickets(statusTab, page);
      // The sidebar's ticket count is read in the server layout.
      router.refresh();
    } catch (err) {
      setFormError(getErrorMessage(err));
    } finally {
      setSubmitting(false);
    }
  };

  const tabs = [
    { key: "", label: "Tất cả", count: statusTab === "" ? total : undefined },
    { key: "active", label: "Chờ tiếp nhận", count: waitingCount },
    { key: "in_progress", label: "Đang xử lý", count: inProgressCount },
    { key: "resolved", label: "Đã giải quyết" },
    { key: "closed", label: "Đã đóng" },
  ];

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  return (
    <div className="space-y-4">
      <PageHeader
        title="Hỗ trợ CSKH & Trợ lý AI"
        subtitle="Tiếp nhận phiếu chuyển tiếp từ Trợ lý AI và theo dõi thống kê chất lượng theo phiên bản."
        secondaryActions={
          activeSection === "tickets" ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void fetchTickets(statusTab, page)}
              disabled={loading}
            >
              <RefreshCw
                className={`size-3.5 ${loading ? "animate-spin" : ""}`}
                aria-hidden="true"
              />
              <span>Làm mới</span>
            </Button>
          ) : undefined
        }
      />

      <Tabs
        value={activeSection}
        onValueChange={(v) => setActiveSection(v as "tickets" | "quality")}
      >
        <TabsList>
          <TabsTrigger value="tickets">Hàng đợi phiếu hỗ trợ</TabsTrigger>
          <TabsTrigger value="quality">Chất lượng Trợ lý AI</TabsTrigger>
        </TabsList>

        <TabsContent value="quality" className="mt-4">
          <AdminAssistantQualityPanel />
        </TabsContent>

        <TabsContent value="tickets" className="mt-4 space-y-4">
          <MetricStrip
            items={[
              {
                label: "Chờ tiếp nhận",
                value: formatInt(waitingCount),
                hint: "Phiếu mới tạo, kết nối chat hoặc ngoài giờ",
              },
              {
                label: "Đang xử lý",
                value: formatInt(inProgressCount),
                hint: "Nhân viên CSKH đang theo dõi",
              },
              {
                label: "Tổng phiếu theo bộ lọc",
                value: formatInt(total),
                hint: statusTab
                  ? `Đang lọc: ${tabs.find((t) => t.key === statusTab)?.label}`
                  : "Toàn bộ hàng đợi",
              },
            ]}
          />

          {loadError ? (
            <ErrorState
              title="Không thể tải danh sách phiếu hỗ trợ"
              description={loadError}
              onRetry={() => void fetchTickets(statusTab, page)}
            />
          ) : (
            <IndexTable
              tabs={tabs}
              activeTab={statusTab}
              onTabChange={handleTabChange}
              toolbar={
                <div className="relative w-full md:w-72">
                  <Search
                    className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
                    aria-hidden="true"
                  />
                  <Input
                    type="search"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Tìm mã phiếu, lý do, tóm tắt..."
                    className="h-8 pl-8 text-sm"
                    aria-label="Tìm kiếm phiếu hỗ trợ"
                  />
                </div>
              }
              footer={
                total > PAGE_SIZE ? (
                  <AdminPaginationBar
                    page={page}
                    totalPages={totalPages}
                    totalItems={total}
                    itemLabel="phiếu hỗ trợ"
                    disabled={loading}
                    onPageChange={handlePageChange}
                  />
                ) : undefined
              }
            >
              {visibleItems.length === 0 ? (
                <EmptyState
                  icon={Headset}
                  title="Chưa có phiếu hỗ trợ nào"
                  description={
                    searchQuery
                      ? "Không tìm thấy phiếu phù hợp với từ khóa tìm kiếm."
                      : "Các yêu cầu chuyển tiếp từ Trợ lý AI sẽ hiển thị tại đây để nhân viên CSKH tiếp nhận."
                  }
                />
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="w-32">Mã phiếu</TableHead>
                      <TableHead>Tóm tắt yêu cầu</TableHead>
                      <TableHead className="w-44">Cửa hàng</TableHead>
                      <TableHead className="w-36">Trạng thái</TableHead>
                      <TableHead className="w-40">Người phụ trách</TableHead>
                      <TableHead className="w-36">Thời gian tạo</TableHead>
                      <TableHead className="w-28 text-right">Thao tác</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {visibleItems.map((ticket) => {
                      const statusMeta = getSupportTicketStatusMeta(ticket.status);
                      const shopLabel = getShopName(ticket.shop_id) || ticket.shop_id || EMPTY_DASH;
                      return (
                        <TableRow
                          key={ticket.id}
                          className="cursor-pointer"
                          onClick={() => openTicketDrawer(ticket)}
                        >
                          <TableCell className="font-mono text-xs font-semibold text-foreground">
                            {ticket.ticket_code || ticket.id.slice(0, 8)}
                          </TableCell>
                          <TableCell className="max-w-sm">
                            <p className="truncate font-medium text-foreground">
                              {ticket.reason || "Yêu cầu gặp nhân viên hỗ trợ"}
                            </p>
                            {ticket.summary ? (
                              <p className="mt-0.5 truncate text-xs text-muted-foreground">
                                {ticket.summary}
                              </p>
                            ) : null}
                          </TableCell>
                          <TableCell className="max-w-44 truncate text-sm text-muted-foreground">
                            {shopLabel}
                          </TableCell>
                          <TableCell>
                            <StatusBadge tone={statusMeta.tone}>{statusMeta.label}</StatusBadge>
                          </TableCell>
                          <TableCell className="font-mono text-xs text-muted-foreground">
                            {ticket.assigned_to ? (
                              ticket.assigned_to === user.id ? (
                                <span className="font-sans font-medium text-foreground">Bạn</span>
                              ) : (
                                ticket.assigned_to.slice(0, 12)
                              )
                            ) : (
                              <span className="font-sans text-muted-foreground">Chưa nhận</span>
                            )}
                          </TableCell>
                          <TableCell className="text-xs text-muted-foreground tabular-nums">
                            {ticket.created_at
                              ? formatShortTimeDateVi(ticket.created_at)
                              : EMPTY_DASH}
                          </TableCell>
                          <TableCell className="text-right">
                            <Button
                              type="button"
                              variant="ghost"
                              size="xs"
                              onClick={(e: React.MouseEvent<HTMLButtonElement>) => {
                                e.stopPropagation();
                                openTicketDrawer(ticket);
                              }}
                            >
                              Chi tiết
                            </Button>
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              )}
            </IndexTable>
          )}

          {total > PAGE_SIZE ? (
            <p className="text-right text-xs text-muted-foreground tabular-nums">
              Trang {page}/{totalPages}
            </p>
          ) : null}

          <Sheet
            open={Boolean(selectedTicket)}
            onOpenChange={(open: boolean) => {
              if (!open) closeTicketDrawer();
            }}
          >
            <SheetContent className="w-full overflow-y-auto sm:max-w-lg">
              {selectedTicket ? (
                <div className="space-y-5">
                  <SheetHeader>
                    <div className="flex flex-wrap items-center gap-2">
                      <SheetTitle className="font-mono text-base">
                        {selectedTicket.ticket_code || selectedTicket.id}
                      </SheetTitle>
                      <StatusBadge tone={getSupportTicketStatusMeta(selectedTicket.status).tone}>
                        {getSupportTicketStatusMeta(selectedTicket.status).label}
                      </StatusBadge>
                    </div>
                    <SheetDescription>
                      Phiếu hỗ trợ chuyển tiếp từ Trợ lý AI của khách hàng.
                    </SheetDescription>
                  </SheetHeader>

                  <AdminDetailGrid>
                    <AdminDetailField label="Cửa hàng">
                      {getShopName(selectedTicket.shop_id) || selectedTicket.shop_id || EMPTY_DASH}
                    </AdminDetailField>
                    <AdminDetailField label="Mã khách hàng" mono>
                      {selectedTicket.user_id || EMPTY_DASH}
                    </AdminDetailField>
                    <AdminDetailField label="Người phụ trách">
                      {selectedTicket.assigned_to
                        ? selectedTicket.assigned_to === user.id
                          ? `Bạn (${selectedTicket.assigned_to.slice(0, 8)})`
                          : selectedTicket.assigned_to
                        : "Chưa phân công"}
                    </AdminDetailField>
                    <AdminDetailField
                      label="Phòng chat liên kết"
                      mono={Boolean(selectedTicket.chat_conversation_id)}
                    >
                      {selectedTicket.chat_conversation_id || "Chưa tạo phòng chat"}
                    </AdminDetailField>
                    <AdminDetailField label="Thời gian tạo">
                      {selectedTicket.created_at
                        ? formatDateTimeVi(selectedTicket.created_at)
                        : EMPTY_DASH}
                    </AdminDetailField>
                    <AdminDetailField label="Cập nhật lần cuối">
                      {selectedTicket.updated_at
                        ? formatDateTimeVi(selectedTicket.updated_at)
                        : EMPTY_DASH}
                    </AdminDetailField>
                    {selectedTicket.closed_at ? (
                      <AdminDetailField label="Thời gian hoàn tất">
                        {formatDateTimeVi(selectedTicket.closed_at)}
                      </AdminDetailField>
                    ) : null}
                  </AdminDetailGrid>

                  <Separator />

                  <div className="space-y-3">
                    <div>
                      <h3 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                        Lý do chuyển tiếp
                      </h3>
                      <p className="mt-1 rounded-xl bg-muted/50 p-3 text-sm text-foreground">
                        {selectedTicket.reason || EMPTY_DASH}
                      </p>
                    </div>

                    <div>
                      <h3 className="flex items-center gap-1.5 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                        <MessageSquare className="size-3.5" aria-hidden="true" />
                        <span>Tóm tắt ngữ cảnh hội thoại AI</span>
                      </h3>
                      <p className="mt-1 whitespace-pre-wrap rounded-xl border border-border bg-card p-3 text-sm text-foreground">
                        {selectedTicket.summary || "Không có tóm tắt hội thoại."}
                      </p>
                    </div>
                  </div>

                  <Separator />

                  <div className="space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="flex items-center gap-1.5 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                        <MessageSquare className="size-3.5" aria-hidden="true" />
                        <span>Hội thoại trực tiếp với khách hàng</span>
                      </h3>
                      {chatEligibility.canRead ? (
                        <Button
                          type="button"
                          variant="ghost"
                          size="xs"
                          disabled={chatLoading}
                          onClick={() =>
                            void fetchTicketMessages(selectedTicket.id, {
                              after: chatLatestCursor || undefined,
                              mode: chatLatestCursor ? "poll" : "initial",
                            })
                          }
                        >
                          <RefreshCw
                            className={`size-3 ${chatLoading ? "animate-spin" : ""}`}
                            aria-hidden="true"
                          />
                          <span>Làm mới</span>
                        </Button>
                      ) : null}
                    </div>

                    {!chatEligibility.canRead ? (
                      <Alert>
                        <AlertDescription className="text-xs">
                          {chatEligibility.reason}
                        </AlertDescription>
                      </Alert>
                    ) : (
                      <div className="space-y-2.5 rounded-xl border border-border bg-card p-3">
                        {chatHasMore && chatNextBefore ? (
                          <div className="flex justify-center">
                            <Button
                              type="button"
                              variant="outline"
                              size="xs"
                              disabled={chatLoadingMore}
                              onClick={() =>
                                void fetchTicketMessages(selectedTicket.id, {
                                  before: chatNextBefore,
                                  mode: "older",
                                })
                              }
                            >
                              {chatLoadingMore ? "Đang tải..." : "Tải tin cũ hơn"}
                            </Button>
                          </div>
                        ) : null}

                        {chatLoading ? (
                          <p className="py-4 text-center text-xs text-muted-foreground">
                            Đang tải hội thoại hỗ trợ...
                          </p>
                        ) : chatError ? (
                          <div className="space-y-2 rounded-md border border-destructive/30 bg-badge-critical-bg/25 p-2.5 text-xs text-badge-critical-ink">
                            <p>{chatError}</p>
                            <Button
                              type="button"
                              variant="outline"
                              size="xs"
                              onClick={() =>
                                void fetchTicketMessages(selectedTicket.id, { mode: "initial" })
                              }
                            >
                              Thử lại
                            </Button>
                          </div>
                        ) : chatMessages.length === 0 ? (
                          <p className="py-4 text-center text-xs text-muted-foreground">
                            Chưa có tin nhắn nào trong hội thoại này.
                          </p>
                        ) : (
                          <div className="max-h-72 space-y-2 overflow-y-auto pr-1">
                            {chatMessages.map((msg) => {
                              const senderLabel = formatSupportMessageSenderLabel(msg, user.id);
                              const isSupport = senderLabel === SUPPORT_STAFF_SENDER_LABEL;
                              return (
                                <div
                                  key={msg.id}
                                  className={`flex flex-col ${isSupport ? "items-end" : "items-start"}`}
                                >
                                  <div
                                    className={`max-w-11/12 rounded-xl border px-3 py-2 text-sm ${
                                      isSupport
                                        ? "border-brand/35 bg-brand/10 text-foreground"
                                        : "border-border bg-muted/40 text-foreground"
                                    }`}
                                  >
                                    <div className="mb-0.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                                      <span
                                        className={
                                          isSupport
                                            ? "font-semibold text-brand"
                                            : "font-medium text-muted-foreground"
                                        }
                                      >
                                        {senderLabel}
                                      </span>
                                      {msg.created_at ? (
                                        <span className="text-muted-foreground tabular-nums">
                                          {formatShortTimeDateVi(msg.created_at)}
                                        </span>
                                      ) : null}
                                    </div>
                                    <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">
                                      {msg.body || "(Không có nội dung)"}
                                    </p>
                                  </div>
                                </div>
                              );
                            })}
                            <div ref={chatEndRef} />
                          </div>
                        )}

                        {chatEligibility.canSend ? (
                          <form
                            onSubmit={(e) => void handleSendChatMessage(e)}
                            className="space-y-2"
                          >
                            <div className="flex items-end gap-2">
                              <Textarea
                                rows={2}
                                value={chatDraft}
                                disabled={chatSending}
                                onChange={(e) => {
                                  setChatDraft(e.target.value);
                                  setChatSendError(null);
                                }}
                                onKeyDown={(e) => {
                                  if (e.key === "Enter" && !e.shiftKey) {
                                    e.preventDefault();
                                    void handleSendChatMessage(e);
                                  }
                                }}
                                placeholder="Nhập phản hồi tới khách hàng với tư cách Nhân viên hỗ trợ NexusMart..."
                                aria-label="Nội dung tin nhắn hỗ trợ"
                                maxLength={2000}
                                className="min-h-14 flex-1 bg-background text-sm"
                              />
                              <Button
                                type="submit"
                                size="sm"
                                disabled={chatSending || !chatDraft.trim()}
                                aria-label="Gửi tin nhắn hỗ trợ"
                              >
                                <Send className="size-3.5" aria-hidden="true" />
                                <span>{chatSending ? "Đang gửi" : "Gửi"}</span>
                              </Button>
                            </div>
                            <p className="text-xs text-muted-foreground">
                              Tin nhắn hiển thị tới khách hàng dưới tên{" "}
                              <strong className="font-medium text-foreground">
                                {SUPPORT_STAFF_SENDER_LABEL}
                              </strong>
                              .
                            </p>
                            {chatSendError ? <FieldError>{chatSendError}</FieldError> : null}
                          </form>
                        ) : null}
                      </div>
                    )}
                  </div>

                  <Separator />

                  {canWrite && canMutateSupportTicket(selectedTicket.status) ? (
                    <div className="space-y-4">
                      {isWaitingSupportTicket(selectedTicket.status) ? (
                        <Button
                          type="button"
                          variant="secondary"
                          className="w-full"
                          disabled={submitting}
                          onClick={() =>
                            void submitUpdate(selectedTicket, {
                              status: "in_progress",
                              resolution_note: resolutionNote.trim() || undefined,
                            })
                          }
                        >
                          <UserCheck className="size-4" aria-hidden="true" />
                          <span>Tiếp nhận phiếu ngay</span>
                        </Button>
                      ) : null}

                      <Field>
                        <FieldLabel htmlFor="support-ticket-status">Cập nhật trạng thái</FieldLabel>
                        <Select
                          value={targetStatus}
                          onValueChange={(val: string) =>
                            setTargetStatus(val as SupportTicketUpdateStatus)
                          }
                        >
                          <SelectTrigger id="support-ticket-status">
                            <SelectValue placeholder="Chọn trạng thái" />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="in_progress">Đang xử lý</SelectItem>
                            <SelectItem value="resolved">Đã giải quyết</SelectItem>
                            <SelectItem value="closed">Đã đóng</SelectItem>
                          </SelectContent>
                        </Select>
                      </Field>

                      <Field>
                        <FieldLabel htmlFor="support-ticket-note">Ghi chú xử lý nội bộ</FieldLabel>
                        <Textarea
                          id="support-ticket-note"
                          rows={4}
                          value={resolutionNote}
                          onChange={(e) => setResolutionNote(e.target.value)}
                          placeholder="Ghi lại phương án hỗ trợ đã trao đổi với khách hàng và cửa hàng..."
                          maxLength={2000}
                        />
                        <FieldDescription>
                          Thông tin cá nhân nhạy cảm (email, số điện thoại) được hệ thống tự động ẩn
                          khi lưu.
                        </FieldDescription>
                      </Field>

                      {formError ? <FieldError>{formError}</FieldError> : null}

                      <div className="flex justify-end gap-2">
                        <Button
                          type="button"
                          variant="outline"
                          onClick={closeTicketDrawer}
                          disabled={submitting}
                        >
                          Đóng bảng
                        </Button>
                        <Button
                          type="button"
                          disabled={submitting}
                          onClick={() =>
                            void submitUpdate(selectedTicket, {
                              status: targetStatus,
                              resolution_note: resolutionNote.trim() || undefined,
                            })
                          }
                        >
                          <CheckCircle2 className="size-4" aria-hidden="true" />
                          <span>{submitting ? "Đang lưu..." : "Lưu cập nhật"}</span>
                        </Button>
                      </div>
                    </div>
                  ) : (
                    <Alert>
                      <AlertDescription>
                        {selectedTicket.status.trim().toLowerCase() === "closed"
                          ? "Phiếu hỗ trợ này đã được đóng. Chỉ có thể xem lại lịch sử xử lý."
                          : "Vai trò hiện tại chỉ có quyền xem hàng đợi hỗ trợ."}
                      </AlertDescription>
                    </Alert>
                  )}

                  {selectedTicket.resolution_note &&
                  (!canWrite || !canMutateSupportTicket(selectedTicket.status)) ? (
                    <div>
                      <h3 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                        Ghi chú xử lý
                      </h3>
                      <p className="mt-1 whitespace-pre-wrap rounded-xl bg-muted/50 p-3 text-sm text-foreground">
                        {selectedTicket.resolution_note}
                      </p>
                    </div>
                  ) : null}
                </div>
              ) : null}
            </SheetContent>
          </Sheet>
        </TabsContent>
      </Tabs>
    </div>
  );
}
