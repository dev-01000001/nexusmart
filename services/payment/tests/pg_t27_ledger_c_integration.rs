mod common;

use std::time::Duration;

use base64::engine::general_purpose::STANDARD;
use base64::Engine;
use chrono::Utc;
use serde_json::json;
use sqlx::postgres::PgPoolOptions;
use sqlx::{Executor, PgPool};
use tokio::sync::OnceCell;
use uuid::Uuid;

use nexusmart_payment::config::{AppEnv, Config, VietQrMode, ZaloPayConfig};
use nexusmart_payment::domain::{
    order_cancel_refund_key, order_cancel_surcharge_refund_key, ChannelAttribution,
    CreatePaymentInput, CreateRefundInput, ListSellerLedgerFilter, PaymentMethod,
    RecordReturnShippingFeeInput, ReturnFeeBearer, ShopAllocationInput,
};
use nexusmart_payment::error::PaymentError;
use nexusmart_payment::ledger::{
    account_seller_available, account_seller_pending, build_escrow_release_tx,
    build_escrow_settle_tx, post_transaction, ACCOUNT_ESCROW_LIABILITY,
    ACCOUNT_PLATFORM_FEE_REVENUE, ACCOUNT_PLATFORM_PROMO_EXPENSE, ACCOUNT_REFUND_PAYABLE,
    ACCOUNT_SHIPPING_FEE_PAYABLE,
};
use nexusmart_payment::metrics::Metrics;
use nexusmart_payment::service::PaymentService;

static EXT_INIT: OnceCell<()> = OnceCell::const_new();

struct TestDb {
    pool: PgPool,
    admin_url: String,
    schema: String,
}

impl TestDb {
    async fn setup(test_name: &str) -> Option<Self> {
        let db_url = std::env::var("TEST_PAYMENT_DB_URL")
            .ok()
            .filter(|v| !v.trim().is_empty())
            .or_else(|| {
                std::env::var("PAYMENT_TEST_DATABASE_URL")
                    .ok()
                    .filter(|v| !v.trim().is_empty())
            });
        let Some(db_url) = db_url else {
            eprintln!("skipping {test_name}: TEST_PAYMENT_DB_URL not set");
            return None;
        };

        EXT_INIT
            .get_or_init(|| async {
                let base = PgPoolOptions::new()
                    .max_connections(2)
                    .acquire_timeout(Duration::from_secs(10))
                    .connect(&db_url)
                    .await
                    .expect("connect base TEST_PAYMENT_DB_URL");
                let mut conn = base.acquire().await.expect("acquire base conn");
                sqlx::query("SELECT pg_advisory_lock(88442727)")
                    .execute(&mut *conn)
                    .await
                    .expect("advisory lock");
                sqlx::query("CREATE EXTENSION IF NOT EXISTS pgcrypto")
                    .execute(&mut *conn)
                    .await
                    .expect("create pgcrypto");
                sqlx::query("SELECT pg_advisory_unlock(88442727)")
                    .execute(&mut *conn)
                    .await
                    .expect("advisory unlock");
                drop(conn);
                base.close().await;
            })
            .await;

        let schema = format!("payt27_{}", Uuid::new_v4().simple());
        let base = PgPoolOptions::new()
            .max_connections(2)
            .acquire_timeout(Duration::from_secs(10))
            .connect(&db_url)
            .await
            .expect("connect admin pool");
        sqlx::query(&format!("CREATE SCHEMA {schema}"))
            .execute(&base)
            .await
            .expect("create isolated schema");
        base.close().await;

        let schema_for_hook = schema.clone();
        let pool = PgPoolOptions::new()
            .max_connections(8)
            .acquire_timeout(Duration::from_secs(15))
            .after_connect(move |conn, _meta| {
                let s = schema_for_hook.clone();
                Box::pin(async move {
                    conn.execute(format!("SET search_path TO {s}, public").as_str())
                        .await?;
                    Ok(())
                })
            })
            .connect(&db_url)
            .await
            .expect("connect isolated pool");

        sqlx::migrate!("./migrations")
            .run(&pool)
            .await
            .expect("run migrations in isolated schema");

        Some(Self {
            pool,
            admin_url: db_url,
            schema,
        })
    }

    fn base_config(&self) -> Config {
        let mut cfg = Config::from_env();
        cfg.app_env = AppEnv::Development;
        cfg.vietqr_mode = VietQrMode::Mock;
        cfg.webhook_secret = "pg-t27-ledger-c-webhook-secret".to_string();
        cfg.payment_credentials_key = STANDARD.encode([0x77; 32]);
        cfg.zalopay = ZaloPayConfig::mock_default();
        cfg.seller_hold_hours = 0;
        common::apply_test_auth_config(&mut cfg);
        cfg
    }

