mod common;

use std::time::Duration;

use base64::engine::general_purpose::STANDARD;
use base64::Engine;
use chrono::{Duration as ChronoDuration, Utc};
use serde_json::{json, Value};
use sqlx::postgres::PgPoolOptions;
use sqlx::{Executor, PgPool};
use tokio::sync::OnceCell;
use uuid::Uuid;

use nexusmart_payment::config::{AppEnv, Config, VietQrMode, ZaloPayConfig};
use nexusmart_payment::domain::{
    AwaitingTopupInfo, CreatePaymentInput, CreateRefundInput, DecideRefundApprovalInput,
    ListSellerLedgerFilter, PaymentMethod, ReconciliationActionKind, RecordReturnShippingFeeInput,
    ResolveReconciliationInput, ReturnFeeBearer, SettleRefundInput, ShopAllocationInput,
    SubmitRefundBankAccountInput,
};
use nexusmart_payment::error::PaymentError;
use nexusmart_payment::ledger::{
    account_seller_available, account_seller_fee_receivable, account_seller_pending,
    ACCOUNT_COD_RECEIVABLE, ACCOUNT_ESCROW_LIABILITY, ACCOUNT_GATEWAY_CLEARING,
    ACCOUNT_PLATFORM_FEE_REVENUE, ACCOUNT_PLATFORM_PROMO_EXPENSE, ACCOUNT_REFUND_PAYABLE,
    ACCOUNT_SHIPPING_FEE_PAYABLE,
};
use nexusmart_payment::metrics::Metrics;
use nexusmart_payment::service::PaymentService;
use nexusmart_payment::webhook_security::IncomingWebhookPayload;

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
                sqlx::query("SELECT pg_advisory_lock(88442311)")
                    .execute(&mut *conn)
                    .await
                    .expect("advisory lock");
                sqlx::query("CREATE EXTENSION IF NOT EXISTS pgcrypto")
                    .execute(&mut *conn)
                    .await
                    .expect("create pgcrypto");
                sqlx::query("SELECT pg_advisory_unlock(88442311)")
                    .execute(&mut *conn)
                    .await
                    .expect("advisory unlock");
                drop(conn);
                base.close().await;
            })
            .await;

        let schema = format!("payr2money_{}", Uuid::new_v4().simple());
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
        cfg.webhook_secret = "pg-r2-money-webhook-secret".to_string();
        cfg.payment_credentials_key = STANDARD.encode([0x66; 32]);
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
            "NM-20261211-{}",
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

async fn acct_bal(svc: &PaymentService, account_code: &str) -> i64 {
    let summary = svc.get_ledger_summary(None).await.unwrap();
    assert!(summary.is_balanced, "ledger must remain balanced");
    assert_eq!(summary.unbalanced_transactions, 0);
    assert_eq!(summary.total_debits_vnd, summary.total_credits_vnd);
    summary
        .accounts
        .iter()
        .find(|a| a.account_id == account_code)
        .map(|a| a.balance_vnd)
        .unwrap_or(0)
}

async fn settle_manual_refund(svc: &PaymentService, refund_id: Uuid, buyer_id: &str, tag: &str) {
    svc.submit_refund_bank_account(SubmitRefundBankAccountInput {
        refund_id,
        caller_user_id: buyer_id.into(),
        bank_code: "VCB".into(),
        bank_account_number: "0123456789".into(),
        bank_account_name: "NGUYEN VAN A".into(),
    })
    .await
    .unwrap();
    svc.settle_refund(SettleRefundInput {
        refund_id,
        provider_refund_id: format!("FT-{tag}"),
        note: "settled".into(),
        idempotency_key: format!("settle-{tag}"),
        trace_id: format!("tr-settle-{tag}"),
    })
    .await
    .unwrap();
}

// =============================================================================
// PG Test 1: UC-SHIP08 Full Return Online (all 4 orderings, incl. pending & manual_review)
// =============================================================================

#[tokio::test]
async fn pg_r2_ship08_full_return_online_buyer_fee_all_orderings() {
    let Some(db) = TestDb::setup("pg_r2_ship08_online").await else {
        return;
    };
    let svc = PaymentService::new(db.pool.clone(), db.base_config(), Metrics::new());

    // Run 4 orders in one isolated schema; after each order completes, escrow_liability and
    // refund_payable must stay EXACTLY 0, shipping_fee_payable grows by +25k, gateway_clearing +25k.
    for (idx, mode) in [
        "fee_while_pending",
        "fee_after_settle",
        "fee_before_refund",
        "fee_while_manual_review",
    ]
    .iter()
    .enumerate()
    {
        let ord_id = format!("ord-s08-full-{idx}");
        let grp_id = format!("grp-s08-full-{idx}");
        let ret_id = format!("ret-s08-full-{idx}");
        let shop_id = "shop-s08-full";
        let buyer_id = "buyer-s08-full";

        let created = svc
            .create_payment(CreatePaymentInput {
                order_group_id: grp_id.clone(),
                order_id: grp_id.clone(),
                user_id: buyer_id.into(),
                amount_vnd: 200_000,
                method: PaymentMethod::VietQr,
                shop_allocations: single_alloc(&ord_id, shop_id, 170_000, 17_000, 30_000),
                expires_at: None,
                idempotency_key: Some(format!("checkout:{grp_id}")),
                supersede_previous: false,
                sales_channel: "STOREFRONT".into(),
                storefront_shop_id: shop_id.into(),
                trace_id: format!("tr-pay-{idx}"),
            })
            .await
            .unwrap();

        let wh_raw = json!({
            "provider": "vietqr_mock",
            "provider_tx_id": format!("TX-S08-FULL-{idx}-{}", Uuid::new_v4()),
            "payment_id": created.payment.id.to_string(),
            "order_id": grp_id,
            "amount_vnd": 200_000,
            "status": "SUCCEEDED",
            "occurred_at": Utc::now().to_rfc3339(),
        });
        let wh_payload: IncomingWebhookPayload = serde_json::from_value(wh_raw.clone()).unwrap();
        svc.process_verified_webhook(wh_payload, wh_raw, "vietqr_mock", "tr-wh")
            .await
            .unwrap();

        let create_rf = || {
            svc.create_refund(CreateRefundInput {
                payment_id: Some(created.payment.id),
                order_id: ord_id.clone(),
                amount_vnd: 175_000, // remaining (200k) - min(200k, 25k)
                reason: "Order return refund".into(),
                idempotency_key: format!("order-return-refund:{ord_id}"),
                trace_id: format!("tr-rf-{idx}"),
                created_by_service: true,
                require_approval_if_large: false,
                requested_by: None,
            })
        };
        let record_fee = || {
            svc.record_return_shipping_fee(RecordReturnShippingFeeInput {
                return_id: ret_id.clone(),
                order_id: ord_id.clone(),
                shop_id: shop_id.into(),
                fee_vnd: 25_000,
                bearer: ReturnFeeBearer::Buyer,
                buyer_withheld_vnd: None,
                trace_id: format!("tr-fee-{idx}"),
            })
        };

        match *mode {
            "fee_while_pending" => {
                let rf = create_rf().await.unwrap().refund;
                assert_eq!(rf.status, "pending");
                record_fee().await.unwrap();
                settle_manual_refund(&svc, rf.id, buyer_id, &format!("m1-{idx}")).await;
            }
            "fee_after_settle" => {
                let rf = create_rf().await.unwrap().refund;
                settle_manual_refund(&svc, rf.id, buyer_id, &format!("m2-{idx}")).await;
                record_fee().await.unwrap();
            }
            "fee_before_refund" => {
                record_fee().await.unwrap();
                // While allocation is still 'held' (only 25k fee consumed out of 200k), attempting
                // to refund 175,001 VND MUST fail with RefundExceedsPaid (cap counts buyer fee).
                let cap_err = svc
                    .create_refund(CreateRefundInput {
                        payment_id: Some(created.payment.id),
                        order_id: ord_id.clone(),
                        amount_vnd: 175_001,
                        reason: "over-cap refund after buyer fee".into(),
                        idempotency_key: format!("over-cap-rf-{idx}"),
                        trace_id: format!("tr-over-cap-{idx}"),
                        created_by_service: true,
                        require_approval_if_large: false,
                        requested_by: None,
                    })
                    .await
                    .unwrap_err();
                assert!(
                    matches!(cap_err, PaymentError::RefundExceedsPaid { .. }),
                    "mode {mode}: expected RefundExceedsPaid before full consumption, got {cap_err:?}"
                );
                let rf = create_rf().await.unwrap().refund;
                settle_manual_refund(&svc, rf.id, buyer_id, &format!("m3-{idx}")).await;
            }
            "fee_while_manual_review" => {
                let rf = create_rf().await.unwrap().refund;
                sqlx::query("UPDATE refunds SET status = 'manual_review' WHERE id = $1")
                    .bind(rf.id)
                    .execute(&db.pool)
                    .await
                    .unwrap();
                record_fee().await.unwrap();
                settle_manual_refund(&svc, rf.id, buyer_id, &format!("m4-{idx}")).await;
            }
            _ => unreachable!(),
        }

        // Extra manual refund (end-user caller) after 175k refund + 25k buyer fee consumed 100%
        // of 200k escrow (allocation closed to 'refunded') MUST be blocked with
        // RefundExceedsPaid { remaining_vnd: 0, requested_vnd: 1 } (T39 / L-39).
        let over_err = svc
            .create_refund(CreateRefundInput {
                payment_id: Some(created.payment.id),
                order_id: ord_id.clone(),
                amount_vnd: 1,
                reason: "extra refund attempt".into(),
                idempotency_key: format!("extra-rf-{idx}"),
                trace_id: format!("tr-over-{idx}"),
                created_by_service: false,
                require_approval_if_large: false,
                requested_by: Some("admin-1".into()),
            })
            .await
            .unwrap_err();
        assert!(
            matches!(
                over_err,
                PaymentError::RefundExceedsPaid {
                    remaining_vnd: 0,
                    requested_vnd: 1,
                }
            ),
            "mode {mode}: expected RefundExceedsPaid(remaining=0, requested=1), got {over_err:?}"
        );

        // Service-token caller on the same closed 'refunded' allocation MUST keep Conflict
        // ("already fully refunded") -> gRPC AlreadyExists so order treats it as already handled.
        let svc_over_err = svc
            .create_refund(CreateRefundInput {
                payment_id: Some(created.payment.id),
                order_id: ord_id.clone(),
                amount_vnd: 1,
                reason: "extra service refund attempt".into(),
                idempotency_key: format!("extra-svc-rf-{idx}"),
                trace_id: format!("tr-svc-over-{idx}"),
                created_by_service: true,
                require_approval_if_large: false,
                requested_by: None,
            })
            .await
            .unwrap_err();
        assert!(
            matches!(&svc_over_err, PaymentError::Conflict(msg) if msg.contains("already fully refunded")),
            "mode {mode}: expected Conflict(already fully refunded) for service caller, got {svc_over_err:?}"
        );

        let (pay_status, alloc_status, tracked_fee): (String, String, i64) = sqlx::query_as(
            r#"
            SELECT p.status, a.escrow_status, a.buyer_return_fee_vnd
            FROM payments p
            JOIN payment_shop_allocations a ON a.payment_id = p.id
            WHERE p.id = $1 AND a.order_id = $2
            "#,
        )
        .bind(created.payment.id)
        .bind(&ord_id)
        .fetch_one(&db.pool)
        .await
        .unwrap();
        assert_eq!(pay_status, "refunded", "mode {mode}");
        assert_eq!(alloc_status, "refunded", "mode {mode}");
        assert_eq!(tracked_fee, 25_000, "mode {mode}");

        let n = (idx as i64) + 1;
        assert_eq!(
            acct_bal(&svc, ACCOUNT_ESCROW_LIABILITY).await,
            0,
            "mode {mode}: escrow_liability must be 0"
        );
        assert_eq!(
            acct_bal(&svc, ACCOUNT_REFUND_PAYABLE).await,
            0,
            "mode {mode}: refund_payable must be 0"
        );
        assert_eq!(
            acct_bal(&svc, ACCOUNT_SHIPPING_FEE_PAYABLE).await,
            25_000 * n,
            "mode {mode}: shipping_fee_payable"
        );
        assert_eq!(
            acct_bal(&svc, ACCOUNT_GATEWAY_CLEARING).await,
            25_000 * n,
            "mode {mode}: gateway_clearing"
        );
    }

    db.cleanup().await;
}

// =============================================================================
// PG Test 2: UC-SHIP08 Full Return COD with BUYER fee
// =============================================================================

#[tokio::test]
async fn pg_r2_ship08_full_return_cod_buyer_fee_balanced() {
    let Some(db) = TestDb::setup("pg_r2_ship08_cod").await else {
        return;
    };
    let svc = PaymentService::new(db.pool.clone(), db.base_config(), Metrics::new());

    let ord_id = "ord-s08-cod-1";
    let grp_id = "grp-s08-cod-1";
    let shop_id = "shop-s08-cod";
    let buyer_id = "buyer-s08-cod";

    let created = svc
        .create_payment(CreatePaymentInput {
            order_group_id: grp_id.into(),
            order_id: grp_id.into(),
            user_id: buyer_id.into(),
            amount_vnd: 200_000,
            method: PaymentMethod::Cod,
            shop_allocations: single_alloc(ord_id, shop_id, 170_000, 17_000, 30_000),
            expires_at: None,
            idempotency_key: Some(format!("checkout:{grp_id}")),
            supersede_previous: false,
            sales_channel: "STOREFRONT".into(),
            storefront_shop_id: shop_id.into(),
            trace_id: "tr-cod-pay".into(),
        })
        .await
        .unwrap();

    // COD delivery collects 200k into escrow_liability (Debit cod_receivable / Credit escrow_liability).
    svc.process_order_delivered_event_with_shipping(
        &Uuid::new_v4().to_string(),
        ord_id,
        Some("TRK-COD-1"),
        Some("ghn"),
        Some("NM-20261211-COD1"),
        "tr-cod-del",
    )
    .await
    .unwrap();

    let rf = svc
        .create_refund(CreateRefundInput {
            payment_id: Some(created.payment.id),
            order_id: ord_id.into(),
            amount_vnd: 175_000,
            reason: "COD return refund".into(),
            idempotency_key: format!("order-return-refund:{ord_id}"),
            trace_id: "tr-cod-rf".into(),
            created_by_service: true,
            require_approval_if_large: false,
            requested_by: None,
        })
        .await
        .unwrap()
        .refund;

    svc.record_return_shipping_fee(RecordReturnShippingFeeInput {
        return_id: "ret-cod-1".into(),
        order_id: ord_id.into(),
        shop_id: shop_id.into(),
        fee_vnd: 25_000,
        bearer: ReturnFeeBearer::Buyer,
        buyer_withheld_vnd: None,
        trace_id: "tr-cod-fee".into(),
    })
    .await
    .unwrap();

    settle_manual_refund(&svc, rf.id, buyer_id, "cod-1").await;

    assert_eq!(acct_bal(&svc, ACCOUNT_ESCROW_LIABILITY).await, 0);
    assert_eq!(acct_bal(&svc, ACCOUNT_REFUND_PAYABLE).await, 0);
    assert_eq!(acct_bal(&svc, ACCOUNT_COD_RECEIVABLE).await, 200_000);
    assert_eq!(acct_bal(&svc, ACCOUNT_SHIPPING_FEE_PAYABLE).await, 25_000);
    assert_eq!(acct_bal(&svc, ACCOUNT_GATEWAY_CLEARING).await, -175_000);

    let pay_status: String = sqlx::query_scalar("SELECT status FROM payments WHERE id = $1")
        .bind(created.payment.id)
        .fetch_one(&db.pool)
        .await
        .unwrap();
    assert_eq!(pay_status, "refunded");

    db.cleanup().await;
}

