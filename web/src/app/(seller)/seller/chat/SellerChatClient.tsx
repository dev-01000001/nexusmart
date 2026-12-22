"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  AlertTriangle,
  ArrowLeft,
  Ban,
  ExternalLink,
  Image as ImageIcon,
  MessageSquare,
  Package,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Send,
  ShieldCheck,
  ShoppingBag,
  Sparkles,
  Ticket,
  Trash2,
  User,
} from "lucide-react";
import { EmptyState, ErrorState, PageHeader, StatusBadge, type StatusTone } from "@/components/app";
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
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Field, FieldError } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Separator } from "@/components/ui/separator";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { api, ApiError } from "@/lib/api";
import { formatDateTimeVi, formatInt, formatTimeVi, formatVnd } from "@/lib/format";
import { cn } from "@/lib/utils";
import { SellerSuspense } from "@/features/seller/SellerStateGuard";
import { useSellerContext } from "@/features/seller/SellerShell";
import {
  SELLER_CHAT_UNREAD_SYNC_EVENT,
  classifySellerChatMessage,
  clearConversationUnreadInList,
  extractLatestProductContextFromMessages,
  formatSellerChatSourceLabel,
  getSellerChatInitials,
  markSellerConversationRead,
  shouldClearUnreadAfterReadSync,
  shouldPublishSellerUnreadSync,
  type ReadSyncResult,
  type SellerChatUnreadSyncEventDetail,
} from "@/features/seller/sellerReturns";
import {
  applySellerWsReadReceipt,
  mergeBuyerReadCursorsFromConversations,
  resolveSellerReadCursorForConversation,
} from "@/features/seller/sellerChatReadReceipts";
import {
  buildSuggestReplyFeedbackOnSend,
  buildSuggestReplyMessages,
  isSuggestReplyDisabledError,
  normalizeSellerSuggestReplyResponse,
  normalizeSuggestReplySettings,
  type PickedAiSuggestion,
  type SellerSuggestReplyOption,
  type SuggestReplyOutcome,
} from "@/features/seller/sellerSuggestReplyHelpers";
import type { GwSellerVoucher } from "@/features/seller/sellerApiTypes";
import {
  buildVoucherMessagePayload,
  countConversationsNotLoaded,
  countLoadedUnreadConversations,
  filterActiveShopVouchers,
  formatAvgResponseTimeVi,
  formatVoucherDiscountLabel,
  hasQuickReplyDraftFieldErrors,
  isBuyerBlocked,
  MAX_BLOCK_REASON_RUNES,
  MAX_QUICK_REPLIES,
  MAX_QUICK_REPLY_TEXT_RUNES,
  MAX_QUICK_REPLY_TITLE_RUNES,
  normalizeQuickReplies,
  normalizeShopResponseStats,
  parseUnreadConversationsCount,
  parseVoucherCard,
  resolveSellerUnreadConversationLabelCount,
  validateBlockBuyerInput,
  validateQuickReplies,
  validateQuickReplyDraftFields,
  validateSellerOutgoingMessage,
  type QuickReplyDraftFieldErrors,
  type SellerBlockedBuyer,
  type SellerQuickReply,
  type ShopResponseStats,
} from "@/features/seller/sellerChatHelpers";
import { createChatSocketManager, type ChatSocketManager } from "@/features/chat/chatClient";
import {
  SUPPORT_STAFF_SENDER_LABEL,
  detectOffPlatformContact,
  mergeMessages,
  normalizeConversation,
  normalizeMessage,
  parseOrderRefCard,
  parseProductRefCard,
  resolveChatImageDisplaySrc,
  resolveLastSeenOwnMessageId,
  resolveMarkReadTarget,
  type ChatConnectionStatus,
  type ChatConversationDTO,
  type ChatMessageDTO,
  type ChatMessageKind,
  type WsIncomingEvent,
} from "@/features/chat/chatTypes";
import { keepOpenConversation } from "./openConversation";

const AVATAR_TONE_CLASSES = [
  "bg-badge-info-bg text-badge-info-ink",
  "bg-badge-success-bg text-badge-success-ink",
  "bg-badge-attention-bg text-badge-attention-ink",
  "bg-badge-neutral-bg text-badge-neutral-ink",
];

type AttachMode = "none" | "image" | "product" | "order" | "voucher";
type ThreadFilter = "all" | "unread" | "unreplied";
type MobilePane = "list" | "thread";

interface ConversationsApiResponse {
  conversations?: unknown[];
  total?: number;
  total_unread?: number;
  unread_conversations?: number;
}

interface MessagesApiResponse {
  conversation?: unknown;
  messages?: unknown[];
}

interface SendMessageApiResponse {
  message?: unknown;
  auto_reply?: unknown;
}

