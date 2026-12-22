"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { DiscardDialog } from "@/components/app";
import { resolveNavigationInterceptTarget } from "./site/siteEditorState";

/** While `dirty`, asks before a link or a page reload throws the form away. */
export function LeaveGuard({ dirty, description }: { dirty: boolean; description: string }) {
  const router = useRouter();
  const [pendingHref, setPendingHref] = useState<string | null>(null);

  useEffect(() => {
    if (!dirty) return;
    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    const handleClick = (event: MouseEvent) => {
      const anchor = event.target instanceof Element ? event.target.closest("a[href]") : null;
      if (!anchor) return;
      const { button, ctrlKey, metaKey, shiftKey, altKey, defaultPrevented } = event;
      const href = resolveNavigationInterceptTarget({
        dirty,
        href: anchor.getAttribute("href"),
        currentOrigin: window.location.origin,
        currentHref: window.location.href,
        target: anchor.getAttribute("target"),
        download: anchor.hasAttribute("download"),
        button,
        ctrlKey,
        metaKey,
        shiftKey,
        altKey,
        defaultPrevented,
      });
      if (!href) return;
      event.preventDefault();
      event.stopPropagation();
      setPendingHref(href);
    };
    window.addEventListener("beforeunload", handleBeforeUnload);
    document.addEventListener("click", handleClick, true);
    return () => {
      window.removeEventListener("beforeunload", handleBeforeUnload);
      document.removeEventListener("click", handleClick, true);
    };
  }, [dirty]);

  return (
    <DiscardDialog
      open={pendingHref !== null}
      onOpenChange={(open) => {
        if (!open) setPendingHref(null);
      }}
      description={description}
      onDiscard={() => {
        if (pendingHref) router.push(pendingHref);
      }}
    />
  );
}
