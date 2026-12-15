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
use tonic::metadata::MetadataValue;
use uuid::Uuid;

use nexusmart_payment::config::{AppEnv, Config, VietQrMode, ZaloPayConfig};
use nexusmart_payment::domain::{
    vn_today, CodReconciliationRowInput, CreatePaymentInput, CreateRefundInput,
    DecideRefundApprovalInput, DecideSellerPayoutInput, ImportCodReconciliationInput,
    PaymentMethod, PayoutDecision, RecordReturnShippingFeeInput, RequestSellerPayoutInput,
    ReturnFeeBearer, ShopAllocationInput,
};
use nexusmart_payment::error::PaymentError;
use nexusmart_payment::grpc::pb;
use nexusmart_payment::grpc::pb::payment_service_server::PaymentService as PaymentServiceGrpc;
use nexusmart_payment::grpc::PaymentGrpcServer;
use nexusmart_payment::ledger::{
    account_seller_available, account_seller_fee_receivable, account_seller_payout_hold,
    ACCOUNT_GATEWAY_CLEARING, ACCOUNT_REFUND_PAYABLE,
};
use nexusmart_payment::metrics::Metrics;
use nexusmart_payment::service::PaymentService;
use nexusmart_payment::user_bank::StaticPayoutBankProvider;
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
                sqlx::query("SELECT pg_advisory_lock(88441412)")
                    .execute(&mut *conn)
                    .await
                    .expect("advisory lock");
                sqlx::query("CREATE EXTENSION IF NOT EXISTS pgcrypto")
                    .execute(&mut *conn)
                    .await
                    .expect("create pgcrypto");
                sqlx::query("SELECT pg_advisory_unlock(88441412)")
                    .execute(&mut *conn)
                    .await
                    .expect("advisory unlock");
                drop(conn);
                base.close().await;
            })
            .await;

        let schema = format!("payrv1412_{}", Uuid::new_v4().simple());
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
        cfg.webhook_secret = "pg-rv1412-payment-secret".to_string();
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