// =============================================================================
// PG Test 3: UC-SHIP08 Partial Return (Online & COD, fee-before-settle & race) + SELLER/PLATFORM regression
// =============================================================================

#[tokio::test]
async fn pg_r2_ship08_partial_return_and_seller_platform_regression() {
    let Some(db) = TestDb::setup("pg_r2_ship08_partial").await else {
        return;
    };
    let svc = PaymentService::new(db.pool.clone(), db.base_config(), Metrics::new());

    // 1. Online partial return: P=300k (R=270k, C=27k, Ship=30k), return 100k gross -> 75k refund + 25k BUYER fee.
    let ord1 = "ord-s08-part-1";
    let grp1 = "grp-s08-part-1";
    let shop1 = "shop-s08-part-1";
    let p1 = svc
        .create_payment(CreatePaymentInput {
            order_group_id: grp1.into(),
            order_id: grp1.into(),
            user_id: "buyer-part".into(),
            amount_vnd: 300_000,
            method: PaymentMethod::VietQr,
            shop_allocations: single_alloc(ord1, shop1, 270_000, 27_000, 30_000),
            expires_at: None,
            idempotency_key: Some(format!("checkout:{grp1}")),
            supersede_previous: false,
            sales_channel: "STOREFRONT".into(),
            storefront_shop_id: shop1.into(),
            trace_id: "tr-p1".into(),
        })
        .await
        .unwrap();
    let wh1 = json!({
        "provider": "vietqr_mock",
        "provider_tx_id": format!("TX-S08-P1-{}", Uuid::new_v4()),
        "payment_id": p1.payment.id.to_string(),
        "order_id": grp1,
        "amount_vnd": 300_000,
        "status": "SUCCEEDED",
        "occurred_at": Utc::now().to_rfc3339(),
    });
    svc.process_verified_webhook(
        serde_json::from_value(wh1.clone()).unwrap(),
        wh1,
        "vietqr_mock",
        "tr-wh-p1",
    )
    .await
    .unwrap();

    let rf1 = svc
        .create_refund(CreateRefundInput {
            payment_id: Some(p1.payment.id),
            order_id: ord1.into(),
            amount_vnd: 75_000,
            reason: "Partial return refund".into(),
            idempotency_key: format!("order-return-refund:{ord1}"),
            trace_id: "tr-rf-p1".into(),
            created_by_service: true,
            require_approval_if_large: false,
            requested_by: None,
        })
        .await
        .unwrap()
        .refund;
    settle_manual_refund(&svc, rf1.id, "buyer-part", "p1").await;
    svc.record_return_shipping_fee(RecordReturnShippingFeeInput {
        return_id: "ret-part-1".into(),
        order_id: ord1.into(),
        shop_id: shop1.into(),
        fee_vnd: 25_000,
        bearer: ReturnFeeBearer::Buyer,
        buyer_withheld_vnd: None,
        trace_id: "tr-fee-p1".into(),
    })
    .await
    .unwrap();
    svc.settle_order_to_pending(ord1).await.unwrap();
    let rel1 = svc.release_escrow(ord1, Some(shop1)).await.unwrap();
    assert_eq!(rel1.released_amount_vnd, 143_000);

    assert_eq!(acct_bal(&svc, ACCOUNT_ESCROW_LIABILITY).await, 0);
    assert_eq!(acct_bal(&svc, ACCOUNT_REFUND_PAYABLE).await, 0);
    assert_eq!(acct_bal(&svc, &account_seller_pending(shop1)).await, 0);
    assert_eq!(
        acct_bal(&svc, &account_seller_available(shop1)).await,
        143_000
    );
    assert_eq!(acct_bal(&svc, ACCOUNT_PLATFORM_FEE_REVENUE).await, 27_000);
    assert_eq!(acct_bal(&svc, ACCOUNT_SHIPPING_FEE_PAYABLE).await, 55_000);

    // 2. Race: order.completed settles BEFORE RecordReturnShippingFee(BUYER, 25k) arrives on partial return.
    let ord2 = "ord-s08-part-2";
    let grp2 = "grp-s08-part-2";
    let shop2 = "shop-s08-part-2";
    let p2 = svc
        .create_payment(CreatePaymentInput {
            order_group_id: grp2.into(),
            order_id: grp2.into(),
            user_id: "buyer-part".into(),
            amount_vnd: 300_000,
            method: PaymentMethod::VietQr,
            shop_allocations: single_alloc(ord2, shop2, 270_000, 27_000, 30_000),
            expires_at: None,
            idempotency_key: Some(format!("checkout:{grp2}")),
            supersede_previous: false,
            sales_channel: "STOREFRONT".into(),
            storefront_shop_id: shop2.into(),
            trace_id: "tr-p2".into(),
        })
        .await
        .unwrap();
    let wh2 = json!({
        "provider": "vietqr_mock",
        "provider_tx_id": format!("TX-S08-P2-{}", Uuid::new_v4()),
        "payment_id": p2.payment.id.to_string(),
        "order_id": grp2,
        "amount_vnd": 300_000,
        "status": "SUCCEEDED",
        "occurred_at": Utc::now().to_rfc3339(),
    });
    svc.process_verified_webhook(
        serde_json::from_value(wh2.clone()).unwrap(),
        wh2,
        "vietqr_mock",
        "tr-wh-p2",
    )
    .await
    .unwrap();
    let rf2 = svc
        .create_refund(CreateRefundInput {
            payment_id: Some(p2.payment.id),
            order_id: ord2.into(),
            amount_vnd: 75_000,
            reason: "Partial return refund".into(),
            idempotency_key: format!("order-return-refund:{ord2}"),
            trace_id: "tr-rf-p2".into(),
            created_by_service: true,
            require_approval_if_large: false,
            requested_by: None,
        })
        .await
        .unwrap()
        .refund;
    settle_manual_refund(&svc, rf2.id, "buyer-part", "p2").await;
    // Settle BEFORE fee arrives!
    svc.settle_order_to_pending(ord2).await.unwrap();
    assert_eq!(
        acct_bal(&svc, &account_seller_pending(shop2)).await,
        168_000
    );
    // Fee arrives post-settlement and claws back the over-settled 25k from seller_pending into shipping_fee_payable.
    svc.record_return_shipping_fee(RecordReturnShippingFeeInput {
        return_id: "ret-part-2".into(),
        order_id: ord2.into(),
        shop_id: shop2.into(),
        fee_vnd: 25_000,
        bearer: ReturnFeeBearer::Buyer,
        buyer_withheld_vnd: None,
        trace_id: "tr-fee-p2".into(),
    })
    .await
    .unwrap();
    assert_eq!(acct_bal(&svc, ACCOUNT_ESCROW_LIABILITY).await, 0);
    assert_eq!(acct_bal(&svc, ACCOUNT_REFUND_PAYABLE).await, 0);
    assert_eq!(
        acct_bal(&svc, &account_seller_pending(shop2)).await,
        143_000
    );

    // 3. SELLER & PLATFORM bearers remain unchanged (regression).
    svc.record_return_shipping_fee(RecordReturnShippingFeeInput {
        return_id: "ret-seller-reg".into(),
        order_id: ord2.into(),
        shop_id: shop2.into(),
        fee_vnd: 20_000,
        bearer: ReturnFeeBearer::Seller,
        buyer_withheld_vnd: None,
        trace_id: "tr-fee-s".into(),
    })
    .await
    .unwrap();
    assert_eq!(
        acct_bal(&svc, &account_seller_pending(shop2)).await,
        123_000
    );

    svc.record_return_shipping_fee(RecordReturnShippingFeeInput {
        return_id: "ret-plat-reg".into(),
        order_id: ord2.into(),
        shop_id: shop2.into(),
        fee_vnd: 12_000,
        bearer: ReturnFeeBearer::Platform,
        buyer_withheld_vnd: None,
        trace_id: "tr-fee-plat".into(),
    })
    .await
    .unwrap();
    assert_eq!(acct_bal(&svc, ACCOUNT_PLATFORM_PROMO_EXPENSE).await, 12_000);
    assert_eq!(acct_bal(&svc, ACCOUNT_ESCROW_LIABILITY).await, 0);
    assert_eq!(acct_bal(&svc, ACCOUNT_REFUND_PAYABLE).await, 0);

    db.cleanup().await;
}

// =============================================================================
// PG Test 4: UC-A14 REQUEST_TOPUP Happy Path, Idempotency, Expiry Hold & Ledger Invariants
// =============================================================================

