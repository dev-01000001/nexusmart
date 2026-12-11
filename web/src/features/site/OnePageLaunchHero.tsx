"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { buttonVariants } from "@/components/ui/button";
import type { Product } from "@/data/products";
import { formatVnd } from "@/lib/format";
import { sanitizeSafeHref } from "@/lib/site/theme";
import { cn } from "@/lib/utils";
import { SafeActionLink } from "./SafeActionLink";
import { sanitizeSafeImageUrl } from "./safeImageUrl";

export interface OnePageLaunchHeroProps {
  title: string;
  subtitle?: string;
  ctaLabel: string;
  ctaHref: string;
  fallbackImage: string;
  product?: Product;
  isFirstHeading: boolean;
  previewMode?: boolean;
}

interface LaunchStage {
  key: string;
  label: string;
  detail: string;
  image: string;
  swatchHex?: string;
}

function summarizeProductDescription(raw: string | undefined | null): string {
  const clean = (raw ?? "").replace(/\s+/g, " ").trim();
  if (!clean) return "";
  const firstSentence = clean.split(/(?<=[.!?])\s+/)[0] ?? clean;
  if (firstSentence.length <= 120) return firstSentence;
  return `${firstSentence.slice(0, 117).trimEnd()}…`;
}

/**
 * Signature hero for `one-page-launch`:
 * Holds one spotlight product centered in a sticky stage across 3 scroll/click stages
 * (switching real product colors/angles with smooth crossfade) with an always-visible buy bar.
 */