function createClientMsgId(): string {
  return `scli-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function connectionStatusMeta(status: ChatConnectionStatus): {
  label: string;
  tone: StatusTone;
} {
  switch (status) {
    case "connected":
      return { label: "Trực tuyến", tone: "success" };
    case "connecting":
      return { label: "Đang kết nối", tone: "attention" };
    case "reconnecting":
      return { label: "Đang kết nối lại", tone: "attention" };
    default:
      return { label: "Sẵn sàng", tone: "neutral" };
  }
}

/**
 * Keeps the address on the open conversation ("" = the list): a reload reopens it, and following a
 * notification to it later is a change of address again.
 */
function setConversationInAddress(id: string): void {
  window.history.replaceState(
    null,
    "",
    id ? `?conversation_id=${encodeURIComponent(id)}` : window.location.pathname
  );
}

export interface SellerChatClientProps {
  sellerUserId?: string;
}

function SellerChatContent({ sellerUserId }: SellerChatClientProps) {
  const { user, shop, showToast } = useSellerContext();
  const currentSellerId = sellerUserId || user.id;
  const shopDisplayName = shop?.name ?? "Cửa hàng";
  const linkedId = useSearchParams().get("conversation_id")?.trim() ?? "";

  const [conversations, setConversations] = useState<ChatConversationDTO[]>([]);
  const [conversationsTotal, setConversationsTotal] = useState(0);
  const [unreadSnapshot, setUnreadSnapshot] = useState<{
    serverUnreadConversations: number | null;
    baselineLoadedUnread: number;
  }>({
    serverUnreadConversations: null,
    baselineLoadedUnread: 0,
  });
  const [unrepliedConversations, setUnrepliedConversations] = useState<ChatConversationDTO[]>([]);
  const [unrepliedNotLoaded, setUnrepliedNotLoaded] = useState(0);
  const [loadingConversations, setLoadingConversations] = useState(true);
  const [conversationsError, setConversationsError] = useState<string | null>(null);

  const [query, setQuery] = useState("");
  const [threadFilter, setThreadFilter] = useState<ThreadFilter>("all");
  const [selectedId, setSelectedId] = useState<string>("");
  const [mobilePane, setMobilePane] = useState<MobilePane>("list");
  const [contextSheetOpen, setContextSheetOpen] = useState(false);

  const [messagesByConv, setMessagesByConv] = useState<Record<string, ChatMessageDTO[]>>({});
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [messagesError, setMessagesError] = useState<string | null>(null);

  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);

  const [attachMode, setAttachMode] = useState<AttachMode>("none");
  const [attachUrl, setAttachUrl] = useState("");
  const [attachRefId, setAttachRefId] = useState("");
  const [attachLabel, setAttachLabel] = useState("");

  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [aiSuggestDisabled, setAiSuggestDisabled] = useState(false);
  const [aiSuggestionId, setAiSuggestionId] = useState("");
  const [aiSuggestions, setAiSuggestions] = useState<SellerSuggestReplyOption[]>([]);
  const [pickedAiSuggestion, setPickedAiSuggestion] = useState<PickedAiSuggestion | null>(null);

  const [connStatus, setConnStatus] = useState<ChatConnectionStatus>("idle");
  const [buyerReadSeqByConv, setBuyerReadSeqByConv] = useState<Record<string, number>>({});

  // UC-S09: Shop response stats, server-saved quick replies, active vouchers, blocked buyers
  const [responseStats, setResponseStats] = useState<ShopResponseStats | null>(null);
  const [quickReplies, setQuickReplies] = useState<SellerQuickReply[]>([]);
  const [quickRepliesLoaded, setQuickRepliesLoaded] = useState(false);
  const [quickReplySheetOpen, setQuickReplySheetOpen] = useState(false);
  const [qrEditingId, setQrEditingId] = useState<string | null>(null);
  const [qrTitleDraft, setQrTitleDraft] = useState("");
  const [qrTextDraft, setQrTextDraft] = useState("");
  const [qrSaving, setQrSaving] = useState(false);
  const [qrError, setQrError] = useState<string | null>(null);
  const [qrFieldErrors, setQrFieldErrors] = useState<QuickReplyDraftFieldErrors>({});
  const [confirmDeleteQr, setConfirmDeleteQr] = useState<SellerQuickReply | null>(null);

  const [activeVouchers, setActiveVouchers] = useState<GwSellerVoucher[]>([]);
  const [vouchersLoading, setVouchersLoading] = useState(false);
  const [vouchersError, setVouchersError] = useState<string | null>(null);

  const [blockedBuyers, setBlockedBuyers] = useState<SellerBlockedBuyer[]>([]);
  const [blockedSheetOpen, setBlockedSheetOpen] = useState(false);
  const [blockFormOpen, setBlockFormOpen] = useState(false);
  const [blockReasonDraft, setBlockReasonDraft] = useState("");
  const [blockActionBusy, setBlockActionBusy] = useState(false);
  const [blockError, setBlockError] = useState<string | null>(null);

  const socketRef = useRef<ChatSocketManager | null>(null);
  const linkedIdRef = useRef<string>("");
  const selectedIdRef = useRef<string>("");
  const conversationsRef = useRef<ChatConversationDTO[]>([]);
  const messagesByConvRef = useRef<Record<string, ChatMessageDTO[]>>({});
  const sellerMarkedReadSeqRef = useRef<Record<string, number>>({});
  const reportedSuggestionIdsRef = useRef<Set<string>>(new Set());
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const composerInputRef = useRef<HTMLInputElement | null>(null);

  linkedIdRef.current = linkedId;
  selectedIdRef.current = selectedId;
  conversationsRef.current = conversations;
  messagesByConvRef.current = messagesByConv;

  const isSellerMessage = useCallback(
    (msg: ChatMessageDTO): boolean => {
      if (msg.sender_role) return msg.sender_role === "seller";
      return Boolean(currentSellerId && msg.sender_id === currentSellerId);
    },
    [currentSellerId]
  );

  const loadConversations = useCallback(async (opts: { silent?: boolean } = {}) => {
    if (!opts.silent) {
      setLoadingConversations(true);
      setConversationsError(null);
    }
    try {
      const [allSettled, unrepliedSettled] = await Promise.allSettled([
        // ponytail: each list is one page of 100 (the server's limit), add paging when shops need more rows.
        api<ConversationsApiResponse>("/api/seller/chat/conversations?page_size=100"),
        api<ConversationsApiResponse>(
          "/api/seller/chat/conversations?unreplied_only=true&page_size=100"
        ),
      ]);
      if (allSettled.status !== "fulfilled") {
        throw allSettled.reason;
      }
      const normalizeList = (rawItems: unknown[] | undefined) =>
        (rawItems ?? [])
          .map((item) => normalizeConversation(item))
          .filter((c): c is ChatConversationDTO => c !== null)
          .sort(
            (a, b) =>
              Date.parse(b.last_message_at || b.updated_at || "") -
              Date.parse(a.last_message_at || a.updated_at || "")
          );
      const list = keepOpenConversation(
        normalizeList(allSettled.value.conversations),
        conversationsRef.current,
        selectedIdRef.current
      );
      const serverUnread = parseUnreadConversationsCount(allSettled.value.unread_conversations);
      const baselineLoadedUnread = countLoadedUnreadConversations(list);
      conversationsRef.current = list;
      setConversations(list);
      setConversationsTotal(allSettled.value.total ?? 0);
      setUnreadSnapshot({
        serverUnreadConversations: serverUnread ?? null,
        baselineLoadedUnread,
      });
      setBuyerReadSeqByConv((prev) => mergeBuyerReadCursorsFromConversations(prev, list));
      for (const conv of list) {
        if (typeof conv.seller_last_read_seq === "number") {
          sellerMarkedReadSeqRef.current[conv.id] = Math.max(
            sellerMarkedReadSeqRef.current[conv.id] ?? 0,
            conv.seller_last_read_seq
          );
        }
      }
      if (unrepliedSettled.status === "fulfilled") {
        const unreplied = normalizeList(unrepliedSettled.value.conversations);
        setUnrepliedConversations(unreplied);
        setUnrepliedNotLoaded(
          countConversationsNotLoaded(unrepliedSettled.value.total, unreplied.length)
        );
      }
      setConversationsError(null);
      setSelectedId((prev) => prev || linkedIdRef.current || (list[0]?.id ?? ""));
    } catch (err) {
      if (!opts.silent) {
        setConversationsError(
          err instanceof ApiError
            ? err.message
            : "Không thể tải danh sách hội thoại. Vui lòng thử lại."
        );
      }
    } finally {
      if (!opts.silent) {
        setLoadingConversations(false);
      }
    }
  }, []);

  const syncConversationRead = useCallback(
    async (convId: string, lastReadSeq?: number, messageId?: string): Promise<ReadSyncResult> =>
      markSellerConversationRead({
        conversationId: convId,
        lastReadSeq,
        messageId,
        sendWsRead: (id, seq, msgId) => Boolean(socketRef.current?.sendRead(id, seq, msgId)),
        postRestRead: (id, body) =>
          api(`/api/seller/chat/conversations/${encodeURIComponent(id)}/read`, {
            method: "POST",
            body,
          }),
      }),
    []
  );

  const clearConversationUnread = useCallback((convId: string) => {
    conversationsRef.current = clearConversationUnreadInList(conversationsRef.current, convId);
    setConversations((prev) => clearConversationUnreadInList(prev, convId));
    setUnrepliedConversations((prev) => clearConversationUnreadInList(prev, convId));
  }, []);

  const syncAndClearUnread = useCallback(
    async (convId: string, lastReadSeq?: number, messageId?: string) => {
      const result = await syncConversationRead(convId, lastReadSeq, messageId);
      if (shouldClearUnreadAfterReadSync(result, true)) {
        if (typeof lastReadSeq === "number" && lastReadSeq > 0) {
          sellerMarkedReadSeqRef.current[convId] = Math.max(
            sellerMarkedReadSeqRef.current[convId] ?? 0,
            lastReadSeq
          );
        }
        clearConversationUnread(convId);
      }
    },
    [clearConversationUnread, syncConversationRead]
  );

  const loadMessages = useCallback(
    async (convId: string, afterId?: string) => {
      if (!convId) return;
      if (!afterId) {
        setLoadingMessages(true);
        setMessagesError(null);
      }
      try {
        const qs = afterId ? `?after=${encodeURIComponent(afterId)}` : "?limit=50";
        const res = await api<MessagesApiResponse>(
          `/api/seller/chat/conversations/${encodeURIComponent(convId)}/messages${qs}`
        );
        const convMeta = normalizeConversation(res.conversation);
        if (convMeta) {
          if (!conversationsRef.current.some((c) => c.id === convId)) {
            conversationsRef.current = [...conversationsRef.current, convMeta];
            setConversations((prev) => keepOpenConversation(prev, [convMeta], convId));
            // The server's unread total counts it already, so it joins the loaded part of that total.
            setUnreadSnapshot((prev) => ({
              ...prev,
              baselineLoadedUnread:
                prev.baselineLoadedUnread + countLoadedUnreadConversations([convMeta]),
            }));
          }
          setBuyerReadSeqByConv((prev) => mergeBuyerReadCursorsFromConversations(prev, [convMeta]));
          if (typeof convMeta.seller_last_read_seq === "number") {
            sellerMarkedReadSeqRef.current[convId] = Math.max(
              sellerMarkedReadSeqRef.current[convId] ?? 0,
              convMeta.seller_last_read_seq
            );
          }
        }
        const parsed = (res.messages ?? [])
          .map((item) => normalizeMessage(item))
          .filter((m): m is ChatMessageDTO => m !== null);
        const merged = afterId
          ? mergeMessages(messagesByConvRef.current[convId] ?? [], parsed)
          : mergeMessages([], parsed);
        setMessagesByConv((prev) => ({
          ...prev,
          [convId]: afterId ? mergeMessages(prev[convId] ?? [], parsed) : mergeMessages([], parsed),
        }));
        const convForMarkRead =
          convMeta ?? conversationsRef.current.find((c) => c.id === convId) ?? null;
        const markTarget = resolveMarkReadTarget({
          messages: merged,
          conversation: convForMarkRead,
          viewerRole: "seller",
          viewerUserId: currentSellerId,
          lastMarkedSeq: sellerMarkedReadSeqRef.current[convId] ?? 0,
        });
        const latest =
          parsed[parsed.length - 1] ?? [...merged].reverse().find((m) => !m.id.startsWith("scli-"));
        if (markTarget.shouldMarkRead) {
          const markSeq = markTarget.lastReadSeq > 0 ? markTarget.lastReadSeq : latest?.seq;
          const markMsgId =
            markTarget.messageId ?? (markTarget.lastReadSeq > 0 ? undefined : latest?.id);
          const syncResult = await syncConversationRead(convId, markSeq, markMsgId);
          if (shouldClearUnreadAfterReadSync(syncResult, true)) {
            if (typeof markSeq === "number" && markSeq > 0) {
              sellerMarkedReadSeqRef.current[convId] = Math.max(
                sellerMarkedReadSeqRef.current[convId] ?? 0,
                markSeq
              );
            }
            clearConversationUnread(convId);
          }
        } else if (shouldClearUnreadAfterReadSync(null, merged.length > 0)) {
          setConversations((prev) => clearConversationUnreadInList(prev, convId));
          setUnrepliedConversations((prev) => clearConversationUnreadInList(prev, convId));
        }
      } catch (err) {
        if (!afterId) {
          const message =
            err instanceof ApiError
              ? err.message
              : "Không thể tải lịch sử tin nhắn. Vui lòng thử lại.";
          setMessagesError(message);
          const listed = conversationsRef.current.some((c) => c.id === convId);
          if (!listed && selectedIdRef.current === convId) {
            // A link to a conversation that cannot be opened: say so and go back to the inbox.
            showToast(message);
            setConversationInAddress("");
            setSelectedId(conversationsRef.current[0]?.id ?? "");
            setMobilePane("list");
          }
        }
      } finally {
        if (!afterId) {
          setLoadingMessages(false);
        }
      }
    },
    [clearConversationUnread, currentSellerId, showToast, syncConversationRead]
  );

  const loadQuickReplies = useCallback(async (signal?: AbortSignal) => {
    try {
      const raw = await api<unknown>("/api/seller/chat/auto-reply", { signal });
      if (signal?.aborted) return;
      setQuickReplies(normalizeQuickReplies(raw));
      setQuickRepliesLoaded(true);
    } catch {
      if (!signal?.aborted) {
        setQuickRepliesLoaded(true);
      }
    }
  }, []);

  const loadBlockedBuyers = useCallback(async (signal?: AbortSignal) => {
    try {
      const res = await api<{ items?: SellerBlockedBuyer[] }>(
        "/api/seller/chat/blocked-buyers?page=1&page_size=100",
        { signal }
      );
      if (signal?.aborted) return;
      setBlockedBuyers(Array.isArray(res.items) ? res.items : []);
    } catch {
      // Non-fatal: seller can still view inbox even if blocked list fails temporarily.
    }
  }, []);

  const loadResponseStats = useCallback(async (signal?: AbortSignal) => {
    try {
      const raw = await api<unknown>("/api/seller/chat/response-stats", { signal });
      if (signal?.aborted) return;
      setResponseStats(normalizeShopResponseStats(raw));
    } catch {
      // Non-fatal.
    }
  }, []);

  const loadActiveShopVouchers = useCallback(async () => {
    setVouchersLoading(true);
    setVouchersError(null);
    try {
      const res = await api<{ vouchers?: GwSellerVoucher[] }>("/api/seller/vouchers?status=ACTIVE");
      setActiveVouchers(filterActiveShopVouchers(res.vouchers ?? []));
    } catch (err) {
      setVouchersError(
        err instanceof ApiError
          ? err.message
          : "Không thể tải danh sách mã giảm giá đang chạy của cửa hàng."
      );
    } finally {
      setVouchersLoading(false);
    }
  }, []);

  useEffect(() => {
    const ctrl = new AbortController();
    void loadQuickReplies(ctrl.signal);
    void loadBlockedBuyers(ctrl.signal);
    void loadResponseStats(ctrl.signal);
    return () => ctrl.abort();
  }, [loadQuickReplies, loadBlockedBuyers, loadResponseStats]);

  useEffect(() => {
    if (attachMode === "voucher") {
      void loadActiveShopVouchers();
    }
  }, [attachMode, loadActiveShopVouchers]);

  useEffect(() => {
    void loadConversations();
  }, [loadConversations]);

  useEffect(() => {
    const ctrl = new AbortController();
    void api<unknown>("/api/seller/assistant/settings", { signal: ctrl.signal })
      .then((raw) => {
        if (ctrl.signal.aborted) return;
        const cfg = normalizeSuggestReplySettings(raw);
        setAiSuggestDisabled(!cfg.suggest_reply_enabled);
      })
      .catch(() => {
        // Default enabled when settings endpoint is unavailable; 409 on suggest-reply still disables cleanly.
      });
    return () => ctrl.abort();
  }, []);

  // Follow a notification link, also when it arrives while the inbox is already open.
  useEffect(() => {
    if (!linkedId || loadingConversations) return;
    setSelectedId(linkedId);
    setMobilePane("thread");
  }, [linkedId, loadingConversations]);

  useEffect(() => {
    if (!selectedId) return;
    setAiSuggestions([]);
    setAiSuggestionId("");
    setPickedAiSuggestion(null);
    setAiError(null);
    setSendError(null);
    void loadMessages(selectedId);
  }, [selectedId, loadMessages]);

  useEffect(() => {
    if (loadingConversations || conversationsError) {
      socketRef.current?.dispose();
      socketRef.current = null;
      return;
    }

    const handleWsEvent = (ev: WsIncomingEvent) => {
      if (ev.type === "message") {
        const convId = ev.conversation_id || ev.message.conversation_id;
        if (!convId) return;
        setMessagesByConv((prev) => ({
          ...prev,
          [convId]: mergeMessages(prev[convId] ?? [], [ev.message]),
        }));
        const active = selectedIdRef.current === convId;
        const actor = classifySellerChatMessage(ev.message, currentSellerId);
        setConversations((prev) => {
          const exists = prev.some((c) => c.id === convId);
          if (!exists) {
            void loadConversations({ silent: true });
            return prev;
          }
          const updated = prev.map((c) =>
            c.id === convId
              ? {
                  ...c,
                  last_message_id: ev.message.id,
                  last_message_preview: ev.message.body,
                  last_message_at: ev.message.created_at,
                  updated_at: ev.message.created_at,
                  unread_count:
                    actor === "seller_human"
                      ? 0
                      : actor === "buyer"
                        ? c.unread_count + 1
                        : c.unread_count,
                }
              : c
          );
          return updated.sort(
            (a, b) =>
              Date.parse(b.last_message_at || b.updated_at || "") -
              Date.parse(a.last_message_at || a.updated_at || "")
          );
        });
        if (actor === "seller_human") {
          setUnrepliedConversations((prev) => prev.filter((c) => c.id !== convId));
        } else if (actor === "buyer") {
          void api<ConversationsApiResponse>(
            "/api/seller/chat/conversations?unreplied_only=true&page_size=100"
          )
            .then((res) => {
              const nextUnreplied = (res.conversations ?? [])
                .map((item) => normalizeConversation(item))
                .filter((c): c is ChatConversationDTO => c !== null)
                .sort(
                  (a, b) =>
                    Date.parse(b.last_message_at || b.updated_at || "") -
                    Date.parse(a.last_message_at || a.updated_at || "")
                );
              setUnrepliedConversations(
                clearConversationUnreadInList(nextUnreplied, selectedIdRef.current)
              );
              setUnrepliedNotLoaded(countConversationsNotLoaded(res.total, nextUnreplied.length));
            })
            .catch(() => null);
        }
        if (active && actor === "buyer") {
          void syncAndClearUnread(convId, ev.message.seq, ev.message.id);
        }
      } else if (ev.type === "read") {
        const convId = ev.conversation_id;
        if (!convId) return;
        setBuyerReadSeqByConv((prev) =>
          applySellerWsReadReceipt(prev, ev, {
            sellerUserId: currentSellerId,
            conversationMessages: messagesByConvRef.current[convId],
          })
        );
      } else if (ev.type === "ack") {
        const convId = ev.conversation_id;
        if (!convId) return;
        if (ev.message) {
          setMessagesByConv((prev) => ({
            ...prev,
            [convId]: mergeMessages(prev[convId] ?? [], [ev.message!]),
          }));
        } else if (ev.client_msg_id) {
          setMessagesByConv((prev) => ({
            ...prev,
            [convId]: (prev[convId] ?? []).map((m) =>
              m.client_msg_id === ev.client_msg_id
                ? { ...m, id: ev.message_id, ...(ev.seq ? { seq: ev.seq } : {}) }
                : m
            ),
          }));
        }
      } else if (ev.type === "error") {
        setSendError(ev.message || "Không thể gửi tin nhắn. Vui lòng thử lại.");
      }
    };

    const manager = createChatSocketManager({
      ticketEndpoint: "/api/seller/chat/ws-ticket",
      onMessage: handleWsEvent,
      onStatusChange: (next) => setConnStatus(next),
      onReconnectSync: async () => {
        await loadConversations({ silent: true });
        const activeId = selectedIdRef.current;
        if (!activeId) return;
        const currentMsgs = messagesByConvRef.current[activeId] ?? [];
        const serverMsgs = currentMsgs.filter((m) => !m.id.startsWith("scli-"));
        const lastId = serverMsgs[serverMsgs.length - 1]?.id;
        await loadMessages(activeId, lastId);
      },
    });
    socketRef.current = manager;
    manager.connect();

    return () => {
      manager.dispose();
      if (socketRef.current === manager) {
        socketRef.current = null;
      }
    };
  }, [
    loadingConversations,
    conversationsError,
    currentSellerId,
    loadConversations,
    loadMessages,
    syncAndClearUnread,
  ]);

  const unreadTotal = useMemo(
    () =>
      resolveSellerUnreadConversationLabelCount({
        serverUnreadConversations: unreadSnapshot.serverUnreadConversations,
        baselineLoadedUnread: unreadSnapshot.baselineLoadedUnread,
        conversations,
      }),
    [unreadSnapshot, conversations]
  );

  useEffect(() => {
    if (!shouldPublishSellerUnreadSync(unreadSnapshot.serverUnreadConversations)) return;
    if (typeof window === "undefined") return;
    window.dispatchEvent(
      new CustomEvent<SellerChatUnreadSyncEventDetail>(SELLER_CHAT_UNREAD_SYNC_EVENT, {
        detail: { unreadConversations: unreadTotal },
      })
    );
  }, [unreadTotal, unreadSnapshot.serverUnreadConversations]);

  const filteredConversations = useMemo(() => {
    const q = query.trim().toLowerCase();
    const source = threadFilter === "unreplied" ? unrepliedConversations : conversations;
    return source.filter((c) => {
      if (threadFilter === "unread" && c.unread_count <= 0) return false;
      if (!q) return true;
      return (
        c.buyer_name.toLowerCase().includes(q) ||
        c.last_message_preview.toLowerCase().includes(q) ||
        c.id.toLowerCase().includes(q)
      );
    });
  }, [conversations, unrepliedConversations, query, threadFilter]);

  const activeConv = useMemo(
    () =>
      filteredConversations.find((c) => c.id === selectedId) ??
      conversations.find((c) => c.id === selectedId) ??
      null,
    [filteredConversations, conversations, selectedId]
  );

  const activeMessages = useMemo(
    () => (activeConv ? (messagesByConv[activeConv.id] ?? []) : []),
    [activeConv, messagesByConv]
  );

  const activeBuyerLastReadSeq = useMemo(
    () => resolveSellerReadCursorForConversation(activeConv, buyerReadSeqByConv),
    [activeConv, buyerReadSeqByConv]
  );

  const lastSeenSellerMessageId = useMemo(
    () =>
      resolveLastSeenOwnMessageId(activeMessages, {
        peerLastReadSeq: activeBuyerLastReadSeq,
        isOwnMessage: isSellerMessage,
      }),
    [activeMessages, activeBuyerLastReadSeq, isSellerMessage]
  );

  const referencedEntities = useMemo(() => {
    const orders: Array<{ id: string; label: string }> = [];
    const products: Array<{ id: string; name: string; priceVnd?: number; image?: string }> = [];
    const seenOrders = new Set<string>();
    const seenProducts = new Set<string>();
    for (const msg of activeMessages) {
      if (msg.kind === "order" && msg.ref_id && !seenOrders.has(msg.ref_id)) {
        seenOrders.add(msg.ref_id);
        const card = parseOrderRefCard(msg);
        orders.push({ id: msg.ref_id, label: card.label });
      } else if (msg.kind === "product" && msg.ref_id && !seenProducts.has(msg.ref_id)) {
        seenProducts.add(msg.ref_id);
        const card = parseProductRefCard(msg);
        products.push({
          id: msg.ref_id,
          name: card.name,
          priceVnd: card.priceVnd,
          image: card.image,
        });
      }
    }
    return { orders, products };
  }, [activeMessages]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [activeMessages.length, activeConv?.id]);

  const offPlatformCheck = useMemo(() => detectOffPlatformContact(draft), [draft]);

  const sendOutgoing = useCallback(
    async (payload: {
      kind: ChatMessageKind;
      body: string;
      ref_id?: string;
      metadata?: Record<string, unknown>;
    }): Promise<boolean> => {
      if (!activeConv) return false;
      const validated = validateSellerOutgoingMessage(payload);
      if (!validated.ok) {
        setSendError(validated.message);
        return false;
      }

      setSendError(null);
      const clientMsgId = createClientMsgId();
      const nowIso = new Date().toISOString();
      const optimistic: ChatMessageDTO = {
        id: clientMsgId,
        conversation_id: activeConv.id,
        sender_id: currentSellerId,
        sender_role: "seller",
        kind: validated.value.kind,
        body: validated.value.body,
        ref_id: validated.value.ref_id,
        client_msg_id: clientMsgId,
        metadata: validated.value.metadata,
        created_at: nowIso,
      };

      const sentLive =
        validated.value.kind === "voucher"
          ? false
          : socketRef.current?.send({
              conversation_id: activeConv.id,
              kind: validated.value.kind,
              body: validated.value.body,
              ref_id: validated.value.ref_id,
              client_msg_id: clientMsgId,
              metadata: validated.value.metadata,
            });

      if (sentLive) {
        setMessagesByConv((prev) => ({
          ...prev,
          [activeConv.id]: mergeMessages(prev[activeConv.id] ?? [], [optimistic]),
        }));
        setConversations((prev) =>
          prev.map((c) =>
            c.id === activeConv.id
              ? {
                  ...c,
                  last_message_preview: validated.value.body,
                  last_message_at: nowIso,
                  unread_count: 0,
                }
              : c
          )
        );
        setUnrepliedConversations((prev) => prev.filter((c) => c.id !== activeConv.id));
        return true;
      }

      setSending(true);
      try {
        const res = await api<SendMessageApiResponse>(
          `/api/seller/chat/conversations/${encodeURIComponent(activeConv.id)}/messages`,
          {
            method: "POST",
            body: {
              kind: validated.value.kind,
              body: validated.value.body,
              ref_id: validated.value.ref_id,
              client_msg_id: clientMsgId,
              ...(validated.value.metadata ? { metadata: validated.value.metadata } : {}),
            },
          }
        );
        const confirmed = normalizeMessage(res.message) ?? optimistic;
        setMessagesByConv((prev) => ({
          ...prev,
          [activeConv.id]: mergeMessages(prev[activeConv.id] ?? [], [confirmed]),
        }));
        setConversations((prev) =>
          prev.map((c) =>
            c.id === activeConv.id
              ? {
                  ...c,
                  last_message_id: confirmed.id,
                  last_message_preview: confirmed.body,
                  last_message_at: confirmed.created_at,
                  unread_count: 0,
                }
              : c
          )
        );
        setUnrepliedConversations((prev) => prev.filter((c) => c.id !== activeConv.id));
        return true;
      } catch (err) {
        setSendError(
          err instanceof ApiError ? err.message : "Không thể gửi tin nhắn. Vui lòng thử lại."
        );
        return false;
      } finally {
        setSending(false);
      }
    },
    [activeConv, currentSellerId]
  );

  const reportSuggestReplyFeedback = useCallback(
    (payload: {
      suggestion_id: string;
      outcome: SuggestReplyOutcome;
      selected_option_id?: string;
    }) => {
      const id = payload.suggestion_id.trim();
      if (!id || reportedSuggestionIdsRef.current.has(id)) return;
      reportedSuggestionIdsRef.current.add(id);
      void api("/api/seller/assistant/suggest-reply/feedback", {
        method: "POST",
        body: {
          suggestion_id: id,
          outcome: payload.outcome,
          ...(payload.selected_option_id ? { selected_option_id: payload.selected_option_id } : {}),
        },
      }).catch(() => {
        // Feedback recording is best-effort and must never block sending messages.
      });
    },
    []
  );

  const handleSendText = async (ev: React.FormEvent) => {
    ev.preventDefault();
    const clean = draft.trim();
    if (!clean || !activeConv || sending) return;
    const picked = pickedAiSuggestion;
    const ok = await sendOutgoing({ kind: "text", body: clean });
    if (ok) {
      const feedbackPayload = buildSuggestReplyFeedbackOnSend(picked, clean);
      if (feedbackPayload) {
        reportSuggestReplyFeedback(feedbackPayload);
      }
      setDraft("");
      setAiSuggestions([]);
      setAiSuggestionId("");
      setPickedAiSuggestion(null);
      showToast(`Đã gửi tin nhắn đến ${activeConv.buyer_name}.`);
    }
  };

  const handleSendAttachment = async (ev: React.FormEvent) => {
    ev.preventDefault();
    if (!activeConv || sending) return;

    let ok = false;
    if (attachMode === "image") {
      ok = await sendOutgoing({ kind: "image", body: attachUrl.trim() });
    } else if (attachMode === "product") {
      const refId = attachRefId.trim();
      const label = attachLabel.trim() || `Sản phẩm ${refId}`;
      ok = await sendOutgoing({
        kind: "product",
        ref_id: refId,
        body: label,
        metadata: { name: label },
      });
    } else if (attachMode === "order") {
      const refId = attachRefId.trim();
      const label = attachLabel.trim() || `Đơn hàng ${refId}`;
      ok = await sendOutgoing({
        kind: "order",
        ref_id: refId,
        body: label,
        metadata: { order_code: refId },
      });
    }

    if (ok) {
      setAttachMode("none");
      setAttachUrl("");
      setAttachRefId("");
      setAttachLabel("");
      showToast("Đã gửi thẻ đính kèm vào hội thoại.");
    }
  };

  const handleSuggestAiReplies = async () => {
    if (!activeConv || aiLoading || aiSuggestDisabled) return;
    setAiLoading(true);
    setAiError(null);
    try {
      const latestProduct = extractLatestProductContextFromMessages(activeMessages);
      const res = await api<unknown>("/api/seller/assistant/suggest-reply", {
        method: "POST",
        body: {
          conversation_id: activeConv.id,
          messages: buildSuggestReplyMessages(activeMessages, isSellerMessage),
          shop_name: shopDisplayName,
          ...(latestProduct
            ? {
                product_id: latestProduct.productId,
                ...(latestProduct.productName ? { product_name: latestProduct.productName } : {}),
              }
            : {}),
        },
      });
      const normalized = normalizeSellerSuggestReplyResponse(res);
      if (normalized.suggestions.length === 0) {
        setAiSuggestionId("");
        setAiSuggestions([]);
        setPickedAiSuggestion(null);
        setAiError("Trợ lý AI chưa tạo được gợi ý cho hội thoại này.");
      } else {
        setAiSuggestDisabled(false);
        setAiSuggestionId(normalized.suggestion_id);
        setAiSuggestions(normalized.suggestions);
        setPickedAiSuggestion(null);
      }
    } catch (err) {
      if (isSuggestReplyDisabledError(err)) {
        setAiSuggestDisabled(true);
        setAiSuggestionId("");
        setAiSuggestions([]);
        setPickedAiSuggestion(null);
        setAiError(null);
      } else {
        setAiError(
          err instanceof ApiError
            ? err.message
            : "Không thể tạo gợi ý trả lời AI. Vui lòng thử lại."
        );
      }
    } finally {
      setAiLoading(false);
    }
  };

  const handleDismissAiSuggestions = () => {
    if (aiSuggestionId) {
      reportSuggestReplyFeedback({
        suggestion_id: aiSuggestionId,
        outcome: "dismissed",
      });
    }
    setAiSuggestions([]);
    setAiSuggestionId("");
    setPickedAiSuggestion(null);
  };

  const handlePickReply = (text: string, aiMeta?: { suggestionId: string; optionId?: string }) => {
    if (aiMeta?.suggestionId) {
      setPickedAiSuggestion({
        suggestionId: aiMeta.suggestionId,
        optionId: aiMeta.optionId,
        text,
      });
    } else {
      setPickedAiSuggestion(null);
    }
    setDraft(text);
    setMobilePane("thread");
    setContextSheetOpen(false);
    composerInputRef.current?.focus();
  };

  const handleSendVoucherCard = async (voucher: GwSellerVoucher) => {
    if (!activeConv || sending) return;
    const payload = buildVoucherMessagePayload(voucher);
    const ok = await sendOutgoing(payload);
    if (ok) {
      setAttachMode("none");
      showToast(`Đã gửi mã giảm giá ${voucher.code} cho ${activeConv.buyer_name}.`);
    }
  };

  const persistQuickReplies = async (nextList: SellerQuickReply[], successMsg: string) => {
    const checked = validateQuickReplies(nextList);
    if (!checked.ok) {
      setQrError(checked.message);
      return false;
    }
    setQrSaving(true);
    setQrError(null);
    try {
      const res = await api<unknown>("/api/seller/chat/auto-reply", {
        method: "PUT",
        body: { quick_replies: checked.value },
      });
      setQuickReplies(normalizeQuickReplies(res));
      showToast(successMsg);
      return true;
    } catch (err) {
      setQrError(
        err instanceof ApiError ? err.message : "Không thể lưu câu trả lời nhanh. Vui lòng thử lại."
      );
      return false;
    } finally {
      setQrSaving(false);
    }
  };

  const handleSaveQuickReplyDraft = async (e: React.FormEvent) => {
    e.preventDefault();
    const fieldErrs = validateQuickReplyDraftFields({
      title: qrTitleDraft,
      text: qrTextDraft,
    });
    if (hasQuickReplyDraftFieldErrors(fieldErrs)) {
      setQrFieldErrors(fieldErrs);
      setQrError(null);
      return;
    }
    setQrFieldErrors({});
    const title = qrTitleDraft.trim();
    const text = qrTextDraft.trim();
    const nextList = qrEditingId
      ? quickReplies.map((item) => (item.id === qrEditingId ? { ...item, title, text } : item))
      : [...quickReplies, { id: `qr-${Date.now().toString(36)}`, title, text }];
    const ok = await persistQuickReplies(
      nextList,
      qrEditingId ? "Đã cập nhật câu trả lời nhanh." : "Đã thêm câu trả lời nhanh."
    );
    if (ok) {
      setQrEditingId(null);
      setQrTitleDraft("");
      setQrTextDraft("");
      setQrFieldErrors({});
    }
  };

  const handleConfirmDeleteQuickReply = async (id: string) => {
    const nextList = quickReplies.filter((item) => item.id !== id);
    await persistQuickReplies(nextList, "Đã xóa câu trả lời nhanh.");
    setConfirmDeleteQr(null);
    if (qrEditingId === id) {
      setQrEditingId(null);
      setQrTitleDraft("");
      setQrTextDraft("");
      setQrFieldErrors({});
    }
  };

  const handleBlockActiveBuyer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeConv || blockActionBusy) return;
    const checked = validateBlockBuyerInput({
      buyer_id: activeConv.buyer_id,
      reason: blockReasonDraft,
    });
    if (!checked.ok) {
      setBlockError(checked.message);
      return;
    }
    setBlockActionBusy(true);
    setBlockError(null);
    try {
      const res = await api<{ blocked?: SellerBlockedBuyer; already_blocked?: boolean }>(
        "/api/seller/chat/blocked-buyers",
        {
          method: "POST",
          body: checked.value,
        }
      );
      if (res.blocked) {
        setBlockedBuyers((prev) => {
          const filtered = prev.filter((item) => item.buyer_id !== res.blocked!.buyer_id);
          return [res.blocked!, ...filtered];
        });
      } else {
        void loadBlockedBuyers();
      }
      setBlockFormOpen(false);
      setBlockReasonDraft("");
      showToast(`Đã chặn khách hàng ${activeConv.buyer_name} khỏi hộp thư cửa hàng.`);
    } catch (err) {
      setBlockError(
        err instanceof ApiError ? err.message : "Không thể chặn khách hàng. Vui lòng thử lại."
      );
    } finally {
      setBlockActionBusy(false);
    }
  };

  const handleUnblockBuyer = async (buyerId: string, buyerLabel?: string) => {
    if (!buyerId || blockActionBusy) return;
    setBlockActionBusy(true);
    setBlockError(null);
    try {
      await api(`/api/seller/chat/blocked-buyers/${encodeURIComponent(buyerId)}`, {
        method: "DELETE",
      });
      setBlockedBuyers((prev) => prev.filter((item) => item.buyer_id !== buyerId));
      showToast(
        buyerLabel
          ? `Đã bỏ chặn khách hàng ${buyerLabel}.`
          : "Đã bỏ chặn khách hàng khỏi danh sách."
      );
    } catch (err) {
      setBlockError(
        err instanceof ApiError ? err.message : "Không thể bỏ chặn khách hàng. Vui lòng thử lại."
      );
    } finally {
      setBlockActionBusy(false);
    }
  };

  const handleSelectThread = (id: string) => {
    setConversationInAddress(id);
    setSelectedId(id);
    setBlockFormOpen(false);
    setBlockError(null);
    setMobilePane("thread");
  };

  const activeBuyerBlocked = Boolean(
    activeConv && isBuyerBlocked(activeConv.buyer_id, blockedBuyers)
  );

  const statusInfo = connectionStatusMeta(connStatus);

  const renderContextBody = () => {
    if (!activeConv) {
      return (
        <p className="p-4 text-sm text-muted-foreground">
          Chọn hội thoại để xem thông tin khách hàng.
        </p>
      );
    }

    return (
      <div className="space-y-4 p-4 text-sm">
        <div className="space-y-3">
          <div className="flex items-center gap-2.5">
            <Avatar className="size-9 shrink-0">
              <AvatarFallback className={cn("text-xs font-semibold", AVATAR_TONE_CLASSES[0])}>
                {getSellerChatInitials(activeConv.buyer_name)}
              </AvatarFallback>
            </Avatar>
            <div className="min-w-0 flex-1">
              <div className="truncate font-semibold text-foreground">{activeConv.buyer_name}</div>
              {(() => {
                const source = formatSellerChatSourceLabel(shopDisplayName, activeConv.site_host);
                return (
                  <div
                    className="truncate text-xs text-muted-foreground"
                    title={source.hostHint ? `${source.label} (${source.hostHint})` : source.label}
                  >
                    {source.label}
                  </div>
                );
              })()}
            </div>
          </div>

          <div className="space-y-1.5 rounded-lg border border-border bg-card p-3 tabular-nums">
            <div className="flex items-baseline justify-between gap-2">
              <span className="text-muted-foreground">Tin nhắn</span>
              <strong className="font-semibold text-foreground">
                {formatInt(activeMessages.length)}
              </strong>
            </div>
            {activeConv.last_message_at ? (
              <div className="flex items-baseline justify-between gap-2">
                <span className="text-muted-foreground">Gần nhất</span>
                <strong className="font-semibold text-foreground">
                  {formatTimeVi(activeConv.last_message_at)}
                </strong>
              </div>
            ) : null}
          </div>

          <div className="flex flex-col gap-1.5">
            <Button variant="outline" size="xs" className="justify-between bg-card" asChild>
              <Link href="/seller/orders">
                <span>Đơn hàng của cửa hàng</span>
                <ExternalLink className="size-3.5" aria-hidden="true" />
              </Link>
            </Button>
            <Button variant="outline" size="xs" className="justify-between bg-card" asChild>
              <Link href="/seller/profile?tab=autoreply">
                <span>Trả lời tự động</span>
                <ExternalLink className="size-3.5" aria-hidden="true" />
              </Link>
            </Button>
            {activeConv.buyer_id ? (
              activeBuyerBlocked ? (
                <Button
                  type="button"
                  variant="outline"
                  size="xs"
                  disabled={blockActionBusy}
                  onClick={() =>
                    void handleUnblockBuyer(activeConv.buyer_id, activeConv.buyer_name)
                  }
                  className="justify-between bg-card"
                >
                  <span>Bỏ chặn khách hàng này</span>
                  <ShieldCheck className="size-3.5 text-badge-success-ink" aria-hidden="true" />
                </Button>
              ) : (
                <Button
                  type="button"
                  variant="outline"
                  size="xs"
                  disabled={blockActionBusy}
                  onClick={() => {
                    setBlockError(null);
                    setBlockFormOpen((prev) => !prev);
                  }}
                  className="justify-between bg-card text-destructive hover:text-destructive"
                >
                  <span>Chặn khách hàng</span>
                  <Ban className="size-3.5" aria-hidden="true" />
                </Button>
              )
            ) : null}
          </div>

          {blockFormOpen && !activeBuyerBlocked && activeConv.buyer_id ? (
            <form
              onSubmit={(e) => void handleBlockActiveBuyer(e)}
              className="space-y-2 rounded-lg border border-destructive/30 bg-card p-2.5"
            >
              <Label htmlFor="block-buyer-reason" className="text-xs font-semibold">
                Lý do chặn (tùy chọn)
              </Label>
              <Textarea
                id="block-buyer-reason"
                value={blockReasonDraft}
                onChange={(e) => setBlockReasonDraft(e.target.value)}
                placeholder="Ví dụ: Gửi tin nhắn rác hoặc quấy rối..."
                rows={2}
                maxLength={MAX_BLOCK_REASON_RUNES}
                className="text-xs"
              />
              {blockError ? <p className="text-xs text-destructive">{blockError}</p> : null}
              <div className="flex items-center justify-end gap-1.5">
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  disabled={blockActionBusy}
                  onClick={() => {
                    setBlockFormOpen(false);
                    setBlockReasonDraft("");
                    setBlockError(null);
                  }}
                >
                  Hủy
                </Button>
                <Button type="submit" variant="destructive" size="xs" disabled={blockActionBusy}>
                  {blockActionBusy ? "Đang chặn..." : "Xác nhận chặn"}
                </Button>
              </div>
            </form>
          ) : null}
        </div>

        <Separator />

        <div className="space-y-2">
          <h3 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
            Đơn hàng &amp; sản phẩm đã nhắc
          </h3>
          {referencedEntities.orders.length === 0 && referencedEntities.products.length === 0 ? (
            <div className="space-y-2 text-xs text-muted-foreground">
              <p>Chưa có đơn hàng hoặc sản phẩm nào trong hội thoại.</p>
              <div className="flex flex-wrap gap-1.5">
                <Button
                  type="button"
                  variant="outline"
                  size="xs"
                  onClick={() => {
                    setAttachMode("product");
                    setMobilePane("thread");
                    setContextSheetOpen(false);
                  }}
                >
                  Gửi sản phẩm
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="xs"
                  onClick={() => {
                    setAttachMode("order");
                    setMobilePane("thread");
                    setContextSheetOpen(false);
                  }}
                >
                  Gửi đơn hàng
                </Button>
              </div>
            </div>
          ) : (
            <div className="space-y-2">
              {referencedEntities.orders.map((ord) => (
                <Link
                  key={`ctx-ord-${ord.id}`}
                  href={`/seller/orders/${encodeURIComponent(ord.id)}`}
                  className="flex items-center gap-2.5 rounded-lg border border-border bg-card p-2.5 transition-colors hover:border-brand/50"
                >
                  <ShoppingBag className="size-4 shrink-0 text-brand" aria-hidden="true" />
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-semibold text-foreground">{ord.label}</div>
                    <div className="text-xs text-muted-foreground">Xem chi tiết đơn hàng</div>
                  </div>
                </Link>
              ))}
              {referencedEntities.products.map((prod) => (
                <Link
                  key={`ctx-prod-${prod.id}`}
                  href={`/seller/products/${encodeURIComponent(prod.id)}`}
                  className="flex items-center gap-2.5 rounded-lg border border-border bg-card p-2.5 transition-colors hover:border-brand/50"
                >
                  {prod.image ? (
                    <img
                      src={prod.image}
                      alt={prod.name}
                      className="size-9 shrink-0 rounded-md border border-border bg-muted object-cover"
                    />
                  ) : (
                    <Package className="size-4 shrink-0 text-brand" aria-hidden="true" />
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-semibold text-foreground">{prod.name}</div>
                    {prod.priceVnd !== undefined ? (
                      <div className="text-xs text-muted-foreground tabular-nums">
                        {formatVnd(prod.priceVnd)}
                      </div>
                    ) : null}
                  </div>
                </Link>
              ))}
            </div>
          )}
        </div>

        <Separator />

        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
              Câu trả lời nhanh
            </h3>
            <Button
              type="button"
              variant="ghost"
              size="xs"
              onClick={() => {
                setQrError(null);
                setQrEditingId(null);
                setQrTitleDraft("");
                setQrTextDraft("");
                setQuickReplySheetOpen(true);
              }}
            >
              Quản lý
            </Button>
          </div>
          {!quickRepliesLoaded ? (
            <div className="space-y-2">
              <Skeleton className="h-12 w-full" />
              <Skeleton className="h-12 w-full" />
            </div>
          ) : quickReplies.length === 0 ? (
            <div className="space-y-2 rounded-lg border border-dashed border-border bg-card p-3 text-xs text-muted-foreground">
              <p>Chưa có câu trả lời nhanh nào được lưu cho cửa hàng.</p>
              <Button
                type="button"
                variant="outline"
                size="xs"
                onClick={() => {
                  setQrError(null);
                  setQuickReplySheetOpen(true);
                }}
              >
                <Plus className="size-3.5" aria-hidden="true" />
                <span>Tạo câu trả lời nhanh</span>
              </Button>
            </div>
          ) : (
            <div className="space-y-2">
              {quickReplies.map((tpl) => (
                <button
                  key={tpl.id}
                  type="button"
                  onClick={() => handlePickReply(tpl.text)}
                  className="flex w-full flex-col gap-0.5 rounded-lg border border-border bg-card p-2.5 text-left transition-colors hover:border-brand/50 hover:bg-accent/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <span className="text-xs font-semibold text-foreground">{tpl.title}</span>
                  <span className="line-clamp-2 text-xs text-muted-foreground">{tpl.text}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-4">
      <PageHeader
        title="Tin nhắn"
        subtitle={
          responseStats ? (
            <span className="tabular-nums">
              {responseStats.conversations_considered > 0
                ? `Tỷ lệ phản hồi: ${responseStats.response_rate_pct}% · Thời gian phản hồi trung bình: ${formatAvgResponseTimeVi(responseStats.avg_first_response_seconds, responseStats.conversations_considered)} (${responseStats.window_days} ngày gần nhất)`
                : `Tỷ lệ phản hồi (${responseStats.window_days} ngày): chưa có hội thoại đủ điều kiện tính`}
            </span>
          ) : undefined
        }
        badges={<StatusBadge tone={statusInfo.tone}>{statusInfo.label}</StatusBadge>}
        secondaryActions={
          <>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                setQrError(null);
                setQuickReplySheetOpen(true);
              }}
            >
              <span>Câu trả lời nhanh ({formatInt(quickReplies.length)})</span>
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                setBlockError(null);
                setBlockedSheetOpen(true);
              }}
            >
              <Ban className="size-3.5" aria-hidden="true" />
              <span>Đã chặn ({formatInt(blockedBuyers.length)})</span>
            </Button>
          </>
        }
        primaryAction={
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => {
              void loadConversations();
              void loadResponseStats();
              void loadBlockedBuyers();
            }}
            disabled={loadingConversations}
          >
            <RefreshCw
              className={cn("size-3.5", loadingConversations && "animate-spin")}
              aria-hidden="true"
            />
            <span>Làm mới</span>
          </Button>
        }
      />

      {loadingConversations ? (
        <Card role="status" aria-label="Đang tải hộp thư khách hàng...">
          <CardContent className="space-y-3 py-5">
            {Array.from({ length: 5 }).map((_, idx) => (
              <Skeleton key={idx} className="h-12 w-full" />
            ))}
          </CardContent>
        </Card>
      ) : null}

      {!loadingConversations && conversationsError ? (
        <ErrorState
          title="Không thể kết nối hộp thư"
          description={conversationsError}
          onRetry={() => void loadConversations()}
        />
      ) : null}

      {!loadingConversations && !conversationsError && conversations.length === 0 ? (
        <EmptyState
          icon={MessageSquare}
          title="Chưa có tin nhắn khách hàng"
          description="Khi khách hàng nhắn hỏi về sản phẩm, phân loại hoặc đơn hàng, hội thoại sẽ hiển thị tại đây."
          action={
            <Button size="sm" asChild>
              <Link href="/seller/orders">Xem đơn hàng</Link>
            </Button>
          }
        />
      ) : null}

      {!loadingConversations && !conversationsError && conversations.length > 0 ? (
        <section
          aria-label="Hộp thư khách hàng"
          className="grid h-[clamp(380px,calc(100svh-280px),620px)] grid-cols-1 overflow-hidden rounded-xl bg-card shadow-card md:h-[clamp(520px,calc(100svh-180px),740px)] md:grid-cols-[300px_minmax(0,1fr)] xl:grid-cols-[300px_minmax(0,1fr)_272px]"
        >
          {/* Column 1: Conversations List */}
          <div
            className={cn(
              "flex min-h-0 flex-col border-border md:border-r",
              mobilePane !== "list" ? "hidden md:flex" : "flex"
            )}
          >
            <div className="space-y-2 border-b border-border p-3">
              <div className="relative">
                <Search
                  className="pointer-events-none absolute top-2.5 left-2.5 size-4 text-muted-foreground"
                  aria-hidden="true"
                />
                <Input
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Tìm khách hàng hoặc tin nhắn..."
                  aria-label="Tìm hội thoại khách hàng"
                  className="h-9 bg-card pl-8 text-sm"
                />
              </div>

              <div
                role="tablist"
                aria-label="Lọc hội thoại"
                className="flex flex-wrap items-center gap-1.5"
              >
                <Button
                  type="button"
                  role="tab"
                  aria-selected={threadFilter === "all"}
                  size="xs"
                  variant={threadFilter === "all" ? "default" : "secondary"}
                  onClick={() => setThreadFilter("all")}
                  className="tabular-nums"
                >
                  Tất cả ({formatInt(Math.max(conversationsTotal, conversations.length))})
                </Button>
                <Button
                  type="button"
                  role="tab"
                  aria-selected={threadFilter === "unread"}
                  size="xs"
                  variant={threadFilter === "unread" ? "default" : "secondary"}
                  onClick={() => setThreadFilter("unread")}
                  className="tabular-nums"
                >
                  Chưa đọc ({formatInt(unreadTotal)})
                </Button>
                <Button
                  type="button"
                  role="tab"
                  aria-selected={threadFilter === "unreplied"}
                  size="xs"
                  variant={threadFilter === "unreplied" ? "default" : "secondary"}
                  onClick={() => {
                    setThreadFilter("unreplied");
                    void loadConversations({ silent: true });
                  }}
                  className="tabular-nums"
                >
                  Chưa trả lời ({formatInt(unrepliedConversations.length + unrepliedNotLoaded)})
                </Button>
              </div>
            </div>

            <div
              role="listbox"
              aria-label="Danh sách hội thoại"
              className="flex-1 divide-y divide-border overflow-y-auto"
            >
              {filteredConversations.length === 0 ? (
                <p className="p-5 text-center text-sm text-muted-foreground">
                  Không có hội thoại phù hợp.
                </p>
              ) : (
                filteredConversations.map((conv, idx) => {
                  const isSelected = activeConv?.id === conv.id;
                  const unread = conv.unread_count > 0;
                  return (
                    <button
                      key={conv.id}
                      type="button"
                      role="option"
                      aria-selected={isSelected}
                      onClick={() => handleSelectThread(conv.id)}
                      className={cn(
                        "flex w-full items-start gap-2.5 px-3 py-3 text-left transition-colors hover:bg-accent/55 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
                        isSelected && "bg-accent/75"
                      )}
                    >
                      <span
                        aria-hidden="true"
                        className={cn(
                          "mt-2 size-2 shrink-0 rounded-full",
                          unread ? "bg-brand" : "bg-transparent"
                        )}
                      />
                      <Avatar className="size-8 shrink-0">
                        <AvatarFallback
                          className={cn(
                            "text-xs font-semibold",
                            AVATAR_TONE_CLASSES[idx % AVATAR_TONE_CLASSES.length]
                          )}
                        >
                          {getSellerChatInitials(conv.buyer_name)}
                        </AvatarFallback>
                      </Avatar>
                      <span className="min-w-0 flex-1 space-y-0.5">
                        <span className="flex items-baseline justify-between gap-2">
                          <span
                            className={cn(
                              "truncate text-sm",
                              unread
                                ? "font-semibold text-foreground"
                                : "font-medium text-foreground"
                            )}
                          >
                            {conv.buyer_name}
                          </span>
                          {conv.last_message_at ? (
                            <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                              {formatTimeVi(conv.last_message_at)}
                            </span>
                          ) : null}
                        </span>
                        <span
                          className={cn(
                            "block truncate text-xs",
                            unread ? "font-medium text-foreground" : "text-muted-foreground"
                          )}
                        >
                          {conv.last_message_preview || "Chưa có tin nhắn"}
                        </span>
                        <span className="flex items-center justify-between gap-2 pt-0.5">
                          {(() => {
                            const source = formatSellerChatSourceLabel(
                              shopDisplayName,
                              conv.site_host
                            );
                            return (
                              <span
                                className="truncate text-xs text-muted-foreground"
                                title={
                                  source.hostHint
                                    ? `${source.label} (${source.hostHint})`
                                    : source.label
                                }
                              >
                                {source.label}
                              </span>
                            );
                          })()}
                          {unread ? (
                            <Badge variant="info" className="px-1.5 py-0 text-xs tabular-nums">
                              {conv.unread_count}
                            </Badge>
                          ) : null}
                        </span>
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          </div>

          {/* Column 2: Active Message Stream & Composer */}
          <div
            className={cn(
              "flex min-h-0 min-w-0 flex-col",
              mobilePane !== "thread" ? "hidden md:flex" : "flex"
            )}
          >
            {activeConv ? (
              <>
                <div className="flex items-center justify-between gap-2 border-b border-border px-4 py-3">
                  <div className="flex min-w-0 items-center gap-2">
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      aria-label="Quay lại danh sách hội thoại"
                      onClick={() => {
                        setConversationInAddress("");
                        setMobilePane("list");
                      }}
                      className="md:hidden"
                    >
                      <ArrowLeft className="size-4" aria-hidden="true" />
                    </Button>
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <h2 className="truncate text-sm font-semibold text-foreground">
                          {activeConv.buyer_name}
                        </h2>
                        {activeBuyerBlocked ? (
                          <StatusBadge tone="critical">Đã chặn</StatusBadge>
                        ) : null}
                      </div>
                      {(() => {
                        const source = formatSellerChatSourceLabel(
                          shopDisplayName,
                          activeConv.site_host
                        );
                        return (
                          <p
                            className="truncate text-xs text-muted-foreground"
                            title={
                              source.hostHint
                                ? `${source.label} (${source.hostHint})`
                                : source.label
                            }
                          >
                            {source.label}
                          </p>
                        );
                      })()}
                    </div>
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    size="xs"
                    className="xl:hidden"
                    onClick={() => setContextSheetOpen(true)}
                  >
                    <User className="size-3.5" aria-hidden="true" />
                    <span>Thông tin</span>
                  </Button>
                </div>

                <div className="flex-1 space-y-3 overflow-y-auto p-4" aria-live="polite">
                  {loadingMessages && activeMessages.length === 0 ? (
                    <div className="space-y-2.5">
                      <Skeleton className="h-12 w-2/3" />
                      <Skeleton className="ml-auto h-12 w-1/2" />
                      <Skeleton className="h-12 w-3/5" />
                    </div>
                  ) : messagesError && activeMessages.length === 0 ? (
                    <ErrorState
                      title="Không thể tải tin nhắn"
                      description={messagesError}
                      onRetry={() => void loadMessages(activeConv.id)}
                    />
                  ) : activeMessages.length === 0 ? (
                    <p className="py-8 text-center text-sm text-muted-foreground">
                      Chưa có tin nhắn. Gửi lời chào đến khách hàng ngay bên dưới.
                    </p>
                  ) : (
                    activeMessages.map((msg) => {
                      const sellerSent = isSellerMessage(msg);
                      return (
                        <div
                          key={msg.id}
                          className={cn(
                            "flex max-w-5/6 flex-col gap-1",
                            sellerSent ? "ml-auto items-end" : "mr-auto items-start"
                          )}
                        >
                          <div
                            className={cn(
                              "rounded-xl px-3.5 py-2.5 text-sm break-words",
                              sellerSent
                                ? "bg-primary text-primary-foreground"
                                : "bg-muted text-foreground"
                            )}
                          >
                            {msg.kind === "image" ? (
                              (() => {
                                const safeImg = resolveChatImageDisplaySrc(msg.body);
                                if (!safeImg) {
                                  return (
                                    <span className="text-xs opacity-80">
                                      Ảnh đính kèm không hợp lệ.
                                    </span>
                                  );
                                }
                                return (
                                  <a
                                    href={safeImg}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="block"
                                  >
                                    <img
                                      src={safeImg}
                                      alt="Ảnh đính kèm trong hội thoại"
                                      className="h-60 max-w-60 rounded-md object-cover"
                                    />
                                  </a>
                                );
                              })()
                            ) : msg.kind === "product" ? (
                              (() => {
                                const card = parseProductRefCard(msg);
                                return (
                                  <Link
                                    href={`/seller/products/${encodeURIComponent(msg.ref_id)}`}
                                    className="flex min-w-48 items-center gap-2.5"
                                  >
                                    {card.image ? (
                                      <img
                                        src={card.image}
                                        alt={card.name}
                                        className="size-10 shrink-0 rounded-md bg-card object-cover"
                                      />
                                    ) : null}
                                    <span className="min-w-0 flex-1 space-y-0.5 text-xs">
                                      <span className="block opacity-75">Sản phẩm</span>
                                      <span className="block truncate font-semibold">
                                        {card.name}
                                      </span>
                                      {card.priceVnd !== undefined ? (
                                        <span className="block tabular-nums opacity-90">
                                          {formatVnd(card.priceVnd)}
                                        </span>
                                      ) : null}
                                    </span>
                                  </Link>
                                );
                              })()
                            ) : msg.kind === "order" ? (
                              (() => {
                                const card = parseOrderRefCard(msg);
                                return (
                                  <Link
                                    href={`/seller/orders/${encodeURIComponent(msg.ref_id)}`}
                                    className="flex min-w-48 items-center gap-2.5"
                                  >
                                    <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-primary-foreground/15">
                                      <Package className="size-4" aria-hidden="true" />
                                    </span>
                                    <span className="min-w-0 flex-1 space-y-0.5 text-xs">
                                      <span className="block opacity-75">Đơn hàng</span>
                                      <span className="block truncate font-semibold">
                                        {card.label}
                                      </span>
                                      <span className="block opacity-85">
                                        Xem chi tiết đơn hàng
                                      </span>
                                    </span>
                                  </Link>
                                );
                              })()
                            ) : msg.kind === "voucher" ? (
                              (() => {
                                const card = parseVoucherCard(msg);
                                return (
                                  <div className="min-w-52 space-y-1.5 text-xs">
                                    <div className="flex items-center justify-between gap-2">
                                      <span className="inline-flex items-center gap-1 font-medium opacity-85">
                                        <Ticket className="size-3.5" aria-hidden="true" />
                                        <span>Mã giảm giá cửa hàng</span>
                                      </span>
                                      <span className="rounded-md bg-primary-foreground/15 px-1.5 py-0.5 font-mono text-xs font-semibold">
                                        {card.code}
                                      </span>
                                    </div>
                                    <div className="flex flex-wrap items-center gap-1.5 font-semibold">
                                      <span>{card.discountLabel}</span>
                                      {card.newUserOnly ? (
                                        <span className="rounded-full bg-primary-foreground/15 px-1.5 py-0.5 text-xs font-medium">
                                          Khách mới
                                        </span>
                                      ) : null}
                                    </div>
                                    {card.title && card.title !== card.code ? (
                                      <div className="opacity-90">{card.title}</div>
                                    ) : null}
                                    <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-xs tabular-nums opacity-80">
                                      {card.minOrderVnd > 0 ? (
                                        <span>Đơn từ {formatVnd(card.minOrderVnd)}</span>
                                      ) : (
                                        <span>Không yêu cầu đơn tối thiểu</span>
                                      )}
                                      {card.endsAt ? (
                                        <span>Hạn sử dụng: {formatDateTimeVi(card.endsAt)}</span>
                                      ) : null}
                                    </div>
                                  </div>
                                );
                              })()
                            ) : (
                              <span className="whitespace-pre-wrap">{msg.body}</span>
                            )}
                          </div>
                          <span className="text-xs text-muted-foreground tabular-nums">
                            {sellerSent
                              ? msg.is_auto_reply
                                ? "Trả lời tự động"
                                : shopDisplayName
                              : msg.sender_role === "support"
                                ? SUPPORT_STAFF_SENDER_LABEL
                                : activeConv.buyer_name}
                            , {formatDateTimeVi(msg.created_at)}
                            {sellerSent && msg.id === lastSeenSellerMessageId ? " · Đã xem" : ""}
                          </span>
                        </div>
                      );
                    })
                  )}
                  <div ref={messagesEndRef} />
                </div>

                {aiSuggestDisabled ? (
                  <div
                    role="status"
                    className="flex flex-wrap items-center justify-between gap-2 border-t border-border bg-muted/60 px-4 py-2 text-xs text-muted-foreground"
                  >
                    <span>Gợi ý trả lời AI đang tắt trong cài đặt cửa hàng.</span>
                    <Link
                      href="/seller/profile?tab=autoreply"
                      className="font-medium text-brand hover:underline"
                    >
                      Bật lại trong cài đặt
                    </Link>
                  </div>
                ) : aiSuggestions.length > 0 ? (
                  <div
                    aria-label="Gợi ý trả lời từ trợ lý AI"
                    className="space-y-2 border-t border-border bg-badge-info-bg/45 px-4 py-2.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-brand">
                        <Sparkles className="size-3.5" aria-hidden="true" />
                        <span>Gợi ý AI — chọn để điền vào ô nhập</span>
                      </span>
                      <Button
                        type="button"
                        variant="ghost"
                        size="xs"
                        onClick={handleDismissAiSuggestions}
                      >
                        Ẩn
                      </Button>
                    </div>
                    <div className="flex flex-col gap-1.5">
                      {aiSuggestions.map((option, idx) => (
                        <button
                          key={option.id ?? `${idx}-${option.text.slice(0, 16)}`}
                          type="button"
                          onClick={() =>
                            handlePickReply(
                              option.text,
                              aiSuggestionId
                                ? { suggestionId: aiSuggestionId, optionId: option.id }
                                : undefined
                            )
                          }
                          className="rounded-lg border border-border bg-card px-3 py-2 text-left text-xs text-foreground transition-colors hover:bg-accent/55"
                        >
                          {option.text}
                        </button>
                      ))}
                    </div>
                  </div>
                ) : null}

                {aiError ? (
                  <div
                    role="status"
                    className="border-t border-border bg-muted px-4 py-2 text-xs text-muted-foreground"
                  >
                    {aiError}
                  </div>
                ) : null}

                {offPlatformCheck.flagged ? (
                  <div
                    role="note"
                    className="flex items-center gap-2 border-t border-border bg-badge-warning-bg px-4 py-2 text-xs text-badge-warning-ink"
                  >
                    <AlertTriangle className="size-3.5 shrink-0" aria-hidden="true" />
                    <span>
                      Tránh trao đổi số điện thoại hoặc dẫn khách hàng giao dịch ngoài nền tảng.
                    </span>
                  </div>
                ) : null}

                {sendError ? (
                  <div
                    role="alert"
                    className="border-t border-border bg-badge-critical-bg px-4 py-2 text-xs font-medium text-badge-critical-ink"
                  >
                    {sendError}
                  </div>
                ) : null}

                {attachMode === "voucher" ? (
                  <div className="space-y-2 border-t border-border bg-muted/40 px-4 py-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-foreground">
                        Chọn mã giảm giá đang chạy để gửi cho khách hàng
                      </span>
                      <Button
                        type="button"
                        variant="ghost"
                        size="xs"
                        onClick={() => {
                          setAttachMode("none");
                          setSendError(null);
                        }}
                      >
                        Đóng
                      </Button>
                    </div>
                    {vouchersLoading ? (
                      <div className="space-y-1.5">
                        <Skeleton className="h-10 w-full" />
                        <Skeleton className="h-10 w-full" />
                      </div>
                    ) : vouchersError ? (
                      <p className="text-xs text-destructive">{vouchersError}</p>
                    ) : activeVouchers.length === 0 ? (
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                        <span>Cửa hàng hiện chưa có mã giảm giá nào đang hoạt động.</span>
                        <Link
                          href="/seller/promotions"
                          className="font-medium text-brand hover:underline"
                        >
                          Tạo mã giảm giá
                        </Link>
                      </div>
                    ) : (
                      <div className="max-h-44 space-y-1.5 overflow-y-auto pr-1">
                        {activeVouchers.map((voucher) => (
                          <div
                            key={voucher.id}
                            className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-card px-3 py-2"
                          >
                            <div className="min-w-0 flex-1 space-y-0.5 text-xs">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="font-mono font-semibold text-foreground">
                                  {voucher.code}
                                </span>
                                <span className="font-medium text-brand">
                                  {formatVoucherDiscountLabel(voucher)}
                                </span>
                                {voucher.new_user_only ? (
                                  <Badge variant="info">Khách mới</Badge>
                                ) : null}
                              </div>
                              <div className="truncate text-xs text-muted-foreground tabular-nums">
                                {voucher.name ? `${voucher.name} · ` : ""}
                                Đơn từ {formatVnd(voucher.min_order_vnd || 0)} · Còn{" "}
                                {formatInt(voucher.remaining_quota)} lượt
                              </div>
                            </div>
                            <Button
                              type="button"
                              size="xs"
                              disabled={sending}
                              onClick={() => void handleSendVoucherCard(voucher)}
                            >
                              Gửi mã
                            </Button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                ) : attachMode !== "none" ? (
                  <form
                    onSubmit={handleSendAttachment}
                    className="flex flex-wrap items-center gap-2 border-t border-border bg-muted/40 px-4 py-2.5"
                  >
                    {attachMode === "image" ? (
                      <Input
                        type="text"
                        value={attachUrl}
                        onChange={(e) => setAttachUrl(e.target.value)}
                        placeholder="Liên kết ảnh, ví dụ: https://..."
                        aria-label="Liên kết ảnh cần gửi"
                        className="h-8 min-w-44 flex-1 bg-card text-xs"
                      />
                    ) : (
                      <>
                        <Input
                          type="text"
                          value={attachRefId}
                          onChange={(e) => setAttachRefId(e.target.value)}
                          placeholder={
                            attachMode === "product" ? "Nhập mã sản phẩm..." : "Nhập mã đơn hàng..."
                          }
                          aria-label={attachMode === "product" ? "Mã sản phẩm" : "Mã đơn hàng"}
                          className="h-8 min-w-36 flex-1 bg-card text-xs"
                        />
                        <Input
                          type="text"
                          value={attachLabel}
                          onChange={(e) => setAttachLabel(e.target.value)}
                          placeholder={
                            attachMode === "product"
                              ? "Tên sản phẩm (tùy chọn)"
                              : "Ghi chú đơn hàng (tùy chọn)"
                          }
                          aria-label="Mô tả đính kèm"
                          className="h-8 min-w-36 flex-1 bg-card text-xs"
                        />
                      </>
                    )}
                    <Button type="submit" size="xs" disabled={sending}>
                      Gửi thẻ
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="xs"
                      onClick={() => {
                        setAttachMode("none");
                        setSendError(null);
                      }}
                    >
                      Hủy
                    </Button>
                  </form>
                ) : null}

                <form
                  onSubmit={handleSendText}
                  className="space-y-2 border-t border-border px-4 py-3"
                >
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Button
                      type="button"
                      variant="outline"
                      size="xs"
                      onClick={() => void handleSuggestAiReplies()}
                      disabled={aiLoading || aiSuggestDisabled}
                      className="border-brand/40 text-brand hover:bg-badge-info-bg/40"
                    >
                      <Sparkles className="size-3.5" aria-hidden="true" />
                      <span>{aiLoading ? "Đang tạo gợi ý..." : "Gợi ý AI"}</span>
                    </Button>
                    <Button
                      type="button"
                      variant={attachMode === "image" ? "default" : "outline"}
                      size="xs"
                      onClick={() => setAttachMode((m) => (m === "image" ? "none" : "image"))}
                    >
                      <ImageIcon className="size-3.5" aria-hidden="true" />
                      <span>Ảnh</span>
                    </Button>
                    <Button
                      type="button"
                      variant={attachMode === "product" ? "default" : "outline"}
                      size="xs"
                      onClick={() => setAttachMode((m) => (m === "product" ? "none" : "product"))}
                    >
                      <span>Sản phẩm</span>
                    </Button>
                    <Button
                      type="button"
                      variant={attachMode === "order" ? "default" : "outline"}
                      size="xs"
                      onClick={() => setAttachMode((m) => (m === "order" ? "none" : "order"))}
                    >
                      <span>Đơn hàng</span>
                    </Button>
                    <Button
                      type="button"
                      variant={attachMode === "voucher" ? "default" : "outline"}
                      size="xs"
                      onClick={() => setAttachMode((m) => (m === "voucher" ? "none" : "voucher"))}
                    >
                      <Ticket className="size-3.5" aria-hidden="true" />
                      <span>Mã giảm giá</span>
                    </Button>
                  </div>

                  <div className="flex items-center gap-2">
                    <Input
                      ref={composerInputRef}
                      type="text"
                      value={draft}
                      onChange={(e) => setDraft(e.target.value)}
                      placeholder="Nhập tin nhắn..."
                      aria-label="Nhập nội dung phản hồi"
                      maxLength={2000}
                      className="h-10 bg-card"
                    />
                    <Button
                      type="submit"
                      size="sm"
                      className="h-10 shrink-0"
                      disabled={!draft.trim() || sending}
                    >
                      <Send className="size-4" aria-hidden="true" />
                      <span>Gửi</span>
                    </Button>
                  </div>
                </form>
              </>
            ) : (
              <div className="flex flex-1 items-center justify-center p-6 text-sm text-muted-foreground">
                {loadingMessages
                  ? "Đang mở hội thoại..."
                  : "Chọn hội thoại bên trái để xem và phản hồi."}
              </div>
            )}
          </div>

          {/* Column 3: Desktop Context Rail (>= 1280px) */}
          <aside
            aria-label="Thông tin khách hàng và đơn hàng"
            className="hidden min-h-0 flex-col border-l border-border bg-muted/35 xl:flex"
          >
            <div className="border-b border-border px-4 py-3 text-sm font-semibold text-foreground">
              Thông tin khách hàng
            </div>
            <div className="flex-1 overflow-y-auto">{renderContextBody()}</div>
          </aside>
        </section>
      ) : null}

      {/* Mobile / Tablet Context Sheet (< 1280px) */}
      <Sheet open={contextSheetOpen} onOpenChange={setContextSheetOpen}>
        <SheetContent side="right" className="w-full gap-0 p-0 sm:max-w-sm">
          <SheetHeader className="border-b border-border px-4 py-3.5 pr-12">
            <SheetTitle>Thông tin khách hàng</SheetTitle>
            <SheetDescription className="text-xs">
              Thông tin hội thoại, đơn hàng liên quan và câu trả lời nhanh.
            </SheetDescription>
          </SheetHeader>
          <div className="flex-1 overflow-y-auto">{renderContextBody()}</div>
        </SheetContent>
      </Sheet>

      {/* UC-S09: Server-saved Quick Replies Manager Sheet */}
      <Sheet open={quickReplySheetOpen} onOpenChange={setQuickReplySheetOpen}>
        <SheetContent side="right" className="w-full overflow-y-auto sm:max-w-lg">
          <SheetHeader>
            <SheetTitle>Quản lý câu trả lời nhanh</SheetTitle>
            <SheetDescription>
              Lưu tối đa {formatInt(MAX_QUICK_REPLIES)} mẫu trả lời nhanh trên máy chủ để dùng mọi
              lúc khi nhắn tin với khách hàng.
            </SheetDescription>
          </SheetHeader>

          <div className="mt-5 space-y-5">
            <form
              onSubmit={(e) => void handleSaveQuickReplyDraft(e)}
              noValidate
              className="space-y-3 rounded-lg border border-border bg-muted/35 p-3.5"
            >
              <div className="text-xs font-semibold text-foreground">
                {qrEditingId ? "Chỉnh sửa mẫu câu trả lời" : "Thêm câu trả lời nhanh mới"}
              </div>
              <Field className="gap-1" data-invalid={Boolean(qrFieldErrors.title) || undefined}>
                <div className="flex items-center justify-between gap-2">
                  <Label htmlFor="qr-title" className="text-xs">
                    Tiêu đề ngắn
                  </Label>
                  <span className="text-xs text-muted-foreground tabular-nums">
                    {Array.from(qrTitleDraft).length} / {formatInt(MAX_QUICK_REPLY_TITLE_RUNES)}
                  </span>
                </div>
                <Input
                  id="qr-title"
                  value={qrTitleDraft}
                  onChange={(e) => {
                    setQrTitleDraft(e.target.value);
                    if (qrFieldErrors.title) {
                      setQrFieldErrors((prev) => ({ ...prev, title: undefined }));
                    }
                  }}
                  placeholder="Ví dụ: Tư vấn chọn kích cỡ"
                  maxLength={MAX_QUICK_REPLY_TITLE_RUNES}
                  disabled={qrSaving}
                  aria-invalid={Boolean(qrFieldErrors.title) || undefined}
                  aria-describedby={qrFieldErrors.title ? "qr-title-error" : undefined}
                />
                {qrFieldErrors.title ? (
                  <FieldError id="qr-title-error" className="text-xs">
                    {qrFieldErrors.title}
                  </FieldError>
                ) : null}
              </Field>
              <Field className="gap-1" data-invalid={Boolean(qrFieldErrors.text) || undefined}>
                <div className="flex items-center justify-between gap-2">
                  <Label htmlFor="qr-text" className="text-xs">
                    Nội dung tin nhắn
                  </Label>
                  <span className="text-xs text-muted-foreground tabular-nums">
                    {Array.from(qrTextDraft).length} / {formatInt(MAX_QUICK_REPLY_TEXT_RUNES)}
                  </span>
                </div>
                <Textarea
                  id="qr-text"
                  value={qrTextDraft}
                  onChange={(e) => {
                    setQrTextDraft(e.target.value);
                    if (qrFieldErrors.text) {
                      setQrFieldErrors((prev) => ({ ...prev, text: undefined }));
                    }
                  }}
                  placeholder="Nhập nội dung phản hồi mẫu..."
                  rows={3}
                  maxLength={MAX_QUICK_REPLY_TEXT_RUNES}
                  disabled={qrSaving}
                  aria-invalid={Boolean(qrFieldErrors.text) || undefined}
                  aria-describedby={qrFieldErrors.text ? "qr-text-error" : undefined}
                />
                {qrFieldErrors.text ? (
                  <FieldError id="qr-text-error" className="text-xs">
                    {qrFieldErrors.text}
                  </FieldError>
                ) : null}
              </Field>
              {qrError ? (
                <p className="text-xs text-destructive" role="alert">
                  {qrError}
                </p>
              ) : null}
              <div className="flex items-center justify-end gap-2">
                {qrEditingId ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="xs"
                    disabled={qrSaving}
                    onClick={() => {
                      setQrEditingId(null);
                      setQrTitleDraft("");
                      setQrTextDraft("");
                      setQrFieldErrors({});
                      setQrError(null);
                    }}
                  >
                    Hủy sửa
                  </Button>
                ) : null}
                <Button
                  type="submit"
                  size="xs"
                  disabled={qrSaving || (!qrEditingId && quickReplies.length >= MAX_QUICK_REPLIES)}
                >
                  {qrSaving ? "Đang lưu..." : qrEditingId ? "Lưu thay đổi" : "Thêm mẫu"}
                </Button>
              </div>
            </form>

            <div className="space-y-2">
              <div className="text-xs font-semibold text-muted-foreground uppercase">
                Danh sách đã lưu ({formatInt(quickReplies.length)}/{formatInt(MAX_QUICK_REPLIES)})
              </div>
              {quickReplies.length === 0 ? (
                <p className="rounded-lg border border-dashed border-border p-4 text-center text-xs text-muted-foreground">
                  Chưa có câu trả lời nhanh nào.
                </p>
              ) : (
                <div className="space-y-2">
                  {quickReplies.map((item) => (
                    <div
                      key={item.id}
                      className="flex items-start justify-between gap-2 rounded-lg border border-border bg-card p-3"
                    >
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="text-xs font-semibold text-foreground">{item.title}</div>
                        <p className="whitespace-pre-wrap text-xs text-muted-foreground">
                          {item.text}
                        </p>
                      </div>
                      <div className="flex shrink-0 items-center gap-1">
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-sm"
                          aria-label={`Chỉnh sửa mẫu ${item.title}`}
                          disabled={qrSaving}
                          onClick={() => {
                            setQrEditingId(item.id);
                            setQrTitleDraft(item.title);
                            setQrTextDraft(item.text);
                            setQrFieldErrors({});
                            setQrError(null);
                          }}
                        >
                          <Pencil className="size-3.5" aria-hidden="true" />
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-sm"
                          aria-label={`Xóa mẫu ${item.title}`}
                          disabled={qrSaving}
                          onClick={() => setConfirmDeleteQr(item)}
                        >
                          <Trash2 className="size-3.5 text-destructive" aria-hidden="true" />
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </SheetContent>
      </Sheet>

      {/* UC-S09: Confirm Quick Reply Deletion */}
      <AlertDialog
        open={Boolean(confirmDeleteQr)}
        onOpenChange={(open) => {
          if (!open && !qrSaving) {
            setConfirmDeleteQr(null);
          }
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              Xóa mẫu trả lời nhanh &ldquo;{confirmDeleteQr?.title}&rdquo;?
            </AlertDialogTitle>
            <AlertDialogDescription>
              Mẫu này sẽ bị xóa khỏi danh sách câu trả lời nhanh của cửa hàng và không thể khôi
              phục.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={qrSaving}>Hủy</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={!confirmDeleteQr || qrSaving}
              onClick={(e) => {
                e.preventDefault();
                if (confirmDeleteQr) {
                  void handleConfirmDeleteQuickReply(confirmDeleteQr.id);
                }
              }}
            >
              {qrSaving ? "Đang xóa..." : "Xóa"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* UC-S09: Blocked Buyers List Sheet */}
      <Sheet open={blockedSheetOpen} onOpenChange={setBlockedSheetOpen}>
        <SheetContent side="right" className="w-full overflow-y-auto sm:max-w-md">
          <SheetHeader>
            <SheetTitle>Khách hàng đã chặn</SheetTitle>
            <SheetDescription>
              Khách hàng trong danh sách này không thể gửi tin nhắn mới tới cửa hàng.
            </SheetDescription>
          </SheetHeader>

          <div className="mt-5 space-y-3">
            {blockError ? (
              <p className="text-xs text-destructive" role="alert">
                {blockError}
              </p>
            ) : null}
            {blockedBuyers.length === 0 ? (
              <p className="rounded-lg border border-dashed border-border p-4 text-center text-xs text-muted-foreground">
                Chưa có khách hàng nào bị chặn.
              </p>
            ) : (
              <div className="space-y-2">
                {blockedBuyers.map((entry) => {
                  const matchedConv = conversations.find((c) => c.buyer_id === entry.buyer_id);
                  const displayLabel =
                    matchedConv?.buyer_name || `Khách hàng #${entry.buyer_id.slice(0, 8)}`;
                  return (
                    <div
                      key={entry.buyer_id}
                      className="flex items-start justify-between gap-3 rounded-lg border border-border bg-card p-3"
                    >
                      <div className="min-w-0 flex-1 space-y-0.5 text-xs">
                        <div className="truncate font-semibold text-foreground">{displayLabel}</div>
                        {entry.reason ? (
                          <div className="text-muted-foreground">Lý do: {entry.reason}</div>
                        ) : null}
                        {entry.created_at ? (
                          <div className="text-xs text-muted-foreground tabular-nums">
                            Chặn lúc {formatDateTimeVi(entry.created_at)}
                          </div>
                        ) : null}
                      </div>
                      <Button
                        type="button"
                        variant="outline"
                        size="xs"
                        disabled={blockActionBusy}
                        onClick={() => void handleUnblockBuyer(entry.buyer_id, displayLabel)}
                      >
                        Bỏ chặn
                      </Button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </SheetContent>
      </Sheet>
    </div>
  );
}

export function SellerChatClient(props: SellerChatClientProps) {
  return (
    <SellerSuspense>
      <SellerChatContent {...props} />
    </SellerSuspense>
  );
}