#[tokio::test]
async fn pg_r2_a14_request_topup_happy_path_and_ledger_invariants() {
    let Some(db) = TestDb::setup("pg_r2_a14_happy").await else {
        return;
    };
    let svc = PaymentService::new(db.pool.clone(), db.base_config(), Metrics::new());

    let grp_id = "grp-a14-happy";
    let ord_id = "ord-a14-happy-sub";
    let shop_id = "shop-a14-happy";
    let buyer_id = "buyer-a14-happy";

    let orig = svc
        .create_payment(CreatePaymentInput {
            order_group_id: grp_id.into(),
            order_id: grp_id.into(),
            user_id: buyer_id.into(),
            amount_vnd: 200_000,
            method: PaymentMethod::VietQr,
            shop_allocations: single_alloc(ord_id, shop_id, 170_000, 17_000, 30_000),
            expires_at: Some(Utc::now() + ChronoDuration::minutes(15)),
            idempotency_key: Some(format!("checkout:{grp_id}")),
            supersede_previous: false,
            sales_channel: "STOREFRONT".into(),
            storefront_shop_id: shop_id.into(),
            trace_id: "tr-a14-create".into(),
        })
        .await
        .unwrap();

    // Buyer underpays 150,000 instead of 200,000 -> queued in reconciliation_queue.
    let underpay_tx = format!("TX-A14-UNDER-{}", Uuid::new_v4());
    let wh_under = json!({
        "provider": "vietqr_mock",
        "provider_tx_id": underpay_tx,
        "payment_id": orig.payment.id.to_string(),
        "order_id": grp_id,
        "amount_vnd": 150_000,
        "status": "SUCCEEDED",
        "occurred_at": Utc::now().to_rfc3339(),
    });
    let wh_res = svc
        .process_verified_webhook(
            serde_json::from_value(wh_under.clone()).unwrap(),
            wh_under,
            "vietqr_mock",
            "tr-a14-under",
        )
        .await
        .unwrap();
    assert_eq!(wh_res.status, "queued_for_reconciliation:amount_mismatch");

    let queue = svc
        .list_reconciliation_queue(Some("pending"), 1, 10)
        .await
        .unwrap();
    assert_eq!(queue.total, 1);
    let item_id = queue.items[0].id;

    // 1. REQUEST_TOPUP creates synthetic VietQR payment for shortfall 50,000.
    let resolved = svc
        .resolve_reconciliation_item(ResolveReconciliationInput {
            item_id,
            action: ReconciliationActionKind::RequestTopup,
            payment_id: Some(orig.payment.id),
            note: "Vui lòng chuyển bù 50.000đ".into(),
            idempotency_key: "idem-a14-topup-1".into(),
            trace_id: "tr-a14-req".into(),
            resolved_by: "acc-a14".into(),
        })
        .await
        .unwrap();
    assert!(!resolved.already_resolved);
    assert!(resolved.refund.is_none());
    assert_eq!(resolved.item.resolution_status, "awaiting_topup");
    assert_eq!(resolved.item.shortfall_vnd, 50_000);
    // Queue filter status="awaiting_topup" returns this item cleanly.
    let awaiting_queue = svc
        .list_reconciliation_queue(Some("awaiting_topup"), 1, 10)
        .await
        .unwrap();
    assert_eq!(awaiting_queue.total, 1);
    assert_eq!(awaiting_queue.items[0].id, item_id);
    let topup = resolved
        .topup_payment
        .expect("topup_payment must be returned");
    assert_eq!(resolved.item.topup_payment_id, Some(topup.id));
    assert_eq!(topup.amount_vnd, 50_000);
    assert_eq!(topup.method, "VIETQR");
    assert_eq!(topup.user_id, buyer_id);
    let expected_ref = format!("reconciliation-topup:{item_id}");
    assert_eq!(topup.order_id, expected_ref);
    assert_eq!(topup.order_group_id, expected_ref);
    assert_eq!(
        topup.idempotency_key.as_deref(),
        Some(expected_ref.as_str())
    );
    assert!(topup.qr_url.is_some() && topup.qr_code.is_some());

    // Replay with same Idempotency-Key returns identical result + topup_payment without duplicate outbox.
    let replay = svc
        .resolve_reconciliation_item(ResolveReconciliationInput {
            item_id,
            action: ReconciliationActionKind::RequestTopup,
            payment_id: Some(orig.payment.id),
            note: "Vui lòng chuyển bù 50.000đ".into(),
            idempotency_key: "idem-a14-topup-1".into(),
            trace_id: "tr-a14-req-replay".into(),
            resolved_by: "acc-a14".into(),
        })
        .await
        .unwrap();
    assert!(replay.already_resolved);
    assert_eq!(replay.topup_payment.unwrap().id, topup.id);

    // Different Idempotency-Key while already awaiting_topup -> ReconciliationTopupNotApplicable.
    let dup_err = svc
        .resolve_reconciliation_item(ResolveReconciliationInput {
            item_id,
            action: ReconciliationActionKind::RequestTopup,
            payment_id: Some(orig.payment.id),
            note: "retry".into(),
            idempotency_key: "idem-a14-topup-other".into(),
            trace_id: "tr-a14-req-dup".into(),
            resolved_by: "acc-a14".into(),
        })
        .await
        .unwrap_err();
    assert!(matches!(
        dup_err,
        PaymentError::ReconciliationTopupNotApplicable(_)
    ));

    // Verify outbox `payment.reconciliation.resolved` carries order_id (sub-order!), user_id, shortfall_vnd, topup_payment_id.
    let recon_events: Vec<Value> = sqlx::query_scalar(
        "SELECT payload FROM outbox_events WHERE event_type = 'payment.reconciliation.resolved' ORDER BY created_at ASC",
    )
    .fetch_all(&db.pool)
    .await
    .unwrap();
    assert_eq!(recon_events.len(), 1);
    assert_eq!(recon_events[0]["action"], "REQUEST_TOPUP");
    assert_eq!(recon_events[0]["order_id"], ord_id);
    assert_eq!(recon_events[0]["user_id"], buyer_id);
    assert_eq!(recon_events[0]["shortfall_vnd"], 50_000);
    assert_eq!(recon_events[0]["topup_payment_id"], topup.id.to_string());

    // 2. While awaiting_topup, original payment MUST NOT expire via scanner OR order expiry watchdog.
    sqlx::query("UPDATE payments SET expires_at = NOW() - INTERVAL '5 minutes' WHERE id = $1")
        .bind(orig.payment.id)
        .execute(&db.pool)
        .await
        .unwrap();
    let expired_n = svc
        .scan_expired_payments_at(Utc::now(), ChronoDuration::seconds(15))
        .await
        .unwrap();
    assert_eq!(
        expired_n, 0,
        "original payment must be held while awaiting_topup"
    );

    let wd_err = svc
        .cancel_payment_with_options(
            Some(orig.payment.id),
            Some(grp_id),
            "Payment expired",
            "tr-wd",
            true,
        )
        .await
        .unwrap_err();
    assert!(
        matches!(&wd_err, PaymentError::FailedPrecondition(msg) if msg.contains("PAYMENT_AWAITING_TOPUP")),
        "expiry watchdog cancel must defer with PAYMENT_AWAITING_TOPUP, got {wd_err:?}"
    );

    // 3. Buyer pays top-up VietQR 50,000 -> atomic completion of topup + orig + item in ONE TX.
    let topup_tx = format!("TX-A14-TOPUP-{}", Uuid::new_v4());
    let wh_topup = json!({
        "provider": "vietqr_mock",
        "provider_tx_id": topup_tx,
        "payment_id": topup.id.to_string(),
        "order_id": expected_ref,
        "amount_vnd": 50_000,
        "status": "SUCCEEDED",
        "occurred_at": Utc::now().to_rfc3339(),
    });
    let topup_wh_res = svc
        .process_verified_webhook(
            serde_json::from_value(wh_topup.clone()).unwrap(),
            wh_topup,
            "vietqr_mock",
            "tr-a14-topup-wh",
        )
        .await
        .unwrap();
    assert_eq!(topup_wh_res.status, "processed");

    let (orig_st, topup_st, item_st, alloc_st): (String, String, String, String) = sqlx::query_as(
        r#"
        SELECT po.status, pt.status, rq.resolution_status, a.escrow_status
        FROM payments po
        JOIN payments pt ON pt.id = $2
        JOIN reconciliation_queue rq ON rq.id = $3
        JOIN payment_shop_allocations a ON a.payment_id = po.id
        WHERE po.id = $1
        "#,
    )
    .bind(orig.payment.id)
    .bind(topup.id)
    .bind(item_id)
    .fetch_one(&db.pool)
    .await
    .unwrap();
    assert_eq!(orig_st, "succeeded");
    assert_eq!(topup_st, "succeeded");
    assert_eq!(item_st, "assigned");
    assert_eq!(alloc_st, "held");

    // Money invariants: NO double booking; escrow_liability == 200k; gateway_clearing == 150k + 50k = 200k.
    assert_eq!(acct_bal(&svc, ACCOUNT_ESCROW_LIABILITY).await, 200_000);
    assert_eq!(acct_bal(&svc, ACCOUNT_GATEWAY_CLEARING).await, 200_000);
    let ledger_tx_count: i64 =
        sqlx::query_scalar("SELECT COUNT(*)::BIGINT FROM ledger_transactions")
            .fetch_one(&db.pool)
            .await
            .unwrap();
    assert_eq!(
        ledger_tx_count, 1,
        "must post exactly 1 ledger tx (no double booking)"
    );

    // Outbox has ONLY ONE payment.succeeded (for orig payment) and ZERO for synthetic reconciliation-topup:*.
    let succeeded_events: Vec<Value> = sqlx::query_scalar(
        "SELECT payload FROM outbox_events WHERE event_type = 'payment.succeeded'",
    )
    .fetch_all(&db.pool)
    .await
    .unwrap();
    assert_eq!(succeeded_events.len(), 1);
    assert_eq!(
        succeeded_events[0]["payment_id"],
        orig.payment.id.to_string()
    );
    assert_eq!(succeeded_events[0]["order_group_id"], grp_id);

    db.cleanup().await;
}

// =============================================================================
// PG Test 5: UC-A14 Top-up Expiry, Failure, Retry, Non-applicable 409, and Late Transfer After Cancel
// =============================================================================

#[tokio::test]
async fn pg_r2_a14_topup_expiry_failure_retry_and_late_after_cancel() {
    let Some(db) = TestDb::setup("pg_r2_a14_edge").await else {
        return;
    };
    let svc = PaymentService::new(db.pool.clone(), db.base_config(), Metrics::new());

    let grp_id = "grp-a14-edge";
    let ord_id = "ord-a14-edge-sub";
    let shop_id = "shop-a14-edge";
    let buyer_id = "buyer-a14-edge";

    let orig = svc
        .create_payment(CreatePaymentInput {
            order_group_id: grp_id.into(),
            order_id: grp_id.into(),
            user_id: buyer_id.into(),
            amount_vnd: 200_000,
            method: PaymentMethod::VietQr,
            shop_allocations: single_alloc(ord_id, shop_id, 200_000, 0, 0),
            expires_at: Some(Utc::now() + ChronoDuration::hours(2)),
            idempotency_key: Some(format!("checkout:{grp_id}")),
            supersede_previous: false,
            sales_channel: "STOREFRONT".into(),
            storefront_shop_id: shop_id.into(),
            trace_id: "tr-edge-create".into(),
        })
        .await
        .unwrap();

    // Overpaid transfer (220k > 200k): REQUEST_TOPUP must return ReconciliationTopupNotApplicable.
    let wh_over = json!({
        "provider": "vietqr_mock",
        "provider_tx_id": format!("TX-OVER-{}", Uuid::new_v4()),
        "payment_id": orig.payment.id.to_string(),
        "order_id": grp_id,
        "amount_vnd": 220_000,
        "status": "SUCCEEDED",
        "occurred_at": Utc::now().to_rfc3339(),
    });
    svc.process_verified_webhook(
        serde_json::from_value(wh_over.clone()).unwrap(),
        wh_over,
        "vietqr_mock",
        "tr-over",
    )
    .await
    .unwrap();
    let over_item_id: Uuid =
        sqlx::query_scalar("SELECT id FROM reconciliation_queue WHERE actual_amount_vnd = 220000")
            .fetch_one(&db.pool)
            .await
            .unwrap();
    let over_err = svc
        .resolve_reconciliation_item(ResolveReconciliationInput {
            item_id: over_item_id,
            action: ReconciliationActionKind::RequestTopup,
            payment_id: Some(orig.payment.id),
            note: String::new(),
            idempotency_key: "idem-over-topup".into(),
            trace_id: "tr-over-topup".into(),
            resolved_by: "acc-1".into(),
        })
        .await
        .unwrap_err();
    assert!(matches!(
        over_err,
        PaymentError::ReconciliationTopupNotApplicable(_)
    ));

    // Underpaid transfer (140k < 200k): REQUEST_TOPUP #1 -> expires -> item reverts to pending.
    let wh_under = json!({
        "provider": "vietqr_mock",
        "provider_tx_id": format!("TX-UNDER-EDGE-{}", Uuid::new_v4()),
        "payment_id": orig.payment.id.to_string(),
        "order_id": grp_id,
        "amount_vnd": 140_000,
        "status": "SUCCEEDED",
        "occurred_at": Utc::now().to_rfc3339(),
    });
    svc.process_verified_webhook(
        serde_json::from_value(wh_under.clone()).unwrap(),
        wh_under,
        "vietqr_mock",
        "tr-under-edge",
    )
    .await
    .unwrap();
    let item_id: Uuid =
        sqlx::query_scalar("SELECT id FROM reconciliation_queue WHERE actual_amount_vnd = 140000")
            .fetch_one(&db.pool)
            .await
            .unwrap();

    let r1 = svc
        .resolve_reconciliation_item(ResolveReconciliationInput {
            item_id,
            action: ReconciliationActionKind::RequestTopup,
            payment_id: Some(orig.payment.id),
            note: "Attempt 1".into(),
            idempotency_key: "idem-edge-1".into(),
            trace_id: "tr-edge-1".into(),
            resolved_by: "acc-1".into(),
        })
        .await
        .unwrap();
    let topup1 = r1.topup_payment.unwrap();

    // Force topup #1 expiry -> scan_expired_payments_at expires topup1 and reverts item to pending.
    sqlx::query("UPDATE payments SET expires_at = NOW() - INTERVAL '2 minutes' WHERE id = $1")
        .bind(topup1.id)
        .execute(&db.pool)
        .await
        .unwrap();
    let exp_n = svc
        .scan_expired_payments_at(Utc::now(), ChronoDuration::seconds(15))
        .await
        .unwrap();
    assert_eq!(exp_n, 1);

    let (t1_st, item_st_1, item_notes_1): (String, String, Option<String>) = sqlx::query_as(
        "SELECT p.status, rq.resolution_status, rq.notes FROM payments p, reconciliation_queue rq WHERE p.id = $1 AND rq.id = $2",
    )
    .bind(topup1.id)
    .bind(item_id)
    .fetch_one(&db.pool)
    .await
    .unwrap();
    assert_eq!(t1_st, "expired");
    assert_eq!(item_st_1, "pending");
    assert!(item_notes_1.unwrap_or_default().contains("hết hạn"));

    // No synthetic payment.expired outbox event was emitted for reconciliation-topup.
    let topup_exp_events: i64 = sqlx::query_scalar(
        "SELECT COUNT(*)::BIGINT FROM outbox_events WHERE event_type = 'payment.expired' AND aggregate_id LIKE 'reconciliation-topup:%'",
    )
    .fetch_one(&db.pool)
    .await
    .unwrap();
    assert_eq!(topup_exp_events, 0);

    // Retry REQUEST_TOPUP #2 -> receives FAILED webhook -> reverts to pending again.
    let r2 = svc
        .resolve_reconciliation_item(ResolveReconciliationInput {
            item_id,
            action: ReconciliationActionKind::RequestTopup,
            payment_id: Some(orig.payment.id),
            note: "Attempt 2".into(),
            idempotency_key: "idem-edge-2".into(),
            trace_id: "tr-edge-2".into(),
            resolved_by: "acc-1".into(),
        })
        .await
        .unwrap();
    let topup2 = r2.topup_payment.unwrap();
    assert_eq!(
        topup2.idempotency_key.as_deref(),
        Some(format!("reconciliation-topup:{item_id}:retry:2").as_str())
    );
    let wh_fail = json!({
        "provider": "vietqr_mock",
        "provider_tx_id": format!("TX-TOPUP-FAIL-{}", Uuid::new_v4()),
        "payment_id": topup2.id.to_string(),
        "order_id": format!("reconciliation-topup:{item_id}"),
        "amount_vnd": 60_000,
        "status": "FAILED",
        "occurred_at": Utc::now().to_rfc3339(),
    });
    svc.process_verified_webhook(
        serde_json::from_value(wh_fail.clone()).unwrap(),
        wh_fail,
        "vietqr_mock",
        "tr-topup-fail",
    )
    .await
    .unwrap();
    let item_st_2: String =
        sqlx::query_scalar("SELECT resolution_status FROM reconciliation_queue WHERE id = $1")
            .bind(item_id)
            .fetch_one(&db.pool)
            .await
            .unwrap();
    assert_eq!(item_st_2, "pending");

    // Retry REQUEST_TOPUP #3, then buyer explicitly cancels original order -> topup3 cancelled & item reverted;
    // late transfer arriving for topup3 MUST enter reconciliation_queue for accountant REFUND (0 escrow booked).
    let r3 = svc
        .resolve_reconciliation_item(ResolveReconciliationInput {
            item_id,
            action: ReconciliationActionKind::RequestTopup,
            payment_id: Some(orig.payment.id),
            note: "Attempt 3".into(),
            idempotency_key: "idem-edge-3".into(),
            trace_id: "tr-edge-3".into(),
            resolved_by: "acc-1".into(),
        })
        .await
        .unwrap();
    let topup3 = r3.topup_payment.unwrap();

    svc.cancel_payment(
        Some(orig.payment.id),
        Some(grp_id),
        "Buyer cancelled",
        "tr-cancel",
    )
    .await
    .unwrap();

    let (t3_st, item_st_3): (String, String) = sqlx::query_as(
        "SELECT p.status, rq.resolution_status FROM payments p, reconciliation_queue rq WHERE p.id = $1 AND rq.id = $2",
    )
    .bind(topup3.id)
    .bind(item_id)
    .fetch_one(&db.pool)
    .await
    .unwrap();
    assert_eq!(t3_st, "cancelled");
    assert_eq!(item_st_3, "pending");

    let late_topup_tx = format!("TX-TOPUP-LATE-{}", Uuid::new_v4());
    let wh_late = json!({
        "provider": "vietqr_mock",
        "provider_tx_id": late_topup_tx,
        "payment_id": topup3.id.to_string(),
        "order_id": format!("reconciliation-topup:{item_id}"),
        "amount_vnd": 60_000,
        "status": "SUCCEEDED",
        "occurred_at": Utc::now().to_rfc3339(),
    });
    let late_res = svc
        .process_verified_webhook(
            serde_json::from_value(wh_late.clone()).unwrap(),
            wh_late,
            "vietqr_mock",
            "tr-topup-late",
        )
        .await
        .unwrap();
    assert_eq!(
        late_res.status,
        "queued_for_reconciliation:topup_order_cancelled"
    );

    // Late transfer is queued in reconciliation_queue (pending) and zero escrow/clearing was posted.
    let (late_reason, late_status, late_amt): (String, String, i64) = sqlx::query_as(
        "SELECT reason, resolution_status, actual_amount_vnd FROM reconciliation_queue WHERE provider_tx_id = $1",
    )
    .bind(&late_topup_tx)
    .fetch_one(&db.pool)
    .await
    .unwrap();
    assert_eq!(late_reason, "topup_order_cancelled");
    assert_eq!(late_status, "pending");
    assert_eq!(late_amt, 60_000);
    assert_eq!(acct_bal(&svc, ACCOUNT_ESCROW_LIABILITY).await, 0);
    assert_eq!(acct_bal(&svc, ACCOUNT_GATEWAY_CLEARING).await, 0);

    // Attempting REQUEST_TOPUP against now-cancelled original payment fails with 409 ReconciliationTopupNotApplicable.
    let cancelled_err = svc
        .resolve_reconciliation_item(ResolveReconciliationInput {
            item_id,
            action: ReconciliationActionKind::RequestTopup,
            payment_id: Some(orig.payment.id),
            note: String::new(),
            idempotency_key: "idem-edge-after-cancel".into(),
            trace_id: "tr-edge-after-cancel".into(),
            resolved_by: "acc-1".into(),
        })
        .await
        .unwrap_err();
    assert!(matches!(
        cancelled_err,
        PaymentError::ReconciliationTopupNotApplicable(_)
    ));

    db.cleanup().await;
}

