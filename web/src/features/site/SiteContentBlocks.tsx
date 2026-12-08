import React from "react";
import Link from "next/link";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import type { GatewaySitePageBlock } from "@/lib/gateway-types";
import { cn } from "@/lib/utils";
import { archetypeTitleTone, containerWidthClass, SITE_PX } from "./shell/siteStyleVars";
import type { SiteTemplateConfig } from "./templateTypes";
import { sanitizeSafeImageUrl } from "./templateValidator";

export interface SiteContentBlocksProps {
  title: string;
  blocks: GatewaySitePageBlock[];
  templateConfig: SiteTemplateConfig;
  publishedAt?: string;
  updatedAt?: string;
  headerExtra?: React.ReactNode;
}

const ASPECT_RATIO_CLASS: Record<string, string> = {
  "16:9": "aspect-video object-cover",
  "4:3": "aspect-[4/3] object-cover",
  "3:4": "aspect-[3/4] object-cover",
  "1:1": "aspect-square object-cover",
};

function formatDateVi(raw: string | undefined): string {
  if (!raw) return "";
  const ms = Date.parse(raw);
  if (!Number.isFinite(ms)) return "";
  return new Intl.DateTimeFormat("vi-VN", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  }).format(new Date(ms));
}

function splitParagraphs(raw: string): string[] {
  return raw
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);
}

/**
 * Pure RSC renderer for structured, ADR-0001-safe storefront content blocks (`site_pages`).
 * Plain React text nodes only (zero raw HTML injection). Adapts automatically to all 8 templates
 * (light & dark themes) using `--ui-*` tokens and direct per-file imports.
 */
