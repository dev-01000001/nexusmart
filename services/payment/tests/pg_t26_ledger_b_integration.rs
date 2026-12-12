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
    CreatePaymentInput, CreateRefundInput, PaymentMethod, RecordReturnShippingFeeInput,
    ReturnFeeBearer, SettleRefundInput, ShopAllocationInput, SubmitRefundBankAccountInput,
};
use nexusmart_payment::error::PaymentError;
use nexusmart_payment::ledger::{
    account_seller_available, account_seller_pending, ACCOUNT_ESCROW_LIABILITY,
    ACCOUNT_PLATFORM_PROMO_EXPENSE, ACCOUNT_REFUND_PAYABLE, ACCOUNT_SHIPPING_FEE_PAYABLE,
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
                sqlx::query("SELECT pg_advisory_lock(88442626)")
                    .execute(&mut *conn)
                    .await
                    .expect("advisory lock");
                sqlx::query("CREATE EXTENSION IF NOT EXISTS pgcrypto")
                    .execute(&mut *conn)
                    .await
                    .expect("create pgcrypto");
                sqlx::query("SELECT pg_advisory_unlock(88442626)")
                    .execute(&mut *conn)
                    .await
                    .expect("advisory unlock");
                drop(conn);
                base.close().await;
            })
            .await;

        let schema = format!("payt26_{}", Uuid::new_v4().simple());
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
        cfg.webhook_secret = "pg-t26-ledger-b-webhook-secret".to_string();
        cfg.payment_credentials_key = STANDARD.encode([0x67; 32]);
        cfg.zalopay = ZaloPayConfig::mock_default();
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
        "provider_tx_id": format!("TX-T26-{}", Uuid::new_v4()),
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
        "tr-t26-wh",
    )
    .await
    .unwrap();
}

async fn settle_manual_refund(svc: &PaymentService, refund_id: Uuid, buyer_id: &str, tag: &str) {
    svc.submit_refund_bank_account(SubmitRefundBankAccountInput {
        refund_id,
        caller_user_id: buyer_id.to_string(),
        bank_code: "VCB".to_string(),
        bank_account_number: "0011001234567".to_string(),
        bank_account_name: "NGUYEN VAN A".to_string(),
    })
    .await
    .unwrap();
    svc.settle_refund(SettleRefundInput {
        refund_id,
        provider_refund_id: format!("BANK-T26-{tag}"),
        note: "Manual bank transfer settled".to_string(),
        idempotency_key: format!("settle-t26-{tag}"),
        trace_id: format!("tr-settle-{tag}"),
    })
    .await
    .unwrap();
}

