//! VietQR transferred straight to the shop's own bank account (`VIETQR_MODE=shop`, ADR-0013).

mod common;

use std::sync::Arc;

use axum::body::{to_bytes, Body};
use axum::http::{Request, StatusCode};
use chrono::Utc;
use serde_json::{json, Value};
use sqlx::postgres::PgPoolOptions;
use sqlx::{Executor, PgPool};
use tower::ServiceExt;
use uuid::Uuid;

use nexusmart_payment::config::{Config, VietQrMode};
use nexusmart_payment::domain::{
    vn_today, CreatePaymentInput, CreateRefundInput, PaymentMethod, RecordReturnShippingFeeInput,
    ReturnFeeBearer, SettleRefundInput, ShopAllocationInput, PROVIDER_SHOP_DIRECT,
};
use nexusmart_payment::error::PaymentError;
use nexusmart_payment::http::build_router;
use nexusmart_payment::ledger::get_ledger_summary;
use nexusmart_payment::metrics::Metrics;
use nexusmart_payment::service::PaymentService;
use nexusmart_payment::user_bank::StaticPayoutBankProvider;

const SHOP: &str = "shop-direct";
// Order: goods 500,000 + shipping 30,000, seller-borne platform fee 25,000.
const PAID: i64 = 530_000;
const FEES: i64 = 55_000;
/// Account of `ready_bank()`.
const ACCOUNT: &str = "19001234567016";
const SEPAY_KEY: &str = "sepay-key-for-tests-4f1c";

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
    cfg.sepay_api_token = SEPAY_KEY.to_string();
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

/// A pending direct payment and the SePay webhook for it.
struct Sepay {
    pool: PgPool,
    svc: PaymentService,
    code: String,
}

impl Sepay {
    async fn new(test: &str) -> Option<Self> {
        let (pool, svc) = service(test, ready_bank()).await?;
        let payment = svc
            .create_payment(order_input("o1", 0))
            .await
            .unwrap()
            .payment;
        Some(Self {
            pool,
            svc,
            code: payment.provider_order_code,
        })
    }

    async fn post(&self, key: &str, patch: Value) -> (StatusCode, Value) {
        post_sepay(&self.svc, &self.code, key, patch).await
    }

    /// Sends a webhook that SePay must not send again, and returns what became of it.
    async fn accepted(&self, patch: Value) -> String {
        let (status, body) = self.post(SEPAY_KEY, patch).await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["success"], json!(true), "{body}");
        body["status"].as_str().unwrap().to_string()
    }

    async fn count(&self, sql: &str) -> i64 {
        sqlx::query_scalar(sql).fetch_one(&self.pool).await.unwrap()
    }

    async fn status(&self) -> String {
        sqlx::query_scalar("SELECT status FROM payments")
            .fetch_one(&self.pool)
            .await
            .unwrap()
    }

    /// `confirmed` captures happened, and the platform neither owes nor queues anything.
    async fn assert_booked(&self, confirmed: i64) {
        assert_eq!(
            self.count("SELECT COUNT(*) FROM ledger_transactions").await,
            confirmed
        );
        assert_eq!(
            self.count(
                "SELECT COUNT(*) FROM outbox_events WHERE event_type <> 'payment.direct_pending'"
            )
            .await,
            confirmed
        );
        assert_eq!(self.count("SELECT COUNT(*) FROM refunds").await, 0);
        assert_eq!(
            self.count("SELECT COUNT(*) FROM reconciliation_queue")
                .await,
            0
        );
        let summary = get_ledger_summary(&self.pool, None).await.unwrap();
        assert!(summary.is_balanced);
        for (account, expected) in [
            (format!("seller_direct:{SHOP}"), PAID * confirmed),
            ("gateway_clearing".to_string(), 0),
        ] {
            let balance = summary
                .accounts
                .iter()
                .find(|a| a.account_id == account)
                .map_or(0, |a| a.balance_vnd);
            assert_eq!(balance, expected, "{account}");
        }
    }

    async fn webhooks(&self) -> i64 {
        self.count("SELECT COUNT(*) FROM webhook_events").await
    }
}

