"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Mail, Search, SearchX, X } from "lucide-react";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  PLATFORM_SUPPORT_EMAIL,
  PLATFORM_SUPPORT_MAILTO,
} from "@/features/platform/platformConfig";
import {
  PLATFORM_CONTAINER,
  PLATFORM_LEAD,
  PLATFORM_PAGE_H1,
} from "@/features/platform/platformStyles";
import { normalizeLegacyHash } from "@/lib/legacyPaths";

type HelpTopic = "all" | "mo-gian-hang" | "giao-dien" | "thanh-toan" | "mua-hang" | "bao-mat";

interface HelpFaq {
  id: string;
  anchor?: string;
  topic: Exclude<HelpTopic, "all">;
  question: string;
  answer: string;
}

const TABS: ReadonlyArray<{ id: HelpTopic; label: string }> = [
  { id: "all", label: "Tất cả" },
  { id: "mo-gian-hang", label: "Mở cửa hàng" },
  { id: "giao-dien", label: "Giao diện" },
  { id: "thanh-toan", label: "Thanh toán" },
  { id: "mua-hang", label: "Mua hàng" },
  { id: "bao-mat", label: "Bảo mật" },
];

const HELP_FAQS: readonly HelpFaq[] = [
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
      "Mọi đơn hàng được ghi nhận tập trung trong Kênh Người Bán theo đơn vị VND và đối soát minh bạch trên sổ cái. Giao dịch VietQR tự động cập nhật trạng thái xác nhận.",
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
      "Chọn thương hiệu trong Danh sách cửa hàng trên trang chủ để mở trực tiếp website cửa hàng đó. Mọi danh mục, giỏ hàng và thanh toán nằm trên website của cửa hàng.",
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

function foldVi(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[đĐ]/g, "d")
    .toLowerCase()
    .trim();
}

export default function PlatformHelpPage() {
  const [query, setQuery] = useState("");
  const [activeTab, setActiveTab] = useState<HelpTopic>("all");
  const [openId, setOpenId] = useState<string>("");

  useEffect(() => {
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
          document
            .getElementById(matched.anchor || matched.id)
            ?.scrollIntoView({ behavior: "smooth", block: "start" });
        });
      }
    };
    openTargetFromHash();
    window.addEventListener("hashchange", openTargetFromHash);
    return () => window.removeEventListener("hashchange", openTargetFromHash);
  }, []);

  const filtered = useMemo(() => {
    const q = foldVi(query);
    return HELP_FAQS.filter((item) => {
      if (activeTab !== "all" && item.topic !== activeTab) return false;
      if (!q) return true;
      return foldVi(`${item.question} ${item.answer}`).includes(q);
    });
  }, [query, activeTab]);

  return (
    <div className="w-full overflow-x-clip bg-background text-foreground">
      {/* Main FAQ band */}
      <section className="py-12 md:py-16" aria-labelledby="help-heading">
        <div className={PLATFORM_CONTAINER}>
          <div className="grid grid-cols-1 items-start gap-10 lg:grid-cols-12 lg:gap-12">
            {/* Sticky Left Column: Title, lead, search & topic filter buttons */}
            <div className="flex min-w-0 flex-col gap-6 lg:sticky lg:top-24 lg:col-span-4">
              <div className="flex flex-col gap-2">
                <h1 id="help-heading" className={PLATFORM_PAGE_H1}>
                  Trợ giúp
                </h1>
                <p className={`${PLATFORM_LEAD} max-w-prose text-sm`}>
                  Câu hỏi thường gặp về mở cửa hàng, giao diện, thanh toán COD, VietQR và bảo mật.
                </p>
              </div>

              <div className="relative flex items-center">
                <Search
                  className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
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
                  className="h-10 bg-card pr-10 pl-9 [&::-webkit-search-cancel-button]:appearance-none"
                />
                {query ? (
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    onClick={() => setQuery("")}
                    aria-label="Xóa từ khóa tìm kiếm"
                    className="absolute top-1/2 right-1 -translate-y-1/2"
                  >
                    <X className="size-4" aria-hidden="true" />
                  </Button>
                ) : null}
              </div>

              <div className="flex flex-wrap gap-2" role="group" aria-label="Nhóm câu hỏi">
                {TABS.map((tab) => {
                  const selected = activeTab === tab.id;
                  return (
                    <Button
                      key={tab.id}
                      type="button"
                      size="sm"
                      variant={selected ? "default" : "outline"}
                      aria-pressed={selected}
                      onClick={() => setActiveTab(tab.id)}
                    >
                      {tab.label}
                    </Button>
                  );
                })}
              </div>
            </div>

            {/* Right Column: Accordion FAQ */}
            <section aria-label="Danh sách câu hỏi" className="min-w-0 lg:col-span-8">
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
                      <p className="max-w-md text-sm text-muted-foreground">
                        Thử tìm với từ khóa khác hoặc xem lại toàn bộ danh sách câu hỏi.
                      </p>
                    </div>
                    <div className="pt-2">
                      <Button
                        type="button"
                        onClick={() => {
                          setQuery("");
                          setActiveTab("all");
                        }}
                      >
                        Xem tất cả
                      </Button>
                    </div>
                  </CardContent>
                </Card>
              ) : (
                <Card className="border border-border py-1">
                  <CardContent className="py-1">
                    <Accordion
                      type="single"
                      collapsible
                      value={openId}
                      onValueChange={setOpenId}
                      className="w-full"
                    >
                      {filtered.map((item) => (
                        <AccordionItem
                          key={item.id}
                          value={item.id}
                          id={item.anchor}
                          className="scroll-mt-24 border-b border-border last:border-b-0"
                        >
                          <AccordionTrigger className="min-h-14 py-4 text-left text-base font-medium text-foreground hover:text-brand hover:no-underline">
                            {item.question}
                          </AccordionTrigger>
                          <AccordionContent className="max-w-prose pb-5 text-sm leading-relaxed text-muted-foreground">
                            {item.answer}
                          </AccordionContent>
                        </AccordionItem>
                      ))}
                    </Accordion>
                  </CardContent>
                </Card>
              )}
            </section>
          </div>
        </div>
      </section>

      {/* Closing support band */}
      <section
        className="border-t border-border bg-muted py-12 md:py-16"
        aria-label="Liên hệ hỗ trợ"
      >
        <div className={PLATFORM_CONTAINER}>
          <Card className="border border-border">
            <CardContent className="flex flex-wrap items-center justify-between gap-6 py-2">
              <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
                <a
                  href={PLATFORM_SUPPORT_MAILTO}
                  className="inline-flex min-h-10 items-center gap-2 text-base font-medium text-foreground transition-colors hover:text-brand hover:underline"
                >
                  <Mail className="size-4 shrink-0 text-brand" aria-hidden="true" />
                  {PLATFORM_SUPPORT_EMAIL}
                </a>
                <span className="text-sm text-muted-foreground">08:30 – 22:00 hằng ngày</span>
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