    async fn cleanup(self) {
        self.pool.close().await;
        if let Ok(base) = PgPoolOptions::new()
            .max_connections(2)
            .connect(&self.admin_url)
            .await
        {
            let _ = sqlx::query(&format!("DROP SCHEMA IF EXISTS {} CASCADE", self.schema))
                .execute(&base)
                .await;
            base.close().await;
        }
    }
}

fn single_alloc(
    order_id: &str,
    shop_id: &str,
    subtotal: i64,
    commission: i64,
    ship: i64,
) -> Vec<ShopAllocationInput> {
    vec![ShopAllocationInput {
        order_id: Some(order_id.to_string()),
        order_code: Some(format!(
            "NM-20261213-{}",
            &order_id[..order_id.len().min(8)]
        )),
        shop_id: shop_id.to_string(),
        subtotal_vnd: subtotal,
        commission_vnd: commission,
        shipping_fee_vnd: ship,
        platform_discount_vnd: 0,
        sales_channel: "STOREFRONT".to_string(),
        storefront_shop_id: shop_id.to_string(),
    }]
}

async fn acct_bal(svc: &PaymentService, account_id: &str) -> i64 {
    svc.get_ledger_summary(None)
        .await
        .expect("ledger summary")
        .accounts
        .into_iter()
        .find(|a| a.account_id == account_id)
        .map(|a| a.balance_vnd)
        .unwrap_or(0)
}

async fn confirm_vietqr(svc: &PaymentService, payment_id: Uuid, grp_id: &str, amount_vnd: i64) {
    let wh = json!({
        "provider": "vietqr_mock",
        "provider_tx_id": format!("TX-T27-{}", Uuid::new_v4()),
        "payment_id": payment_id.to_string(),
        "order_id": grp_id,
        "amount_vnd": amount_vnd,
        "status": "SUCCEEDED",
        "occurred_at": Utc::now().to_rfc3339(),
    });
    svc.process_verified_webhook(
        serde_json::from_value(wh.clone()).unwrap(),
        wh,
        "vietqr_mock",
        "tr-t27-wh",
    )
    .await
    .unwrap();
}

#[allow(clippy::too_many_arguments)]
async fn create_paid_order_and_surcharge(
    svc: &PaymentService,
    order_id: &str,
    shop_id: &str,
    subtotal: i64,
    commission: i64,
    orig_ship: i64,
    surcharge_ref: &str,
    surcharge_alloc_order_id: &str,
    surcharge_vnd: i64,
) -> (Uuid, Uuid) {
    let grp_id = format!("grp-{order_id}");
    let p1_amount = subtotal + orig_ship;
    let p1 = svc
        .create_payment(CreatePaymentInput {
            order_group_id: grp_id.clone(),
            order_id: grp_id.clone(),
            user_id: "buyer-t27".to_string(),
            amount_vnd: p1_amount,
            method: PaymentMethod::VietQr,
            shop_allocations: single_alloc(order_id, shop_id, subtotal, commission, orig_ship),
            expires_at: None,
            idempotency_key: Some(format!("pay-{order_id}")),
            supersede_previous: false,
            sales_channel: "STOREFRONT".to_string(),
            storefront_shop_id: shop_id.to_string(),
            trace_id: "tr-t27-p1".to_string(),
        })
        .await
        .unwrap();
    confirm_vietqr(svc, p1.payment.id, &grp_id, p1_amount).await;

    let p2 = svc
        .create_payment(CreatePaymentInput {
            order_group_id: surcharge_ref.to_string(),
            order_id: surcharge_ref.to_string(),
            user_id: "buyer-t27".to_string(),
            amount_vnd: surcharge_vnd,
            method: PaymentMethod::VietQr,
            shop_allocations: single_alloc(surcharge_alloc_order_id, shop_id, 0, 0, surcharge_vnd),
            expires_at: None,
            idempotency_key: Some(surcharge_ref.to_string()),
            supersede_previous: false,
            sales_channel: "STOREFRONT".to_string(),
            storefront_shop_id: shop_id.to_string(),
            trace_id: "tr-t27-p2".to_string(),
        })
        .await
        .unwrap();
    confirm_vietqr(svc, p2.payment.id, surcharge_ref, surcharge_vnd).await;

    (p1.payment.id, p2.payment.id)
}

