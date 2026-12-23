//! VietQR transferred straight to the shop's own bank account (`VIETQR_MODE=shop`, ADR-0013).

mod common;

use std::sync::Arc;

use chrono::Utc;
use sqlx::postgres::PgPoolOptions;
use sqlx::{Executor, PgPool};
use uuid::Uuid;

use nexusmart_payment::config::{Config, VietQrMode};
use nexusmart_payment::domain::{
    vn_today, CreatePaymentInput, CreateRefundInput, PaymentMethod, RecordReturnShippingFeeInput,
    ReturnFeeBearer, SettleRefundInput, ShopAllocationInput, PROVIDER_SHOP_DIRECT,
};
use nexusmart_payment::error::PaymentError;
use nexusmart_payment::ledger::get_ledger_summary;
use nexusmart_payment::metrics::Metrics;
use nexusmart_payment::service::PaymentService;
use nexusmart_payment::user_bank::StaticPayoutBankProvider;

const SHOP: &str = "shop-direct";
// Order: goods 500,000 + shipping 30,000, seller-borne platform fee 25,000.
const PAID: i64 = 530_000;
const FEES: i64 = 55_000;

struct Ctx {
    pool: PgPool,
    svc: PaymentService,
    order: String,
    payment_id: Uuid,
}

async fn service(test: &str, bank: StaticPayoutBankProvider) -> Option<(PgPool, PaymentService)> {
    let Some(url) = std::env::var("TEST_PAYMENT_DB_URL")
        .ok()
        .filter(|v| !v.trim().is_empty())
    else {
        eprintln!("skipping {test}: TEST_PAYMENT_DB_URL not set");
        return None;
    };
    let schema = format!("paydirect_{}", Uuid::new_v4().simple());
    let hook_schema = schema.clone();
    let pool = PgPoolOptions::new()
        .max_connections(5)
        .after_connect(move |conn, _| {
            let sql = format!("SET search_path TO {hook_schema}, public");
            Box::pin(async move { conn.execute(sql.as_str()).await.map(|_| ()) })
        })
        .connect(&url)
        .await
        .expect("connect");
    // Same lock as the other suites: `CREATE EXTENSION` races across parallel tests.
    let mut conn = pool.acquire().await.unwrap();
    for sql in [
        "SELECT pg_advisory_lock(88442212)",
        "CREATE EXTENSION IF NOT EXISTS pgcrypto SCHEMA public",
        "SELECT pg_advisory_unlock(88442212)",
        &format!("CREATE SCHEMA {schema}"),
    ] {
        conn.execute(sql).await.expect(sql);
    }
    drop(conn);
    sqlx::migrate!("./migrations")
        .run(&pool)
        .await
        .expect("migrate");

    let mut cfg = Config::from_env();
    cfg.database_url = url;
    common::apply_test_auth_config(&mut cfg);
    cfg.vietqr_mode = VietQrMode::Shop;
    let svc =
        PaymentService::new(pool.clone(), cfg, Metrics::new()).with_bank_provider(Arc::new(bank));
    Some((pool, svc))
}

fn ready_bank() -> StaticPayoutBankProvider {
    StaticPayoutBankProvider::ready("Techcombank", "****7016", "NGUYEN VAN A")
}

fn order_input(order: &str, platform_discount_vnd: i64) -> CreatePaymentInput {
    CreatePaymentInput {
        order_group_id: format!("group-{order}"),
        order_id: format!("group-{order}"),
        user_id: "buyer-1".into(),
        amount_vnd: PAID - platform_discount_vnd,
        method: PaymentMethod::VietQr,
        shop_allocations: vec![ShopAllocationInput {
            order_id: Some(order.into()),
            order_code: Some(format!("NM-{order}")),
            shop_id: SHOP.into(),
            subtotal_vnd: 500_000,
            commission_vnd: 25_000,
            shipping_fee_vnd: 30_000,
            platform_discount_vnd,
            sales_channel: "STOREFRONT".into(),
            storefront_shop_id: SHOP.into(),
        }],
        expires_at: None,
        idempotency_key: Some(format!("checkout:group-{order}")),
        supersede_previous: false,
        sales_channel: "STOREFRONT".into(),
        storefront_shop_id: SHOP.into(),
        trace_id: "t".into(),
    }
}

/// Creates a direct payment and has the shop confirm it.
async fn paid(test: &str, platform_discount_vnd: i64) -> Option<Ctx> {
    let (pool, svc) = service(test, ready_bank()).await?;
    let order = format!("ord-{}", Uuid::new_v4().simple());
    let created = svc
        .create_payment(order_input(&order, platform_discount_vnd))
        .await
        .unwrap();
    let confirmed = svc.confirm_direct_payment(&order, SHOP, "t").await.unwrap();
    assert_eq!(confirmed.payment.status, "succeeded");
    Some(Ctx {
        pool,
        svc,
        order,
        payment_id: created.payment.id,
    })
}

