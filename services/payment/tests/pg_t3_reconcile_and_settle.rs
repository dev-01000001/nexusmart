mod common;

use std::time::{Duration, Instant};

use base64::engine::general_purpose::STANDARD;
use base64::Engine;
use chrono::{Duration as ChronoDuration, Utc};
use serde_json::json;
use sqlx::postgres::PgPoolOptions;
use sqlx::{Executor, PgPool};
use tokio::sync::OnceCell;
use uuid::Uuid;

use nexusmart_payment::config::{AppEnv, Config, VietQrMode, ZaloPayConfig};
use nexusmart_payment::domain::{
    vn_day_utc_bounds, vn_today, CreatePaymentInput, CreateRefundInput, PaymentMethod,
    SalesChannel, SettleRefundInput, ShopAllocationInput, SubmitRefundBankAccountInput,
};
use nexusmart_payment::error::PaymentError;
use nexusmart_payment::ledger::{ACCOUNT_ESCROW_LIABILITY, ACCOUNT_GATEWAY_CLEARING};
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
                sqlx::query("SELECT pg_advisory_lock(88442399)")
                    .execute(&mut *conn)
                    .await
                    .expect("advisory lock");
                sqlx::query("CREATE EXTENSION IF NOT EXISTS pgcrypto")
                    .execute(&mut *conn)
                    .await
                    .expect("create pgcrypto");
                sqlx::query("SELECT pg_advisory_unlock(88442399)")
                    .execute(&mut *conn)
                    .await
                    .expect("advisory unlock");
                drop(conn);
                base.close().await;
            })
            .await;

        let schema = format!("payt3_{}", Uuid::new_v4().simple());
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
        cfg.webhook_secret = "pg-t3-payment-webhook-secret".to_string();
        cfg.payment_credentials_key = STANDARD.encode([0x77; 32]);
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
            "NM-20261212-{}",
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

