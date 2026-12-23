mod common;

use std::time::Duration;

use chrono::{DateTime, Duration as ChronoDuration, Utc};
use serde_json::json;
use sqlx::postgres::PgPoolOptions;
use sqlx::{Executor, PgPool};
use tokio::sync::OnceCell;
use tonic::metadata::MetadataValue;
use tonic::Code;
use uuid::Uuid;

use nexusmart_payment::config::{Config, VietQrMode, ZaloPayConfig};
use nexusmart_payment::domain::{
    CreatePaymentInput, PaymentMethod, ShopAllocationInput,
    PROVIDER_FINAL_STATUS_LATE_REFUND_QUEUED, PROVIDER_FINAL_STATUS_MANUAL_REVIEW,
    PROVIDER_FINAL_STATUS_NOT_PAID, PROVIDER_FINAL_STATUS_PAID_CONFIRMED,
    ZALOPAY_EXPIRY_QUERY_MAX_ATTEMPTS, ZALOPAY_EXPIRY_QUERY_MIN_COOLDOWN_SECS,
};
use nexusmart_payment::grpc::pb::payment_service_server::PaymentService as PaymentServiceGrpcTrait;
use nexusmart_payment::grpc::{pb, PaymentGrpcServer};
use nexusmart_payment::metrics::Metrics;
use nexusmart_payment::service::PaymentService;
use nexusmart_payment::vietqr::CircuitBreaker;
use nexusmart_payment::zalopay::{MockBehavior, MockZaloPay, ZaloPayAdapter};

