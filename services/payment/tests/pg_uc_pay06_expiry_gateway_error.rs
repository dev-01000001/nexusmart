mod common;

use std::time::Duration;

use chrono::{Duration as ChronoDuration, Utc};
use sqlx::postgres::PgPoolOptions;
use sqlx::{Executor, PgPool};
use tokio::sync::OnceCell;
use uuid::Uuid;

use nexusmart_payment::config::{Config, VietQrMode};
use nexusmart_payment::domain::{
    CreatePaymentInput, PaymentMethod, ShopAllocationInput, PROVIDER_FINAL_STATUS_MANUAL_REVIEW,
    PROVIDER_FINAL_STATUS_PAID_CONFIRMED, ZALOPAY_EXPIRY_QUERY_MAX_ATTEMPTS,
    ZALOPAY_EXPIRY_QUERY_MIN_COOLDOWN_SECS,
};
use nexusmart_payment::metrics::Metrics;
use nexusmart_payment::service::PaymentService;
use nexusmart_payment::vietqr::CircuitBreaker;
use nexusmart_payment::zalopay::{MockBehavior, MockZaloPay, ZaloPayAdapter};

const TEST_WEBHOOK_SECRET: &str = "pg-uc-pay06-secret";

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
                sqlx::query("SELECT pg_advisory_lock(88442213)")
                    .execute(&mut *conn)
                    .await
                    .expect("advisory lock");
                sqlx::query("CREATE EXTENSION IF NOT EXISTS pgcrypto")
                    .execute(&mut *conn)
                    .await
                    .expect("create pgcrypto");
                sqlx::query("SELECT pg_advisory_unlock(88442213)")
                    .execute(&mut *conn)
                    .await
                    .expect("advisory unlock");
                drop(conn);
                base.close().await;
            })
            .await;

        let schema = format!("payuc06_{}", Uuid::new_v4().simple());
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

    fn service_with_mock(&self) -> (PaymentService, MockZaloPay) {
        let mut cfg = Config::from_env();
        cfg.database_url = self.admin_url.clone();
        cfg.webhook_secret = TEST_WEBHOOK_SECRET.to_string();
        common::apply_test_auth_config(&mut cfg);
        cfg.vietqr_mode = VietQrMode::Mock;
        cfg.seller_hold_hours = 72;
        let mock = MockZaloPay::new();
        let zp = ZaloPayAdapter::new_mock(mock.clone())
            .with_circuit_breaker(CircuitBreaker::new(2, Duration::from_millis(25)));
        let svc = PaymentService::new(self.pool.clone(), cfg, Metrics::new()).with_zalopay(zp);
        (svc, mock)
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

fn expired_zalopay_input(tag: &str, amount_vnd: i64) -> CreatePaymentInput {
    let ord = format!("ord-uc06-{tag}-{}", Uuid::new_v4());
    CreatePaymentInput {
        order_group_id: format!("grp-uc06-{tag}-{}", Uuid::new_v4()),
        order_id: ord.clone(),
        user_id: "buyer-uc06".to_string(),
        amount_vnd,
        method: PaymentMethod::ZaloPay,
        shop_allocations: vec![ShopAllocationInput {
            order_id: Some(ord),
            order_code: None,
            shop_id: "shop-uc06".to_string(),
            subtotal_vnd: amount_vnd,
            commission_vnd: 10_000,
            shipping_fee_vnd: 0,
            platform_discount_vnd: 0,
            sales_channel: "STOREFRONT".to_string(),
            storefront_shop_id: "shop-uc06".to_string(),
        }],
        expires_at: Some(Utc::now() - ChronoDuration::minutes(5)),
        idempotency_key: Some(format!("idem-uc06-{tag}-{}", Uuid::new_v4())),
        supersede_previous: false,
        sales_channel: "STOREFRONT".to_string(),
        storefront_shop_id: "shop-uc06".to_string(),
        trace_id: Uuid::new_v4().simple().to_string(),
    }
}

/// UC-PAY06: When ZaloPay `/v2/query` fails with a network error or open circuit breaker at
/// payment expiry, `scan_expired_payments` keeps the payment `pending` (no expiry, no cancelled
/// allocation, no `payment.expired` outbox event) and retries on subsequent ticks; once ZaloPay
/// recovers and reports `return_code = 1`, the payment confirms cleanly.
#[tokio::test]
async fn pg_uc_pay06_zalopay_network_error_defers_and_recovers_to_confirm() {
    let Some(db) =
        TestDb::setup("pg_uc_pay06_zalopay_network_error_defers_and_recovers_to_confirm").await
    else {
        return;
    };
    let (svc, mock) = db.service_with_mock();

    let p = svc
        .create_payment(expired_zalopay_input("recover", 320_000))
        .await
        .expect("create expired ZaloPay payment");
    mock.set_order_outcome(
        &p.payment.provider_order_code,
        MockBehavior::NetworkError("simulated zalopay timeout".to_string()),
    );

    // Tick 1 (Provider network error) & Tick 2 (CircuitOpen): payment MUST stay pending.
    // Step clock past cooldown between ticks to simulate real 15s scanner ticks (F-10).
    let cooldown = ChronoDuration::seconds(ZALOPAY_EXPIRY_QUERY_MIN_COOLDOWN_SECS);
    let step = ChronoDuration::seconds(ZALOPAY_EXPIRY_QUERY_MIN_COOLDOWN_SECS + 1);
    let mut now = Utc::now();
    for expected_attempts in [1_i32, 2_i32] {
        let expired_cnt = svc
            .scan_expired_payments_at(now, cooldown)
            .await
            .expect("scan tick");
        now += step;
        assert_eq!(
            expired_cnt, 0,
            "unreachable ZaloPay must NOT expire payment"
        );

        let (status, attempts, final_status, last_checked): (
            String,
            i32,
            Option<String>,
            Option<chrono::DateTime<Utc>>,
        ) = sqlx::query_as(
            r#"
            SELECT status, provider_check_attempts, provider_final_status, provider_last_checked_at
            FROM payments
            WHERE id = $1
            "#,
        )
        .bind(p.payment.id)
        .fetch_one(&db.pool)
        .await
        .expect("query payment state");
        assert_eq!(status, "pending");
        assert_eq!(attempts, expected_attempts);
        assert_eq!(final_status, None);
        assert!(last_checked.is_some());
    }

    let expired_events: i64 = sqlx::query_scalar(
        "SELECT COUNT(*)::BIGINT FROM outbox_events WHERE event_type = 'payment.expired' AND payload->>'payment_id' = $1",
    )
    .bind(p.payment.id.to_string())
    .fetch_one(&db.pool)
    .await
    .expect("count payment.expired");
    assert_eq!(expired_events, 0);

    let alloc_status: String = sqlx::query_scalar(
        "SELECT escrow_status FROM payment_shop_allocations WHERE payment_id = $1",
    )
    .bind(p.payment.id)
    .fetch_one(&db.pool)
    .await
    .expect("query allocation status");
    assert_eq!(alloc_status, "awaiting_collection");

    // ZaloPay recovers & circuit breaker cools down -> return_code=1 confirms payment instead of expiring.
    tokio::time::sleep(Duration::from_millis(35)).await;
    mock.set_order_outcome(&p.payment.provider_order_code, MockBehavior::return_code(1));
    let expired_cnt = svc
        .scan_expired_payments_at(now, cooldown)
        .await
        .expect("scan recovery tick");
    assert_eq!(expired_cnt, 0);

    let (status, final_status): (String, Option<String>) =
        sqlx::query_as("SELECT status, provider_final_status FROM payments WHERE id = $1")
            .bind(p.payment.id)
            .fetch_one(&db.pool)
            .await
            .expect("query recovered payment");
    assert_eq!(status, "succeeded");
    assert_eq!(
        final_status.as_deref(),
        Some(PROVIDER_FINAL_STATUS_PAID_CONFIRMED)
    );

    let succeeded_events: i64 = sqlx::query_scalar(
        "SELECT COUNT(*)::BIGINT FROM outbox_events WHERE event_type = 'payment.succeeded' AND payload->>'payment_id' = $1",
    )
    .bind(p.payment.id.to_string())
    .fetch_one(&db.pool)
    .await
    .expect("count payment.succeeded");
    assert_eq!(succeeded_events, 1);
    assert!(svc.get_ledger_summary(None).await.unwrap().is_balanced);

    db.cleanup().await;
}

/// UC-PAY06: After `ZALOPAY_EXPIRY_QUERY_MAX_ATTEMPTS` consecutive gateway errors at expiry,
/// `scan_expired_payments` escalates the payment into `reconciliation_queue` with
/// `provider_final_status = 'manual_review'` while keeping `status = 'pending'` (neither
/// auto-cancelled nor auto-confirmed), stops re-polling it on subsequent ticks, and never
/// starves other expired payments.
#[tokio::test]
async fn pg_uc_pay06_zalopay_unreachable_ceiling_escalates_to_reconciliation_queue() {
    let Some(db) =
        TestDb::setup("pg_uc_pay06_zalopay_unreachable_ceiling_escalates_to_reconciliation_queue")
            .await
    else {
        return;
    };
    let (svc, mock) = db.service_with_mock();

    let stuck = svc
        .create_payment(expired_zalopay_input("ceiling", 450_000))
        .await
        .expect("create stuck expired ZaloPay payment");
    mock.set_order_outcome(
        &stuck.payment.provider_order_code,
        MockBehavior::NetworkError("zalopay hard down".to_string()),
    );

    // Ticks 1..(MAX_ATTEMPTS - 1): stays pending, not yet escalated.
    // Step clock past cooldown between ticks to simulate real 15s scanner ticks (F-10).
    let cooldown = ChronoDuration::seconds(ZALOPAY_EXPIRY_QUERY_MIN_COOLDOWN_SECS);
    let step = ChronoDuration::seconds(ZALOPAY_EXPIRY_QUERY_MIN_COOLDOWN_SECS + 1);
    let mut now = Utc::now();
    for tick in 1..ZALOPAY_EXPIRY_QUERY_MAX_ATTEMPTS {
        let expired_cnt = svc
            .scan_expired_payments_at(now, cooldown)
            .await
            .expect("defer tick");
        now += step;
        assert_eq!(expired_cnt, 0);

        let (status, attempts, final_status): (String, i32, Option<String>) = sqlx::query_as(
            "SELECT status, provider_check_attempts, provider_final_status FROM payments WHERE id = $1",
        )
        .bind(stuck.payment.id)
        .fetch_one(&db.pool)
        .await
        .expect("query stuck payment");
        assert_eq!(status, "pending");
        assert_eq!(attempts, tick);
        assert_eq!(final_status, None);
    }

    let queue_before: i64 = sqlx::query_scalar(
        "SELECT COUNT(*)::BIGINT FROM reconciliation_queue WHERE expected_payment_id = $1",
    )
    .bind(stuck.payment.id)
    .fetch_one(&db.pool)
    .await
    .expect("count queue before ceiling");
    assert_eq!(queue_before, 0);

    // Tick MAX_ATTEMPTS: escalates to reconciliation_queue (`manual_review`), keeps status = `pending`.
    let expired_cnt = svc
        .scan_expired_payments_at(now, cooldown)
        .await
        .expect("ceiling tick");
    now += step;
    assert_eq!(expired_cnt, 0);

    let (status, attempts, final_status): (String, i32, Option<String>) = sqlx::query_as(
        "SELECT status, provider_check_attempts, provider_final_status FROM payments WHERE id = $1",
    )
    .bind(stuck.payment.id)
    .fetch_one(&db.pool)
    .await
    .expect("query escalated payment");
    assert_eq!(status, "pending", "must NOT auto-cancel or auto-confirm");
    assert_eq!(attempts, ZALOPAY_EXPIRY_QUERY_MAX_ATTEMPTS);
    assert_eq!(
        final_status.as_deref(),
        Some(PROVIDER_FINAL_STATUS_MANUAL_REVIEW)
    );

    let queue_rows: Vec<(String, String, i64, Option<i64>, String)> = sqlx::query_as(
        r#"
        SELECT provider_tx_id, reason, actual_amount_vnd, expected_amount_vnd, resolution_status
        FROM reconciliation_queue
        WHERE expected_payment_id = $1
        "#,
    )
    .bind(stuck.payment.id)
    .fetch_all(&db.pool)
    .await
    .expect("query reconciliation_queue");
    assert_eq!(queue_rows.len(), 1);
    assert_eq!(
        queue_rows[0].0,
        format!(
            "zalopay-expiry-unreachable:{}",
            stuck.payment.provider_order_code
        )
    );
    assert_eq!(queue_rows[0].1, "zalopay_expiry_query_unreachable");
    assert_eq!(queue_rows[0].2, 0);
    assert_eq!(queue_rows[0].3, Some(450_000));
    assert_eq!(queue_rows[0].4, "pending");

    // Zero payment.expired or payment.succeeded events and zero ledger postings for the escalated payment.
    let outbox_cnt: i64 = sqlx::query_scalar(
        "SELECT COUNT(*)::BIGINT FROM outbox_events WHERE payload->>'payment_id' = $1",
    )
    .bind(stuck.payment.id.to_string())
    .fetch_one(&db.pool)
    .await
    .expect("count outbox for escalated payment");
    assert_eq!(outbox_cnt, 0);

    // Subsequent tick skips the escalated payment (`provider_final_status IS NOT NULL`) and
    // cleanly processes a newly expired payment without starvation.
    tokio::time::sleep(Duration::from_millis(35)).await;
    let calls_after_escalation = mock.query_order_calls(&stuck.payment.provider_order_code);
    let fresh = svc
        .create_payment(expired_zalopay_input("fresh-unpaid", 180_000))
        .await
        .expect("create fresh expired ZaloPay payment");
    mock.set_order_outcome(
        &fresh.payment.provider_order_code,
        MockBehavior::return_code(2),
    );

    let expired_cnt_2 = svc
        .scan_expired_payments_at(now, cooldown)
        .await
        .expect("post-ceiling tick");
    assert_eq!(expired_cnt_2, 1, "fresh unpaid payment must expire cleanly");
    assert_eq!(
        mock.query_order_calls(&stuck.payment.provider_order_code),
        calls_after_escalation,
        "escalated payment must not be queried again"
    );

    let (stuck_status_after, stuck_attempts_after): (String, i32) =
        sqlx::query_as("SELECT status, provider_check_attempts FROM payments WHERE id = $1")
            .bind(stuck.payment.id)
            .fetch_one(&db.pool)
            .await
            .expect("re-read stuck payment");
    assert_eq!(stuck_status_after, "pending");
    assert_eq!(stuck_attempts_after, ZALOPAY_EXPIRY_QUERY_MAX_ATTEMPTS);

    let fresh_status: String = sqlx::query_scalar("SELECT status FROM payments WHERE id = $1")
        .bind(fresh.payment.id)
        .fetch_one(&db.pool)
        .await
        .expect("read fresh payment");
    assert_eq!(fresh_status, "expired");

    db.cleanup().await;
}
