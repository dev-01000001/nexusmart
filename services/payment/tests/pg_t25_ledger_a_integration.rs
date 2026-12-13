mod common;

use std::sync::Arc;
use std::time::Duration;

use axum::http::StatusCode;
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
    CreatePaymentInput, CreateRefundInput, DecideRefundApprovalInput, DecideSellerPayoutInput,
    PaymentMethod, PayoutDecision, RecordReturnShippingFeeInput, RequestSellerPayoutInput,
    ReturnFeeBearer, ShopAllocationInput,
};
use nexusmart_payment::error::PaymentError;
use nexusmart_payment::grpc::pb::payment_service_server::PaymentService as PaymentServiceGrpc;
use nexusmart_payment::grpc::pb::GetSellerBalanceRequest;
use nexusmart_payment::grpc::PaymentGrpcServer;
use nexusmart_payment::ledger::{
    account_seller_available, account_seller_fee_receivable, account_seller_payout_hold,
    account_seller_pending,
};
use nexusmart_payment::metrics::Metrics;
use nexusmart_payment::service::PaymentService;
use nexusmart_payment::user_bank::StaticPayoutBankProvider;
use nexusmart_payment::webhook_security::IncomingWebhookPayload;
use tonic::metadata::MetadataValue;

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
                sqlx::query("SELECT pg_advisory_lock(88442525)")
                    .execute(&mut *conn)
                    .await
                    .expect("advisory lock");
                sqlx::query("CREATE EXTENSION IF NOT EXISTS pgcrypto")
                    .execute(&mut *conn)
                    .await
                    .expect("create pgcrypto");
                sqlx::query("SELECT pg_advisory_unlock(88442525)")
                    .execute(&mut *conn)
                    .await
                    .expect("advisory unlock");
                drop(conn);
                base.close().await;
            })
            .await;

        let schema = format!("payt25_{}", Uuid::new_v4().simple());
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

    fn service(&self, large_refund_approval_vnd: i64) -> PaymentService {
        let mut cfg = Config::from_env();
        cfg.database_url = self.admin_url.clone();
        cfg.app_env = AppEnv::Development;
        cfg.vietqr_mode = VietQrMode::Mock;
        cfg.webhook_secret = "pg-t25-ledger-a-secret".to_string();
        cfg.payment_credentials_key = STANDARD.encode([0x77; 32]);
        cfg.zalopay = ZaloPayConfig::mock_default();
        cfg.seller_hold_hours = 72;
        cfg.large_refund_approval_vnd = large_refund_approval_vnd;
        common::apply_test_auth_config(&mut cfg);
        PaymentService::new(self.pool.clone(), cfg, Metrics::new()).with_bank_provider(Arc::new(
            StaticPayoutBankProvider::ready("Vietcombank", "****5566", "NGUYEN VAN SELLER"),
        ))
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

fn succeeded_webhook(
    payment_id: Uuid,
    group_id: &str,
    provider_tx_id: &str,
    amount_vnd: i64,
) -> (IncomingWebhookPayload, Value) {
    let raw = json!({
        "provider": "vietqr_mock",
        "provider_tx_id": provider_tx_id,
        "payment_id": payment_id.to_string(),
        "order_group_id": group_id,
        "amount_vnd": amount_vnd,
        "status": "SUCCEEDED",
        "occurred_at": Utc::now().to_rfc3339(),
    });
    let payload: IncomingWebhookPayload = serde_json::from_value(raw.clone()).unwrap();
    (payload, raw)
}

async fn setup_settled_vietqr_order(
    svc: &PaymentService,
    shop_id: &str,
    subtotal_vnd: i64,
    commission_vnd: i64,
    shipping_fee_vnd: i64,
) -> (Uuid, String) {
    let grp_id = format!("grp-t25-{}", Uuid::new_v4());
    let ord_id = format!("ord-t25-{}", Uuid::new_v4());
    let amount_vnd = subtotal_vnd + shipping_fee_vnd;

    let pwa = svc
        .create_payment(CreatePaymentInput {
            order_group_id: grp_id.clone(),
            order_id: ord_id.clone(),
            user_id: format!("buyer-t25-{}", Uuid::new_v4()),
            amount_vnd,
            method: PaymentMethod::VietQr,
            shop_allocations: vec![ShopAllocationInput {
                order_id: Some(ord_id.clone()),
                order_code: Some("NM-20261213-T25".to_string()),
                shop_id: shop_id.to_string(),
                subtotal_vnd,
                commission_vnd,
                shipping_fee_vnd,
                platform_discount_vnd: 0,
                sales_channel: "STOREFRONT".to_string(),
                storefront_shop_id: shop_id.to_string(),
            }],
            expires_at: Some(Utc::now() + ChronoDuration::minutes(15)),
            idempotency_key: Some(format!("checkout:{grp_id}")),
            supersede_previous: false,
            sales_channel: "STOREFRONT".to_string(),
            storefront_shop_id: shop_id.to_string(),
            trace_id: Uuid::new_v4().simple().to_string(),
        })
        .await
        .expect("create VietQR payment");

    let (wh, raw) = succeeded_webhook(
        pwa.payment.id,
        &grp_id,
        &format!("TX-T25-{}", Uuid::new_v4()),
        amount_vnd,
    );
    svc.process_verified_webhook(wh, raw, "vietqr_mock", "tr-t25-wh")
        .await
        .expect("confirm VietQR webhook");

    let settled = svc
        .settle_order_to_pending(&ord_id)
        .await
        .expect("settle order to pending_release");
    assert_eq!(settled, 1);

    (pwa.payment.id, ord_id)
}

async fn acct_bal(svc: &PaymentService, account_id: &str) -> i64 {
    let summary = svc.get_ledger_summary(None).await.expect("ledger summary");
    assert!(summary.is_balanced, "ledger must remain strictly balanced");
    assert_eq!(summary.unbalanced_transactions, 0);
    summary
        .accounts
        .iter()
        .find(|a| a.account_id == account_id)
        .map(|a| a.balance_vnd)
        .unwrap_or(0)
}

/// L-32 (ESC-01): Order 1 is `released` (200k in `seller_available`), Order 2 is `pending_release`
/// inside the 72 h hold (200k in `seller_pending`). A post-settlement refund on Order 1 MUST drain
/// `seller_available` first, leaving `seller_pending` unchanged at 200k and blocking early payout.
#[tokio::test]
async fn pg_t25_esc01_released_order_post_settlement_refund_drains_available_first() {
    let Some(db) =
        TestDb::setup("pg_t25_esc01_released_order_post_settlement_refund_drains_available_first")
            .await
    else {
        return;
    };

    let svc = db.service(5_000_000);
    let shop_id = format!("shop-esc01-{}", Uuid::new_v4());

    // Order 1: settled + released -> seller_available = 200k, seller_pending = 0.
    let (pay1_id, ord1_id) = setup_settled_vietqr_order(&svc, &shop_id, 200_000, 0, 0).await;
    let rel1 = svc
        .release_escrow(&ord1_id, Some(&shop_id))
        .await
        .expect("release order 1 escrow");
    assert_eq!(rel1.released_amount_vnd, 200_000);

    // Order 2: settled to pending_release (within 72 h hold) -> seller_pending = 200k, seller_available = 200k.
    let (_pay2_id, _ord2_id) = setup_settled_vietqr_order(&svc, &shop_id, 200_000, 0, 0).await;

    assert_eq!(
        acct_bal(&svc, &account_seller_available(&shop_id)).await,
        200_000
    );
    assert_eq!(
        acct_bal(&svc, &account_seller_pending(&shop_id)).await,
        200_000
    );

    // Post-settlement refund of 200k on released Order 1.
    let rf = svc
        .create_refund(CreateRefundInput {
            payment_id: Some(pay1_id),
            order_id: ord1_id.clone(),
            amount_vnd: 200_000,
            reason: "ESC-01 post-settlement refund on released order 1".to_string(),
            idempotency_key: format!("rf-esc01-{}", Uuid::new_v4()),
            trace_id: "tr-esc01-rf".to_string(),
            require_approval_if_large: false,
            requested_by: Some("admin-1".to_string()),
            created_by_service: false,
        })
        .await
        .expect("post-settlement refund on released order 1 succeeds");
    assert_eq!(rf.refund.status, "pending");

    // ESC-01 invariant: seller_available reduced to 0, seller_pending UNCHANGED at 200k!
    assert_eq!(acct_bal(&svc, &account_seller_available(&shop_id)).await, 0);
    assert_eq!(
        acct_bal(&svc, &account_seller_pending(&shop_id)).await,
        200_000
    );

    let bal = svc
        .get_seller_balance(&shop_id)
        .await
        .expect("seller balance");
    assert_eq!(bal.available_vnd, 0);
    assert_eq!(bal.pending_vnd, 200_000);

    // Shop cannot withdraw Order 2's 72 h held funds early.
    let payout_err = svc
        .request_seller_payout(RequestSellerPayoutInput {
            shop_id: shop_id.clone(),
            amount_vnd: 200_000,
            idempotency_key: format!("payout-esc01-{}", Uuid::new_v4()),
            requested_by_user_id: "seller-esc01".to_string(),
        })
        .await
        .expect_err("cannot withdraw held pending funds after released order refund");
    assert_eq!(payout_err.http_status(), StatusCode::CONFLICT);
    assert!(matches!(
        payout_err,
        PaymentError::InsufficientBalance {
            available_vnd: 0,
            requested_vnd: 200_000
        }
    ));

    db.cleanup().await;
}

/// L-32 (ESC-01): Covers the remaining post-settlement clawback paths (`decide_refund_approval`,
/// `record_return_shipping_fee` SELLER & BUYER on `released`, and `pending_release` keeping
/// pending-first order).
#[tokio::test]
async fn pg_t25_esc01_approval_and_return_fee_clawback_respect_escrow_status() {
    let Some(db) =
        TestDb::setup("pg_t25_esc01_approval_and_return_fee_clawback_respect_escrow_status").await
    else {
        return;
    };

    // Large approval threshold = 100k so 120k refund exercises decide_refund_approval.
    let svc = db.service(100_000);
    let shop_id = format!("shop-esc01-paths-{}", Uuid::new_v4());

    // Order 1 (released): 300k available.
    let (pay1_id, ord1_id) = setup_settled_vietqr_order(&svc, &shop_id, 300_000, 0, 0).await;
    svc.release_escrow(&ord1_id, Some(&shop_id))
        .await
        .expect("release order 1");

    // Order 2 (pending_release): 200k pending.
    let (pay2_id, ord2_id) = setup_settled_vietqr_order(&svc, &shop_id, 200_000, 0, 0).await;

    // 1. Maker-Checker post-settlement refund (120k) on released Order 1 -> drains available (300k -> 180k), pending stays 200k.
    let queued = svc
        .create_refund(CreateRefundInput {
            payment_id: Some(pay1_id),
            order_id: ord1_id.clone(),
            amount_vnd: 120_000,
            reason: "large refund on released order 1".to_string(),
            idempotency_key: format!("rf-esc01-mc-{}", Uuid::new_v4()),
            trace_id: "tr-esc01-mc".to_string(),
            require_approval_if_large: true,
            requested_by: Some("admin-maker".to_string()),
            created_by_service: false,
        })
        .await
        .expect("queue large refund");
    assert_eq!(queued.refund.status, "pending_approval");
    svc.decide_refund_approval(DecideRefundApprovalInput {
        refund_id: queued.refund.id,
        approve: true,
        note: "approved".to_string(),
        checker_user_id: "admin-checker".to_string(),
        trace_id: "tr-esc01-mc-approve".to_string(),
    })
    .await
    .expect("approve large refund");
    assert_eq!(
        acct_bal(&svc, &account_seller_available(&shop_id)).await,
        180_000
    );
    assert_eq!(
        acct_bal(&svc, &account_seller_pending(&shop_id)).await,
        200_000
    );

    // 2. Post-settlement BUYER return shipping fee (30k) on released Order 1 -> drains available (180k -> 150k), pending stays 200k.
    svc.record_return_shipping_fee(RecordReturnShippingFeeInput {
        return_id: format!("ret-esc01-buyer-{}", Uuid::new_v4()),
        order_id: ord1_id.clone(),
        shop_id: shop_id.clone(),
        fee_vnd: 30_000,
        bearer: ReturnFeeBearer::Buyer,
        buyer_withheld_vnd: None,
        trace_id: "tr-esc01-buyer-fee".to_string(),
    })
    .await
    .expect("record buyer return fee on released order 1");
    assert_eq!(
        acct_bal(&svc, &account_seller_available(&shop_id)).await,
        150_000
    );
    assert_eq!(
        acct_bal(&svc, &account_seller_pending(&shop_id)).await,
        200_000
    );

    // 3. Post-settlement SELLER return shipping fee (35k) on released Order 1 -> drains available (150k -> 115k), pending stays 200k.
    svc.record_return_shipping_fee(RecordReturnShippingFeeInput {
        return_id: format!("ret-esc01-seller-{}", Uuid::new_v4()),
        order_id: ord1_id.clone(),
        shop_id: shop_id.clone(),
        fee_vnd: 35_000,
        bearer: ReturnFeeBearer::Seller,
        buyer_withheld_vnd: None,
        trace_id: "tr-esc01-seller-fee".to_string(),
    })
    .await
    .expect("record seller return fee on released order 1");
    assert_eq!(
        acct_bal(&svc, &account_seller_available(&shop_id)).await,
        115_000
    );
    assert_eq!(
        acct_bal(&svc, &account_seller_pending(&shop_id)).await,
        200_000
    );

    // 4. Refund (50k) on pending_release Order 2 -> keeps pending-first order (pending 200k -> 150k, available stays 115k).
    svc.create_refund(CreateRefundInput {
        payment_id: Some(pay2_id),
        order_id: ord2_id.clone(),
        amount_vnd: 50_000,
        reason: "refund on pending_release order 2".to_string(),
        idempotency_key: format!("rf-esc01-pend-{}", Uuid::new_v4()),
        trace_id: "tr-esc01-pend".to_string(),
        require_approval_if_large: false,
        requested_by: Some("admin-1".to_string()),
        created_by_service: false,
    })
    .await
    .expect("refund on pending_release order 2");
    assert_eq!(
        acct_bal(&svc, &account_seller_pending(&shop_id)).await,
        150_000
    );
    assert_eq!(
        acct_bal(&svc, &account_seller_available(&shop_id)).await,
        115_000
    );

    db.cleanup().await;
}

/// L-31 (PAY-01): Payout request -> SELLER return fee creates `seller_fee_receivable` while
/// balances are 0 -> reject payout (returns funds to `seller_available`) -> new payout of full
/// `available` MUST be rejected with `InsufficientBalance`, while payout of `available - receivable`
/// is accepted (with zero auto-offset postings).
#[tokio::test]
async fn pg_t25_pay01_payout_nets_seller_fee_receivable() {
    let Some(db) = TestDb::setup("pg_t25_pay01_payout_nets_seller_fee_receivable").await else {
        return;
    };

    let svc = db.service(5_000_000);
    let shop_id = format!("shop-pay01-{}", Uuid::new_v4());

    // Seed seller_available = 500,000 VND (pending = 0).
    let (_pay_id, ord_id) = setup_settled_vietqr_order(&svc, &shop_id, 500_000, 0, 0).await;
    let rel = svc
        .release_escrow(&ord_id, Some(&shop_id))
        .await
        .expect("release escrow");
    assert_eq!(rel.released_amount_vnd, 500_000);

    // 1. Request payout of full 500k -> moves 500k to seller_payout_hold (available = 0).
    let payout1 = svc
        .request_seller_payout(RequestSellerPayoutInput {
            shop_id: shop_id.clone(),
            amount_vnd: 500_000,
            idempotency_key: format!("payout-pay01-1-{}", Uuid::new_v4()),
            requested_by_user_id: "seller-pay01".to_string(),
        })
        .await
        .expect("initial payout request");
    assert_eq!(payout1.status, "PENDING");
    assert_eq!(acct_bal(&svc, &account_seller_available(&shop_id)).await, 0);
    assert_eq!(
        acct_bal(&svc, &account_seller_payout_hold(&shop_id)).await,
        500_000
    );

    // 2. SELLER return shipping fee (35k) while pending=0, available=0 -> books seller_fee_receivable = 35k.
    svc.record_return_shipping_fee(RecordReturnShippingFeeInput {
        return_id: format!("ret-pay01-{}", Uuid::new_v4()),
        order_id: format!("ord-ret-pay01-{}", Uuid::new_v4()),
        shop_id: shop_id.clone(),
        fee_vnd: 35_000,
        bearer: ReturnFeeBearer::Seller,
        buyer_withheld_vnd: None,
        trace_id: "tr-pay01-fee".to_string(),
    })
    .await
    .expect("record seller return shipping fee");
    assert_eq!(
        acct_bal(&svc, &account_seller_fee_receivable(&shop_id)).await,
        35_000
    );

    // 3. Reject payout #1 -> restores 500k to seller_available; receivable remains 35k.
    let rejected = svc
        .decide_seller_payout(DecideSellerPayoutInput {
            payout_id: payout1.id,
            decision: PayoutDecision::Reject,
            reason: "bank transfer verification required".to_string(),
            decided_by_user_id: "admin-checker".to_string(),
        })
        .await
        .expect("reject payout #1");
    assert_eq!(rejected.status, "REJECTED");
    assert_eq!(
        acct_bal(&svc, &account_seller_available(&shop_id)).await,
        500_000
    );
    assert_eq!(
        acct_bal(&svc, &account_seller_payout_hold(&shop_id)).await,
        0
    );
    assert_eq!(
        acct_bal(&svc, &account_seller_fee_receivable(&shop_id)).await,
        35_000
    );

    // 4. New payout of full 500k (and 465,001) MUST be rejected with InsufficientBalance (465k withdrawable).
    for attempted in [500_000_i64, 465_001_i64] {
        let err = svc
            .request_seller_payout(RequestSellerPayoutInput {
                shop_id: shop_id.clone(),
                amount_vnd: attempted,
                idempotency_key: format!("payout-pay01-over-{attempted}-{}", Uuid::new_v4()),
                requested_by_user_id: "seller-pay01".to_string(),
            })
            .await
            .expect_err("payout exceeding available - receivable must be rejected");
        assert_eq!(err.http_status(), StatusCode::CONFLICT);
        assert!(
            matches!(
                err,
                PaymentError::InsufficientBalance {
                    available_vnd: 465_000,
                    requested_vnd,
                } if requested_vnd == attempted
            ),
            "unexpected error for attempted {attempted}: {err:?}"
        );
    }

    // 5. Payout of exact `available - receivable` (465k) MUST be accepted.
    let payout2 = svc
        .request_seller_payout(RequestSellerPayoutInput {
            shop_id: shop_id.clone(),
            amount_vnd: 465_000,
            idempotency_key: format!("payout-pay01-ok-{}", Uuid::new_v4()),
            requested_by_user_id: "seller-pay01".to_string(),
        })
        .await
        .expect("payout of available - receivable must succeed");
    assert_eq!(payout2.status, "PENDING");
    assert_eq!(
        acct_bal(&svc, &account_seller_available(&shop_id)).await,
        35_000
    );
    assert_eq!(
        acct_bal(&svc, &account_seller_payout_hold(&shop_id)).await,
        465_000
    );
    // No auto-offset postings added in this task.
    assert_eq!(
        acct_bal(&svc, &account_seller_fee_receivable(&shop_id)).await,
        35_000
    );

    // 6. Approve payout #2, then verify remaining 35k (fully encumbered by 35k receivable) cannot be withdrawn.
    let approved = svc
        .decide_seller_payout(DecideSellerPayoutInput {
            payout_id: payout2.id,
            decision: PayoutDecision::Approve,
            reason: String::new(),
            decided_by_user_id: "admin-checker".to_string(),
        })
        .await
        .expect("approve payout #2");
    assert_eq!(approved.status, "COMPLETED");

    let err_zero = svc
        .request_seller_payout(RequestSellerPayoutInput {
            shop_id: shop_id.clone(),
            amount_vnd: 1,
            idempotency_key: format!("payout-pay01-zero-{}", Uuid::new_v4()),
            requested_by_user_id: "seller-pay01".to_string(),
        })
        .await
        .expect_err("cannot withdraw when available == fee_receivable");
    assert_eq!(err_zero.http_status(), StatusCode::CONFLICT);
    assert!(matches!(
        err_zero,
        PaymentError::InsufficientBalance {
            available_vnd: 0,
            requested_vnd: 1
        }
    ));

    assert_eq!(
        acct_bal(&svc, &account_seller_available(&shop_id)).await,
        35_000
    );
    assert_eq!(
        acct_bal(&svc, &account_seller_payout_hold(&shop_id)).await,
        0
    );
    assert_eq!(
        acct_bal(&svc, &account_seller_fee_receivable(&shop_id)).await,
        35_000
    );

    db.cleanup().await;
}

/// T31: `get_seller_balance` (SQL + gRPC) must return `withdrawable_vnd = max(0, available_vnd - fee_receivable_vnd)`
/// without locking or lazily creating `seller_fee_receivable:<shop>`:
/// - no fee debt -> `withdrawable_vnd == available_vnd` (190,000);
/// - available 190,000 + fee receivable 30,000 -> `available_vnd = 190_000`, `withdrawable_vnd = 160_000`;
/// - fee receivable (220,000) > available (190,000) -> `available_vnd = 190_000`, `withdrawable_vnd = 0`.
#[tokio::test]
async fn pg_t31_seller_balance_withdrawable_vnd_nets_fee_receivable() {
    let Some(db) =
        TestDb::setup("pg_t31_seller_balance_withdrawable_vnd_nets_fee_receivable").await
    else {
        return;
    };

    let svc = db.service(5_000_000);
    let grpc = PaymentGrpcServer::new(svc.clone(), common::test_auth());

    let seller_balance_grpc = |shop_id: &str| {
        let tok = common::sign_user_jwt(json!({
            "sub": format!("seller-{shop_id}"),
            "role": "seller",
            "shop_id": shop_id,
            "exp": Utc::now().timestamp() + 300,
        }));
        let mut req = tonic::Request::new(GetSellerBalanceRequest {
            shop_id: shop_id.to_string(),
        });
        req.metadata_mut().insert(
            "authorization",
            MetadataValue::try_from(format!("Bearer {tok}")).unwrap(),
        );
        req
    };

    // 0. Read-only guarantee on a brand-new shop with zero entries: all balances are 0
    // and get_seller_balance must not create any ledger_accounts row containing shop_id.
    let shop_empty = format!("shop-t31-empty-{}", Uuid::new_v4());
    let bal_empty = svc
        .get_seller_balance(&shop_empty)
        .await
        .expect("get_seller_balance empty shop");
    assert_eq!(bal_empty.pending_vnd, 0);
    assert_eq!(bal_empty.available_vnd, 0);
    assert_eq!(bal_empty.total_earned_vnd, 0);
    assert_eq!(bal_empty.payout_pending_vnd, 0);
    assert_eq!(bal_empty.withdrawable_vnd, 0);

    let grpc_empty = grpc
        .get_seller_balance(seller_balance_grpc(&shop_empty))
        .await
        .expect("grpc get_seller_balance empty shop")
        .into_inner();
    assert_eq!(grpc_empty.pending_vnd, 0);
    assert_eq!(grpc_empty.available_vnd, 0);
    assert_eq!(grpc_empty.total_earned_vnd, 0);
    assert_eq!(grpc_empty.payout_pending_vnd, 0);
    assert_eq!(grpc_empty.withdrawable_vnd, 0);

    let empty_acct_count: i64 =
        sqlx::query_scalar("SELECT COUNT(*)::BIGINT FROM ledger_accounts WHERE id LIKE $1")
            .bind(format!("%{shop_empty}%"))
            .fetch_one(&db.pool)
            .await
            .expect("count ledger_accounts for empty shop");
    assert_eq!(
        empty_acct_count, 0,
        "get_seller_balance must be read-only and never create ledger_accounts rows"
    );

    // 1. No fee debt: available = 190,000 (subtotal 200,000 - commission 10,000), receivable balance = 0.
    let shop_id = format!("shop-t31-{}", Uuid::new_v4());
    let (_pay_id, ord_id) = setup_settled_vietqr_order(&svc, &shop_id, 200_000, 10_000, 0).await;
    let rel = svc
        .release_escrow(&ord_id, Some(&shop_id))
        .await
        .expect("release escrow");
    assert_eq!(rel.released_amount_vnd, 190_000);

    let bal_no_debt = svc
        .get_seller_balance(&shop_id)
        .await
        .expect("get_seller_balance no debt");
    assert_eq!(bal_no_debt.available_vnd, 190_000);
    assert_eq!(bal_no_debt.withdrawable_vnd, 190_000);

    let grpc_no_debt = grpc
        .get_seller_balance(seller_balance_grpc(&shop_id))
        .await
        .expect("grpc get_seller_balance no debt")
        .into_inner();
    assert_eq!(grpc_no_debt.available_vnd, 190_000);
    assert_eq!(grpc_no_debt.withdrawable_vnd, 190_000);

    // 2. Create 30,000 seller_fee_receivable while available is held in a pending payout, then reject payout.
    let payout1 = svc
        .request_seller_payout(RequestSellerPayoutInput {
            shop_id: shop_id.clone(),
            amount_vnd: 190_000,
            idempotency_key: format!("payout-t31-1-{}", Uuid::new_v4()),
            requested_by_user_id: "seller-t31".to_string(),
        })
        .await
        .expect("request full payout");
    svc.record_return_shipping_fee(RecordReturnShippingFeeInput {
        return_id: format!("ret-t31-30k-{}", Uuid::new_v4()),
        order_id: format!("ord-ret-t31-30k-{}", Uuid::new_v4()),
        shop_id: shop_id.clone(),
        fee_vnd: 30_000,
        bearer: ReturnFeeBearer::Seller,
        buyer_withheld_vnd: None,
        trace_id: "tr-t31-30k".to_string(),
    })
    .await
    .expect("record 30k seller return shipping fee");
    svc.decide_seller_payout(DecideSellerPayoutInput {
        payout_id: payout1.id,
        decision: PayoutDecision::Reject,
        reason: "restore available for withdrawable balance check".to_string(),
        decided_by_user_id: "admin-checker".to_string(),
    })
    .await
    .expect("reject payout #1");

    assert_eq!(
        acct_bal(&svc, &account_seller_fee_receivable(&shop_id)).await,
        30_000
    );
    let bal_with_debt = svc
        .get_seller_balance(&shop_id)
        .await
        .expect("get_seller_balance with 30k debt");
    assert_eq!(bal_with_debt.available_vnd, 190_000);
    assert_eq!(bal_with_debt.withdrawable_vnd, 160_000);

    let grpc_with_debt = grpc
        .get_seller_balance(seller_balance_grpc(&shop_id))
        .await
        .expect("grpc get_seller_balance with 30k debt")
        .into_inner();
    assert_eq!(grpc_with_debt.available_vnd, 190_000);
    assert_eq!(grpc_with_debt.withdrawable_vnd, 160_000);

    // 3. Fee debt (220,000) > available (190,000) -> withdrawable_vnd floors at 0.
    let shop_over = format!("shop-t31-over-{}", Uuid::new_v4());
    let (_pay_over, ord_over) =
        setup_settled_vietqr_order(&svc, &shop_over, 200_000, 10_000, 0).await;
    svc.release_escrow(&ord_over, Some(&shop_over))
        .await
        .expect("release escrow overdebt shop");
    let payout_over = svc
        .request_seller_payout(RequestSellerPayoutInput {
            shop_id: shop_over.clone(),
            amount_vnd: 190_000,
            idempotency_key: format!("payout-t31-over-{}", Uuid::new_v4()),
            requested_by_user_id: "seller-t31-over".to_string(),
        })
        .await
        .expect("request payout overdebt shop");
    svc.record_return_shipping_fee(RecordReturnShippingFeeInput {
        return_id: format!("ret-t31-220k-{}", Uuid::new_v4()),
        order_id: format!("ord-ret-t31-220k-{}", Uuid::new_v4()),
        shop_id: shop_over.clone(),
        fee_vnd: 220_000,
        bearer: ReturnFeeBearer::Seller,
        buyer_withheld_vnd: None,
        trace_id: "tr-t31-220k".to_string(),
    })
    .await
    .expect("record 220k seller return shipping fee");
    svc.decide_seller_payout(DecideSellerPayoutInput {
        payout_id: payout_over.id,
        decision: PayoutDecision::Reject,
        reason: "restore available while debt exceeds available".to_string(),
        decided_by_user_id: "admin-checker".to_string(),
    })
    .await
    .expect("reject overdebt payout");

    assert_eq!(
        acct_bal(&svc, &account_seller_fee_receivable(&shop_over)).await,
        220_000
    );
    let bal_over = svc
        .get_seller_balance(&shop_over)
        .await
        .expect("get_seller_balance overdebt");
    assert_eq!(bal_over.available_vnd, 190_000);
    assert_eq!(bal_over.withdrawable_vnd, 0);

    let grpc_over = grpc
        .get_seller_balance(seller_balance_grpc(&shop_over))
        .await
        .expect("grpc get_seller_balance overdebt")
        .into_inner();
    assert_eq!(grpc_over.available_vnd, 190_000);
    assert_eq!(grpc_over.withdrawable_vnd, 0);

    assert!(svc.get_ledger_summary(None).await.unwrap().is_balanced);

    db.cleanup().await;
}
