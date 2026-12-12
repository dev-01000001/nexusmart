mod common;

use std::time::Duration;

use chrono::{Duration as ChronoDuration, Utc};
use serde_json::json;
use sqlx::postgres::PgPoolOptions;
use sqlx::{Executor, PgPool};
use tokio::sync::OnceCell;
use tonic::metadata::MetadataValue;
use tonic::Code;
use uuid::Uuid;

use nexusmart_payment::config::{Config, VietQrMode};
use nexusmart_payment::domain::{
    CreatePaymentInput, PaymentMethod, ShopAllocationInput, PROVIDER_FINAL_STATUS_MANUAL_REVIEW,
    PROVIDER_FINAL_STATUS_PAID_CONFIRMED, ZALOPAY_EXPIRY_QUERY_MAX_ATTEMPTS,
    ZALOPAY_EXPIRY_QUERY_MIN_COOLDOWN_SECS,
};
use nexusmart_payment::grpc::pb::payment_service_server::PaymentService as PaymentServiceGrpcTrait;
use nexusmart_payment::grpc::{pb, PaymentGrpcServer};
use nexusmart_payment::metrics::Metrics;
use nexusmart_payment::service::PaymentService;
use nexusmart_payment::vietqr::CircuitBreaker;
use nexusmart_payment::zalopay::{MockBehavior, MockZaloPay, ZaloPayAdapter};

const TEST_WEBHOOK_SECRET: &str = "pg-cancel-watchdog-secret";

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
                sqlx::query("SELECT pg_advisory_lock(88442214)")
                    .execute(&mut *conn)
                    .await
                    .expect("advisory lock");
                sqlx::query("CREATE EXTENSION IF NOT EXISTS pgcrypto")
                    .execute(&mut *conn)
                    .await
                    .expect("create pgcrypto");
                sqlx::query("SELECT pg_advisory_unlock(88442214)")
                    .execute(&mut *conn)
                    .await
                    .expect("advisory unlock");
                drop(conn);
                base.close().await;
            })
            .await;

        let schema = format!("paywdcancel_{}", Uuid::new_v4().simple());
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

