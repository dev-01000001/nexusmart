"use client";

import React, { useState } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle } from "lucide-react";
import { toast } from "sonner";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { api, ApiError } from "@/lib/api";
import {
  DEFAULT_LOOKBACK_DAYS,
  MAX_LOOKBACK_DAYS,
  SITE_PUBLISH_RULE_COPY,
  type SitePublishRule,
  type SitePublishRuleKey,
} from "@/lib/site/review";

interface RuleForm {
  rule: SitePublishRuleKey;
  enabled: boolean;
  approvals: number;
  /** Raw input text, so the field can be empty while typing. */
  days: string;
}

function toForm(rules: SitePublishRule[]): RuleForm[] {
  // Shown in the order of the copy: the text of ALL refers to the rules above it.
  const order = Object.keys(SITE_PUBLISH_RULE_COPY);
  const sorted = [...rules].sort((a, b) => order.indexOf(a.rule) - order.indexOf(b.rule));
  return sorted.map((r) => ({
    rule: r.rule,
    enabled: r.enabled,
    approvals: r.required_approvals,
    days: String(r.lookback_days || DEFAULT_LOOKBACK_DAYS),
  }));
}

function validDays(days: string): boolean {
  return /^\d{1,3}$/.test(days) && Number(days) >= 1 && Number(days) <= MAX_LOOKBACK_DAYS;
}

export function AdminSitePublishRules({
  initialRules,
  reviewerCount,
  canEdit,
}: {
  initialRules: SitePublishRule[];
  reviewerCount: number;
  canEdit: boolean;
}) {
  const router = useRouter();
  const [saved, setSaved] = useState(() => toForm(initialRules));
  const [form, setForm] = useState(saved);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const dirty = JSON.stringify(form) !== JSON.stringify(saved);
  const daysValid = form.every((r) => validDays(r.days));

  const update = (rule: SitePublishRuleKey, patch: Partial<RuleForm>) =>
    setForm((prev) => prev.map((r) => (r.rule === rule ? { ...r, ...patch } : r)));

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      const res = await api<{ rules: SitePublishRule[] }>("/api/admin/site-publish-rules", {
        method: "PUT",
        body: {
          rules: form.map((r) => ({
            rule: r.rule,
            enabled: r.enabled,
            required_approvals: r.approvals,
            lookback_days: Number(r.days),
          })),
        },
      });
      const next = toForm(res.rules);
      setSaved(next);
      setForm(next);
      toast("Đã lưu quy tắc duyệt.");
      router.refresh();
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : "Không thể lưu quy tắc duyệt. Vui lòng thử lại."
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <form
      className="max-w-3xl space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <Card className="gap-0 divide-y divide-border py-0">
        {form.map((r) => {
          const copy = SITE_PUBLISH_RULE_COPY[r.rule];
          const id = `rule-${r.rule}`;
          const daysError = r.rule === "PAST_VIOLATION" && !validDays(r.days);
          return (
            <section key={r.rule} aria-labelledby={id} className="space-y-3 px-4 py-4">
              <div className="flex items-start justify-between gap-4">
                <div className="min-w-0 space-y-1">
                  <h2 id={id} className="text-sm font-semibold text-foreground">
                    {copy.title}
                  </h2>
                  <p className="text-sm text-muted-foreground">{r.enabled ? copy.on : copy.off}</p>
                </div>
                <label className="flex size-10 shrink-0 items-center justify-center md:size-8">
                  <Switch
                    checked={r.enabled}
                    disabled={!canEdit || saving}
                    onCheckedChange={(enabled) => update(r.rule, { enabled })}
                    aria-labelledby={id}
                  />
                </label>
              </div>

              {r.enabled ? (
                <div className="flex flex-wrap items-end gap-4">
                  <div className="flex flex-col gap-1.5">
                    <label htmlFor={`${id}-approvals`} className="block text-sm text-foreground">
                      Số người duyệt
                    </label>
                    <Select
                      value={String(r.approvals)}
                      disabled={!canEdit || saving}
                      onValueChange={(v) => update(r.rule, { approvals: Number(v) })}
                    >
                      <SelectTrigger id={`${id}-approvals`} className="min-h-10 w-32 md:min-h-8">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="1">1 người</SelectItem>
                        <SelectItem value="2">2 người</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  {r.rule === "PAST_VIOLATION" ? (
                    <div className="flex flex-col gap-1.5">
                      <label htmlFor={`${id}-days`} className="block text-sm text-foreground">
                        Xét vi phạm trong (ngày)
                      </label>
                      <Input
                        id={`${id}-days`}
                        type="number"
                        inputMode="numeric"
                        min={1}
                        max={MAX_LOOKBACK_DAYS}
                        required
                        value={r.days}
                        disabled={!canEdit || saving}
                        aria-invalid={daysError}
                        aria-describedby={daysError ? `${id}-days-error` : undefined}
                        onChange={(e) => update(r.rule, { days: e.target.value })}
                        className="min-h-10 w-32 tabular-nums md:min-h-8"
                      />
                    </div>
                  ) : null}
                </div>
              ) : null}
              {r.enabled && daysError ? (
                <p id={`${id}-days-error`} className="text-sm text-destructive">
                  Nhập số ngày từ 1 đến {MAX_LOOKBACK_DAYS}.
                </p>
              ) : null}
              {r.enabled && r.approvals > reviewerCount ? (
                <Alert>
                  <AlertTriangle className="size-4" aria-hidden="true" />
                  <AlertDescription>
                    Hiện có {reviewerCount} tài khoản được quyền duyệt. Yêu cầu thuộc quy tắc này sẽ
                    không thể duyệt xong cho tới khi có đủ {r.approvals} người.
                  </AlertDescription>
                </Alert>
              ) : null}
            </section>
          );
        })}
      </Card>

      <p className="text-sm text-muted-foreground">
        Khi nội dung khớp nhiều quy tắc, hệ thống áp dụng số người duyệt cao nhất. Từ khóa và mức xử
        lý được quản lý ở mục Kiểm duyệt sản phẩm. Quy tắc mới áp dụng cho các lần xuất bản sau khi
        lưu.
      </p>

      {error ? (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}

      {canEdit ? (
        <Button
          type="submit"
          disabled={!dirty || !daysValid || saving}
          className="min-h-10 md:min-h-9"
        >
          {saving ? "Đang lưu..." : "Lưu quy tắc"}
        </Button>
      ) : (
        <p className="text-sm text-muted-foreground">
          Tài khoản của bạn chỉ được xem quy tắc duyệt.
        </p>
      )}
    </form>
  );
}