async fn create_paid_vietqr_order(
    svc: &PaymentService,
    buyer_id: &str,
    shop_id: &str,
    order_id: &str,
    order_code: &str,
    subtotal_vnd: i64,
    shipping_fee_vnd: i64,
) -> Uuid {
    let grp_id = format!("grp-{order_id}");
    let amount_vnd = subtotal_vnd + shipping_fee_vnd;
    let pwa = svc
        .create_payment(CreatePaymentInput {
            order_group_id: grp_id.clone(),
            order_id: order_id.to_string(),
            user_id: buyer_id.to_string(),
            amount_vnd,
            method: PaymentMethod::VietQr,
            shop_allocations: vec![ShopAllocationInput {
                order_id: Some(order_id.to_string()),
                order_code: Some(order_code.to_string()),
                shop_id: shop_id.to_string(),
                subtotal_vnd,
                commission_vnd: 0,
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
        .expect("create primary VietQR payment");
    let (wh, raw) = succeeded_webhook(
        pwa.payment.id,
        &grp_id,
        &format!("TX-RV1412-{}", Uuid::new_v4()),
        amount_vnd,
    );
    svc.process_verified_webhook(wh, raw, "vietqr_mock", "tr-rv1412-wh")
        .await
        .expect("confirm primary VietQR webhook");
    pwa.payment.id
}

async fn create_paid_vietqr_surcharge(
    svc: &PaymentService,
    buyer_id: &str,
    shop_id: &str,
    surcharge_ref: &str,
    order_code: &str,
    surcharge_vnd: i64,
) -> Uuid {
    let pwa = svc
        .create_payment(CreatePaymentInput {
            order_group_id: surcharge_ref.to_string(),
            order_id: surcharge_ref.to_string(),
            user_id: buyer_id.to_string(),
            amount_vnd: surcharge_vnd,
            method: PaymentMethod::VietQr,
            shop_allocations: vec![ShopAllocationInput {
                order_id: Some(surcharge_ref.to_string()),
                order_code: Some(order_code.to_string()),
                shop_id: shop_id.to_string(),
                subtotal_vnd: 0,
                commission_vnd: 0,
                shipping_fee_vnd: surcharge_vnd,
                platform_discount_vnd: 0,
                sales_channel: "STOREFRONT".to_string(),
                storefront_shop_id: shop_id.to_string(),
            }],
            expires_at: Some(Utc::now() + ChronoDuration::minutes(15)),
            idempotency_key: Some(surcharge_ref.to_string()),
            supersede_previous: false,
            sales_channel: "STOREFRONT".to_string(),
            storefront_shop_id: shop_id.to_string(),
            trace_id: Uuid::new_v4().simple().to_string(),
        })
        .await
        .expect("create surcharge VietQR payment");
    let (wh, raw) = succeeded_webhook(
        pwa.payment.id,
        surcharge_ref,
        &format!("TX-RV1412-SUR-{}", Uuid::new_v4()),
        surcharge_vnd,
    );
    svc.process_verified_webhook(wh, raw, "vietqr_mock", "tr-rv1412-sur-wh")
        .await
        .expect("confirm surcharge VietQR webhook");
    pwa.payment.id
}

/// R1-pay-01 (P1): `DecideSellerPayout(APPROVE)` must reject disbursement with
/// `PayoutBlockedByFeeDebt` (`FailedPrecondition("PAYOUT_BLOCKED_BY_FEE_DEBT: ...")`) when
/// `seller_fee_receivable:<shop>` exceeds remaining `seller_available:<shop>`, leaving funds in
/// `seller_payout_hold` without auto-offsetting; accountant can then `REJECT`, and seller can
/// re-request net of debt and have that net payout approved cleanly.
#[tokio::test]
async fn pg_rv1412_r1_pay_01_approve_pending_payout_blocked_by_fee_receivable() {
    let Some(db) = TestDb::setup("pg_rv1412_r1_pay_01").await else {
        return;
    };
    let svc = db.service(5_000_000);
    let shop_id = format!("shop-rv01-{}", Uuid::new_v4());
    let ord_id = format!("ord-rv01-{}", Uuid::new_v4());

    let _pay_id = create_paid_vietqr_order(
        &svc,
        "buyer-rv01",
        &shop_id,
        &ord_id,
        "NM-20261214-RV01",
        500_000,
        0,
    )
    .await;
    assert_eq!(svc.settle_order_to_pending(&ord_id).await.unwrap(), 1);
    let rel = svc.release_escrow(&ord_id, Some(&shop_id)).await.unwrap();
    assert_eq!(rel.released_amount_vnd, 500_000);

    // 1. Seller requests full 500,000 VND payout while fee_receivable = 0 -> PENDING, available = 0.
    let payout1 = svc
        .request_seller_payout(RequestSellerPayoutInput {
            shop_id: shop_id.clone(),
            amount_vnd: 500_000,
            idempotency_key: format!("payout-rv01-1-{}", Uuid::new_v4()),
            requested_by_user_id: "seller-rv01".into(),
        })
        .await
        .expect("request initial full payout");
    assert_eq!(payout1.status, "PENDING");
    assert_eq!(acct_bal(&svc, &account_seller_available(&shop_id)).await, 0);
    assert_eq!(
        acct_bal(&svc, &account_seller_payout_hold(&shop_id)).await,
        500_000
    );

    // 2. While payout is PENDING, seller incurs 35,000 VND return shipping fee -> receivable = 35k.
    svc.record_return_shipping_fee(RecordReturnShippingFeeInput {
        return_id: format!("ret-rv01-{}", Uuid::new_v4()),
        order_id: ord_id.clone(),
        shop_id: shop_id.clone(),
        fee_vnd: 35_000,
        bearer: ReturnFeeBearer::Seller,
        buyer_withheld_vnd: None,
        trace_id: "tr-rv01-fee".into(),
    })
    .await
    .expect("record seller return shipping fee");
    assert_eq!(
        acct_bal(&svc, &account_seller_fee_receivable(&shop_id)).await,
        35_000
    );

    // 3. APPROVE MUST fail with PayoutBlockedByFeeDebt (FailedPrecondition) and move zero money.
    let err = svc
        .decide_seller_payout(DecideSellerPayoutInput {
            payout_id: payout1.id,
            decision: PayoutDecision::Approve,
            reason: String::new(),
            decided_by_user_id: "admin-checker".into(),
        })
        .await
        .expect_err("Approve MUST reject payout when seller_fee_receivable exceeds available");
    assert!(
        matches!(
            err,
            PaymentError::PayoutBlockedByFeeDebt {
                available_vnd: 0,
                fee_receivable_vnd: 35_000
            }
        ),
        "unexpected error: {err:?}"
    );
    assert_eq!(err.http_status(), StatusCode::CONFLICT);
    assert_eq!(err.error_code(), "PAYOUT_BLOCKED_BY_FEE_DEBT");
    let st = err.to_tonic_status();
    assert_eq!(st.code(), tonic::Code::FailedPrecondition);
    assert!(st.message().starts_with("PAYOUT_BLOCKED_BY_FEE_DEBT: "));

    // Verify payout remained PENDING, hold intact, fee_receivable untouched, 0 disbursement.
    let db_status: String = sqlx::query_scalar("SELECT status FROM seller_payouts WHERE id = $1")
        .bind(payout1.id)
        .fetch_one(&db.pool)
        .await
        .unwrap();
    assert_eq!(db_status, "PENDING");
    assert_eq!(acct_bal(&svc, &account_seller_available(&shop_id)).await, 0);
    assert_eq!(
        acct_bal(&svc, &account_seller_payout_hold(&shop_id)).await,
        500_000
    );
    assert_eq!(
        acct_bal(&svc, &account_seller_fee_receivable(&shop_id)).await,
        35_000
    );
    assert_eq!(acct_bal(&svc, ACCOUNT_GATEWAY_CLEARING).await, 500_000);

    // 4. Accountant rejects payout #1 -> returns 500k to seller_available; receivable remains 35k.
    let rejected = svc
        .decide_seller_payout(DecideSellerPayoutInput {
            payout_id: payout1.id,
            decision: PayoutDecision::Reject,
            reason: "Shop has outstanding return shipping fee debt".into(),
            decided_by_user_id: "admin-checker".into(),
        })
        .await
        .expect("Reject must remain allowed while shop has fee debt");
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

    // 5. Seller submits net payout (465k), leaving 35k in available to cover 35k debt -> Approve OK.
    let payout2 = svc
        .request_seller_payout(RequestSellerPayoutInput {
            shop_id: shop_id.clone(),
            amount_vnd: 465_000,
            idempotency_key: format!("payout-rv01-2-{}", Uuid::new_v4()),
            requested_by_user_id: "seller-rv01".into(),
        })
        .await
        .expect("net payout request");
    let approved = svc
        .decide_seller_payout(DecideSellerPayoutInput {
            payout_id: payout2.id,
            decision: PayoutDecision::Approve,
            reason: String::new(),
            decided_by_user_id: "admin-checker".into(),
        })
        .await
        .expect("Approve must succeed when remaining available covers fee_receivable");
    assert_eq!(approved.status, "COMPLETED");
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
    assert_eq!(acct_bal(&svc, ACCOUNT_GATEWAY_CLEARING).await, 35_000);

    db.cleanup().await;
}

/// R1-pay-02 (P2): `import_cod_reconciliation` must lock `payments` (`FOR UPDATE`) BEFORE
/// `payment_shop_allocations` so concurrent transactions following the global lock order
/// (`payments -> payment_shop_allocations`) never AB-BA deadlock (`40P01`) or produce fake
/// `missing_local` / `cod_row_error` rows.
#[tokio::test]
async fn pg_rv1412_r1_pay_02_cod_reconcile_lock_order_no_deadlock() {
    let Some(db) = TestDb::setup("pg_rv1412_r1_pay_02").await else {
        return;
    };
    let svc = db.service(5_000_000);
    let shop_id = format!("shop-rv02-{}", Uuid::new_v4());
    let ord_id = format!("ord-rv02-{}", Uuid::new_v4());
    let grp_id = format!("grp-rv02-{}", Uuid::new_v4());
    let tracking = format!("TRK-RV02-{}", Uuid::new_v4().simple());
    let order_code = "NM-20261214-RV02";

    let pwa = svc
        .create_payment(CreatePaymentInput {
            order_group_id: grp_id.clone(),
            order_id: ord_id.clone(),
            user_id: "buyer-rv02".into(),
            amount_vnd: 220_000,
            method: PaymentMethod::Cod,
            shop_allocations: vec![ShopAllocationInput {
                order_id: Some(ord_id.clone()),
                order_code: Some(order_code.into()),
                shop_id: shop_id.clone(),
                subtotal_vnd: 200_000,
                commission_vnd: 10_000,
                shipping_fee_vnd: 20_000,
                platform_discount_vnd: 0,
                sales_channel: "STOREFRONT".into(),
                storefront_shop_id: shop_id.clone(),
            }],
            expires_at: None,
            idempotency_key: Some(format!("checkout:{grp_id}")),
            supersede_previous: false,
            sales_channel: "STOREFRONT".into(),
            storefront_shop_id: shop_id.clone(),
            trace_id: "tr-rv02-create".into(),
        })
        .await
        .expect("create COD payment");

    svc.process_order_delivered_event_with_shipping(
        &format!("ev-del-rv02-{}", Uuid::new_v4()),
        &ord_id,
        Some(&tracking),
        Some("GHN"),
        Some(order_code),
        "tr-rv02-delivered",
    )
    .await
    .expect("deliver COD order");

    // TX 2 holds `payments FOR UPDATE` (identical to global lock_payment_group_tx order).
    let mut tx_holder = db.pool.begin().await.expect("begin tx_holder");
    sqlx::query("SELECT id FROM payments WHERE id = $1 FOR UPDATE")
        .bind(pwa.payment.id)
        .fetch_one(&mut *tx_holder)
        .await
        .expect("lock payments row in tx_holder");

    // TX 1 starts import_cod_reconciliation -> must block waiting on `payments` FIRST,
    // NOT acquire `payment_shop_allocations` ahead of `payments`.
    let svc_import = svc.clone();
    let tracking_clone = tracking.clone();
    let today = vn_today(Utc::now());
    let import_task = tokio::spawn(async move {
        svc_import
            .import_cod_reconciliation(ImportCodReconciliationInput {
                carrier_code: "GHN".into(),
                file_name: "ghn_rv02.csv".into(),
                file_sha256: "sha256-rv02".into(),
                run_date: today,
                created_by: "admin-rv02".into(),
                rows: vec![CodReconciliationRowInput {
                    line_number: 1,
                    tracking_code: tracking_clone,
                    cod_amount_vnd: 220_000,
                    delivered_at: Utc::now().to_rfc3339(),
                    order_code: order_code.into(),
                }],
            })
            .await
    });

    tokio::time::sleep(Duration::from_millis(200)).await;

    // TX 2 now locks `payment_shop_allocations FOR UPDATE` -> MUST succeed with zero 40P01 deadlock.
    let alloc_rows = sqlx::query(
        "SELECT id FROM payment_shop_allocations WHERE payment_id = $1 ORDER BY id ASC FOR UPDATE",
    )
    .bind(pwa.payment.id)
    .fetch_all(&mut *tx_holder)
    .await
    .expect("locking allocations after payments must NOT deadlock with import_cod_reconciliation");
    assert_eq!(alloc_rows.len(), 1);

    // Release TX 2 locks so import_cod_reconciliation finishes cleanly.
    tx_holder.rollback().await.expect("rollback tx_holder");

    let import_res = import_task
        .await
        .expect("join import_task")
        .expect("import_cod_reconciliation must succeed");
    assert_eq!(import_res.run.status, "completed");
    assert_eq!(import_res.run.matched_count, 1);
    assert_eq!(import_res.run.missing_local_count, 0);
    assert_eq!(import_res.run.total_matched_vnd, 220_000);

    let fake_err_count: i64 = sqlx::query_scalar(
        "SELECT COUNT(*)::BIGINT FROM reconciliation_queue WHERE reason = 'cod_row_error'",
    )
    .fetch_one(&db.pool)
    .await
    .unwrap();
    assert_eq!(fake_err_count, 0);
    assert!(svc.get_ledger_summary(None).await.unwrap().is_balanced);

    db.cleanup().await;
}

/// R1-pay-03 (P2): F11 two-person approval must aggregate rolling 24h manual refunds across a
/// primary payment and its linked `address-surcharge:*` payments (strict T27j matching) and lock
/// the linked payment groups in ascending `id` order before locking allocations, for both admin
/// manual refunds and `order-service` refunds with `require_approval_if_large = true`.
#[tokio::test]
async fn pg_rv1412_r1_pay_03_f11_split_across_primary_and_surcharge_requires_approval() {
    let Some(db) = TestDb::setup("pg_rv1412_r1_pay_03").await else {
        return;
    };
    let svc = db.service(1_000_000);
    let shop_id = format!("shop-rv03-{}", Uuid::new_v4());
    let buyer_id = "buyer-rv03";

    // Branch 1: Admin manual split P1 (900k) -> P2 (200k) on same order_code => P2 pending_approval.
    let ord_a = format!("ord-rv03-a-{}", Uuid::new_v4());
    let sur_a = format!("address-surcharge:ch-rv03-a-{}", Uuid::new_v4());
    let code_a = "NM-20261214-RV03A";
    let p1_a =
        create_paid_vietqr_order(&svc, buyer_id, &shop_id, &ord_a, code_a, 880_000, 20_000).await;
    let p2_a = create_paid_vietqr_surcharge(
        &svc,
        buyer_id,
        &shop_id,
        &sur_a,
        " nm-20261214-rv03a ",
        200_000,
    )
    .await;

    let r1_a = svc
        .create_refund(CreateRefundInput {
            payment_id: Some(p1_a),
            order_id: ord_a.clone(),
            amount_vnd: 900_000,
            reason: "manual partial".into(),
            idempotency_key: format!("ref-rv03-a1-{}", Uuid::new_v4()),
            created_by_service: false,
            require_approval_if_large: true,
            requested_by: Some("admin-maker".into()),
            trace_id: "tr-rv03-a1".into(),
        })
        .await
        .expect("first 900k refund below 1M threshold");
    assert_eq!(r1_a.refund.status, "pending");

    let r2_a = svc
        .create_refund(CreateRefundInput {
            payment_id: Some(p2_a),
            order_id: sur_a.clone(),
            amount_vnd: 200_000,
            reason: "manual surcharge refund".into(),
            idempotency_key: format!("ref-rv03-a2-{}", Uuid::new_v4()),
            created_by_service: false,
            require_approval_if_large: true,
            requested_by: Some("admin-maker".into()),
            trace_id: "tr-rv03-a2".into(),
        })
        .await
        .expect("second 200k surcharge refund must enter pending_approval");
    assert_eq!(
        r2_a.refund.status, "pending_approval",
        "900k on P1 + 200k on P2 = 1.1M >= 1M must require two-person approval"
    );
    assert_eq!(acct_bal(&svc, ACCOUNT_REFUND_PAYABLE).await, 900_000);

    // Branch 1b: Reverse direction P2 (200k) -> P1 (900k) => P1 pending_approval.
    let ord_b = format!("ord-rv03-b-{}", Uuid::new_v4());
    let sur_b = format!("address-surcharge:ch-rv03-b-{}", Uuid::new_v4());
    let code_b = "NM-20261214-RV03B";
    let p1_b =
        create_paid_vietqr_order(&svc, buyer_id, &shop_id, &ord_b, code_b, 880_000, 20_000).await;
    let p2_b =
        create_paid_vietqr_surcharge(&svc, buyer_id, &shop_id, &sur_b, code_b, 200_000).await;

    let r1_b = svc
        .create_refund(CreateRefundInput {
            payment_id: Some(p2_b),
            order_id: sur_b.clone(),
            amount_vnd: 200_000,
            reason: "manual surcharge first".into(),
            idempotency_key: format!("ref-rv03-b1-{}", Uuid::new_v4()),
            created_by_service: false,
            require_approval_if_large: true,
            requested_by: Some("admin-maker".into()),
            trace_id: "tr-rv03-b1".into(),
        })
        .await
        .expect("200k surcharge refund");
    assert_eq!(r1_b.refund.status, "pending");

    let r2_b = svc
        .create_refund(CreateRefundInput {
            payment_id: Some(p1_b),
            order_id: ord_b.clone(),
            amount_vnd: 900_000,
            reason: "manual primary second".into(),
            idempotency_key: format!("ref-rv03-b2-{}", Uuid::new_v4()),
            created_by_service: false,
            require_approval_if_large: true,
            requested_by: Some("admin-maker".into()),
            trace_id: "tr-rv03-b2".into(),
        })
        .await
        .expect("900k primary refund must enter pending_approval");
    assert_eq!(r2_b.refund.status, "pending_approval");

    // Branch 2: Admin manual 900k on P1 + order-service return 200k on P2 with require_approval_if_large=true.
    let ord_c = format!("ord-rv03-c-{}", Uuid::new_v4());
    let sur_c = format!("address-surcharge:ch-rv03-c-{}", Uuid::new_v4());
    let code_c = "NM-20261214-RV03C";
    let p1_c =
        create_paid_vietqr_order(&svc, buyer_id, &shop_id, &ord_c, code_c, 880_000, 20_000).await;
    let p2_c =
        create_paid_vietqr_surcharge(&svc, buyer_id, &shop_id, &sur_c, code_c, 200_000).await;

    let r1_c = svc
        .create_refund(CreateRefundInput {
            payment_id: Some(p1_c),
            order_id: ord_c.clone(),
            amount_vnd: 900_000,
            reason: "manual refund".into(),
            idempotency_key: format!("ref-rv03-c1-{}", Uuid::new_v4()),
            created_by_service: false,
            require_approval_if_large: true,
            requested_by: Some("admin-maker".into()),
            trace_id: "tr-rv03-c1".into(),
        })
        .await
        .expect("admin 900k refund");
    assert_eq!(r1_c.refund.status, "pending");

    let r2_c = svc
        .create_refund_with_operation_total(
            CreateRefundInput {
                payment_id: Some(p2_c),
                order_id: sur_c.clone(),
                amount_vnd: 200_000,
                reason: "Order return refund".into(),
                idempotency_key: format!("order-return-refund:{ord_c}:{p2_c}"),
                created_by_service: true,
                require_approval_if_large: true,
                requested_by: Some("admin-resolver".into()),
                trace_id: "tr-rv03-c2".into(),
            },
            Some(200_000),
        )
        .await
        .expect("order-service 200k return refund must enter pending_approval");
    assert_eq!(
        r2_c.refund.status, "pending_approval",
        "order-service return leg with require_approval_if_large=true must see prior 900k on P1"
    );

    // Branch 3: Concurrent P1 (600k) and P2 (500k) serialize via lock_payment_groups_tx (ORDER BY id ASC).
    let ord_d = format!("ord-rv03-d-{}", Uuid::new_v4());
    let sur_d = format!("address-surcharge:ch-rv03-d-{}", Uuid::new_v4());
    let code_d = "NM-20261214-RV03D";
    let p1_d =
        create_paid_vietqr_order(&svc, buyer_id, &shop_id, &ord_d, code_d, 580_000, 20_000).await;
    let p2_d =
        create_paid_vietqr_surcharge(&svc, buyer_id, &shop_id, &sur_d, code_d, 500_000).await;

    let svc1 = svc.clone();
    let svc2 = svc.clone();
    let ord_d_clone = ord_d.clone();
    let sur_d_clone = sur_d.clone();
    let (res_d1, res_d2) = tokio::join!(
        svc1.create_refund(CreateRefundInput {
            payment_id: Some(p1_d),
            order_id: ord_d_clone,
            amount_vnd: 600_000,
            reason: "concurrent primary".into(),
            idempotency_key: format!("ref-rv03-d1-{}", Uuid::new_v4()),
            created_by_service: false,
            require_approval_if_large: true,
            requested_by: Some("admin-maker".into()),
            trace_id: "tr-rv03-d1".into(),
        }),
        svc2.create_refund(CreateRefundInput {
            payment_id: Some(p2_d),
            order_id: sur_d_clone,
            amount_vnd: 500_000,
            reason: "concurrent surcharge".into(),
            idempotency_key: format!("ref-rv03-d2-{}", Uuid::new_v4()),
            created_by_service: false,
            require_approval_if_large: true,
            requested_by: Some("admin-maker".into()),
            trace_id: "tr-rv03-d2".into(),
        })
    );
    let mut statuses = vec![
        res_d1.expect("concurrent P1 refund").refund.status,
        res_d2.expect("concurrent P2 refund").refund.status,
    ];
    statuses.sort();
    assert_eq!(
        statuses,
        vec!["pending".to_string(), "pending_approval".to_string()],
        "exactly one concurrent split refund must be gated in pending_approval"
    );

    // Branch 4: Unrelated order of the same shop & buyer (different order_code) is NOT affected.
    let ord_e = format!("ord-rv03-e-{}", Uuid::new_v4());
    let p1_e = create_paid_vietqr_order(
        &svc,
        buyer_id,
        &shop_id,
        &ord_e,
        "NM-20261214-RV03E",
        600_000,
        0,
    )
    .await;
    let r_e = svc
        .create_refund(CreateRefundInput {
            payment_id: Some(p1_e),
            order_id: ord_e,
            amount_vnd: 600_000,
            reason: "unrelated order".into(),
            idempotency_key: format!("ref-rv03-e1-{}", Uuid::new_v4()),
            created_by_service: false,
            require_approval_if_large: true,
            requested_by: Some("admin-maker".into()),
            trace_id: "tr-rv03-e1".into(),
        })
        .await
        .expect("unrelated order refund");
    assert_eq!(r_e.refund.status, "pending");

    assert!(svc.get_ledger_summary(None).await.unwrap().is_balanced);
    db.cleanup().await;
}

/// R1-pay-05 (P3): `DecideRefundApproval` must use `validate_create_refund_eligibility` so
/// approving a second `pending_approval` refund after the allocation is already `refunded` returns
/// `PaymentError::RefundExceedsPaid` -> `FailedPrecondition("REFUND_EXCEEDS_PAID: ...")` (L-39).
#[tokio::test]
async fn pg_rv1412_r1_pay_05_decide_refund_approval_fully_refunded_returns_refund_exceeds_paid() {
    let Some(db) = TestDb::setup("pg_rv1412_r1_pay_05").await else {
        return;
    };
    let svc = db.service(1_000_000);
    let shop_id = format!("shop-rv05-{}", Uuid::new_v4());
    let ord_id = format!("ord-rv05-{}", Uuid::new_v4());

    let p1 = create_paid_vietqr_order(
        &svc,
        "buyer-rv05",
        &shop_id,
        &ord_id,
        "NM-20261214-RV05",
        1_200_000,
        0,
    )
    .await;

    let r1 = svc
        .create_refund(CreateRefundInput {
            payment_id: Some(p1),
            order_id: ord_id.clone(),
            amount_vnd: 1_200_000,
            reason: "large refund 1".into(),
            idempotency_key: format!("ref-rv05-1-{}", Uuid::new_v4()),
            created_by_service: false,
            require_approval_if_large: true,
            requested_by: Some("admin-maker".into()),
            trace_id: "tr-rv05-1".into(),
        })
        .await
        .expect("create pending_approval refund 1");
    assert_eq!(r1.refund.status, "pending_approval");

    let r2 = svc
        .create_refund(CreateRefundInput {
            payment_id: Some(p1),
            order_id: ord_id.clone(),
            amount_vnd: 1_200_000,
            reason: "large refund 2".into(),
            idempotency_key: format!("ref-rv05-2-{}", Uuid::new_v4()),
            created_by_service: false,
            require_approval_if_large: true,
            requested_by: Some("admin-maker".into()),
            trace_id: "tr-rv05-2".into(),
        })
        .await
        .expect("create pending_approval refund 2");
    assert_eq!(r2.refund.status, "pending_approval");

    // Checker approves R1 -> allocation becomes `refunded`, payment becomes `refunded`.
    let approved_r1 = svc
        .decide_refund_approval(DecideRefundApprovalInput {
            refund_id: r1.refund.id,
            approve: true,
            note: "approved".into(),
            checker_user_id: "admin-checker".into(),
            trace_id: "tr-rv05-approve-1".into(),
        })
        .await
        .expect("approve R1");
    assert_eq!(approved_r1.status, "pending");

    // Checker attempts to approve R2 -> MUST return RefundExceedsPaid / FailedPrecondition("REFUND_EXCEEDS_PAID: ...").
    let err = svc
        .decide_refund_approval(DecideRefundApprovalInput {
            refund_id: r2.refund.id,
            approve: true,
            note: "duplicate approve".into(),
            checker_user_id: "admin-checker".into(),
            trace_id: "tr-rv05-approve-2".into(),
        })
        .await
        .expect_err("approving R2 on already-refunded allocation must fail");
    assert!(
        matches!(
            err,
            PaymentError::RefundExceedsPaid {
                remaining_vnd: 0,
                requested_vnd: 1_200_000
            }
        ),
        "expected RefundExceedsPaid, got {err:?}"
    );
    assert_eq!(err.error_code(), "REFUND_EXCEEDS_PAID");
    let st = err.to_tonic_status();
    assert_eq!(st.code(), tonic::Code::FailedPrecondition);
    assert!(
        st.message().starts_with("REFUND_EXCEEDS_PAID: "),
        "expected REFUND_EXCEEDS_PAID prefix, got {}",
        st.message()
    );

    // Verify R2 stays pending_approval and no double refund was posted to ledger.
    let r2_status: String = sqlx::query_scalar("SELECT status FROM refunds WHERE id = $1")
        .bind(r2.refund.id)
        .fetch_one(&db.pool)
        .await
        .unwrap();
    assert_eq!(r2_status, "pending_approval");
    assert_eq!(acct_bal(&svc, ACCOUNT_REFUND_PAYABLE).await, 1_200_000);

    db.cleanup().await;
}

fn pre01_service_jwt() -> String {
    common::sign_service_jwt(
        "order-service",
        json!({
            "sub": "order-service",
            "role": "admin",
            "service": "order-service",
            "exp": Utc::now().timestamp() + 300,
        }),
    )
}

fn pre01_user_jwt(role: &str, user_id: &str) -> String {
    common::sign_user_jwt(json!({
        "sub": user_id,
        "role": role,
        "exp": Utc::now().timestamp() + 300,
    }))
}

fn pre01_grpc_req<T>(payload: T, token: &str) -> tonic::Request<T> {
    let mut req = tonic::Request::new(payload);
    req.metadata_mut().insert(
        "authorization",
        MetadataValue::try_from(format!("Bearer {token}")).unwrap(),
    );
    req
}

/// PRE-01 (a): Service-token `CreateRefund` with `require_approval_if_large = false` and non-empty
/// `requested_by` above the F11 threshold MUST persist the trimmed `requested_by` on `refunds` for
/// attribution and 24h F11 rolling sums, while NEVER entering `pending_approval`.
/// Existing invariants stay intact: `require_approval_if_large = true` still requires non-empty
/// `requested_by`, and end-user JWT calls still derive maker from `claims.sub`.
#[tokio::test]
async fn pg_pre01_a_service_flag_off_persists_requested_by_without_approval() {
    let Some(db) = TestDb::setup("pg_pre01_a").await else {
        return;
    };
    let svc = db.service(1_000_000);
    let grpc = PaymentGrpcServer::new(svc.clone(), common::test_auth());
    let shop_id = format!("shop-pre01a-{}", Uuid::new_v4());
    let ord_id = format!("ord-pre01a-{}", Uuid::new_v4());

    let p1 = create_paid_vietqr_order(
        &svc,
        "buyer-pre01a",
        &shop_id,
        &ord_id,
        "NM-20261215-PRE01A",
        1_500_000,
        0,
    )
    .await;

    // 1. Service token, require_approval_if_large=false, requested_by="  maker-1  ", amount 1.5M > 1M.
    let resp = grpc
        .create_refund(pre01_grpc_req(
            pb::CreateRefundRequest {
                payment_id: p1.to_string(),
                order_id: ord_id.clone(),
                amount_vnd: 1_500_000,
                reason: "Order return refund".into(),
                idempotency_key: format!("order-return-refund:{ord_id}:{p1}"),
                require_approval_if_large: false,
                requested_by: "  maker-1  ".into(),
                operation_total_vnd: 0,
            },
            &pre01_service_jwt(),
        ))
        .await
        .expect("service CreateRefund with flag off and requested_by must succeed")
        .into_inner();
    let refund = resp.refund.expect("refund present");
    assert_eq!(
        refund.status,
        pb::RefundStatus::Pending as i32,
        "flag off must bypass approval even when amount_vnd >= threshold"
    );
    assert_eq!(
        refund.requested_by, "maker-1",
        "PRE-01(a): service CreateRefund with flag off must persist trimmed requested_by"
    );

    let (db_status, db_requested_by, db_created_by_service): (String, Option<String>, bool) =
        sqlx::query_as(
            "SELECT status, requested_by, created_by_service FROM refunds WHERE id = $1",
        )
        .bind(Uuid::parse_str(&refund.refund_id).unwrap())
        .fetch_one(&db.pool)
        .await
        .unwrap();
    assert_eq!(db_status, "pending");
    assert_eq!(db_requested_by.as_deref(), Some("maker-1"));
    assert!(db_created_by_service);
    assert_eq!(acct_bal(&svc, ACCOUNT_REFUND_PAYABLE).await, 1_500_000);

    // 2. Existing invariant: service token with require_approval_if_large=true and blank requested_by -> InvalidArgument.
    let missing_err = grpc
        .create_refund(pre01_grpc_req(
            pb::CreateRefundRequest {
                payment_id: p1.to_string(),
                order_id: ord_id.clone(),
                amount_vnd: 100_000,
                reason: "Order return refund".into(),
                idempotency_key: format!("order-return-refund:{ord_id}:missing-maker"),
                require_approval_if_large: true,
                requested_by: "   ".into(),
                operation_total_vnd: 100_000,
            },
            &pre01_service_jwt(),
        ))
        .await
        .expect_err("require_approval_if_large=true with blank requested_by must fail");
    assert_eq!(missing_err.code(), tonic::Code::InvalidArgument);

    // 3. Existing invariant: end-user JWT always uses claims.sub as maker and always enforces F11.
    let ord_user = format!("ord-pre01a-user-{}", Uuid::new_v4());
    let p_user = create_paid_vietqr_order(
        &svc,
        "buyer-pre01a",
        &shop_id,
        &ord_user,
        "NM-20261215-PRE01AU",
        1_200_000,
        0,
    )
    .await;
    let user_resp = grpc
        .create_refund(pre01_grpc_req(
            pb::CreateRefundRequest {
                payment_id: p_user.to_string(),
                order_id: ord_user.clone(),
                amount_vnd: 1_200_000,
                reason: "Manual admin refund".into(),
                idempotency_key: format!("manual-pre01a-{}", Uuid::new_v4()),
                require_approval_if_large: false,
                requested_by: "spoofed-maker".into(),
                operation_total_vnd: 0,
            },
            &pre01_user_jwt("admin", "jwt-admin-sub"),
        ))
        .await
        .expect("end-user CreateRefund")
        .into_inner();
    let user_ref = user_resp.refund.expect("user refund present");
    assert_eq!(user_ref.status, pb::RefundStatus::PendingApproval as i32);
    assert_eq!(user_ref.requested_by, "jwt-admin-sub");

    assert!(svc.get_ledger_summary(None).await.unwrap().is_balanced);
    db.cleanup().await;
}

/// PRE-01 (b): Full multi-leg return + follow-up manual refund F11 rolling-sum scenario.
/// Leg 0 (P_main = 1.9M, require_approval_if_large=true, operation_total=1.95M < 2M) and leg 1
/// (P_sur = 50k, require_approval_if_large=false, requested_by="maker-1") both execute below the
/// 2M threshold. A follow-up manual admin refund of 99k on P_sur within 24h brings the cumulative
/// 24h order sum to 1.9M + 50k + 99k = 2.049M >= 2M (whereas without leg 1 it would be 1.999M < 2M)
/// and MUST enter `pending_approval`.
#[tokio::test]
async fn pg_pre01_b_return_leg1_surcharge_counts_in_f11_24h_sum() {
    let Some(db) = TestDb::setup("pg_pre01_b").await else {
        return;
    };
    let svc = db.service(2_000_000);
    let grpc = PaymentGrpcServer::new(svc.clone(), common::test_auth());
    let shop_id = format!("shop-pre01b-{}", Uuid::new_v4());
    let buyer_id = "buyer-pre01b";
    let ord_id = format!("ord-pre01b-{}", Uuid::new_v4());
    let sur_ref = format!("address-surcharge:ch-pre01b-{}", Uuid::new_v4());
    let order_code = "NM-20261215-PRE01B";

    let p_main = create_paid_vietqr_order(
        &svc, buyer_id, &shop_id, &ord_id, order_code, 1_880_000, 20_000,
    )
    .await;
    let p_sur =
        create_paid_vietqr_surcharge(&svc, buyer_id, &shop_id, &sur_ref, order_code, 200_000).await;

    // Leg 0: primary 1,900,000 VND with require_approval_if_large=true, operation_total=1,950,000 < 2M.
    let leg0 = grpc
        .create_refund(pre01_grpc_req(
            pb::CreateRefundRequest {
                payment_id: p_main.to_string(),
                order_id: ord_id.clone(),
                amount_vnd: 1_900_000,
                reason: "Order return refund".into(),
                idempotency_key: format!("order-return-refund:{ord_id}"),
                require_approval_if_large: true,
                requested_by: "maker-1".into(),
                operation_total_vnd: 1_950_000,
            },
            &pre01_service_jwt(),
        ))
        .await
        .expect("leg 0 below 2M threshold")
        .into_inner()
        .refund
        .expect("leg 0 refund");
    assert_eq!(leg0.status, pb::RefundStatus::Pending as i32);
    assert_eq!(leg0.requested_by, "maker-1");

    // Leg 1: surcharge 50,000 VND with require_approval_if_large=false, requested_by="maker-1".
    let leg1 = grpc
        .create_refund(pre01_grpc_req(
            pb::CreateRefundRequest {
                payment_id: p_sur.to_string(),
                order_id: sur_ref.clone(),
                amount_vnd: 50_000,
                reason: "Order return refund".into(),
                idempotency_key: format!("order-return-refund:{ord_id}:{p_sur}"),
                require_approval_if_large: false,
                requested_by: "maker-1".into(),
                operation_total_vnd: 0,
            },
            &pre01_service_jwt(),
        ))
        .await
        .expect("leg 1 surcharge return refund")
        .into_inner()
        .refund
        .expect("leg 1 refund");
    assert_eq!(leg1.status, pb::RefundStatus::Pending as i32);

    // Follow-up manual refund of 99,000 VND on P_sur within 24h:
    // 1,900,000 (leg 0) + 50,000 (leg 1) + 99,000 (manual) = 2,049,000 >= 2,000,000 -> pending_approval!
    // Without PRE-01 fix, leg 1 has requested_by = NULL so sum is 1,900,000 + 99,000 = 1,999,000 < 2M
    // and this manual refund bypasses two-person approval (returns Pending instead of PendingApproval).
    let manual = grpc
        .create_refund(pre01_grpc_req(
            pb::CreateRefundRequest {
                payment_id: p_sur.to_string(),
                order_id: sur_ref.clone(),
                amount_vnd: 99_000,
                reason: "Follow-up manual refund".into(),
                idempotency_key: format!("manual-pre01b-{}", Uuid::new_v4()),
                require_approval_if_large: false,
                requested_by: String::new(),
                operation_total_vnd: 0,
            },
            &pre01_user_jwt("admin", "maker-1"),
        ))
        .await
        .expect("follow-up manual refund")
        .into_inner()
        .refund
        .expect("manual refund");
    assert_eq!(
        manual.status,
        pb::RefundStatus::PendingApproval as i32,
        "PRE-01(b): 1.9M (leg 0) + 50k (leg 1) + 99k (manual) = 2.049M >= 2M MUST enter pending_approval (got status={}, leg1.requested_by={:?})",
        manual.status,
        leg1.requested_by
    );
    assert_eq!(
        leg1.requested_by, "maker-1",
        "PRE-01(b): leg 1 must store requested_by='maker-1'"
    );
    assert_eq!(manual.requested_by, "maker-1");
    assert_eq!(
        acct_bal(&svc, ACCOUNT_REFUND_PAYABLE).await,
        1_950_000,
        "pending_approval manual refund must not post ledger entries yet"
    );

    let pa_outbox_cnt: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM outbox_events WHERE event_type = 'payment.refunded' AND payload->>'refund_id' = $1",
    )
    .bind(&manual.refund_id)
    .fetch_one(&db.pool)
    .await
    .unwrap();
    assert_eq!(pa_outbox_cnt, 0);

    // Maker cannot self-approve; a different checker can approve cleanly.
    let self_err = grpc
        .decide_refund_approval(pre01_grpc_req(
            pb::DecideRefundApprovalRequest {
                refund_id: manual.refund_id.clone(),
                approve: true,
                note: "self".into(),
            },
            &pre01_user_jwt("admin", "maker-1"),
        ))
        .await
        .expect_err("maker self-approval must be denied");
    assert_eq!(self_err.code(), tonic::Code::PermissionDenied);

    let approved = grpc
        .decide_refund_approval(pre01_grpc_req(
            pb::DecideRefundApprovalRequest {
                refund_id: manual.refund_id.clone(),
                approve: true,
                note: "checker ok".into(),
            },
            &pre01_user_jwt("accountant", "checker-2"),
        ))
        .await
        .expect("checker approval must succeed")
        .into_inner()
        .refund
        .expect("approved refund");
    assert_eq!(approved.status, pb::RefundStatus::Pending as i32);
    assert_eq!(acct_bal(&svc, ACCOUNT_REFUND_PAYABLE).await, 2_049_000);
    assert!(svc.get_ledger_summary(None).await.unwrap().is_balanced);

    db.cleanup().await;
}

/// PRE-01 (c): Automatic saga cancel refund (service token, `require_approval_if_large = false`,
/// empty/whitespace `requested_by`) MUST store `requested_by = NULL`, bypass approval even above
/// the F11 threshold, and NOT be counted in the 24-hour F11 rolling sum of subsequent manual refunds.
#[tokio::test]
async fn pg_pre01_c_auto_cancel_without_requested_by_is_null_and_excluded_from_f11() {
    let Some(db) = TestDb::setup("pg_pre01_c").await else {
        return;
    };
    let svc = db.service(2_000_000);
    let grpc = PaymentGrpcServer::new(svc.clone(), common::test_auth());
    let shop_id = format!("shop-pre01c-{}", Uuid::new_v4());
    let buyer_id = "buyer-pre01c";

    // Part 1: Auto-cancel 1.9M on P_main (empty requested_by) + follow-up 150k manual refund on linked P_sur.
    // If auto-cancel were erroneously counted, 1.9M + 150k = 2.05M >= 2M would enter pending_approval.
    let ord_1 = format!("ord-pre01c-1-{}", Uuid::new_v4());
    let sur_1 = format!("address-surcharge:ch-pre01c-1-{}", Uuid::new_v4());
    let code_1 = "NM-20261215-PRE01C1";
    let p_main =
        create_paid_vietqr_order(&svc, buyer_id, &shop_id, &ord_1, code_1, 1_880_000, 20_000).await;
    let p_sur =
        create_paid_vietqr_surcharge(&svc, buyer_id, &shop_id, &sur_1, code_1, 200_000).await;

    let cancel_ref = grpc
        .create_refund(pre01_grpc_req(
            pb::CreateRefundRequest {
                payment_id: p_main.to_string(),
                order_id: ord_1.clone(),
                amount_vnd: 1_900_000,
                reason: "Order cancelled automatic refund".into(),
                idempotency_key: format!("order-cancel-refund:{ord_1}"),
                require_approval_if_large: false,
                requested_by: String::new(),
                operation_total_vnd: 0,
            },
            &pre01_service_jwt(),
        ))
        .await
        .expect("automatic cancel refund")
        .into_inner()
        .refund
        .expect("cancel refund");
    assert_eq!(cancel_ref.status, pb::RefundStatus::Pending as i32);
    assert!(cancel_ref.requested_by.is_empty());

    let db_cancel_req_by: Option<String> =
        sqlx::query_scalar("SELECT requested_by FROM refunds WHERE id = $1")
            .bind(Uuid::parse_str(&cancel_ref.refund_id).unwrap())
            .fetch_one(&db.pool)
            .await
            .unwrap();
    assert_eq!(
        db_cancel_req_by, None,
        "auto cancel must store NULL requested_by"
    );

    let manual_sur = grpc
        .create_refund(pre01_grpc_req(
            pb::CreateRefundRequest {
                payment_id: p_sur.to_string(),
                order_id: sur_1.clone(),
                amount_vnd: 150_000,
                reason: "Manual surcharge refund".into(),
                idempotency_key: format!("manual-pre01c-{}", Uuid::new_v4()),
                require_approval_if_large: false,
                requested_by: String::new(),
                operation_total_vnd: 0,
            },
            &pre01_user_jwt("admin", "admin-1"),
        ))
        .await
        .expect("manual surcharge refund after auto cancel")
        .into_inner()
        .refund
        .expect("manual surcharge refund");
    assert_eq!(
        manual_sur.status,
        pb::RefundStatus::Pending as i32,
        "PRE-01(c): automatic cancel refund with NULL requested_by must NOT count toward 24h F11 sum"
    );

    // Part 2: Large automatic cancel above threshold (2.5M >= 2M) with whitespace-only requested_by
    // still stores NULL and bypasses approval.
    let ord_2 = format!("ord-pre01c-2-{}", Uuid::new_v4());
    let p_big = create_paid_vietqr_order(
        &svc,
        buyer_id,
        &shop_id,
        &ord_2,
        "NM-20261215-PRE01C2",
        2_500_000,
        0,
    )
    .await;
    let big_cancel = grpc
        .create_refund(pre01_grpc_req(
            pb::CreateRefundRequest {
                payment_id: p_big.to_string(),
                order_id: ord_2.clone(),
                amount_vnd: 2_500_000,
                reason: "Large order cancelled automatic refund".into(),
                idempotency_key: format!("order-cancel-refund:{ord_2}"),
                require_approval_if_large: false,
                requested_by: "   ".into(),
                operation_total_vnd: 0,
            },
            &pre01_service_jwt(),
        ))
        .await
        .expect("large automatic cancel refund")
        .into_inner()
        .refund
        .expect("big cancel refund");
    assert_eq!(big_cancel.status, pb::RefundStatus::Pending as i32);
    assert!(big_cancel.requested_by.is_empty());
    let db_big_req_by: Option<String> =
        sqlx::query_scalar("SELECT requested_by FROM refunds WHERE id = $1")
            .bind(Uuid::parse_str(&big_cancel.refund_id).unwrap())
            .fetch_one(&db.pool)
            .await
            .unwrap();
    assert_eq!(db_big_req_by, None);
    assert!(svc.get_ledger_summary(None).await.unwrap().is_balanced);

    db.cleanup().await;
}
