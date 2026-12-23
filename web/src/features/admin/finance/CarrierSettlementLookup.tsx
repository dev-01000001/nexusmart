"use client";

import { useState } from "react";
import { Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { api, getErrorMessage } from "@/lib/api";
import { formatCarrierLabel, formatDateTimeVi, formatVnd } from "@/lib/format";
import type { PaginatedResponse } from "@/lib/gateway-types";
import type { GwAdminOrder, GwCarrierSettlement } from "../adminApiTypes";
import { DetailGrid, DetailItem } from "../config/adminUiHelpers";

/** Looks up what the carrier really charged for one order, and whether it has paid out the COD amount. */
export function CarrierSettlementLookup() {
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<{
    order: GwAdminOrder;
    settlement: GwCarrierSettlement;
  } | null>(null);

  const handleLookup = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = code.trim();
    if (busy) return;
    setError(clean ? "" : "Vui lòng nhập mã đơn hàng.");
    setResult(null);
    if (!clean) return;
    setBusy(true);
    try {
      const query = new URLSearchParams({ order_code_prefix: clean, page_size: "2" });
      const { items } = await api<PaginatedResponse<GwAdminOrder>>(`/api/admin/orders?${query}`);
      const order =
        items.find((o) => o.order_code.toLowerCase() === clean.toLowerCase()) ??
        (items.length === 1 ? items[0] : undefined);
      if (!order) {
        setError(
          items.length > 0
            ? "Có nhiều đơn khớp. Vui lòng nhập đầy đủ mã đơn hàng."
            : "Không tìm thấy đơn hàng."
        );
        return;
      }
      const settlement = await api<GwCarrierSettlement>(
        `/api/admin/orders/${encodeURIComponent(order.id)}/carrier-settlement`
      );
      setResult({ order, settlement });
    } catch (err) {
      setError(getErrorMessage(err, "Không thể tra cứu đơn hàng. Vui lòng thử lại."));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>Tra cước và tiền COD theo đơn</CardTitle>
        <CardDescription>Số liệu lấy trực tiếp từ Giao Hàng Nhanh khi tra cứu.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <form onSubmit={(e) => void handleLookup(e)} noValidate>
          <Field>
            <FieldLabel htmlFor="carrier-settlement-code">Mã đơn hàng</FieldLabel>
            <div className="flex gap-2">
              <Input
                id="carrier-settlement-code"
                value={code}
                onChange={(e) => setCode(e.target.value)}
                maxLength={64}
                placeholder="NM-20261223-48F1896E"
                autoComplete="off"
                aria-invalid={Boolean(error) || undefined}
                aria-describedby={error ? "carrier-settlement-error" : undefined}
                className="max-w-xs"
              />
              <Button type="submit" variant="outline" disabled={busy}>
                <Search className="size-4" aria-hidden="true" />
                <span>{busy ? "Đang tra..." : "Tra cứu"}</span>
              </Button>
            </div>
            {error ? (
              <FieldError id="carrier-settlement-error" role="alert">
                {error}
              </FieldError>
            ) : null}
          </Field>
        </form>

        {result ? (
          <DetailGrid>
            <DetailItem label="Vận đơn" wide>
              {formatCarrierLabel(result.order.carrier_code)} · {result.order.tracking_code}
            </DetailItem>
            {result.settlement.available ? (
              <>
                <DetailItem label="Phí vận chuyển của đơn" numeric>
                  {formatVnd(result.order.shipping_fee_vnd ?? 0)}
                </DetailItem>
                <DetailItem label="Cước thực tế" numeric>
                  {formatVnd(result.settlement.actual_fee_vnd)}
                </DetailItem>
                {result.order.payment_method.toUpperCase() === "COD" ? (
                  <>
                    <DetailItem label="Bưu tá thu tiền của khách" numeric>
                      {result.settlement.cod_collected_at
                        ? formatDateTimeVi(result.settlement.cod_collected_at)
                        : "Chưa thu"}
                    </DetailItem>
                    <DetailItem label="Chuyển tiền COD cho NexusMart" numeric>
                      {result.settlement.cod_transferred_at
                        ? formatDateTimeVi(result.settlement.cod_transferred_at)
                        : "Chưa chuyển"}
                    </DetailItem>
                  </>
                ) : null}
              </>
            ) : (
              <DetailItem label="Cước thực tế" wide>
                Đơn vị vận chuyển này chưa cung cấp số liệu.
              </DetailItem>
            )}
          </DetailGrid>
        ) : null}
      </CardContent>
    </Card>
  );
}
