"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  MessageCircle,
  RotateCcw,
  Send,
  ShoppingBag,
  Sparkles,
  Square,
  ThumbsDown,
  ThumbsUp,
  X,
} from "lucide-react";
import { useSession } from "@/components/SessionProvider";
import { useStore } from "@/context/StoreContext";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { formatVoucherHeadline } from "@/features/commerce/cartEnrich";
import { dispatchOpenSiteChat } from "@/features/chat/chatTypes";
import { ApiError, api } from "@/lib/api";
import { formatPriceRangeVnd, formatVnd } from "@/lib/format";
import { sanitizeSafeUrl } from "@/lib/site/theme";
import { cn } from "@/lib/utils";
import {
  filterDisplayCitations,
  renderAssistantMarkdown,
  type AssistantLinkComponent,
} from "./assistantMarkdown";
import {
  extractToolCardData,
  filterDisplayProductCards,
  formatAssistantVoucherCondition,
  formatAssistantVoucherEligibility,
  getToolActivityLabel,
  isShopChatFallbackErrorCode,
  MAX_CHAT_MESSAGES,
  sanitizeAssistantError,
  shouldRefreshCartAfterToolResult,
  truncateAssistantHistoryMessage,
  type AssistantChatInputMessage,
  type AssistantCitation,
  type AssistantMessage,
  type AssistantOrderCard,
  type AssistantPendingCartAction,
  type AssistantProductCard,
  type AssistantVoucherCard,
  type SiteAssistantWidgetProps,
} from "./assistantTypes";
import {
  AUTO_SCROLL_BOTTOM_THRESHOLD_PX,
  buildBuyerAssistantChatPayload,
  buildBuyerAssistantFeedbackPayload,
  executeBuyerHandoffOnce,
  formatCartFailureReason,
  formatHandoffCompletedMessage,
  isHandoffOfferToolResult,
  isNearTranscriptBottom,
  prepareAssistantRetryTurn,
  resolveCartCardsAfterToolResult,
  resolveHandoffOfferButtonState,
  type BuyerHandoffReceipt,
  type BuyerHandoffResponseLike,
} from "./buyerChatRequest";
import {
  deriveAssistantPageContext,
  getHandoffReasonForPage,
  resolveStarterPromptsForPage,
} from "./pageContext";
import { resolvePreviewHref } from "./previewLinks";
import {
  DEFAULT_PUBLIC_ASSISTANT_PROFILE,
  fetchPublicAssistantProfile,
  resolveAssistantDisplayName,
  type PublicAssistantProfile,
} from "./publicProfile";
import { createSseParser } from "./sseParser";

export interface SiteAssistantWidgetComponentProps extends SiteAssistantWidgetProps {
  /** Render inside SiteSupportDock without a standalone fixed launcher. */
  embedded?: boolean;
  /** Whether the embedded panel is currently visible (allows preserving history/stream when hidden). */
  active?: boolean;
  /** Invoked when user closes the panel in embedded mode. */
  onClose?: () => void;
  /** Pre-fetched public assistant profile shared from SiteSupportDock to avoid duplicate fetches. */
  publicProfile?: PublicAssistantProfile | null;
  /** Absolute public URL of the published storefront site (used only in mode="preview"). */
  previewSiteUrl?: string;
}

function createPreviewLink(previewSiteUrl: string): AssistantLinkComponent {
  function PreviewLink({
    href,
    className,
    children,
  }: {
    href: string;
    className?: string;
    children?: React.ReactNode;
  }) {
    const resolved = resolvePreviewHref(href, previewSiteUrl);
    if (!resolved) {
      return <span className={className}>{children}</span>;
    }
    return (
      <a href={resolved} target="_blank" rel="noopener noreferrer" className={className}>
        {children}
      </a>
    );
  }
  return PreviewLink;
}

interface VoucherCardActionState {
  status: "idle" | "validating" | "applied" | "error" | "requires_auth";
  discountVnd?: number;
  message?: string;
}

interface ValidateVoucherResponse {
  valid: boolean;
  voucher?: { id?: string; code?: string };
  discount_vnd?: number;
  reason?: string;
}

function hasActiveModalDialog(): boolean {
  if (typeof document === "undefined") return false;
  return Boolean(document.querySelector('[role="dialog"][aria-modal="true"]'));
}

function focusFirstInteractive(container: HTMLElement): void {
  const first = container.querySelector<HTMLElement>(
    'button:not([disabled]), a[href], input:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
  );
  (first ?? container).focus({ preventScroll: true });
}

