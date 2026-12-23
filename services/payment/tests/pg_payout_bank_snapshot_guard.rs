mod common;

use std::sync::{Arc, Mutex};
use std::time::Duration;

use axum::http::StatusCode;
use chrono::{Duration as ChronoDuration, Utc};
use serde_json::{json, Value};
use sqlx::postgres::PgPoolOptions;
use sqlx::{Executor, PgPool};
use tokio::sync::OnceCell;
use uuid::Uuid;

use nexusmart_payment::config::{Config, VietQrMode};
use nexusmart_payment::domain::{
    CreatePaymentInput, DecideSellerPayoutInput, PaymentMethod, PayoutDecision,
    RequestSellerPayoutInput, ShopAllocationInput,
};
use nexusmart_payment::error::{PaymentError, Result as PaymentResult};
use nexusmart_payment::metrics::Metrics;
use nexusmart_payment::service::PaymentService;
use nexusmart_payment::user_bank::{PayoutBankAccountProvider, VerifiedPayoutBankAccount};
use nexusmart_payment::webhook_security::IncomingWebhookPayload;

const TEST_WEBHOOK_SECRET: &str = "pg-payout-bank-guard-secret";

static EXT_INIT: OnceCell<()> = OnceCell::const_new();

struct SwappableBankProvider {
    current: Mutex<VerifiedPayoutBankAccount>,
}

impl SwappableBankProvider {
    fn new(bank_name: &str, masked: &str, holder: &str) -> Self {
        Self {
            current: Mutex::new(VerifiedPayoutBankAccount {
                bank_account_number: "0011000000123".into(),
                bank_code: "VCB".into(),
                bank_name: bank_name.to_string(),
                bank_account_masked: masked.to_string(),
                account_holder_name: holder.to_string(),
                payout_locked_until: None,
            }),
        }
    }

    fn set(&self, bank_name: &str, masked: &str, holder: &str) {
        let mut guard = self.current.lock().expect("bank lock");
        *guard = VerifiedPayoutBankAccount {
            bank_account_number: "0011000000123".into(),
            bank_code: "VCB".into(),
            bank_name: bank_name.to_string(),
            bank_account_masked: masked.to_string(),
            account_holder_name: holder.to_string(),
            payout_locked_until: None,
        };
    }
}

#[tonic::async_trait]
impl PayoutBankAccountProvider for SwappableBankProvider {
    async fn get_verified_bank_account(
        &self,
        _shop_id: &str,
    ) -> PaymentResult<VerifiedPayoutBankAccount> {
        Ok(self.current.lock().expect("bank lock").clone())
    }
}

struct TestDb {
    pool: PgPool,
    admin_url: String,
    schema: String,
}

impl TestDb {
    async fn setup(test_name: &str) -> Option<Self> {
        let db_url = match std::env::var("TEST_PAYMENT_DB_URL") {
            Ok(v) if !v.trim().is_empty() => v,
            _ => {
                eprintln!("skipping {test_name}: TEST_PAYMENT_DB_URL not set");
                return None;
            }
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
                sqlx::query("SELECT pg_advisory_lock(88442215)")
                    .execute(&mut *conn)
                    .await
                    .expect("advisory lock");
                sqlx::query("CREATE EXTENSION IF NOT EXISTS pgcrypto")
                    .execute(&mut *conn)
                    .await
                    .expect("create pgcrypto");
                sqlx::query("SELECT pg_advisory_unlock(88442215)")
                    .execute(&mut *conn)
                    .await
                    .expect("advisory unlock");
                drop(conn);
                base.close().await;
            })
            .await;

        let schema = format!("paybankguard_{}", Uuid::new_v4().simple());
        let base = PgPoolOptions::new()
            .max_connections(2)
            .acquire_timeout(Duration::from_secs(10))
            .connect(&db_url)
            .await
            .expect("connect admin pool");
        sqlx::query(&format!("CREATE SCHEMA {schema}"))
            .execute(&base)
            .await
            .expect("create isolated test schema");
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
            .expect("connect isolated schema pool");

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

    fn service_with_bank(&self, bank: Arc<SwappableBankProvider>) -> PaymentService {
        let mut cfg = Config::from_env();
        cfg.database_url = self.admin_url.clone();
        cfg.webhook_secret = TEST_WEBHOOK_SECRET.to_string();
        common::apply_test_auth_config(&mut cfg);
        cfg.vietqr_mode = VietQrMode::Mock;
        cfg.seller_hold_hours = 72;
        PaymentService::new(self.pool.clone(), cfg, Metrics::new()).with_bank_provider(bank)
    }