export function OnePageLaunchHero({
  title,
  subtitle,
  ctaLabel,
  ctaHref,
  fallbackImage,
  product,
  isFirstHeading,
  previewMode = false,
}: OnePageLaunchHeroProps) {
  const stages = useMemo<LaunchStage[]>(() => {
    const imgs = product
      ? Array.from(
          new Set(
            [
              product.onModelImage,
              product.image,
              ...(product.gallery ?? []),
              ...product.colors.map((c) => c.image),
            ]
              .map((u) => sanitizeSafeImageUrl(u))
              .filter(Boolean)
          )
        )
      : [];

    const img0 = imgs[0] || fallbackImage;
    const img1 = imgs[1] || sanitizeSafeImageUrl(product?.colors[1]?.image) || img0;
    const img2 = imgs[2] || sanitizeSafeImageUrl(product?.colors[2]?.image) || img0;

    const color0 = product?.colors[0];
    const color1 = product?.colors[1];
    const color2 = product?.colors[2];
    const hasRealColor = (c?: { code: string; name: string }) =>
      Boolean(c && c.code !== "mac-dinh" && c.name !== "Mặc định");

    const shortDesc = summarizeProductDescription(product?.description);
    const highlights = (product?.highlights ?? []).map((h) => h.trim()).filter(Boolean);
    const realSizes = (product?.sizes ?? [])
      .map((s) => String(s ?? "").trim())
      .filter((s) => Boolean(s) && s !== "Mặc định" && !/^default$/i.test(s));
    const fitText = product?.fit?.trim() || "";
    const fabricText = product?.fabric?.trim() || "";
    const originText = product?.origin?.trim() || "";
    const categoryText = product?.categoryName?.trim() || "";

    const stage0Detail = fitText
      ? `Kiểu dáng ${fitText}, hoàn thiện chỉn chu.`
      : shortDesc || highlights[0] || "";
    const usedFirstHighlight = !fitText && !shortDesc && Boolean(highlights[0]);

    const stage1Detail = fabricText
      ? `${fabricText}${product && product.gsm > 0 ? ` ${product.gsm}gsm` : ""}, bền đẹp.`
      : highlights[usedFirstHighlight ? 1 : 0] ||
        (realSizes.length > 0 ? `Phân loại: ${realSizes.slice(0, 4).join(", ")}` : "");

    const stage2Detail = originText
      ? `Xuất xứ: ${originText}.`
      : highlights[usedFirstHighlight ? 2 : 1] || (categoryText ? `Danh mục: ${categoryText}` : "");

    return [
      {
        key: "fit",
        label: hasRealColor(color0) ? color0!.name : fitText ? "Thiết kế" : "Tổng quan",
        detail: stage0Detail,
        image: sanitizeSafeImageUrl(img0) || fallbackImage,
        swatchHex: hasRealColor(color0) ? color0!.hex : undefined,
      },
      {
        key: "fabric",
        label: hasRealColor(color1)
          ? color1!.name
          : fabricText
            ? "Chất liệu"
            : realSizes.length > 0 && !highlights[usedFirstHighlight ? 1 : 0]
              ? "Phân loại"
              : "Điểm nổi bật",
        detail: stage1Detail,
        image: sanitizeSafeImageUrl(img1) || img0,
        swatchHex: hasRealColor(color1) ? color1!.hex : undefined,
      },
      {
        key: "finish",
        label: hasRealColor(color2) ? color2!.name : originText ? "Xuất xứ" : "Thông tin",
        detail: stage2Detail,
        image: sanitizeSafeImageUrl(img2) || img0,
        swatchHex: hasRealColor(color2) ? color2!.hex : undefined,
      },
    ];
  }, [product, fallbackImage]);

  const [activeIdx, setActiveIdx] = useState(0);
  const markerRefs = useRef<Array<HTMLDivElement | null>>([]);

  useEffect(() => {
    if (previewMode || typeof IntersectionObserver === "undefined") return;
    const nodes = markerRefs.current.filter((n): n is HTMLDivElement => n !== null);
    if (nodes.length === 0) return;

    const io = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            const idx = Number((entry.target as HTMLElement).dataset.stageIdx ?? "0");
            if (Number.isFinite(idx)) setActiveIdx(idx);
          }
        }
      },
      { rootMargin: "-35% 0px -45% 0px", threshold: 0.05 }
    );

    for (const node of nodes) io.observe(node);
    return () => io.disconnect();
  }, [previewMode]);

  const HeadingTag = isFirstHeading ? "h1" : "h2";
  const buyHref =
    sanitizeSafeHref(ctaHref, "") ||
    (product ? `/products/${encodeURIComponent(product.slug)}` : "/products");
  const currentStage = stages[activeIdx] ?? stages[0];

  return (
    <div className="relative flex flex-col gap-6 pb-20 sm:pb-0">
      <div className="z-10 flex flex-col gap-6 rounded-xl bg-background p-4 md:p-6 lg:sticky lg:top-20 lg:p-8">
        <div className="flex flex-wrap items-end justify-between gap-x-8 gap-y-3">
          <HeadingTag
            className="max-w-xl text-3xl leading-tight font-bold tracking-tight text-foreground md:text-4xl lg:text-5xl"
            data-rise=""
            style={{ "--i": 0 } as React.CSSProperties}
          >
            {title}
          </HeadingTag>
          {subtitle?.trim() && (
            <p
              className="max-w-md text-base text-muted-foreground"
              data-rise=""
              style={{ "--i": 1 } as React.CSSProperties}
            >
              {subtitle}
            </p>
          )}
        </div>

        <div className="grid grid-cols-1 items-center gap-6 lg:grid-cols-[minmax(0,3.5fr)_minmax(260px,4.5fr)_minmax(0,3.5fr)] lg:gap-8">
          <div className="flex flex-col gap-2" role="group" aria-label="Chặng xem sản phẩm">
            {stages.map((st, idx) => {
              const active = idx === activeIdx;
              return (
                <button
                  key={st.key}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setActiveIdx(idx)}
                  className={cn(
                    "grid min-h-11 w-full grid-cols-[auto_minmax(0,1fr)] items-center gap-x-2.5 gap-y-0.5 rounded-xl border px-4 py-3.5 text-left transition-colors",
                    active
                      ? "border-primary bg-primary text-primary-foreground shadow-card"
                      : "border-border bg-card text-card-foreground shadow-card hover:bg-accent hover:text-accent-foreground"
                  )}
                >
                  {st.swatchHex && (
                    <span
                      className="row-span-2 size-3 rounded-full border border-current/35"
                      style={{ backgroundColor: st.swatchHex }}
                      aria-hidden="true"
                    />
                  )}
                  <span className="text-base leading-snug font-semibold">{st.label}</span>
                  {st.detail && (
                    <span className="text-sm leading-snug opacity-85">{st.detail}</span>
                  )}
                </button>
              );
            })}
          </div>

          <div className="relative aspect-[3/4] max-h-130 w-full overflow-hidden rounded-xl border border-border bg-card shadow-card">
            {stages.map((st, idx) => (
              <img
                key={`${st.key}-${idx}`}
                src={st.image}
                alt={idx === activeIdx ? product?.name || title : ""}
                aria-hidden={idx !== activeIdx}
                width={896}
                height={1200}
                className={cn(
                  "absolute inset-0 size-full object-cover object-top transition-all duration-300",
                  idx === activeIdx ? "scale-100 opacity-100" : "scale-105 opacity-0"
                )}
              />
            ))}
          </div>

          <div className="flex flex-col gap-2.5 rounded-xl border border-border bg-card p-5 text-card-foreground shadow-card">
            <p className="text-xl leading-snug font-semibold text-foreground">
              {product?.name || title}
            </p>
            {currentStage.detail && (
              <p className="text-sm leading-relaxed text-muted-foreground">{currentStage.detail}</p>
            )}
            {product && (
              <p className="text-2xl font-semibold text-brand tabular-nums">
                {formatVnd(product.price)}
              </p>
            )}
          </div>
        </div>
      </div>

      {/* Scroll chapter triggers on desktop (skipped in static preview) */}
      {!previewMode && (
        <div className="hidden flex-col lg:flex" aria-hidden="true">
          {stages.map((st, idx) => (
            <div
              key={st.key}
              ref={(el) => {
                markerRefs.current[idx] = el;
              }}
              data-stage-idx={idx}
              className="h-72"
            />
          ))}
        </div>
      )}

      {/* Persistent always-visible Buy dock */}
      <div
        className="fixed inset-x-0 bottom-0 z-30 flex w-full items-center justify-between gap-4 border-t border-border bg-card px-4 py-3 text-card-foreground shadow-overlay sm:sticky sm:bottom-4 sm:mx-auto sm:max-w-2xl sm:rounded-xl sm:border"
        data-mobile-buybar=""
      >
        <div className="flex min-w-0 flex-col pl-1">
          <span className="truncate text-base font-semibold text-foreground">
            {product?.name || title}
          </span>
          {product && (
            <span className="text-sm text-muted-foreground tabular-nums">
              {formatVnd(product.price)}
            </span>
          )}
        </div>
        <SafeActionLink
          href={buyHref}
          fallbackHref="/products"
          label={ctaLabel}
          className={cn(
            buttonVariants({ variant: "default", size: "lg" }),
            "shrink-0 whitespace-nowrap"
          )}
          previewMode={previewMode}
        />
      </div>
    </div>
  );
}