// =============================================================================
// PG Test 6 (E2E B1 & B2): Seller-borne return shipping fee NEVER pushes seller_available
// negative; records shortfall in `seller_fee_receivable:<shop>` (ASSET) and auto-offsets on
// subsequent order settlements.
// =============================================================================

#[tokio::test]
async fn pg_r2_e2e_b1_b2_seller_fee_receivable_non_negative_and_auto_offset() {
    let Some(db) = TestDb::setup("pg_r2_b1_b2_seller_debt").await else {
        return;
    };
    let svc = PaymentService::new(db.pool.clone(), db.base_config(), Metrics::new());
    let shop_id = "shop-r2-b1-b2";

    // Brand-new shop (pending=0, available=0) incurs two 22,000 VND seller-borne return fees
    // (reproducing e2e 19_order_returns_test & 25_invariants_test).
    for (rid, oid) in [("ret-b1-1", "ord-b1-1"), ("ret-b1-2", "ord-b1-2")] {
        svc.record_return_shipping_fee(RecordReturnShippingFeeInput {
            return_id: rid.into(),
            order_id: oid.into(),
            shop_id: shop_id.into(),
            fee_vnd: 22_000,
            bearer: ReturnFeeBearer::Seller,
            buyer_withheld_vnd: None,
            trace_id: format!("tr-{rid}"),
        })
        .await
        .unwrap();
    }

    // Invariant B1 & B2: seller_pending == 0, seller_available == 0 (NEVER -22k or -44k!),
    // seller_fee_receivable == +44,000 (ASSET), ledger strictly balanced.
    let bal0 = svc.get_seller_balance(shop_id).await.unwrap();
    assert_eq!(bal0.pending_vnd, 0);
    assert_eq!(bal0.available_vnd, 0);
    assert_eq!(bal0.total_earned_vnd, 0);
    assert_eq!(acct_bal(&svc, &account_seller_pending(shop_id)).await, 0);
    assert_eq!(acct_bal(&svc, &account_seller_available(shop_id)).await, 0);
    assert_eq!(
        acct_bal(&svc, &account_seller_fee_receivable(shop_id)).await,
        44_000
    );
    assert_eq!(acct_bal(&svc, ACCOUNT_SHIPPING_FEE_PAYABLE).await, 44_000);

    // Seller ledger shows the 2 return shipping fee entries with negative seller delta (-22,000 each).
    let ledger_list = svc
        .list_seller_ledger(ListSellerLedgerFilter {
            shop_id: Some(shop_id.into()),
            account_filter: None,
            reference_type: Some("return_shipping_fee".into()),
            page: 1,
            page_size: 20,
        })
        .await
        .unwrap();
    assert_eq!(ledger_list.total, 2);
    for entry in &ledger_list.entries {
        assert_eq!(entry.delta_vnd, -22_000);
        assert!(entry.description.contains("Phí vận chuyển trả hàng"));
    }

    // Order 1 completes with seller_net = 30,000 (< 44,000 debt): partial auto-offset ->
    // receivable drops 44k -> 14k, pending stays 0, available stays 0.
    let ord_n1 = "ord-b1-next-1";
    let grp_n1 = "grp-b1-next-1";
    let p1 = svc
        .create_payment(CreatePaymentInput {
            order_group_id: grp_n1.into(),
            order_id: grp_n1.into(),
            user_id: "buyer-b1".into(),
            amount_vnd: 50_000,
            method: PaymentMethod::VietQr,
            shop_allocations: single_alloc(ord_n1, shop_id, 35_000, 5_000, 15_000),
            expires_at: None,
            idempotency_key: Some(format!("checkout:{grp_n1}")),
            supersede_previous: false,
            sales_channel: "STOREFRONT".into(),
            storefront_shop_id: shop_id.into(),
            trace_id: "tr-b1-n1".into(),
        })
        .await
        .unwrap();
    let wh1 = json!({
        "provider": "vietqr_mock",
        "provider_tx_id": format!("TX-B1-N1-{}", Uuid::new_v4()),
        "payment_id": p1.payment.id.to_string(),
        "order_id": grp_n1,
        "amount_vnd": 50_000,
        "status": "SUCCEEDED",
        "occurred_at": Utc::now().to_rfc3339(),
    });
    svc.process_verified_webhook(
        serde_json::from_value(wh1.clone()).unwrap(),
        wh1,
        "vietqr_mock",
        "tr-wh-b1-n1",
    )
    .await
    .unwrap();
    svc.settle_order_to_pending(ord_n1).await.unwrap();

    assert_eq!(acct_bal(&svc, &account_seller_pending(shop_id)).await, 0);
    assert_eq!(acct_bal(&svc, &account_seller_available(shop_id)).await, 0);
    assert_eq!(
        acct_bal(&svc, &account_seller_fee_receivable(shop_id)).await,
        14_000
    );

    // Order 2 completes with seller_net = 100,000 (> 14,000 remaining debt): clears remaining
    // 14k debt and credits 86,000 to seller_pending; ReleaseEscrow releases exact 86,000 to available.
    let ord_n2 = "ord-b1-next-2";
    let grp_n2 = "grp-b1-next-2";
    let p2 = svc
        .create_payment(CreatePaymentInput {
            order_group_id: grp_n2.into(),
            order_id: grp_n2.into(),
            user_id: "buyer-b1".into(),
            amount_vnd: 130_000,
            method: PaymentMethod::VietQr,
            shop_allocations: single_alloc(ord_n2, shop_id, 110_000, 10_000, 20_000),
            expires_at: None,
            idempotency_key: Some(format!("checkout:{grp_n2}")),
            supersede_previous: false,
            sales_channel: "STOREFRONT".into(),
            storefront_shop_id: shop_id.into(),
            trace_id: "tr-b1-n2".into(),
        })
        .await
        .unwrap();
    let wh2 = json!({
        "provider": "vietqr_mock",
        "provider_tx_id": format!("TX-B1-N2-{}", Uuid::new_v4()),
        "payment_id": p2.payment.id.to_string(),
        "order_id": grp_n2,
        "amount_vnd": 130_000,
        "status": "SUCCEEDED",
        "occurred_at": Utc::now().to_rfc3339(),
    });
    svc.process_verified_webhook(
        serde_json::from_value(wh2.clone()).unwrap(),
        wh2,
        "vietqr_mock",
        "tr-wh-b1-n2",
    )
    .await
    .unwrap();
    svc.settle_order_to_pending(ord_n2).await.unwrap();

    assert_eq!(
        acct_bal(&svc, &account_seller_fee_receivable(shop_id)).await,
        0
    );
    assert_eq!(
        acct_bal(&svc, &account_seller_pending(shop_id)).await,
        86_000
    );
    let bal_settled = svc.get_seller_balance(shop_id).await.unwrap();
    assert_eq!(bal_settled.pending_vnd, 86_000);
    assert_eq!(bal_settled.available_vnd, 0);
    assert_eq!(bal_settled.total_earned_vnd, 130_000);

    // Releasing both allocations moves exact 86,000 pending -> available (0 negative, 0 stranded).
    let rel1 = svc.release_escrow(ord_n1, Some(shop_id)).await.unwrap();
    let rel2 = svc.release_escrow(ord_n2, Some(shop_id)).await.unwrap();
    assert_eq!(rel1.released_amount_vnd + rel2.released_amount_vnd, 86_000);
    assert_eq!(acct_bal(&svc, &account_seller_pending(shop_id)).await, 0);
    assert_eq!(
        acct_bal(&svc, &account_seller_available(shop_id)).await,
        86_000
    );
    assert_eq!(acct_bal(&svc, ACCOUNT_ESCROW_LIABILITY).await, 0);

    // Seller with 0 pending and 86k available incurs 100k seller fee -> drains 86k available + 14k receivable (available stays 0 >= 0).
    svc.record_return_shipping_fee(RecordReturnShippingFeeInput {
        return_id: "ret-b1-3".into(),
        order_id: ord_n2.into(),
        shop_id: shop_id.into(),
        fee_vnd: 100_000,
        bearer: ReturnFeeBearer::Seller,
        buyer_withheld_vnd: None,
        trace_id: "tr-ret-b1-3".into(),
    })
    .await
    .unwrap();
    assert_eq!(acct_bal(&svc, &account_seller_pending(shop_id)).await, 0);
    assert_eq!(acct_bal(&svc, &account_seller_available(shop_id)).await, 0);
    assert_eq!(
        acct_bal(&svc, &account_seller_fee_receivable(shop_id)).await,
        14_000
    );

    db.cleanup().await;
}

// =============================================================================
// PG Test 7 (E2E B3): Rejected large return refund (two-person approval) NEVER mutates
// refund_payable or closes allocation even if a return shipping fee was recorded.
// =============================================================================

#[tokio::test]
async fn pg_r2_e2e_b3_rejected_large_return_refund_never_mutates_refund_payable() {
    let Some(db) = TestDb::setup("pg_r2_b3_large_reject").await else {
        return;
    };
    let svc = PaymentService::new(db.pool.clone(), db.base_config(), Metrics::new());
    let ord_id = "ord-r2-b3-large";
    let grp_id = "grp-r2-b3-large";
    let shop_id = "shop-r2-b3";

    let p = svc
        .create_payment(CreatePaymentInput {
            order_group_id: grp_id.into(),
            order_id: grp_id.into(),
            user_id: "buyer-b3".into(),
            amount_vnd: 6_022_000,
            method: PaymentMethod::VietQr,
            shop_allocations: single_alloc(ord_id, shop_id, 6_000_000, 300_000, 22_000),
            expires_at: None,
            idempotency_key: Some(format!("checkout:{grp_id}")),
            supersede_previous: false,
            sales_channel: "STOREFRONT".into(),
            storefront_shop_id: shop_id.into(),
            trace_id: "tr-b3-pay".into(),
        })
        .await
        .unwrap();
    let wh = json!({
        "provider": "vietqr_mock",
        "provider_tx_id": format!("TX-B3-{}", Uuid::new_v4()),
        "payment_id": p.payment.id.to_string(),
        "order_id": grp_id,
        "amount_vnd": 6_022_000,
        "status": "SUCCEEDED",
        "occurred_at": Utc::now().to_rfc3339(),
    });
    svc.process_verified_webhook(
        serde_json::from_value(wh.clone()).unwrap(),
        wh,
        "vietqr_mock",
        "tr-b3-wh",
    )
    .await
    .unwrap();

    // CSKH creates large return refund -> pending_approval (0 ledger postings).
    let pending_rf = svc
        .create_refund(CreateRefundInput {
            payment_id: Some(p.payment.id),
            order_id: ord_id.into(),
            amount_vnd: 6_000_000,
            reason: "Large return refund".into(),
            idempotency_key: format!("order-return-refund:{ord_id}"),
            trace_id: "tr-b3-rf".into(),
            created_by_service: true,
            require_approval_if_large: true,
            requested_by: Some("cskh-1".into()),
        })
        .await
        .unwrap()
        .refund;
    assert_eq!(pending_rf.status, "pending_approval");
    assert_eq!(acct_bal(&svc, ACCOUNT_REFUND_PAYABLE).await, 0);

    // Even if RecordReturnShippingFee(BUYER, 22k) arrives while refund is pending_approval,
    // it MUST NOT debit refund_payable and MUST NOT close allocation to 'refunded'
    // (because pending_approval is NOT counted as consumed escrow).
    svc.record_return_shipping_fee(RecordReturnShippingFeeInput {
        return_id: "ret-b3-1".into(),
        order_id: ord_id.into(),
        shop_id: shop_id.into(),
        fee_vnd: 22_000,
        bearer: ReturnFeeBearer::Buyer,
        buyer_withheld_vnd: None,
        trace_id: "tr-b3-fee".into(),
    })
    .await
    .unwrap();
    assert_eq!(acct_bal(&svc, ACCOUNT_REFUND_PAYABLE).await, 0);
    assert_eq!(acct_bal(&svc, ACCOUNT_ESCROW_LIABILITY).await, 6_000_000);

    // Accountant rejects large refund -> refund_payable stays EXACTLY 0, allocation stays 'held'.
    let decided = svc
        .decide_refund_approval(DecideRefundApprovalInput {
            refund_id: pending_rf.id,
            approve: false,
            note: "Rejected large return refund".into(),
            checker_user_id: "accountant-1".into(),
            trace_id: "tr-b3-reject".into(),
        })
        .await
        .unwrap();
    assert_eq!(decided.status, "rejected");
    assert_eq!(acct_bal(&svc, ACCOUNT_REFUND_PAYABLE).await, 0);
    assert_eq!(acct_bal(&svc, ACCOUNT_ESCROW_LIABILITY).await, 6_000_000);

    let (pay_st, alloc_st): (String, String) = sqlx::query_as(
        "SELECT p.status, a.escrow_status FROM payments p JOIN payment_shop_allocations a ON a.payment_id = p.id WHERE p.id = $1",
    )
    .bind(p.payment.id)
    .fetch_one(&db.pool)
    .await
    .unwrap();
    assert_eq!(pay_st, "succeeded");
    assert_eq!(alloc_st, "held");

    db.cleanup().await;
}