impl Ctx {
    async fn refund(&self, amount_vnd: i64) -> Uuid {
        self.svc
            .create_refund(CreateRefundInput {
                payment_id: Some(self.payment_id),
                order_id: self.order.clone(),
                amount_vnd,
                reason: "test".into(),
                idempotency_key: format!("order-cancel-refund:{}", Uuid::new_v4()),
                trace_id: "t".into(),
                require_approval_if_large: false,
                requested_by: None,
                created_by_service: true,
            })
            .await
            .unwrap()
            .refund
            .id
    }

    async fn settle_refund(&self, shop: &str, refund_id: Uuid) -> Result<(), PaymentError> {
        self.svc
            .settle_direct_refund(
                shop,
                SettleRefundInput {
                    refund_id,
                    provider_refund_id: "FT123".into(),
                    note: "da chuyen".into(),
                    idempotency_key: format!("s-{refund_id}"),
                    trace_id: "t".into(),
                },
            )
            .await
            .map(|_| ())
    }

    async fn buyer_return_fee(&self, fee_vnd: i64) {
        self.svc
            .record_return_shipping_fee(RecordReturnShippingFeeInput {
                return_id: format!("ret-{}", self.order),
                order_id: self.order.clone(),
                shop_id: SHOP.into(),
                fee_vnd,
                bearer: ReturnFeeBearer::Buyer,
                buyer_withheld_vnd: Some(fee_vnd),
                trace_id: "t".into(),
            })
            .await
            .unwrap();
    }

    async fn complete(&self) {
        assert_eq!(
            self.svc.settle_order_to_pending(&self.order).await.unwrap(),
            1
        );
    }

    /// Asserts the ledger balances of the shop and that no platform bank money ever moved.
    async fn assert_ledger(
        &self,
        direct: i64,
        debt: i64,
        available: i64,
        escrow: i64,
        refund: i64,
    ) {
        let summary = get_ledger_summary(&self.pool, None).await.unwrap();
        assert!(summary.is_balanced);
        let of = |id: &str| {
            summary
                .accounts
                .iter()
                .find(|a| a.account_id == id)
                .map_or(0, |a| a.balance_vnd)
        };
        assert_eq!(
            (
                of(&format!("seller_direct:{SHOP}")),
                of(&format!("seller_fee_receivable:{SHOP}")),
                of(&format!("seller_available:{SHOP}")),
                of("escrow_liability"),
                of("refund_payable"),
                of(&format!("seller_pending:{SHOP}")),
                of("gateway_clearing"),
            ),
            (direct, debt, available, escrow, refund, 0, 0),
            "(direct, debt, available, escrow, refund_payable, pending, gateway_clearing)"
        );
    }

    async fn total_earned(&self) -> i64 {
        self.svc
            .get_seller_balance(SHOP)
            .await
            .unwrap()
            .total_earned_vnd
    }
}

#[tokio::test]
async fn direct_payment_points_at_shop_account_and_only_that_shop_confirms_it() {
    let Some((pool, svc)) = service("direct_confirm", ready_bank()).await else {
        return;
    };
    let created = svc
        .create_payment(order_input("o1", 0))
        .await
        .unwrap()
        .payment;
    assert_eq!(created.provider, PROVIDER_SHOP_DIRECT);
    assert_eq!(created.qr_code, None);
    assert_eq!(
        created.qr_url.unwrap(),
        format!(
            "https://img.vietqr.io/image/970407-19001234567016-compact2.png?amount={PAID}&addInfo={}&accountName=NGUYEN+VAN+A",
            created.provider_order_code
        )
    );

    let other = svc.confirm_direct_payment("o1", "shop-other", "t").await;
    assert!(
        matches!(other, Err(PaymentError::Forbidden(_))),
        "{other:?}"
    );

    svc.confirm_direct_payment("o1", SHOP, "t").await.unwrap();
    svc.confirm_direct_payment("o1", SHOP, "t").await.unwrap();
    let events: Vec<(String, i64)> =
        sqlx::query_as("SELECT event_type, COUNT(*) FROM outbox_events GROUP BY 1 ORDER BY 1")
            .fetch_all(&pool)
            .await
            .unwrap();
    assert_eq!(
        events,
        vec![
            ("payment.direct_pending".to_string(), 1),
            ("payment.succeeded".to_string(), 1)
        ]
    );

    // The platform has no bank feed for this money, so reconciliation must not flag it.
    let report = svc
        .run_reconciliation(vn_today(Utc::now()), None)
        .await
        .unwrap();
    assert_eq!(report.run.missing_provider_count, 0);
}

