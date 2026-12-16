"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { Mail, Plus, Search, SearchX, X } from "lucide-react";
import { Accordion as AccordionPrimitive } from "radix-ui";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  PLATFORM_SUPPORT_EMAIL,
  PLATFORM_SUPPORT_MAILTO,
} from "@/features/platform/platformConfig";
import {
  PLATFORM_CONTAINER,
  PLATFORM_HERO_H1,
  PLATFORM_LEAD,
  PLATFORM_SECTION_H2,
} from "@/features/platform/platformStyles";
import {
  filterHelpFaqs,
  type HelpFaqItem,
  type HelpTopic,
} from "@/features/platform/PublicHelpFilter";
import { normalizeLegacyHash } from "@/lib/legacyPaths";
import { cn } from "@/lib/utils";

const TABS: ReadonlyArray<{ id: HelpTopic; label: string }> = [
  { id: "all", label: "Tất cả" },
  { id: "mo-gian-hang", label: "Mở cửa hàng" },
  { id: "giao-dien", label: "Giao diện" },
  { id: "thanh-toan", label: "Thanh toán" },
  { id: "mua-hang", label: "Mua hàng" },
  { id: "bao-mat", label: "Bảo mật" },
];

const HELP_FAQS: readonly HelpFaqItem[] = [
  {
    id: "seller-open",
    topic: "mo-gian-hang",
    question: "Làm thế nào để mở cửa hàng riêng trên NexusMart?",
    answer:
      "Đăng ký và xác thực email qua mã OTP 6 chữ số trên trang chủ nền tảng. Khi hồ sơ cửa hàng được duyệt, bạn vào Kênh Người Bán để chọn tên miền phụ, đăng bán sản phẩm và xuất bản website.",
  },
  {
    id: "seller-subdomain",
    topic: "mo-gian-hang",
    question: "Quy tắc đặt tên miền phụ cho cửa hàng là gì?",
    answer:
      "Dùng chữ cái thường không dấu, chữ số và dấu gạch nối, tối thiểu 3 ký tự và không trùng tên hệ thống giữ riêng.",
  },
  {
    id: "seller-theme",
    topic: "giao-dien",
    question: "Có thể xem trước giao diện trước khi xuất bản không?",
    answer:
      "Có. Mọi thay đổi về màu sắc, ảnh bìa và các khối trang chủ đều lưu thành bản nháp để bạn xem trước toàn bộ trang trước khi công khai.",
  },
  {
    id: "seller-rollback",
    topic: "giao-dien",
    question: "Làm sao quay lại giao diện cũ sau khi đã xuất bản?",
    answer:
      "Hệ thống lưu lịch sử các phiên bản đã xuất bản của từng cửa hàng. Bạn có thể chọn bản trước đó trong Kênh Người Bán để khôi phục ngay.",
  },
  {
    id: "seller-settlement",
    anchor: "payment-reconciliation",
    topic: "thanh-toan",
    question: "Doanh thu COD và VietQR được đối soát như thế nào?",
    answer:
      "Mọi đơn hàng được ghi nhận tập trung trong Kênh Người Bán và đối soát trên sổ cái. Giao dịch VietQR tự động cập nhật trạng thái xác nhận.",
  },
  {
    id: "buyer-payment",
    topic: "thanh-toan",
    question: "Các cửa hàng hỗ trợ những hình thức thanh toán nào?",
    answer:
      "Mỗi cửa hàng xuất bản trên NexusMart hỗ trợ thanh toán tiền mặt khi nhận hàng (COD) và chuyển khoản quét mã VietQR.",
  },
  {
    id: "buyer-where",
    topic: "mua-hang",
    question: "Tôi muốn tìm sản phẩm và đặt mua thì vào đâu?",
    answer:
      "Chọn thương hiệu trong danh sách cửa hàng trên trang chủ để mở trực tiếp website cửa hàng đó. Mọi danh mục, giỏ hàng và thanh toán nằm trên website của cửa hàng.",
  },
  {
    id: "buyer-orders",
    topic: "mua-hang",
    question: "Vì sao đơn hàng ở cửa hàng A không hiện ở cửa hàng B?",
    answer:
      "Mỗi cửa hàng vận hành độc lập trên tên miền riêng. Giỏ hàng và lịch sử đơn hàng chỉ hiển thị giao dịch thuộc đúng cửa hàng bạn đang truy cập.",
  },
  {
    id: "buyer-account",
    anchor: "security",
    topic: "bao-mat",
    question: "Vì sao cần đăng nhập riêng khi chuyển sang cửa hàng khác?",
    answer:
      "Phiên đăng nhập được gắn cô lập theo từng tên miền phụ để bảo vệ quyền riêng tư và chống lẫn phiên. Bạn vẫn dùng cùng một email và mật khẩu.",
  },
  {
    id: "seller-suspend",
    topic: "bao-mat",
    question: "Cửa hàng ở trạng thái nháp hoặc tạm khóa sẽ hiển thị ra sao?",
    answer:
      "Khi chưa xuất bản hoặc bị tạm khóa, tên miền phụ sẽ tạm ngừng mua hàng và cửa hàng tự động ẩn khỏi danh sách cửa hàng công khai.",
  },
];