#[tokio::test]
async fn pg_l02_online_reconciliation_fast_path_large_batch_and_invariants() {
    let Some(db) = TestDb::setup("pg_l02_online_reconciliation_fast_path").await else {
        return;
    };
    let svc = PaymentService::new(db.pool.clone(), db.base_config(), Metrics::new());

    let run_date = vn_today(Utc::now()) - ChronoDuration::days(1);
    let (start_utc, _end_utc) = vn_day_utc_bounds(run_date);
    let tx_time = start_utc + ChronoDuration::hours(6);
    let tx_time_iso = tx_time.to_rfc3339();

    // Seed 450 already-settled exact-matched VIETQR pairs (400 succeeded + 50 refunded)
    // in a single setup transaction, split across STOREFRONT and MARKETPLACE channels.
    let mut expected_fast_matched_vnd = 0_i64;
    let mut setup_tx = db.pool.begin().await.unwrap();
    for i in 0..450_i32 {
        let status = if i < 400 { "succeeded" } else { "refunded" };
        let is_storefront = i >= 400 || i % 2 == 0;
        let (sales_channel, storefront_shop_id) = if is_storefront {
            ("STOREFRONT", "shop-l02-sf")
        } else {
            ("MARKETPLACE", "")
        };
        let amount_vnd = 100_000_i64 + i64::from(i) * 1_000;
        expected_fast_matched_vnd += amount_vnd;

        let payment_id = Uuid::new_v4();
        let ptx_id = format!("TX-L02-FAST-{i:04}");
        let order_code = format!("NM-L02-FAST-{i:04}");
        let order_id = format!("ord-l02-fast-{i:04}");
        let grp_id = format!("grp-l02-fast-{i:04}");

        sqlx::query(
            r#"
            INSERT INTO payments (
                id, order_group_id, order_id, user_id, method, provider,
                amount_vnd, status, provider_tx_id, provider_order_code,
                paid_at, trace_id, sales_channel, storefront_shop_id,
                created_at, updated_at
            )
            VALUES (
                $1, $2, $3, 'buyer-l02', 'VIETQR', 'mock',
                $4, $5, $6, $7,
                $8, 'tr-l02-seed', $9, $10,
                $8, $8
            )
            "#,
        )
        .bind(payment_id)
        .bind(&grp_id)
        .bind(&order_id)
        .bind(amount_vnd)
        .bind(status)
        .bind(&ptx_id)
        .bind(&order_code)
        .bind(tx_time)
        .bind(sales_channel)
        .bind(storefront_shop_id)
        .execute(&mut *setup_tx)
        .await
        .unwrap();

        let raw_payload = json!({
            "provider": "vietqr_mock",
            "provider_tx_id": ptx_id,
            "order_ref": order_code,
            "amount_vnd": amount_vnd,
            "status": "SUCCEEDED",
            "occurred_at": tx_time_iso,
        });
        sqlx::query(
            r#"
            INSERT INTO webhook_events (
                provider, provider_tx_id, payment_id, order_ref, amount_vnd,
                status, raw_payload, signature_verified, received_at, processed_at
            )
            VALUES (
                'vietqr_mock', $1, $2, $3, $4,
                'processed', $5, TRUE, $6, $6
            )
            "#,
        )
        .bind(&ptx_id)
        .bind(payment_id)
        .bind(&order_code)
        .bind(amount_vnd)
        .bind(raw_payload)
        .bind(tx_time)
        .execute(&mut *setup_tx)
        .await
        .unwrap();
    }

    // Seed 1 missing_provider payment (succeeded locally on run_date, absent from webhook_events).
    sqlx::query(
        r#"
        INSERT INTO payments (
            id, order_group_id, order_id, user_id, method, provider,
            amount_vnd, status, provider_tx_id, provider_order_code,
            paid_at, trace_id, sales_channel, storefront_shop_id,
            created_at, updated_at
        )
        VALUES (
            $1, 'grp-l02-local-only', 'ord-l02-local-only', 'buyer-l02', 'VIETQR', 'mock',
            180000, 'succeeded', 'TX-L02-LOCAL-ONLY', 'NM-L02-LOCAL-ONLY',
            $2, 'tr-l02-seed', 'STOREFRONT', 'shop-l02-sf',
            $2, $2
        )
        "#,
    )
    .bind(Uuid::new_v4())
    .bind(tx_time)
    .execute(&mut *setup_tx)
    .await
    .unwrap();

    // Seed 1 missing_local provider event (present in webhook_events, no local payment).
    sqlx::query(
        r#"
        INSERT INTO webhook_events (
            provider, provider_tx_id, payment_id, order_ref, amount_vnd,
            status, raw_payload, signature_verified, received_at, processed_at
        )
        VALUES (
            'vietqr_mock', 'TX-L02-PROVIDER-ONLY', NULL, 'NM-L02-UNKNOWN', 120000,
            'mismatched', $1, TRUE, $2, $2
        )
        "#,
    )
    .bind(json!({
        "provider": "vietqr_mock",
        "provider_tx_id": "TX-L02-PROVIDER-ONLY",
        "order_ref": "NM-L02-UNKNOWN",
        "amount_vnd": 120_000,
        "status": "SUCCEEDED",
        "occurred_at": tx_time_iso,
    }))
    .bind(tx_time)
    .execute(&mut *setup_tx)
    .await
    .unwrap();
    setup_tx.commit().await.unwrap();

    // Seed 1 pending VIETQR payment to exercise slow-path auto-heal + ledger posting.
    let autoheal_created = svc
        .create_payment(CreatePaymentInput {
            order_group_id: "grp-l02-autoheal".into(),
            order_id: "grp-l02-autoheal".into(),
            user_id: "buyer-l02".into(),
            amount_vnd: 300_000,
            method: PaymentMethod::VietQr,
            shop_allocations: single_alloc(
                "ord-l02-autoheal",
                "shop-l02-sf",
                270_000,
                27_000,
                30_000,
            ),
            expires_at: None,
            idempotency_key: Some("checkout:grp-l02-autoheal".into()),
            supersede_previous: false,
            sales_channel: "STOREFRONT".into(),
            storefront_shop_id: "shop-l02-sf".into(),
            trace_id: "tr-l02-autoheal".into(),
        })
        .await
        .unwrap();
    sqlx::query("UPDATE payments SET created_at = $1, updated_at = $1 WHERE id = $2")
        .bind(tx_time)
        .bind(autoheal_created.payment.id)
        .execute(&db.pool)
        .await
        .unwrap();
    sqlx::query(
        r#"
        INSERT INTO webhook_events (
            provider, provider_tx_id, payment_id, order_ref, amount_vnd,
            status, raw_payload, signature_verified, received_at, processed_at
        )
        VALUES (
            'vietqr_mock', 'TX-L02-AUTOHEAL', NULL, $1, 300000,
            'ignored', $2, TRUE, $3, $3
        )
        "#,
    )
    .bind(&autoheal_created.payment.provider_order_code)
    .bind(json!({
        "provider": "vietqr_mock",
        "provider_tx_id": "TX-L02-AUTOHEAL",
        "order_ref": autoheal_created.payment.provider_order_code,
        "amount_vnd": 300_000,
        "status": "SUCCEEDED",
        "occurred_at": tx_time_iso,
    }))
    .bind(tx_time)
    .execute(&db.pool)
    .await
    .unwrap();

    // Seed 1 pending VIETQR payment with mismatched provider amount to exercise slow-path mismatch.
    let mismatch_created = svc
        .create_payment(CreatePaymentInput {
            order_group_id: "grp-l02-mismatch".into(),
            order_id: "grp-l02-mismatch".into(),
            user_id: "buyer-l02".into(),
            amount_vnd: 350_000,
            method: PaymentMethod::VietQr,
            shop_allocations: single_alloc(
                "ord-l02-mismatch",
                "shop-l02-sf",
                320_000,
                32_000,
                30_000,
            ),
            expires_at: None,
            idempotency_key: Some("checkout:grp-l02-mismatch".into()),
            supersede_previous: false,
            sales_channel: "STOREFRONT".into(),
            storefront_shop_id: "shop-l02-sf".into(),
            trace_id: "tr-l02-mismatch".into(),
        })
        .await
        .unwrap();
    sqlx::query("UPDATE payments SET created_at = $1, updated_at = $1 WHERE id = $2")
        .bind(tx_time)
        .bind(mismatch_created.payment.id)
        .execute(&db.pool)
        .await
        .unwrap();
    sqlx::query(
        r#"
        INSERT INTO webhook_events (
            provider, provider_tx_id, payment_id, order_ref, amount_vnd,
            status, raw_payload, signature_verified, received_at, processed_at
        )
        VALUES (
            'vietqr_mock', 'TX-L02-MISMATCH', NULL, $1, 310000,
            'mismatched', $2, TRUE, $3, $3
        )
        "#,
    )
    .bind(&mismatch_created.payment.provider_order_code)
    .bind(json!({
        "provider": "vietqr_mock",
        "provider_tx_id": "TX-L02-MISMATCH",
        "order_ref": mismatch_created.payment.provider_order_code,
        "amount_vnd": 310_000,
        "status": "SUCCEEDED",
        "occurred_at": tx_time_iso,
    }))
    .bind(tx_time)
    .execute(&db.pool)
    .await
    .unwrap();

    // Execute unfiltered online reconciliation and measure elapsed time.
    let started = Instant::now();
    let report = svc.run_reconciliation(run_date, None).await.unwrap();
    let elapsed = started.elapsed();
    assert!(
        elapsed < Duration::from_secs(5),
        "fast-path reconciliation for 450+ items took too long: {elapsed:?}"
    );

    assert_eq!(report.run.status, "completed");
    assert_eq!(report.run.matched_count, 451);
    assert_eq!(report.run.auto_healed_count, 1);
    assert_eq!(report.run.amount_mismatch_count, 1);
    assert_eq!(report.run.missing_provider_count, 1);
    assert_eq!(report.run.missing_local_count, 1);
    assert_eq!(report.run.total_rows, 454);
    assert_eq!(report.items.len(), 454);
    assert_eq!(
        report.run.total_matched_vnd,
        expected_fast_matched_vnd + 300_000
    );

    // Verify all 450 fast-path matched items were persisted in reconciliation_items.
    let persisted_fast_count: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM reconciliation_items WHERE run_id = $1 AND classification = 'matched' AND details = 'Khớp giao dịch'",
    )
    .bind(report.run.id)
    .fetch_one(&db.pool)
    .await
    .unwrap();
    assert_eq!(persisted_fast_count, 450);

    // Double-entry ledger invariants must stay strictly balanced after auto-heal.
    let summary = svc.get_ledger_summary(None).await.unwrap();
    assert!(summary.is_balanced);
    assert_eq!(summary.unbalanced_transactions, 0);
    assert_eq!(summary.total_debits_vnd, summary.total_credits_vnd);
    let clearing_bal = summary
        .accounts
        .iter()
        .find(|a| a.account_id == ACCOUNT_GATEWAY_CLEARING)
        .map(|a| a.balance_vnd)
        .unwrap_or(0);
    let escrow_bal = summary
        .accounts
        .iter()
        .find(|a| a.account_id == ACCOUNT_ESCROW_LIABILITY)
        .map(|a| a.balance_vnd)
        .unwrap_or(0);
    assert_eq!(clearing_bal, 300_000);
    assert_eq!(escrow_bal, 300_000);

    // Re-running with STOREFRONT channel filter must take fast-path for all 251 storefront settled items
    // (200 succeeded + 50 refunded + 1 newly auto-healed) without double-posting ledger entries.
    let sf_report = svc
        .run_reconciliation(run_date, Some(SalesChannel::Storefront))
        .await
        .unwrap();
    assert_eq!(sf_report.run.status, "completed");
    assert_eq!(sf_report.run.matched_count, 251);
    assert_eq!(sf_report.run.auto_healed_count, 0);
    assert_eq!(sf_report.run.amount_mismatch_count, 1);
    assert_eq!(sf_report.run.missing_provider_count, 1);
    assert_eq!(sf_report.run.missing_local_count, 0);
    assert_eq!(sf_report.run.total_rows, 253);

    let summary_after = svc.get_ledger_summary(None).await.unwrap();
    assert!(summary_after.is_balanced);
    assert_eq!(summary_after.total_debits_vnd, summary.total_debits_vnd);

    db.cleanup().await;
}

