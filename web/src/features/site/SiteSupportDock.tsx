"use client";

import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { useSearchParams } from "next/navigation";
import { MessageCircle, Sparkles, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  deriveAssistantPageContext,
  getSupportDockDesktopSide,
  isAboveMobileStickyBar,
  shouldShowSupportLauncher,
  type SupportDockMode,
} from "@/features/assistant/pageContext";
import {
  fetchPublicAssistantProfile,
  resolveAssistantDisplayName,
  resolveEffectiveSupportChannels,
  type PublicAssistantProfile,
} from "@/features/assistant/publicProfile";
import {
  OPEN_SITE_CHAT_EVENT,
  applyOpenSiteChatContext,
  pruneSiteChatContextForPath,
  type ActiveSiteChatContext,
  type OpenSiteChatDetail,
} from "@/features/chat/chatEvents";
import { cn } from "@/lib/utils";
import { useSitePathname } from "./SiteChrome";

const SiteAssistantWidget = dynamic(
  () => import("@/features/assistant/SiteAssistantWidget").then((mod) => mod.SiteAssistantWidget),
  {
    ssr: false,
    loading: () => (
      <div
        role="status"
        aria-live="polite"
        className="flex h-full w-full items-center justify-center bg-card px-4 text-sm text-muted-foreground shadow-overlay sm:h-32 sm:w-96 sm:rounded-xl sm:border sm:border-border"
      >
        Đang mở Trợ lý AI…
      </div>
    ),
  }
);

const SiteChatWidget = dynamic(
  () => import("@/features/chat/SiteChatWidget").then((mod) => mod.SiteChatWidget),
  {
    ssr: false,
    loading: () => (
      <div
        role="status"
        aria-live="polite"
        className="flex h-32 w-80 max-w-full items-center justify-center rounded-xl border border-border bg-card px-4 text-sm text-muted-foreground shadow-overlay sm:w-96"
      >
        Đang mở khung trò chuyện…
      </div>
    ),
  }
);

export interface SiteSupportDockProps {
  shopId: string;
  brandName: string;
  platformOrigin?: string;
  showChat: boolean;
  showAssistant: boolean;
}

type DockMode = SupportDockMode;

/**
 * Opens the chat for `?chat=`, the link of a message notification. A shopper has one conversation
 * per shop, so its id is not needed. The parameter is then taken out of the address: the next
 * notification is a change of address again, also after the chat was closed.
 */
function ChatLinkListener({ onOpen }: { onOpen: () => void }) {
  const linked = useSearchParams().has("chat");
  useEffect(() => {
    if (!linked) return;
    onOpen();
    const url = new URL(window.location.href);
    url.searchParams.delete("chat");
    window.history.replaceState(null, "", url);
  }, [linked, onOpen]);
  return null;
}

/**
 * Single unified floating support launcher combining AI Assistant and Shop Chat.
 * Opens a compact choice panel (or goes straight to the single enabled channel),
 * lifts cleanly above the mobile sticky CTA bar on cart/PDPs, and handles assistant->chat handoff.
 */