const TEST_WEBHOOK_SECRET: &str = "pg-f08-f09-f10-secret";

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

        let schema = format!("payf080910_{}", Uuid::new_v4().simple());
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

    fn service_with_mock(&self) -> (PaymentService, PaymentGrpcServer, MockZaloPay) {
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
        let grpc = PaymentGrpcServer::new(svc.clone(), common::test_auth());
        (svc, grpc, mock)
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

fn order_service_jwt() -> String {
    let now = Utc::now().timestamp();
    common::sign_service_jwt(
        "order-service",
        json!({
            "sub": "order-service",
            "role": "service",
            "service": "order-service",
            "iat": now,
            "exp": now + 300,
        }),
    )
}

fn grpc_req<T>(payload: T, token: &str) -> tonic::Request<T> {
    let mut req = tonic::Request::new(payload);
    req.metadata_mut().insert(
        "authorization",
        MetadataValue::try_from(format!("Bearer {token}")).unwrap(),
    );
    req
}

#[test]
fn test_f08_f09_f10_order_service_jwt_authenticates_for_cancel_payment() {
    let auth = common::test_auth();
    let req = grpc_req((), &order_service_jwt());
    let caller = auth
        .authenticate(req.metadata(), "CancelPayment")
        .expect("order-service JWT helper must authenticate for CancelPayment");
    assert!(caller.is_service);
    assert_eq!(caller.service, "order-service");
    assert_eq!(caller.role, "service");
}

fn expired_zalopay_input(tag: &str, buyer_id: &str, amount_vnd: i64) -> CreatePaymentInput {
    let ord = format!("ord-r4-{tag}-{}", Uuid::new_v4());
    CreatePaymentInput {
        order_group_id: format!("grp-r4-{tag}-{}", Uuid::new_v4()),
        order_id: ord.clone(),
        user_id: buyer_id.to_string(),
        amount_vnd,
        method: PaymentMethod::ZaloPay,
        shop_allocations: vec![ShopAllocationInput {
            order_id: Some(ord),
            order_code: None,
            shop_id: "shop-r4".to_string(),
            subtotal_vnd: amount_vnd,
            commission_vnd: 10_000,
            shipping_fee_vnd: 0,
            platform_discount_vnd: 0,
            sales_channel: "STOREFRONT".to_string(),
            storefront_shop_id: "shop-r4".to_string(),
        }],
        expires_at: Some(Utc::now() - ChronoDuration::minutes(5)),
        idempotency_key: Some(format!("idem-r4-{tag}-{}", Uuid::new_v4())),
        supersede_previous: false,
        sales_channel: "STOREFRONT".to_string(),
        storefront_shop_id: "shop-r4".to_string(),
        trace_id: Uuid::new_v4().simple().to_string(),
    }
}

fn incomplete_paid_behavior() -> MockBehavior {
    MockBehavior::ReturnCode {
        return_code: 1,
        sub_return_code: 1,
        return_message: "paid without metadata".to_string(),
        amount_vnd: Some(0),
        zp_trans_id: Some(0),
        server_time: None,
        is_processing: Some(false),
    }
}

/// F-08: `DeferIncompletePaid` (`return_code = 1` with missing `zp_trans_id`/`amount`) in BOTH
/// `scan_expired_payments` and `CancelPayment(expiry_watchdog = true)` MUST:
/// - increment `provider_check_attempts` and update `provider_last_checked_at` on each tick;
/// - escalate to `reconciliation_queue` (`zalopay_expiry_query_incomplete_paid`) +
///   `provider_final_status = 'manual_review'` at `ZALOPAY_EXPIRY_QUERY_MAX_ATTEMPTS`;
/// - NEVER auto-confirm (missing `zp_trans_id`/`amount`) and NEVER auto-cancel (`return_code == 1`);
/// - stop starving other expired payments after escalation.
#[tokio::test]
async fn pg_f08_incomplete_paid_counts_attempts_escalates_never_cancels_or_confirms() {
    let Some(db) =
        TestDb::setup("pg_f08_incomplete_paid_counts_attempts_escalates_never_cancels_or_confirms")
            .await
    else {
        return;
    };
    let (svc, grpc, mock) = db.service_with_mock();
    let svc_tok = order_service_jwt();
    let cooldown = ChronoDuration::seconds(ZALOPAY_EXPIRY_QUERY_MIN_COOLDOWN_SECS);
    let step = ChronoDuration::seconds(ZALOPAY_EXPIRY_QUERY_MIN_COOLDOWN_SECS + 1);

    // --- Path A: `scan_expired_payments_at` on persistent incomplete paid ---
    let p_scan = svc
        .create_payment(expired_zalopay_input("f08-scan", "buyer-f08-a", 340_000))
        .await
        .expect("create p_scan");
    mock.set_order_outcome(
        &p_scan.payment.provider_order_code,
        incomplete_paid_behavior(),
    );

    let mut now = Utc::now();
    for tick in 1..ZALOPAY_EXPIRY_QUERY_MAX_ATTEMPTS {
        let expired_cnt = svc
            .scan_expired_payments_at(now, cooldown)
            .await
            .expect("scan incomplete paid tick");
        now += step;
        assert_eq!(expired_cnt, 0);

        let (status, attempts, final_st, last_checked, last_rc): (
            String,
            i32,
            Option<String>,
            Option<DateTime<Utc>>,
            Option<i32>,
        ) = sqlx::query_as(
            r#"
            SELECT status, provider_check_attempts, provider_final_status,
                   provider_last_checked_at, provider_last_query_return_code
            FROM payments
            WHERE id = $1
            "#,
        )
        .bind(p_scan.payment.id)
        .fetch_one(&db.pool)
        .await
        .expect("read p_scan");
        assert_eq!(status, "pending");
        assert_eq!(attempts, tick);
        assert_eq!(final_st, None);
        assert!(last_checked.is_some());
        assert_eq!(last_rc, Some(1));
    }

    // Ceiling tick: escalates to manual_review + reconciliation_queue, stays pending (never confirmed/cancelled).
    let expired_cnt = svc
        .scan_expired_payments_at(now, cooldown)
        .await
        .expect("scan incomplete paid ceiling");
    now += step;
    assert_eq!(expired_cnt, 0);

    let (status, attempts, final_st): (String, i32, Option<String>) = sqlx::query_as(
        "SELECT status, provider_check_attempts, provider_final_status FROM payments WHERE id = $1",
    )
    .bind(p_scan.payment.id)
    .fetch_one(&db.pool)
    .await
    .expect("read escalated p_scan");
    assert_eq!(
        status, "pending",
        "F-08: incomplete paid must NEVER auto-confirm or auto-cancel"
    );
    assert_eq!(attempts, ZALOPAY_EXPIRY_QUERY_MAX_ATTEMPTS);
    assert_eq!(
        final_st.as_deref(),
        Some(PROVIDER_FINAL_STATUS_MANUAL_REVIEW)
    );

    let queue_scan: Vec<(String, String, i64, Option<i64>, String)> = sqlx::query_as(
        r#"
        SELECT provider_tx_id, reason, actual_amount_vnd, expected_amount_vnd, resolution_status
        FROM reconciliation_queue
        WHERE expected_payment_id = $1
        "#,
    )
    .bind(p_scan.payment.id)
    .fetch_all(&db.pool)
    .await
    .expect("read reconciliation_queue for p_scan");
    assert_eq!(queue_scan.len(), 1);
    assert_eq!(
        queue_scan[0],
        (
            format!(
                "zalopay-incomplete-paid:{}",
                p_scan.payment.provider_order_code
            ),
            "zalopay_expiry_query_incomplete_paid".to_string(),
            0,
            Some(340_000),
            "pending".to_string(),
        )
    );

    let scan_outbox: i64 = sqlx::query_scalar(
        "SELECT COUNT(*)::BIGINT FROM outbox_events WHERE payload->>'payment_id' = $1",
    )
    .bind(p_scan.payment.id.to_string())
    .fetch_one(&db.pool)
    .await
    .expect("count outbox for p_scan");
    assert_eq!(scan_outbox, 0);

    // No starvation: next tick skips escalated p_scan and expires a fresh unpaid payment cleanly.
    let calls_before_fresh = mock.query_order_calls(&p_scan.payment.provider_order_code);
    let fresh = svc
        .create_payment(expired_zalopay_input("f08-fresh", "buyer-f08-f", 150_000))
        .await
        .expect("create fresh payment");
    mock.set_order_outcome(
        &fresh.payment.provider_order_code,
        MockBehavior::return_code(2),
    );
    let exp_fresh = svc
        .scan_expired_payments_at(now, cooldown)
        .await
        .expect("post-escalation scan");
    assert_eq!(exp_fresh, 1);
    assert_eq!(
        mock.query_order_calls(&p_scan.payment.provider_order_code),
        calls_before_fresh,
        "escalated incomplete-paid payment must not be re-polled"
    );

    // --- Path B: `CancelPayment(expiry_watchdog = true)` on persistent incomplete paid ---
    let p_wd = svc
        .create_payment(expired_zalopay_input("f08-wd", "buyer-f08-b", 410_000))
        .await
        .expect("create p_wd");
    mock.set_order_outcome(
        &p_wd.payment.provider_order_code,
        incomplete_paid_behavior(),
    );

    for tick in 1..ZALOPAY_EXPIRY_QUERY_MAX_ATTEMPTS {
        let err = grpc
            .cancel_payment(grpc_req(
                pb::CancelPaymentRequest {
                    payment_id: p_wd.payment.id.to_string(),
                    order_group_id: p_wd.payment.order_group_id.clone(),
                    reason: "Payment expired".to_string(),
                    expiry_watchdog: true,
                },
                &svc_tok,
            ))
            .await
            .expect_err("incomplete paid under ceiling must defer");
        assert_eq!(
            err.code(),
            Code::Unavailable,
            "tick {tick} must be Unavailable"
        );

        let (st, attempts, final_st, last_checked): (
            String,
            i32,
            Option<String>,
            Option<DateTime<Utc>>,
        ) = sqlx::query_as(
            "SELECT status, provider_check_attempts, provider_final_status, provider_last_checked_at FROM payments WHERE id = $1",
        )
        .bind(p_wd.payment.id)
        .fetch_one(&db.pool)
        .await
        .expect("read p_wd");
        assert_eq!(st, "pending");
        assert_eq!(attempts, tick);
        assert_eq!(final_st, None);
        assert!(last_checked.is_some());

        sqlx::query(
            "UPDATE payments SET provider_last_checked_at = NOW() - INTERVAL '20 seconds' WHERE id = $1",
        )
        .bind(p_wd.payment.id)
        .execute(&db.pool)
        .await
        .expect("backdate last_checked_at");
    }

    // Ceiling tick on watchdog: escalates to manual_review + reconciliation_queue, returns FailedPrecondition,
    // and NEVER cancels or confirms the payment!
    let err_ceiling = grpc
        .cancel_payment(grpc_req(
            pb::CancelPaymentRequest {
                payment_id: p_wd.payment.id.to_string(),
                order_group_id: p_wd.payment.order_group_id.clone(),
                reason: "Payment expired".to_string(),
                expiry_watchdog: true,
            },
            &svc_tok,
        ))
        .await
        .expect_err("incomplete paid at ceiling must block cancel");
    assert_eq!(err_ceiling.code(), Code::FailedPrecondition);
    assert!(
        err_ceiling
            .message()
            .contains("ZALOPAY_INCOMPLETE_PAID_MANUAL_REVIEW"),
        "unexpected error message: {}",
        err_ceiling.message()
    );

    let (st_wd, att_wd, final_wd): (String, i32, Option<String>) = sqlx::query_as(
        "SELECT status, provider_check_attempts, provider_final_status FROM payments WHERE id = $1",
    )
    .bind(p_wd.payment.id)
    .fetch_one(&db.pool)
    .await
    .expect("read p_wd at ceiling");
    assert_eq!(st_wd, "pending");
    assert_eq!(att_wd, ZALOPAY_EXPIRY_QUERY_MAX_ATTEMPTS);
    assert_eq!(
        final_wd.as_deref(),
        Some(PROVIDER_FINAL_STATUS_MANUAL_REVIEW)
    );

    let queue_wd: Vec<(String, String, String)> = sqlx::query_as(
        "SELECT provider_tx_id, reason, resolution_status FROM reconciliation_queue WHERE expected_payment_id = $1",
    )
    .bind(p_wd.payment.id)
    .fetch_all(&db.pool)
    .await
    .expect("read queue p_wd");
    assert_eq!(queue_wd.len(), 1);
    assert_eq!(
        queue_wd[0],
        (
            format!(
                "zalopay-incomplete-paid:{}",
                p_wd.payment.provider_order_code
            ),
            "zalopay_expiry_query_incomplete_paid".to_string(),
            "pending".to_string(),
        )
    );

    // Extra tick while already manual_review: still FailedPrecondition, attempts stay 10, queue stays 1.
    let err_repeat = grpc
        .cancel_payment(grpc_req(
            pb::CancelPaymentRequest {
                payment_id: p_wd.payment.id.to_string(),
                order_group_id: p_wd.payment.order_group_id.clone(),
                reason: "Payment expired".to_string(),
                expiry_watchdog: true,
            },
            &svc_tok,
        ))
        .await
        .expect_err("repeat call on manual_review incomplete paid must still block cancel");
    assert_eq!(err_repeat.code(), Code::FailedPrecondition);

    let (st_wd2, att_wd2): (String, i32) =
        sqlx::query_as("SELECT status, provider_check_attempts FROM payments WHERE id = $1")
            .bind(p_wd.payment.id)
            .fetch_one(&db.pool)
            .await
            .expect("re-read p_wd");
    assert_eq!(st_wd2, "pending");
    assert_eq!(att_wd2, ZALOPAY_EXPIRY_QUERY_MAX_ATTEMPTS);

    // When ZaloPay later returns complete return_code=1 metadata, watchdog confirms instead of cancelling.
    mock.set_order_outcome(
        &p_wd.payment.provider_order_code,
        MockBehavior::return_code(1),
    );
    let err_confirmed = grpc
        .cancel_payment(grpc_req(
            pb::CancelPaymentRequest {
                payment_id: p_wd.payment.id.to_string(),
                order_group_id: p_wd.payment.order_group_id.clone(),
                reason: "Payment expired".to_string(),
                expiry_watchdog: true,
            },
            &svc_tok,
        ))
        .await
        .expect_err("valid paid recovery must confirm and return AlreadyExists");
    assert_eq!(err_confirmed.code(), Code::AlreadyExists);

    let (st_ok, final_ok): (String, Option<String>) =
        sqlx::query_as("SELECT status, provider_final_status FROM payments WHERE id = $1")
            .bind(p_wd.payment.id)
            .fetch_one(&db.pool)
            .await
            .expect("read confirmed p_wd");
    assert_eq!(st_ok, "succeeded");
    assert_eq!(
        final_ok.as_deref(),
        Some(PROVIDER_FINAL_STATUS_PAID_CONFIRMED)
    );
    assert!(svc.get_ledger_summary(None).await.unwrap().is_balanced);

    db.cleanup().await;
}

/// F-09 (4-step review scenario + return_code=2 companion):
/// 1) 10 scanner errors escalate payment to `pending` + `manual_review`.
/// 2) ZaloPay recovers with `return_code = 3, is_processing = true`.
/// 3) Watchdog calls `CancelPayment(expiry_watchdog = true)` -> `cancelled`,
///    `provider_final_status = NULL`, `provider_next_check_at = NULL`, `provider_check_attempts = 0`.
/// 4) ZaloPay later finishes (`return_code = 1`) -> `scan_unsettled_zalopay_payments` catches the
///    late money and queues a `late_payment` refund!
/// Companion: on `return_code = 2`, watchdog cancel concludes `provider_final_status = 'not_paid'`
/// so late sweep skips it cleanly.
#[tokio::test]
async fn pg_f09_watchdog_cancel_on_manual_review_reopens_late_sweep_on_rc3_and_concludes_on_rc2() {
    let Some(db) = TestDb::setup(
        "pg_f09_watchdog_cancel_on_manual_review_reopens_late_sweep_on_rc3_and_concludes_on_rc2",
    )
    .await
    else {
        return;
    };
    let (svc, grpc, mock) = db.service_with_mock();
    let svc_tok = order_service_jwt();
    let cooldown = ChronoDuration::seconds(ZALOPAY_EXPIRY_QUERY_MIN_COOLDOWN_SECS);
    let step = ChronoDuration::seconds(ZALOPAY_EXPIRY_QUERY_MIN_COOLDOWN_SECS + 1);

    // --- Scenario 1: Exact 4-step review scenario (`return_code = 3`) ---
    let p_rc3 = svc
        .create_payment(expired_zalopay_input("f09-rc3", "buyer-f09-a", 520_000))
        .await
        .expect("create p_rc3");
    mock.set_order_outcome(
        &p_rc3.payment.provider_order_code,
        MockBehavior::NetworkError("zalopay down step 1".to_string()),
    );

    let mut now = Utc::now();
    for _ in 0..ZALOPAY_EXPIRY_QUERY_MAX_ATTEMPTS {
        assert_eq!(
            svc.scan_expired_payments_at(now, cooldown)
                .await
                .expect("escalate p_rc3"),
            0
        );
        now += step;
    }

    let (st1, final1, att1): (String, Option<String>, i32) = sqlx::query_as(
        "SELECT status, provider_final_status, provider_check_attempts FROM payments WHERE id = $1",
    )
    .bind(p_rc3.payment.id)
    .fetch_one(&db.pool)
    .await
    .expect("read step 1 p_rc3");
    assert_eq!(st1, "pending");
    assert_eq!(final1.as_deref(), Some(PROVIDER_FINAL_STATUS_MANUAL_REVIEW));
    assert_eq!(att1, ZALOPAY_EXPIRY_QUERY_MAX_ATTEMPTS);

    // Step 2: ZaloPay recovers and reports `return_code = 3, is_processing = true`.
    tokio::time::sleep(Duration::from_millis(35)).await;
    mock.set_order_outcome(
        &p_rc3.payment.provider_order_code,
        MockBehavior::processing(),
    );

    // Step 3: Order watchdog calls CancelPayment(expiry_watchdog = true).
    let resp_rc3 = grpc
        .cancel_payment(grpc_req(
            pb::CancelPaymentRequest {
                payment_id: p_rc3.payment.id.to_string(),
                order_group_id: p_rc3.payment.order_group_id.clone(),
                reason: "Payment expired".to_string(),
                expiry_watchdog: true,
            },
            &svc_tok,
        ))
        .await
        .expect("watchdog cancel on rc=3 must succeed")
        .into_inner();
    assert_eq!(
        resp_rc3.payment.expect("payment rc3").status,
        pb::PaymentStatus::Cancelled as i32
    );

    #[derive(sqlx::FromRow)]
    struct CancelQueryStateRow {
        status: String,
        provider_final_status: Option<String>,
        provider_next_check_at: Option<DateTime<Utc>>,
        provider_check_attempts: i32,
        provider_last_query_return_code: Option<i32>,
        provider_last_query_is_processing: Option<bool>,
    }

    let state3: CancelQueryStateRow = sqlx::query_as(
        r#"
        SELECT status, provider_final_status, provider_next_check_at, provider_check_attempts,
               provider_last_query_return_code, provider_last_query_is_processing
        FROM payments
        WHERE id = $1
        "#,
    )
    .bind(p_rc3.payment.id)
    .fetch_one(&db.pool)
    .await
    .expect("read step 3 p_rc3");
    assert_eq!(state3.status, "cancelled");
    assert_eq!(
        state3.provider_final_status, None,
        "F-09: manual_review must be cleared to NULL on return_code=3 so late sweep catches late money"
    );
    assert_eq!(state3.provider_next_check_at, None);
    assert_eq!(
        state3.provider_check_attempts, 0,
        "F-10: attempts must reset to 0 when reopening late sweep"
    );
    assert_eq!(state3.provider_last_query_return_code, Some(3));
    assert_eq!(state3.provider_last_query_is_processing, Some(true));

    // Step 4: ZaloPay finishes charging buyer -> late sweep MUST discover and queue late refund!
    mock.set_order_outcome(
        &p_rc3.payment.provider_order_code,
        MockBehavior::return_code(1),
    );
    let sweep_rc3 = svc
        .scan_unsettled_zalopay_payments()
        .await
        .expect("step 4 late sweep");
    assert_eq!(sweep_rc3.claimed, 1);
    assert_eq!(sweep_rc3.late_refunds_queued, 1);

    let final4: Option<String> =
        sqlx::query_scalar("SELECT provider_final_status FROM payments WHERE id = $1")
            .bind(p_rc3.payment.id)
            .fetch_one(&db.pool)
            .await
            .expect("read step 4 final status");
    assert_eq!(
        final4.as_deref(),
        Some(PROVIDER_FINAL_STATUS_LATE_REFUND_QUEUED)
    );

    let late_refund_cnt: i64 = sqlx::query_scalar(
        "SELECT COUNT(*)::BIGINT FROM refunds WHERE payment_id = $1 AND is_late_payment = TRUE",
    )
    .bind(p_rc3.payment.id)
    .fetch_one(&db.pool)
    .await
    .expect("count late refunds");
    assert_eq!(late_refund_cnt, 1);

    // --- Scenario 2 (companion): `return_code = 2` concludes `not_paid` and stops late sweep ---
    let p_rc2 = svc
        .create_payment(expired_zalopay_input("f09-rc2", "buyer-f09-b", 260_000))
        .await
        .expect("create p_rc2");
    mock.set_order_outcome(
        &p_rc2.payment.provider_order_code,
        MockBehavior::NetworkError("zalopay down rc2".to_string()),
    );
    for _ in 0..ZALOPAY_EXPIRY_QUERY_MAX_ATTEMPTS {
        assert_eq!(
            svc.scan_expired_payments_at(now, cooldown)
                .await
                .expect("escalate p_rc2"),
            0
        );
        now += step;
    }

    tokio::time::sleep(Duration::from_millis(35)).await;
    mock.set_order_outcome(
        &p_rc2.payment.provider_order_code,
        MockBehavior::return_code(2),
    );
    let resp_rc2 = grpc
        .cancel_payment(grpc_req(
            pb::CancelPaymentRequest {
                payment_id: p_rc2.payment.id.to_string(),
                order_group_id: p_rc2.payment.order_group_id.clone(),
                reason: "Payment expired".to_string(),
                expiry_watchdog: true,
            },
            &svc_tok,
        ))
        .await
        .expect("watchdog cancel on rc=2 must succeed")
        .into_inner();
    assert_eq!(
        resp_rc2.payment.expect("payment rc2").status,
        pb::PaymentStatus::Cancelled as i32
    );

    let (st2, final2, next2, last_rc2): (
        String,
        Option<String>,
        Option<DateTime<Utc>>,
        Option<i32>,
    ) = sqlx::query_as(
        r#"
        SELECT status, provider_final_status, provider_next_check_at, provider_last_query_return_code
        FROM payments
        WHERE id = $1
        "#,
    )
    .bind(p_rc2.payment.id)
    .fetch_one(&db.pool)
    .await
    .expect("read p_rc2 after cancel");
    assert_eq!(st2, "cancelled");
    assert_eq!(
        final2.as_deref(),
        Some(PROVIDER_FINAL_STATUS_NOT_PAID),
        "F-09: return_code=2 must conclude not_paid"
    );
    assert_eq!(next2, None);
    assert_eq!(last_rc2, Some(2));

    let calls_rc2_before = mock.query_order_calls(&p_rc2.payment.provider_order_code);
    let sweep_rc2 = svc
        .scan_unsettled_zalopay_payments()
        .await
        .expect("late sweep skips not_paid");
    assert_eq!(sweep_rc2.claimed, 0);
    assert_eq!(
        mock.query_order_calls(&p_rc2.payment.provider_order_code),
        calls_rc2_before
    );
    assert!(svc.get_ledger_summary(None).await.unwrap().is_balanced);

    db.cleanup().await;
}

/// F-10:
/// - Part A: Concurrent `payment` scanners (`FOR UPDATE SKIP LOCKED` + cooldown) and `order`
///   watchdog calls within the 15s cooldown window burn at most 1 attempt per interval instead
///   of exhausting the 10-attempt ceiling in a few seconds.
/// - Part B: Reopening late sweep after ceiling-cancel resets `provider_check_attempts = 0` so
///   the first post-cancel late-sweep retry schedules a 60s backoff (NOT 3600s / 1 hour).
#[tokio::test]
async fn pg_f10_parallel_watchdogs_respect_cooldown_and_reopen_resets_late_sweep_backoff() {
    let Some(db) = TestDb::setup(
        "pg_f10_parallel_watchdogs_respect_cooldown_and_reopen_resets_late_sweep_backoff",
    )
    .await
    else {
        return;
    };
    let (svc, grpc, mock) = db.service_with_mock();
    let svc_tok = order_service_jwt();
    let cooldown = ChronoDuration::seconds(ZALOPAY_EXPIRY_QUERY_MIN_COOLDOWN_SECS);
    let step = ChronoDuration::seconds(ZALOPAY_EXPIRY_QUERY_MIN_COOLDOWN_SECS + 1);

    // --- Part A: Concurrent scanners + watchdog within cooldown burn strictly 1 attempt ---
    // A1: Non-retrying response (`incomplete_paid_behavior`, return_code=1 without metadata) never
    // retries inside `execute_with_retry` and never opens the circuit breaker, so 2 concurrent
    // scanners MUST execute strictly 1 transport call and burn strictly 1 attempt.
    let p_cd_inc = svc
        .create_payment(expired_zalopay_input(
            "f10-cd-inc",
            "buyer-f10-inc",
            240_000,
        ))
        .await
        .expect("create p_cd_inc");
    mock.set_order_outcome(
        &p_cd_inc.payment.provider_order_code,
        incomplete_paid_behavior(),
    );

    let t0 = Utc::now();
    let (ri1, ri2) = tokio::join!(
        svc.scan_expired_payments_at(t0, cooldown),
        svc.scan_expired_payments_at(t0, cooldown),
    );
    assert_eq!(ri1.expect("scanner replica 1 (incomplete)"), 0);
    assert_eq!(ri2.expect("scanner replica 2 (incomplete)"), 0);

    let att_inc: i32 =
        sqlx::query_scalar("SELECT provider_check_attempts FROM payments WHERE id = $1")
            .bind(p_cd_inc.payment.id)
            .fetch_one(&db.pool)
            .await
            .expect("read attempts for p_cd_inc");
    assert_eq!(
        att_inc, 1,
        "F-10: two concurrent scanners must claim p_cd_inc once and burn strictly 1 attempt"
    );
    assert_eq!(
        mock.query_order_calls(&p_cd_inc.payment.provider_order_code),
        1,
        "F-10: second concurrent scanner must skip p_cd_inc via FOR UPDATE SKIP LOCKED / cooldown"
    );

    // A2: NetworkError triggers `ZaloPayAdapter::query_order` client retry policy
    // (`execute_with_retry`: 1 initial + `ZaloPayConfig::mock_default().max_retries` = 4 transport
    // attempts per single service-level claim). Across 2 concurrent scanners at the same `t0`,
    // only 1 scanner claims the row (attempts == 1, transport calls == 1 + max_retries, NOT 2x).
    let single_network_error_calls = ZaloPayConfig::mock_default().max_retries as usize + 1;
    let p_cd = svc
        .create_payment(expired_zalopay_input("f10-cd", "buyer-f10-a", 290_000))
        .await
        .expect("create p_cd");
    mock.set_order_outcome(
        &p_cd.payment.provider_order_code,
        MockBehavior::NetworkError("zalopay down f10".to_string()),
    );

    let (r1, r2) = tokio::join!(
        svc.scan_expired_payments_at(t0, cooldown),
        svc.scan_expired_payments_at(t0, cooldown),
    );
    assert_eq!(r1.expect("scanner replica 1"), 0);
    assert_eq!(r2.expect("scanner replica 2"), 0);

    let att_after_scanners: i32 =
        sqlx::query_scalar("SELECT provider_check_attempts FROM payments WHERE id = $1")
            .bind(p_cd.payment.id)
            .fetch_one(&db.pool)
            .await
            .expect("read attempts after concurrent scanners");
    assert_eq!(
        att_after_scanners, 1,
        "F-10: two concurrent scanners must claim once and burn strictly 1 attempt"
    );
    assert_eq!(
        mock.query_order_calls(&p_cd.payment.provider_order_code),
        single_network_error_calls,
        "F-10: single claimed NetworkError query_order executes 1 + max_retries ({single_network_error_calls}) transport attempts; second scanner must skip row"
    );
    assert_eq!(
        mock.query_order_calls(&p_cd_inc.payment.provider_order_code),
        1,
        "F-10: p_cd_inc already checked at t0 must remain skipped inside cooldown"
    );

    // Two immediate order-watchdog calls within the 15s cooldown -> Unavailable (ZALOPAY_QUERY_COOLDOWN),
    // 0 additional attempts burned.
    for call_idx in 1..=2 {
        let err = grpc
            .cancel_payment(grpc_req(
                pb::CancelPaymentRequest {
                    payment_id: p_cd.payment.id.to_string(),
                    order_group_id: p_cd.payment.order_group_id.clone(),
                    reason: "Payment expired".to_string(),
                    expiry_watchdog: true,
                },
                &svc_tok,
            ))
            .await
            .expect_err("watchdog within cooldown must defer");
        assert_eq!(err.code(), Code::Unavailable);
        assert!(
            err.message().contains("ZALOPAY_QUERY_COOLDOWN"),
            "call {call_idx} expected ZALOPAY_QUERY_COOLDOWN, got: {}",
            err.message()
        );
    }

    let att_after_cooldown_calls: i32 =
        sqlx::query_scalar("SELECT provider_check_attempts FROM payments WHERE id = $1")
            .bind(p_cd.payment.id)
            .fetch_one(&db.pool)
            .await
            .expect("read attempts after cooldown calls");
    assert_eq!(
        att_after_cooldown_calls, 1,
        "F-10: watchdog calls inside cooldown must NOT increment provider_check_attempts"
    );

    // After cooldown elapses -> watchdog increments cleanly from 1 to 2.
    sqlx::query(
        "UPDATE payments SET provider_last_checked_at = NOW() - INTERVAL '20 seconds' WHERE id = $1",
    )
    .bind(p_cd.payment.id)
    .execute(&db.pool)
    .await
    .expect("backdate p_cd last_checked_at");

    let err_after_cd = grpc
        .cancel_payment(grpc_req(
            pb::CancelPaymentRequest {
                payment_id: p_cd.payment.id.to_string(),
                order_group_id: p_cd.payment.order_group_id.clone(),
                reason: "Payment expired".to_string(),
                expiry_watchdog: true,
            },
            &svc_tok,
        ))
        .await
        .expect_err("watchdog after cooldown must defer and increment");
    assert_eq!(err_after_cd.code(), Code::Unavailable);
    assert!(
        err_after_cd.message().contains("ZALOPAY_QUERY_UNREACHABLE"),
        "expected ZALOPAY_QUERY_UNREACHABLE, got: {}",
        err_after_cd.message()
    );

    let att_after_interval: i32 =
        sqlx::query_scalar("SELECT provider_check_attempts FROM payments WHERE id = $1")
            .bind(p_cd.payment.id)
            .fetch_one(&db.pool)
            .await
            .expect("read attempts after interval");
    assert_eq!(att_after_interval, 2);

    // Immediate scanner tick right after watchdog updated last_checked_at -> skipped by cooldown!
    assert_eq!(
        svc.scan_expired_payments()
            .await
            .expect("scanner throttled"),
        0
    );
    let att_after_throttled_scan: i32 =
        sqlx::query_scalar("SELECT provider_check_attempts FROM payments WHERE id = $1")
            .bind(p_cd.payment.id)
            .fetch_one(&db.pool)
            .await
            .expect("read attempts after throttled scan");
    assert_eq!(
        att_after_throttled_scan, 2,
        "F-10: scanner running immediately after watchdog must respect cooldown"
    );

    // --- Part B: Reopening late sweep resets provider_check_attempts = 0 -> 60s backoff (not 3600s) ---
    // The watchdog NetworkError above left the shared breaker open; wait out its 25ms open window.
    tokio::time::sleep(Duration::from_millis(35)).await;
    let p_bo = svc
        .create_payment(expired_zalopay_input("f10-backoff", "buyer-f10-b", 380_000))
        .await
        .expect("create p_bo");
    mock.set_order_outcome(
        &p_bo.payment.provider_order_code,
        MockBehavior::NetworkError("zalopay down backoff".to_string()),
    );

    // Isolate p_bo escalation by advancing clock past p_cd as well; only assert on p_bo.
    let mut now = Utc::now() + ChronoDuration::minutes(1);
    for _ in 0..ZALOPAY_EXPIRY_QUERY_MAX_ATTEMPTS {
        let _ = svc
            .scan_expired_payments_at(now, cooldown)
            .await
            .expect("escalate p_bo");
        now += step;
    }

    let resp_bo = grpc
        .cancel_payment(grpc_req(
            pb::CancelPaymentRequest {
                payment_id: p_bo.payment.id.to_string(),
                order_group_id: p_bo.payment.order_group_id.clone(),
                reason: "Payment expired".to_string(),
                expiry_watchdog: true,
            },
            &svc_tok,
        ))
        .await
        .expect("watchdog cancel on escalated p_bo must succeed")
        .into_inner();
    assert_eq!(
        resp_bo.payment.expect("payment bo").status,
        pb::PaymentStatus::Cancelled as i32
    );

    let (st_bo, final_bo, att_bo): (String, Option<String>, i32) = sqlx::query_as(
        "SELECT status, provider_final_status, provider_check_attempts FROM payments WHERE id = $1",
    )
    .bind(p_bo.payment.id)
    .fetch_one(&db.pool)
    .await
    .expect("read p_bo post-cancel");
    assert_eq!(st_bo, "cancelled");
    assert_eq!(final_bo, None);
    assert_eq!(att_bo, 0);

    // First post-cancel late sweep while ZaloPay still errors -> attempts=1 and backoff=60s (NOT 3600s!).
    let t_sweep = Utc::now();
    let sweep_stats = svc
        .scan_unsettled_zalopay_payments_with_options(t_sweep, ChronoDuration::hours(24), 25, 60)
        .await
        .expect("first post-cancel late sweep");
    assert_eq!(sweep_stats.claimed, 1);
    assert_eq!(sweep_stats.retried, 1);

    let (att_post_sweep, next_check_post_sweep): (i32, Option<DateTime<Utc>>) = sqlx::query_as(
        "SELECT provider_check_attempts, provider_next_check_at FROM payments WHERE id = $1",
    )
    .bind(p_bo.payment.id)
    .fetch_one(&db.pool)
    .await
    .expect("read p_bo after first late sweep");
    assert_eq!(
        att_post_sweep, 1,
        "F-10: first late sweep must start at attempt 1, not 11"
    );
    let next_at = next_check_post_sweep.expect("provider_next_check_at must be scheduled");
    assert_eq!(
        (next_at - t_sweep).num_seconds(),
        60,
        "F-10: first late sweep backoff must be 60s, not 3600s"
    );

    db.cleanup().await;
}