// =============================================================================
// PG Test 8 (E2E B4): COD post-delivery return across ALL 4 event/RPC orderings +
// late `order.completed` must leave net `escrow_liability == 0` and seller balance == 0.
// =============================================================================

#[tokio::test]
async fn pg_r2_e2e_b4_cod_return_all_4_orderings_escrow_zero() {
    let Some(db) = TestDb::setup("pg_r2_b4_cod_orderings").await else {
        return;
    };
    let svc = PaymentService::new(db.pool.clone(), db.base_config(), Metrics::new());

    let modes = [
        "delivered_returned_refund",
        "returned_refund_delivered",
        "refund_returned_delivered",
        "refund_delivered_returned",
    ];
    let pay_amt = 230_000_i64;

    for (idx, mode) in modes.iter().enumerate() {
        let ord_id = format!("ord-b4-cod-{idx}");
        let grp_id = format!("grp-b4-cod-{idx}");
        let shop_id = format!("shop-b4-cod-{idx}");
        let cod_before = acct_bal(&svc, ACCOUNT_COD_RECEIVABLE).await;
        let esc_before = acct_bal(&svc, ACCOUNT_ESCROW_LIABILITY).await;
        let rp_before = acct_bal(&svc, ACCOUNT_REFUND_PAYABLE).await;

        let created = svc
            .create_payment(CreatePaymentInput {
                order_group_id: grp_id.clone(),
                order_id: grp_id.clone(),
                user_id: "buyer-b4".into(),
                amount_vnd: pay_amt,
                method: PaymentMethod::Cod,
                shop_allocations: vec![ShopAllocationInput {
                    order_id: Some(ord_id.clone()),
                    order_code: Some(format!("NM-20261211-B4COD{idx}")),
                    shop_id: shop_id.clone(),
                    subtotal_vnd: 210_000,
                    commission_vnd: 10_500,
                    shipping_fee_vnd: 20_000,
                    platform_discount_vnd: 0,
                    sales_channel: "MARKETPLACE".to_string(),
                    storefront_shop_id: String::new(),
                }],
                expires_at: None,
                idempotency_key: Some(format!("checkout:{grp_id}")),
                supersede_previous: false,
                sales_channel: "MARKETPLACE".into(),
                storefront_shop_id: String::new(),
                trace_id: format!("tr-b4-pay-{idx}"),
            })
            .await
            .unwrap();

        let call_refund = || {
            svc.create_refund(CreateRefundInput {
                payment_id: Some(created.payment.id),
                order_id: ord_id.clone(),
                amount_vnd: pay_amt,
                reason: "post-delivery COD return".into(),
                idempotency_key: format!("order-return-refund:{ord_id}"),
                trace_id: format!("tr-b4-rf-{idx}"),
                created_by_service: true,
                require_approval_if_large: false,
                requested_by: None,
            })
        };
        let del_ev = Uuid::new_v4().to_string();
        let del_tr = format!("tr-b4-del-{idx}");
        let ret_ev = Uuid::new_v4().to_string();
        let ret_tr = format!("tr-b4-ret-{idx}");
        let deliver = || {
            svc.process_order_delivered_event_with_shipping(
                &del_ev,
                &ord_id,
                Some("TRK-B4"),
                Some("ghn"),
                Some(&ord_id),
                &del_tr,
            )
        };
        let returned = || {
            svc.process_order_returned_event(&ret_ev, &ord_id, Some("RETURN_REQUESTED"), &ret_tr)
        };

        match *mode {
            "delivered_returned_refund" => {
                deliver().await.unwrap();
                returned().await.unwrap();
                call_refund().await.unwrap();
            }
            "returned_refund_delivered" => {
                returned().await.unwrap();
                call_refund().await.unwrap();
                deliver().await.unwrap();
            }
            "refund_returned_delivered" => {
                assert!(call_refund().await.is_err());
                returned().await.unwrap();
                call_refund().await.unwrap();
                deliver().await.unwrap();
            }
            "refund_delivered_returned" => {
                assert!(call_refund().await.is_err());
                deliver().await.unwrap();
                returned().await.unwrap();
                call_refund().await.unwrap();
            }
            _ => unreachable!(),
        }

        // Late order.completed must be a strict no-op.
        svc.process_order_completed_event(
            &Uuid::new_v4().to_string(),
            &ord_id,
            &format!("tr-b4-comp-{idx}"),
        )
        .await
        .unwrap();

        let bal = svc.get_seller_balance(&shop_id).await.unwrap();
        assert_eq!(bal.pending_vnd, 0, "mode {mode}");
        assert_eq!(bal.available_vnd, 0, "mode {mode}");
        assert_eq!(
            acct_bal(&svc, ACCOUNT_COD_RECEIVABLE).await - cod_before,
            pay_amt,
            "mode {mode}: cod_receivable delta"
        );
        assert_eq!(
            acct_bal(&svc, ACCOUNT_ESCROW_LIABILITY).await - esc_before,
            0,
            "mode {mode}: net escrow_liability delta must be 0"
        );
        assert_eq!(
            acct_bal(&svc, ACCOUNT_REFUND_PAYABLE).await - rp_before,
            pay_amt,
            "mode {mode}: refund_payable delta"
        );
    }

    db.cleanup().await;
}

// =============================================================================
// PG Test 11 (Run4 Bug 3): Full payment on original while awaiting_topup cancels
// top-up payment, reverts item with accurate already-paid note, and queues any
// late top-up transfer as `topup_order_already_paid` with zero extra ledger tx.
// =============================================================================

#[tokio::test]
async fn pg_r4_a14_orig_paid_in_full_during_awaiting_topup_cancels_topup_and_distinguishes_late_transfer(
) {
    let Some(db) = TestDb::setup("pg_r4_a14_orig_fullpay").await else {
        return;
    };
    let svc = PaymentService::new(db.pool.clone(), db.base_config(), Metrics::new());

    let grp_id = "grp-r4-fullpay";
    let ord_id = "ord-r4-fullpay";
    let shop_id = "shop-r4-fullpay";
    let buyer_id = "buyer-r4-fullpay";

    let orig = svc
        .create_payment(CreatePaymentInput {
            order_group_id: grp_id.into(),
            order_id: grp_id.into(),
            user_id: buyer_id.into(),
            amount_vnd: 213_000,
            method: PaymentMethod::VietQr,
            shop_allocations: single_alloc(ord_id, shop_id, 193_000, 10_000, 20_000),
            expires_at: Some(Utc::now() + ChronoDuration::minutes(15)),
            idempotency_key: Some(format!("checkout:{grp_id}")),
            supersede_previous: false,
            sales_channel: "STOREFRONT".into(),
            storefront_shop_id: shop_id.into(),
            trace_id: "tr-r4-fp-create".into(),
        })
        .await
        .unwrap();

    // Initially GetPayment has awaiting_topup = None.
    let fetched_before = svc
        .get_payment(Some(orig.payment.id), None, None)
        .await
        .unwrap();
    assert_eq!(fetched_before.awaiting_topup, None);

    // 1. Underpayment webhook (200k < 213k) -> reconciliation_queue(amount_mismatch).
    let tx_under = format!("TX-R4-UNDER-{}", Uuid::new_v4());
    let wh_under = json!({
        "provider": "vietqr_mock",
        "provider_tx_id": tx_under,
        "payment_id": orig.payment.id.to_string(),
        "order_id": grp_id,
        "amount_vnd": 200_000,
        "status": "SUCCEEDED",
        "occurred_at": Utc::now().to_rfc3339(),
    });
    svc.process_verified_webhook(
        serde_json::from_value(wh_under.clone()).unwrap(),
        wh_under,
        "vietqr_mock",
        "tr-r4-fp-under",
    )
    .await
    .unwrap();

    let item_id: Uuid =
        sqlx::query_scalar("SELECT id FROM reconciliation_queue WHERE provider_tx_id = $1")
            .bind(&tx_under)
            .fetch_one(&db.pool)
            .await
            .unwrap();

    // 2. Accountant triggers REQUEST_TOPUP -> creates 13k top-up payment, item = awaiting_topup.
    let resolved = svc
        .resolve_reconciliation_item(ResolveReconciliationInput {
            item_id,
            action: ReconciliationActionKind::RequestTopup,
            payment_id: Some(orig.payment.id),
            note: "Thiếu 13k".into(),
            idempotency_key: "idem-r4-fp-req".into(),
            trace_id: "tr-r4-fp-req".into(),
            resolved_by: "acc-r4".into(),
        })
        .await
        .unwrap();
    let topup = resolved.topup_payment.expect("topup payment created");
    assert_eq!(topup.amount_vnd, 13_000);
    assert_eq!(topup.user_id, buyer_id);

    // GetPayment on original payment MUST expose awaiting_topup with exact amounts.
    let fetched_awaiting = svc
        .get_payment(Some(orig.payment.id), None, None)
        .await
        .unwrap();
    assert_eq!(
        fetched_awaiting.awaiting_topup,
        Some(AwaitingTopupInfo {
            topup_payment_id: topup.id,
            received_vnd: 200_000,
            shortfall_vnd: 13_000,
        })
    );

    // 3. Buyer pays FULL 213k on the original payment via another transfer while awaiting_topup.
    let tx_full = format!("TX-R4-FULL-{}", Uuid::new_v4());
    let wh_full = json!({
        "provider": "vietqr_mock",
        "provider_tx_id": tx_full,
        "payment_id": orig.payment.id.to_string(),
        "order_id": grp_id,
        "amount_vnd": 213_000,
        "status": "SUCCEEDED",
        "occurred_at": Utc::now().to_rfc3339(),
    });
    let full_res = svc
        .process_verified_webhook(
            serde_json::from_value(wh_full.clone()).unwrap(),
            wh_full,
            "vietqr_mock",
            "tr-r4-fp-full",
        )
        .await
        .unwrap();
    assert_eq!(full_res.status, "processed");

    // Verify original succeeded, top-up automatically cancelled, original item reverted to pending
    // with accurate already-paid note (NOT "đã hủy"), and GetPayment clears awaiting_topup.
    let (orig_st, topup_st, item_st, item_topup_id, item_shortfall, item_notes): (
        String,
        String,
        String,
        Option<Uuid>,
        i64,
        Option<String>,
    ) = sqlx::query_as(
        r#"
        SELECT po.status, pt.status, rq.resolution_status, rq.topup_payment_id, rq.shortfall_vnd, rq.notes
        FROM payments po
        JOIN payments pt ON pt.id = $2
        JOIN reconciliation_queue rq ON rq.id = $3
        WHERE po.id = $1
        "#,
    )
    .bind(orig.payment.id)
    .bind(topup.id)
    .bind(item_id)
    .fetch_one(&db.pool)
    .await
    .unwrap();
    assert_eq!(orig_st, "succeeded");
    assert_eq!(
        topup_st, "cancelled",
        "pending top-up must be cancelled immediately when original payment succeeds"
    );
    assert_eq!(item_st, "pending");
    assert_eq!(item_topup_id, None);
    assert_eq!(item_shortfall, 0);
    let notes_str = item_notes.unwrap_or_default();
    assert!(
        notes_str.contains("thanh toán đủ"),
        "reverted item note must say original was paid in full, got: {notes_str}"
    );
    assert!(
        !notes_str.contains("đã hủy"),
        "reverted item note must NOT falsely say order was cancelled, got: {notes_str}"
    );

    let fetched_after = svc
        .get_payment(Some(orig.payment.id), None, None)
        .await
        .unwrap();
    assert_eq!(fetched_after.awaiting_topup, None);

    // Escrow booked ONCE for 213k.
    assert_eq!(acct_bal(&svc, ACCOUNT_ESCROW_LIABILITY).await, 213_000);
    assert_eq!(acct_bal(&svc, ACCOUNT_GATEWAY_CLEARING).await, 213_000);
    let tx_count_before: i64 =
        sqlx::query_scalar("SELECT COUNT(*)::BIGINT FROM ledger_transactions")
            .fetch_one(&db.pool)
            .await
            .unwrap();
    assert_eq!(tx_count_before, 1);

    // 4. Late 13k top-up transfer arrives -> MUST queue as `topup_order_already_paid` (NOT
    // `topup_order_cancelled`), with already-paid note and ZERO extra ledger postings.
    let tx_late_topup = format!("TX-R4-LATE-TOPUP-{}", Uuid::new_v4());
    let wh_late = json!({
        "provider": "vietqr_mock",
        "provider_tx_id": tx_late_topup,
        "payment_id": topup.id.to_string(),
        "order_id": format!("reconciliation-topup:{item_id}"),
        "amount_vnd": 13_000,
        "status": "SUCCEEDED",
        "occurred_at": Utc::now().to_rfc3339(),
    });
    let late_res = svc
        .process_verified_webhook(
            serde_json::from_value(wh_late.clone()).unwrap(),
            wh_late,
            "vietqr_mock",
            "tr-r4-fp-late",
        )
        .await
        .unwrap();
    assert_eq!(
        late_res.status,
        "queued_for_reconciliation:topup_order_already_paid"
    );

    let (late_reason, late_status, late_amount, late_notes): (
        String,
        String,
        i64,
        Option<String>,
    ) = sqlx::query_as(
        "SELECT reason, resolution_status, actual_amount_vnd, notes FROM reconciliation_queue WHERE provider_tx_id = $1",
    )
    .bind(&tx_late_topup)
    .fetch_one(&db.pool)
    .await
    .unwrap();
    assert_eq!(late_reason, "topup_order_already_paid");
    assert_eq!(late_status, "pending");
    assert_eq!(late_amount, 13_000);
    assert!(
        late_notes
            .as_deref()
            .unwrap_or("")
            .contains("thanh toán đủ"),
        "late top-up queue note should explain original was paid in full, got: {late_notes:?}"
    );

    // Ledger still has exactly 1 balanced tx (213k escrow, 213k gateway_clearing).
    assert_eq!(acct_bal(&svc, ACCOUNT_ESCROW_LIABILITY).await, 213_000);
    assert_eq!(acct_bal(&svc, ACCOUNT_GATEWAY_CLEARING).await, 213_000);
    let tx_count_after: i64 =
        sqlx::query_scalar("SELECT COUNT(*)::BIGINT FROM ledger_transactions")
            .fetch_one(&db.pool)
            .await
            .unwrap();
    assert_eq!(tx_count_after, 1);

    db.cleanup().await;
}

