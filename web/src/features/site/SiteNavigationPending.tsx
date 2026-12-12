"use client";

import React, { Suspense, useCallback, useEffect, useId, useRef, useState } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import {
  NAVIGATION_PENDING_TIMEOUT_MS,
  shouldStartSiteNavigation,
} from "./siteNavigationPendingHelpers";

function findAnchorElement(target: EventTarget | null): HTMLAnchorElement | null {
  if (!(target instanceof Element)) return null;
  const anchor = target.closest("a[href]");
  return anchor instanceof HTMLAnchorElement ? anchor : null;
}

function SiteNavigationPendingInner() {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const labelId = useId();
  const routeKey = `${pathname ?? ""}?${searchParams?.toString() ?? ""}`;

  const [pending, setPending] = useState(false);
  const [expanded, setExpanded] = useState(false);

  const prevRouteKeyRef = useRef(routeKey);
  const rafRef = useRef<number | null>(null);
  const timeoutRef = useRef<number | null>(null);

  const clearScheduled = useCallback(() => {
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (timeoutRef.current !== null) {
      window.clearTimeout(timeoutRef.current);
      timeoutRef.current = null;
    }
  }, []);

  const clearPending = useCallback(() => {
    clearScheduled();
    setPending(false);
    setExpanded(false);
  }, [clearScheduled]);

  const startPending = useCallback(() => {
    clearScheduled();
    setPending(true);
    setExpanded(false);

    rafRef.current = window.requestAnimationFrame(() => {
      rafRef.current = window.requestAnimationFrame(() => {
        rafRef.current = null;
        setExpanded(true);
      });
    });

    timeoutRef.current = window.setTimeout(() => {
      timeoutRef.current = null;
      clearPending();
    }, NAVIGATION_PENDING_TIMEOUT_MS);
  }, [clearPending, clearScheduled]);

  useEffect(() => {
    if (prevRouteKeyRef.current !== routeKey) {
      prevRouteKeyRef.current = routeKey;
      clearPending();
    }
  }, [routeKey, clearPending]);

  useEffect(() => {
    const handleClick = (event: MouseEvent) => {
      const anchor = findAnchorElement(event.target);
      if (!anchor) return;

      const shouldStart = shouldStartSiteNavigation({
        href: anchor.getAttribute("href"),
        target: anchor.getAttribute("target"),
        hasDownload: anchor.hasAttribute("download"),
        ariaDisabled: anchor.getAttribute("aria-disabled") === "true",
        button: event.button,
        ctrlKey: event.ctrlKey,
        metaKey: event.metaKey,
        shiftKey: event.shiftKey,
        altKey: event.altKey,
        currentUrl: window.location.href,
      });

      if (shouldStart) {
        startPending();
      }
    };

    const handlePageShow = (event: PageTransitionEvent) => {
      if (event.persisted) {
        clearPending();
      }
    };

    document.addEventListener("click", handleClick, true);
    window.addEventListener("pageshow", handlePageShow);

    return () => {
      document.removeEventListener("click", handleClick, true);
      window.removeEventListener("pageshow", handlePageShow);
    };
  }, [startPending, clearPending]);

  useEffect(() => () => clearScheduled(), [clearScheduled]);

  if (!pending) {
    return null;
  }

  return (
    <div
      role="status"
      aria-live="polite"
      aria-atomic="true"
      aria-labelledby={labelId}
      data-site-nav-pending="true"
      className="pointer-events-none fixed inset-x-0 top-0 z-[80] h-1 overflow-hidden bg-secondary"
    >
      <span id={labelId} className="sr-only">
        Đang tải trang
      </span>
      <div
        aria-hidden="true"
        className={`h-full w-full origin-left bg-primary ease-out motion-safe:transition-transform motion-safe:duration-[8000ms] motion-reduce:scale-x-100 motion-reduce:transition-none ${
          expanded ? "motion-safe:scale-x-90" : "motion-safe:scale-x-15"
        }`}
      />
    </div>
  );
}

/**
 * Lightweight storefront route-navigation progress bar mounted in `(site)/s/[host]/template.tsx`.
 * Gives immediate visual and screen-reader feedback on same-site link clicks without introducing
 * streaming `loading.tsx` boundaries (which would break HTTP 404/redirect status codes).
 */
export function SiteNavigationPending() {
  return (
    <Suspense fallback={null}>
      <SiteNavigationPendingInner />
    </Suspense>
  );
}
