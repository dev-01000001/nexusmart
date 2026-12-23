"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { ArrowLeft, Monitor, Smartphone, Sparkles, X } from "lucide-react";
import { ErrorState } from "@/components/app/ErrorState";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { prefersReducedMotion } from "@/features/commerce/formFeedback";
import { api, getErrorMessage } from "@/lib/api";
import { cn } from "@/lib/utils";
import { SitePreviewFrame, type DevicePreviewWidth } from "./SitePreviewFrame";
import type { SiteSuggestion } from "./siteSuggest";
import { deviceInHand, SiteHome } from "./SiteThumbnail";

export interface SiteSuggestDialogProps {
  shopName: string;
  description: string;
  style: string;
  onChoose: (site: SiteSuggestion) => void;
  onClose: () => void;
}

const STAGE_MARGIN = 16;
const roomIn = (stage: HTMLElement | null) => (stage?.clientHeight ?? 0) - 2 * STAGE_MARGIN;

const THINKING_STEPS = [
  "Đang đọc mô tả cửa hàng",
  "Đang so sánh các mẫu website",
  "Đang viết lời giới thiệu trang chủ",
];

/** Blank pages on six columns: a wide picture, a picture beside text, a wall of products. */
const BLANK_LAYOUTS = [
  ["col-span-6 row-span-3", "col-span-2", "col-span-2", "col-span-2"],
  ["col-span-2 row-span-2", "col-span-4 row-span-3", "col-span-2", "col-span-6"],
  Array<string>(6).fill("col-span-2 row-span-2"),
];

/**
 * Lets the site travel from where it was to where `update` puts it, as one card: place, size,
 * corners and shadow on one spring. `update` gets the height that was seen, for each pixel of
 * width: the site must stay that tall until it lands, or its lower part would vanish at once.
 */
function zoom(
  site: HTMLElement,
  update: (seen: number) => void,
  height: () => number,
  done: () => void
) {
  const card = site.querySelector<HTMLElement>("[data-preview-device]") ?? site;
  const from = card.getBoundingClientRect();
  flushSync(() => update(from.height / from.width));
  const spring = getComputedStyle(site).getPropertyValue("--ui-spring");
  if (prefersReducedMotion() || !CSS.supports("animation-timing-function", spring)) {
    card.animate({ opacity: [0, 1] }, 200);
    done();
    return;
  }
  // Cards still being dealt, and the frame's own change of width, would pull against the zoom.
  for (const other of site.closest("ul")?.getAnimations({ subtree: true }) ?? []) other.finish();

  const to = card.getBoundingClientRect();
  const scale = from.width / to.width;
  const lifted = "var(--ui-shadow-overlay)";
  card.animate(
    [
      {
        transformOrigin: "0 0",
        transform: `translate(${from.x - to.x}px, ${from.y - to.y}px) scale(${scale})`,
        height: `${from.height / scale}px`,
        borderRadius: `${0.75 / scale}rem`,
        boxShadow: lifted,
      },
      { offset: 0.9, boxShadow: lifted },
      {
        transformOrigin: "0 0",
        transform: "none",
        height: `${height()}px`,
        borderRadius: "0.75rem",
        boxShadow: "none",
      },
    ],
    { duration: 734, easing: spring }
    // Before the next paint, or the site would be seen for one frame at its full height.
  ).onfinish = () => flushSync(done);
}

/** A website with nothing on it yet. */
function BlankSite({
  layout,
  className,
  ...props
}: React.ComponentProps<"div"> & { layout: number }) {
  return (
    <div
      aria-hidden="true"
      className={cn(
        "flex flex-col gap-3 rounded-xl border border-border bg-card p-4 shadow-overlay",
        className
      )}
      {...props}
    >
      <div className="flex items-center gap-2">
        <span className="mr-auto h-2.5 w-16 rounded-full bg-secondary" />
        <span className="h-2 w-8 rounded-full bg-secondary" />
        <span className="h-2 w-8 rounded-full bg-secondary" />
        <span className="h-2 w-8 rounded-full bg-secondary" />
      </div>
      <div className="grid flex-1 grid-cols-6 grid-rows-4 gap-3">
        {BLANK_LAYOUTS[layout].map((span, i) => (
          <span key={i} className={cn("rounded-md bg-secondary", span)} />
        ))}
      </div>
    </div>
  );
}