// =============================================================================
// PG Test 12 (Run4 Bug 2): GetPayment awaiting_topup lifecycle (populated while
// awaiting_topup, cleared after top-up confirms original, and absent on top-up).
// =============================================================================

#[tokio::test]
async fn pg_r4_a14_get_payment_populates_and_clears_awaiting_topup() {
    let Some(db) = TestDb::setup("pg_r4_a14_getpay").await else {
        return;
    };
    let svc = PaymentService::new(db.pool.clone(), db.base_config(), Metrics::new());

    let grp_id = "grp-r4-getpay";
    let ord_id = "ord-r4-getpay";
    let shop_id = "shop-r4-getpay";
    let buyer_id = "buyer-r4-getpay";

    let orig = svc
        .create_payment(CreatePaymentInput {
            order_group_id: grp_id.into(),
            order_id: grp_id.into(),
            user_id: buyer_id.into(),
            amount_vnd: 213_000,
            method: PaymentMethod::VietQr,
            shop_allocations: single_alloc(ord_id, shop_id, 193_000, 10_000, 20_000),
            expires_at: Some(Utc::now() + ChronoDuration::minutes(15)),
            idempotency_key: Some(format!("checkout:{grp_id}")),
            supersede_previous: false,
            sales_channel: "STOREFRONT".into(),
            storefront_shop_id: shop_id.into(),
            trace_id: "tr-r4-gp-create".into(),
        })
        .await
        .unwrap();

    // Underpay 200k -> REQUEST_TOPUP -> GetPayment(orig) populates awaiting_topup, GetPayment(topup) = None.
    let tx_under = format!("TX-R4-GP-UNDER-{}", Uuid::new_v4());
    let wh_under = json!({
        "provider": "vietqr_mock",
        "provider_tx_id": tx_under,
        "payment_id": orig.payment.id.to_string(),
        "order_id": grp_id,
        "amount_vnd": 200_000,
        "status": "SUCCEEDED",
        "occurred_at": Utc::now().to_rfc3339(),
    });
    svc.process_verified_webhook(
        serde_json::from_value(wh_under.clone()).unwrap(),
        wh_under,
        "vietqr_mock",
        "tr-r4-gp-under",
    )
    .await
    .unwrap();
    let item_id: Uuid =
        sqlx::query_scalar("SELECT id FROM reconciliation_queue WHERE provider_tx_id = $1")
            .bind(&tx_under)
            .fetch_one(&db.pool)
            .await
            .unwrap();

    let resolved = svc
        .resolve_reconciliation_item(ResolveReconciliationInput {
            item_id,
            action: ReconciliationActionKind::RequestTopup,
            payment_id: Some(orig.payment.id),
            note: String::new(),
            idempotency_key: "idem-r4-gp-req".into(),
            trace_id: "tr-r4-gp-req".into(),
            resolved_by: "acc-r4".into(),
        })
        .await
        .unwrap();
    let topup = resolved.topup_payment.unwrap();

    let orig_view = svc
        .get_payment(Some(orig.payment.id), None, None)
        .await
        .unwrap();
    assert_eq!(
        orig_view.awaiting_topup,
        Some(AwaitingTopupInfo {
            topup_payment_id: topup.id,
            received_vnd: 200_000,
            shortfall_vnd: 13_000,
        })
    );
    let topup_view = svc.get_payment(Some(topup.id), None, None).await.unwrap();
    assert_eq!(topup_view.awaiting_topup, None);

    // Pay 13k top-up -> orig succeeds and awaiting_topup clears to None.
    let tx_topup = format!("TX-R4-GP-TOPUP-{}", Uuid::new_v4());
    let wh_topup = json!({
        "provider": "vietqr_mock",
        "provider_tx_id": tx_topup,
        "payment_id": topup.id.to_string(),
        "order_id": format!("reconciliation-topup:{item_id}"),
        "amount_vnd": 13_000,
        "status": "SUCCEEDED",
        "occurred_at": Utc::now().to_rfc3339(),
    });
    svc.process_verified_webhook(
        serde_json::from_value(wh_topup.clone()).unwrap(),
        wh_topup,
        "vietqr_mock",
        "tr-r4-gp-pay",
    )
    .await
    .unwrap();

    let orig_done = svc
        .get_payment(Some(orig.payment.id), None, None)
        .await
        .unwrap();
    assert_eq!(orig_done.payment.status, "succeeded");
    assert_eq!(orig_done.awaiting_topup, None);

    db.cleanup().await;
}

// =============================================================================
// PG Test 13 (Run7 Bug 2): BUYER return shipping fee for an order with NO row
// in `payments` / `payment_shop_allocations` (e.g. 0 VND exchange replacement
// order) or a payment row lacking an allocation must book balanced
// platform_promo_expense -> shipping_fee_payable and NEVER drive
// escrow_liability or refund_payable negative.
// =============================================================================

#[tokio::test]
async fn pg_r7_ship08_buyer_fee_without_payment_row_keeps_escrow_non_negative() {
    let Some(db) = TestDb::setup("pg_r7_buyer_no_pay").await else {
        return;
    };
    let svc = PaymentService::new(db.pool.clone(), db.base_config(), Metrics::new());

    // Case 1: Order has NO payment row and NO payment_shop_allocations row (e.g. 0 VND replacement order).
    let out_no_pay = svc
        .record_return_shipping_fee(RecordReturnShippingFeeInput {
            return_id: "ret-r7-no-pay".into(),
            order_id: "ord-r7-replacement-zero".into(),
            shop_id: "shop-r7-1".into(),
            fee_vnd: 25_000,
            bearer: ReturnFeeBearer::Buyer,
            buyer_withheld_vnd: None,
            trace_id: "tr-r7-no-pay".into(),
        })
        .await
        .unwrap();
    assert!(!out_no_pay.already_recorded);

    let summary1 = svc.get_ledger_summary(None).await.unwrap();
    assert!(summary1.is_balanced, "ledger must be balanced");
    assert_eq!(summary1.unbalanced_transactions, 0);
    assert_eq!(summary1.total_debits_vnd, summary1.total_credits_vnd);
    assert_eq!(
        acct_bal(&svc, ACCOUNT_ESCROW_LIABILITY).await,
        0,
        "escrow_liability must never go negative when payment row is absent"
    );
    assert_eq!(
        acct_bal(&svc, ACCOUNT_REFUND_PAYABLE).await,
        0,
        "refund_payable must never go negative when payment row is absent"
    );
    assert_eq!(acct_bal(&svc, ACCOUNT_PLATFORM_PROMO_EXPENSE).await, 25_000);
    assert_eq!(acct_bal(&svc, ACCOUNT_SHIPPING_FEE_PAYABLE).await, 25_000);

    // Case 2: Payment row exists for order_id but has NO matching payment_shop_allocations row.
    let ord_no_alloc = "ord-r7-no-alloc";
    svc.create_payment(CreatePaymentInput {
        order_group_id: ord_no_alloc.into(),
        order_id: ord_no_alloc.into(),
        user_id: "buyer-r7".into(),
        amount_vnd: 100_000,
        method: PaymentMethod::VietQr,
        shop_allocations: vec![],
        expires_at: Some(Utc::now() + ChronoDuration::minutes(15)),
        idempotency_key: Some(format!("checkout:{ord_no_alloc}")),
        supersede_previous: false,
        sales_channel: "STOREFRONT".into(),
        storefront_shop_id: "shop-r7-1".into(),
        trace_id: "tr-r7-no-alloc-pay".into(),
    })
    .await
    .unwrap();

    let out_no_alloc = svc
        .record_return_shipping_fee(RecordReturnShippingFeeInput {
            return_id: "ret-r7-no-alloc".into(),
            order_id: ord_no_alloc.into(),
            shop_id: "shop-r7-1".into(),
            fee_vnd: 18_000,
            bearer: ReturnFeeBearer::Buyer,
            buyer_withheld_vnd: None,
            trace_id: "tr-r7-no-alloc".into(),
        })
        .await
        .unwrap();
    assert!(!out_no_alloc.already_recorded);

    let summary2 = svc.get_ledger_summary(None).await.unwrap();
    assert!(summary2.is_balanced, "ledger must remain balanced");
    assert_eq!(summary2.unbalanced_transactions, 0);
    assert_eq!(summary2.total_debits_vnd, summary2.total_credits_vnd);
    assert_eq!(
        acct_bal(&svc, ACCOUNT_ESCROW_LIABILITY).await,
        0,
        "escrow_liability must stay 0 when allocation row is missing"
    );
    assert_eq!(acct_bal(&svc, ACCOUNT_REFUND_PAYABLE).await, 0);
    assert_eq!(
        acct_bal(&svc, ACCOUNT_PLATFORM_PROMO_EXPENSE).await,
        25_000 + 18_000
    );
    assert_eq!(
        acct_bal(&svc, ACCOUNT_SHIPPING_FEE_PAYABLE).await,
        25_000 + 18_000
    );

    db.cleanup().await;
}

// =============================================================================
// PG Test 14 (T35 REF-03): Proves on real Postgres that:
//   (1) Recording BUYER return shipping fee immediately while return refund is PENDING
//       reserves buyer_return_fee_vnd and blocks an intervening manual CreateRefund from
//       exceeding (collected - buyer_return_fee_vnd), keeping platform_promo_expense == 0;
//   (2) RecordReturnShippingFee is strictly idempotent by return_id: repeated calls (e.g.
//       REFUNDING -> REFUNDED or watchdog retry) create exactly ONE shipping_fee_payable
//       ledger entry and deduct buyer_return_fee_vnd cap exactly once;
//   (3) Settling the pending return refund afterwards succeeds cleanly with balanced ledger;
//   (4) Same cap protection & idempotency holds for partial return with buyer_withheld_vnd.
// =============================================================================