async fn post_sepay(
    svc: &PaymentService,
    code: &str,
    key: &str,
    patch: Value,
) -> (StatusCode, Value) {
    let mut body = json!({
        "id": 92704, "gateway": "Techcombank", "transactionDate": "2026-12-23 11:08:33",
        "accountNumber": ACCOUNT, "subAccount": "", "code": null,
        "content": format!("MBVCB.1.{code}FT26 chuyen tien"), "transferType": "in",
        "description": "", "transferAmount": PAID, "accumulated": 987_654_321, "referenceCode": ""
    });
    for (k, v) in patch.as_object().unwrap() {
        body[k] = v.clone();
    }
    let res = build_router(svc.clone(), common::test_auth())
        .oneshot(
            Request::post("/webhooks/vietqr")
                .header("content-type", "application/json")
                .header("authorization", format!("Apikey {key}"))
                .body(Body::from(body.to_string()))
                .unwrap(),
        )
        .await
        .unwrap();
    let status = res.status();
    let bytes = to_bytes(res.into_body(), 64 * 1024).await.unwrap();
    (
        status,
        serde_json::from_slice(&bytes).unwrap_or(Value::Null),
    )
}

#[tokio::test]
async fn sepay_confirms_a_direct_payment_exactly_once() {
    let Some(s) = Sepay::new("sepay_confirm").await else {
        return;
    };
    // SePay may deliver the same transfer several times at once.
    let results = futures_util::future::join_all((0..4).map(|_| s.accepted(json!({})))).await;
    assert_eq!(
        results.iter().filter(|r| *r == "processed").count(),
        1,
        "{results:?}"
    );
    for _ in 0..5 {
        assert_eq!(s.accepted(json!({})).await, "duplicate_ignored");
    }
    s.assert_booked(1).await;
    let (provider, tx_id, paid_at): (String, String, chrono::DateTime<Utc>) =
        sqlx::query_as("SELECT provider, provider_tx_id, paid_at FROM payments")
            .fetch_one(&s.pool)
            .await
            .unwrap();
    assert_eq!(provider, PROVIDER_SHOP_DIRECT);
    assert_eq!(tx_id, "shop-sepay:92704");
    assert_eq!(paid_at.to_rfc3339(), "2026-12-23T04:08:33+00:00");

    // Neither the balance nor the memo of the owner's account is kept.
    let stored: Value = sqlx::query_scalar("SELECT raw_payload FROM webhook_events")
        .fetch_one(&s.pool)
        .await
        .unwrap();
    assert!(!stored.to_string().contains("987654321"), "{stored}");
    assert!(!stored.to_string().contains("chuyen tien"), "{stored}");

    // The shop pressing the button afterwards changes nothing.
    s.svc.confirm_direct_payment("o1", SHOP, "t").await.unwrap();
    s.assert_booked(1).await;
}

#[tokio::test]
async fn sepay_after_the_shop_confirmed_by_hand_creates_no_refund() {
    let Some(s) = Sepay::new("sepay_after_manual").await else {
        return;
    };
    s.svc.confirm_direct_payment("o1", SHOP, "t").await.unwrap();
    assert_eq!(s.accepted(json!({})).await, "already_confirmed");
    s.assert_booked(1).await;
    assert_eq!(s.status().await, "succeeded");
}

#[tokio::test]
async fn sepay_and_the_shop_confirming_together_book_one_payment() {
    let Some(s) = Sepay::new("sepay_race").await else {
        return;
    };
    let (by_hand, by_sepay) = tokio::join!(
        s.svc.confirm_direct_payment("o1", SHOP, "t"),
        s.accepted(json!({}))
    );
    by_hand.unwrap();
    assert!(
        ["processed", "already_confirmed"].contains(&by_sepay.as_str()),
        "{by_sepay}"
    );
    s.assert_booked(1).await;
}