function makeMessageId(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

function mergeUniqueProducts(
  prev: AssistantProductCard[] | undefined,
  next: AssistantProductCard[]
): AssistantProductCard[] | undefined {
  if (next.length === 0) return prev;
  const list = [...(prev ?? [])];
  const seen = new Set(list.map((p) => p.id || p.slug));
  for (const item of next) {
    const key = item.id || item.slug;
    if (seen.has(key)) continue;
    seen.add(key);
    list.push(item);
  }
  return list.slice(0, 6);
}

function mergeUniqueVouchers(
  prev: AssistantVoucherCard[] | undefined,
  next: AssistantVoucherCard[]
): AssistantVoucherCard[] | undefined {
  if (next.length === 0) return prev;
  const list = [...(prev ?? [])];
  const seen = new Set(list.map((v) => `${v.id}|${v.code.toUpperCase()}`));
  for (const item of next) {
    const key = `${item.id}|${item.code.toUpperCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    list.push(item);
  }
  return list.slice(0, 4);
}

function mergeUniqueOrders(
  prev: AssistantOrderCard[] | undefined,
  next: AssistantOrderCard[]
): AssistantOrderCard[] | undefined {
  if (next.length === 0) return prev;
  const list = [...(prev ?? [])];
  const seen = new Set(list.map((o) => o.orderCode));
  for (const item of next) {
    if (seen.has(item.orderCode)) continue;
    seen.add(item.orderCode);
    list.push(item);
  }
  return list.slice(0, 4);
}

function mergeUniqueCitations(
  prev: AssistantCitation[] | undefined,
  next: AssistantCitation[]
): AssistantCitation[] | undefined {
  if (next.length === 0) return prev;
  const list = [...(prev ?? [])];
  const seen = new Set(list.map((c) => `${c.href}|${c.title}`));
  for (const item of next) {
    const key = `${item.href}|${item.title}`;
    if (seen.has(key)) continue;
    seen.add(key);
    list.push(item);
  }
  return list.slice(0, 5);
}

function mergePendingCartActions(
  prev: AssistantPendingCartAction[] | undefined,
  next: AssistantPendingCartAction[]
): AssistantPendingCartAction[] | undefined {
  if (next.length === 0) return prev;
  const list = [...(prev ?? [])];
  const seen = new Set(list.map((a) => `${a.skuId}|${a.quantity}`));
  for (const item of next) {
    const key = `${item.skuId}|${item.quantity}`;
    if (seen.has(key)) continue;
    seen.add(key);
    list.push(item);
  }
  return list.slice(0, 3);
}

export function SiteAssistantWidget({
  shopId,
  brandName,
  mode = "site",
  page,
  defaultOpen = false,
  offsetBottomPx = 76,
  className,
  embedded = false,
  active = true,
  onClose,
  onOpenShopChat,
  publicProfile: providedPublicProfile,
  previewSiteUrl,
}: SiteAssistantWidgetComponentProps) {
  const pathname = usePathname();
  const { isAuthenticated } = useSession();
  const { addToCart, refreshCart, selectedVoucherId, setSelectedVoucher, showToast } = useStore();

  const isPreview = mode === "preview";
  const isInline = embedded || isPreview;
  const PreviewLink = useMemo<AssistantLinkComponent | null>(
    () => (isPreview ? createPreviewLink(previewSiteUrl ?? "") : null),
    [isPreview, previewSiteUrl]
  );
  const AssistantLink: AssistantLinkComponent = PreviewLink ?? Link;

  const [open, setOpen] = useState(isInline ? true : defaultOpen);
  const [fetchedProfile, setFetchedProfile] = useState<PublicAssistantProfile | null>(null);
  const [messages, setMessages] = useState<AssistantMessage[]>([]);
  const [input, setInput] = useState("");
  const [streaming, setStreaming] = useState(false);
  const [handoffBusy, setHandoffBusy] = useState(false);
  const [handoffError, setHandoffError] = useState<string | null>(null);
  const [handoffLoginHint, setHandoffLoginHint] = useState(false);
  const [handoffReceipt, setHandoffReceipt] = useState<BuyerHandoffReceipt | null>(null);
  const [voucherStates, setVoucherStates] = useState<Record<string, VoucherCardActionState>>({});

  const messagesRef = useRef<AssistantMessage[]>(messages);
  messagesRef.current = messages;
  const abortRef = useRef<AbortController | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const stickToBottomRef = useRef(true);
  const forceScrollBottomRef = useRef(false);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const panelRef = useRef<HTMLElement | null>(null);
  const launcherRef = useRef<HTMLButtonElement | null>(null);
  const wasOpenRef = useRef(false);
  const restoreFocusOnCloseRef = useRef(true);
  const lastShopIdRef = useRef(shopId);
  const conversationIdRef = useRef<string>("");
  const feedbackLockedIdsRef = useRef<Set<string>>(new Set());
  const handoffInFlightRef = useRef(false);

  const effectiveOpen = isPreview ? true : embedded ? active : open;
  const activeProfile =
    providedPublicProfile !== undefined
      ? (providedPublicProfile ?? DEFAULT_PUBLIC_ASSISTANT_PROFILE)
      : (fetchedProfile ?? DEFAULT_PUBLIC_ASSISTANT_PROFILE);
  const assistantTitle = resolveAssistantDisplayName(activeProfile);

  useEffect(() => {
    if (providedPublicProfile !== undefined) return;
    let cancelled = false;
    void fetchPublicAssistantProfile(shopId, { bypassCache: isPreview }).then((profile) => {
      if (!cancelled) setFetchedProfile(profile);
    });
    return () => {
      cancelled = true;
    };
  }, [isPreview, providedPublicProfile, shopId]);

  const resolvedPage = useMemo(
    () => page ?? (isPreview ? { kind: "home" as const } : deriveAssistantPageContext(pathname)),
    [isPreview, page, pathname]
  );

  const handleClose = useCallback(() => {
    if (isPreview) return;
    if (onClose) {
      onClose();
    } else {
      setOpen(false);
    }
  }, [isPreview, onClose]);

  const resetConversation = useCallback(() => {
    conversationIdRef.current = "";
    feedbackLockedIdsRef.current.clear();
    stickToBottomRef.current = true;
    forceScrollBottomRef.current = false;
    abortRef.current?.abort();
    setMessages([]);
    setStreaming(false);
    setHandoffError(null);
    setHandoffLoginHint(false);
    setHandoffReceipt(null);
    setVoucherStates({});
  }, []);

  const loginHref = useMemo(() => {
    const visible = pathname
      ? pathname.replace(/^\/s\/[^/]+(\/.*)?$/, (_, rest: string | undefined) => rest || "/")
      : "/";
    const nextPath = visible.startsWith("/") ? visible : "/";
    return `/login?next=${encodeURIComponent(nextPath)}`;
  }, [pathname]);

  const starterPrompts = useMemo(
    () => resolveStarterPromptsForPage(resolvedPage.kind, activeProfile.starterPrompts),
    [activeProfile.starterPrompts, resolvedPage.kind]
  );

  // Reset conversation state if shopId switches across tenant contexts.
  useEffect(() => {
    if (lastShopIdRef.current !== shopId) {
      lastShopIdRef.current = shopId;
      resetConversation();
    }
  }, [resetConversation, shopId]);

  // Abort active request cleanly on unmount.
  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  const handleTranscriptScroll = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    stickToBottomRef.current = isNearTranscriptBottom(
      {
        scrollHeight: el.scrollHeight,
        scrollTop: el.scrollTop,
        clientHeight: el.clientHeight,
      },
      AUTO_SCROLL_BOTTOM_THRESHOLD_PX
    );
  }, []);

  // Stick to bottom only when near bottom (<= 80px), or always after sending a new message.
  useEffect(() => {
    if (!effectiveOpen) return;
    const el = scrollRef.current;
    if (!el) return;
    if (forceScrollBottomRef.current || stickToBottomRef.current) {
      forceScrollBottomRef.current = false;
      el.scrollTop = el.scrollHeight;
    }
  }, [messages, handoffReceipt, handoffLoginHint, effectiveOpen]);

  // Escape key closes panel (standalone mode; dock manages Escape when embedded; preview is inline).
  useEffect(() => {
    if (!effectiveOpen || isInline) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !hasActiveModalDialog()) {
        e.preventDefault();
        handleClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [effectiveOpen, handleClose, isInline]);

  // Focus composer when opening panel; restore launcher focus on close in standalone mode.
  useEffect(() => {
    if (isPreview) return;
    if (effectiveOpen) {
      wasOpenRef.current = true;
      restoreFocusOnCloseRef.current = true;
      const inputEl = inputRef.current;
      if (inputEl && !inputEl.disabled) {
        inputEl.focus({ preventScroll: true });
      } else if (panelRef.current) {
        focusFirstInteractive(panelRef.current);
      }
      return;
    }
    if (wasOpenRef.current) {
      wasOpenRef.current = false;
      const shouldRestore = restoreFocusOnCloseRef.current;
      restoreFocusOnCloseRef.current = true;
      if (!embedded && shouldRestore && launcherRef.current?.isConnected) {
        launcherRef.current.focus({ preventScroll: true });
      }
    }
  }, [effectiveOpen, embedded, isPreview]);

  const stopStreaming = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
  }, []);

  const runAssistantTurn = useCallback(
    async (params: {
      trimmedText: string;
      priorMessages: AssistantMessage[];
      nextUiMessages: AssistantMessage[];
      assistantId: string;
    }) => {
      const { trimmedText, priorMessages, nextUiMessages, assistantId } = params;

      const historyForApi: AssistantChatInputMessage[] = [
        ...priorMessages
          .filter((m) => (m.role === "user" || m.role === "assistant") && m.content.trim())
          .map((m): AssistantChatInputMessage =>
            m.role === "assistant"
              ? { role: "assistant", content: truncateAssistantHistoryMessage(m.content.trim()) }
              : { role: "user", content: m.content.trim() }
          ),
        { role: "user" as const, content: trimmedText },
      ].slice(-MAX_CHAT_MESSAGES);

      const chatPayload = buildBuyerAssistantChatPayload({
        messages: historyForApi,
        conversationId: conversationIdRef.current,
        page: resolvedPage,
        mode,
      });

      stickToBottomRef.current = true;
      forceScrollBottomRef.current = true;
      setMessages(nextUiMessages);
      setStreaming(true);

      const controller = new AbortController();
      abortRef.current = controller;

      const patchAssistant = (updater: (msg: AssistantMessage) => AssistantMessage) => {
        setMessages((prev) => prev.map((m) => (m.id === assistantId ? updater(m) : m)));
      };

      try {
        const res = await fetch("/api/assistant/chat", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Accept: "text/event-stream",
          },
          credentials: "same-origin",
          cache: "no-store",
          body: JSON.stringify(chatPayload),
          signal: controller.signal,
        });

        if (!res.ok) {
          const errPayload = (await res.json().catch(() => null)) as {
            error?: { code?: string; message?: string };
          } | null;
          const errCode = (errPayload?.error?.code ?? "").trim().toUpperCase() || null;
          const safeMsg = sanitizeAssistantError(errCode ?? undefined, errPayload?.error?.message);
          patchAssistant((m) => ({
            ...m,
            streaming: false,
            toolStatus: null,
            error: safeMsg,
            errorCode: errCode,
          }));
          return;
        }

        if (!res.body) {
          patchAssistant((m) => ({
            ...m,
            streaming: false,
            toolStatus: null,
            error: sanitizeAssistantError("UNAVAILABLE"),
            errorCode: "UNAVAILABLE",
          }));
          return;
        }

        const parser = createSseParser((ev) => {
          if (ev.type === "token") {
            patchAssistant((m) => ({
              ...m,
              content: m.content + ev.text,
              toolStatus: null,
            }));
          } else if (ev.type === "tool_call") {
            patchAssistant((m) => ({
              ...m,
              toolStatus: getToolActivityLabel(ev.name),
            }));
          } else if (ev.type === "tool_result") {
            const hasHandoffOffer = isHandoffOfferToolResult(ev);
            const extracted = extractToolCardData(ev);
            const cartAdded = shouldRefreshCartAfterToolResult(extracted);
            if (cartAdded && !isPreview) {
              void refreshCart();
            }
            setMessages((prev) => {
              const {
                messages: reconciled,
                productsForCurrentTurn,
                cartActionsForCurrentTurn,
              } = resolveCartCardsAfterToolResult(prev, ev, {
                cartAdded,
                extractedProducts: extracted.products,
                extractedPendingCartActions: extracted.pendingCartActions,
              });
              return reconciled.map((m) =>
                m.id === assistantId
                  ? {
                      ...m,
                      toolStatus: null,
                      handoffOffer: m.handoffOffer || hasHandoffOffer,
                      products: mergeUniqueProducts(m.products, productsForCurrentTurn),
                      vouchers: mergeUniqueVouchers(m.vouchers, extracted.vouchers),
                      pendingCartActions: mergePendingCartActions(
                        m.pendingCartActions,
                        cartActionsForCurrentTurn
                      ),
                      orders: mergeUniqueOrders(m.orders, extracted.orders),
                      citations: mergeUniqueCitations(m.citations, extracted.citations),
                      requiresAuthPrompt: m.requiresAuthPrompt || extracted.requiresAuth,
                    }
                  : m
              );
            });
          } else if (ev.type === "done") {
            if (ev.conversationId) {
              conversationIdRef.current = ev.conversationId;
            }
            const resolvedConversationId =
              ev.conversationId || conversationIdRef.current || undefined;
            const resolvedMessageId = ev.messageId || undefined;
            patchAssistant((m) => ({
              ...m,
              streaming: false,
              toolStatus: null,
              serverMessageId: resolvedMessageId ?? m.serverMessageId,
              conversationId: resolvedConversationId ?? m.conversationId,
            }));
          } else if (ev.type === "error") {
            const errCode = (ev.code ?? "").trim().toUpperCase() || null;
            patchAssistant((m) => ({
              ...m,
              streaming: false,
              toolStatus: null,
              error: sanitizeAssistantError(errCode ?? undefined, ev.message),
              errorCode: errCode,
            }));
          }
        });

        const reader = res.body.getReader();
        const decoder = new TextDecoder("utf-8");
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          const chunk = decoder.decode(value, { stream: true });
          if (chunk) parser.feed(chunk);
        }
        const tail = decoder.decode();
        if (tail) parser.feed(tail);
        parser.flush();

        patchAssistant((m) => ({
          ...m,
          streaming: false,
          toolStatus: null,
          content:
            m.content ||
            m.error ||
            m.handoffOffer ||
            m.products?.length ||
            m.vouchers?.length ||
            m.orders?.length ||
            m.pendingCartActions?.length
              ? m.content
              : "Chưa có câu trả lời phù hợp. Vui lòng diễn đạt cụ thể hơn.",
        }));
      } catch (err) {
        if (err instanceof Error && err.name === "AbortError") {
          patchAssistant((m) => ({
            ...m,
            streaming: false,
            toolStatus: null,
            content: m.content || "Đã dừng phản hồi.",
          }));
        } else {
          patchAssistant((m) => ({
            ...m,
            streaming: false,
            toolStatus: null,
            error: "Không thể kết nối tới Trợ lý AI. Vui lòng thử lại.",
          }));
        }
      } finally {
        if (abortRef.current === controller) {
          abortRef.current = null;
        }
        setStreaming(false);
      }
    },
    [isPreview, mode, refreshCart, resolvedPage]
  );

  const sendMessage = useCallback(
    async (rawText: string) => {
      const trimmed = rawText.trim();
      if (!trimmed || streaming) return;

      setHandoffError(null);
      setHandoffLoginHint(false);
      setInput("");

      const currentMessages = messagesRef.current;
      const userMsg: AssistantMessage = {
        id: makeMessageId("user"),
        role: "user",
        content: trimmed,
      };
      const assistantId = makeMessageId("assistant");
      const assistantPlaceholder: AssistantMessage = {
        id: assistantId,
        role: "assistant",
        content: "",
        streaming: true,
        toolStatus: null,
      };

      await runAssistantTurn({
        trimmedText: trimmed,
        priorMessages: currentMessages,
        nextUiMessages: [...currentMessages, userMsg, assistantPlaceholder],
        assistantId,
      });
    },
    [runAssistantTurn, streaming]
  );

  const handleRetryMessage = useCallback(
    async (failedAssistantId: string) => {
      if (streaming) return;
      const currentMessages = messagesRef.current;
      const retry = prepareAssistantRetryTurn(currentMessages, failedAssistantId);
      if (!retry) return;

      setHandoffError(null);
      setHandoffLoginHint(false);

      const assistantId = makeMessageId("assistant");
      const assistantPlaceholder: AssistantMessage = {
        id: assistantId,
        role: "assistant",
        content: "",
        streaming: true,
        toolStatus: null,
      };
      const nextUiMessages = currentMessages.map((m, idx) =>
        idx === retry.replaceIndex ? assistantPlaceholder : m
      );

      await runAssistantTurn({
        trimmedText: retry.retryText,
        priorMessages: retry.priorMessages,
        nextUiMessages,
        assistantId,
      });
    },
    [runAssistantTurn, streaming]
  );

  const handleApplyVoucher = useCallback(
    async (messageId: string, voucher: AssistantVoucherCard) => {
      const key = `${messageId}:${voucher.id}`;
      if (isPreview) {
        setVoucherStates((prev) => ({
          ...prev,
          [key]: { status: "error", message: "Chạy thử không áp dụng mã giảm giá." },
        }));
        return;
      }
      if (!isAuthenticated) {
        setVoucherStates((prev) => ({
          ...prev,
          [key]: { status: "requires_auth" },
        }));
        return;
      }

      setVoucherStates((prev) => ({
        ...prev,
        [key]: { status: "validating" },
      }));

      try {
        const res = await api<ValidateVoucherResponse>("/api/vouchers/validate", {
          method: "POST",
          body: { code: voucher.code },
        });
        if (res.valid) {
          setSelectedVoucher(res.voucher?.id || voucher.id);
          setVoucherStates((prev) => ({
            ...prev,
            [key]: {
              status: "applied",
              discountVnd: Math.max(0, Math.trunc(res.discount_vnd ?? 0)),
            },
          }));
        } else {
          setVoucherStates((prev) => ({
            ...prev,
            [key]: {
              status: "error",
              message:
                (res.reason ?? "").trim() ||
                `Mã ${voucher.code} chưa đủ điều kiện áp dụng. Vui lòng kiểm tra điều kiện hoặc chọn mã giảm giá khác.`,
            },
          }));
        }
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) {
          setVoucherStates((prev) => ({
            ...prev,
            [key]: { status: "requires_auth" },
          }));
        } else {
          setVoucherStates((prev) => ({
            ...prev,
            [key]: {
              status: "error",
              message:
                err instanceof ApiError
                  ? err.message
                  : "Không thể kiểm tra mã giảm giá. Vui lòng thử lại.",
            },
          }));
        }
      }
    },
    [isAuthenticated, isPreview, setSelectedVoucher]
  );

  const handleClearVoucher = useCallback(
    (messageId: string, voucher: AssistantVoucherCard) => {
      const key = `${messageId}:${voucher.id}`;
      setSelectedVoucher(null);
      setVoucherStates((prev) => {
        if (!(key in prev)) return prev;
        const next = { ...prev };
        delete next[key];
        return next;
      });
    },
    [setSelectedVoucher]
  );

  const handleConfirmCartAction = useCallback(
    async (messageId: string, action: AssistantPendingCartAction) => {
      if (
        action.status === "adding" ||
        action.status === "added" ||
        action.status === "expired" ||
        action.status === "dismissed"
      ) {
        return;
      }

      const updateAction = (patch: Partial<AssistantPendingCartAction>) => {
        setMessages((prev) =>
          prev.map((m) => {
            if (m.id !== messageId || !m.pendingCartActions) return m;
            return {
              ...m,
              pendingCartActions: m.pendingCartActions.map((a) =>
                a.id === action.id ? { ...a, ...patch } : a
              ),
            };
          })
        );
      };

      if (isPreview) {
        updateAction({
          status: "error",
          requiresAuth: false,
          statusMessage: "Chạy thử không thêm sản phẩm vào giỏ hàng.",
        });
        return;
      }

      updateAction({ status: "adding", statusMessage: undefined, requiresAuth: false });

      const result = await addToCart({
        skuId: action.skuId,
        quantity: action.quantity,
        productName: action.productName,
        size: action.size,
      });

      if (result.ok) {
        updateAction({
          status: "added",
          statusMessage: result.message || "Đã thêm vào giỏ hàng.",
        });
      } else if (result.unauthenticated) {
        updateAction({
          status: "error",
          requiresAuth: true,
          statusMessage: "Vui lòng đăng nhập để thêm sản phẩm vào giỏ hàng.",
        });
      } else {
        updateAction({
          status: "error",
          statusMessage: formatCartFailureReason(result.message),
        });
      }
    },
    [addToCart, isPreview]
  );

  const handleDismissCartAction = useCallback((messageId: string, actionId: string) => {
    setMessages((prev) =>
      prev.map((m) => {
        if (m.id !== messageId || !m.pendingCartActions) return m;
        return {
          ...m,
          pendingCartActions: m.pendingCartActions.map((a) =>
            a.id === actionId ? { ...a, status: "dismissed" } : a
          ),
        };
      })
    );
  }, []);

  const handleFeedback = useCallback(
    async (messageId: string, choice: "helpful" | "unhelpful") => {
      if (isPreview) return;
      if (feedbackLockedIdsRef.current.has(messageId)) return;
      const target = messagesRef.current.find((m) => m.id === messageId);
      if (
        !target ||
        target.role !== "assistant" ||
        target.feedbackStatus === "sending" ||
        target.feedbackStatus === "sent"
      ) {
        return;
      }

      const feedbackPayload = buildBuyerAssistantFeedbackPayload({
        conversationId: target.conversationId ?? conversationIdRef.current,
        messageId: target.serverMessageId,
        choice,
      });
      if (!feedbackPayload) {
        return;
      }

      if (!isAuthenticated) {
        setMessages((prev) =>
          prev.map((m) =>
            m.id === messageId
              ? {
                  ...m,
                  feedbackStatus: "error",
                  feedbackError: "Vui lòng đăng nhập để gửi phản hồi.",
                }
              : m
          )
        );
        return;
      }

      feedbackLockedIdsRef.current.add(messageId);
      setMessages((prev) =>
        prev.map((m) =>
          m.id === messageId
            ? {
                ...m,
                feedback: choice,
                feedbackStatus: "sending",
                feedbackError: null,
              }
            : m
        )
      );

      try {
        await api<{ ok: boolean }>("/api/assistant/feedback", {
          method: "POST",
          body: feedbackPayload,
        });
        setMessages((prev) =>
          prev.map((m) =>
            m.id === messageId
              ? {
                  ...m,
                  feedback: choice,
                  feedbackStatus: "sent",
                  feedbackError: null,
                }
              : m
          )
        );
      } catch (err) {
        feedbackLockedIdsRef.current.delete(messageId);
        const errorText =
          err instanceof ApiError && err.status === 401
            ? "Vui lòng đăng nhập để gửi phản hồi."
            : err instanceof ApiError
              ? sanitizeAssistantError(err.code, err.message)
              : "Không thể gửi phản hồi lúc này. Vui lòng thử lại.";
        setMessages((prev) =>
          prev.map((m) =>
            m.id === messageId
              ? {
                  ...m,
                  feedback: null,
                  feedbackStatus: "error",
                  feedbackError: errorText,
                }
              : m
          )
        );
      }
    },
    [isAuthenticated, isPreview]
  );

  const openHandoffChat = useCallback(
    (conversationId: string) => {
      const cleanId = conversationId.trim();
      if (!cleanId) return;
      dispatchOpenSiteChat({ conversationId: cleanId });
      if (!embedded) {
        restoreFocusOnCloseRef.current = false;
        setOpen(false);
      }
    },
    [embedded]
  );

  const handleHandoff = useCallback(async () => {
    setHandoffError(null);
    if (!isPreview && isAuthenticated && !handoffInFlightRef.current && !handoffReceipt) {
      setHandoffBusy(true);
      setHandoffLoginHint(false);
    }

    try {
      const outcome = await executeBuyerHandoffOnce({
        isPreview,
        isAuthenticated,
        inFlightRef: handoffInFlightRef,
        completedReceipt: handoffReceipt,
        sendRequest: () => {
          const history: AssistantChatInputMessage[] = messagesRef.current
            .filter((m) => (m.role === "user" || m.role === "assistant") && m.content.trim())
            .map((m): AssistantChatInputMessage =>
              m.role === "assistant"
                ? {
                    role: "assistant",
                    content: truncateAssistantHistoryMessage(m.content.trim()),
                  }
                : { role: "user", content: m.content.trim() }
            )
            .slice(-MAX_CHAT_MESSAGES);

          return api<BuyerHandoffResponseLike>("/api/assistant/handoff", {
            method: "POST",
            body: {
              messages: history,
              ...(conversationIdRef.current ? { conversation_id: conversationIdRef.current } : {}),
              reason: getHandoffReasonForPage(resolvedPage),
            },
          });
        },
      });

      if (outcome.kind === "requires_auth") {
        setHandoffLoginHint(true);
        return;
      }
      if (outcome.kind !== "ok") {
        return;
      }

      const { receipt } = outcome;
      setHandoffReceipt(receipt);
      if (receipt.chatConversationId) {
        openHandoffChat(receipt.chatConversationId);
      }
      showToast(formatHandoffCompletedMessage(receipt.ticketCode));
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        setHandoffLoginHint(true);
      } else {
        const msg =
          err instanceof ApiError
            ? sanitizeAssistantError(err.code, err.message)
            : "Không thể kết nối với nhân viên cửa hàng lúc này. Bạn có thể mở mục Tin nhắn để nhắn trực tiếp.";
        setHandoffError(msg);
      }
    } finally {
      setHandoffBusy(false);
    }
  }, [handoffReceipt, isAuthenticated, isPreview, openHandoffChat, resolvedPage, showToast]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (streaming) return;
    void sendMessage(input);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      if (!streaming) {
        void sendMessage(input);
      }
    }
  };

  const showCartLinkAfterVoucher = resolvedPage.kind !== "cart" && resolvedPage.kind !== "checkout";

  return (
    <div
      data-ui="site-assistant"
      data-mode={mode}
      className={cn(
        isPreview
          ? "static flex h-full min-h-120 w-full flex-col items-stretch"
          : embedded
            ? "static flex h-full min-h-0 w-full flex-col items-stretch"
            : cn(
                "fixed right-3 z-50 flex flex-col items-end justify-end gap-2.5 sm:right-5",
                effectiveOpen && "pointer-events-none sm:top-16"
              ),
        "font-sans text-foreground",
        className
      )}
      style={isInline ? undefined : { bottom: `${Math.max(16, Math.trunc(offsetBottomPx))}px` }}
    >
      {(isInline || effectiveOpen) && (
        <section
          ref={panelRef}
          tabIndex={isPreview ? undefined : -1}
          id={isPreview ? undefined : "site-assistant-panel"}
          role={isPreview ? "region" : "dialog"}
          aria-label={
            isPreview ? `Chạy thử ${assistantTitle} ${brandName}` : `${assistantTitle} ${brandName}`
          }
          className={cn(
            isPreview
              ? "flex h-full min-h-120 w-full flex-1 flex-col overflow-hidden overscroll-contain rounded-xl border border-border bg-card text-card-foreground shadow-card outline-none"
              : cn(
                  "pointer-events-auto flex h-full min-h-0 w-full flex-col overflow-hidden overscroll-contain bg-card text-card-foreground shadow-overlay outline-none animate-in fade-in-0 slide-in-from-bottom-2 duration-200",
                  "sm:h-140 sm:max-h-full sm:w-96 sm:rounded-xl sm:border sm:border-border",
                  !embedded && "max-sm:fixed max-sm:inset-0 max-sm:z-50"
                )
          )}
        >
          <header className="flex shrink-0 items-center justify-between gap-2 border-b border-border bg-card py-2.5 pr-2 pl-3.5">
            <div className="flex min-w-0 items-center gap-2.5">
              <span
                className="flex size-8 shrink-0 items-center justify-center rounded-md bg-primary text-primary-foreground"
                aria-hidden="true"
              >
                <Sparkles className="size-4" />
              </span>
              <div className="min-w-0">
                <div className="flex min-w-0 items-center gap-1.5">
                  <h2 className="truncate text-sm leading-5 font-semibold text-foreground">
                    {assistantTitle}
                  </h2>
                  <Badge variant="secondary" className="shrink-0 px-1.5 py-0 text-xs">
                    AI
                  </Badge>
                  {isPreview && (
                    <Badge variant="info" className="shrink-0 px-1.5 py-0 text-xs">
                      Chạy thử
                    </Badge>
                  )}
                </div>
                <p className="line-clamp-2 text-xs text-muted-foreground" title={brandName}>
                  {brandName}
                </p>
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              {isPreview ? (
                messages.length > 0 && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="gap-1.5 text-xs"
                    onClick={resetConversation}
                    disabled={streaming}
                  >
                    <RotateCcw className="size-3.5" aria-hidden="true" />
                    <span>Làm mới</span>
                  </Button>
                )
              ) : (
                <>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="min-h-10 gap-1.5 text-xs sm:min-h-8"
                    onClick={() => void handleHandoff()}
                    disabled={handoffBusy || Boolean(handoffReceipt)}
                  >
                    <MessageCircle className="size-3.5" aria-hidden="true" />
                    <span>{handoffBusy ? "Đang chuyển..." : "Chuyển cho nhân viên"}</span>
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-lg"
                    className="text-muted-foreground hover:text-foreground"
                    onClick={handleClose}
                    aria-label="Đóng khung trợ lý"
                  >
                    <X className="size-4" aria-hidden="true" />
                  </Button>
                </>
              )}
            </div>
          </header>

          <div
            ref={scrollRef}
            onScroll={handleTranscriptScroll}
            className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain bg-background px-3.5 py-3.5"
            aria-live="polite"
          >
            {messages.length === 0 ? (
              <div className="space-y-3 rounded-xl border border-border bg-card p-4">
                {activeProfile.greeting ? (
                  <p className="m-0 text-sm leading-relaxed whitespace-pre-line break-words text-foreground">
                    {activeProfile.greeting}
                  </p>
                ) : (
                  <div className="space-y-1">
                    <p className="text-sm font-semibold text-foreground">
                      Hỏi nhanh tại {brandName}
                    </p>
                    <p className="text-xs leading-5 text-muted-foreground">
                      Tìm sản phẩm phù hợp, kiểm tra mã giảm giá, xem chính sách hoặc tra cứu đơn
                      hàng.
                    </p>
                  </div>
                )}
                <div className="flex flex-wrap gap-2">
                  {starterPrompts.map((prompt) => (
                    <Button
                      key={prompt}
                      type="button"
                      variant="outline"
                      size="sm"
                      className="h-auto min-h-9 py-1.5 text-left text-xs whitespace-normal"
                      onClick={() => void sendMessage(prompt)}
                      disabled={streaming}
                    >
                      {prompt}
                    </Button>
                  ))}
                </div>
              </div>
            ) : (
              messages.map((msg) => {
                const visibleCitations =
                  msg.role === "assistant"
                    ? filterDisplayCitations(msg.citations, msg.content)
                    : [];
                const visibleProducts =
                  msg.role === "assistant"
                    ? filterDisplayProductCards(
                        msg.products,
                        msg.content,
                        Boolean(msg.streaming),
                        resolvedPage
                      )
                    : [];
                return (
                  <div
                    key={msg.id}
                    className={cn(
                      "flex flex-col gap-1.5",
                      msg.role === "user" ? "items-end" : "items-start"
                    )}
                  >
                    <div
                      className={cn(
                        "max-w-11/12 space-y-2.5 rounded-xl px-3.5 py-2.5 text-sm break-words",
                        msg.role === "user"
                          ? "bg-primary text-primary-foreground"
                          : "bg-muted text-foreground"
                      )}
                    >
                      {msg.content &&
                        (msg.role === "assistant" ? (
                          <div className="space-y-1.5">
                            {renderAssistantMarkdown(msg.content, {
                              stripUuids: true,
                              streaming: Boolean(msg.streaming),
                              LinkComponent: AssistantLink,
                              classNames: {
                                paragraph: "m-0 leading-relaxed",
                                heading: "m-0 text-sm font-semibold text-foreground",
                                list: "my-1 list-disc space-y-1 pl-4",
                                orderedList: "my-1 list-decimal space-y-1 pl-5",
                                listItem: "leading-relaxed",
                                blockquote:
                                  "my-1 border-l-2 border-border pl-3 text-muted-foreground",
                                hr: "my-2 border-t border-border",
                                tableWrap: "my-1.5 overflow-x-auto",
                                table: "w-full border-collapse text-left text-xs",
                                th: "border-b border-border px-2 py-1.5 font-semibold text-foreground",
                                td: "border-b border-border/60 px-2 py-1.5 align-top",
                                strong: "font-semibold text-foreground",
                                link: "font-medium text-brand underline underline-offset-2 hover:opacity-80",
                              },
                            })}
                          </div>
                        ) : (
                          <p className="m-0 whitespace-pre-wrap">{msg.content}</p>
                        ))}

                      {msg.streaming && !msg.content && !msg.toolStatus && (
                        <div className="flex items-center gap-1 py-1" role="status">
                          <span className="sr-only">Trợ lý đang trả lời</span>
                          <span
                            aria-hidden="true"
                            className="size-1.5 rounded-full bg-muted-foreground/70 motion-safe:animate-pulse"
                          />
                          <span
                            aria-hidden="true"
                            className="size-1.5 rounded-full bg-muted-foreground/70 motion-safe:animate-pulse"
                            style={{ animationDelay: "150ms" }}
                          />
                          <span
                            aria-hidden="true"
                            className="size-1.5 rounded-full bg-muted-foreground/70 motion-safe:animate-pulse"
                            style={{ animationDelay: "300ms" }}
                          />
                        </div>
                      )}

                      {msg.toolStatus && (
                        <p className="m-0 text-xs text-muted-foreground" role="status">
                          {msg.toolStatus}
                        </p>
                      )}

                      {msg.error && (
                        <div
                          className="space-y-2 rounded-xl border border-destructive/30 bg-badge-critical-bg p-3 text-xs text-badge-critical-ink"
                          role="alert"
                        >
                          <p className="m-0">{msg.error}</p>
                          <div className="flex flex-wrap items-center gap-2">
                            {!isShopChatFallbackErrorCode(msg.errorCode) && (
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                onClick={() => void handleRetryMessage(msg.id)}
                                disabled={streaming}
                              >
                                Thử lại
                              </Button>
                            )}
                            {msg.errorCode === "CONVERSATION_LIMIT" && (
                              <>
                                {!isAuthenticated && !isPreview && (
                                  <Button
                                    type="button"
                                    variant="outline"
                                    size="sm"
                                    className="min-h-10 sm:min-h-8"
                                    asChild
                                  >
                                    <Link href={loginHref}>Đăng nhập</Link>
                                  </Button>
                                )}
                                <Button
                                  type="button"
                                  variant="outline"
                                  size="sm"
                                  onClick={resetConversation}
                                  disabled={streaming}
                                >
                                  Tạo hội thoại mới
                                </Button>
                              </>
                            )}
                            {isShopChatFallbackErrorCode(msg.errorCode) &&
                              onOpenShopChat &&
                              !isPreview && (
                                <Button
                                  type="button"
                                  variant="outline"
                                  size="sm"
                                  onClick={onOpenShopChat}
                                >
                                  <MessageCircle className="size-3.5" aria-hidden="true" />
                                  <span>Nhắn tin cho cửa hàng</span>
                                </Button>
                              )}
                          </div>
                        </div>
                      )}

                      {msg.requiresAuthPrompt && !isAuthenticated && (
                        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-card px-3 py-2 text-xs">
                          <span className="text-muted-foreground">
                            Đăng nhập để xem đơn hàng và thao tác giỏ hàng.
                          </span>
                          <Link
                            href={loginHref}
                            className="inline-flex min-h-10 min-w-10 items-center justify-center rounded-md px-2 font-semibold text-brand hover:underline sm:min-h-7 sm:min-w-7"
                          >
                            Đăng nhập
                          </Link>
                        </div>
                      )}

                      {visibleProducts.length > 0 && (
                        <div className="space-y-2">
                          {visibleProducts.map((prod) => {
                            const safeImg = sanitizeSafeUrl(prod.image);
                            return (
                              <AssistantLink
                                key={prod.id}
                                href={prod.href}
                                className="flex items-center gap-2.5 rounded-xl border border-border bg-card p-2 transition-colors hover:bg-accent/50"
                              >
                                {safeImg ? (
                                  <img
                                    src={safeImg}
                                    alt={prod.name}
                                    className="h-14 w-11 shrink-0 rounded-md object-cover"
                                    width={52}
                                    height={68}
                                  />
                                ) : (
                                  <div
                                    className="flex h-14 w-11 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground"
                                    aria-hidden="true"
                                  >
                                    <ShoppingBag className="size-4" />
                                  </div>
                                )}
                                <div className="min-w-0 flex-1 space-y-0.5">
                                  <p className="line-clamp-2 text-xs font-semibold text-foreground">
                                    {prod.name}
                                  </p>
                                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs tabular-nums">
                                    {prod.priceVnd > 0 && (
                                      <span className="font-semibold text-brand">
                                        {formatPriceRangeVnd(prod.priceVnd, prod.maxPriceVnd)}
                                      </span>
                                    )}
                                    {prod.priceVnd > 0 &&
                                      prod.originalPriceVnd &&
                                      prod.originalPriceVnd >
                                        (prod.maxPriceVnd ?? prod.priceVnd) && (
                                        <span className="text-muted-foreground line-through">
                                          {formatVnd(prod.originalPriceVnd)}
                                        </span>
                                      )}
                                    {prod.isFlashSale && (
                                      <Badge variant="warning" className="px-2 py-0.5">
                                        Flash Sale
                                      </Badge>
                                    )}
                                    {prod.stockLabel && (
                                      <span className="text-muted-foreground">
                                        {prod.stockLabel}
                                      </span>
                                    )}
                                  </div>
                                </div>
                              </AssistantLink>
                            );
                          })}
                        </div>
                      )}

                      {msg.vouchers && msg.vouchers.length > 0 && (
                        <div className="space-y-2">
                          {msg.vouchers.map((voucher) => {
                            const vKey = `${msg.id}:${voucher.id}`;
                            const vState = voucherStates[vKey];
                            const isSelected = Boolean(
                              selectedVoucherId &&
                              (selectedVoucherId === voucher.id ||
                                selectedVoucherId === voucher.code)
                            );
                            const conditionLine = formatAssistantVoucherCondition(voucher);
                            const eligibilityHint = formatAssistantVoucherEligibility(voucher);
                            const isValidating = vState?.status === "validating";

                            return (
                              <div
                                key={voucher.id}
                                className="space-y-1.5 rounded-xl border border-border bg-card p-3 text-xs"
                              >
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <span className="font-mono font-bold tracking-wide text-foreground">
                                    {voucher.code}
                                  </span>
                                  {isSelected && (
                                    <Badge
                                      variant="secondary"
                                      className="bg-badge-success-bg text-badge-success-ink"
                                    >
                                      Đang áp dụng
                                    </Badge>
                                  )}
                                </div>
                                <p className="m-0 font-semibold text-brand tabular-nums">
                                  {formatVoucherHeadline(voucher)}
                                </p>
                                <p className="m-0 text-muted-foreground tabular-nums">
                                  {conditionLine}
                                </p>
                                {!isSelected && eligibilityHint && vState?.status !== "error" && (
                                  <p className="m-0 text-badge-warning-ink tabular-nums">
                                    {eligibilityHint}
                                  </p>
                                )}

                                {isSelected ? (
                                  <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                                    <div className="flex flex-wrap items-center gap-2">
                                      {vState?.status === "applied" &&
                                        typeof vState.discountVnd === "number" &&
                                        vState.discountVnd > 0 && (
                                          <span className="font-medium text-badge-success-ink tabular-nums">
                                            Đã áp dụng, giảm {formatVnd(vState.discountVnd)}
                                          </span>
                                        )}
                                      {vState?.status === "applied" && showCartLinkAfterVoucher && (
                                        <AssistantLink
                                          href="/cart"
                                          className="font-semibold text-brand hover:underline"
                                        >
                                          Xem giỏ hàng
                                        </AssistantLink>
                                      )}
                                    </div>
                                    <Button
                                      type="button"
                                      variant="outline"
                                      size="sm"
                                      onClick={() => handleClearVoucher(msg.id, voucher)}
                                    >
                                      Bỏ chọn
                                    </Button>
                                  </div>
                                ) : (
                                  <div className="space-y-1.5 pt-0.5">
                                    {vState?.status === "requires_auth" && (
                                      <p className="m-0">
                                        <Link
                                          href={loginHref}
                                          className="inline-flex min-h-10 min-w-10 items-center rounded-md px-1 font-semibold text-brand hover:underline sm:min-h-7 sm:min-w-7"
                                        >
                                          Đăng nhập để áp dụng mã
                                        </Link>
                                      </p>
                                    )}
                                    {vState?.status === "error" && vState.message && (
                                      <p className="m-0 font-medium text-destructive" role="alert">
                                        {vState.message}
                                      </p>
                                    )}
                                    {vState?.status !== "requires_auth" && (
                                      <div>
                                        <Button
                                          type="button"
                                          size="sm"
                                          disabled={isValidating}
                                          onClick={() => void handleApplyVoucher(msg.id, voucher)}
                                        >
                                          {isValidating ? "Đang kiểm tra..." : "Áp dụng"}
                                        </Button>
                                      </div>
                                    )}
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      )}

                      {msg.orders && msg.orders.length > 0 && (
                        <div className="space-y-2">
                          {msg.orders.map((order) => (
                            <div
                              key={order.orderCode}
                              className="space-y-1.5 rounded-xl border border-border bg-card p-2.5 text-xs"
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <span className="font-semibold text-foreground tabular-nums">
                                  Đơn <span className="whitespace-nowrap">#{order.orderCode}</span>
                                </span>
                                <Badge variant="secondary" className="text-xs">
                                  {order.statusLabel}
                                </Badge>
                              </div>
                              <div className="flex items-center justify-between gap-2">
                                {typeof order.totalVnd === "number" && (
                                  <span className="font-medium text-foreground tabular-nums">
                                    {formatVnd(order.totalVnd)}
                                  </span>
                                )}
                                <AssistantLink
                                  href={order.href}
                                  className="font-medium text-brand hover:underline"
                                >
                                  Xem chi tiết
                                </AssistantLink>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}

                      {msg.pendingCartActions && msg.pendingCartActions.length > 0 && (
                        <div className="space-y-2">
                          {msg.pendingCartActions.map((action) => (
                            <div
                              key={action.id}
                              className="space-y-2 rounded-xl border border-border bg-card p-3 text-xs"
                            >
                              <div className="flex items-center gap-1.5 font-semibold text-foreground">
                                <ShoppingBag className="size-3.5 text-brand" aria-hidden="true" />
                                <span>
                                  {action.status === "added"
                                    ? "Đã thêm vào giỏ hàng"
                                    : action.status === "error"
                                      ? "Không thể thêm vào giỏ hàng"
                                      : action.status === "expired"
                                        ? "Đề xuất đã hết hiệu lực"
                                        : "Xác nhận thêm vào giỏ hàng"}
                                </span>
                              </div>
                              <div className="space-y-0.5">
                                <p className="font-medium text-foreground">{action.productName}</p>
                                <p className="text-muted-foreground tabular-nums">
                                  {action.variantLabel ? `${action.variantLabel}, ` : ""}
                                  Số lượng: {action.quantity}
                                  {action.priceVnd ? `, ${formatVnd(action.priceVnd)}` : ""}
                                </p>
                              </div>
                              {(action.status === "pending" || action.status === "adding") && (
                                <p className="text-xs text-muted-foreground">
                                  Kiểm tra phân loại trước khi thêm. Trợ lý không tự đặt hàng.
                                </p>
                              )}

                              {action.status === "added" ? (
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <span className="font-medium text-badge-success-ink">
                                    {action.statusMessage ?? "Đã thêm vào giỏ hàng."}
                                  </span>
                                  <AssistantLink
                                    href="/cart"
                                    className="font-semibold text-brand hover:underline"
                                  >
                                    Xem giỏ hàng
                                  </AssistantLink>
                                </div>
                              ) : action.status === "error" ? (
                                <div
                                  className="flex flex-wrap items-center justify-between gap-2"
                                  role="alert"
                                >
                                  <span className="font-medium text-destructive">
                                    {action.statusMessage ??
                                      "Không thể thêm sản phẩm vào giỏ hàng lúc này. Vui lòng thử lại sau."}
                                  </span>
                                  {action.requiresAuth && (
                                    <Link
                                      href={loginHref}
                                      className="inline-flex min-h-10 min-w-10 items-center justify-center rounded-md px-2 font-semibold text-brand hover:underline sm:min-h-7 sm:min-w-7"
                                    >
                                      Đăng nhập
                                    </Link>
                                  )}
                                </div>
                              ) : action.status === "expired" ? (
                                <p className="text-muted-foreground">
                                  {action.statusMessage ??
                                    "Đề xuất này đã hết hiệu lực do có yêu cầu mới hơn."}
                                </p>
                              ) : action.status === "dismissed" ? (
                                <p className="text-muted-foreground">Đã bỏ qua đề xuất.</p>
                              ) : (
                                <>
                                  {action.statusMessage && (
                                    <p className="text-destructive">
                                      {action.statusMessage}{" "}
                                      {action.requiresAuth && (
                                        <Link
                                          href={loginHref}
                                          className="inline-flex min-h-10 min-w-10 items-center justify-center rounded-md px-1 font-semibold text-brand underline sm:min-h-7 sm:min-w-7"
                                        >
                                          Đăng nhập
                                        </Link>
                                      )}
                                    </p>
                                  )}
                                  <div className="flex flex-wrap items-center gap-2 pt-0.5">
                                    <Button
                                      type="button"
                                      size="sm"
                                      disabled={action.status === "adding"}
                                      onClick={() => void handleConfirmCartAction(msg.id, action)}
                                    >
                                      {action.status === "adding"
                                        ? "Đang thêm..."
                                        : "Thêm vào giỏ hàng"}
                                    </Button>
                                    <Button
                                      type="button"
                                      variant="ghost"
                                      size="sm"
                                      disabled={action.status === "adding"}
                                      onClick={() => handleDismissCartAction(msg.id, action.id)}
                                    >
                                      Bỏ qua
                                    </Button>
                                  </div>
                                </>
                              )}
                            </div>
                          ))}
                        </div>
                      )}

                      {visibleCitations.length > 0 && (
                        <p className="m-0 border-t border-border pt-2 text-xs text-muted-foreground">
                          <span className="font-medium">Nguồn:</span>{" "}
                          {visibleCitations.map((cit, citIdx) => (
                            <React.Fragment key={`${cit.href}-${cit.title}`}>
                              {citIdx > 0 && <span aria-hidden="true"> · </span>}
                              <AssistantLink
                                href={cit.href}
                                className="font-medium text-brand underline underline-offset-2 hover:opacity-80"
                              >
                                {cit.title}
                              </AssistantLink>
                            </React.Fragment>
                          ))}
                        </p>
                      )}
                    </div>

                    {msg.role === "assistant" &&
                      msg.handoffOffer &&
                      !msg.streaming &&
                      !msg.error &&
                      (() => {
                        const offerBtn = resolveHandoffOfferButtonState({
                          isPreview,
                          handoffBusy,
                          handoffReceipt,
                        });
                        return (
                          <div className="space-y-1.5 px-1">
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              className="gap-1.5 text-xs"
                              disabled={offerBtn.disabled}
                              onClick={() => void handleHandoff()}
                            >
                              <MessageCircle className="size-3.5" aria-hidden="true" />
                              <span>{offerBtn.label}</span>
                            </Button>
                            {offerBtn.helperText && (
                              <p className="m-0 text-xs text-muted-foreground" role="status">
                                {offerBtn.helperText}
                              </p>
                            )}
                          </div>
                        );
                      })()}

                    {!isPreview &&
                      msg.role === "assistant" &&
                      !msg.streaming &&
                      !msg.error &&
                      msg.content &&
                      Boolean(
                        msg.serverMessageId && (msg.conversationId || conversationIdRef.current)
                      ) && (
                        <div className="space-y-1 px-1">
                          <div className="flex flex-wrap items-center gap-1">
                            <Button
                              type="button"
                              variant={msg.feedback === "helpful" ? "secondary" : "ghost"}
                              size="icon-lg"
                              className="rounded-full text-muted-foreground hover:text-foreground sm:size-7"
                              aria-label="Câu trả lời hữu ích"
                              aria-pressed={msg.feedback === "helpful"}
                              disabled={
                                msg.feedbackStatus === "sending" || msg.feedbackStatus === "sent"
                              }
                              onClick={() => void handleFeedback(msg.id, "helpful")}
                            >
                              <ThumbsUp className="size-3.5" aria-hidden="true" />
                            </Button>
                            <Button
                              type="button"
                              variant={msg.feedback === "unhelpful" ? "secondary" : "ghost"}
                              size="icon-lg"
                              className="rounded-full text-muted-foreground hover:text-foreground sm:size-7"
                              aria-label="Câu trả lời chưa đúng"
                              aria-pressed={msg.feedback === "unhelpful"}
                              disabled={
                                msg.feedbackStatus === "sending" || msg.feedbackStatus === "sent"
                              }
                              onClick={() => void handleFeedback(msg.id, "unhelpful")}
                            >
                              <ThumbsDown className="size-3.5" aria-hidden="true" />
                            </Button>
                            {msg.feedbackStatus === "sending" && (
                              <span className="text-xs text-muted-foreground" role="status">
                                Đang gửi...
                              </span>
                            )}
                            {msg.feedbackStatus === "sent" && (
                              <span className="text-xs text-muted-foreground" role="status">
                                Cảm ơn phản hồi của bạn.
                              </span>
                            )}
                          </div>
                          {msg.feedbackError && (
                            <p className="m-0 text-xs text-destructive" role="alert">
                              {msg.feedbackError}
                            </p>
                          )}
                        </div>
                      )}
                  </div>
                );
              })
            )}

            {handoffLoginHint && (
              <div
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-card px-3 py-2 text-xs"
                role="status"
              >
                <span>Đăng nhập để nhắn trực tiếp với {brandName}.</span>
                <Link
                  href={loginHref}
                  className="inline-flex min-h-10 min-w-10 items-center justify-center rounded-md px-2 font-semibold text-brand hover:underline sm:min-h-7 sm:min-w-7"
                >
                  Đăng nhập
                </Link>
              </div>
            )}

            {handoffError && (
              <div
                className="rounded-xl border border-destructive/30 bg-badge-critical-bg px-3 py-2 text-xs text-badge-critical-ink"
                role="alert"
              >
                {handoffError}
              </div>
            )}

            {handoffReceipt && (
              <div
                className="space-y-1.5 rounded-xl border border-border bg-card px-3 py-2.5 text-xs text-foreground"
                role="status"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-foreground">{handoffReceipt.title}</span>
                  {handoffReceipt.ticketCode && (
                    <Badge variant="secondary" className="rounded-md font-mono text-xs">
                      {handoffReceipt.ticketCode}
                    </Badge>
                  )}
                </div>
                <p className="m-0 leading-relaxed text-muted-foreground">
                  {handoffReceipt.summary}
                </p>
                {handoffReceipt.estimatedResponse && (
                  <p className="m-0 text-xs font-medium text-foreground">
                    {handoffReceipt.estimatedResponse}
                  </p>
                )}
                {handoffReceipt.chatConversationId && (
                  <div className="pt-1">
                    <Button
                      type="button"
                      variant="outline"
                      size="xs"
                      className="min-h-10 gap-1.5 sm:min-h-7"
                      onClick={() => openHandoffChat(handoffReceipt.chatConversationId)}
                    >
                      <MessageCircle className="size-3.5" aria-hidden="true" />
                      <span>Nhắn tin cho cửa hàng</span>
                    </Button>
                  </div>
                )}
              </div>
            )}
          </div>

          <footer className="shrink-0 border-t border-border bg-card px-3 py-2.5">
            <form className="flex items-end gap-2" onSubmit={handleSubmit}>
              <Textarea
                ref={inputRef}
                rows={1}
                className="field-sizing-content max-h-32 min-h-10 flex-1 resize-none overflow-y-auto bg-background py-2 text-sm"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={handleKeyDown}
                placeholder="Nhập câu hỏi..."
                maxLength={2000}
                aria-label="Nhập câu hỏi cho Trợ lý AI"
              />
              {streaming ? (
                <Button
                  type="button"
                  variant="outline"
                  size="icon-lg"
                  className="shrink-0"
                  onClick={stopStreaming}
                  aria-label="Dừng trả lời"
                >
                  <Square className="size-4 fill-current" aria-hidden="true" />
                </Button>
              ) : (
                <Button
                  type="submit"
                  size="icon-lg"
                  className="shrink-0"
                  disabled={!input.trim()}
                  aria-label="Gửi câu hỏi"
                >
                  <Send className="size-4" aria-hidden="true" />
                </Button>
              )}
            </form>
            <p className="mt-1.5 text-xs text-muted-foreground">
              Cửa hàng có thể xem lại hội thoại này để cải thiện câu trả lời.
            </p>
          </footer>
        </section>
      )}

      {!isInline && (
        <Button
          ref={launcherRef}
          type="button"
          variant="default"
          size="lg"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          aria-controls="site-assistant-panel"
          aria-label={open ? "Thu gọn Trợ lý AI" : `Mở Trợ lý AI của ${brandName}`}
          className={cn("pointer-events-auto shadow-overlay", open && "max-sm:hidden")}
        >
          <Sparkles className="size-4" aria-hidden="true" />
          <span>{open ? "Đóng trợ lý" : assistantTitle}</span>
        </Button>
      )}
    </div>
  );
}