/** Blank websites going round while the AI picks, where the middle card will be. */
function ThinkingDeck({ height }: { height: number }) {
  const [step, setStep] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setStep((prev) => prev + 1), 3000);
    return () => clearInterval(timer);
  }, []);
  const doing = THINKING_STEPS[Math.min(step, THINKING_STEPS.length - 1)];

  return (
    <div className="grid h-full gap-4 overflow-clip p-4 lg:grid-cols-3 lg:content-center-safe">
      <div className="px-3 pt-10 lg:col-start-2 lg:pt-3">
        {/* Lower than a card in a low window, so that the text below stays in sight. */}
        <div className="relative" style={{ height: `min(${height}px, 91dvh - 17rem)` }}>
          {BLANK_LAYOUTS.map((_, i) => (
            <BlankSite
              key={i}
              layout={i}
              className="nm-shuffle absolute inset-0"
              style={
                {
                  "--i": i,
                  zIndex: 3 - i,
                  transform: `translateY(${i * -1.5}rem) scale(${1 - i * 0.06})`,
                } as React.CSSProperties
              }
            />
          ))}
        </div>
        <div className="h-36 space-y-1 pt-6 text-center">
          <p
            key={doing}
            className="nm-arrive text-sm font-medium text-foreground"
            style={{ "--from-y": "0.5rem" } as React.CSSProperties}
          >
            {doing}
          </p>
          <p className="text-xs text-muted-foreground">
            {step < THINKING_STEPS.length ? "Thường mất khoảng 10 giây" : "Có thể mất tới 30 giây"}
          </p>
        </div>
      </div>
    </div>
  );
}

