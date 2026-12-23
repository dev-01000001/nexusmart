import React from "react";
import type { Metadata } from "next";
import type {
  GatewayPaymentMethodsResponse,
  GatewaySellerPayoutListResponse,
} from "@/lib/gateway-types";
import { gw } from "@/lib/server/gateway";
import { SellerSuspense } from "@/features/seller/SellerStateGuard";
import { SellerFinanceClient } from "@/features/seller/SellerFinanceClient";
import { extractCompletedOrderCount } from "@/features/seller/SellerFinancePayoutHelpers";
import {
  loadSellerBalance,
  loadSellerBankAccount,
  loadSellerOrders,
  requireSellerPage,
} from "@/features/seller/sellerServer";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Tài chính",
};

export default async function SellerFinancePage() {
  await requireSellerPage();

  const [balanceRes, bankRes, ordersRes, payoutsRes, vietQrDirect] = await Promise.all([
    loadSellerBalance(),
    loadSellerBankAccount(),
    loadSellerOrders(100, 1, true),
    gw<GatewaySellerPayoutListResponse>("/api/v1/seller/payouts", {
      query: { page: 1, page_size: 20 },
    })
      .then((data) => ({ data, error: null as string | null }))
      .catch(() => ({
        data: null as GatewaySellerPayoutListResponse | null,
        error: "Không thể tải lịch sử rút tiền. Vui lòng thử lại.",
      })),
    gw<GatewayPaymentMethodsResponse>("/api/v1/payment-methods", { auth: "none" })
      .then((data) => (data.methods ?? []).some((m) => m.method === "VIETQR" && m.direct_to_shop))
      .catch(() => false),
  ]);

  const completedTotal = extractCompletedOrderCount(ordersRes.data?.status_counts);

  return (
    <SellerSuspense>
      <SellerFinanceClient
        initialBalance={balanceRes.data}
        balanceError={balanceRes.error}
        initialBankAccount={bankRes.data}
        initialOrders={ordersRes.data?.items ?? []}
        initialOrdersTotal={ordersRes.data?.total}
        completedTotal={completedTotal}
        initialPayouts={payoutsRes.data?.items ?? []}
        initialPayoutsTotal={payoutsRes.data?.total ?? 0}
        payoutsLoadError={payoutsRes.error}
        loadError={ordersRes.error}
        vietQrDirect={vietQrDirect}
      />
    </SellerSuspense>
  );
}