/// Invariant 1 (REF-01): Cancelling a paid online order with a paid prepaid address surcharge:
/// - Sync `CreateRefund` for P1 + P2 then async `order.cancelled` -> full P1+P2 refunded,
///   no double refund, `escrow_liability == 0`, both allocations & payments `'refunded'`.
/// - Async `order.cancelled` FIRST (with new surcharge + legacy surcharge via `surcharge_refs` +
///   pending surcharge) then sync `CreateRefund` replay -> all replays return `already_existed`,
///   pending surcharge is `'cancelled'`, `escrow_liability == 0`.
#[tokio::test]
async fn pg_t27_inv1_cancel_paid_order_with_surcharge_sync_and_async_dedup() {
    let Some(db) = TestDb::setup("pg_t27_inv1_cancel").await else {
        return;
    };
    let svc = PaymentService::new(db.pool.clone(), db.base_config(), Metrics::new());

    // Case A: Sync CreateRefund FIRST, then async order.cancelled.
    let ord_a = "ord-t27-can-a";
    let sur_a = "address-surcharge:ch-can-a";
    let (p1_a, p2_a) = create_paid_order_and_surcharge(
        &svc, ord_a, "shop-can", 180_000, 9_000, 20_000, sur_a, ord_a, 25_000,
    )
    .await;
    assert_eq!(acct_bal(&svc, ACCOUNT_ESCROW_LIABILITY).await, 225_000);

    // GetPayment(order_id = ord_a) must still return primary P1 (not newer surcharge P2).
    let got_p1 = svc
        .get_payment(None, None, Some(ord_a))
        .await
        .expect("get_payment by order_id");
    assert_eq!(got_p1.payment.id, p1_a);

    let r1 = svc
        .create_refund(CreateRefundInput {
            payment_id: Some(p1_a),
            order_id: ord_a.to_string(),
            amount_vnd: 200_000,
            reason: "buyer_cancelled".to_string(),
            idempotency_key: order_cancel_refund_key(ord_a),
            created_by_service: true,
            require_approval_if_large: false,
            requested_by: None,
            trace_id: "tr-can-a-1".to_string(),
        })
        .await
        .unwrap();
    assert!(!r1.already_existed);

    let r2 = svc
        .create_refund(CreateRefundInput {
            payment_id: Some(p2_a),
            order_id: sur_a.to_string(),
            amount_vnd: 25_000,
            reason: "buyer_cancelled".to_string(),
            idempotency_key: order_cancel_surcharge_refund_key(ord_a, p2_a),
            created_by_service: true,
            require_approval_if_large: false,
            requested_by: None,
            trace_id: "tr-can-a-2".to_string(),
        })
        .await
        .unwrap();
    assert!(!r2.already_existed);
    assert_eq!(acct_bal(&svc, ACCOUNT_ESCROW_LIABILITY).await, 0);
    assert_eq!(acct_bal(&svc, ACCOUNT_REFUND_PAYABLE).await, 225_000);

    // Async order.cancelled arriving afterward must be a clean no-op.
    assert!(svc
        .process_order_cancelled_event_with_surcharges(
            "ev-can-a",
            ord_a,
            &[sur_a.to_string()],
            "tr-can-a-ev",
        )
        .await
        .unwrap());
    assert_eq!(acct_bal(&svc, ACCOUNT_ESCROW_LIABILITY).await, 0);
    assert_eq!(acct_bal(&svc, ACCOUNT_REFUND_PAYABLE).await, 225_000);

    // Case B: Async order.cancelled FIRST (new P2 + legacy P3 via surcharge_refs + pending P4).
    let ord_b = "ord-t27-can-b";
    let sur_b_new = "address-surcharge:ch-can-b-new";
    let sur_b_leg = "address-surcharge:ch-can-b-leg";
    let sur_b_pend = "address-surcharge:ch-can-b-pend";
    let (p1_b, p2_b) = create_paid_order_and_surcharge(
        &svc, ord_b, "shop-can", 100_000, 5_000, 20_000, sur_b_new, ord_b, 15_000,
    )
    .await;
    // Legacy surcharge stored with synthetic alloc.order_id = sur_b_leg.
    let p3_b = svc
        .create_payment(CreatePaymentInput {
            order_group_id: sur_b_leg.to_string(),
            order_id: sur_b_leg.to_string(),
            user_id: "buyer-t27".to_string(),
            amount_vnd: 10_000,
            method: PaymentMethod::VietQr,
            shop_allocations: single_alloc(sur_b_leg, "shop-can", 0, 0, 10_000),
            expires_at: None,
            idempotency_key: Some(sur_b_leg.to_string()),
            supersede_previous: false,
            sales_channel: "STOREFRONT".to_string(),
            storefront_shop_id: "shop-can".to_string(),
            trace_id: "tr-can-b-p3".to_string(),
        })
        .await
        .unwrap();
    confirm_vietqr(&svc, p3_b.payment.id, sur_b_leg, 10_000).await;
    // Pending (unpaid) surcharge intent sharing real order_id.
    let p4_b = svc
        .create_payment(CreatePaymentInput {
            order_group_id: sur_b_pend.to_string(),
            order_id: sur_b_pend.to_string(),
            user_id: "buyer-t27".to_string(),
            amount_vnd: 5_000,
            method: PaymentMethod::VietQr,
            shop_allocations: single_alloc(ord_b, "shop-can", 0, 0, 5_000),
            expires_at: None,
            idempotency_key: Some(sur_b_pend.to_string()),
            supersede_previous: false,
            sales_channel: "STOREFRONT".to_string(),
            storefront_shop_id: "shop-can".to_string(),
            trace_id: "tr-can-b-p4".to_string(),
        })
        .await
        .unwrap();

    assert_eq!(acct_bal(&svc, ACCOUNT_ESCROW_LIABILITY).await, 145_000);

    assert!(svc
        .process_order_cancelled_event_with_surcharges(
            "ev-can-b",
            ord_b,
            &[sur_b_new.to_string(), sur_b_leg.to_string()],
            "tr-can-b-ev",
        )
        .await
        .unwrap());

    assert_eq!(acct_bal(&svc, ACCOUNT_ESCROW_LIABILITY).await, 0);
    assert_eq!(
        acct_bal(&svc, ACCOUNT_REFUND_PAYABLE).await,
        225_000 + 145_000
    );
    assert_eq!(
        svc.get_payment(Some(p1_b), None, None)
            .await
            .unwrap()
            .payment
            .status,
        "refunded"
    );
    assert_eq!(
        svc.get_payment(Some(p2_b), None, None)
            .await
            .unwrap()
            .payment
            .status,
        "refunded"
    );
    assert_eq!(
        svc.get_payment(Some(p3_b.payment.id), None, None)
            .await
            .unwrap()
            .payment
            .status,
        "refunded"
    );
    assert_eq!(
        svc.get_payment(Some(p4_b.payment.id), None, None)
            .await
            .unwrap()
            .payment
            .status,
        "cancelled"
    );

    // Sync CreateRefund replay from order service must deduplicate cleanly on all 3 paid legs.
    for (pid, oid, amt, key) in [
        (
            p1_b,
            ord_b.to_string(),
            120_000,
            order_cancel_refund_key(ord_b),
        ),
        (
            p2_b,
            sur_b_new.to_string(),
            15_000,
            order_cancel_surcharge_refund_key(ord_b, p2_b),
        ),
        (
            p3_b.payment.id,
            sur_b_leg.to_string(),
            10_000,
            order_cancel_surcharge_refund_key(ord_b, p3_b.payment.id),
        ),
    ] {
        let replay = svc
            .create_refund(CreateRefundInput {
                payment_id: Some(pid),
                order_id: oid,
                amount_vnd: amt,
                reason: "buyer_cancelled".to_string(),
                idempotency_key: key,
                created_by_service: true,
                require_approval_if_large: false,
                requested_by: None,
                trace_id: "tr-can-b-replay".to_string(),
            })
            .await
            .unwrap();
        assert!(
            replay.already_existed,
            "expected idempotent replay for {pid}"
        );
    }
    assert!(svc.get_ledger_summary(None).await.unwrap().is_balanced);
    db.cleanup().await;
}