#[tokio::test]
async fn pg_l06_settle_refund_requires_note_without_bank_account_returns_failed_precondition() {
    let Some(db) = TestDb::setup("pg_l06_settle_refund_failed_precondition").await else {
        return;
    };
    let svc = PaymentService::new(db.pool.clone(), db.base_config(), Metrics::new());

    let ord_id = "ord-l06-1";
    let grp_id = "grp-l06-1";
    let shop_id = "shop-l06-1";
    let buyer_id = "buyer-l06-1";

    let created = svc
        .create_payment(CreatePaymentInput {
            order_group_id: grp_id.into(),
            order_id: grp_id.into(),
            user_id: buyer_id.into(),
            amount_vnd: 200_000,
            method: PaymentMethod::VietQr,
            shop_allocations: single_alloc(ord_id, shop_id, 180_000, 18_000, 20_000),
            expires_at: None,
            idempotency_key: Some(format!("checkout:{grp_id}")),
            supersede_previous: false,
            sales_channel: "STOREFRONT".into(),
            storefront_shop_id: shop_id.into(),
            trace_id: "tr-l06-pay".into(),
        })
        .await
        .unwrap();

    let wh_raw = json!({
        "provider": "vietqr_mock",
        "provider_tx_id": format!("TX-L06-{}", Uuid::new_v4()),
        "payment_id": created.payment.id.to_string(),
        "order_id": grp_id,
        "amount_vnd": 200_000,
        "status": "SUCCEEDED",
        "occurred_at": Utc::now().to_rfc3339(),
    });
    let wh_payload: IncomingWebhookPayload = serde_json::from_value(wh_raw.clone()).unwrap();
    svc.process_verified_webhook(wh_payload, wh_raw, "vietqr_mock", "tr-l06-wh")
        .await
        .unwrap();

    // Create two pending refunds; neither has buyer bank account on file yet.
    let rf1 = svc
        .create_refund(CreateRefundInput {
            payment_id: Some(created.payment.id),
            order_id: ord_id.into(),
            amount_vnd: 100_000,
            reason: "Partial refund 1".into(),
            idempotency_key: "l06-rf-1".into(),
            trace_id: "tr-l06-rf-1".into(),
            created_by_service: true,
            require_approval_if_large: false,
            requested_by: None,
        })
        .await
        .unwrap()
        .refund;
    assert_eq!(rf1.status, "pending");

    let rf2 = svc
        .create_refund(CreateRefundInput {
            payment_id: Some(created.payment.id),
            order_id: ord_id.into(),
            amount_vnd: 100_000,
            reason: "Partial refund 2".into(),
            idempotency_key: "l06-rf-2".into(),
            trace_id: "tr-l06-rf-2".into(),
            created_by_service: true,
            require_approval_if_large: false,
            requested_by: None,
        })
        .await
        .unwrap()
        .refund;
    assert_eq!(rf2.status, "pending");

    // 1. Settling rf1 without buyer bank account AND empty/blank note must fail with FailedPrecondition (NOT Conflict/AlreadyExists).
    for empty_note in ["", "   "] {
        let err = svc
            .settle_refund(SettleRefundInput {
                refund_id: rf1.id,
                provider_refund_id: "FT-L06-001".into(),
                note: empty_note.into(),
                idempotency_key: format!("l06-settle-empty-{}", empty_note.len()),
                trace_id: "tr-l06-settle-empty".into(),
            })
            .await
            .unwrap_err();
        assert!(
            matches!(err, PaymentError::FailedPrecondition(_)),
            "expected FailedPrecondition, got {err:?}"
        );
        assert_eq!(err.error_code(), "FAILED_PRECONDITION");
        assert_eq!(
            err.to_tonic_status().code(),
            tonic::Code::FailedPrecondition
        );
    }

    // 2. Providing a manual transfer note lets rf1 settle cleanly without buyer bank account.
    let settled1 = svc
        .settle_refund(SettleRefundInput {
            refund_id: rf1.id,
            provider_refund_id: "FT-L06-001".into(),
            note: "Chuyển khoản thủ công qua VCB theo xác nhận khách hàng".into(),
            idempotency_key: "l06-settle-note-ok".into(),
            trace_id: "tr-l06-settle-note-ok".into(),
        })
        .await
        .unwrap();
    assert_eq!(settled1.refund.status, "completed");

    // 3. Submitting buyer bank account on rf2 allows settling with an empty note.
    svc.submit_refund_bank_account(SubmitRefundBankAccountInput {
        refund_id: rf2.id,
        caller_user_id: buyer_id.into(),
        bank_code: "VCB".into(),
        bank_account_number: "0123456789".into(),
        bank_account_name: "NGUYEN VAN A".into(),
    })
    .await
    .unwrap();
    let settled2 = svc
        .settle_refund(SettleRefundInput {
            refund_id: rf2.id,
            provider_refund_id: "FT-L06-002".into(),
            note: "".into(),
            idempotency_key: "l06-settle-bank-ok".into(),
            trace_id: "tr-l06-settle-bank-ok".into(),
        })
        .await
        .unwrap();
    assert_eq!(settled2.refund.status, "completed");

    let summary = svc.get_ledger_summary(None).await.unwrap();
    assert!(summary.is_balanced);
    assert_eq!(summary.unbalanced_transactions, 0);
    assert_eq!(summary.total_debits_vnd, summary.total_credits_vnd);

    db.cleanup().await;
}
