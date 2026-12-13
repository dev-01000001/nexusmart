"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { PageHeader } from "@/components/app";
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
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useSellerContext } from "@/features/seller/SellerShell";
import { AssistantConversationsTab } from "./AssistantConversationsTab";
import { AssistantReportsPanel } from "./AssistantReportsPanel";
import { AssistantSettingsTab } from "./AssistantSettingsTab";

export type SellerAssistantTab = "settings" | "conversations" | "reports";

function normalizeTabParam(raw: string | null | undefined): SellerAssistantTab {
  switch ((raw ?? "").trim().toLowerCase()) {
    case "conversations":
      return "conversations";
    case "reports":
      return "reports";
    case "settings":
    default:
      return "settings";
  }
}

type PendingLeaveAction = { kind: "tab"; tab: SellerAssistantTab } | { kind: "href"; href: string };

export interface SellerAssistantClientProps {
  initialTab: SellerAssistantTab;
  shopId: string;
  shopName: string;
  previewSiteUrl?: string;
}

export function SellerAssistantClient({
  initialTab,
  shopId,
  shopName,
  previewSiteUrl,
}: SellerAssistantClientProps) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { shop } = useSellerContext();

  const [activeTab, setActiveTab] = useState<SellerAssistantTab>(initialTab);
  const [settingsDirty, setSettingsDirty] = useState(false);
  const [pendingLeave, setPendingLeave] = useState<PendingLeaveAction | null>(null);
  const discardSettingsRef = useRef<(() => void) | null>(null);

  const effectiveShopId = shopId || shop?.id || "";
  const effectiveShopName = shop?.name || shopName || "Cửa hàng";

  // Sync tab when URL query changes externally (e.g. sidebar click, command palette, or back/forward).
  const queryTab = searchParams.get("tab");
  const prevQueryTabRef = useRef<string | null>(queryTab);
  useEffect(() => {
    if (queryTab === prevQueryTabRef.current) return;
    prevQueryTabRef.current = queryTab;
    const normalized = normalizeTabParam(queryTab);
    if (!settingsDirty) {
      setActiveTab(normalized);
    }
  }, [queryTab, settingsDirty]);

  // Warn browser reload / tab close when there are unsaved settings.
  useEffect(() => {
    if (!settingsDirty) return;
    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, [settingsDirty]);

  // Intercept in-app link clicks while settings have unsaved changes and ask via AlertDialog.
  useEffect(() => {
    if (!settingsDirty) return;
    const handleDocumentClick = (event: MouseEvent) => {
      if (event.defaultPrevented) return;
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
        return;
      }
      const target = event.target as HTMLElement | null;
      const anchor = target?.closest<HTMLAnchorElement>("a[href]");
      if (!anchor) return;
      if (anchor.target === "_blank" || anchor.hasAttribute("download")) return;

      const rawHref = anchor.getAttribute("href") ?? "";
      if (!rawHref || rawHref.startsWith("#")) return;

      let nextUrl: URL;
      try {
        nextUrl = new URL(anchor.href, window.location.href);
      } catch {
        return;
      }
      if (nextUrl.origin !== window.location.origin) return;

      const currentUrl = new URL(window.location.href);
      if (nextUrl.pathname === currentUrl.pathname && nextUrl.search === currentUrl.search) {
        return;
      }

      event.preventDefault();
      event.stopPropagation();
      setPendingLeave({
        kind: "href",
        href: `${nextUrl.pathname}${nextUrl.search}${nextUrl.hash}`,
      });
    };

    document.addEventListener("click", handleDocumentClick, true);
    return () => document.removeEventListener("click", handleDocumentClick, true);
  }, [settingsDirty]);

  const applyTabChange = useCallback(
    (nextTab: SellerAssistantTab) => {
      setActiveTab(nextTab);
      const nextParam = nextTab === "settings" ? null : nextTab;
      prevQueryTabRef.current = nextParam;
      const nextUrl =
        nextTab === "settings" ? "/seller/assistant" : `/seller/assistant?tab=${nextTab}`;
      router.replace(nextUrl, { scroll: false });
    },
    [router]
  );

  const handleTabChange = (nextValue: string) => {
    const nextTab = normalizeTabParam(nextValue);
    if (nextTab === activeTab) return;
    if (activeTab === "settings" && settingsDirty) {
      setPendingLeave({ kind: "tab", tab: nextTab });
      return;
    }
    applyTabChange(nextTab);
  };

  const handleConfirmLeave = () => {
    const action = pendingLeave;
    setPendingLeave(null);
    discardSettingsRef.current?.();
    setSettingsDirty(false);
    if (!action) return;
    if (action.kind === "tab") {
      applyTabChange(action.tab);
    } else {
      router.push(action.href);
    }
  };

  return (
    <div className="space-y-4">
      <PageHeader
        title="Trợ lý AI"
        subtitle="Thiết lập cách trợ lý chào hỏi, câu hỏi thường gặp, theo dõi hội thoại và báo cáo kinh doanh của cửa hàng."
      />

      <Tabs value={activeTab} onValueChange={handleTabChange} className="space-y-4">
        <div className="overflow-x-auto pb-1">
          <TabsList variant="line" className="w-full justify-start sm:w-auto">
            <TabsTrigger value="settings" className="min-h-10 md:min-h-8">
              Cài đặt
            </TabsTrigger>
            <TabsTrigger value="conversations" className="min-h-10 md:min-h-8">
              Hội thoại
            </TabsTrigger>
            <TabsTrigger value="reports" className="min-h-10 md:min-h-8">
              Báo cáo AI
            </TabsTrigger>
          </TabsList>
        </div>

        <TabsContent value="settings" className="mt-0">
          <AssistantSettingsTab
            shopId={effectiveShopId}
            brandName={effectiveShopName}
            previewSiteUrl={previewSiteUrl}
            onDirtyChange={setSettingsDirty}
            registerDiscard={(fn) => {
              discardSettingsRef.current = fn;
            }}
          />
        </TabsContent>

        <TabsContent value="conversations" className="mt-0">
          <AssistantConversationsTab active={activeTab === "conversations"} />
        </TabsContent>

        <TabsContent value="reports" className="mt-0">
          <AssistantReportsPanel hasShop={Boolean(effectiveShopId)} />
        </TabsContent>
      </Tabs>

      <AlertDialog
        open={pendingLeave !== null}
        onOpenChange={(open) => {
          if (!open) setPendingLeave(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Rời khỏi mục Cài đặt?</AlertDialogTitle>
            <AlertDialogDescription>
              Mục Cài đặt Trợ lý AI có thay đổi chưa lưu. Nếu rời đi lúc này, toàn bộ thay đổi sẽ bị
              mất và không thể hoàn tác.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Hủy</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={handleConfirmLeave}>
              Rời khỏi
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