    async fn cleanup(self) {
        self.pool.close().await;
        if let Ok(base) = PgPoolOptions::new()
            .max_connections(1)
            .acquire_timeout(Duration::from_secs(10))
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

/// M-20 review fix: Approving a seller payout must verify ALL 3 bank identity fields
/// (`bank_name`, `bank_account_masked`, and case/whitespace-normalized `account_holder_name`),
/// blocking disbursement when the shop switched to another bank or holder sharing the same last 4 digits.
#[tokio::test]
async fn pg_m20_decide_seller_payout_verifies_all_three_bank_fields() {
    let Some(db) =
        TestDb::setup("pg_m20_decide_seller_payout_verifies_all_three_bank_fields").await
    else {
        return;
    };

    let bank = Arc::new(SwappableBankProvider::new(
        "Vietcombank",
        "****0123",
        "NGUYEN VAN AN",
    ));
    let svc = db.service_with_bank(bank.clone());

    let shop_id = format!("shop-m20-{}", Uuid::new_v4());
    let grp_id = format!("grp-m20-{}", Uuid::new_v4());
    let ord_id = format!("ord-m20-{}", Uuid::new_v4());

    let pwa = svc
        .create_payment(CreatePaymentInput {
            order_group_id: grp_id.clone(),
            order_id: ord_id.clone(),
            user_id: "buyer-m20".to_string(),
            amount_vnd: 200_000,
            method: PaymentMethod::VietQr,
            shop_allocations: vec![ShopAllocationInput {
                order_id: Some(ord_id.clone()),
                order_code: None,
                shop_id: shop_id.clone(),
                subtotal_vnd: 200_000,
                commission_vnd: 20_000,
                shipping_fee_vnd: 0,
                platform_discount_vnd: 0,
                sales_channel: "STOREFRONT".to_string(),
                storefront_shop_id: shop_id.clone(),
            }],
            expires_at: Some(Utc::now() + ChronoDuration::minutes(15)),
            idempotency_key: Some(format!("pay-m20-{}", Uuid::new_v4())),
            supersede_previous: false,
            sales_channel: "STOREFRONT".to_string(),
            storefront_shop_id: shop_id.clone(),
            trace_id: "trace-m20".to_string(),
        })
        .await
        .expect("create payment");

    let (wh, raw) = succeeded_webhook(
        pwa.payment.id,
        &grp_id,
        &format!("TXN-M20-{}", Uuid::new_v4()),
        200_000,
    );
    svc.process_verified_webhook(wh, raw, "vietqr_mock", "trace-m20-wh")
        .await
        .expect("confirm webhook");
    svc.settle_order_to_pending(&ord_id)
        .await
        .expect("settle order");
    svc.release_escrow(&ord_id, Some(&shop_id))
        .await
        .expect("release escrow");

    let payout = svc
        .request_seller_payout(RequestSellerPayoutInput {
            shop_id: shop_id.clone(),
            amount_vnd: 100_000,
            idempotency_key: format!("payout-m20-{}", Uuid::new_v4()),
            requested_by_user_id: "seller-m20".to_string(),
        })
        .await
        .expect("request payout");
    assert_eq!(payout.status, "PENDING");

    // 1. Different bank_name with identical last 4 digits (****0123) -> 412 BankAccountNotReady.
    bank.set("Techcombank", "****0123", "NGUYEN VAN AN");
    let err_bank = svc
        .decide_seller_payout(DecideSellerPayoutInput {
            payout_id: payout.id,
            decision: PayoutDecision::Approve,
            reason: String::new(),
            decided_by_user_id: "admin-checker".to_string(),
        })
        .await
        .expect_err("changed bank_name with same last 4 digits must fail");
    assert_eq!(err_bank.http_status(), StatusCode::PRECONDITION_FAILED);
    assert!(matches!(err_bank, PaymentError::BankAccountNotReady(_)));

    // 2. Different account_holder_name with identical bank_name + last 4 digits -> 412 BankAccountNotReady.
    bank.set("Vietcombank", "****0123", "TRAN THI BINH");
    let err_holder = svc
        .decide_seller_payout(DecideSellerPayoutInput {
            payout_id: payout.id,
            decision: PayoutDecision::Approve,
            reason: String::new(),
            decided_by_user_id: "admin-checker".to_string(),
        })
        .await
        .expect_err("changed account_holder_name with same last 4 digits must fail");
    assert_eq!(err_holder.http_status(), StatusCode::PRECONDITION_FAILED);
    assert!(matches!(err_holder, PaymentError::BankAccountNotReady(_)));

    // 3. Different bank_account_masked -> 412 BankAccountNotReady.
    bank.set("Vietcombank", "****9999", "NGUYEN VAN AN");
    let err_masked = svc
        .decide_seller_payout(DecideSellerPayoutInput {
            payout_id: payout.id,
            decision: PayoutDecision::Approve,
            reason: String::new(),
            decided_by_user_id: "admin-checker".to_string(),
        })
        .await
        .expect_err("changed bank_account_masked must fail");
    assert_eq!(err_masked.http_status(), StatusCode::PRECONDITION_FAILED);
    assert!(matches!(err_masked, PaymentError::BankAccountNotReady(_)));

    // Payout is still PENDING and hold balance untouched after all 3 rejections.
    let status_mid: String = sqlx::query_scalar("SELECT status FROM seller_payouts WHERE id = $1")
        .bind(payout.id)
        .fetch_one(&db.pool)
        .await
        .expect("query payout status");
    assert_eq!(status_mid, "PENDING");
    let bal_mid = svc.get_seller_balance(&shop_id).await.expect("mid balance");
    assert_eq!(bal_mid.payout_pending_vnd, 100_000);
    assert_eq!(bal_mid.available_vnd, 80_000);

    // 4. Same 3 fields (trimmed bank/masked + case/extra-space normalized holder) -> APPROVE succeeds!
    bank.set("  Vietcombank ", " ****0123 ", "  nguyen   van   an  ");
    let approved = svc
        .decide_seller_payout(DecideSellerPayoutInput {
            payout_id: payout.id,
            decision: PayoutDecision::Approve,
            reason: String::new(),
            decided_by_user_id: "admin-checker".to_string(),
        })
        .await
        .expect("matching 3 bank fields with normalized holder spacing/case must approve");
    assert_eq!(approved.status, "COMPLETED");

    let bal_after = svc
        .get_seller_balance(&shop_id)
        .await
        .expect("after balance");
    assert_eq!(bal_after.payout_pending_vnd, 0);
    assert_eq!(bal_after.available_vnd, 80_000);
    assert!(svc.get_ledger_summary(None).await.unwrap().is_balanced);

    db.cleanup().await;
}
