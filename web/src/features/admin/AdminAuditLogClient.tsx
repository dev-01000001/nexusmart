"use client";

import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { FileSearch, RotateCcw, Search } from "lucide-react";
import {
  EmptyState,
  ErrorState,
  IndexRowCard,
  IndexTable,
  PageHeader,
  StatusBadge,
} from "@/components/app";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { api, getErrorMessage } from "@/lib/api";
import { getUserRoleLabel } from "@/lib/admin-rbac";
import { formatDateTimeVi, formatInt } from "@/lib/format";
import type { PaginatedResponse } from "@/lib/gateway-types";
import { EMPTY_DASH, formatShortTimeDateVi } from "./adminMeta";
import { AdminStateGate, AdminSuspenseFallback } from "./AdminStateGate";
import type { GwAuditLog } from "./adminApiTypes";
import { ADMIN_AUDIT_TARGET_TYPE_LABELS, getAdminAuditTargetTypeLabel } from "./types";
import {
  ALLOWED_AUDIT_ACTOR_ROLES,
  AUDIT_ACTION_MAX_LENGTH,
  buildAuditJsonDiff,
  buildAuditLogBrowserUrlQuery,
  buildAuditLogsQueryParams,
  filterAuditLogsClientSide,
  getAdminAuditActionLabelVi,
  getAdminAuditReasonText,
  validateAuditActionParam,
  type AuditLogUrlFilters,
} from "./AdminAuditHelpers";
import {
  DetailGrid,
  DetailItem,
  FilterSelect,
  TableLoadingSkeleton,
  TablePagination,
  formatPageCountSummary,
} from "./config/adminUiHelpers";

const PAGE_SIZE = 20;

const TARGET_TYPE_OPTIONS: Array<{ value: string; label: string }> = [
  { value: "", label: "Tất cả phân hệ" },
  ...Object.entries(ADMIN_AUDIT_TARGET_TYPE_LABELS).map(([value, label]) => ({
    value,
    label,
  })),
];

const ROLE_FILTER_OPTIONS: Array<{ value: string; label: string }> = [
  { value: "", label: "Tất cả vai trò" },
  ...ALLOWED_AUDIT_ACTOR_ROLES.map((r) => ({
    value: r,
    label: getUserRoleLabel(r),
  })),
];

export interface AdminAuditLogClientProps {
  initialLogs: GwAuditLog[];
  initialTotal?: number;
  initialFilters?: Partial<AuditLogUrlFilters>;
  loadError: string | null;
}