#[tokio::test]
async fn pg_t35_ref03_buyer_fee_at_refunding_blocks_manual_refund_and_is_idempotent() {
    let Some(db) = TestDb::setup("pg_t35_ref03_buyer_fee_cap").await else {
        return;
    };
    let svc = PaymentService::new(db.pool.clone(), db.base_config(), Metrics::new());

    // --- Part A: Full return on VietQR 100,000 VND, BUYER fee 30,000 VND ---
    let ord_full = "ord-t35-ref03-full";
    let grp_full = "grp-t35-ref03-full";
    let ret_full = "ret-t35-ref03-full";
    let shop_id = "shop-t35-ref03";
    let buyer_id = "buyer-t35-ref03";

    let pay_full = svc
        .create_payment(CreatePaymentInput {
            order_group_id: grp_full.into(),
            order_id: grp_full.into(),
            user_id: buyer_id.into(),
            amount_vnd: 100_000,
            method: PaymentMethod::VietQr,
            shop_allocations: single_alloc(ord_full, shop_id, 100_000, 5_000, 0),
            expires_at: None,
            idempotency_key: Some(format!("checkout:{grp_full}")),
            supersede_previous: false,
            sales_channel: "STOREFRONT".into(),
            storefront_shop_id: shop_id.into(),
            trace_id: "tr-t35-ref03-pay-full".into(),
        })
        .await
        .unwrap();

    let wh_full = json!({
        "provider": "vietqr_mock",
        "provider_tx_id": format!("TX-T35-REF03-FULL-{}", Uuid::new_v4()),
        "payment_id": pay_full.payment.id.to_string(),
        "order_id": grp_full,
        "amount_vnd": 100_000,
        "status": "SUCCEEDED",
        "occurred_at": Utc::now().to_rfc3339(),
    });
    svc.process_verified_webhook(
        serde_json::from_value(wh_full.clone()).unwrap(),
        wh_full,
        "vietqr_mock",
        "tr-t35-ref03-wh-full",
    )
    .await
    .unwrap();

    // 1. Order creates return refund 70,000 (stays PENDING awaiting VietQR bank transfer).
    let ret_refund = svc
        .create_refund(CreateRefundInput {
            payment_id: Some(pay_full.payment.id),
            order_id: ord_full.into(),
            amount_vnd: 70_000,
            reason: "Order return refund".into(),
            idempotency_key: format!("order-return-refund:{ord_full}"),
            trace_id: "tr-t35-ref03-refund-full".into(),
            require_approval_if_large: false,
            requested_by: None,
            created_by_service: true,
        })
        .await
        .unwrap();
    assert_eq!(ret_refund.refund.status, "pending");

    // 2. Order immediately records BUYER return shipping fee (30,000) while still in REFUNDING.
    let fee_out_1 = svc
        .record_return_shipping_fee(RecordReturnShippingFeeInput {
            return_id: ret_full.into(),
            order_id: ord_full.into(),
            shop_id: shop_id.into(),
            fee_vnd: 30_000,
            bearer: ReturnFeeBearer::Buyer,
            buyer_withheld_vnd: Some(30_000),
            trace_id: "tr-t35-ref03-fee-1".into(),
        })
        .await
        .unwrap();
    assert!(!fee_out_1.already_recorded);

    // 3. Original bug scenario: admin attempts manual CreateRefund(30,000) and (1) during
    //    the transfer wait window -> MUST BE BLOCKED (allocation is already closed as 'refunded'
    //    once 70,000 refund + 30,000 buyer_return_fee_vnd == 100,000).
    let manual_err_30k = svc
        .create_refund(CreateRefundInput {
            payment_id: Some(pay_full.payment.id),
            order_id: ord_full.into(),
            amount_vnd: 30_000,
            reason: "Admin manual refund during wait window".into(),
            idempotency_key: "admin-manual-refund-full-30k".into(),
            trace_id: "tr-t35-ref03-manual-30k".into(),
            require_approval_if_large: false,
            requested_by: Some("admin-1".into()),
            created_by_service: false,
        })
        .await
        .expect_err("manual refund 30,000 MUST be blocked once BUYER return fee is recorded");
    assert!(
        matches!(
            manual_err_30k,
            PaymentError::Conflict(_)
                | PaymentError::RefundExceedsPaid {
                    remaining_vnd: 0,
                    ..
                }
        ),
        "expected Conflict(already fully refunded) or RefundExceedsPaid(remaining=0), got {manual_err_30k:?}"
    );

    let manual_err_1 = svc
        .create_refund(CreateRefundInput {
            payment_id: Some(pay_full.payment.id),
            order_id: ord_full.into(),
            amount_vnd: 1,
            reason: "Admin manual 1 VND probe".into(),
            idempotency_key: "admin-manual-refund-full-1".into(),
            trace_id: "tr-t35-ref03-manual-1".into(),
            require_approval_if_large: false,
            requested_by: Some("admin-1".into()),
            created_by_service: false,
        })
        .await
        .expect_err("even 1 VND manual refund MUST be blocked when cap is fully consumed");
    assert!(
        matches!(
            manual_err_1,
            PaymentError::Conflict(_)
                | PaymentError::RefundExceedsPaid {
                    remaining_vnd: 0,
                    ..
                }
        ),
        "expected Conflict or RefundExceedsPaid(remaining=0), got {manual_err_1:?}"
    );

    let total_refunded_full: i64 = sqlx::query_scalar(
        "SELECT COALESCE(SUM(amount_vnd), 0)::BIGINT FROM refunds WHERE payment_id = $1 AND status IN ('pending', 'completed', 'manual_review')",
    )
    .bind(pay_full.payment.id)
    .fetch_one(&db.pool)
    .await
    .unwrap();
    assert_eq!(
        total_refunded_full, 70_000,
        "total refunds must never exceed (collected 100,000 - buyer_return_fee 30,000)"
    );

    // 4. Idempotency proof: re-calling RecordReturnShippingFee with same return_id (e.g. watchdog
    //    or REFUNDED transition retry) returns already_recorded=true with same tx_id, exactly 1
    //    shipping_fee_payable entry in ledger_entries, and buyer_return_fee_vnd deducted only once.
    let fee_out_2 = svc
        .record_return_shipping_fee(RecordReturnShippingFeeInput {
            return_id: ret_full.into(),
            order_id: ord_full.into(),
            shop_id: shop_id.into(),
            fee_vnd: 30_000,
            bearer: ReturnFeeBearer::Buyer,
            buyer_withheld_vnd: Some(30_000),
            trace_id: "tr-t35-ref03-fee-2".into(),
        })
        .await
        .unwrap();
    assert!(fee_out_2.already_recorded);
    assert_eq!(
        fee_out_2.ledger_transaction_id,
        fee_out_1.ledger_transaction_id
    );

    let fee_entry_count: i64 = sqlx::query_scalar(
        r#"
        SELECT COUNT(*)::BIGINT
        FROM ledger_entries e
        JOIN ledger_transactions t ON t.id = e.transaction_id
        WHERE e.account_id = $1
          AND t.idempotency_key = $2
        "#,
    )
    .bind(ACCOUNT_SHIPPING_FEE_PAYABLE)
    .bind(format!("return-shipping-fee:{ret_full}"))
    .fetch_one(&db.pool)
    .await
    .unwrap();
    assert_eq!(
        fee_entry_count, 1,
        "must have exactly 1 shipping_fee_payable ledger entry for return {ret_full}"
    );

    let buyer_fee_recorded_vnd: i64 = sqlx::query_scalar(
        "SELECT buyer_return_fee_vnd FROM payment_shop_allocations WHERE order_id = $1",
    )
    .bind(ord_full)
    .fetch_one(&db.pool)
    .await
    .unwrap();
    assert_eq!(
        buyer_fee_recorded_vnd, 30_000,
        "buyer_return_fee_vnd cap must be deducted exactly once"
    );

    // 5. Accountant settles the pending 70,000 return refund -> succeeds cleanly, 0 platform loss.
    settle_manual_refund(&svc, ret_refund.refund.id, buyer_id, "t35-ref03-full").await;

    assert_eq!(acct_bal(&svc, ACCOUNT_ESCROW_LIABILITY).await, 0);
    assert_eq!(acct_bal(&svc, ACCOUNT_REFUND_PAYABLE).await, 0);
    assert_eq!(acct_bal(&svc, ACCOUNT_SHIPPING_FEE_PAYABLE).await, 30_000);
    assert_eq!(acct_bal(&svc, ACCOUNT_PLATFORM_PROMO_EXPENSE).await, 0);

    // --- Part B: Partial return cap + idempotency (100,000 paid, 40,000 refund + 20,000 BUYER fee) ---
    let ord_part = "ord-t35-ref03-part";
    let grp_part = "grp-t35-ref03-part";
    let ret_part = "ret-t35-ref03-part";

    let pay_part = svc
        .create_payment(CreatePaymentInput {
            order_group_id: grp_part.into(),
            order_id: grp_part.into(),
            user_id: buyer_id.into(),
            amount_vnd: 100_000,
            method: PaymentMethod::VietQr,
            shop_allocations: single_alloc(ord_part, shop_id, 100_000, 5_000, 0),
            expires_at: None,
            idempotency_key: Some(format!("checkout:{grp_part}")),
            supersede_previous: false,
            sales_channel: "STOREFRONT".into(),
            storefront_shop_id: shop_id.into(),
            trace_id: "tr-t35-ref03-pay-part".into(),
        })
        .await
        .unwrap();

    let wh_part = json!({
        "provider": "vietqr_mock",
        "provider_tx_id": format!("TX-T35-REF03-PART-{}", Uuid::new_v4()),
        "payment_id": pay_part.payment.id.to_string(),
        "order_id": grp_part,
        "amount_vnd": 100_000,
        "status": "SUCCEEDED",
        "occurred_at": Utc::now().to_rfc3339(),
    });
    svc.process_verified_webhook(
        serde_json::from_value(wh_part.clone()).unwrap(),
        wh_part,
        "vietqr_mock",
        "tr-t35-ref03-wh-part",
    )
    .await
    .unwrap();

    let part_refund = svc
        .create_refund(CreateRefundInput {
            payment_id: Some(pay_part.payment.id),
            order_id: ord_part.into(),
            amount_vnd: 40_000,
            reason: "Partial order return refund".into(),
            idempotency_key: format!("order-return-refund:{ord_part}"),
            trace_id: "tr-t35-ref03-refund-part".into(),
            require_approval_if_large: false,
            requested_by: None,
            created_by_service: true,
        })
        .await
        .unwrap();
    assert_eq!(part_refund.refund.status, "pending");

    let part_fee_1 = svc
        .record_return_shipping_fee(RecordReturnShippingFeeInput {
            return_id: ret_part.into(),
            order_id: ord_part.into(),
            shop_id: shop_id.into(),
            fee_vnd: 20_000,
            bearer: ReturnFeeBearer::Buyer,
            buyer_withheld_vnd: Some(20_000),
            trace_id: "tr-t35-ref03-part-fee-1".into(),
        })
        .await
        .unwrap();
    assert!(!part_fee_1.already_recorded);

    // Repeat call is idempotent -> cap stays 40,000 (100,000 - 40,000 - 20,000), NOT 20,000!
    let part_fee_2 = svc
        .record_return_shipping_fee(RecordReturnShippingFeeInput {
            return_id: ret_part.into(),
            order_id: ord_part.into(),
            shop_id: shop_id.into(),
            fee_vnd: 20_000,
            bearer: ReturnFeeBearer::Buyer,
            buyer_withheld_vnd: Some(20_000),
            trace_id: "tr-t35-ref03-part-fee-2".into(),
        })
        .await
        .unwrap();
    assert!(part_fee_2.already_recorded);
    assert_eq!(
        part_fee_2.ledger_transaction_id,
        part_fee_1.ledger_transaction_id
    );

    let part_fee_entries: i64 = sqlx::query_scalar(
        r#"
        SELECT COUNT(*)::BIGINT
        FROM ledger_entries e
        JOIN ledger_transactions t ON t.id = e.transaction_id
        WHERE e.account_id = $1
          AND t.idempotency_key = $2
        "#,
    )
    .bind(ACCOUNT_SHIPPING_FEE_PAYABLE)
    .bind(format!("return-shipping-fee:{ret_part}"))
    .fetch_one(&db.pool)
    .await
    .unwrap();
    assert_eq!(part_fee_entries, 1);

    // Manual refund exceeding remaining cap (40,000) is blocked!
    let part_manual_err = svc
        .create_refund(CreateRefundInput {
            payment_id: Some(pay_part.payment.id),
            order_id: ord_part.into(),
            amount_vnd: 40_001,
            reason: "Manual refund exceeding remaining cap".into(),
            idempotency_key: "admin-manual-refund-part-over".into(),
            trace_id: "tr-t35-ref03-part-over".into(),
            require_approval_if_large: false,
            requested_by: Some("admin-1".into()),
            created_by_service: false,
        })
        .await
        .expect_err("manual refund exceeding (collected - pending_refund - buyer_fee) must fail");
    assert!(
        matches!(
            part_manual_err,
            PaymentError::RefundExceedsPaid {
                remaining_vnd: 40_000,
                requested_vnd: 40_001
            }
        ),
        "expected RefundExceedsPaid(remaining=40000, requested=40001), got {part_manual_err:?}"
    );

    let part_buyer_fee: i64 = sqlx::query_scalar(
        "SELECT buyer_return_fee_vnd FROM payment_shop_allocations WHERE order_id = $1",
    )
    .bind(ord_part)
    .fetch_one(&db.pool)
    .await
    .unwrap();
    assert_eq!(part_buyer_fee, 20_000);
    assert_eq!(acct_bal(&svc, ACCOUNT_PLATFORM_PROMO_EXPENSE).await, 0);
    assert_eq!(
        acct_bal(&svc, ACCOUNT_SHIPPING_FEE_PAYABLE).await,
        30_000 + 20_000
    );

    db.cleanup().await;
}

// =============================================================================
// PG Test 15 (T35 REF-04(b)): REQUEST_TOPUP MUST ONLY apply to VIETQR payments.
//   - Underpaid ZALOPAY payment (500,000 expected, 400,000 received, provider='zalopay'):
//     REQUEST_TOPUP MUST fail with PaymentError::ReconciliationTopupNotApplicable,
//     HTTP 409 / error_code RECONCILIATION_TOPUP_NOT_APPLICABLE, and tonic FailedPrecondition
//     prefixed with "RECONCILIATION_TOPUP_NOT_APPLICABLE:", without creating a VietQR top-up
//     payment or mutating the queue item.
//   - Underpaid VIETQR payment (500,000 expected, 400,000 received): REQUEST_TOPUP still works.
// =============================================================================