/// Invariant 2 & 3 (REF-01):
/// - Full return with BUYER return shipping fee spanning remaining escrow across BOTH P1 and P2:
///   P1=200k refunded 185k (leaves 15k), P2=15k refunded 0 (leaves 15k), BUYER fee=30k ->
///   debited 30k from escrow_liability (0 platform_promo_expense), shipping_fee_payable=30k,
///   BOTH P1 and P2 allocations & payments `'refunded'`, `escrow_liability == 0`.
/// - Partial return with surcharge: caps strictly enforced (`P1 + P2` never exceeded), remainder
///   settles cleanly on `order.completed` leaving `escrow_liability == 0`.
#[tokio::test]
async fn pg_t27_inv2_inv3_full_and_partial_returns_with_surcharge_and_buyer_fee() {
    let Some(db) = TestDb::setup("pg_t27_inv2_inv3").await else {
        return;
    };
    let svc = PaymentService::new(db.pool.clone(), db.base_config(), Metrics::new());

    // Part A: Full return with BUYER return shipping fee spanning P1 + P2.
    let ord_full = "ord-t27-ret-full";
    let sur_full = "address-surcharge:ch-ret-full";
    let (p1_f, p2_f) = create_paid_order_and_surcharge(
        &svc, ord_full, "shop-ret", 180_000, 9_000, 20_000, sur_full, ord_full, 15_000,
    )
    .await;

    // Order withholds 30k BUYER return fee from 215k total -> refunds 185k from P1 (leaving 15k on P1 + 15k on P2).
    svc.create_refund(CreateRefundInput {
        payment_id: Some(p1_f),
        order_id: ord_full.to_string(),
        amount_vnd: 185_000,
        reason: "full_return".to_string(),
        idempotency_key: format!("order-return-refund:{ord_full}"),
        created_by_service: true,
        require_approval_if_large: false,
        requested_by: None,
        trace_id: "tr-ret-full-1".to_string(),
    })
    .await
    .unwrap();

    svc.record_return_shipping_fee(RecordReturnShippingFeeInput {
        return_id: "ret-full-1".to_string(),
        order_id: ord_full.to_string(),
        shop_id: "shop-ret".to_string(),
        fee_vnd: 30_000,
        bearer: ReturnFeeBearer::Buyer,
        buyer_withheld_vnd: Some(30_000),
        trace_id: "tr-ret-full-fee".to_string(),
    })
    .await
    .unwrap();

    assert_eq!(acct_bal(&svc, ACCOUNT_ESCROW_LIABILITY).await, 0);
    assert_eq!(acct_bal(&svc, ACCOUNT_SHIPPING_FEE_PAYABLE).await, 30_000);
    assert_eq!(acct_bal(&svc, ACCOUNT_PLATFORM_PROMO_EXPENSE).await, 0);
    assert_eq!(
        svc.get_payment(Some(p1_f), None, None)
            .await
            .unwrap()
            .payment
            .status,
        "refunded"
    );
    assert_eq!(
        svc.get_payment(Some(p2_f), None, None)
            .await
            .unwrap()
            .payment
            .status,
        "refunded"
    );

    // Part B: Partial return spanning P1 + P2, rejecting cap overflow, then settling remaining 5k on P2.
    let ord_part = "ord-t27-ret-part";
    let sur_part = "address-surcharge:ch-ret-part";
    let (p1_p, p2_p) = create_paid_order_and_surcharge(
        &svc, ord_part, "shop-ret", 180_000, 9_000, 20_000, sur_part, ord_part, 15_000,
    )
    .await;

    svc.create_refund(CreateRefundInput {
        payment_id: Some(p1_p),
        order_id: ord_part.to_string(),
        amount_vnd: 200_000,
        reason: "partial_return_leg1".to_string(),
        idempotency_key: format!("order-return-refund:{ord_part}:rr1"),
        created_by_service: true,
        require_approval_if_large: false,
        requested_by: None,
        trace_id: "tr-ret-part-1".to_string(),
    })
    .await
    .unwrap();
    svc.create_refund(CreateRefundInput {
        payment_id: Some(p2_p),
        order_id: sur_part.to_string(),
        amount_vnd: 10_000,
        reason: "partial_return_leg2".to_string(),
        idempotency_key: format!("order-return-refund:{ord_part}:rr1:{p2_p}"),
        created_by_service: true,
        require_approval_if_large: false,
        requested_by: None,
        trace_id: "tr-ret-part-2".to_string(),
    })
    .await
    .unwrap();

    // Attempting 6k more on P2 (remaining cap is 5k) must fail with FailedPrecondition (RefundExceedsPaid).
    let over_err = svc
        .create_refund(CreateRefundInput {
            payment_id: Some(p2_p),
            order_id: sur_part.to_string(),
            amount_vnd: 6_000,
            reason: "over_refund".to_string(),
            idempotency_key: format!("order-return-refund:{ord_part}:over"),
            created_by_service: true,
            require_approval_if_large: false,
            requested_by: None,
            trace_id: "tr-ret-part-over".to_string(),
        })
        .await
        .unwrap_err();
    assert!(
        matches!(over_err, PaymentError::FailedPrecondition(_)),
        "expected FailedPrecondition for over-refund on P2, got {over_err:?}"
    );

    // Completing order settles the remaining 5k on P2 to shipping_fee_payable.
    svc.process_order_completed_event_with_surcharges(
        "ev-comp-part",
        ord_part,
        Some("NM-PART"),
        Some(180_000),
        &[sur_part.to_string()],
        "tr-comp-part",
    )
    .await
    .unwrap();
    assert_eq!(acct_bal(&svc, ACCOUNT_ESCROW_LIABILITY).await, 0);
    assert_eq!(acct_bal(&svc, ACCOUNT_SHIPPING_FEE_PAYABLE).await, 35_000);
    assert!(svc.get_ledger_summary(None).await.unwrap().is_balanced);
    db.cleanup().await;
}

