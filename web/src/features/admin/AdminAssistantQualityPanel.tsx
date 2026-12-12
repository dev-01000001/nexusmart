"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { BarChart3, RefreshCw, Store } from "lucide-react";
import { EmptyState, ErrorState, MetricStrip, StatusBadge } from "@/components/app";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { roleHasCapability } from "@/lib/admin-rbac";
import { api, getErrorMessage } from "@/lib/api";
import { formatDateTimeVi, formatInt, formatVnd } from "@/lib/format";
import { EMPTY_DASH } from "./adminMeta";
import { useAdminContext } from "./AdminShell";
import { AdminConfirmActionDialog, AdminPaginationBar } from "./ops/AdminOpsPrimitives";
import {
  formatEvalRatePct,
  formatHelpfulRatePct,
  MAX_DAILY_COST_LIMIT_VND,
  normalizeAdminShopUsageResponse,
  normalizeAssistantQualityStats,
  validateQualityStatsRange,
  type AdminShopAssistantUsageResponse,
  type AdminUpdateShopAssistantControlsResponse,
  type AssistantQualityStatsResponse,
  type NormalizedShopAssistantUsageItem,
} from "./adminAssistantHelpers";

const SHOP_USAGE_PAGE_SIZE = 20;

function formatYmdLocal(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function getPresetRange(days: number): { from: string; to: string } {
  const now = new Date();
  const start = new Date(now);
  start.setDate(now.getDate() - (days - 1));
  return { from: formatYmdLocal(start), to: formatYmdLocal(now) };
}

function helpfulTone(pct: number): "success" | "warning" | "critical" {
  if (pct >= 80) return "success";
  if (pct >= 60) return "warning";
  return "critical";
}

function dislikedTone(pct: number): "success" | "warning" | "critical" {
  if (pct <= 10) return "success";
  if (pct <= 25) return "warning";
  return "critical";
}

export function AdminAssistantQualityPanel() {
  const { user, showToast } = useAdminContext();
  const canReadShopUsage = roleHasCapability(user.role, "assistant_policies.read");
  const canWriteControls = roleHasCapability(user.role, "assistant_policies.write");

  const defaultRange = useMemo(() => getPresetRange(30), []);
  const [fromDate, setFromDate] = useState(defaultRange.from);
  const [toDate, setToDate] = useState(defaultRange.to);
  const [rangeError, setRangeError] = useState<string | null>(null);

  const [rawStats, setRawStats] = useState<AssistantQualityStatsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Per-shop usage & controls state
  const [shopDays, setShopDays] = useState<7 | 30>(7);
  const [shopPage, setShopPage] = useState(1);
  const [rawShopUsage, setRawShopUsage] = useState<AdminShopAssistantUsageResponse | null>(null);
  const [shopLoading, setShopLoading] = useState(true);
  const [shopError, setShopError] = useState<string | null>(null);

  // Limit edit dialog state
  const [limitTarget, setLimitTarget] = useState<NormalizedShopAssistantUsageItem | null>(null);
  const [limitDraft, setLimitDraft] = useState("");
  const [limitError, setLimitError] = useState<string | null>(null);
  const [limitSaving, setLimitSaving] = useState(false);

  // Knowledge disable/enable confirm dialog state
  const [knowledgeTarget, setKnowledgeTarget] = useState<NormalizedShopAssistantUsageItem | null>(
    null
  );
  const [knowledgeSaving, setKnowledgeSaving] = useState(false);

  const fetchStats = useCallback(async (fromVal: string, toVal: string) => {
    const check = validateQualityStatsRange(fromVal, toVal);
    if (!check.ok) {
      setRangeError(check.error);
      return;
    }
    setRangeError(null);
    setLoading(true);
    setLoadError(null);
    try {
      const params = new URLSearchParams();
      if (check.value.from) params.set("from", check.value.from);
      if (check.value.to) params.set("to", check.value.to);
      const qs = params.toString();
      const res = await api<AssistantQualityStatsResponse>(
        `/api/admin/assistant/quality-stats${qs ? `?${qs}` : ""}`
      );
      setRawStats(res);
    } catch (err) {
      setLoadError(getErrorMessage(err, "Không thể tải thống kê chất lượng Trợ lý AI."));
    } finally {
      setLoading(false);
    }
  }, []);

  const fetchShopUsage = useCallback(
    async (days: 7 | 30, page: number) => {
      if (!canReadShopUsage) {
        setShopLoading(false);
        return;
      }
      setShopLoading(true);
      setShopError(null);
      try {
        const params = new URLSearchParams({
          days: String(days),
          page: String(page),
          page_size: String(SHOP_USAGE_PAGE_SIZE),
        });
        const res = await api<AdminShopAssistantUsageResponse>(
          `/api/admin/assistant/shop-usage?${params.toString()}`
        );
        setRawShopUsage(res);
      } catch (err) {
        setShopError(getErrorMessage(err, "Không thể tải thống kê Trợ lý AI theo cửa hàng."));
      } finally {
        setShopLoading(false);
      }
    },
    [canReadShopUsage]
  );

  useEffect(() => {
    void fetchStats(defaultRange.from, defaultRange.to);
  }, [defaultRange.from, defaultRange.to, fetchStats]);

  useEffect(() => {
    void fetchShopUsage(shopDays, shopPage);
  }, [fetchShopUsage, shopDays, shopPage]);

  const stats = useMemo(() => normalizeAssistantQualityStats(rawStats), [rawStats]);
  const shopUsage = useMemo(() => normalizeAdminShopUsageResponse(rawShopUsage), [rawShopUsage]);
  const shopTotalPages = Math.max(1, Math.ceil(shopUsage.total / shopUsage.pageSize));

  const applyPreset = (days: number) => {
    const next = getPresetRange(days);
    setFromDate(next.from);
    setToDate(next.to);
    void fetchStats(next.from, next.to);
  };

  const handleApply = (e: React.FormEvent) => {
    e.preventDefault();
    void fetchStats(fromDate, toDate);
  };

  const handleSelectShopDays = (nextDays: 7 | 30) => {
    setShopDays(nextDays);
    setShopPage(1);
  };

  const openLimitDialog = (item: NormalizedShopAssistantUsageItem) => {
    setLimitTarget(item);
    setLimitDraft(String(item.dailyCostLimitVnd));
    setLimitError(null);
  };

  const applyShopControlsPatch = (updated: AdminUpdateShopAssistantControlsResponse) => {
    setRawShopUsage((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        items: (prev.items ?? []).map((row) =>
          row.shop_id === updated.shop_id
            ? {
                ...row,
                daily_cost_limit_vnd: updated.daily_cost_limit_vnd,
                knowledge_disabled: updated.knowledge_disabled,
              }
            : row
        ),
      };
    });
  };

  const handleSaveLimit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canWriteControls || !limitTarget) return;

    const clean = limitDraft.trim();
    if (!/^\d+$/.test(clean)) {
      setLimitError("Vui lòng nhập số nguyên VND không âm (nhập 0 để dùng mặc định).");
      return;
    }
    const parsedLimit = Number(clean);
    if (
      !Number.isSafeInteger(parsedLimit) ||
      parsedLimit < 0 ||
      parsedLimit > MAX_DAILY_COST_LIMIT_VND
    ) {
      setLimitError(`Hạn mức phải từ 0 đến ${formatVnd(MAX_DAILY_COST_LIMIT_VND)} mỗi ngày.`);
      return;
    }

    setLimitSaving(true);
    setLimitError(null);
    try {
      const updated = await api<AdminUpdateShopAssistantControlsResponse>(
        `/api/admin/assistant/shops/${encodeURIComponent(limitTarget.shopId)}/controls`,
        {
          method: "PATCH",
          body: {
            daily_cost_limit_vnd: parsedLimit,
            knowledge_disabled: limitTarget.knowledgeDisabled,
          },
        }
      );
      applyShopControlsPatch(updated);
      showToast(
        parsedLimit === 0
          ? `Đã đặt lại hạn mức mặc định (${formatVnd(shopUsage.defaultDailyCostLimitVnd)}/ngày) cho ${limitTarget.shopName || limitTarget.shopId}.`
          : `Đã cập nhật hạn mức ngày ${formatVnd(parsedLimit)} cho ${limitTarget.shopName || limitTarget.shopId}.`
      );
      setLimitTarget(null);
    } catch (err) {
      setLimitError(getErrorMessage(err, "Không thể cập nhật hạn mức chi phí ngày."));
    } finally {
      setLimitSaving(false);
    }
  };

  const handleConfirmKnowledgeToggle = async () => {
    if (!canWriteControls || !knowledgeTarget) return;
    const nextDisabled = !knowledgeTarget.knowledgeDisabled;
    setKnowledgeSaving(true);
    try {
      const updated = await api<AdminUpdateShopAssistantControlsResponse>(
        `/api/admin/assistant/shops/${encodeURIComponent(knowledgeTarget.shopId)}/controls`,
        {
          method: "PATCH",
          body: {
            daily_cost_limit_vnd: knowledgeTarget.dailyCostLimitVnd,
            knowledge_disabled: nextDisabled,
          },
        }
      );
      applyShopControlsPatch(updated);
      showToast(
        nextDisabled
          ? `Đã tắt nội dung riêng của ${knowledgeTarget.shopName || knowledgeTarget.shopId}.`
          : `Đã bật lại nội dung riêng của ${knowledgeTarget.shopName || knowledgeTarget.shopId}.`
      );
      setKnowledgeTarget(null);
    } catch (err) {
      setShopError(
        getErrorMessage(err, "Không thể cập nhật trạng thái nội dung riêng của cửa hàng.")
      );
      setKnowledgeTarget(null);
    } finally {
      setKnowledgeSaving(false);
    }
  };

  return (
    <div className="space-y-5">
      <Card>
        <CardHeader className="pb-3">
          <CardTitle>Phiên bản Trợ lý AI đang chạy</CardTitle>
          <CardDescription className="text-xs">
            Cấu hình prompt và mô hình hiện tại của dịch vụ Trợ lý AI trên toàn hệ thống.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <dl className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="space-y-1 rounded-xl border border-border bg-muted/35 p-3">
              <dt className="text-xs font-medium text-muted-foreground">Phiên bản prompt</dt>
              <dd className="font-mono text-sm font-semibold text-foreground">
                {stats.promptVersion || EMPTY_DASH}
              </dd>
            </div>
            <div className="space-y-1 rounded-xl border border-border bg-muted/35 p-3">
              <dt className="text-xs font-medium text-muted-foreground">Mô hình chính</dt>
              <dd className="break-all font-mono text-sm font-semibold text-foreground">
                {stats.model || EMPTY_DASH}
              </dd>
            </div>
            <div className="space-y-1 rounded-xl border border-border bg-muted/35 p-3">
              <dt className="text-xs font-medium text-muted-foreground">Mức suy luận (effort)</dt>
              <dd className="font-mono text-sm font-semibold text-foreground">
                {stats.effort || EMPTY_DASH}
              </dd>
            </div>
            <div className="space-y-1 rounded-xl border border-border bg-muted/35 p-3">
              <dt className="text-xs font-medium text-muted-foreground">Mô hình dự phòng</dt>
              <dd className="break-all font-mono text-sm font-semibold text-foreground">
                {stats.fallbackModel || EMPTY_DASH}
              </dd>
            </div>
          </dl>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-3">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <CardTitle>Bộ lọc thống kê chất lượng</CardTitle>
              <CardDescription className="text-xs">
                Tổng hợp phản hồi hữu ích của khách hàng và kết quả đánh giá tự động theo từng phiên
                bản prompt và mô hình (tối đa 366 ngày).
              </CardDescription>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {[7, 30, 90, 365].map((days) => (
                <Button
                  key={days}
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={loading}
                  onClick={() => applyPreset(days)}
                >
                  {days === 365 ? "1 năm" : `${days} ngày`}
                </Button>
              ))}
            </div>
          </div>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleApply} className="flex flex-wrap items-end gap-3">
            <div className="space-y-1">
              <Label htmlFor="ai-quality-from" className="text-xs">
                Từ ngày
              </Label>
              <Input
                id="ai-quality-from"
                type="date"
                value={fromDate}
                onChange={(e) => setFromDate(e.target.value)}
                className="h-8 w-40 text-sm tabular-nums"
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="ai-quality-to" className="text-xs">
                Đến ngày
              </Label>
              <Input
                id="ai-quality-to"
                type="date"
                value={toDate}
                onChange={(e) => setToDate(e.target.value)}
                className="h-8 w-40 text-sm tabular-nums"
              />
            </div>
            <Button type="submit" size="sm" disabled={loading}>
              <RefreshCw
                className={`mr-1.5 size-3.5 ${loading ? "animate-spin" : ""}`}
                aria-hidden="true"
              />
              Xem thống kê
            </Button>
          </form>
          {rangeError && (
            <p className="mt-2 text-xs text-destructive" role="alert">
              {rangeError}
            </p>
          )}
        </CardContent>
      </Card>

      <MetricStrip
        items={[
          {
            label: "Tổng lượt phản hồi",
            value: formatInt(stats.totalFeedback),
            hint: "Phản hồi hữu ích / chưa hữu ích",
          },
          {
            label: "Phản hồi hữu ích",
            value: formatInt(stats.helpfulCount),
            hint: `Chưa hữu ích: ${formatInt(stats.unhelpfulCount)}`,
          },
          {
            label: "Tỷ lệ hữu ích tổng",
            value:
              stats.totalFeedback > 0 ? formatHelpfulRatePct(stats.overallHelpfulRatePct) : "—",
            hint: "Trên toàn bộ phiên bản trong khoảng chọn",
          },
          {
            label: "Phiên bản / mô hình",
            value: formatInt(stats.buckets.length),
            hint: "Số nhóm phiên bản × mô hình",
          },
        ]}
      />

      {loadError ? (
        <ErrorState
          title="Không thể tải thống kê chất lượng Trợ lý AI"
          description={loadError}
          onRetry={() => void fetchStats(fromDate, toDate)}
        />
      ) : (
        <Card>
          <CardHeader className="pb-3">
            <CardTitle>Chất lượng theo phiên bản prompt & mô hình</CardTitle>
            <CardDescription className="text-xs">
              {stats.fromTime && stats.toTime
                ? `Dữ liệu từ ${formatDateTimeVi(stats.fromTime)} đến ${formatDateTimeVi(stats.toTime)}.`
                : "Kết hợp phản hồi thực tế và điểm đánh giá hồi quy mới nhất."}
            </CardDescription>
          </CardHeader>
          <CardContent className="p-0">
            {loading && !rawStats ? (
              <div className="p-8 text-center text-sm text-muted-foreground">
                Đang tải thống kê chất lượng Trợ lý AI...
              </div>
            ) : stats.buckets.length === 0 ? (
              <div className="p-6">
                <EmptyState
                  icon={BarChart3}
                  title="Chưa có dữ liệu phản hồi trong khoảng thời gian này"
                  description="Khi khách hàng gửi phản hồi cho câu trả lời của Trợ lý AI hoặc hệ thống chạy bộ đánh giá, số liệu theo phiên bản sẽ hiển thị tại đây."
                />
              </div>
            ) : (
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Phiên bản prompt</TableHead>
                      <TableHead>Mô hình</TableHead>
                      <TableHead className="text-right">Tổng phản hồi</TableHead>
                      <TableHead className="text-right">Hữu ích / Chưa hữu ích</TableHead>
                      <TableHead className="text-right">Tỷ lệ hữu ích</TableHead>
                      <TableHead>Đánh giá tự động (Eval mới nhất)</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {stats.buckets.map((bucket) => (
                      <TableRow key={`${bucket.promptVersion}::${bucket.model}`}>
                        <TableCell className="font-mono text-xs font-medium text-foreground">
                          {bucket.promptVersion}
                        </TableCell>
                        <TableCell className="font-mono text-xs text-muted-foreground">
                          {bucket.model}
                        </TableCell>
                        <TableCell className="text-right font-mono text-sm tabular-nums">
                          {formatInt(bucket.totalFeedback)}
                        </TableCell>
                        <TableCell className="text-right font-mono text-xs tabular-nums text-muted-foreground">
                          {formatInt(bucket.helpfulCount)} / {formatInt(bucket.unhelpfulCount)}
                        </TableCell>
                        <TableCell className="text-right">
                          {bucket.totalFeedback > 0 ? (
                            <StatusBadge tone={helpfulTone(bucket.helpfulRatePct)}>
                              {formatHelpfulRatePct(bucket.helpfulRatePct)}
                            </StatusBadge>
                          ) : (
                            <span className="text-xs text-muted-foreground">—</span>
                          )}
                        </TableCell>
                        <TableCell className="text-xs">
                          {bucket.hasEval ? (
                            <div className="space-y-0.5 tabular-nums">
                              <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 font-mono text-xs">
                                <span>
                                  Đạt:{" "}
                                  <strong>{formatEvalRatePct(bucket.latestEvalPassRate)}</strong>
                                </span>
                                <span>
                                  Recall@k: {formatEvalRatePct(bucket.latestEvalRecallAtK)}
                                </span>
                                <span>MRR: {formatEvalRatePct(bucket.latestEvalMrr)}</span>
                                <span>
                                  Ảo giác: {formatEvalRatePct(bucket.latestEvalHallucinationRate)}
                                </span>
                              </div>
                              {bucket.latestEvalAt && (
                                <div className="text-xs text-muted-foreground">
                                  Đo lúc {formatDateTimeVi(bucket.latestEvalAt)}
                                </div>
                              )}
                            </div>
                          ) : (
                            <span className="text-muted-foreground">Chưa có kết quả đánh giá</span>
                          )}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {canReadShopUsage && (
        <Card>
          <CardHeader className="pb-3">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <CardTitle>Theo cửa hàng</CardTitle>
                <CardDescription className="text-xs tabular-nums">
                  Mức sử dụng, chi phí và kiểm soát nội dung riêng của Trợ lý AI từng cửa hàng. Hạn
                  mức mặc định toàn hệ thống:{" "}
                  <strong className="font-semibold text-foreground">
                    {formatVnd(shopUsage.defaultDailyCostLimitVnd)}/ngày
                  </strong>
                  .
                </CardDescription>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {([7, 30] as const).map((days) => (
                  <Button
                    key={days}
                    type="button"
                    variant={shopDays === days ? "default" : "outline"}
                    size="sm"
                    disabled={shopLoading}
                    onClick={() => handleSelectShopDays(days)}
                  >
                    {days} ngày
                  </Button>
                ))}
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={shopLoading}
                  onClick={() => void fetchShopUsage(shopDays, shopPage)}
                >
                  <RefreshCw
                    className={`mr-1.5 size-3.5 ${shopLoading ? "animate-spin" : ""}`}
                    aria-hidden="true"
                  />
                  Làm mới
                </Button>
              </div>
            </div>
          </CardHeader>
          <CardContent className="p-0">
            {shopError ? (
              <div className="p-6">
                <ErrorState
                  title="Không thể tải thống kê theo cửa hàng"
                  description={shopError}
                  onRetry={() => void fetchShopUsage(shopDays, shopPage)}
                />
              </div>
            ) : shopLoading && !rawShopUsage ? (
              <div className="p-8 text-center text-sm text-muted-foreground">
                Đang tải thống kê Trợ lý AI theo cửa hàng...
              </div>
            ) : shopUsage.items.length === 0 ? (
              <div className="p-6">
                <EmptyState
                  icon={Store}
                  title="Chưa có dữ liệu sử dụng theo cửa hàng"
                  description={`Chưa ghi nhận lượt sử dụng Trợ lý AI của cửa hàng nào trong ${shopDays} ngày qua.`}
                />
              </div>
            ) : (
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="min-w-44">Cửa hàng</TableHead>
                      <TableHead className="text-right">Hội thoại</TableHead>
                      <TableHead className="text-right">Số lượt</TableHead>
                      <TableHead className="text-right">Chi phí trong kỳ</TableHead>
                      <TableHead className="text-right">Hôm nay / Hạn mức ngày</TableHead>
                      <TableHead className="text-right">Chưa hài lòng</TableHead>
                      <TableHead className="text-right">Bị chặn</TableHead>
                      <TableHead className="text-right">Câu hỏi thường gặp</TableHead>
                      <TableHead>Nội dung riêng</TableHead>
                      {canWriteControls && <TableHead className="text-right">Thao tác</TableHead>}
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {shopUsage.items.map((item) => {
                      const effectiveLimit =
                        item.dailyCostLimitVnd > 0
                          ? item.dailyCostLimitVnd
                          : shopUsage.defaultDailyCostLimitVnd;
                      const isOverBudget =
                        effectiveLimit > 0 && item.todayCostVnd >= effectiveLimit;
                      return (
                        <TableRow key={item.shopId}>
                          <TableCell className="min-w-44">
                            <div className="font-medium text-foreground">
                              {item.shopName || item.shopId}
                            </div>
                            {item.shopName && (
                              <div className="font-mono text-xs text-muted-foreground">
                                {item.shopId}
                              </div>
                            )}
                          </TableCell>
                          <TableCell className="text-right text-sm tabular-nums">
                            {formatInt(item.conversations)}
                          </TableCell>
                          <TableCell className="text-right text-sm tabular-nums">
                            {formatInt(item.requests)}
                          </TableCell>
                          <TableCell className="text-right text-sm font-medium tabular-nums">
                            {formatVnd(item.costVnd)}
                          </TableCell>
                          <TableCell className="text-right text-xs tabular-nums">
                            <div
                              className={
                                isOverBudget
                                  ? "font-semibold text-destructive"
                                  : "font-medium text-foreground"
                              }
                            >
                              {formatVnd(item.todayCostVnd)} / {formatVnd(effectiveLimit)}
                            </div>
                            <div className="text-muted-foreground">
                              {item.dailyCostLimitVnd === 0 ? "Mặc định" : "Tùy chỉnh"}
                            </div>
                          </TableCell>
                          <TableCell className="text-right">
                            <StatusBadge tone={dislikedTone(item.dislikedRatePct)}>
                              {formatHelpfulRatePct(item.dislikedRatePct)}
                            </StatusBadge>
                          </TableCell>
                          <TableCell className="text-right text-sm tabular-nums">
                            {formatInt(item.blocked)}
                          </TableCell>
                          <TableCell className="text-right text-sm tabular-nums">
                            {formatInt(item.knowledgeItems)}
                          </TableCell>
                          <TableCell>
                            <StatusBadge tone={item.knowledgeDisabled ? "critical" : "success"}>
                              {item.knowledgeDisabled ? "Đã tắt" : "Đang bật"}
                            </StatusBadge>
                          </TableCell>
                          {canWriteControls && (
                            <TableCell className="text-right">
                              <div className="flex flex-wrap items-center justify-end gap-1.5">
                                <Button
                                  type="button"
                                  variant="outline"
                                  size="xs"
                                  onClick={() => openLimitDialog(item)}
                                >
                                  Sửa hạn mức
                                </Button>
                                <Button
                                  type="button"
                                  variant={item.knowledgeDisabled ? "secondary" : "ghost"}
                                  size="xs"
                                  onClick={() => setKnowledgeTarget(item)}
                                >
                                  {item.knowledgeDisabled ? "Bật lại" : "Tắt nội dung riêng"}
                                </Button>
                              </div>
                            </TableCell>
                          )}
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </div>
            )}
          </CardContent>
          {shopUsage.total > shopUsage.pageSize && (
            <CardFooter className="flex flex-wrap items-center justify-between gap-2 border-t border-border px-4 py-3 text-xs text-muted-foreground">
              <AdminPaginationBar
                page={shopPage}
                totalPages={shopTotalPages}
                totalItems={shopUsage.total}
                itemLabel="cửa hàng"
                disabled={shopLoading}
                onPageChange={(nextPage) => setShopPage(nextPage)}
              />
            </CardFooter>
          )}
        </Card>
      )}

      <Dialog
        open={Boolean(limitTarget)}
        onOpenChange={(open) => {
          if (!open && !limitSaving) {
            setLimitTarget(null);
            setLimitError(null);
          }
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Sửa hạn mức chi phí ngày</DialogTitle>
            <DialogDescription>
              Cửa hàng:{" "}
              <strong className="font-medium text-foreground">
                {limitTarget?.shopName || limitTarget?.shopId || EMPTY_DASH}
              </strong>
              . Khi chạm hạn mức trong ngày, chỉ Trợ lý AI của cửa hàng này tạm ngưng.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSaveLimit} className="space-y-4">
            <Field>
              <FieldLabel htmlFor="shop-daily-cost-limit">Hạn mức chi phí (₫/ngày)</FieldLabel>
              <Input
                id="shop-daily-cost-limit"
                type="number"
                inputMode="numeric"
                min={0}
                step={1}
                value={limitDraft}
                onChange={(e) => {
                  setLimitDraft(e.target.value);
                  setLimitError(null);
                }}
                disabled={limitSaving}
                className="tabular-nums"
                required
              />
              <FieldDescription className="tabular-nums">
                Nhập 0 để dùng hạn mức mặc định của nền tảng (
                {formatVnd(shopUsage.defaultDailyCostLimitVnd)}/ngày).
              </FieldDescription>
              {limitError && <FieldError>{limitError}</FieldError>}
            </Field>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setLimitTarget(null)}
                disabled={limitSaving}
              >
                Hủy
              </Button>
              <Button type="submit" disabled={limitSaving}>
                {limitSaving ? "Đang lưu..." : "Lưu hạn mức"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <AdminConfirmActionDialog
        open={Boolean(knowledgeTarget)}
        title={
          knowledgeTarget?.knowledgeDisabled
            ? "Bật lại nội dung riêng của cửa hàng?"
            : "Tắt nội dung riêng của cửa hàng?"
        }
        description={
          knowledgeTarget?.knowledgeDisabled
            ? `Khi bật lại, Trợ lý AI của cửa hàng "${knowledgeTarget.shopName || knowledgeTarget.shopId}" sẽ tiếp tục sử dụng các câu hỏi thường gặp đang bật do cửa hàng cấu hình.`
            : `Khi tắt nội dung riêng, Trợ lý AI của cửa hàng "${knowledgeTarget?.shopName || knowledgeTarget?.shopId || ""}" sẽ ngừng sử dụng toàn bộ câu hỏi thường gặp do cửa hàng tự thêm và chỉ trả lời theo dữ liệu sản phẩm cùng chính sách nền tảng.`
        }
        confirmLabel={knowledgeTarget?.knowledgeDisabled ? "Bật lại" : "Tắt nội dung riêng"}
        confirmVariant={knowledgeTarget?.knowledgeDisabled ? "default" : "destructive"}
        busy={knowledgeSaving}
        onConfirm={() => void handleConfirmKnowledgeToggle()}
        onCancel={() => setKnowledgeTarget(null)}
      />
    </div>
  );
}