function AuditLogContent({
  initialLogs,
  initialTotal,
  initialFilters,
  loadError: initialError,
  initialQuery,
}: {
  initialLogs: GwAuditLog[];
  initialTotal: number;
  initialFilters?: Partial<AuditLogUrlFilters>;
  loadError: string | null;
  initialQuery: string;
}) {
  const [logs, setLogs] = useState<GwAuditLog[]>(initialLogs);
  const [total, setTotal] = useState<number>(initialTotal);
  const [page, setPage] = useState(initialFilters?.page ?? 1);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(initialError);

  // Server-side filters (forwarded to GET /api/admin/audit-logs -> gateway ListAuditLogs)
  const [targetType, setTargetType] = useState(initialFilters?.targetType ?? "");
  const [actorId, setActorId] = useState(initialFilters?.actorId ?? "");
  const [targetId, setTargetId] = useState(initialFilters?.targetId ?? "");
  const [action, setAction] = useState(initialFilters?.action ?? "");
  const [actorRole, setActorRole] = useState(initialFilters?.actorRole ?? "");
  const [fromDate, setFromDate] = useState(initialFilters?.fromDate ?? "");
  const [toDate, setToDate] = useState(initialFilters?.toDate ?? "");

  // Page-scoped client filter (gateway ListAuditLogs does not filter by free-text `reason`)
  const [reasonQuery, setReasonQuery] = useState(initialQuery);
  const [selectedLog, setSelectedLog] = useState<GwAuditLog | null>(null);

  const syncBrowserUrl = useCallback((next: AuditLogUrlFilters) => {
    if (typeof window === "undefined") return;
    const qs = buildAuditLogBrowserUrlQuery(next);
    const nextUrl = qs ? `${window.location.pathname}?${qs}` : window.location.pathname;
    window.history.replaceState(null, "", nextUrl);
  }, []);

  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  const fetchLogs = useCallback(async (opts: AuditLogUrlFilters) => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setLoading(true);
    setLoadError(null);
    try {
      const qs = buildAuditLogsQueryParams({
        targetType: opts.targetType,
        actorId: opts.actorId,
        targetId: opts.targetId,
        action: opts.action,
        actorRole: opts.actorRole,
        fromDate: opts.fromDate,
        toDate: opts.toDate,
        page: opts.page,
        pageSize: PAGE_SIZE,
      });
      const res = await api<PaginatedResponse<GwAuditLog>>(
        `/api/admin/audit-logs?${qs.toString()}`,
        { signal: controller.signal }
      );
      if (controller.signal.aborted) return;
      setLogs(res.items ?? []);
      setTotal(res.total ?? (res.items ?? []).length);
    } catch (err) {
      if (controller.signal.aborted) return;
      setLoadError(getErrorMessage(err, "Không thể tải nhật ký hoạt động. Vui lòng thử lại."));
    } finally {
      if (!controller.signal.aborted) {
        setLoading(false);
      }
    }
  }, []);

  const applyServerFilters = useCallback(
    (nextFilters: Omit<AuditLogUrlFilters, "page">) => {
      if (nextFilters.fromDate && nextFilters.toDate && nextFilters.fromDate > nextFilters.toDate) {
        setLoadError("Ngày bắt đầu phải trước hoặc bằng ngày kết thúc.");
        return;
      }
      const actionCheck = validateAuditActionParam(nextFilters.action);
      if (!actionCheck.ok) {
        setLoadError(actionCheck.message);
        return;
      }
      const next: AuditLogUrlFilters = {
        ...nextFilters,
        action: actionCheck.value,
        page: 1,
      };
      setPage(1);
      syncBrowserUrl(next);
      void fetchLogs(next);
    },
    [fetchLogs, syncBrowserUrl]
  );

  const handleFilterSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    applyServerFilters({ targetType, actorId, targetId, action, actorRole, fromDate, toDate });
  };

  const handleTargetTypeChange = (nextTargetType: string) => {
    setTargetType(nextTargetType);
    applyServerFilters({
      targetType: nextTargetType,
      actorId,
      targetId,
      action,
      actorRole,
      fromDate,
      toDate,
    });
  };

  const handleActorRoleChange = (nextRole: string) => {
    setActorRole(nextRole);
    applyServerFilters({
      targetType,
      actorId,
      targetId,
      action,
      actorRole: nextRole,
      fromDate,
      toDate,
    });
  };

  const handleResetFilters = () => {
    const empty: AuditLogUrlFilters = {
      targetType: "",
      actorId: "",
      targetId: "",
      action: "",
      actorRole: "",
      fromDate: "",
      toDate: "",
      page: 1,
    };
    setTargetType("");
    setActorId("");
    setTargetId("");
    setAction("");
    setActorRole("");
    setFromDate("");
    setToDate("");
    setReasonQuery("");
    setPage(1);
    syncBrowserUrl(empty);
    void fetchLogs(empty);
  };

  const handlePageChange = (nextPage: number) => {
    const next: AuditLogUrlFilters = {
      targetType,
      actorId,
      targetId,
      action,
      actorRole,
      fromDate,
      toDate,
      page: nextPage,
    };
    setPage(nextPage);
    syncBrowserUrl(next);
    void fetchLogs(next);
  };

  const filtered = useMemo(
    () => filterAuditLogsClientSide(logs, { reasonQuery }),
    [logs, reasonQuery]
  );

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const selectedDiff = useMemo(
    () =>
      selectedLog ? buildAuditJsonDiff(selectedLog.before_json, selectedLog.after_json) : null,
    [selectedLog]
  );

  return (
    <div className="space-y-5">
      <PageHeader
        title="Nhật ký hoạt động"
        badges={
          <Badge variant="neutral" className="tabular-nums">
            {formatInt(total)} bản ghi
          </Badge>
        }
        subtitle="Chế độ chỉ đọc — tra cứu lịch sử thao tác quản trị theo phân hệ, thời gian và người thực hiện."
      />

      <Card>
        <CardContent className="pt-4">
          <form
            className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4"
            onSubmit={handleFilterSubmit}
            noValidate
          >
            <Field className="gap-1.5">
              <FieldLabel htmlFor="audit-target-type">Phân hệ</FieldLabel>
              <FilterSelect
                id="audit-target-type"
                value={targetType}
                onValueChange={handleTargetTypeChange}
                options={TARGET_TYPE_OPTIONS}
                ariaLabel="Phân hệ"
              />
            </Field>

            <Field className="gap-1.5">
              <FieldLabel htmlFor="audit-role-filter">Vai trò thực hiện</FieldLabel>
              <FilterSelect
                id="audit-role-filter"
                value={actorRole}
                onValueChange={handleActorRoleChange}
                options={ROLE_FILTER_OPTIONS}
                ariaLabel="Vai trò thực hiện"
              />
            </Field>

            <Field className="gap-1.5">
              <FieldLabel htmlFor="audit-from-date">Từ ngày</FieldLabel>
              <Input
                id="audit-from-date"
                type="date"
                value={fromDate}
                onChange={(e) => setFromDate(e.target.value)}
                className="bg-card tabular-nums"
              />
            </Field>

            <Field className="gap-1.5">
              <FieldLabel htmlFor="audit-to-date">Đến ngày</FieldLabel>
              <Input
                id="audit-to-date"
                type="date"
                value={toDate}
                onChange={(e) => setToDate(e.target.value)}
                className="bg-card tabular-nums"
              />
            </Field>

            <Field className="gap-1.5">
              <FieldLabel htmlFor="audit-action-prefix">Hành động</FieldLabel>
              <Input
                id="audit-action-prefix"
                type="text"
                maxLength={AUDIT_ACTION_MAX_LENGTH}
                value={action}
                onChange={(e) => setAction(e.target.value)}
                placeholder="Tiền tố hành động (ví dụ: admin.shop.)"
                className="bg-card"
              />
            </Field>

            <Field className="gap-1.5">
              <FieldLabel htmlFor="audit-actor-id">Mã người thực hiện</FieldLabel>
              <Input
                id="audit-actor-id"
                type="text"
                value={actorId}
                onChange={(e) => setActorId(e.target.value)}
                placeholder="Nhập mã người thực hiện..."
                className="bg-card"
              />
            </Field>

            <Field className="gap-1.5">
              <FieldLabel htmlFor="audit-target-id">Mã đối tượng</FieldLabel>
              <Input
                id="audit-target-id"
                type="text"
                value={targetId}
                onChange={(e) => setTargetId(e.target.value)}
                placeholder="Nhập mã cửa hàng, đơn hàng, hoàn tiền..."
                className="bg-card"
              />
            </Field>

            <Field className="gap-1.5">
              <FieldLabel htmlFor="audit-reason-query">Lý do (Lọc trong trang hiện tại)</FieldLabel>
              <div className="relative">
                <Search
                  className="pointer-events-none absolute top-2.5 left-2.5 size-4 text-muted-foreground"
                  aria-hidden="true"
                />
                <Input
                  id="audit-reason-query"
                  type="search"
                  value={reasonQuery}
                  onChange={(e) => setReasonQuery(e.target.value)}
                  placeholder="Tìm nhanh theo lý do..."
                  className="bg-card pl-8"
                />
              </div>
            </Field>

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3 sm:col-span-2 lg:col-span-4">
              <span className="text-[13px] text-muted-foreground tabular-nums">
                Hiển thị {formatInt(filtered.length)} / {formatInt(logs.length)} bản ghi trang này
                {reasonQuery.trim() ? " · Đang lọc lý do trong trang hiện tại" : ""}
              </span>
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={loading}
                  onClick={handleResetFilters}
                >
                  <RotateCcw className="size-3.5" aria-hidden="true" />
                  <span>Đặt lại</span>
                </Button>
                <Button type="submit" size="sm" disabled={loading}>
                  {loading ? "Đang lọc..." : "Áp dụng bộ lọc"}
                </Button>
              </div>
            </div>
          </form>
        </CardContent>
      </Card>

      {loadError ? (
        <ErrorState
          title="Không thể tải nhật ký hoạt động"
          description={loadError}
          onRetry={() =>
            void fetchLogs({
              targetType,
              actorId,
              targetId,
              action,
              actorRole,
              fromDate,
              toDate,
              page,
            })
          }
        />
      ) : loading ? (
        <TableLoadingSkeleton rows={6} label="Đang tải nhật ký hoạt động..." />
      ) : filtered.length === 0 ? (
        <EmptyState
          icon={FileSearch}
          title={
            logs.length > 0
              ? "Không có bản ghi khớp bộ lọc lý do trong trang hiện tại"
              : "Không tìm thấy bản ghi hoạt động phù hợp"
          }
          description={
            logs.length > 0
              ? "Ô lý do chỉ lọc trên trang hiện tại. Thử xóa từ khóa lý do hoặc chuyển trang khác."
              : "Thử thay đổi khoảng ngày, phân hệ, vai trò hoặc tiền tố hành động để xem thêm bản ghi."
          }
          action={
            logs.length > 0 ? (
              <Button type="button" variant="outline" size="sm" onClick={() => setReasonQuery("")}>
                Xóa lọc lý do
              </Button>
            ) : (
              <Button type="button" variant="outline" size="sm" onClick={handleResetFilters}>
                Đặt lại
              </Button>
            )
          }
        />
      ) : (
        <IndexTable
          footer={
            totalPages > 1 ? (
              <TablePagination
                page={page}
                totalPages={totalPages}
                summary={formatPageCountSummary(page, totalPages, total, "bản ghi")}
                disabled={loading}
                onPageChange={handlePageChange}
              />
            ) : (
              <span className="tabular-nums">
                Hiển thị {formatInt(filtered.length)} bản ghi (tổng {formatInt(total)})
              </span>
            )
          }
        >
          <div className="hidden md:block">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Thời gian</TableHead>
                  <TableHead>Người thực hiện</TableHead>
                  <TableHead>Phân hệ</TableHead>
                  <TableHead>Hành động &amp; lý do</TableHead>
                  <TableHead className="text-right">Đối tượng</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filtered.map((log) => {
                  const selected = selectedLog?.id === log.id;
                  const targetLabel = getAdminAuditTargetTypeLabel(log.target_type);
                  const actionLabel = getAdminAuditActionLabelVi(log.action, log.after_json);
                  const reasonText = getAdminAuditReasonText(log);
                  return (
                    <TableRow
                      key={log.id}
                      data-state={selected ? "selected" : undefined}
                      className="cursor-pointer"
                      onClick={() => setSelectedLog(log)}
                    >
                      <TableCell className="text-[13px] text-muted-foreground tabular-nums">
                        {log.created_at ? formatDateTimeVi(log.created_at) : EMPTY_DASH}
                      </TableCell>
                      <TableCell>
                        <div className="font-medium text-foreground">
                          {getUserRoleLabel(log.actor_role)}
                        </div>
                        <div className="text-xs text-muted-foreground tabular-nums">
                          {log.actor_id.slice(0, 12)}
                        </div>
                      </TableCell>
                      <TableCell>
                        <StatusBadge tone="neutral">{targetLabel}</StatusBadge>
                      </TableCell>
                      <TableCell className="max-w-[440px] whitespace-normal">
                        <button
                          type="button"
                          className="flex flex-col items-start text-left focus-visible:underline focus-visible:outline-none"
                          onClick={(e) => {
                            e.stopPropagation();
                            setSelectedLog(log);
                          }}
                        >
                          <span className="font-medium text-foreground">{actionLabel}</span>
                          <span className="line-clamp-2 text-xs text-muted-foreground">
                            {reasonText || EMPTY_DASH}
                          </span>
                        </button>
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        <div className="font-medium text-foreground">
                          {log.target_id.slice(0, 12)}
                        </div>
                        <div className="text-xs text-muted-foreground">
                          {log.ip_address || EMPTY_DASH}
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>

          <div className="md:hidden">
            {filtered.map((log) => {
              const targetLabel = getAdminAuditTargetTypeLabel(log.target_type);
              const reasonText = getAdminAuditReasonText(log);
              return (
                <IndexRowCard
                  key={log.id}
                  title={getAdminAuditActionLabelVi(log.action, log.after_json)}
                  badge={<StatusBadge tone="neutral">{targetLabel}</StatusBadge>}
                  meta={
                    <div className="flex w-full flex-col gap-0.5">
                      <div className="flex flex-wrap items-center gap-x-2">
                        <span>{getUserRoleLabel(log.actor_role)}</span>
                        <span>·</span>
                        <span className="tabular-nums">
                          {log.created_at ? formatShortTimeDateVi(log.created_at) : EMPTY_DASH}
                        </span>
                        {log.target_id ? (
                          <>
                            <span>·</span>
                            <span className="tabular-nums">{log.target_id.slice(0, 10)}</span>
                          </>
                        ) : null}
                      </div>
                      {reasonText ? (
                        <span className="line-clamp-2 text-foreground/85">{reasonText}</span>
                      ) : null}
                    </div>
                  }
                  onClick={() => setSelectedLog(log)}
                />
              );
            })}
          </div>
        </IndexTable>
      )}

      <Sheet open={Boolean(selectedLog)} onOpenChange={(open) => !open && setSelectedLog(null)}>
        <SheetContent side="right" className="w-full overflow-y-auto sm:max-w-lg">
          {selectedLog ? (
            <>
              <SheetHeader className="border-b border-border pb-4">
                <div className="flex flex-wrap items-center gap-2 pr-6">
                  <SheetTitle>
                    {getAdminAuditActionLabelVi(selectedLog.action, selectedLog.after_json)}
                  </SheetTitle>
                  <StatusBadge tone="neutral">
                    {getAdminAuditTargetTypeLabel(selectedLog.target_type)}
                  </StatusBadge>
                </div>
                {selectedLog.created_at ? (
                  <SheetDescription className="tabular-nums">
                    {formatDateTimeVi(selectedLog.created_at)}
                  </SheetDescription>
                ) : null}
              </SheetHeader>

              <div className="space-y-4 px-4 pb-6">
                <DetailGrid>
                  <DetailItem label="Mã hành động" numeric>
                    {selectedLog.action}
                  </DetailItem>
                  <DetailItem label="Vai trò thực hiện">
                    {getUserRoleLabel(selectedLog.actor_role)}
                  </DetailItem>
                  <DetailItem label="Mã người thực hiện" numeric>
                    {selectedLog.actor_id}
                  </DetailItem>
                  <DetailItem label="Mã đối tượng" numeric>
                    {selectedLog.target_id}
                  </DetailItem>
                  <DetailItem label="Địa chỉ IP" numeric>
                    {selectedLog.ip_address || EMPTY_DASH}
                  </DetailItem>
                  <DetailItem label="Mã bản ghi" numeric>
                    {selectedLog.id}
                  </DetailItem>
                  <DetailItem label="Lý do ghi nhận" wide>
                    {getAdminAuditReasonText(selectedLog) || EMPTY_DASH}
                  </DetailItem>
                </DetailGrid>

                {selectedDiff && selectedDiff.rows.length > 0 ? (
                  <div className="space-y-2.5 rounded-lg border border-border bg-muted/35 p-3.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="text-xs font-semibold text-foreground">
                        {selectedDiff.hasBefore && selectedDiff.hasAfter
                          ? "So sánh trước / sau thay đổi"
                          : selectedDiff.hasBefore
                            ? "Trạng thái trước thay đổi"
                            : "Trạng thái sau thay đổi"}
                      </h3>
                      {selectedDiff.hasBefore && selectedDiff.hasAfter ? (
                        <div className="flex flex-wrap items-center gap-1.5 tabular-nums">
                          {selectedDiff.changedCount > 0 ? (
                            <Badge variant="attention">
                              {formatInt(selectedDiff.changedCount)} thay đổi
                            </Badge>
                          ) : null}
                          {selectedDiff.addedCount > 0 ? (
                            <Badge variant="success">
                              +{formatInt(selectedDiff.addedCount)} thêm
                            </Badge>
                          ) : null}
                          {selectedDiff.removedCount > 0 ? (
                            <Badge variant="critical">
                              -{formatInt(selectedDiff.removedCount)} xóa
                            </Badge>
                          ) : null}
                          {selectedDiff.changedCount +
                            selectedDiff.addedCount +
                            selectedDiff.removedCount ===
                          0 ? (
                            <Badge variant="neutral">Không có trường thay đổi</Badge>
                          ) : null}
                        </div>
                      ) : null}
                    </div>
                    <dl className="space-y-2">
                      {selectedDiff.rows.map((row) => {
                        const isDiffComparison = selectedDiff.hasBefore && selectedDiff.hasAfter;
                        const rowToneClass = !isDiffComparison
                          ? "border-border bg-card"
                          : row.kind === "changed"
                            ? "border-badge-attention-ink/25 bg-badge-attention-bg/45"
                            : row.kind === "added"
                              ? "border-badge-success-ink/25 bg-badge-success-bg/45"
                              : row.kind === "removed"
                                ? "border-badge-critical-ink/25 bg-badge-critical-bg/45"
                                : "border-border/70 bg-card/70";
                        return (
                          <div
                            key={row.key}
                            className={`rounded-md border px-3 py-2 text-[13px] ${rowToneClass}`}
                          >
                            <div className="flex flex-wrap items-center justify-between gap-1.5">
                              <dt className="font-medium text-foreground [overflow-wrap:anywhere]">
                                {row.key}
                              </dt>
                              {isDiffComparison && row.kind === "changed" ? (
                                <Badge variant="attention">Thay đổi</Badge>
                              ) : isDiffComparison && row.kind === "added" ? (
                                <Badge variant="success">Thêm mới</Badge>
                              ) : isDiffComparison && row.kind === "removed" ? (
                                <Badge variant="critical">Đã xóa</Badge>
                              ) : null}
                            </div>
                            <dd className="mt-1 space-y-1 tabular-nums [overflow-wrap:anywhere]">
                              {row.kind === "changed" ? (
                                <>
                                  <div className="flex flex-wrap items-baseline gap-1.5 text-xs">
                                    <span className="shrink-0 font-medium text-muted-foreground">
                                      Trước:
                                    </span>
                                    <span className="text-badge-critical-ink line-through decoration-badge-critical-ink/60">
                                      {row.before}
                                    </span>
                                  </div>
                                  <div className="flex flex-wrap items-baseline gap-1.5 text-xs">
                                    <span className="shrink-0 font-medium text-muted-foreground">
                                      Sau:
                                    </span>
                                    <span className="font-medium text-badge-success-ink">
                                      {row.after}
                                    </span>
                                  </div>
                                </>
                              ) : row.kind === "removed" ? (
                                <span
                                  className={
                                    isDiffComparison
                                      ? "text-xs text-badge-critical-ink line-through decoration-badge-critical-ink/60"
                                      : "text-foreground"
                                  }
                                >
                                  {row.before}
                                </span>
                              ) : row.kind === "added" ? (
                                <span
                                  className={
                                    isDiffComparison
                                      ? "text-xs font-medium text-badge-success-ink"
                                      : "text-foreground"
                                  }
                                >
                                  {row.after}
                                </span>
                              ) : (
                                <span className="text-xs text-muted-foreground">{row.after}</span>
                              )}
                            </dd>
                          </div>
                        );
                      })}
                    </dl>
                  </div>
                ) : null}
              </div>
            </>
          ) : null}
        </SheetContent>
      </Sheet>
    </div>
  );
}

export function AdminAuditLogClient(props: AdminAuditLogClientProps) {
  return (
    <Suspense fallback={<AdminSuspenseFallback title="Nhật ký hoạt động" />}>
      <AdminStateGate
        title="Nhật ký hoạt động"
        emptyTitle="Chưa có bản ghi hoạt động"
        emptyMessage="Các thao tác quản trị sẽ tự động ghi nhận tại đây."
        errorTitle="Không thể tải nhật ký hoạt động"
        errorMessage="Dịch vụ nhật ký hoạt động tạm gián đoạn. Vui lòng thử lại."
        loadingRows={6}
      >
        {({ initialQuery }) => (
          <AuditLogContent
            initialLogs={props.initialLogs}
            initialTotal={props.initialTotal ?? props.initialLogs.length}
            initialFilters={props.initialFilters}
            loadError={props.loadError}
            initialQuery={initialQuery}
          />
        )}
      </AdminStateGate>
    </Suspense>
  );
}
