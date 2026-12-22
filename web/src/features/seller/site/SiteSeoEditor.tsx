"use client";

import React from "react";
import { Globe, Image as ImageIcon, Trash2 } from "lucide-react";
import { SingleMediaUploadButton } from "@/components/app";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import type { GatewaySitePage } from "@/lib/gateway-types";
import { buildSiteMetadata, collectText, shownTitle, siteShareImage } from "@/lib/site/seo";
import type { SiteSeoConfig } from "@/lib/site/types";
import type { SiteTemplateConfig } from "@/features/site/templateTypes";
import type { GwSellerProduct } from "@/features/seller/sellerApiTypes";
import { SeoChecklistCard } from "./SeoChecklistCard";
import { SeoSuggestPanel } from "./SeoSuggestPanel";
import { buildSeoChecklist } from "./seoHelpers";
import {
  MAX_SEO_META_DESC_RUNES,
  MAX_SEO_META_TITLE_RUNES,
  checkUnsafeText,
  validateImageUrlStrict,
} from "./siteEditorUtils";

export interface SiteSeoEditorProps {
  config: SiteTemplateConfig;
  shopName: string;
  shopDescription: string;
  hostDisplay: string;
  published: boolean;
  pages: GatewaySitePage[];
  products: GwSellerProduct[];
  onChange: (next: SiteSeoConfig) => void;
  disabled?: boolean;
}

