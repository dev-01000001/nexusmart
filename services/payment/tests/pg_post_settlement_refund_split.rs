mod common;

use std::collections::BTreeMap;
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
    CreatePaymentInput, CreateRefundInput, DecideRefundApprovalInput, PaymentMethod,
    RequestSellerPayoutInput, SettleRefundInput, ShopAllocationInput,
};
use nexusmart_payment::error::PaymentError;
use nexusmart_payment::ledger::{
    account_seller_available, account_seller_pending, ACCOUNT_ESCROW_LIABILITY,
    ACCOUNT_GATEWAY_CLEARING, ACCOUNT_PLATFORM_FEE_REVENUE, ACCOUNT_REFUND_PAYABLE,
    ACCOUNT_SHIPPING_FEE_PAYABLE,
};
use nexusmart_payment::metrics::Metrics;
use nexusmart_payment::service::PaymentService;
use nexusmart_payment::webhook_security::IncomingWebhookPayload;

const TEST_WEBHOOK_SECRET: &str = "pg-post-settle-split-secret";

static EXT_INIT: OnceCell<()> = OnceCell::const_new();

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
                sqlx::query("SELECT pg_advisory_lock(88442212)")
                    .execute(&mut *conn)
                    .await
                    .expect("advisory lock");
                sqlx::query("CREATE EXTENSION IF NOT EXISTS pgcrypto")
                    .execute(&mut *conn)
                    .await
                    .expect("create pgcrypto");
                sqlx::query("SELECT pg_advisory_unlock(88442212)")
                    .execute(&mut *conn)
                    .await
                    .expect("advisory unlock");
                drop(conn);
                base.close().await;
            })
            .await;

        let schema = format!("paypostsplit_{}", Uuid::new_v4().simple());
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

    fn service(&self, large_refund_approval_vnd: i64) -> PaymentService {
        let mut cfg = Config::from_env();
        cfg.database_url = self.admin_url.clone();
        cfg.webhook_secret = TEST_WEBHOOK_SECRET.to_string();
        common::apply_test_auth_config(&mut cfg);
        cfg.vietqr_mode = VietQrMode::Mock;
        cfg.seller_hold_hours = 72;
        cfg.large_refund_approval_vnd = large_refund_approval_vnd;
        PaymentService::new(self.pool.clone(), cfg, Metrics::new()).with_bank_provider(
            std::sync::Arc::new(
                nexusmart_payment::user_bank::StaticPayoutBankProvider::ready(
                    "Vietcombank",
                    "****5566",
                    "NGUYEN VAN SELLER",
                ),
            ),
        )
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

async fn setup_settled_vietqr_order(
    svc: &PaymentService,
    shop_id: &str,
    subtotal_vnd: i64,
    commission_vnd: i64,
    shipping_fee_vnd: i64,
) -> (Uuid, String) {
    let grp_id = format!("grp-post-split-{}", Uuid::new_v4());
    let ord_id = format!("ord-post-split-{}", Uuid::new_v4());
    let buyer_id = format!("buyer-post-split-{}", Uuid::new_v4());
    let amount_vnd = subtotal_vnd + shipping_fee_vnd;

    let pwa = svc
        .create_payment(CreatePaymentInput {
            order_group_id: grp_id.clone(),
            order_id: ord_id.clone(),
            user_id: buyer_id,
            amount_vnd,
            method: PaymentMethod::VietQr,
            shop_allocations: vec![ShopAllocationInput {
                order_id: Some(ord_id.clone()),
                order_code: Some("NM-20261208-POSTSPLIT".to_string()),
                shop_id: shop_id.to_string(),
                subtotal_vnd,
                commission_vnd,
                shipping_fee_vnd,
                platform_discount_vnd: 0,
                sales_channel: "STOREFRONT".to_string(),
                storefront_shop_id: shop_id.to_string(),
            }],
            expires_at: Some(Utc::now() + ChronoDuration::minutes(15)),
            idempotency_key: Some(format!("pay-init-{}", Uuid::new_v4())),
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
        &format!("TXN-POST-SPLIT-{}", Uuid::new_v4()),
        amount_vnd,
    );
    svc.process_verified_webhook(wh, raw, "vietqr_mock", "trace-confirm")
        .await
        .expect("confirm VietQR webhook");

    let settled = svc
        .settle_order_to_pending(&ord_id)
        .await
        .expect("settle order to pending_release");
    assert_eq!(settled, 1, "expected exactly 1 settled shop allocation");

    (pwa.payment.id, ord_id)
}

async fn fetch_tx_entries_by_idem_key(
    pool: &PgPool,
    idempotency_key: &str,
) -> BTreeMap<String, (i64, i64)> {
    let rows: Vec<(String, i64, i64)> = sqlx::query_as(
        r#"
        SELECT le.account_id, le.debit_vnd, le.credit_vnd
        FROM ledger_transactions lt
        JOIN ledger_entries le ON le.transaction_id = lt.id
        WHERE lt.idempotency_key = $1
        ORDER BY le.account_id ASC
        "#,
    )
    .bind(idempotency_key)
    .fetch_all(pool)
    .await
    .expect("fetch ledger entries by idempotency_key");

    let mut map = BTreeMap::new();
    for (acc, debit, credit) in rows {
        let entry = map.entry(acc).or_insert((0_i64, 0_i64));
        entry.0 += debit;
        entry.1 += credit;
    }
    map
}

async fn account_net_balance(pool: &PgPool, account_id: &str) -> i64 {
    let account_type: Option<String> =
        sqlx::query_scalar("SELECT account_type FROM ledger_accounts WHERE id = $1")
            .bind(account_id)
            .fetch_optional(pool)
            .await
            .expect("query ledger_accounts type");

    let (debits, credits): (i64, i64) = sqlx::query_as(
        r#"
        SELECT COALESCE(SUM(debit_vnd), 0)::BIGINT, COALESCE(SUM(credit_vnd), 0)::BIGINT
        FROM ledger_entries
        WHERE account_id = $1
        "#,
    )
    .bind(account_id)
    .fetch_one(pool)
    .await
    .expect("sum ledger entries for account");

    match account_type.as_deref() {
        Some("ASSET" | "EXPENSE") => debits - credits,
        _ => credits - debits,
    }
}

/// P1 (H-08): Post-settlement refund larger than seller's remaining balance MUST enforce 409
/// `InsufficientBalance` at the ledger-posting guard (both direct `create_refund` below threshold
/// and Maker-Checker `decide_refund_approval` above threshold, while `settle_refund` rejects
/// unapproved `pending_approval` with 409) and NEVER drive `seller_pending`/`seller_available`
/// negative.
#[tokio::test]
async fn pg_post_settlement_refund_insufficient_seller_balance_enforces_409_across_lifecycle() {
    let Some(db) = TestDb::setup(
        "pg_post_settlement_refund_insufficient_seller_balance_enforces_409_across_lifecycle",
    )
    .await
    else {
        return;
    };

    // Approval threshold = 100,000 VND so we exercise both direct create_refund (< 100k)
    // and Maker-Checker create -> approve -> settle (>= 100k).
    let svc = db.service(100_000);
    let shop_id = format!("shop-insuff-{}", Uuid::new_v4());

    // R = 200k, C = 20k, Ship = 30k -> P = 230k, seller_net = 180k.
    let (payment_id, ord_id) =
        setup_settled_vietqr_order(&svc, &shop_id, 200_000, 20_000, 30_000).await;

    // Move seller_net (180k) to seller_available and lock 100k in a payout hold -> 80k left.
    let released = svc
        .release_escrow(&ord_id, Some(&shop_id))
        .await
        .expect("release escrow to seller_available");
    assert_eq!(released.released_amount_vnd, 180_000);

    svc.request_seller_payout(RequestSellerPayoutInput {
        shop_id: shop_id.clone(),
        amount_vnd: 100_000,
        idempotency_key: format!("payout-hold-{}", Uuid::new_v4()),
        requested_by_user_id: "seller-user-1".to_string(),
    })
    .await
    .expect("hold 100k seller payout");

    let bal_before = svc.get_seller_balance(&shop_id).await.expect("balance");
    assert_eq!(bal_before.pending_vnd, 0);
    assert_eq!(bal_before.available_vnd, 80_000);
    assert_eq!(bal_before.payout_pending_vnd, 100_000);

    // 1. Direct below-threshold post-settlement refund (90k < 100k threshold):
    //    seller portion is 90k > available 80k -> MUST reject with 409 InsufficientBalance.
    let direct_err = svc
        .create_refund(CreateRefundInput {
            payment_id: Some(payment_id),
            order_id: ord_id.clone(),
            amount_vnd: 90_000,
            reason: "direct post-settle exceeds seller available".to_string(),
            idempotency_key: format!("rf-direct-over-{}", Uuid::new_v4()),
            trace_id: "trace-direct-over".to_string(),
            require_approval_if_large: true,
            requested_by: Some("admin-maker".to_string()),
            created_by_service: false,
        })
        .await
        .expect_err("direct refund exceeding seller available must fail");
    assert_eq!(direct_err.http_status(), StatusCode::CONFLICT);
    assert!(
        matches!(
            direct_err,
            PaymentError::InsufficientBalance {
                available_vnd: 80_000,
                requested_vnd: 90_000
            }
        ),
        "unexpected error for direct refund: {direct_err:?}"
    );

    // 2. Above-threshold Maker-Checker refund (190k >= 100k threshold; seller portion = 180k,
    //    commission portion = 10k):
    //    - create_refund queues `pending_approval` with 0 ledger postings (balance stays 80k)
    //    - settle_refund rejects `pending_approval` with 409 Conflict
    //    - decide_refund_approval(approve=true) enforces the seller balance guard -> 409 InsufficientBalance
    let queued = svc
        .create_refund(CreateRefundInput {
            payment_id: Some(payment_id),
            order_id: ord_id.clone(),
            amount_vnd: 190_000,
            reason: "large post-settle refund exceeding seller balance".to_string(),
            idempotency_key: format!("rf-large-over-{}", Uuid::new_v4()),
            trace_id: "trace-large-over".to_string(),
            require_approval_if_large: true,
            requested_by: Some("admin-maker".to_string()),
            created_by_service: false,
        })
        .await
        .expect("large refund queues in pending_approval");
    assert_eq!(queued.refund.status, "pending_approval");

    let settle_unapproved_err = svc
        .settle_refund(SettleRefundInput {
            refund_id: queued.refund.id,
            provider_refund_id: format!("BANK-UNAPPROVED-{}", Uuid::new_v4()),
            note: "attempt settle while pending_approval".to_string(),
            idempotency_key: format!("settle-unapproved-{}", Uuid::new_v4()),
            trace_id: "trace-settle-unapproved".to_string(),
        })
        .await
        .expect_err("cannot settle unapproved pending_approval refund");
    assert_eq!(settle_unapproved_err.http_status(), StatusCode::CONFLICT);

    let approve_err = svc
        .decide_refund_approval(DecideRefundApprovalInput {
            refund_id: queued.refund.id,
            approve: true,
            note: "checker attempts approve despite insufficient seller balance".to_string(),
            checker_user_id: "admin-checker".to_string(),
            trace_id: "trace-approve-over".to_string(),
        })
        .await
        .expect_err("approving refund when seller balance < seller_clawback must fail");
    assert_eq!(approve_err.http_status(), StatusCode::CONFLICT);
    assert!(
        matches!(
            approve_err,
            PaymentError::InsufficientBalance {
                available_vnd: 80_000,
                requested_vnd: 180_000
            }
        ),
        "unexpected error for checker approve: {approve_err:?}"
    );

    // Refund remains pending_approval; seller balances remain untouched and non-negative; ledger balanced.
    let persisted_status: String = sqlx::query_scalar("SELECT status FROM refunds WHERE id = $1")
        .bind(queued.refund.id)
        .fetch_one(&db.pool)
        .await
        .expect("query refund status");
    assert_eq!(persisted_status, "pending_approval");

    let bal_after = svc
        .get_seller_balance(&shop_id)
        .await
        .expect("balance after");
    assert_eq!(bal_after.pending_vnd, 0);
    assert_eq!(bal_after.available_vnd, 80_000);
    assert!(bal_after.pending_vnd >= 0 && bal_after.available_vnd >= 0);

    let summary = svc.get_ledger_summary(None).await.expect("ledger summary");
    assert!(summary.is_balanced);
    assert_eq!(summary.total_debits_vnd, summary.total_credits_vnd);
    assert_eq!(
        account_net_balance(&db.pool, ACCOUNT_REFUND_PAYABLE).await,
        0
    );

    db.cleanup().await;
}

/// P1 (H-08): Valid sequential post-settlement refunds spanning seller_pending -> platform_fee_revenue
/// -> shipping_fee_payable through full create -> approve -> settle lifecycle. Asserts every
/// individual ledger entry balances and all accounts zero out cleanly after full refund.
#[tokio::test]
async fn pg_post_settlement_refund_split_valid_lifecycle_balances_every_entry() {
    let Some(db) =
        TestDb::setup("pg_post_settlement_refund_split_valid_lifecycle_balances_every_entry").await
    else {
        return;
    };

    // Approval threshold = 100,000 VND:
    //   - Refund #1 = 50,000 (direct pending -> settle)
    //   - Refund #2 = 145,000 (pending_approval -> checker approve -> settle; splits 130k seller + 15k commission)
    //   - Refund #3 = 35,000 (rolling 24h >= 100k -> pending_approval -> checker approve -> settle;
    //                         splits 0 seller + 5k commission + 30k shipping)
    let svc = db.service(100_000);
    let shop_id = format!("shop-split-ok-{}", Uuid::new_v4());
    let seller_pending_acc = account_seller_pending(&shop_id);
    let seller_avail_acc = account_seller_available(&shop_id);

    // R = 200k, C = 20k, Ship = 30k -> P = 230k, seller_net = 180k.
    let (payment_id, ord_id) =
        setup_settled_vietqr_order(&svc, &shop_id, 200_000, 20_000, 30_000).await;

    assert_eq!(
        account_net_balance(&db.pool, &seller_pending_acc).await,
        180_000
    );
    assert_eq!(
        account_net_balance(&db.pool, ACCOUNT_PLATFORM_FEE_REVENUE).await,
        20_000
    );
    assert_eq!(
        account_net_balance(&db.pool, ACCOUNT_SHIPPING_FEE_PAYABLE).await,
        30_000
    );
    assert_eq!(
        account_net_balance(&db.pool, ACCOUNT_ESCROW_LIABILITY).await,
        0
    );

    // --- Refund #1: 50,000 VND (within seller_net) ---
    let rf1 = svc
        .create_refund(CreateRefundInput {
            payment_id: Some(payment_id),
            order_id: ord_id.clone(),
            amount_vnd: 50_000,
            reason: "partial post-settlement #1".to_string(),
            idempotency_key: format!("rf1-{}", Uuid::new_v4()),
            trace_id: "trace-rf1".to_string(),
            require_approval_if_large: true,
            requested_by: Some("admin-maker".to_string()),
            created_by_service: false,
        })
        .await
        .expect("create refund #1");
    assert_eq!(rf1.refund.status, "pending");

    let entries1 =
        fetch_tx_entries_by_idem_key(&db.pool, &format!("refund-accrual:{}", rf1.refund.id)).await;
    assert_eq!(entries1.len(), 2);
    assert_eq!(entries1.get(&seller_pending_acc), Some(&(50_000, 0)));
    assert_eq!(entries1.get(ACCOUNT_REFUND_PAYABLE), Some(&(0, 50_000)));
    assert!(!entries1.contains_key(ACCOUNT_ESCROW_LIABILITY));

    let settled1 = svc
        .settle_refund(SettleRefundInput {
            refund_id: rf1.refund.id,
            provider_refund_id: format!("BANK-RF1-{}", Uuid::new_v4()),
            note: "manual transfer rf1".to_string(),
            idempotency_key: format!("settle-rf1-{}", Uuid::new_v4()),
            trace_id: "trace-settle-rf1".to_string(),
        })
        .await
        .expect("settle refund #1");
    assert_eq!(settled1.refund.status, "completed");

    // --- Refund #2: 145,000 VND (130k remaining seller_net + 15k platform_fee_revenue) ---
    let rf2_queued = svc
        .create_refund(CreateRefundInput {
            payment_id: Some(payment_id),
            order_id: ord_id.clone(),
            amount_vnd: 145_000,
            reason: "post-settlement #2 crosses into platform fee".to_string(),
            idempotency_key: format!("rf2-{}", Uuid::new_v4()),
            trace_id: "trace-rf2".to_string(),
            require_approval_if_large: true,
            requested_by: Some("admin-maker".to_string()),
            created_by_service: false,
        })
        .await
        .expect("queue refund #2");
    assert_eq!(rf2_queued.refund.status, "pending_approval");

    let rf2_approved = svc
        .decide_refund_approval(DecideRefundApprovalInput {
            refund_id: rf2_queued.refund.id,
            approve: true,
            note: "approved rf2".to_string(),
            checker_user_id: "admin-checker".to_string(),
            trace_id: "trace-rf2-approve".to_string(),
        })
        .await
        .expect("approve refund #2");
    assert_eq!(rf2_approved.status, "pending");

    let entries2 =
        fetch_tx_entries_by_idem_key(&db.pool, &format!("refund-accrual:{}", rf2_approved.id))
            .await;
    assert_eq!(entries2.len(), 3);
    assert_eq!(entries2.get(&seller_pending_acc), Some(&(130_000, 0)));
    assert_eq!(
        entries2.get(ACCOUNT_PLATFORM_FEE_REVENUE),
        Some(&(15_000, 0))
    );
    assert_eq!(entries2.get(ACCOUNT_REFUND_PAYABLE), Some(&(0, 145_000)));
    assert!(!entries2.contains_key(ACCOUNT_ESCROW_LIABILITY));
    assert!(!entries2.contains_key(ACCOUNT_SHIPPING_FEE_PAYABLE));

    let settled2 = svc
        .settle_refund(SettleRefundInput {
            refund_id: rf2_approved.id,
            provider_refund_id: format!("BANK-RF2-{}", Uuid::new_v4()),
            note: "manual transfer rf2".to_string(),
            idempotency_key: format!("settle-rf2-{}", Uuid::new_v4()),
            trace_id: "trace-settle-rf2".to_string(),
        })
        .await
        .expect("settle refund #2");
    assert_eq!(settled2.refund.status, "completed");

    let settle_entries2 =
        fetch_tx_entries_by_idem_key(&db.pool, &format!("refund-settle:{}", rf2_approved.id)).await;
    assert_eq!(settle_entries2.len(), 2);
    assert_eq!(
        settle_entries2.get(ACCOUNT_REFUND_PAYABLE),
        Some(&(145_000, 0))
    );
    assert_eq!(
        settle_entries2.get(ACCOUNT_GATEWAY_CLEARING),
        Some(&(0, 145_000))
    );

    // --- Refund #3: 35,000 VND (0 seller + 5k remaining commission + 30k shipping) ---
    // Seller balance is already 0, yet refund #3 succeeds because seller_clawback == 0!
    let bal_mid = svc.get_seller_balance(&shop_id).await.expect("mid balance");
    assert_eq!(bal_mid.pending_vnd, 0);
    assert_eq!(bal_mid.available_vnd, 0);

    let rf3_queued = svc
        .create_refund(CreateRefundInput {
            payment_id: Some(payment_id),
            order_id: ord_id.clone(),
            amount_vnd: 35_000,
            reason: "final post-settlement #3 reverses remaining C + Ship".to_string(),
            idempotency_key: format!("rf3-{}", Uuid::new_v4()),
            trace_id: "trace-rf3".to_string(),
            require_approval_if_large: true,
            requested_by: Some("admin-maker".to_string()),
            created_by_service: false,
        })
        .await
        .expect("queue refund #3");
    assert_eq!(rf3_queued.refund.status, "pending_approval");

    let rf3_approved = svc
        .decide_refund_approval(DecideRefundApprovalInput {
            refund_id: rf3_queued.refund.id,
            approve: true,
            note: "approved rf3".to_string(),
            checker_user_id: "admin-checker".to_string(),
            trace_id: "trace-rf3-approve".to_string(),
        })
        .await
        .expect("approve refund #3");
    assert_eq!(rf3_approved.status, "pending");

    let entries3 =
        fetch_tx_entries_by_idem_key(&db.pool, &format!("refund-accrual:{}", rf3_approved.id))
            .await;
    assert_eq!(entries3.len(), 3);
    assert_eq!(
        entries3.get(ACCOUNT_PLATFORM_FEE_REVENUE),
        Some(&(5_000, 0))
    );
    assert_eq!(
        entries3.get(ACCOUNT_SHIPPING_FEE_PAYABLE),
        Some(&(30_000, 0))
    );
    assert_eq!(entries3.get(ACCOUNT_REFUND_PAYABLE), Some(&(0, 35_000)));
    assert!(!entries3.contains_key(&seller_pending_acc));
    assert!(!entries3.contains_key(&seller_avail_acc));

    let settled3 = svc
        .settle_refund(SettleRefundInput {
            refund_id: rf3_approved.id,
            provider_refund_id: format!("BANK-RF3-{}", Uuid::new_v4()),
            note: "manual transfer rf3".to_string(),
            idempotency_key: format!("settle-rf3-{}", Uuid::new_v4()),
            trace_id: "trace-settle-rf3".to_string(),
        })
        .await
        .expect("settle refund #3");
    assert_eq!(settled3.refund.status, "completed");

    // Attempting 1 VND beyond total buyer paid P = 230,000 MUST reject with 409.
    let over_paid_err = svc
        .create_refund(CreateRefundInput {
            payment_id: Some(payment_id),
            order_id: ord_id.clone(),
            amount_vnd: 1,
            reason: "exceeds total paid".to_string(),
            idempotency_key: format!("rf4-over-paid-{}", Uuid::new_v4()),
            trace_id: "trace-rf4-over".to_string(),
            require_approval_if_large: false,
            requested_by: None,
            created_by_service: false,
        })
        .await
        .expect_err("refund beyond total buyer paid must fail");
    assert_eq!(over_paid_err.http_status(), StatusCode::CONFLICT);

    // Every ledger account returns to exact 0 and global ledger is balanced.
    assert_eq!(account_net_balance(&db.pool, &seller_pending_acc).await, 0);
    assert_eq!(account_net_balance(&db.pool, &seller_avail_acc).await, 0);
    assert_eq!(
        account_net_balance(&db.pool, ACCOUNT_PLATFORM_FEE_REVENUE).await,
        0
    );
    assert_eq!(
        account_net_balance(&db.pool, ACCOUNT_SHIPPING_FEE_PAYABLE).await,
        0
    );
    assert_eq!(
        account_net_balance(&db.pool, ACCOUNT_ESCROW_LIABILITY).await,
        0
    );
    assert_eq!(
        account_net_balance(&db.pool, ACCOUNT_REFUND_PAYABLE).await,
        0
    );
    assert_eq!(
        account_net_balance(&db.pool, ACCOUNT_GATEWAY_CLEARING).await,
        0
    );

    let summary = svc
        .get_ledger_summary(None)
        .await
        .expect("final ledger summary");
    assert!(summary.is_balanced);
    assert_eq!(summary.total_debits_vnd, summary.total_credits_vnd);

    db.cleanup().await;
}
