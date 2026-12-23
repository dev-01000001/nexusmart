"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Percent } from "lucide-react";
import { EmptyState, ErrorState, IndexRowCard, IndexTable, StatusBadge } from "@/components/app";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardFooter } from "@/components/ui/card";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { api, getErrorMessage } from "@/lib/api";
import { formatBpsPercent, formatDateTimeVi } from "@/lib/format";
import type { GatewayVatConfigResponse, GatewayVatRate } from "@/lib/gateway-types";
import { parseVatPercentToBps } from "@/lib/vat";
import { FEE_SCHEDULE_STATUS_META, resolveFeeScheduleStatuses } from "./AdminFeesHelpers";
import { EMPTY_DASH, localVnInputToIso } from "./adminMeta";
import { useAdminContext } from "./AdminShell";
import { TableLoadingSkeleton } from "./config/adminUiHelpers";

export function AdminVatSection({ canWrite }: { canWrite: boolean }) {
  const { showToast } = useAdminContext();
  const [config, setConfig] = useState<GatewayVatConfigResponse | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [percent, setPercent] = useState("");
  const [effectiveFrom, setEffectiveFrom] = useState("");
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoadError(null);
    try {
      setConfig(await api<GatewayVatConfigResponse>("/api/admin/fees/vat"));
    } catch (err) {
      setLoadError(getErrorMessage(err, "Không thể tải mức thuế GTGT. Vui lòng thử lại."));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const rates = useMemo(() => config?.history ?? [], [config]);
  const statusById = useMemo(
    () => resolveFeeScheduleStatuses(rates, { groupKey: () => "vat" }),
    [rates]
  );

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const bps = parseVatPercentToBps(percent);
    if (bps === null) {
      setFormError("Mức thuế phải từ 0 đến 20%, tối đa 2 chữ số thập phân.");
      return;
    }
    const effectiveIso = localVnInputToIso(effectiveFrom);
    if (effectiveFrom && !effectiveIso) {
      setFormError("Thời điểm bắt đầu hiệu lực không hợp lệ.");
      return;
    }
    setFormError(null);
    setSaving(true);
    try {
      await api<{ rate: GatewayVatRate }>("/api/admin/fees/vat", {
        method: "POST",
        json: { vat_bps: bps, effective_from: effectiveIso, note: note.trim() },
      });
      setPercent("");
      setEffectiveFrom("");
      setNote("");
      await load();
      showToast(`Đã lưu mức thuế GTGT ${formatBpsPercent(bps)}.`);
    } catch (err) {
      setFormError(getErrorMessage(err, "Không thể lưu mức thuế GTGT. Vui lòng thử lại."));
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="space-y-4" aria-labelledby="vat-heading">
      <div>
        <h2 id="vat-heading" className="text-sm font-semibold text-foreground">
          Thuế GTGT
        </h2>
        <p className="text-sm text-muted-foreground">
          Giá bán đã gồm thuế. Mức thuế này dùng để hiển thị phần thuế trong tổng thanh toán của đơn
          hàng mới, không làm thay đổi số tiền khách hàng trả.
        </p>
      </div>

      {loadError ? (
        <ErrorState
          title="Không thể tải mức thuế GTGT"
          description={loadError}
          onRetry={() => void load()}
        />
      ) : !config ? (
        <TableLoadingSkeleton rows={2} label="Đang tải mức thuế GTGT..." />
      ) : (
        <>
          <p className="text-sm text-foreground">
            Đang áp dụng:{" "}
            <span className="font-semibold tabular-nums">
              {formatBpsPercent(config.current_vat_bps)}
            </span>
            {config.current_vat_bps === 0 ? " (không hiển thị thuế trên đơn hàng)" : null}
          </p>

          {canWrite ? (
            <div className="grid grid-cols-1 gap-4 md:grid-cols-[minmax(0,1fr)_minmax(0,2fr)] md:items-start">
              <div className="space-y-1">
                <h3 className="text-sm font-semibold text-foreground">Đặt mức thuế GTGT</h3>
                <p className="text-sm text-muted-foreground">
                  Mức hợp lệ từ 0 đến 20%. Đơn hàng đã đặt giữ nguyên mức thuế cũ.
                </p>
              </div>
              <Card>
                <form onSubmit={(e) => void handleSave(e)} noValidate>
                  <CardContent className="pt-4">
                    <FieldGroup className="gap-4">
                      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                        <Field className="gap-1.5">
                          <FieldLabel htmlFor="vat-percent">Mức thuế (%)</FieldLabel>
                          <Input
                            id="vat-percent"
                            type="text"
                            inputMode="decimal"
                            value={percent}
                            onChange={(e) => setPercent(e.target.value)}
                            placeholder="Ví dụ: 8"
                            required
                            className="bg-card tabular-nums"
                          />
                        </Field>
                        <Field className="gap-1.5">
                          <FieldLabel htmlFor="vat-eff">Bắt đầu hiệu lực (giờ Việt Nam)</FieldLabel>
                          <Input
                            id="vat-eff"
                            type="datetime-local"
                            value={effectiveFrom}
                            onChange={(e) => setEffectiveFrom(e.target.value)}
                            aria-describedby="vat-eff-hint"
                            className="bg-card tabular-nums"
                          />
                          <FieldDescription id="vat-eff-hint">
                            Để trống để áp dụng ngay.
                          </FieldDescription>
                        </Field>
                        <Field className="gap-1.5 sm:col-span-2">
                          <FieldLabel htmlFor="vat-note">Ghi chú</FieldLabel>
                          <Input
                            id="vat-note"
                            type="text"
                            maxLength={500}
                            value={note}
                            onChange={(e) => setNote(e.target.value)}
                            className="bg-card"
                          />
                        </Field>
                      </div>
                      <FieldError>{formError}</FieldError>
                    </FieldGroup>
                  </CardContent>
                  <CardFooter className="justify-end border-t border-border pt-3.5">
                    <Button type="submit" size="sm" disabled={saving}>
                      {saving ? "Đang lưu..." : "Lưu mức thuế"}
                    </Button>
                  </CardFooter>
                </form>
              </Card>
            </div>
          ) : null}

          {rates.length === 0 ? (
            <EmptyState
              icon={Percent}
              title="Chưa đặt mức thuế GTGT"
              description="Đơn hàng chưa hiển thị thuế cho tới khi có mức thuế đang áp dụng."
            />
          ) : (
            <IndexTable>
              <div className="hidden md:block">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="text-right">Mức thuế</TableHead>
                      <TableHead>Hiệu lực từ</TableHead>
                      <TableHead>Trạng thái</TableHead>
                      <TableHead>Ghi chú</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {rates.map((rate) => {
                      const meta = statusById.get(rate.id) ?? FEE_SCHEDULE_STATUS_META.expired;
                      return (
                        <TableRow key={rate.id}>
                          <TableCell className="text-right font-semibold text-foreground tabular-nums">
                            {formatBpsPercent(rate.vat_bps)}
                          </TableCell>
                          <TableCell className="tabular-nums">
                            {formatDateTimeVi(rate.effective_from)}
                          </TableCell>
                          <TableCell>
                            <StatusBadge tone={meta.tone}>{meta.label}</StatusBadge>
                          </TableCell>
                          <TableCell className="max-w-64 whitespace-normal text-muted-foreground">
                            {rate.note || EMPTY_DASH}
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </div>
              <div className="md:hidden">
                {rates.map((rate) => {
                  const meta = statusById.get(rate.id) ?? FEE_SCHEDULE_STATUS_META.expired;
                  return (
                    <IndexRowCard
                      key={rate.id}
                      title={formatBpsPercent(rate.vat_bps)}
                      badge={<StatusBadge tone={meta.tone}>{meta.label}</StatusBadge>}
                      meta={
                        <span className="tabular-nums">
                          Từ {formatDateTimeVi(rate.effective_from)}
                        </span>
                      }
                    />
                  );
                })}
              </div>
            </IndexTable>
          )}
        </>
      )}
    </section>
  );
}