export function SiteSeoEditor({
  config,
  shopName,
  shopDescription,
  hostDisplay,
  published,
  pages,
  products,
  onChange,
  disabled = false,
}: SiteSeoEditorProps) {
  const { seo, theme } = config;
  const brandName = theme.brand_name.trim() || shopName;
  const metaTitle = seo?.meta_title ?? "";
  const metaDescription = seo?.meta_description ?? "";
  const ogImageUrl = seo?.og_image_url ?? "";

  const metaTitleUnsafe = checkUnsafeText(metaTitle);
  const metaDescUnsafe = checkUnsafeText(metaDescription);
  const ogImageError = validateImageUrlStrict(ogImageUrl, false);

  // The same function builds the real page, so the previews cannot drift from it.
  const metadata = buildSiteMetadata({
    config: { ...config, theme: { ...theme, brand_name: brandName } },
    pathname: "/",
  });
  const previewDescription = metadata.description ?? "";
  const previewImage = ogImageError ? "" : siteShareImage(config);
  const shareTitle = metaTitle.trim() || brandName;

  const patchSeo = (patch: Partial<SiteSeoConfig>) => {
    onChange({
      meta_title: metaTitle,
      meta_description: metaDescription,
      og_image_url: ogImageUrl,
      ...patch,
    });
  };

  return (
    <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]">
      <Card>
        <CardHeader>
          <CardTitle>Tối ưu tìm kiếm trang chủ</CardTitle>
          <CardDescription>
            Tùy chỉnh tiêu đề, mô tả và ảnh chia sẻ khi trang chủ website cửa hàng xuất hiện trên
            công cụ tìm kiếm hoặc mạng xã hội.
          </CardDescription>
        </CardHeader>

        <CardContent className="space-y-4">
          <SeoSuggestPanel
            shopName={brandName}
            summary={collectText([
              theme.tagline,
              shopDescription,
              config.sections.filter((section) => section.visible),
            ])}
            productNames={products.map((product) => product.name)}
            disabled={disabled}
            onApply={({ title, description }) =>
              patchSeo({ meta_title: title, meta_description: description })
            }
          />

          <Field className="gap-1.5">
            <div className="flex items-center justify-between gap-2">
              <FieldLabel htmlFor="site-seo-meta-title" className="text-xs font-medium">
                Tiêu đề tìm kiếm
              </FieldLabel>
              <span className="text-xs text-muted-foreground tabular-nums">
                {Array.from(metaTitle).length}/{MAX_SEO_META_TITLE_RUNES}
              </span>
            </div>
            <Input
              id="site-seo-meta-title"
              type="text"
              value={metaTitle}
              maxLength={MAX_SEO_META_TITLE_RUNES}
              disabled={disabled}
              onChange={(e) => patchSeo({ meta_title: e.target.value })}
              placeholder={brandName || "Ví dụ: Gốm Sứ Bát Tràng Chính Hãng"}
              className="bg-card"
            />
            <FieldDescription className="text-xs">
              Nên dài từ 30 đến 60 ký tự, nêu rõ tên thương hiệu và dòng sản phẩm chính.
            </FieldDescription>
            {metaTitleUnsafe ? (
              <FieldError className="text-xs">Nội dung bị chặn vì {metaTitleUnsafe}.</FieldError>
            ) : null}
          </Field>

          <Field className="gap-1.5">
            <div className="flex items-center justify-between gap-2">
              <FieldLabel htmlFor="site-seo-meta-description" className="text-xs font-medium">
                Mô tả tìm kiếm
              </FieldLabel>
              <span className="text-xs text-muted-foreground tabular-nums">
                {Array.from(metaDescription).length}/{MAX_SEO_META_DESC_RUNES}
              </span>
            </div>
            <Textarea
              id="site-seo-meta-description"
              value={metaDescription}
              maxLength={MAX_SEO_META_DESC_RUNES}
              rows={3}
              disabled={disabled}
              onChange={(e) =>
                patchSeo({ meta_description: e.target.value.replace(/[\r\n]+/g, " ") })
              }
              placeholder={
                theme.tagline ||
                "Mô tả ngắn gọn giá trị nổi bật, nguồn gốc sản phẩm và chính sách bán hàng."
              }
              className="bg-card"
            />
            <FieldDescription className="text-xs">
              Tối đa {MAX_SEO_META_DESC_RUNES} ký tự, viết liền mạch trong một đoạn ngắn.
            </FieldDescription>
            {metaDescUnsafe ? (
              <FieldError className="text-xs">Nội dung bị chặn vì {metaDescUnsafe}.</FieldError>
            ) : null}
          </Field>

          <Field className="gap-2">
            <FieldLabel htmlFor="site-seo-og-image" className="text-xs font-medium">
              Ảnh chia sẻ (OG Image)
            </FieldLabel>
            <div className="flex items-center gap-2">
              <Input
                id="site-seo-og-image"
                type="text"
                value={ogImageUrl}
                maxLength={500}
                disabled={disabled}
                onChange={(e) => patchSeo({ og_image_url: e.target.value })}
                placeholder="/media/shops/... hoặc https://..."
                className="bg-card text-xs"
              />
              {ogImageUrl.trim() ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  disabled={disabled}
                  onClick={() => patchSeo({ og_image_url: "" })}
                  aria-label="Xóa ảnh chia sẻ"
                  className="shrink-0 text-destructive hover:text-destructive"
                >
                  <Trash2 className="size-4" aria-hidden="true" />
                </Button>
              ) : null}
            </div>
            <SingleMediaUploadButton
              label="Tải ảnh chia sẻ"
              disabled={disabled}
              onUploaded={(url) => patchSeo({ og_image_url: url })}
            />
            <FieldDescription className="text-xs">
              Khuyến nghị ảnh tỷ lệ 16:9 (ví dụ 1200×630px), định dạng JPEG, PNG hoặc WebP.
            </FieldDescription>
            {ogImageError ? <FieldError className="text-xs">{ogImageError}</FieldError> : null}
          </Field>
        </CardContent>
      </Card>

      {/* Right Column: checklist, live search & social previews */}
      <div className="space-y-4">
        <SeoChecklistCard checks={buildSeoChecklist({ config, published, pages, products })} />

        <Card>
          <CardHeader>
            <CardTitle className="text-sm">Xem trước trên kết quả tìm kiếm</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="space-y-1.5 rounded-xl border border-border bg-background p-4">
              <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <Globe className="size-3.5 shrink-0" aria-hidden="true" />
                <span className="truncate">https://{hostDisplay}</span>
              </div>
              <p className="line-clamp-2 text-base font-semibold text-brand">
                {shownTitle(metadata)}
              </p>
              <p className="line-clamp-3 text-sm leading-relaxed text-muted-foreground">
                {previewDescription}
              </p>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-sm">Xem trước thẻ chia sẻ mạng xã hội</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="overflow-hidden rounded-xl border border-border bg-background">
              {previewImage ? (
                <div className="aspect-[1200/630] w-full overflow-hidden border-b border-border bg-muted">
                  <img
                    src={previewImage}
                    alt={`Ảnh chia sẻ ${shareTitle}`}
                    className="size-full object-cover"
                  />
                </div>
              ) : (
                <div className="flex aspect-[1200/630] w-full flex-col items-center justify-center gap-1.5 border-b border-border bg-muted/60 text-xs text-muted-foreground">
                  <ImageIcon className="size-6 opacity-60" aria-hidden="true" />
                  <span>Chưa chọn ảnh chia sẻ (OG Image)</span>
                </div>
              )}
              <div className="space-y-1 p-3.5">
                <p className="truncate text-xs text-muted-foreground">{hostDisplay}</p>
                <p className="line-clamp-1 text-sm font-semibold text-foreground">{shareTitle}</p>
                <p className="line-clamp-2 text-xs leading-relaxed text-muted-foreground">
                  {previewDescription}
                </p>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