/// Invariant 4 (ESC-02): Completing an order with BOTH a new surcharge (`alloc.order_id = O1`) and
/// a legacy surcharge (`alloc.order_id = "address-surcharge:..."`, passed via `surcharge_refs`)
/// settles ALL allocations (`Debit escrow_liability / Credit shipping_fee_payable` for surcharges),
/// brings `escrow_liability` to 0, keeps `shop_discount_vnd == 0` on surcharges while preserving
/// P1's `shop_discount_vnd` in `list_seller_ledger`, and releases escrow cleanly.
#[tokio::test]
async fn pg_t27_inv4_order_completed_settles_primary_and_surcharges_and_preserves_shop_discount() {
    let Some(db) = TestDb::setup("pg_t27_inv4_complete").await else {
        return;
    };
    let svc = PaymentService::new(db.pool.clone(), db.base_config(), Metrics::new());

    let ord_id = "ord-t27-comp-1";
    let shop_id = "shop-t27-comp";
    let sur_new = "address-surcharge:ch-comp-new";
    let sur_leg = "address-surcharge:ch-comp-leg";

    let (p1_id, p2_id) = create_paid_order_and_surcharge(
        &svc, ord_id, shop_id, 180_000, 9_000, 20_000, sur_new, ord_id, 15_000,
    )
    .await;
    // Also add a legacy pre-deploy surcharge (`alloc.order_id = sur_leg`).
    let p3 = svc
        .create_payment(CreatePaymentInput {
            order_group_id: sur_leg.to_string(),
            order_id: sur_leg.to_string(),
            user_id: "buyer-t27".to_string(),
            amount_vnd: 10_000,
            method: PaymentMethod::VietQr,
            shop_allocations: single_alloc(sur_leg, shop_id, 0, 0, 10_000),
            expires_at: None,
            idempotency_key: Some(sur_leg.to_string()),
            supersede_previous: false,
            sales_channel: "STOREFRONT".to_string(),
            storefront_shop_id: shop_id.to_string(),
            trace_id: "tr-comp-p3".to_string(),
        })
        .await
        .unwrap();
    confirm_vietqr(&svc, p3.payment.id, sur_leg, 10_000).await;
    assert_eq!(acct_bal(&svc, ACCOUNT_ESCROW_LIABILITY).await, 225_000);

    // Gross subtotal = 210,000 -> shop_discount = 30,000 on P1 ONLY (surcharges must stay 0).
    svc.process_order_completed_event_with_surcharges(
        "ev-comp-1",
        ord_id,
        Some("NM-COMP-1"),
        Some(210_000),
        &[sur_new.to_string(), sur_leg.to_string()],
        "tr-comp-1",
    )
    .await
    .unwrap();

    assert_eq!(acct_bal(&svc, ACCOUNT_ESCROW_LIABILITY).await, 0);
    assert_eq!(
        acct_bal(&svc, &account_seller_pending(shop_id)).await,
        171_000
    );
    assert_eq!(acct_bal(&svc, ACCOUNT_PLATFORM_FEE_REVENUE).await, 9_000);
    assert_eq!(acct_bal(&svc, ACCOUNT_SHIPPING_FEE_PAYABLE).await, 45_000);

    // Verify shop_discount_vnd per allocation.
    let p1_disc: i64 = sqlx::query_scalar(
        "SELECT shop_discount_vnd FROM payment_shop_allocations WHERE payment_id = $1",
    )
    .bind(p1_id)
    .fetch_one(&db.pool)
    .await
    .unwrap();
    let p2_disc: i64 = sqlx::query_scalar(
        "SELECT shop_discount_vnd FROM payment_shop_allocations WHERE payment_id = $1",
    )
    .bind(p2_id)
    .fetch_one(&db.pool)
    .await
    .unwrap();
    let p3_disc: i64 = sqlx::query_scalar(
        "SELECT shop_discount_vnd FROM payment_shop_allocations WHERE payment_id = $1",
    )
    .bind(p3.payment.id)
    .fetch_one(&db.pool)
    .await
    .unwrap();
    assert_eq!(p1_disc, 30_000);
    assert_eq!(p2_disc, 0);
    assert_eq!(p3_disc, 0);

    // Verify list_seller_ledger still displays P1's shop_discount_vnd (30,000) rather than P2's 0.
    let ledger_list = svc
        .list_seller_ledger(ListSellerLedgerFilter {
            shop_id: Some(shop_id.to_string()),
            reference_type: Some("escrow_settle".to_string()),
            account_filter: None,
            page: 1,
            page_size: 20,
        })
        .await
        .unwrap();
    assert_eq!(ledger_list.entries.len(), 1);
    assert!(
        ledger_list.entries[0].description.contains("30.000")
            || ledger_list.entries[0].description.contains("30,000")
            || ledger_list.entries[0].description.contains("30000"),
        "expected seller ledger description to reflect P1 shop_discount_vnd=30000, got: {}",
        ledger_list.entries[0].description
    );

    // Release escrow moves P1 + P2 to 'released' and seller_pending -> seller_available.
    let rel = svc.release_escrow(ord_id, Some(shop_id)).await.unwrap();
    assert!(rel.released);
    assert_eq!(rel.released_amount_vnd, 171_000);
    assert_eq!(acct_bal(&svc, &account_seller_pending(shop_id)).await, 0);
    assert_eq!(
        acct_bal(&svc, &account_seller_available(shop_id)).await,
        171_000
    );

    // Matured hold sweep releases legacy P3 allocation cleanly too.
    let matured = svc.release_matured_escrow_holds().await.unwrap();
    assert_eq!(matured, 1);

    let unreleased: i64 = sqlx::query_scalar(
        "SELECT COUNT(*)::BIGINT FROM payment_shop_allocations WHERE escrow_status <> 'released'",
    )
    .fetch_one(&db.pool)
    .await
    .unwrap();
    assert_eq!(unreleased, 0);
    assert!(svc.get_ledger_summary(None).await.unwrap().is_balanced);
    db.cleanup().await;
}