/// L-30 (REF-02) PG integration:
/// 1. Pre-settlement partial return (200k order = 15k item A + 185k item B, commission 0,
///    fee 30k BUYER, buyer_withheld_vnd = Some(15k), 0 refund) -> escrow debited 15k,
///    platform_promo_expense 15k, seller_pending 185k, escrow & refund_payable == 0, idempotent.
/// 2. Post-settlement race (order.completed settles 200k first, then fee 30k with
///    buyer_withheld_vnd = Some(15k) arrives) -> claws back only 15k, platform_promo_expense +15k,
///    seller_pending == 185k, escrow & refund_payable == 0.
/// 3. Full return with fee <= refund (200k, 175k refund, 25k fee, buyer_withheld_vnd = Some(25k))
///    behaves identically to before (allocation & payment close to 'refunded', platform expense +0).
/// 4. Absent buyer_withheld_vnd = None preserves old behaviour (debits full 30k from escrow).
/// 5. Refund cap tracks actual buyer_return_fee_vnd (15k, not 30k) so refunding kept 185k closes
///    allocation & payment to exact 0 while 185,001 is rejected with RefundExceedsPaid.
#[tokio::test]
async fn pg_t26_l30_partial_return_buyer_withheld_cap_and_regressions() {
    let Some(db) = TestDb::setup("pg_t26_l30_buyer_withheld").await else {
        return;
    };
    let svc = PaymentService::new(db.pool.clone(), db.base_config(), Metrics::new());

    // -------------------------------------------------------------------------
    // 1. Pre-settlement L-30 scenario (200k order: item A 15k returned, item B 185k kept)
    // -------------------------------------------------------------------------
    let ord1 = "ord-t26-l30-1";
    let grp1 = "grp-t26-l30-1";
    let shop1 = "shop-t26-l30-1";
    let p1 = svc
        .create_payment(CreatePaymentInput {
            order_group_id: grp1.into(),
            order_id: grp1.into(),
            user_id: "buyer-t26".into(),
            amount_vnd: 200_000,
            method: PaymentMethod::VietQr,
            shop_allocations: single_alloc(ord1, shop1, 200_000, 0, 0),
            expires_at: None,
            idempotency_key: Some(format!("checkout:{grp1}")),
            supersede_previous: false,
            sales_channel: "STOREFRONT".into(),
            storefront_shop_id: shop1.into(),
            trace_id: "tr-t26-p1".into(),
        })
        .await
        .unwrap();
    confirm_vietqr(&svc, p1.payment.id, grp1, 200_000).await;

    let fee1 = svc
        .record_return_shipping_fee(RecordReturnShippingFeeInput {
            return_id: "ret-t26-l30-1".into(),
            order_id: ord1.into(),
            shop_id: shop1.into(),
            fee_vnd: 30_000,
            bearer: ReturnFeeBearer::Buyer,
            buyer_withheld_vnd: Some(15_000),
            trace_id: "tr-t26-fee1".into(),
        })
        .await
        .unwrap();
    assert!(!fee1.already_recorded);

    // Idempotent retry by return_id must return already_recorded=true and keep buyer_return_fee_vnd == 15,000.
    let fee1_retry = svc
        .record_return_shipping_fee(RecordReturnShippingFeeInput {
            return_id: "ret-t26-l30-1".into(),
            order_id: ord1.into(),
            shop_id: shop1.into(),
            fee_vnd: 30_000,
            bearer: ReturnFeeBearer::Buyer,
            buyer_withheld_vnd: Some(15_000),
            trace_id: "tr-t26-fee1-retry".into(),
        })
        .await
        .unwrap();
    assert!(fee1_retry.already_recorded);
    assert_eq!(fee1_retry.ledger_transaction_id, fee1.ledger_transaction_id);

    let (tracked_fee1, alloc_st1): (i64, String) = sqlx::query_as(
        "SELECT buyer_return_fee_vnd, escrow_status FROM payment_shop_allocations WHERE order_id = $1",
    )
    .bind(ord1)
    .fetch_one(&db.pool)
    .await
    .unwrap();
    assert_eq!(tracked_fee1, 15_000);
    assert_eq!(alloc_st1, "held");

    // order.completed settles remaining 185,000 to seller_pending.
    svc.settle_order_to_pending(ord1).await.unwrap();
    assert_eq!(acct_bal(&svc, ACCOUNT_ESCROW_LIABILITY).await, 0);
    assert_eq!(acct_bal(&svc, ACCOUNT_REFUND_PAYABLE).await, 0);
    assert_eq!(
        acct_bal(&svc, &account_seller_pending(shop1)).await,
        185_000
    );
    assert_eq!(acct_bal(&svc, ACCOUNT_PLATFORM_PROMO_EXPENSE).await, 15_000);
    assert_eq!(acct_bal(&svc, ACCOUNT_SHIPPING_FEE_PAYABLE).await, 30_000);

    let rel1 = svc.release_escrow(ord1, Some(shop1)).await.unwrap();
    assert_eq!(rel1.released_amount_vnd, 185_000);
    assert_eq!(
        acct_bal(&svc, &account_seller_available(shop1)).await,
        185_000
    );

    // -------------------------------------------------------------------------
    // 2. Post-settlement race: order.completed settles 200k BEFORE RecordReturnShippingFee arrives
    // -------------------------------------------------------------------------
    let ord2 = "ord-t26-l30-2";
    let grp2 = "grp-t26-l30-2";
    let shop2 = "shop-t26-l30-2";
    let p2 = svc
        .create_payment(CreatePaymentInput {
            order_group_id: grp2.into(),
            order_id: grp2.into(),
            user_id: "buyer-t26".into(),
            amount_vnd: 200_000,
            method: PaymentMethod::VietQr,
            shop_allocations: single_alloc(ord2, shop2, 200_000, 0, 0),
            expires_at: None,
            idempotency_key: Some(format!("checkout:{grp2}")),
            supersede_previous: false,
            sales_channel: "STOREFRONT".into(),
            storefront_shop_id: shop2.into(),
            trace_id: "tr-t26-p2".into(),
        })
        .await
        .unwrap();
    confirm_vietqr(&svc, p2.payment.id, grp2, 200_000).await;
    svc.settle_order_to_pending(ord2).await.unwrap();
    assert_eq!(
        acct_bal(&svc, &account_seller_pending(shop2)).await,
        200_000
    );

    let fee2 = svc
        .record_return_shipping_fee(RecordReturnShippingFeeInput {
            return_id: "ret-t26-l30-2".into(),
            order_id: ord2.into(),
            shop_id: shop2.into(),
            fee_vnd: 30_000,
            bearer: ReturnFeeBearer::Buyer,
            buyer_withheld_vnd: Some(15_000),
            trace_id: "tr-t26-fee2".into(),
        })
        .await
        .unwrap();
    assert!(!fee2.already_recorded);

    let tracked_fee2: i64 = sqlx::query_scalar(
        "SELECT buyer_return_fee_vnd FROM payment_shop_allocations WHERE order_id = $1",
    )
    .bind(ord2)
    .fetch_one(&db.pool)
    .await
    .unwrap();
    assert_eq!(tracked_fee2, 15_000);
    assert_eq!(acct_bal(&svc, ACCOUNT_ESCROW_LIABILITY).await, 0);
    assert_eq!(acct_bal(&svc, ACCOUNT_REFUND_PAYABLE).await, 0);
    assert_eq!(
        acct_bal(&svc, &account_seller_pending(shop2)).await,
        185_000
    );
    assert_eq!(
        acct_bal(&svc, ACCOUNT_PLATFORM_PROMO_EXPENSE).await,
        30_000 // 15k from ord1 + 15k from ord2
    );
    assert_eq!(acct_bal(&svc, ACCOUNT_SHIPPING_FEE_PAYABLE).await, 60_000);

    // -------------------------------------------------------------------------
    // 3. Full return with fee <= refund (200k, 175k refund, 25k fee, buyer_withheld = Some(25k))
    // -------------------------------------------------------------------------
    let ord3 = "ord-t26-full-3";
    let grp3 = "grp-t26-full-3";
    let shop3 = "shop-t26-full-3";
    let p3 = svc
        .create_payment(CreatePaymentInput {
            order_group_id: grp3.into(),
            order_id: grp3.into(),
            user_id: "buyer-t26".into(),
            amount_vnd: 200_000,
            method: PaymentMethod::VietQr,
            shop_allocations: single_alloc(ord3, shop3, 200_000, 0, 0),
            expires_at: None,
            idempotency_key: Some(format!("checkout:{grp3}")),
            supersede_previous: false,
            sales_channel: "STOREFRONT".into(),
            storefront_shop_id: shop3.into(),
            trace_id: "tr-t26-p3".into(),
        })
        .await
        .unwrap();
    confirm_vietqr(&svc, p3.payment.id, grp3, 200_000).await;

    let rf3 = svc
        .create_refund(CreateRefundInput {
            payment_id: Some(p3.payment.id),
            order_id: ord3.into(),
            amount_vnd: 175_000,
            reason: "Full return net of 25k buyer fee".into(),
            idempotency_key: format!("order-return-refund:{ord3}"),
            trace_id: "tr-t26-rf3".into(),
            created_by_service: true,
            require_approval_if_large: false,
            requested_by: None,
        })
        .await
        .unwrap()
        .refund;
    settle_manual_refund(&svc, rf3.id, "buyer-t26", "t26-3").await;

    svc.record_return_shipping_fee(RecordReturnShippingFeeInput {
        return_id: "ret-t26-full-3".into(),
        order_id: ord3.into(),
        shop_id: shop3.into(),
        fee_vnd: 25_000,
        bearer: ReturnFeeBearer::Buyer,
        buyer_withheld_vnd: Some(25_000),
        trace_id: "tr-t26-fee3".into(),
    })
    .await
    .unwrap();

    let (p3_st, a3_st, a3_fee): (String, String, i64) = sqlx::query_as(
        "SELECT p.status, a.escrow_status, a.buyer_return_fee_vnd FROM payments p JOIN payment_shop_allocations a ON a.payment_id = p.id WHERE p.id = $1",
    )
    .bind(p3.payment.id)
    .fetch_one(&db.pool)
    .await
    .unwrap();
    assert_eq!(p3_st, "refunded");
    assert_eq!(a3_st, "refunded");
    assert_eq!(a3_fee, 25_000);
    assert_eq!(acct_bal(&svc, ACCOUNT_ESCROW_LIABILITY).await, 0);
    assert_eq!(acct_bal(&svc, ACCOUNT_REFUND_PAYABLE).await, 0);
    assert_eq!(acct_bal(&svc, ACCOUNT_PLATFORM_PROMO_EXPENSE).await, 30_000);

    // -------------------------------------------------------------------------
    // 4. Absent buyer_withheld_vnd = None preserves old behaviour (debits full 30k from escrow)
    // -------------------------------------------------------------------------
    let ord4 = "ord-t26-legacy-4";
    let grp4 = "grp-t26-legacy-4";
    let shop4 = "shop-t26-legacy-4";
    let p4 = svc
        .create_payment(CreatePaymentInput {
            order_group_id: grp4.into(),
            order_id: grp4.into(),
            user_id: "buyer-t26".into(),
            amount_vnd: 200_000,
            method: PaymentMethod::VietQr,
            shop_allocations: single_alloc(ord4, shop4, 200_000, 0, 0),
            expires_at: None,
            idempotency_key: Some(format!("checkout:{grp4}")),
            supersede_previous: false,
            sales_channel: "STOREFRONT".into(),
            storefront_shop_id: shop4.into(),
            trace_id: "tr-t26-p4".into(),
        })
        .await
        .unwrap();
    confirm_vietqr(&svc, p4.payment.id, grp4, 200_000).await;

    svc.record_return_shipping_fee(RecordReturnShippingFeeInput {
        return_id: "ret-t26-legacy-4".into(),
        order_id: ord4.into(),
        shop_id: shop4.into(),
        fee_vnd: 30_000,
        bearer: ReturnFeeBearer::Buyer,
        buyer_withheld_vnd: None,
        trace_id: "tr-t26-fee4".into(),
    })
    .await
    .unwrap();
    svc.settle_order_to_pending(ord4).await.unwrap();
    assert_eq!(
        acct_bal(&svc, &account_seller_pending(shop4)).await,
        170_000
    );
    assert_eq!(acct_bal(&svc, ACCOUNT_PLATFORM_PROMO_EXPENSE).await, 30_000);

    // -------------------------------------------------------------------------
    // 5. Refund cap & allocation closure consistency with buyer_withheld_vnd = Some(15k)
    // -------------------------------------------------------------------------
    let ord5 = "ord-t26-cap-5";
    let grp5 = "grp-t26-cap-5";
    let shop5 = "shop-t26-cap-5";
    let p5 = svc
        .create_payment(CreatePaymentInput {
            order_group_id: grp5.into(),
            order_id: grp5.into(),
            user_id: "buyer-t26".into(),
            amount_vnd: 200_000,
            method: PaymentMethod::VietQr,
            shop_allocations: single_alloc(ord5, shop5, 200_000, 0, 0),
            expires_at: None,
            idempotency_key: Some(format!("checkout:{grp5}")),
            supersede_previous: false,
            sales_channel: "STOREFRONT".into(),
            storefront_shop_id: shop5.into(),
            trace_id: "tr-t26-p5".into(),
        })
        .await
        .unwrap();
    confirm_vietqr(&svc, p5.payment.id, grp5, 200_000).await;

    svc.record_return_shipping_fee(RecordReturnShippingFeeInput {
        return_id: "ret-t26-cap-5".into(),
        order_id: ord5.into(),
        shop_id: shop5.into(),
        fee_vnd: 30_000,
        bearer: ReturnFeeBearer::Buyer,
        buyer_withheld_vnd: Some(15_000),
        trace_id: "tr-t26-fee5".into(),
    })
    .await
    .unwrap();

    // 185,001 exceeds remaining escrow (200k - 15k = 185k) -> RefundExceedsPaid.
    let over_err = svc
        .create_refund(CreateRefundInput {
            payment_id: Some(p5.payment.id),
            order_id: ord5.into(),
            amount_vnd: 185_001,
            reason: "over remaining escrow".into(),
            idempotency_key: format!("rf-t26-over:{ord5}"),
            trace_id: "tr-t26-rf5-over".into(),
            created_by_service: false,
            require_approval_if_large: false,
            requested_by: Some("admin-t26".into()),
        })
        .await
        .unwrap_err();
    assert!(matches!(over_err, PaymentError::RefundExceedsPaid { .. }));

    // Exact 185,000 succeeds and closes both allocation and payment to 'refunded' with escrow == 0.
    let rf5 = svc
        .create_refund(CreateRefundInput {
            payment_id: Some(p5.payment.id),
            order_id: ord5.into(),
            amount_vnd: 185_000,
            reason: "refund remaining kept item".into(),
            idempotency_key: format!("rf-t26-exact:{ord5}"),
            trace_id: "tr-t26-rf5-exact".into(),
            created_by_service: false,
            require_approval_if_large: false,
            requested_by: Some("admin-t26".into()),
        })
        .await
        .unwrap()
        .refund;
    settle_manual_refund(&svc, rf5.id, "buyer-t26", "t26-5").await;

    let (p5_st, a5_st, a5_fee): (String, String, i64) = sqlx::query_as(
        "SELECT p.status, a.escrow_status, a.buyer_return_fee_vnd FROM payments p JOIN payment_shop_allocations a ON a.payment_id = p.id WHERE p.id = $1",
    )
    .bind(p5.payment.id)
    .fetch_one(&db.pool)
    .await
    .unwrap();
    assert_eq!(p5_st, "refunded");
    assert_eq!(a5_st, "refunded");
    assert_eq!(a5_fee, 15_000);

    let summary = svc.get_ledger_summary(None).await.unwrap();
    assert!(summary.is_balanced);
    assert_eq!(summary.unbalanced_transactions, 0);
    assert_eq!(acct_bal(&svc, ACCOUNT_ESCROW_LIABILITY).await, 0);
    assert_eq!(acct_bal(&svc, ACCOUNT_REFUND_PAYABLE).await, 0);

    db.cleanup().await;
}