export function SiteContentBlocks({
  title,
  blocks,
  templateConfig,
  publishedAt,
  updatedAt,
  headerExtra,
}: SiteContentBlocksProps) {
  const containerCls = containerWidthClass(templateConfig.layout.container_width);
  const titleTone = archetypeTitleTone(templateConfig.layout.archetype);
  const displayDate = formatDateVi(updatedAt || publishedAt);

  return (
    <article className={cn("w-full py-[clamp(32px,4.5vw,64px)]", SITE_PX)}>
      <div className={containerCls}>
        <div className="mx-auto max-w-[760px]">
          <nav
            aria-label="Đường dẫn trang"
            className="mb-4 flex flex-wrap items-center gap-2 text-[13px] text-muted-foreground"
          >
            <Link href="/" className="transition-colors hover:text-brand">
              Trang chủ
            </Link>
            <span aria-hidden="true">/</span>
            <span className="truncate text-foreground">{title}</span>
          </nav>

          <header className="border-b border-border pb-6">
            <h1
              className={cn(
                "text-[clamp(28px,4vw,46px)] leading-[1.12] text-foreground",
                titleTone
              )}
            >
              {title}
            </h1>
            {displayDate ? (
              <p className="mt-2.5 text-[13px] text-muted-foreground tabular-nums">
                Cập nhật ngày {displayDate}
              </p>
            ) : null}
            {headerExtra}
          </header>

          {blocks.length === 0 ? (
            <div className="mt-8 rounded-lg border border-border bg-card p-6 text-[15px] text-muted-foreground">
              Nội dung trang đang được cửa hàng cập nhật.
            </div>
          ) : (
            <div className="mt-8 flex flex-col gap-6">
              {blocks.map((block, index) => {
                const key = block.id || `block-${block.type}-${index}`;

                switch (block.type) {
                  case "heading": {
                    const text = block.props.text.trim();
                    if (!text) return null;
                    if (block.props.level === "h3") {
                      return (
                        <h3
                          key={key}
                          className="pt-1 text-[clamp(18px,2vw,22px)] leading-[1.3] font-semibold text-foreground"
                        >
                          {text}
                        </h3>
                      );
                    }
                    return (
                      <h2
                        key={key}
                        className={cn(
                          "pt-2 text-[clamp(22px,2.5vw,30px)] leading-[1.2] text-foreground",
                          titleTone
                        )}
                      >
                        {text}
                      </h2>
                    );
                  }

                  case "paragraph": {
                    const paragraphs = splitParagraphs(block.props.text);
                    if (paragraphs.length === 0) return null;
                    return (
                      <div key={key} className="flex flex-col gap-3.5">
                        {paragraphs.map((para, pIdx) => (
                          <p
                            key={`${key}-p-${pIdx}`}
                            className="text-[15.5px] leading-[1.72] whitespace-pre-line text-foreground"
                          >
                            {para}
                          </p>
                        ))}
                      </div>
                    );
                  }

                  case "list": {
                    const items = block.props.items
                      .map((it) => it.trim())
                      .filter((it) => it.length > 0);
                    if (items.length === 0) return null;
                    if (block.props.style === "ordered") {
                      return (
                        <ol
                          key={key}
                          className="list-decimal space-y-2 pl-6 text-[15.5px] leading-[1.68] text-foreground"
                        >
                          {items.map((item, iIdx) => (
                            <li key={`${key}-li-${iIdx}`} className="pl-1">
                              {item}
                            </li>
                          ))}
                        </ol>
                      );
                    }
                    return (
                      <ul
                        key={key}
                        className="list-disc space-y-2 pl-6 text-[15.5px] leading-[1.68] text-foreground"
                      >
                        {items.map((item, iIdx) => (
                          <li key={`${key}-li-${iIdx}`} className="pl-1">
                            {item}
                          </li>
                        ))}
                      </ul>
                    );
                  }

                  case "image": {
                    const safeSrc = sanitizeSafeImageUrl(block.props.image_url);
                    if (!safeSrc) return null;
                    const aspectCls = ASPECT_RATIO_CLASS[block.props.aspect] ?? "h-auto";
                    const altText = block.props.alt.trim() || title;
                    const captionText = block.props.caption.trim();
                    return (
                      <figure
                        key={key}
                        className="overflow-hidden rounded-lg border border-border bg-card"
                      >
                        <img
                          src={safeSrc}
                          alt={altText}
                          loading="lazy"
                          className={cn("block w-full", aspectCls)}
                        />
                        {captionText ? (
                          <figcaption className="border-t border-border px-4 py-2.5 text-[13px] leading-[1.5] text-muted-foreground">
                            {captionText}
                          </figcaption>
                        ) : null}
                      </figure>
                    );
                  }

                  case "faq": {
                    const validItems = block.props.items.filter(
                      (item) => item.question.trim().length > 0 && item.answer.trim().length > 0
                    );
                    if (validItems.length === 0) return null;
                    const faqTitle = block.props.title.trim();
                    return (
                      <section key={key} className="space-y-3 pt-2">
                        {faqTitle ? (
                          <h2
                            className={cn(
                              "text-[clamp(20px,2.3vw,26px)] leading-[1.22] text-foreground",
                              titleTone
                            )}
                          >
                            {faqTitle}
                          </h2>
                        ) : null}
                        <Accordion type="multiple" className="flex flex-col gap-2">
                          {validItems.map((item, qIdx) => (
                            <AccordionItem
                              key={`${key}-faq-${qIdx}`}
                              value={`${key}-item-${qIdx}`}
                              className="rounded-lg border border-border bg-card px-5 text-card-foreground last:border-b sm:px-6"
                            >
                              <AccordionTrigger className="min-h-[52px] py-3.5 text-left text-[15.5px] font-semibold text-foreground hover:no-underline">
                                {item.question.trim()}
                              </AccordionTrigger>
                              <AccordionContent className="pb-4 text-[15px] leading-[1.68] whitespace-pre-line text-muted-foreground">
                                {item.answer.trim()}
                              </AccordionContent>
                            </AccordionItem>
                          ))}
                        </Accordion>
                      </section>
                    );
                  }

                  default:
                    return null;
                }
              })}
            </div>
          )}

          <footer className="mt-10 flex flex-wrap items-center gap-3 border-t border-border pt-6">
            <Link
              href="/products"
              className="inline-flex min-h-10 items-center justify-center rounded-md bg-primary px-5 text-sm font-semibold text-primary-foreground transition-opacity hover:opacity-90"
            >
              Xem sản phẩm
            </Link>
            <Link
              href="/"
              className="inline-flex min-h-10 items-center justify-center rounded-md border border-border bg-card px-5 text-sm font-medium text-foreground transition-colors hover:bg-accent hover:text-accent-foreground"
            >
              Về trang chủ
            </Link>
          </footer>
        </div>
      </div>
    </article>
  );
}