#[tokio::test]
async fn sepay_transfer_that_does_not_match_leaves_the_payment_to_the_shop() {
    let Some(s) = Sepay::new("sepay_mismatch").await else {
        return;
    };
    for (id, patch, expected) in [
        (1, json!({ "transferAmount": PAID - 1 }), "amount_mismatch"),
        (2, json!({ "transferAmount": PAID + 1 }), "amount_mismatch"),
        (
            3,
            json!({ "accountNumber": "19009999999999" }),
            "account_mismatch",
        ),
        (4, json!({ "accountNumber": "" }), "account_mismatch"),
        (5, json!({ "accountNumber": null }), "account_mismatch"),
    ] {
        let mut patch = patch;
        patch["id"] = json!(id);
        patch["transactionDate"] = Value::Null; // counts as received today
        assert_eq!(s.accepted(patch).await, expected);
    }
    assert_eq!(s.webhooks().await, 5);

    // Private or unrelated transfers leave no trace at all.
    for patch in [
        json!({ "id": 6, "transferType": "out" }),
        json!({ "id": 7, "content": "tien an trua" }),
        json!({ "id": 8, "content": "NM0000000000" }),
    ] {
        assert_eq!(s.accepted(patch).await, "ignored");
    }
    assert_eq!(s.webhooks().await, 5);

    // Reconciliation must not take these for platform money and queue them for a refund.
    let report = s
        .svc
        .run_reconciliation(vn_today(Utc::now()), None)
        .await
        .unwrap();
    assert!(report.items.is_empty(), "{:?}", report.items);
    assert_eq!(s.status().await, "pending");
    s.assert_booked(0).await;

    s.svc.confirm_direct_payment("o1", SHOP, "t").await.unwrap();
    s.assert_booked(1).await;
}

#[tokio::test]
async fn sepay_transfer_for_a_closed_payment_books_nothing() {
    for (test, sql) in [
        ("sepay_expired", "UPDATE payments SET status = 'expired'"),
        (
            "sepay_cancelled",
            "UPDATE payments SET status = 'cancelled'",
        ),
        (
            "sepay_superseded",
            "UPDATE payments SET status = 'superseded'",
        ),
        (
            "sepay_allocation_cancelled",
            "UPDATE payment_shop_allocations SET escrow_status = 'cancelled'",
        ),
    ] {
        let Some(s) = Sepay::new(test).await else {
            return;
        };
        sqlx::query(sql).execute(&s.pool).await.unwrap();
        let before = s.status().await;
        assert_eq!(s.accepted(json!({})).await, "payment_closed", "{test}");
        assert_eq!(s.accepted(json!({})).await, "duplicate_ignored", "{test}");
        assert_eq!(s.status().await, before, "{test}");
        s.assert_booked(0).await;
    }
}

#[tokio::test]
async fn sepay_webhook_needs_the_real_key_and_a_valid_body() {
    let Some(s) = Sepay::new("sepay_auth").await else {
        return;
    };
    for key in ["", "wrong", "sandbox-sepay-token"] {
        let (status, _) = s.post(key, json!({})).await;
        assert_eq!(status, StatusCode::UNAUTHORIZED, "{key}");
    }
    for patch in [json!({ "id": null }), json!({ "transferAmount": 0 })] {
        let (status, _) = s.post(SEPAY_KEY, patch).await;
        assert_eq!(status, StatusCode::BAD_REQUEST);
    }

    // The key committed to the repository never works, also outside APP_ENV=production.
    let mut cfg = s.svc.config().clone();
    assert!(!cfg.is_production());
    cfg.sepay_api_token = "sandbox-sepay-token".to_string();
    let svc = PaymentService::new(s.pool.clone(), cfg, Metrics::new());
    let (status, _) = post_sepay(&svc, &s.code, "sandbox-sepay-token", json!({})).await;
    assert_eq!(status, StatusCode::SERVICE_UNAVAILABLE);

    assert_eq!(s.webhooks().await, 0);
    s.assert_booked(0).await;
    assert_eq!(s.status().await, "pending");
}
