"use client";

import React, { useId, useRef, useState } from "react";
import { Check, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { api, getErrorMessage } from "@/lib/api";
import { SEO_DESCRIPTION_LENGTH } from "@/lib/site/seo";
import {
  parseSeoKeywords,
  readSuggestSeoInput,
  suggestSeoInputError,
  type SeoSuggestion,
} from "./seoHelpers";
import { MAX_SEO_META_TITLE_RUNES } from "./siteEditorUtils";

export interface SeoSuggestPanelProps {
  shopName: string;
  /** Leave out for the home page. */
  pageTitle?: string;
  /** What the page says, for the AI to write from. */
  summary: string;
  productNames?: string[];
  disabled?: boolean;
  /** Fills the form; the seller still has to save. */
  onApply: (suggestion: SeoSuggestion) => void;
}

export function SeoSuggestPanel({
  shopName,
  pageTitle,
  summary,
  productNames,
  disabled = false,
  onApply,
}: SeoSuggestPanelProps) {
  const keywordsId = useId();
  const [keywords, setKeywords] = useState("");
  const [suggestions, setSuggestions] = useState<SeoSuggestion[] | null>(null);
  const [appliedTitle, setAppliedTitle] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const seenTitles = useRef<string[]>([]);

  const handleSuggest = async () => {
    if (loading || disabled) return;
    const input = readSuggestSeoInput({
      shop_name: shopName,
      page_title: pageTitle,
      summary,
      product_names: productNames,
      keywords: parseSeoKeywords(keywords),
    });
    const inputError = suggestSeoInputError(input);
    setError(inputError);
    if (inputError) return;

    setLoading(true);
    try {
      const res = await api<{ suggestions: SeoSuggestion[] }>("/api/seller/assistant/suggest-seo", {
        method: "POST",
        body: { ...input, seen_titles: seenTitles.current.slice(-12) },
      });
      seenTitles.current.push(...res.suggestions.map((item) => item.title));
      setSuggestions(res.suggestions);
      setAppliedTitle(null);
    } catch (err) {
      setError(getErrorMessage(err, "Không thể lấy gợi ý AI. Vui lòng thử lại."));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="@container space-y-3 rounded-lg border border-border bg-muted/40 p-3">
      <p className="inline-flex items-center gap-1.5 text-xs font-semibold text-foreground">
        <Sparkles className="size-3.5 text-brand" aria-hidden="true" />
        <span>Gợi ý tiêu đề và mô tả bằng AI</span>
      </p>

      <Field className="gap-1.5" data-invalid={Boolean(error) || undefined}>
        <FieldLabel htmlFor={keywordsId} className="text-xs font-medium">
          Từ khóa khách hàng hay tìm (không bắt buộc)
        </FieldLabel>
        <div className="flex flex-col gap-2 @md:flex-row">
          <Input
            id={keywordsId}
            type="text"
            value={keywords}
            maxLength={320}
            disabled={disabled}
            onChange={(e) => setKeywords(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
              e.preventDefault();
              void handleSuggest();
            }}
            placeholder="Ví dụ: áo thun cotton, áo thun nam trơn"
            className="bg-card"
          />
          <Button
            type="button"
            variant="outline"
            disabled={disabled || loading}
            onClick={() => void handleSuggest()}
            className="shrink-0"
          >
            <Sparkles className="size-3.5" aria-hidden="true" />
            <span>{loading ? "Đang viết..." : suggestions ? "Đề xuất khác" : "Viết gợi ý"}</span>
          </Button>
        </div>
        <FieldDescription className="text-xs">
          Tối đa 5 từ khóa, cách nhau bằng dấu phẩy.
        </FieldDescription>
        {error ? <FieldError className="text-xs">{error}</FieldError> : null}
      </Field>

      <div role="status" className="space-y-2">
        {suggestions?.length === 0 ? (
          <p className="text-xs text-muted-foreground">
            AI chưa viết được gợi ý phù hợp. Thêm từ khóa rồi thử lại.
          </p>
        ) : null}
        {suggestions && suggestions.length > 0 ? (
          <>
            <ul className="space-y-2">
              {suggestions.map((item) => {
                const applied = item.title === appliedTitle;
                return (
                  <li
                    key={item.title}
                    className="space-y-1.5 rounded-lg border border-border bg-card p-3"
                  >
                    <p className="text-sm font-medium text-brand">{item.title}</p>
                    <p className="text-sm text-muted-foreground">{item.description}</p>
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                      <span className="text-xs text-muted-foreground tabular-nums">
                        Tiêu đề {Array.from(item.title).length}/{MAX_SEO_META_TITLE_RUNES}, mô tả{" "}
                        {Array.from(item.description).length}/{SEO_DESCRIPTION_LENGTH} ký tự
                      </span>
                      <Button
                        type="button"
                        size="xs"
                        variant={applied ? "ghost" : "default"}
                        disabled={disabled || applied}
                        onClick={() => {
                          onApply(item);
                          setAppliedTitle(item.title);
                        }}
                      >
                        {applied ? <Check className="size-3.5" aria-hidden="true" /> : null}
                        <span>{applied ? "Đã điền" : "Dùng bản này"}</span>
                      </Button>
                    </div>
                  </li>
                );
              })}
            </ul>
            <p className="text-xs text-muted-foreground">
              AI có thể viết sai. Kiểm tra lại trước khi lưu.
            </p>
          </>
        ) : null}
      </div>
    </div>
  );
}