/// Invariant 5 (IDEM-01 + Upgrade safety):
/// - Subcase A: Two allocations sharing `(order_id, shop_id)` with positive `seller_net_vnd` BOTH
///   settle AND BOTH release without idempotency key collision.
/// - Subcase B: Pre-existing pre-deploy legacy ledger rows (`escrow-settle:{ord}:{shop}` and
///   `escrow-release:{ord}:{shop}`) suppress re-posting for the primary allocation (no double post)
///   while still allowing a new surcharge allocation sharing `ord` to settle cleanly.
#[tokio::test]
async fn pg_t27_inv5_idem01_multi_alloc_settle_release_and_legacy_upgrade_guard() {
    let Some(db) = TestDb::setup("pg_t27_inv5_idem01").await else {
        return;
    };
    let svc = PaymentService::new(db.pool.clone(), db.base_config(), Metrics::new());

    // Subcase A: Two allocations on same (order_id, shop_id), both with seller_net > 0.
    let ord_a = "ord-t27-idem-a";
    let shop_a = "shop-t27-idem-a";
    let p1 = svc
        .create_payment(CreatePaymentInput {
            order_group_id: "grp-idem-a-1".to_string(),
            order_id: "grp-idem-a-1".to_string(),
            user_id: "buyer-t27".to_string(),
            amount_vnd: 100_000,
            method: PaymentMethod::VietQr,
            shop_allocations: single_alloc(ord_a, shop_a, 100_000, 5_000, 0),
            expires_at: None,
            idempotency_key: Some("idem-a-1".to_string()),
            supersede_previous: false,
            sales_channel: "STOREFRONT".to_string(),
            storefront_shop_id: shop_a.to_string(),
            trace_id: "tr-idem-a-1".to_string(),
        })
        .await
        .unwrap();
    confirm_vietqr(&svc, p1.payment.id, "grp-idem-a-1", 100_000).await;

    let p2 = svc
        .create_payment(CreatePaymentInput {
            order_group_id: "grp-idem-a-2".to_string(),
            order_id: "grp-idem-a-2".to_string(),
            user_id: "buyer-t27".to_string(),
            amount_vnd: 50_000,
            method: PaymentMethod::VietQr,
            shop_allocations: single_alloc(ord_a, shop_a, 50_000, 5_000, 0),
            expires_at: None,
            idempotency_key: Some("idem-a-2".to_string()),
            supersede_previous: false,
            sales_channel: "STOREFRONT".to_string(),
            storefront_shop_id: shop_a.to_string(),
            trace_id: "tr-idem-a-2".to_string(),
        })
        .await
        .unwrap();
    confirm_vietqr(&svc, p2.payment.id, "grp-idem-a-2", 50_000).await;

    assert_eq!(svc.settle_order_to_pending(ord_a).await.unwrap(), 2);
    assert_eq!(acct_bal(&svc, ACCOUNT_ESCROW_LIABILITY).await, 0);
    assert_eq!(
        acct_bal(&svc, &account_seller_pending(shop_a)).await,
        140_000
    );
    assert_eq!(acct_bal(&svc, ACCOUNT_PLATFORM_FEE_REVENUE).await, 10_000);

    let rel_a = svc.release_escrow(ord_a, Some(shop_a)).await.unwrap();
    assert_eq!(rel_a.released_amount_vnd, 140_000);
    assert_eq!(acct_bal(&svc, &account_seller_pending(shop_a)).await, 0);
    assert_eq!(
        acct_bal(&svc, &account_seller_available(shop_a)).await,
        140_000
    );

    // Subcase B: Upgrade safety with pre-deploy legacy keys already in ledger_transactions.
    let ord_b = "ord-t27-idem-b";
    let shop_b = "shop-t27-idem-b";
    let sur_b = "address-surcharge:ch-idem-b";
    let (_p1_b, _p2_b) = create_paid_order_and_surcharge(
        &svc, ord_b, shop_b, 180_000, 9_000, 20_000, sur_b, ord_b, 15_000,
    )
    .await;

    // Simulate pre-deploy state: legacy `escrow-settle:{ord_b}:{shop_b}` AND
    // `escrow-release:{ord_b}:{shop_b}` were ALREADY posted for P1 before deploy.
    let ch_b = ChannelAttribution::from_parts("STOREFRONT", shop_b).unwrap();
    let mut tx = db.pool.begin().await.unwrap();
    let legacy_settle = build_escrow_settle_tx(
        ord_b,
        shop_b,
        200_000,
        0,
        171_000,
        9_000,
        20_000,
        ch_b.clone(),
    )
    .unwrap();
    assert!(post_transaction(&mut tx, &legacy_settle)
        .await
        .unwrap()
        .is_some());
    let legacy_release = build_escrow_release_tx(ord_b, shop_b, 171_000, ch_b).unwrap();
    assert!(post_transaction(&mut tx, &legacy_release)
        .await
        .unwrap()
        .is_some());
    tx.commit().await.unwrap();

    // Escrow still holds 15,000 VND from P2; seller_available already holds 171,000 VND from P1.
    assert_eq!(acct_bal(&svc, ACCOUNT_ESCROW_LIABILITY).await, 15_000);
    assert_eq!(
        acct_bal(&svc, &account_seller_available(shop_b)).await,
        171_000
    );

    // Post-deploy settle_order_to_pending MUST NOT double-post P1, yet MUST settle P2 (15k)!
    assert_eq!(svc.settle_order_to_pending(ord_b).await.unwrap(), 2);
    assert_eq!(acct_bal(&svc, ACCOUNT_ESCROW_LIABILITY).await, 0);
    assert_eq!(acct_bal(&svc, &account_seller_pending(shop_b)).await, 0);
    assert_eq!(
        acct_bal(&svc, &account_seller_available(shop_b)).await,
        171_000
    );
    assert_eq!(acct_bal(&svc, ACCOUNT_SHIPPING_FEE_PAYABLE).await, 35_000);

    // Post-deploy release_escrow MUST NOT double-post P1 either!
    let rel_b = svc.release_escrow(ord_b, Some(shop_b)).await.unwrap();
    assert_eq!(rel_b.released_amount_vnd, 0);
    assert_eq!(
        acct_bal(&svc, &account_seller_available(shop_b)).await,
        171_000
    );
    assert_eq!(acct_bal(&svc, &account_seller_pending(shop_b)).await, 0);
    assert!(svc.get_ledger_summary(None).await.unwrap().is_balanced);
    db.cleanup().await;
}