export default function PlatformHelpPage() {
  const [query, setQuery] = useState("");
  const [activeTab, setActiveTab] = useState<HelpTopic>("all");
  const [openId, setOpenId] = useState<string>("");
  const [indicator, setIndicator] = useState<{ left: number; top: number; width: number } | null>(
    null
  );

  const tabListRef = useRef<HTMLDivElement | null>(null);
  const tabButtonRefs = useRef<Partial<Record<HelpTopic, HTMLButtonElement | null>>>({});

  const updateIndicator = useCallback(() => {
    const activeButton = tabButtonRefs.current[activeTab];
    if (!activeButton) return;
    setIndicator({
      left: activeButton.offsetLeft,
      top: activeButton.offsetTop + activeButton.offsetHeight - 2,
      width: activeButton.offsetWidth,
    });
  }, [activeTab]);

  useEffect(() => {
    updateIndicator();
  }, [updateIndicator]);

  useEffect(() => {
    const listEl = tabListRef.current;
    if (!listEl || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => updateIndicator());
    ro.observe(listEl);
    return () => ro.disconnect();
  }, [updateIndicator]);

  useEffect(() => {
    const scrollToElement = (el: HTMLElement | null) => {
      if (!el) return;
      const reduced =
        typeof window.matchMedia === "function" &&
        window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      el.scrollIntoView({ behavior: reduced ? "auto" : "smooth", block: "start" });
    };

    const openTargetFromHash = () => {
      const rawHash = window.location.hash.replace(/^#/, "");
      if (!rawHash) return;
      const hash = normalizeLegacyHash(rawHash);
      const matched = HELP_FAQS.find((item) => item.anchor === hash || item.id === hash);
      if (matched) {
        setActiveTab("all");
        setQuery("");
        setOpenId(matched.id);
        window.requestAnimationFrame(() => {
          scrollToElement(document.getElementById(matched.anchor || matched.id));
        });
        return;
      }

      const matchedTopic = TABS.find((tab) => tab.id !== "all" && tab.id === hash);
      if (matchedTopic) {
        setActiveTab(matchedTopic.id);
        setQuery("");
        window.requestAnimationFrame(() => {
          scrollToElement(document.getElementById("help-faq-panel"));
        });
      }
    };

    openTargetFromHash();
    window.addEventListener("hashchange", openTargetFromHash);
    return () => window.removeEventListener("hashchange", openTargetFromHash);
  }, []);

  const filtered = useMemo(() => filterHelpFaqs(HELP_FAQS, query, activeTab), [query, activeTab]);
  const activeTabLabel = TABS.find((tab) => tab.id === activeTab)?.label ?? "Tất cả";
  const trimmedQuery = query.trim();

  const handleTabKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>, index: number) => {
    let nextIndex: number | null = null;
    if (event.key === "ArrowRight") {
      nextIndex = (index + 1) % TABS.length;
    } else if (event.key === "ArrowLeft") {
      nextIndex = (index - 1 + TABS.length) % TABS.length;
    } else if (event.key === "Home") {
      nextIndex = 0;
    } else if (event.key === "End") {
      nextIndex = TABS.length - 1;
    }
    if (nextIndex === null) return;
    event.preventDefault();
    const nextTab = TABS[nextIndex];
    setActiveTab(nextTab.id);
    const nextButton = tabButtonRefs.current[nextTab.id];
    if (nextButton) {
      nextButton.focus();
      const reduced =
        typeof window.matchMedia === "function" &&
        window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      nextButton.scrollIntoView({
        behavior: reduced ? "auto" : "smooth",
        block: "nearest",
        inline: "nearest",
      });
    }
  };

  return (
    <div className="w-full overflow-x-clip bg-background text-foreground">
      {/* Band 1: Header + instant client-side FAQ search */}
      <section
        className="border-b border-border bg-muted py-12 md:py-16"
        aria-labelledby="help-heading"
      >
        <div className={PLATFORM_CONTAINER}>
          <div className="flex max-w-2xl flex-col gap-5">
            <div className="flex flex-col gap-3">
              <h1 id="help-heading" className={`${PLATFORM_HERO_H1} lines`}>
                <span className="line">
                  <span data-line="" style={{ ["--i" as string]: 0 }}>
                    Trợ giúp
                  </span>
                </span>
              </h1>
              <p
                className={`${PLATFORM_LEAD} max-w-prose text-sm md:text-base`}
                data-rise=""
                style={{ ["--i" as string]: 1 }}
              >
                Câu hỏi thường gặp về mở cửa hàng, giao diện, thanh toán COD, VietQR và bảo mật.
              </p>
            </div>

            <div className="flex flex-col gap-2.5" data-rise="" style={{ ["--i" as string]: 2 }}>
              <div className="relative flex items-center">
                <Search
                  className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-muted-foreground"
                  aria-hidden="true"
                />
                <label htmlFor="help-search-input" className="sr-only">
                  Tìm câu hỏi trợ giúp
                </label>
                <Input
                  id="help-search-input"
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Tìm câu hỏi: tên miền phụ, VietQR, xuất bản, đối soát..."
                  className="h-12 bg-card pr-12 pl-10 text-sm shadow-card [&::-webkit-search-cancel-button]:appearance-none"
                />
                {query ? (
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    onClick={() => setQuery("")}
                    aria-label="Xóa từ khóa tìm kiếm"
                    className="absolute top-1/2 right-1 size-10 -translate-y-1/2 rounded-full"
                  >
                    <X className="size-4" aria-hidden="true" />
                  </Button>
                ) : null}
              </div>

              <div
                className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground"
                role="status"
                aria-live="polite"
              >
                <p>
                  <span className="font-semibold text-foreground tabular-nums">
                    {filtered.length}
                  </span>{" "}
                  kết quả
                  {trimmedQuery ? ` cho “${trimmedQuery}”` : ""}
                  {activeTab !== "all" ? ` trong mục ${activeTabLabel}` : ""}
                </p>
                {trimmedQuery || activeTab !== "all" ? (
                  <button
                    type="button"
                    onClick={() => {
                      setQuery("");
                      setActiveTab("all");
                    }}
                    className="inline-flex min-h-10 items-center rounded-md px-1 font-medium text-brand underline-offset-4 transition-colors hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    Đặt lại bộ lọc
                  </button>
                ) : null}
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Band 2: Topic chips with sliding indicator + accordion FAQ */}
      <section className="py-10 md:py-14" aria-labelledby="help-faq-section-heading">
        <div className={`${PLATFORM_CONTAINER} flex flex-col gap-8`}>
          <h2 id="help-faq-section-heading" className="sr-only">
            Danh sách câu hỏi thường gặp
          </h2>

          <div
            ref={tabListRef}
            role="tablist"
            aria-label="Nhóm câu hỏi"
            className="relative flex w-full min-w-0 flex-wrap items-center gap-x-1 gap-y-1.5 border-b border-border pb-1.5 sm:pb-0"
          >
            {TABS.map((tab, index) => {
              const selected = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  ref={(el) => {
                    tabButtonRefs.current[tab.id] = el;
                  }}
                  id={`help-tab-${tab.id}`}
                  data-topic={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  aria-controls="help-faq-panel"
                  tabIndex={selected ? 0 : -1}
                  onClick={() => setActiveTab(tab.id)}
                  onKeyDown={(e) => handleTabKeyDown(e, index)}
                  className={cn(
                    "relative inline-flex min-h-11 shrink-0 items-center rounded-md px-3 py-2.5 text-sm whitespace-nowrap transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 motion-reduce:transition-none sm:px-3.5",
                    selected
                      ? "bg-muted font-semibold text-foreground sm:bg-transparent"
                      : "font-medium text-muted-foreground hover:bg-accent hover:text-foreground",
                    selected &&
                      indicator === null &&
                      "after:absolute after:inset-x-2 after:bottom-0 after:h-0.5 after:rounded-full after:bg-brand"
                  )}
                >
                  {tab.label}
                </button>
              );
            })}

            {indicator !== null ? (
              <span
                aria-hidden="true"
                className="pointer-events-none absolute top-0 left-0 h-0.5 rounded-full bg-brand transition-[transform,width] duration-200 ease-out motion-reduce:transition-none"
                style={{
                  width: indicator.width,
                  transform: `translate3d(${indicator.left}px, ${indicator.top}px, 0)`,
                }}
              />
            ) : null}
          </div>

          <div
            id="help-faq-panel"
            role="tabpanel"
            aria-labelledby={`help-tab-${activeTab}`}
            className="min-w-0 max-w-4xl"
          >
            {filtered.length === 0 ? (
              <Card className="border border-border">
                <CardContent className="flex flex-col items-center gap-4 py-12 text-center">
                  <span className="inline-flex size-12 items-center justify-center rounded-full bg-muted text-muted-foreground">
                    <SearchX className="size-5" aria-hidden="true" />
                  </span>
                  <div className="space-y-1.5">
                    <p className="text-base font-semibold text-foreground">
                      Không tìm thấy câu hỏi khớp từ khóa.
                    </p>
                    <p className="max-w-md text-sm leading-relaxed text-muted-foreground">
                      Thử tìm với từ khóa khác, xem toàn bộ danh sách câu hỏi hoặc gửi email tới{" "}
                      <a
                        href={PLATFORM_SUPPORT_MAILTO}
                        className="font-medium text-brand underline-offset-4 hover:underline"
                      >
                        {PLATFORM_SUPPORT_EMAIL}
                      </a>
                      .
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
                    <Button
                      type="button"
                      onClick={() => {
                        setQuery("");
                        setActiveTab("all");
                      }}
                    >
                      Xem tất cả
                    </Button>
                    <Button variant="outline" asChild>
                      <a href={PLATFORM_SUPPORT_MAILTO}>
                        <Mail className="size-4" aria-hidden="true" />
                        Gửi email hỗ trợ
                      </a>
                    </Button>
                  </div>
                </CardContent>
              </Card>
            ) : (
              <Card className="border border-border py-1">
                <CardContent className="py-1">
                  <AccordionPrimitive.Root
                    type="single"
                    collapsible
                    value={openId}
                    onValueChange={setOpenId}
                    className="w-full"
                  >
                    {filtered.map((item) => (
                      <AccordionPrimitive.Item
                        key={item.id}
                        value={item.id}
                        id={item.anchor ?? item.id}
                        className="scroll-mt-24 border-b border-border last:border-b-0"
                      >
                        <AccordionPrimitive.Header asChild>
                          <h3 className="flex">
                            <AccordionPrimitive.Trigger className="group flex min-h-14 flex-1 items-center justify-between gap-4 rounded-md py-4 text-left text-base font-medium text-foreground transition-colors outline-none hover:text-brand focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 motion-reduce:transition-none">
                              <span>{item.question}</span>
                              <span
                                className="inline-flex size-9 shrink-0 items-center justify-center rounded-full border border-border bg-muted text-foreground transition-[background-color,border-color,color] duration-200 group-hover:border-brand/50 group-hover:text-brand group-data-[state=open]:border-brand group-data-[state=open]:bg-brand group-data-[state=open]:text-brand-foreground motion-reduce:transition-none"
                                aria-hidden="true"
                              >
                                <Plus className="size-4 transition-transform duration-200 group-data-[state=open]:rotate-45 motion-reduce:transition-none" />
                              </span>
                            </AccordionPrimitive.Trigger>
                          </h3>
                        </AccordionPrimitive.Header>
                        <AccordionPrimitive.Content className="overflow-hidden text-sm data-[state=closed]:animate-accordion-up data-[state=open]:animate-accordion-down motion-reduce:animate-none">
                          <div className="max-w-prose pt-0 pr-12 pb-5 text-sm leading-relaxed text-muted-foreground">
                            {item.answer}
                          </div>
                        </AccordionPrimitive.Content>
                      </AccordionPrimitive.Item>
                    ))}
                  </AccordionPrimitive.Root>
                </CardContent>
              </Card>
            )}
          </div>
        </div>
      </section>

      {/* Band 3: Closing support card */}
      <section
        className="border-t border-border bg-muted py-12 md:py-16"
        aria-labelledby="help-contact-heading"
      >
        <div className={PLATFORM_CONTAINER}>
          <Card className="border border-border" data-reveal="scale">
            <CardContent className="flex flex-wrap items-center justify-between gap-6 py-3">
              <div className="flex flex-col gap-2">
                <h2 id="help-contact-heading" className={PLATFORM_SECTION_H2}>
                  Cần hỗ trợ thêm?
                </h2>
                <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
                  <a
                    href={PLATFORM_SUPPORT_MAILTO}
                    className="inline-flex min-h-10 items-center gap-2 rounded-md text-base font-medium text-foreground transition-colors hover:text-brand hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
                  >
                    <Mail className="size-4 shrink-0 text-brand" aria-hidden="true" />
                    {PLATFORM_SUPPORT_EMAIL}
                  </a>
                  <span className="text-sm text-muted-foreground">08:30 – 22:00 hằng ngày</span>
                </div>
              </div>

              <Button size="lg" className="w-full sm:w-auto" asChild>
                <Link href="/register?role=seller">Mở cửa hàng</Link>
              </Button>
            </CardContent>
          </Card>
        </div>
      </section>
    </div>
  );
}
