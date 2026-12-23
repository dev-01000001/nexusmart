import { CheckCircle2, CircleAlert, Sparkles } from "lucide-react";
import { StatusBadge } from "@/components/app/StatusBadge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import { SEO_DESCRIPTION_LENGTH } from "@/lib/site/seo";
import { clipAtWord, slugifyVietnamese } from "@/lib/text";
import { checkSeoKeyword, scoreProductSeo, type ProductSeoInput } from "./productSeo";

const KEYWORD_MAX = 60;

export interface ProductSeoCardProps extends ProductSeoInput {
  /** Empty when the shop name could not be loaded; the preview then leaves it out. */
  shopName: string;
  keyword: string;
  onKeywordChange: (v: string) => void;
  aiLoading: boolean;
  onRewrite: () => void;
}

function CheckIcon({ ok }: { ok: boolean }) {
  return ok ? (
    <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-brand" aria-label="Đạt" />
  ) : (
    <CircleAlert className="mt-0.5 size-4 shrink-0 text-badge-warning-ink" aria-label="Cần làm" />
  );
}

export function ProductSeoCard({
  shopName,
  keyword,
  onKeywordChange,
  aiLoading,
  onRewrite,
  ...product
}: ProductSeoCardProps) {
  const { score, tone, toneLabel, checks } = scoreProductSeo(product);
  const keywordUse = checkSeoKeyword(product, keyword);
  const sorted = [...checks].sort((a, b) => Number(a.ok) - Number(b.ok));

  const title = [product.name.trim() || "Tên sản phẩm", shopName.trim(), "NexusMart"]
    .filter(Boolean)
    .join(" · ");
  const slug = product.slug.trim() || slugifyVietnamese(product.name) || "ten-san-pham";

  return (
    <Card aria-labelledby="prod-seo-heading">
      <CardHeader>
        <CardTitle id="prod-seo-heading">Điểm SEO</CardTitle>
        <CardAction>
          <StatusBadge tone={tone}>{toneLabel}</StatusBadge>
        </CardAction>
      </CardHeader>
      <CardContent className="space-y-5">
        <div className="space-y-2">
          <p className="text-3xl font-semibold text-foreground tabular-nums">
            {score}
            <span className="text-base font-normal text-muted-foreground">/100</span>
          </p>
          <Progress value={score} aria-label="Điểm SEO" />
        </div>

        <ul className="space-y-3">
          {sorted.map((check) => (
            <li key={check.id} className="flex items-start gap-2.5 text-sm">
              <CheckIcon ok={check.ok} />
              <div className="min-w-0 space-y-0.5">
                <p className={check.ok ? "text-muted-foreground" : "font-medium text-foreground"}>
                  {check.label}
                </p>
                {check.ok ? null : (
                  <p className="text-xs break-words text-muted-foreground">{check.todo}</p>
                )}
              </div>
            </li>
          ))}
        </ul>

        <div className="space-y-3">
          <Field>
            <FieldLabel htmlFor="prod-seo-keyword">
              Từ khóa khách hay tìm (không bắt buộc)
            </FieldLabel>
            <Input
              id="prod-seo-keyword"
              type="text"
              value={keyword}
              maxLength={KEYWORD_MAX}
              autoComplete="off"
              placeholder="Ví dụ: áo thun nam cotton"
              aria-describedby="prod-seo-keyword-note"
              onChange={(e) => onKeywordChange(e.target.value)}
              onKeyDown={(e) => {
                // The card sits inside the product form: Enter here must not save the product.
                if (e.key === "Enter") e.preventDefault();
              }}
            />
            <FieldDescription id="prod-seo-keyword-note" className="text-xs">
              Dùng để AI viết sát hơn. Từ khóa không tính vào điểm và không được lưu.
            </FieldDescription>
          </Field>
          {keywordUse ? (
            <ul className="space-y-1.5 text-xs text-muted-foreground">
              <li className="flex items-start gap-2">
                <CheckIcon ok={keywordUse.inName} />
                <span className="mt-0.5">
                  {keywordUse.inName ? "Đã có trong tên" : "Chưa có trong tên"}
                </span>
              </li>
              <li className="flex items-start gap-2">
                <CheckIcon ok={keywordUse.inOpening} />
                <span className="mt-0.5">
                  {keywordUse.inOpening
                    ? "Đã có trong phần mở đầu mô tả"
                    : "Chưa có trong phần mở đầu mô tả"}
                </span>
              </li>
            </ul>
          ) : null}
          <Button
            type="button"
            variant="outline"
            className="w-full"
            disabled={aiLoading}
            onClick={onRewrite}
          >
            <Sparkles className="size-4" aria-hidden="true" />
            <span>{aiLoading ? "Đang viết..." : "Viết lại tên và mô tả bằng AI"}</span>
          </Button>
        </div>

        <div className="space-y-2">
          <p className="text-sm font-medium text-foreground">Xem trước trên Google</p>
          <div className="space-y-1.5 rounded-xl border border-border bg-background p-4">
            <p className="truncate text-xs text-muted-foreground">/products/{slug}</p>
            <p className="line-clamp-2 text-base font-semibold break-words text-brand">{title}</p>
            <p className="line-clamp-4 text-sm break-words text-muted-foreground">
              {clipAtWord(product.description, SEO_DESCRIPTION_LENGTH) ||
                "Chưa có mô tả. Google sẽ hiện phần giới thiệu chung của cửa hàng."}
            </p>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
