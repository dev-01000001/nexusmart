"use client";

import React, { useEffect, useState } from "react";
import { ArrowRight } from "lucide-react";
import { shouldShowStickyCta, type StickyCtaVisibility } from "./homeModel";
import { HOME_DARK_FOCUS } from "./platformStyles";

export function HomeStickyCta() {
  const [visibility, setVisibility] = useState<StickyCtaVisibility>({
    heroInView: true,
    finalCtaInView: false,
    footerInView: false,
    extraCtaInView: false,
  });

  useEffect(() => {
    if (typeof IntersectionObserver === "undefined") return;

    const heroEl = document.querySelector<HTMLElement>("[data-home-hero]");
    const finalCtaEl = document.querySelector<HTMLElement>("[data-home-final-cta]");
    const footerEl = document.querySelector<HTMLElement>("footer");
    const extraCtaEls = Array.from(document.querySelectorAll<HTMLElement>("[data-home-cta-guard]"));

    if (!heroEl) return;

    const extraVisible = new Set<Element>();

    const observer = new IntersectionObserver(
      (entries) => {
        setVisibility((prev) => {
          let nextHero = prev.heroInView;
          let nextFinal = prev.finalCtaInView;
          let nextFooter = prev.footerInView;
          let extraChanged = false;

          for (const entry of entries) {
            if (entry.target === heroEl) {
              nextHero = entry.isIntersecting;
            } else if (entry.target === finalCtaEl) {
              nextFinal = entry.isIntersecting;
            } else if (entry.target === footerEl) {
              nextFooter = entry.isIntersecting;
            } else if (extraCtaEls.includes(entry.target as HTMLElement)) {
              if (entry.isIntersecting) {
                extraVisible.add(entry.target);
              } else {
                extraVisible.delete(entry.target);
              }
              extraChanged = true;
            }
          }

          const nextExtra = extraVisible.size > 0;
          if (
            nextHero === prev.heroInView &&
            nextFinal === prev.finalCtaInView &&
            nextFooter === prev.footerInView &&
            (!extraChanged || nextExtra === prev.extraCtaInView)
          ) {
            return prev;
          }

          return {
            heroInView: nextHero,
            finalCtaInView: nextFinal,
            footerInView: nextFooter,
            extraCtaInView: nextExtra,
          };
        });
      },
      { threshold: 0 }
    );

    observer.observe(heroEl);
    if (finalCtaEl) observer.observe(finalCtaEl);
    if (footerEl) observer.observe(footerEl);
    for (const el of extraCtaEls) observer.observe(el);

    return () => {
      observer.disconnect();
    };
  }, []);

  const visible = shouldShowStickyCta(visibility);

  return (
    <aside
      aria-label="Mở cửa hàng nhanh"
      aria-hidden={!visible || undefined}
      inert={!visible || undefined}
      className={`nm-sticky-cta-bottom fixed inset-x-4 z-30 mx-auto max-w-xl transition-all duration-300 motion-reduce:transition-none ${
        visible ? "translate-y-0 opacity-100" : "pointer-events-none translate-y-6 opacity-0"
      }`}
    >
      <div className="flex items-center gap-2 rounded-2xl border border-background/15 bg-foreground p-2.5 text-background shadow-overlay sm:justify-between sm:gap-4 sm:px-5 sm:py-3.5">
        <div className="hidden min-w-0 flex-col sm:flex">
          <p className="text-sm font-semibold text-background">Mở cửa hàng</p>
          <p className="truncate text-xs text-background/75">
            Khởi tạo website mang tên thương hiệu
          </p>
        </div>

        <form
          action="/register"
          method="get"
          className="flex min-w-0 flex-1 items-center gap-2 sm:max-w-xs"
        >
          <input type="hidden" name="role" value="seller" />
          <label htmlFor="home-sticky-shop-name" className="sr-only">
            Tên cửa hàng
          </label>
          <input
            id="home-sticky-shop-name"
            type="text"
            name="name"
            placeholder="Tên cửa hàng của bạn"
            maxLength={64}
            autoComplete="organization"
            className="h-10 min-w-0 flex-1 rounded-md border border-background/25 bg-background/10 px-3.5 text-sm text-background outline-none placeholder:text-background/65 focus-visible:border-background focus-visible:ring-2 focus-visible:ring-background/60"
          />
          <button
            type="submit"
            aria-label="Mở cửa hàng"
            className={`inline-flex size-10 shrink-0 items-center justify-center rounded-full bg-background text-foreground transition-colors hover:bg-background/90 ${HOME_DARK_FOCUS}`}
          >
            <ArrowRight className="size-4" aria-hidden="true" />
          </button>
        </form>
      </div>
    </aside>
  );
}