fn buyer_jwt(user_id: &str) -> String {
    let now = Utc::now().timestamp();
    common::sign_user_jwt(json!({
        "sub": user_id,
        "role": "buyer",
        "iat": now,
        "exp": now + 300,
    }))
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
fn test_order_service_and_buyer_jwts_authenticate_for_cancel_payment() {
    let auth = common::test_auth();

    let svc_req = grpc_req((), &order_service_jwt());
    let svc_caller = auth
        .authenticate(svc_req.metadata(), "CancelPayment")
        .expect("order-service JWT must authenticate for CancelPayment");
    assert!(svc_caller.is_service);
    assert_eq!(svc_caller.service, "order-service");
    assert_eq!(svc_caller.role, "service");

    let buyer_req = grpc_req((), &buyer_jwt("buyer-wd-d"));
    let buyer_caller = auth
        .authenticate(buyer_req.metadata(), "CancelPayment")
        .expect("buyer JWT must authenticate for CancelPayment");
    assert!(!buyer_caller.is_service);
    assert_eq!(buyer_caller.user_id, "buyer-wd-d");
    assert_eq!(buyer_caller.role, "buyer");
}

fn expired_zalopay_input(tag: &str, buyer_id: &str, amount_vnd: i64) -> CreatePaymentInput {
    let ord = format!("ord-wd-{tag}-{}", Uuid::new_v4());
    CreatePaymentInput {
        order_group_id: format!("grp-wd-{tag}-{}", Uuid::new_v4()),
        order_id: ord.clone(),
        user_id: buyer_id.to_string(),
        amount_vnd,
        method: PaymentMethod::ZaloPay,
        shop_allocations: vec![ShopAllocationInput {
            order_id: Some(ord),
            order_code: None,
            shop_id: "shop-wd".to_string(),
            subtotal_vnd: amount_vnd,
            commission_vnd: 10_000,
            shipping_fee_vnd: 0,
            platform_discount_vnd: 0,
            sales_channel: "STOREFRONT".to_string(),
            storefront_shop_id: "shop-wd".to_string(),
        }],
        expires_at: Some(Utc::now() - ChronoDuration::minutes(5)),
        idempotency_key: Some(format!("idem-wd-{tag}-{}", Uuid::new_v4())),
        supersede_previous: false,
        sales_channel: "STOREFRONT".to_string(),
        storefront_shop_id: "shop-wd".to_string(),
        trace_id: Uuid::new_v4().simple().to_string(),
    }
}

/// UC-PAY06: Verifies both `expiry_watchdog = true` and `expiry_watchdog = false` branches of
/// `CancelPayment` over gRPC + Postgres:
/// - A: `expiry_watchdog = true` defers with `Unavailable` on attempts 1..9 (payment stays
///   `pending`), then at ceiling (attempt 10) enqueues `reconciliation_queue`, cancels to
///   `cancelled`, and leaves F3 late sweep active so late recovery queues a `late_payment` refund
///   while preserving the manual-review queue entry.
/// - B: Payment already escalated to `provider_final_status = 'manual_review'` by
///   `scan_expired_payments` is immediately cancellable by `expiry_watchdog = true` so order
///   inventory is released, F3 late sweep still recovers late money, and the existing
///   `reconciliation_queue` row stays intact.
/// - C: When ZaloPay recovers before ceiling, `expiry_watchdog = true` confirms instead of cancelling.
/// - D: `expiry_watchdog = false` (manual buyer/admin cancel) still cancels immediately on gateway error.
#[tokio::test]
async fn pg_uc_pay06_cancel_payment_expiry_watchdog_defers_and_manual_cancels_immediately() {
    let Some(db) = TestDb::setup(
        "pg_uc_pay06_cancel_payment_expiry_watchdog_defers_and_manual_cancels_immediately",
    )
    .await
    else {
        return;
    };
    let (svc, grpc, mock) = db.service_with_mock();
    let svc_tok = order_service_jwt();

    // --- Subcase A: Watchdog reaches ceiling directly -> defers 1..9 (Unavailable), cancels at 10 + late sweep ---
    let p_a = svc
        .create_payment(expired_zalopay_input("subA", "buyer-wd-a", 310_000))
        .await
        .expect("create payment A");
    mock.set_order_outcome(
        &p_a.payment.provider_order_code,
        MockBehavior::NetworkError("zalopay down subA".to_string()),
    );

    for tick in 1..ZALOPAY_EXPIRY_QUERY_MAX_ATTEMPTS {
        let err = grpc
            .cancel_payment(grpc_req(
                pb::CancelPaymentRequest {
                    payment_id: p_a.payment.id.to_string(),
                    order_group_id: p_a.payment.order_group_id.clone(),
                    reason: "Payment expired".to_string(),
                    expiry_watchdog: true,
                },
                &svc_tok,
            ))
            .await
            .expect_err("watchdog cancel below ceiling must return Unavailable");
        assert_eq!(
            err.code(),
            Code::Unavailable,
            "tick {tick} must be Unavailable"
        );

        let (status, attempts, final_status): (String, i32, Option<String>) = sqlx::query_as(
            "SELECT status, provider_check_attempts, provider_final_status FROM payments WHERE id = $1",
        )
        .bind(p_a.payment.id)
        .fetch_one(&db.pool)
        .await
        .expect("query payment A");
        assert_eq!(status, "pending");
        assert_eq!(attempts, tick);
        assert_eq!(final_status, None);

        // Simulate real watchdog interval (> cooldown) before next tick (F-10).
        sqlx::query(
            "UPDATE payments SET provider_last_checked_at = NOW() - INTERVAL '20 seconds' WHERE id = $1",
        )
        .bind(p_a.payment.id)
        .execute(&db.pool)
        .await
        .expect("backdate last_checked_at for next simulated tick");
    }

    let failed_before: i64 = sqlx::query_scalar(
        "SELECT COUNT(*)::BIGINT FROM outbox_events WHERE event_type = 'payment.failed' AND payload->>'payment_id' = $1",
    )
    .bind(p_a.payment.id.to_string())
    .fetch_one(&db.pool)
    .await
    .expect("count payment.failed before ceiling");
    assert_eq!(failed_before, 0);

    // Tick MAX_ATTEMPTS: hits ceiling -> enqueues reconciliation_queue, cancels payment so order releases stock.
    let resp_a = grpc
        .cancel_payment(grpc_req(
            pb::CancelPaymentRequest {
                payment_id: p_a.payment.id.to_string(),
                order_group_id: p_a.payment.order_group_id.clone(),
                reason: "Payment expired".to_string(),
                expiry_watchdog: true,
            },
            &svc_tok,
        ))
        .await
        .expect("watchdog cancel at ceiling must proceed with F3 cancel")
        .into_inner();
    assert_eq!(
        resp_a.payment.expect("payment").status,
        pb::PaymentStatus::Cancelled as i32
    );

    let (status_a, attempts_a, final_a): (String, i32, Option<String>) = sqlx::query_as(
        "SELECT status, provider_check_attempts, provider_final_status FROM payments WHERE id = $1",
    )
    .bind(p_a.payment.id)
    .fetch_one(&db.pool)
    .await
    .expect("query payment A after cancel");
    assert_eq!(status_a, "cancelled");
    assert_eq!(
        attempts_a, 0,
        "F-10: reopening late sweep on ceiling cancel must reset provider_check_attempts to 0 for fresh 60s backoff"
    );
    assert_eq!(
        final_a, None,
        "provider_final_status must remain NULL so F3 late sweep stays active"
    );

    let queue_a: Vec<(String, String, String)> = sqlx::query_as(
        "SELECT provider_tx_id, reason, resolution_status FROM reconciliation_queue WHERE expected_payment_id = $1",
    )
    .bind(p_a.payment.id)
    .fetch_all(&db.pool)
    .await
    .expect("query reconciliation_queue A");
    assert_eq!(queue_a.len(), 1);
    assert_eq!(
        queue_a[0],
        (
            format!(
                "zalopay-expiry-unreachable:{}",
                p_a.payment.provider_order_code
            ),
            "zalopay_expiry_query_unreachable".to_string(),
            "pending".to_string(),
        )
    );

    // Gateway recovers -> F3 late sweep discovers payment A was paid and queues late_payment refund;
    // manual reconciliation_queue row remains intact.
    tokio::time::sleep(Duration::from_millis(35)).await;
    mock.set_order_outcome(
        &p_a.payment.provider_order_code,
        MockBehavior::return_code(1),
    );
    let sweep_a = svc
        .scan_unsettled_zalopay_payments()
        .await
        .expect("F3 late sweep A");
    assert_eq!(sweep_a.late_refunds_queued, 1);

    let queue_a_after: i64 = sqlx::query_scalar(
        "SELECT COUNT(*)::BIGINT FROM reconciliation_queue WHERE expected_payment_id = $1 AND resolution_status = 'pending'",
    )
    .bind(p_a.payment.id)
    .fetch_one(&db.pool)
    .await
    .expect("reconciliation_queue A still preserved");
    assert_eq!(queue_a_after, 1);

    // --- Subcase B: Scanner already escalated to manual_review -> watchdog cancels cleanly & keeps queue + late sweep ---
    let p_b = svc
        .create_payment(expired_zalopay_input("subB", "buyer-wd-b", 270_000))
        .await
        .expect("create payment B");
    mock.set_order_outcome(
        &p_b.payment.provider_order_code,
        MockBehavior::NetworkError("zalopay down subB".to_string()),
    );
    let cooldown = ChronoDuration::seconds(ZALOPAY_EXPIRY_QUERY_MIN_COOLDOWN_SECS);
    let step = ChronoDuration::seconds(ZALOPAY_EXPIRY_QUERY_MIN_COOLDOWN_SECS + 1);
    let mut scan_now = Utc::now();
    for _ in 0..ZALOPAY_EXPIRY_QUERY_MAX_ATTEMPTS {
        assert_eq!(
            svc.scan_expired_payments_at(scan_now, cooldown)
                .await
                .expect("scan B"),
            0
        );
        scan_now += step;
    }
    let (st_b_pre, final_b_pre): (String, Option<String>) =
        sqlx::query_as("SELECT status, provider_final_status FROM payments WHERE id = $1")
            .bind(p_b.payment.id)
            .fetch_one(&db.pool)
            .await
            .expect("query payment B pre-cancel");
    assert_eq!(st_b_pre, "pending");
    assert_eq!(
        final_b_pre.as_deref(),
        Some(PROVIDER_FINAL_STATUS_MANUAL_REVIEW)
    );

    let resp_b = grpc
        .cancel_payment(grpc_req(
            pb::CancelPaymentRequest {
                payment_id: p_b.payment.id.to_string(),
                order_group_id: p_b.payment.order_group_id.clone(),
                reason: "Payment expired".to_string(),
                expiry_watchdog: true,
            },
            &svc_tok,
        ))
        .await
        .expect("watchdog cancel on manual_review payment must succeed")
        .into_inner();
    assert_eq!(
        resp_b.payment.expect("payment B").status,
        pb::PaymentStatus::Cancelled as i32
    );

    let (attempts_b_post, final_b_post): (i32, Option<String>) = sqlx::query_as(
        "SELECT provider_check_attempts, provider_final_status FROM payments WHERE id = $1",
    )
    .bind(p_b.payment.id)
    .fetch_one(&db.pool)
    .await
    .expect("query payment B post-cancel");
    assert_eq!(
        attempts_b_post, 0,
        "F-10: reopening late sweep from manual_review must reset provider_check_attempts to 0"
    );
    assert_eq!(
        final_b_post, None,
        "provider_final_status must be cleared to NULL so F3 late sweep runs"
    );

    let queue_b_cnt: i64 = sqlx::query_scalar(
        "SELECT COUNT(*)::BIGINT FROM reconciliation_queue WHERE expected_payment_id = $1 AND resolution_status = 'pending'",
    )
    .bind(p_b.payment.id)
    .fetch_one(&db.pool)
    .await
    .expect("reconciliation_queue B preserved");
    assert_eq!(queue_b_cnt, 1);

    tokio::time::sleep(Duration::from_millis(35)).await;
    mock.set_order_outcome(
        &p_b.payment.provider_order_code,
        MockBehavior::return_code(1),
    );
    let sweep_b = svc
        .scan_unsettled_zalopay_payments()
        .await
        .expect("F3 late sweep B");
    assert_eq!(sweep_b.late_refunds_queued, 1);

    // --- Subcase C: Recovery before ceiling -> watchdog confirms payment and returns AlreadyExists ---
    let p_c = svc
        .create_payment(expired_zalopay_input("subC", "buyer-wd-c", 190_000))
        .await
        .expect("create payment C");
    mock.set_order_outcome(
        &p_c.payment.provider_order_code,
        MockBehavior::NetworkError("transient subC".to_string()),
    );
    let err_c1 = grpc
        .cancel_payment(grpc_req(
            pb::CancelPaymentRequest {
                payment_id: p_c.payment.id.to_string(),
                order_group_id: p_c.payment.order_group_id.clone(),
                reason: "Payment expired".to_string(),
                expiry_watchdog: true,
            },
            &svc_tok,
        ))
        .await
        .expect_err("first tick must defer");
    assert_eq!(err_c1.code(), Code::Unavailable);

    tokio::time::sleep(Duration::from_millis(35)).await;
    mock.set_order_outcome(
        &p_c.payment.provider_order_code,
        MockBehavior::return_code(1),
    );
    let err_c2 = grpc
        .cancel_payment(grpc_req(
            pb::CancelPaymentRequest {
                payment_id: p_c.payment.id.to_string(),
                order_group_id: p_c.payment.order_group_id.clone(),
                reason: "Payment expired".to_string(),
                expiry_watchdog: true,
            },
            &svc_tok,
        ))
        .await
        .expect_err("recovered paid payment must return Conflict/AlreadyExists");
    assert_eq!(err_c2.code(), Code::AlreadyExists);

    let (st_c, final_c): (String, Option<String>) =
        sqlx::query_as("SELECT status, provider_final_status FROM payments WHERE id = $1")
            .bind(p_c.payment.id)
            .fetch_one(&db.pool)
            .await
            .expect("query payment C");
    assert_eq!(st_c, "succeeded");
    assert_eq!(
        final_c.as_deref(),
        Some(PROVIDER_FINAL_STATUS_PAID_CONFIRMED)
    );

    // --- Subcase D: Manual buyer cancel (`expiry_watchdog = false`) still cancels immediately ---
    let p_d = svc
        .create_payment(expired_zalopay_input("subD", "buyer-wd-d", 150_000))
        .await
        .expect("create payment D");
    mock.set_order_outcome(
        &p_d.payment.provider_order_code,
        MockBehavior::NetworkError("zalopay down manual cancel".to_string()),
    );
    // T17 v-14: buyer JWT must be rejected on CancelPayment; order-service invokes manual cancel on buyer's behalf.
    let buyer_err_d = grpc
        .cancel_payment(grpc_req(
            pb::CancelPaymentRequest {
                payment_id: p_d.payment.id.to_string(),
                order_group_id: String::new(),
                reason: "Buyer direct cancel".to_string(),
                expiry_watchdog: false,
            },
            &buyer_jwt("buyer-wd-d"),
        ))
        .await
        .unwrap_err();
    assert_eq!(buyer_err_d.code(), tonic::Code::PermissionDenied);

    let resp_d = grpc
        .cancel_payment(grpc_req(
            pb::CancelPaymentRequest {
                payment_id: p_d.payment.id.to_string(),
                order_group_id: String::new(),
                reason: "Buyer manual cancel".to_string(),
                expiry_watchdog: false,
            },
            &order_service_jwt(),
        ))
        .await
        .expect("order-service manual cancel with expiry_watchdog=false must succeed immediately")
        .into_inner();
    assert_eq!(
        resp_d.payment.expect("payment D").status,
        pb::PaymentStatus::Cancelled as i32
    );

    assert!(svc.get_ledger_summary(None).await.unwrap().is_balanced);
    db.cleanup().await;
}