/// Invariant 6 (Regression): Orders without a surcharge behave identically across confirm,
/// complete, release, and cancel flows.
#[tokio::test]
async fn pg_t27_inv6_order_without_surcharge_regression() {
    let Some(db) = TestDb::setup("pg_t27_inv6_reg").await else {
        return;
    };
    let svc = PaymentService::new(db.pool.clone(), db.base_config(), Metrics::new());

    // Complete & release without surcharge.
    let ord_1 = "ord-t27-reg-1";
    let shop_1 = "shop-t27-reg";
    let p1 = svc
        .create_payment(CreatePaymentInput {
            order_group_id: "grp-reg-1".to_string(),
            order_id: "grp-reg-1".to_string(),
            user_id: "buyer-reg".to_string(),
            amount_vnd: 200_000,
            method: PaymentMethod::VietQr,
            shop_allocations: single_alloc(ord_1, shop_1, 180_000, 9_000, 20_000),
            expires_at: None,
            idempotency_key: Some("pay-reg-1".to_string()),
            supersede_previous: false,
            sales_channel: "STOREFRONT".to_string(),
            storefront_shop_id: shop_1.to_string(),
            trace_id: "tr-reg-1".to_string(),
        })
        .await
        .unwrap();
    confirm_vietqr(&svc, p1.payment.id, "grp-reg-1", 200_000).await;

    svc.process_order_completed_event("ev-reg-comp", ord_1, "tr-reg-comp")
        .await
        .unwrap();
    assert_eq!(acct_bal(&svc, ACCOUNT_ESCROW_LIABILITY).await, 0);
    assert_eq!(
        acct_bal(&svc, &account_seller_pending(shop_1)).await,
        171_000
    );
    assert_eq!(acct_bal(&svc, ACCOUNT_SHIPPING_FEE_PAYABLE).await, 20_000);

    let rel = svc.release_escrow(ord_1, Some(shop_1)).await.unwrap();
    assert_eq!(rel.released_amount_vnd, 171_000);
    assert_eq!(
        acct_bal(&svc, &account_seller_available(shop_1)).await,
        171_000
    );

    // Cancel without surcharge.
    let ord_2 = "ord-t27-reg-2";
    let p2 = svc
        .create_payment(CreatePaymentInput {
            order_group_id: "grp-reg-2".to_string(),
            order_id: "grp-reg-2".to_string(),
            user_id: "buyer-reg".to_string(),
            amount_vnd: 120_000,
            method: PaymentMethod::VietQr,
            shop_allocations: single_alloc(ord_2, shop_1, 100_000, 5_000, 20_000),
            expires_at: None,
            idempotency_key: Some("pay-reg-2".to_string()),
            supersede_previous: false,
            sales_channel: "STOREFRONT".to_string(),
            storefront_shop_id: shop_1.to_string(),
            trace_id: "tr-reg-2".to_string(),
        })
        .await
        .unwrap();
    confirm_vietqr(&svc, p2.payment.id, "grp-reg-2", 120_000).await;

    svc.process_order_cancelled_event("ev-reg-can", ord_2, "tr-reg-can")
        .await
        .unwrap();
    assert_eq!(acct_bal(&svc, ACCOUNT_ESCROW_LIABILITY).await, 0);
    assert_eq!(acct_bal(&svc, ACCOUNT_REFUND_PAYABLE).await, 120_000);
    assert_eq!(
        svc.get_payment(Some(p2.payment.id), None, None)
            .await
            .unwrap()
            .payment
            .status,
        "refunded"
    );
    assert!(svc.get_ledger_summary(None).await.unwrap().is_balanced);
    db.cleanup().await;
}