export function SiteSupportDock({
  shopId,
  brandName,
  platformOrigin,
  showChat,
  showAssistant,
}: SiteSupportDockProps) {
  const pathname = useSitePathname();
  const [mode, setMode] = useState<DockMode>("closed");
  const [assistantMounted, setAssistantMounted] = useState(false);
  const [chatMounted, setChatMounted] = useState(false);
  const [assistantProfile, setAssistantProfile] = useState<PublicAssistantProfile | null>(null);
  const [handoffConversationId, setHandoffConversationId] = useState<string | null>(null);
  const [chatContext, setChatContext] = useState<ActiveSiteChatContext | null>(null);
  const pathnameRef = useRef(pathname);
  pathnameRef.current = pathname;
  const launcherRef = useRef<HTMLButtonElement | null>(null);
  const chooserRef = useRef<HTMLElement | null>(null);
  const shouldRestoreFocusRef = useRef(false);
  const assistantPage = useMemo(() => deriveAssistantPageContext(pathname), [pathname]);
  const aboveStickyBar = isAboveMobileStickyBar(pathname);
  const isCartPage = assistantPage.kind === "cart";
  const dockDesktopSide = getSupportDockDesktopSide(pathname);

  useEffect(() => {
    if (!showAssistant) {
      setAssistantProfile(null);
      return;
    }
    let cancelled = false;
    void fetchPublicAssistantProfile(shopId).then((profile) => {
      if (!cancelled) setAssistantProfile(profile);
    });
    return () => {
      cancelled = true;
    };
  }, [shopId, showAssistant]);

  const channels = resolveEffectiveSupportChannels({
    showChat,
    showAssistant,
    profileEnabled: assistantProfile?.enabled ?? true,
  });
  const effectiveShowAssistant = channels.showAssistant;
  const effectiveShowChat = channels.showChat;
  const assistantLabel = resolveAssistantDisplayName(assistantProfile);

  const openMode = useCallback((next: Exclude<DockMode, "closed">) => {
    if (next === "assistant") setAssistantMounted(true);
    if (next === "chat") setChatMounted(true);
    setMode(next);
  }, []);

  const handleOpenShopChat = useCallback(() => {
    if (effectiveShowChat) {
      openMode("chat");
    }
  }, [effectiveShowChat, openMode]);

  useEffect(() => {
    if (!effectiveShowAssistant && mode === "assistant") {
      setMode("closed");
    } else if (!effectiveShowAssistant && !effectiveShowChat && mode !== "closed") {
      setMode("closed");
    }
  }, [effectiveShowAssistant, effectiveShowChat, mode]);

  const closeDock = useCallback(
    (restoreFocus = true) => {
      if (mode === "closed") return;
      shouldRestoreFocusRef.current = restoreFocus;
      setMode("closed");
    },
    [mode]
  );

  useEffect(() => {
    if (mode === "closed" && shouldRestoreFocusRef.current) {
      shouldRestoreFocusRef.current = false;
      if (launcherRef.current?.isConnected) {
        launcherRef.current.focus({ preventScroll: true });
      }
    }
  }, [mode]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const onOpenChat = (ev: Event) => {
      const custom = ev as CustomEvent<OpenSiteChatDetail | undefined>;
      const convId = custom.detail?.conversationId?.trim();
      if (convId) {
        setHandoffConversationId(convId);
      }
      setChatContext((prev) => applyOpenSiteChatContext(prev, custom.detail, pathnameRef.current));
      if (showChat) {
        openMode("chat");
      } else {
        closeDock(true);
      }
    };
    window.addEventListener(OPEN_SITE_CHAT_EVENT, onOpenChat);
    return () => window.removeEventListener(OPEN_SITE_CHAT_EVENT, onOpenChat);
  }, [closeDock, openMode, showChat]);

  useEffect(() => {
    setChatContext((prev) => pruneSiteChatContextForPath(prev, pathname));
  }, [pathname]);

  useEffect(() => {
    if (mode !== "chooser") return;
    const chooser = chooserRef.current;
    if (!chooser) return;
    const target = chooser.querySelector<HTMLElement>("button:not([disabled])") ?? chooser;
    target.focus({ preventScroll: true });
  }, [mode]);

  useEffect(() => {
    if (mode === "closed") return;
    const onKeyDown = (ev: KeyboardEvent) => {
      const modalOpen = Boolean(
        document.querySelector('[role="dialog"][aria-modal="true"], [role="alertdialog"]')
      );
      if (ev.key === "Escape" && !modalOpen) {
        ev.preventDefault();
        closeDock(true);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [mode, closeDock]);

  if (!channels.showDock) return null;
  if (!shouldShowSupportLauncher(pathname, mode)) return null;

  const handleTriggerClick = () => {
    if (mode !== "closed") {
      closeDock(true);
      return;
    }
    if (effectiveShowAssistant && effectiveShowChat) {
      openMode("chooser");
    } else if (effectiveShowAssistant) {
      openMode("assistant");
    } else {
      openMode("chat");
    }
  };

  const singleLabel =
    effectiveShowAssistant && effectiveShowChat
      ? "Hỗ trợ"
      : effectiveShowAssistant
        ? assistantLabel
        : "Nhắn tin";

  return (
    <div
      className={cn(
        "fixed right-3 bottom-4 z-40 flex flex-col items-end justify-end gap-2.5 font-sans text-foreground md:right-5 md:bottom-5",
        aboveStickyBar && "bottom-22 md:bottom-5",
        isCartPage && "md:bottom-22 lg:bottom-5",
        dockDesktopSide === "left" && "lg:right-auto lg:left-5 lg:items-start",
        mode !== "closed" && "z-50",
        mode === "assistant" && "pointer-events-none sm:top-16"
      )}
      data-ui="site-support-dock"
      data-open={mode !== "closed"}
      data-above-sticky={aboveStickyBar ? "true" : undefined}
      data-desktop-side={dockDesktopSide}
    >
      <Suspense fallback={null}>
        <ChatLinkListener onOpen={handleOpenShopChat} />
      </Suspense>

      {mode === "chooser" && (
        <section
          ref={chooserRef}
          tabIndex={-1}
          className="w-80 max-w-full overflow-hidden rounded-xl border border-border bg-card text-card-foreground shadow-overlay animate-in fade-in slide-in-from-bottom-2 duration-200"
          role="dialog"
          aria-label={`Chọn kênh hỗ trợ ${brandName}`}
        >
          <header className="flex items-center justify-between gap-3 border-b border-border bg-muted py-2 pr-2 pl-4">
            <span className="min-w-0 truncate text-sm font-semibold text-foreground">
              Hỗ trợ {brandName}
            </span>
            <Button
              type="button"
              variant="ghost"
              size="icon-lg"
              onClick={() => closeDock(true)}
              aria-label="Đóng bảng chọn hỗ trợ"
              className="shrink-0 text-muted-foreground hover:bg-card hover:text-foreground"
            >
              <X className="size-4" aria-hidden="true" />
            </Button>
          </header>

          <div className="flex flex-col gap-1.5 p-2.5">
            {effectiveShowAssistant && (
              <button
                type="button"
                onClick={() => openMode("assistant")}
                className="flex min-h-14 w-full items-center gap-3 rounded-xl bg-background px-3 py-2.5 text-left text-foreground transition-colors hover:bg-accent hover:text-accent-foreground"
              >
                <span
                  className="inline-flex size-9 shrink-0 items-center justify-center rounded-md bg-primary text-primary-foreground"
                  aria-hidden="true"
                >
                  <Sparkles className="size-4" />
                </span>
                <span className="flex min-w-0 flex-col gap-0.5">
                  <span className="truncate text-sm leading-tight font-semibold">
                    {assistantLabel}
                  </span>
                  <span className="text-sm leading-snug text-muted-foreground">
                    Tư vấn sản phẩm, phân loại, tra cứu đơn hàng
                  </span>
                </span>
              </button>
            )}

            {effectiveShowChat && (
              <button
                type="button"
                onClick={() => openMode("chat")}
                className="flex min-h-14 w-full items-center gap-3 rounded-xl bg-background px-3 py-2.5 text-left text-foreground transition-colors hover:bg-accent hover:text-accent-foreground"
              >
                <span
                  className="inline-flex size-9 shrink-0 items-center justify-center rounded-md bg-primary text-primary-foreground"
                  aria-hidden="true"
                >
                  <MessageCircle className="size-4" />
                </span>
                <span className="flex min-w-0 flex-col gap-0.5">
                  <span className="text-sm leading-tight font-semibold">Nhắn tin cửa hàng</span>
                  <span className="text-sm leading-snug text-muted-foreground">
                    Trao đổi trực tiếp với nhân viên cửa hàng
                  </span>
                </span>
              </button>
            )}
          </div>
        </section>
      )}

      {assistantMounted && effectiveShowAssistant && (
        <div
          className={cn(
            "pointer-events-auto",
            mode === "assistant" &&
              "max-sm:fixed max-sm:inset-0 max-sm:z-50 max-sm:flex max-sm:flex-col sm:flex sm:max-h-full sm:min-h-0 sm:flex-col sm:justify-end"
          )}
          hidden={mode !== "assistant"}
          inert={mode !== "assistant" || undefined}
        >
          <SiteAssistantWidget
            shopId={shopId}
            brandName={brandName}
            page={assistantPage}
            defaultOpen
            embedded
            active={mode === "assistant"}
            onClose={closeDock}
            onOpenShopChat={effectiveShowChat ? handleOpenShopChat : undefined}
            publicProfile={assistantProfile}
          />
        </div>
      )}

      {chatMounted && effectiveShowChat && (
        <div
          className="animate-in fade-in slide-in-from-bottom-2 duration-200"
          hidden={mode !== "chat"}
          inert={mode !== "chat" || undefined}
        >
          <SiteChatWidget
            shopId={shopId}
            brandName={brandName}
            platformOrigin={platformOrigin}
            productContext={chatContext?.productContext}
            orderContext={chatContext?.orderContext}
            externalConversationId={handoffConversationId}
            defaultOpen
            embedded
            active={mode === "chat"}
            onClose={closeDock}
          />
        </div>
      )}

      <Button
        ref={launcherRef}
        type="button"
        variant="default"
        size="icon-lg"
        onClick={handleTriggerClick}
        aria-expanded={mode !== "closed"}
        aria-label={mode !== "closed" ? "Đóng hỗ trợ" : "Hỗ trợ"}
        className={cn(
          "pointer-events-auto rounded-full shadow-overlay md:w-auto md:rounded-md md:px-4",
          mode === "assistant" && "max-sm:hidden"
        )}
      >
        {mode !== "closed" ? (
          <X className="size-4" aria-hidden="true" />
        ) : effectiveShowAssistant && !effectiveShowChat ? (
          <Sparkles className="size-4" aria-hidden="true" />
        ) : (
          <MessageCircle className="size-4" aria-hidden="true" />
        )}
        <span className="hidden md:inline">{mode !== "closed" ? "Đóng" : singleLabel}</span>
      </Button>
    </div>
  );
}