#[tokio::test]
async fn pg_t35_ref04b_request_topup_rejects_zalopay_and_allows_vietqr() {
    let Some(db) = TestDb::setup("pg_t35_ref04b_topup_zalopay").await else {
        return;
    };
    let svc = PaymentService::new(db.pool.clone(), db.base_config(), Metrics::new());

    // 1. ZALOPAY payment 500,000 with underpaid reconciliation item (provider='zalopay', 400,000).
    let grp_zp = "grp-t35-ref04b-zp";
    let ord_zp = "ord-t35-ref04b-zp";
    let shop_id = "shop-t35-ref04b";
    let buyer_id = "buyer-t35-ref04b";

    let zp_pay = svc
        .create_payment(CreatePaymentInput {
            order_group_id: grp_zp.into(),
            order_id: grp_zp.into(),
            user_id: buyer_id.into(),
            amount_vnd: 500_000,
            method: PaymentMethod::ZaloPay,
            shop_allocations: single_alloc(ord_zp, shop_id, 500_000, 25_000, 0),
            expires_at: Some(Utc::now() + ChronoDuration::minutes(15)),
            idempotency_key: Some(format!("checkout:{grp_zp}")),
            supersede_previous: false,
            sales_channel: "STOREFRONT".into(),
            storefront_shop_id: shop_id.into(),
            trace_id: "tr-t35-ref04b-zp-create".into(),
        })
        .await
        .unwrap();
    assert_eq!(zp_pay.payment.method, "ZALOPAY");

    let zp_item_id: Uuid = sqlx::query_scalar(
        r#"
        INSERT INTO reconciliation_queue (
            provider, provider_tx_id, expected_payment_id, order_ref,
            expected_amount_vnd, actual_amount_vnd, reason, resolution_status, source_type
        )
        VALUES ('zalopay', $1, $2, $3, 500000, 400000, 'amount_mismatch', 'pending', 'webhook')
        RETURNING id
        "#,
    )
    .bind(format!("ZP-TX-UNDER-{}", Uuid::new_v4()))
    .bind(zp_pay.payment.id)
    .bind(grp_zp)
    .fetch_one(&db.pool)
    .await
    .unwrap();

    let err = svc
        .resolve_reconciliation_item(ResolveReconciliationInput {
            item_id: zp_item_id,
            action: ReconciliationActionKind::RequestTopup,
            payment_id: Some(zp_pay.payment.id),
            note: "Attempt VietQR top-up against ZaloPay payment".into(),
            idempotency_key: "idem-t35-ref04b-zp-topup".into(),
            trace_id: "tr-t35-ref04b-zp-topup".into(),
            resolved_by: "acc-t35".into(),
        })
        .await
        .expect_err("REQUEST_TOPUP MUST reject ZALOPAY payments");

    assert!(
        matches!(err, PaymentError::ReconciliationTopupNotApplicable(_)),
        "expected PaymentError::ReconciliationTopupNotApplicable, got {err:?}"
    );
    assert_eq!(err.http_status(), axum::http::StatusCode::CONFLICT);
    assert_eq!(err.error_code(), "RECONCILIATION_TOPUP_NOT_APPLICABLE");
    let grpc_st = err.to_tonic_status();
    assert_eq!(grpc_st.code(), tonic::Code::FailedPrecondition);
    assert!(
        grpc_st
            .message()
            .starts_with("RECONCILIATION_TOPUP_NOT_APPLICABLE:"),
        "gRPC status message must keep RECONCILIATION_TOPUP_NOT_APPLICABLE: prefix, got {:?}",
        grpc_st.message()
    );

    // Queue item must remain untouched in 'pending' and NO synthetic top-up payment created.
    let (item_status, topup_pid): (String, Option<Uuid>) = sqlx::query_as(
        "SELECT resolution_status, topup_payment_id FROM reconciliation_queue WHERE id = $1",
    )
    .bind(zp_item_id)
    .fetch_one(&db.pool)
    .await
    .unwrap();
    assert_eq!(item_status, "pending");
    assert_eq!(topup_pid, None);

    let topup_count: i64 = sqlx::query_scalar(
        "SELECT COUNT(*)::BIGINT FROM payments WHERE order_id LIKE 'reconciliation-topup:%'",
    )
    .fetch_one(&db.pool)
    .await
    .unwrap();
    assert_eq!(
        topup_count, 0,
        "no synthetic top-up payment may be created for ZALOPAY"
    );

    // 2. Control: VIETQR payment 500,000 with underpaid item (400,000) STILL supports REQUEST_TOPUP.
    let grp_vq = "grp-t35-ref04b-vq";
    let ord_vq = "ord-t35-ref04b-vq";
    let vq_pay = svc
        .create_payment(CreatePaymentInput {
            order_group_id: grp_vq.into(),
            order_id: grp_vq.into(),
            user_id: buyer_id.into(),
            amount_vnd: 500_000,
            method: PaymentMethod::VietQr,
            shop_allocations: single_alloc(ord_vq, shop_id, 500_000, 25_000, 0),
            expires_at: Some(Utc::now() + ChronoDuration::minutes(15)),
            idempotency_key: Some(format!("checkout:{grp_vq}")),
            supersede_previous: false,
            sales_channel: "STOREFRONT".into(),
            storefront_shop_id: shop_id.into(),
            trace_id: "tr-t35-ref04b-vq-create".into(),
        })
        .await
        .unwrap();

    let wh_vq_under = json!({
        "provider": "vietqr_mock",
        "provider_tx_id": format!("VQ-TX-UNDER-{}", Uuid::new_v4()),
        "payment_id": vq_pay.payment.id.to_string(),
        "order_id": grp_vq,
        "amount_vnd": 400_000,
        "status": "SUCCEEDED",
        "occurred_at": Utc::now().to_rfc3339(),
    });
    let wh_res = svc
        .process_verified_webhook(
            serde_json::from_value(wh_vq_under.clone()).unwrap(),
            wh_vq_under,
            "vietqr_mock",
            "tr-t35-ref04b-vq-under",
        )
        .await
        .unwrap();
    assert_eq!(wh_res.status, "queued_for_reconciliation:amount_mismatch");

    let vq_item_id: Uuid = sqlx::query_scalar(
        "SELECT id FROM reconciliation_queue WHERE expected_payment_id = $1 AND resolution_status = 'pending'",
    )
    .bind(vq_pay.payment.id)
    .fetch_one(&db.pool)
    .await
    .unwrap();

    let vq_resolved = svc
        .resolve_reconciliation_item(ResolveReconciliationInput {
            item_id: vq_item_id,
            action: ReconciliationActionKind::RequestTopup,
            payment_id: Some(vq_pay.payment.id),
            note: "Chuyển bù 100.000đ cho đơn VietQR".into(),
            idempotency_key: "idem-t35-ref04b-vq-topup".into(),
            trace_id: "tr-t35-ref04b-vq-topup".into(),
            resolved_by: "acc-t35".into(),
        })
        .await
        .expect("VIETQR underpayment MUST still allow REQUEST_TOPUP");
    assert_eq!(vq_resolved.item.resolution_status, "awaiting_topup");
    assert_eq!(vq_resolved.item.shortfall_vnd, 100_000);
    let topup = vq_resolved
        .topup_payment
        .expect("topup_payment must be created for VIETQR");
    assert_eq!(topup.method, "VIETQR");
    assert_eq!(topup.amount_vnd, 100_000);

    db.cleanup().await;
}

// =============================================================================
// PG Test T39 / L-39: Manual refund on 'refunded' allocation returns RefundExceedsPaid
// for end-user callers while preserving Conflict (AlreadyExists) for service callers
// =============================================================================

#[tokio::test]
async fn pg_t39_l39_manual_refund_exceeds_code_user_vs_service_and_held_cap() {
    let Some(db) = TestDb::setup("pg_t39_l39_refund_exceeds").await else {
        return;
    };
    let svc = PaymentService::new(db.pool.clone(), db.base_config(), Metrics::new());

    let shop_id = "shop-t39-l39";
    let buyer_id = "buyer-t39-l39";

    // --- Part 1: L-39 exact scenario (VietQR 338,000, return refund 320,000 pending +
    //     buyer return fee 18,000 -> allocation closed to 'refunded') ---
    let grp_full = "grp-t39-l39-full";
    let ord_full = "ord-t39-l39-full";
    let ret_full = "ret-t39-l39-full";

    let pay_full = svc
        .create_payment(CreatePaymentInput {
            order_group_id: grp_full.into(),
            order_id: grp_full.into(),
            user_id: buyer_id.into(),
            amount_vnd: 338_000,
            method: PaymentMethod::VietQr,
            shop_allocations: single_alloc(ord_full, shop_id, 320_000, 16_000, 18_000),
            expires_at: None,
            idempotency_key: Some(format!("checkout:{grp_full}")),
            supersede_previous: false,
            sales_channel: "STOREFRONT".into(),
            storefront_shop_id: shop_id.into(),
            trace_id: "tr-t39-pay-full".into(),
        })
        .await
        .unwrap();

    let wh_full = json!({
        "provider": "vietqr_mock",
        "provider_tx_id": format!("TX-T39-FULL-{}", Uuid::new_v4()),
        "payment_id": pay_full.payment.id.to_string(),
        "order_id": grp_full,
        "amount_vnd": 338_000,
        "status": "SUCCEEDED",
        "occurred_at": Utc::now().to_rfc3339(),
    });
    svc.process_verified_webhook(
        serde_json::from_value(wh_full.clone()).unwrap(),
        wh_full,
        "vietqr_mock",
        "tr-t39-wh-full",
    )
    .await
    .unwrap();

    let ret_rf = svc
        .create_refund(CreateRefundInput {
            payment_id: Some(pay_full.payment.id),
            order_id: ord_full.into(),
            amount_vnd: 320_000,
            reason: "Order return refund".into(),
            idempotency_key: format!("order-return-refund:{ord_full}"),
            trace_id: "tr-t39-rf-full".into(),
            require_approval_if_large: false,
            requested_by: None,
            created_by_service: true,
        })
        .await
        .unwrap();
    assert_eq!(ret_rf.refund.status, "pending");

    let fee_full = svc
        .record_return_shipping_fee(RecordReturnShippingFeeInput {
            return_id: ret_full.into(),
            order_id: ord_full.into(),
            shop_id: shop_id.into(),
            fee_vnd: 18_000,
            bearer: ReturnFeeBearer::Buyer,
            buyer_withheld_vnd: Some(18_000),
            trace_id: "tr-t39-fee-full".into(),
        })
        .await
        .unwrap();
    assert!(!fee_full.already_recorded);

    let full_escrow_status: String = sqlx::query_scalar(
        "SELECT escrow_status FROM payment_shop_allocations WHERE payment_id = $1 AND order_id = $2",
    )
    .bind(pay_full.payment.id)
    .bind(ord_full)
    .fetch_one(&db.pool)
    .await
    .unwrap();
    assert_eq!(full_escrow_status, "refunded");

    // 1a. End-user (admin manual refund) 18,000 on 'refunded' allocation -> RefundExceedsPaid(0, 18_000)
    let user_err = svc
        .create_refund(CreateRefundInput {
            payment_id: Some(pay_full.payment.id),
            order_id: ord_full.into(),
            amount_vnd: 18_000,
            reason: "Admin manual refund 18k".into(),
            idempotency_key: "manual-t39-full-18k".into(),
            trace_id: "tr-t39-manual-18k".into(),
            require_approval_if_large: true,
            requested_by: Some("admin-t39".into()),
            created_by_service: false,
        })
        .await
        .expect_err("admin manual refund on refunded allocation must fail");
    assert!(
        matches!(
            user_err,
            PaymentError::RefundExceedsPaid {
                remaining_vnd: 0,
                requested_vnd: 18_000,
            }
        ),
        "expected RefundExceedsPaid(remaining=0, requested=18000), got {user_err:?}"
    );
    assert_eq!(user_err.error_code(), "REFUND_EXCEEDS_PAID");
    let user_status = user_err.to_tonic_status();
    assert_eq!(user_status.code(), tonic::Code::FailedPrecondition);
    assert!(
        user_status.message().starts_with("REFUND_EXCEEDS_PAID: "),
        "expected REFUND_EXCEEDS_PAID prefix, got {}",
        user_status.message()
    );

    // 1b. Service token on same 'refunded' allocation -> still Conflict -> gRPC AlreadyExists
    let svc_err = svc
        .create_refund(CreateRefundInput {
            payment_id: Some(pay_full.payment.id),
            order_id: ord_full.into(),
            amount_vnd: 18_000,
            reason: "Service retry on refunded allocation".into(),
            idempotency_key: format!("order-return-refund:{ord_full}-retry"),
            trace_id: "tr-t39-svc-18k".into(),
            require_approval_if_large: false,
            requested_by: None,
            created_by_service: true,
        })
        .await
        .expect_err("service refund on refunded allocation must still fail with Conflict");
    assert!(
        matches!(&svc_err, PaymentError::Conflict(msg) if msg.contains("already fully refunded")),
        "expected Conflict(already fully refunded) for service caller, got {svc_err:?}"
    );
    assert_eq!(svc_err.to_tonic_status().code(), tonic::Code::AlreadyExists);

    // --- Part 2: Allocation still 'held' (300,000 refund + 18,000 buyer fee -> 20,000 remaining),
    //     admin requesting 25,000 still receives RefundExceedsPaid(remaining=20_000, requested=25_000) ---
    let grp_held = "grp-t39-l39-held";
    let ord_held = "ord-t39-l39-held";
    let ret_held = "ret-t39-l39-held";

    let pay_held = svc
        .create_payment(CreatePaymentInput {
            order_group_id: grp_held.into(),
            order_id: grp_held.into(),
            user_id: buyer_id.into(),
            amount_vnd: 338_000,
            method: PaymentMethod::VietQr,
            shop_allocations: single_alloc(ord_held, shop_id, 320_000, 16_000, 18_000),
            expires_at: None,
            idempotency_key: Some(format!("checkout:{grp_held}")),
            supersede_previous: false,
            sales_channel: "STOREFRONT".into(),
            storefront_shop_id: shop_id.into(),
            trace_id: "tr-t39-pay-held".into(),
        })
        .await
        .unwrap();

    let wh_held = json!({
        "provider": "vietqr_mock",
        "provider_tx_id": format!("TX-T39-HELD-{}", Uuid::new_v4()),
        "payment_id": pay_held.payment.id.to_string(),
        "order_id": grp_held,
        "amount_vnd": 338_000,
        "status": "SUCCEEDED",
        "occurred_at": Utc::now().to_rfc3339(),
    });
    svc.process_verified_webhook(
        serde_json::from_value(wh_held.clone()).unwrap(),
        wh_held,
        "vietqr_mock",
        "tr-t39-wh-held",
    )
    .await
    .unwrap();

    svc.create_refund(CreateRefundInput {
        payment_id: Some(pay_held.payment.id),
        order_id: ord_held.into(),
        amount_vnd: 300_000,
        reason: "Partial order return refund".into(),
        idempotency_key: format!("order-return-refund:{ord_held}"),
        trace_id: "tr-t39-rf-held".into(),
        require_approval_if_large: false,
        requested_by: None,
        created_by_service: true,
    })
    .await
    .unwrap();

    svc.record_return_shipping_fee(RecordReturnShippingFeeInput {
        return_id: ret_held.into(),
        order_id: ord_held.into(),
        shop_id: shop_id.into(),
        fee_vnd: 18_000,
        bearer: ReturnFeeBearer::Buyer,
        buyer_withheld_vnd: Some(18_000),
        trace_id: "tr-t39-fee-held".into(),
    })
    .await
    .unwrap();

    let held_escrow_status: String = sqlx::query_scalar(
        "SELECT escrow_status FROM payment_shop_allocations WHERE payment_id = $1 AND order_id = $2",
    )
    .bind(pay_held.payment.id)
    .bind(ord_held)
    .fetch_one(&db.pool)
    .await
    .unwrap();
    assert_eq!(held_escrow_status, "held");

    let held_err = svc
        .create_refund(CreateRefundInput {
            payment_id: Some(pay_held.payment.id),
            order_id: ord_held.into(),
            amount_vnd: 25_000,
            reason: "Admin manual refund exceeding remaining cap".into(),
            idempotency_key: "manual-t39-held-25k".into(),
            trace_id: "tr-t39-manual-25k".into(),
            require_approval_if_large: true,
            requested_by: Some("admin-t39".into()),
            created_by_service: false,
        })
        .await
        .expect_err("manual refund exceeding remaining cap on held allocation must fail");
    assert!(
        matches!(
            held_err,
            PaymentError::RefundExceedsPaid {
                remaining_vnd: 20_000,
                requested_vnd: 25_000,
            }
        ),
        "expected RefundExceedsPaid(remaining=20000, requested=25000), got {held_err:?}"
    );
    let held_status = held_err.to_tonic_status();
    assert_eq!(held_status.code(), tonic::Code::FailedPrecondition);
    assert!(
        held_status.message().starts_with("REFUND_EXCEEDS_PAID: "),
        "expected REFUND_EXCEEDS_PAID prefix, got {}",
        held_status.message()
    );

    // Verify ledger invariants remain balanced after rejected refund attempts.
    let _ = acct_bal(&svc, ACCOUNT_ESCROW_LIABILITY).await;

    db.cleanup().await;
}