/** The AI picks website templates for a shop being opened; the seller looks around and takes one. */
export function SiteSuggestDialog({
  shopName,
  description,
  style,
  onChoose,
  onClose,
}: SiteSuggestDialogProps) {
  const [open, setOpen] = useState(true);
  const [rounds, setRounds] = useState<SiteSuggestion[][]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [frontSheet, setFrontSheet] = useState(0);
  const [preview, setPreview] = useState<{ index: number; height: number } | null>(null);
  const [landing, setLanding] = useState<{ index: number; height: number } | null>(null);
  const [cardDevice] = useState<DevicePreviewWidth>(deviceInHand);
  const [device, setDevice] = useState<DevicePreviewWidth>(cardDevice);
  const cardHeight = cardDevice === "390" ? 256 : 360;
  const stage = useRef<HTMLDivElement>(null);
  const frames = useRef<(HTMLDivElement | null)[]>([]);
  const seenIds = useRef<string[]>([]);

  const sites = rounds.at(-1) ?? [];
  const previewed = preview ? sites[preview.index] : undefined;

  const suggest = async () => {
    setLoading(true);
    setError(null);
    try {
      const { suggestions } = await api<{ suggestions: SiteSuggestion[] }>(
        "/api/shops/suggest-site-templates",
        {
          method: "POST",
          // The server gives up after 45 seconds, so a longer silence is a dead connection.
          signal: AbortSignal.timeout(60_000),
          body: {
            shop_name: shopName,
            description,
            style,
            seen_template_ids: seenIds.current.slice(-20),
          },
        }
      );
      if (suggestions.length > 0) {
        const ids = suggestions.map((site) => site.template_id);
        // A template that comes back means that every one was shown, and a new turn starts.
        const newTurn = ids.some((id) => seenIds.current.includes(id));
        seenIds.current = newTurn ? ids : [...seenIds.current, ...ids];
        setRounds((prev) => [...prev, suggestions]);
        // The cards are dealt from the deck as it lies now. The sheet on top may be on its way out.
        const deck = [...(stage.current?.querySelectorAll(".nm-shuffle") ?? [])].map((sheet) => {
          const { opacity, zIndex } = getComputedStyle(sheet);
          return Number(opacity) >= 0.5 ? Number(zIndex) : 0;
        });
        setFrontSheet(deck.indexOf(Math.max(...deck)));
      } else {
        setError(
          "AI chưa chọn được mẫu phù hợp. Vui lòng thử lại, hoặc đóng hộp thoại để bổ sung mô tả và phong cách."
        );
      }
    } catch (err) {
      setError(getErrorMessage(err, "Không thể lấy gợi ý AI. Vui lòng thử lại."));
    }
    setLoading(false);
  };

  // Without these entries, Back leaves the page and the form is lost.
  const addBackStep = (step: number) => {
    if ((window.history.state?.siteDialog ?? 0) < step) {
      window.history.pushState({ siteDialog: step }, "");
    }
  };

  useEffect(() => {
    // Deferred, so that the double mount of StrictMode in development asks the AI only once.
    const timer = setTimeout(() => {
      addBackStep(1);
      void suggest();
    });
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- asks for what the form said on opening
  }, []);

  const fitPreview = useCallback(() => {
    setPreview((prev) => prev && { ...prev, height: roomIn(stage.current) });
  }, []);

  useEffect(() => {
    window.addEventListener("resize", fitPreview);
    return () => window.removeEventListener("resize", fitPreview);
  }, [fitPreview]);

  const openPreview = (index: number) => {
    const site = frames.current[index];
    if (preview || !site || !stage.current) return;
    addBackStep(2);
    const width = stage.current.clientWidth - 2 * STAGE_MARGIN;
    zoom(
      site,
      (seen) => {
        setDevice(cardDevice);
        setPreview({ index, height: Math.max(roomIn(stage.current), seen * width) });
      },
      () => roomIn(stage.current),
      fitPreview
    );
  };

  const closePreview = () => {
    const site = preview && frames.current[preview.index];
    if (!site) return;
    const { index } = preview;
    const width = site.parentElement?.clientWidth ?? 0;
    zoom(
      site,
      (seen) => {
        setPreview(null);
        setLanding({ index, height: Math.max(cardHeight, seen * width) });
      },
      () => cardHeight,
      () => setLanding(null)
    );
    site.closest("li")?.querySelector("button")?.focus({ preventScroll: true });
  };

  useEffect(() => {
    const onBack = () => {
      if (window.history.state?.siteDialog === 2) return; // That was Forward.
      if (preview) closePreview();
      else setOpen(false);
    };
    window.addEventListener("popstate", onBack);
    return () => window.removeEventListener("popstate", onBack);
  });

  const choose = (site: SiteSuggestion) => {
    onChoose(site);
    setOpen(false);
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent
        showCloseButton={false}
        className="flex h-11/12 max-h-220 w-11/12 flex-col gap-0 overflow-x-hidden overflow-y-auto p-0 sm:max-w-7xl"
        onEscapeKeyDown={(event) => {
          if (!preview) return;
          event.preventDefault();
          closePreview();
        }}
        onCloseAutoFocus={() => {
          if (open) return;
          // Or the next Back presses would seem to do nothing.
          const steps = window.history.state?.siteDialog ?? 0;
          if (steps > 0) window.history.go(-steps);
          onClose();
        }}
      >
        <DialogHeader className="flex flex-row items-start gap-3 border-b border-border px-4 py-3 text-left sm:px-5">
          {previewed ? (
            <Button
              type="button"
              variant="outline"
              size="icon-lg"
              autoFocus
              aria-label="Quay lại các gợi ý"
              onClick={closePreview}
            >
              <ArrowLeft className="size-4" aria-hidden="true" />
            </Button>
          ) : null}
          <div className="min-w-0 flex-1 space-y-1">
            <DialogTitle className="text-base leading-6 font-semibold text-foreground">
              {previewed ? `Mẫu ${previewed.template_name}` : "Gợi ý website bằng AI"}
            </DialogTitle>
            {/* As high with a reason as without one, or the cards would jump. */}
            <DialogDescription className="line-clamp-2 text-sm max-sm:min-h-10 sm:line-clamp-1">
              {previewed
                ? previewed.reason
                : "AI chọn mẫu và viết lời giới thiệu theo mô tả cửa hàng."}
            </DialogDescription>
          </div>
          <DialogClose asChild>
            <Button type="button" variant="outline" size="icon-lg" aria-label="Đóng gợi ý website">
              <X className="size-4" aria-hidden="true" />
            </Button>
          </DialogClose>
        </DialogHeader>

        <div ref={stage} className="relative isolate min-h-40 flex-1 overflow-clip bg-muted/60">
          <p role="status" className="sr-only">
            {loading
              ? "AI đang chọn mẫu website"
              : sites.length > 0
                ? `Có ${sites.length} gợi ý website`
                : ""}
          </p>
          {loading ? (
            <ThinkingDeck height={cardHeight} />
          ) : (
            <div className="h-full overflow-y-auto p-4">
              {sites.length === 0 ? (
                <ErrorState
                  title="Chưa có gợi ý"
                  description={error ?? ""}
                  onRetry={() => void suggest()}
                />
              ) : (
                <ul
                  key={rounds.length}
                  className="nm-deal grid min-h-full auto-rows-fr grid-cols-1 gap-4 lg:auto-rows-auto lg:grid-cols-3 lg:content-center"
                >
                  {sites.map((site, index) => {
                    const shown = preview?.index === index;
                    const landed = landing?.index !== index;
                    return (
                      <li
                        key={site.template_id}
                        // The mouse can use the whole card; "Xem trước" is the same for the keyboard.
                        onClick={() => openPreview(index)}
                        className="flex cursor-pointer flex-col rounded-xl bg-card p-3 text-card-foreground shadow-card"
                        style={
                          {
                            "--i": index,
                            // The middle of its site (after p-3), as for the sheets of the deck.
                            transformOrigin: `50% ${12 + cardHeight / 2}px`,
                          } as React.CSSProperties
                        }
                      >
                        {/* Not positioned: a site being previewed is laid out on the whole stage. */}
                        <div
                          className="grid grid-cols-1 *:col-start-1 *:row-start-1"
                          style={{ height: cardHeight }}
                        >
                          <div
                            ref={(el) => {
                              frames.current[index] = el;
                            }}
                            inert={!shown}
                            className={cn(
                              shown ? "absolute inset-x-4 top-4" : "relative min-w-0",
                              (shown || !landed) && "z-10"
                            )}
                          >
                            <SitePreviewFrame
                              device={shown ? device : cardDevice}
                              title={`Trang chủ theo mẫu ${site.template_name}`}
                              viewportHeight={
                                (shown ? preview.height : landed ? cardHeight : landing.height) - 2
                              }
                              resetScrollKey={shown ? device : "card"}
                              onEscape={closePreview}
                            >
                              <SiteHome shopName={shopName} config={site.config} />
                            </SitePreviewFrame>
                          </div>
                          {/* Covers the site until it is drawn, however long that takes. */}
                          <BlankSite
                            layout={(frontSheet + 5 - index) % 3}
                            className="pointer-events-none relative transition-opacity delay-200 duration-400 ease-out in-[li:has([data-preview-ready])]:opacity-0"
                          />
                        </div>
                        <div
                          inert={preview !== null}
                          className="nm-arrive flex flex-1 flex-col pt-3"
                          style={
                            {
                              "--delay": `${300 + index * 70}ms`,
                              "--from-y": "0.5rem",
                            } as React.CSSProperties
                          }
                        >
                          <h3 className="text-base font-semibold">{site.template_name}</h3>
                          <p className="mt-1 text-sm wrap-anywhere text-muted-foreground">
                            {site.reason}
                          </p>
                          <div className="mt-auto flex flex-wrap gap-2 pt-3">
                            <Button
                              type="button"
                              variant="outline"
                              className="h-10 flex-1 px-2"
                              aria-label={`Xem trước mẫu ${site.template_name}`}
                              onClick={(event) => {
                                event.stopPropagation();
                                openPreview(index);
                              }}
                            >
                              Xem trước
                            </Button>
                            <Button
                              type="button"
                              className="h-10 flex-1 px-2"
                              aria-label={`Dùng mẫu này: ${site.template_name}`}
                              onClick={(event) => {
                                event.stopPropagation();
                                choose(site);
                              }}
                            >
                              Dùng mẫu này
                            </Button>
                          </div>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          )}
          <div
            aria-hidden="true"
            className={cn(
              "absolute inset-0 z-5 bg-muted transition-opacity duration-300",
              !preview && "pointer-events-none opacity-0"
            )}
          />
        </div>

        {/* Over the last pixel row of the stage, where cards would show from behind a preview. */}
        <div className="relative -mt-px flex flex-col gap-3 border-t border-border bg-background px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:px-5">
          {error && sites.length > 0 ? (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          ) : (
            <p className="text-xs text-muted-foreground">
              Lời giới thiệu do AI viết, ảnh và các phần khác là nội dung mẫu. Sửa lại cho đúng
              trước khi xuất bản.
            </p>
          )}
          {previewed ? (
            <div key="preview" className="flex items-center gap-2">
              <div role="group" aria-label="Khổ xem trước" className="flex gap-1">
                {(
                  [
                    ["1440", "Xem trên máy tính", Monitor],
                    ["390", "Xem trên điện thoại", Smartphone],
                  ] as const
                ).map(([value, label, Icon]) => (
                  <Button
                    key={value}
                    type="button"
                    size="icon-lg"
                    variant={device === value ? "secondary" : "ghost"}
                    aria-pressed={device === value}
                    aria-label={label}
                    onClick={() => setDevice(value)}
                  >
                    <Icon className="size-4" aria-hidden="true" />
                  </Button>
                ))}
              </div>
              <Button
                type="button"
                className="h-10 flex-1 sm:flex-none"
                onClick={() => choose(previewed)}
              >
                Dùng mẫu này
              </Button>
            </div>
          ) : loading || sites.length > 0 ? (
            <div key="choices" className="flex gap-2">
              {rounds.length > 1 ? (
                <Button
                  type="button"
                  variant="ghost"
                  className="h-10 flex-1 sm:flex-none"
                  disabled={loading}
                  onClick={() => {
                    setError(null);
                    setRounds((prev) => prev.slice(0, -1));
                  }}
                >
                  Gợi ý trước đó
                </Button>
              ) : null}
              <Button
                type="button"
                variant="outline"
                className="h-10 flex-1 sm:flex-none"
                disabled={loading}
                onClick={() => void suggest()}
              >
                <Sparkles className="size-4" aria-hidden="true" />
                Gợi ý khác
              </Button>
            </div>
          ) : null}
        </div>
      </DialogContent>
    </Dialog>
  );
}