#[tokio::test]
async fn closed_direct_payment_cannot_be_confirmed() {
    let Some((pool, svc)) = service("direct_closed", ready_bank()).await else {
        return;
    };
    svc.create_payment(order_input("o1", 0)).await.unwrap();
    sqlx::query("UPDATE payments SET status = 'expired'")
        .execute(&pool)
        .await
        .unwrap();
    let res = svc.confirm_direct_payment("o1", SHOP, "t").await;
    assert!(
        matches!(&res, Err(PaymentError::FailedPrecondition(m)) if m.starts_with("DIRECT_PAYMENT_CLOSED")),
        "{res:?}"
    );
}

#[tokio::test]
async fn shop_without_ready_account_cannot_offer_vietqr() {
    let Some((_, svc)) = service(
        "direct_not_ready",
        StaticPayoutBankProvider::unverified("none"),
    )
    .await
    else {
        return;
    };
    assert!(!svc.shop_can_receive_vietqr(SHOP).await);
    let res = svc.create_payment(order_input("o1", 0)).await;
    assert!(
        matches!(&res, Err(PaymentError::FailedPrecondition(m)) if m.starts_with("PAYMENT_METHOD_DISABLED")),
        "{res:?}"
    );
}

#[tokio::test]
async fn completed_direct_order_leaves_only_platform_fees_as_shop_debt() {
    let Some(c) = paid("direct_complete", 0).await else {
        return;
    };
    c.assert_ledger(PAID, 0, 0, PAID, 0).await;
    c.complete().await;
    c.assert_ledger(0, FEES, 0, 0, 0).await;
    assert_eq!(c.total_earned().await, 475_000);

    // Full refund after completion: the shop returns everything and owes no fees any more.
    let refund = c.refund(PAID).await;
    c.assert_ledger(PAID, 0, 0, 0, PAID).await;
    let foreign = c.settle_refund("shop-other", refund).await;
    assert!(matches!(foreign, Err(PaymentError::Forbidden(_))));
    c.settle_refund(SHOP, refund).await.unwrap();
    c.assert_ledger(0, 0, 0, 0, 0).await;
    assert_eq!(c.total_earned().await, 0);
}

#[tokio::test]
async fn cancelled_direct_order_is_refunded_by_the_shop() {
    let Some(c) = paid("direct_cancel", 0).await else {
        return;
    };
    let refund = c.refund(PAID).await;
    c.assert_ledger(PAID, 0, 0, 0, PAID).await;
    let listed = c.svc.list_direct_refunds(SHOP, &c.order).await.unwrap();
    assert_eq!(listed.len(), 1);
    assert!(listed[0].direct_to_shop);
    assert!(c
        .svc
        .list_direct_refunds("shop-other", &c.order)
        .await
        .unwrap()
        .is_empty());
    c.settle_refund(SHOP, refund).await.unwrap();
    c.assert_ledger(0, 0, 0, 0, 0).await;
}

#[tokio::test]
async fn partial_refunds_before_and_after_completion_close_the_direct_account() {
    let Some(c) = paid("direct_partial", 0).await else {
        return;
    };
    let first = c.refund(100_000).await;
    c.settle_refund(SHOP, first).await.unwrap();
    c.complete().await;
    c.assert_ledger(0, FEES, 0, 0, 0).await;
    let second = c.refund(50_000).await;
    c.settle_refund(SHOP, second).await.unwrap();
    c.assert_ledger(0, FEES, 0, 0, 0).await;
    assert_eq!(c.total_earned().await, 325_000);
}

#[tokio::test]
async fn buyer_borne_return_fee_is_owed_by_the_shop_that_withheld_it() {
    // Return before completion.
    let Some(c) = paid("direct_return_held", 0).await else {
        return;
    };
    let refund = c.refund(PAID - 20_000).await;
    c.settle_refund(SHOP, refund).await.unwrap();
    c.buyer_return_fee(20_000).await;
    c.assert_ledger(0, 20_000, 0, 0, 0).await;

    // Return after completion.
    let c = paid("direct_return_completed", 0).await.unwrap();
    c.complete().await;
    let refund = c.refund(PAID - 20_000).await;
    c.settle_refund(SHOP, refund).await.unwrap();
    c.buyer_return_fee(20_000).await;
    c.assert_ledger(0, 20_000, 0, 0, 0).await;
}

#[tokio::test]
async fn platform_discount_above_fees_is_paid_out_to_the_shop() {
    let Some(c) = paid("direct_subsidy", 100_000).await else {
        return;
    };
    c.complete().await;
    // Shop is owed 475,000 and received 430,000.
    c.assert_ledger(0, 0, 45_000, 0, 0).await;
}
