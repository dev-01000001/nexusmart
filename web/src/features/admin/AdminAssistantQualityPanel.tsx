"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { BarChart3, RefreshCw } from "lucide-react";
import { EmptyState, ErrorState, MetricStrip, StatusBadge } from "@/components/app";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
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
import { api, getErrorMessage } from "@/lib/api";
import { formatDateTimeVi, formatInt } from "@/lib/format";
import {
  formatEvalRatePct,
  formatHelpfulRatePct,
  normalizeAssistantQualityStats,
  validateQualityStatsRange,
  type AssistantQualityStatsResponse,
} from "./adminAssistantHelpers";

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

export function AdminAssistantQualityPanel() {
  const defaultRange = useMemo(() => getPresetRange(30), []);
  const [fromDate, setFromDate] = useState(defaultRange.from);
  const [toDate, setToDate] = useState(defaultRange.to);
  const [rangeError, setRangeError] = useState<string | null>(null);

  const [rawStats, setRawStats] = useState<AssistantQualityStatsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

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

  useEffect(() => {
    void fetchStats(defaultRange.from, defaultRange.to);
  }, [defaultRange.from, defaultRange.to, fetchStats]);

  const stats = useMemo(() => normalizeAssistantQualityStats(rawStats), [rawStats]);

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

  return (
    <div className="space-y-5">
      <Card>
        <CardHeader className="pb-3">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <CardTitle className="text-[15px]">Bộ lọc thống kê chất lượng</CardTitle>
              <CardDescription className="text-[12.5px]">
                Tổng hợp phản hồi hữu ích của khách hàng và kết quả đánh giá tự động (eval) theo
                từng phiên bản prompt và mô hình (tối đa 366 ngày).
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
              <Label htmlFor="ai-quality-from" className="text-[12px]">
                Từ ngày
              </Label>
              <Input
                id="ai-quality-from"
                type="date"
                value={fromDate}
                onChange={(e) => setFromDate(e.target.value)}
                className="h-8 w-40 text-[13px] tabular-nums"
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="ai-quality-to" className="text-[12px]">
                Đến ngày
              </Label>
              <Input
                id="ai-quality-to"
                type="date"
                value={toDate}
                onChange={(e) => setToDate(e.target.value)}
                className="h-8 w-40 text-[13px] tabular-nums"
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
            <p className="mt-2 text-[12.5px] text-destructive" role="alert">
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
            hint: "Số nhóm prompt_version × model",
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
            <CardTitle className="text-[15px]">
              Chất lượng theo phiên bản prompt & mô hình
            </CardTitle>
            <CardDescription className="text-[12.5px]">
              {stats.fromTime && stats.toTime
                ? `Dữ liệu từ ${formatDateTimeVi(stats.fromTime)} đến ${formatDateTimeVi(stats.toTime)}.`
                : "Kết hợp phản hồi thực tế và điểm đánh giá hồi quy mới nhất."}
            </CardDescription>
          </CardHeader>
          <CardContent className="p-0">
            {loading && !rawStats ? (
              <div className="p-8 text-center text-[13px] text-muted-foreground">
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
                        <TableCell className="font-mono text-[12.5px] font-medium text-foreground">
                          {bucket.promptVersion}
                        </TableCell>
                        <TableCell className="font-mono text-[12.5px] text-muted-foreground">
                          {bucket.model}
                        </TableCell>
                        <TableCell className="text-right font-mono text-[13px] tabular-nums">
                          {formatInt(bucket.totalFeedback)}
                        </TableCell>
                        <TableCell className="text-right font-mono text-[12.5px] tabular-nums text-muted-foreground">
                          {formatInt(bucket.helpfulCount)} / {formatInt(bucket.unhelpfulCount)}
                        </TableCell>
                        <TableCell className="text-right">
                          {bucket.totalFeedback > 0 ? (
                            <StatusBadge tone={helpfulTone(bucket.helpfulRatePct)}>
                              {formatHelpfulRatePct(bucket.helpfulRatePct)}
                            </StatusBadge>
                          ) : (
                            <span className="text-[12.5px] text-muted-foreground">—</span>
                          )}
                        </TableCell>
                        <TableCell className="text-[12.5px]">
                          {bucket.hasEval ? (
                            <div className="space-y-0.5 tabular-nums">
                              <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 font-mono text-[12px]">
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
                                <div className="text-[11.5px] text-muted-foreground">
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
    </div>
  );
}
