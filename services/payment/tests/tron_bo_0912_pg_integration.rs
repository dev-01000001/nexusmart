mod common;

use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use axum::extract::Path as AxumPath;
use axum::http::HeaderMap;
use axum::routing::{get, post};
use axum::{Json, Router};
use base64::engine::general_purpose::STANDARD;
use base64::Engine;
use chrono::{Duration as ChronoDuration, Utc};
use serde_json::{json, Value};
use sqlx::postgres::PgPoolOptions;
use sqlx::{Executor, PgPool};
use tokio::net::TcpListener;
use tokio::sync::OnceCell;
use uuid::Uuid;

use nexusmart_payment::config::{AppEnv, Config, VietQrMode, ZaloPayConfig, ZaloPayMode};
use nexusmart_payment::domain::{
    vn_today, CreatePaymentInput, CreateRefundInput, ListSellerLedgerFilter, PaymentMethod,
    ReconciliationActionKind, RecordReturnShippingFeeInput, ResolveReconciliationInput,
    ReturnFeeBearer, ShopAllocationInput, UpdatePaymentMethodConfigInput,
};
use nexusmart_payment::error::PaymentError;
use nexusmart_payment::metrics::Metrics;
use nexusmart_payment::secretbox::SecretBox;
use nexusmart_payment::service::{PaymentService, ZaloPayCallbackOutcome};
use nexusmart_payment::webhook_security::IncomingWebhookPayload;
use nexusmart_payment::workers::{run_reconciliation_backfill_tick, ReconciliationBackoffTracker};
use nexusmart_payment::zalopay::{
    compute_callback_mac, compute_query_order_mac, MockBehavior, MockZaloPay, ZaloPayAdapter,
    ZaloPayCallbackRequest, ZALOPAY_RETURN_FAIL, ZALOPAY_RETURN_SUCCESS,
};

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
                sqlx::query("SELECT pg_advisory_lock(88442299)")
                    .execute(&mut *conn)
                    .await
                    .expect("advisory lock");
                sqlx::query("CREATE EXTENSION IF NOT EXISTS pgcrypto")
                    .execute(&mut *conn)
                    .await
                    .expect("create pgcrypto");
                sqlx::query("SELECT pg_advisory_unlock(88442299)")
                    .execute(&mut *conn)
                    .await
                    .expect("advisory unlock");
                drop(conn);
                base.close().await;
            })
            .await;

        let schema = format!("paytb0912_{}", Uuid::new_v4().simple());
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
        cfg.webhook_secret = "pg-tron-bo-0912-webhook-secret".to_string();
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
    ship: i64,
) -> Vec<ShopAllocationInput> {
    vec![ShopAllocationInput {
        order_id: Some(order_id.to_string()),
        order_code: Some(format!(
            "NM-20261209-{}",
            &order_id[..order_id.len().min(8)]
        )),
        shop_id: shop_id.to_string(),
        subtotal_vnd: subtotal,
        commission_vnd: 0,
        shipping_fee_vnd: ship,
        platform_discount_vnd: 0,
        sales_channel: "STOREFRONT".to_string(),
        storefront_shop_id: shop_id.to_string(),
    }]
}

// =============================================================================
// PG Test 1: UC-A13 Encrypted Credentials, Nonces, Audit, DB > Env, Wrong Key
// =============================================================================

#[tokio::test]
async fn pg_a13_encrypted_credentials_persistence_nonces_audit_db_over_env_and_wrong_key() {
    let Some(db) = TestDb::setup("pg_a13_encrypted_credentials").await else {
        return;
    };

    let captured_api_keys: Arc<Mutex<Vec<String>>> = Arc::new(Mutex::new(Vec::new()));
    let cap = captured_api_keys.clone();
    let payos_server = Router::new().route(
        "/v2/payment-requests",
        post(
            move |headers: HeaderMap, Json(_body): Json<Value>| async move {
                let key = headers
                    .get("x-api-key")
                    .and_then(|v| v.to_str().ok())
                    .unwrap_or("")
                    .to_string();
                cap.lock().unwrap().push(key);
                Json(json!({
                    "code": "00",
                    "desc": "success",
                    "data": {
                        "qrCode": "000201PAYOSQR",
                        "checkoutUrl": "https://pay.payos.vn/web/pg-a13"
                    }
                }))
            },
        ),
    );
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    tokio::spawn(async move {
        let _ = axum::serve(listener, payos_server).await;
    });

    let mut cfg = db.base_config();
    cfg.vietqr_mode = VietQrMode::PayOs;
    cfg.payos_base_url = format!("http://{addr}");
    cfg.payos_client_id = "env-client-1111".into();
    cfg.payos_api_key = "env-api-key-2222".into();
    cfg.payos_checksum_key = "env-checksum-3333".into();
    cfg.external_max_retries = 0;

    let svc = PaymentService::new(db.pool.clone(), cfg.clone(), Metrics::new());

    // 1. Before any DB write -> uses env key.
    svc.create_payment(CreatePaymentInput {
        order_group_id: "grp-a13-1".into(),
        order_id: "ord-a13-1".into(),
        user_id: "buyer-a13".into(),
        amount_vnd: 100_000,
        method: PaymentMethod::VietQr,
        shop_allocations: single_alloc("ord-a13-1", "shop-a13", 100_000, 0),
        expires_at: None,
        idempotency_key: Some("checkout:grp-a13-1".into()),
        supersede_previous: false,
        sales_channel: "STOREFRONT".into(),
        storefront_shop_id: "shop-a13".into(),
        trace_id: "tr-a13-1".into(),
    })
    .await
    .unwrap();
    assert_eq!(
        captured_api_keys.lock().unwrap().as_slice(),
        &["env-api-key-2222".to_string()]
    );

    // 2. Write encrypted credentials via update_payment_method_config -> takes effect immediately!
    let secret_v1 = "db-live-payos-apikey-v1-a1b2";
    let mut creds_v1 = HashMap::new();
    creds_v1.insert("api_key".to_string(), secret_v1.to_string());
    let updated_v1 = svc
        .update_payment_method_config(UpdatePaymentMethodConfigInput {
            method: PaymentMethod::VietQr,
            enabled: true,
            min_order_vnd: 0,
            max_order_vnd: 0,
            expiry_minutes: 15,
            note: "rotate v1".into(),
            expected_version: 1,
            updated_by: "accountant-a13".into(),
            credentials: creds_v1,
        })
        .await
        .unwrap();
    assert_eq!(updated_v1.version, 2);
    assert!(updated_v1.credentials_updated_at.is_some());
    assert_eq!(
        updated_v1
            .credential_previews
            .0
            .get("api_key")
            .map(String::as_str),
        Some("••••a1b2")
    );
    assert!(!format!("{updated_v1:?}").contains(secret_v1));

    let (ct1, n1): (Vec<u8>, Vec<u8>) = sqlx::query_as(
        "SELECT credentials_ciphertext, credentials_nonce FROM payment_method_configs WHERE method = 'VIETQR'",
    )
    .fetch_one(&db.pool)
    .await
    .unwrap();
    assert_eq!(n1.len(), 12);
    assert!(!String::from_utf8_lossy(&ct1).contains(secret_v1));

    // Next payment uses DB key immediately without restart!
    svc.create_payment(CreatePaymentInput {
        order_group_id: "grp-a13-2".into(),
        order_id: "ord-a13-2".into(),
        user_id: "buyer-a13".into(),
        amount_vnd: 100_000,
        method: PaymentMethod::VietQr,
        shop_allocations: single_alloc("ord-a13-2", "shop-a13", 100_000, 0),
        expires_at: None,
        idempotency_key: Some("checkout:grp-a13-2".into()),
        supersede_previous: false,
        sales_channel: "STOREFRONT".into(),
        storefront_shop_id: "shop-a13".into(),
        trace_id: "tr-a13-2".into(),
    })
    .await
    .unwrap();
    assert_eq!(
        captured_api_keys.lock().unwrap().last().map(String::as_str),
        Some(secret_v1)
    );

    // 3. Updating non-credential field with empty credentials map preserves existing DB credentials.
    let updated_v2 = svc
        .update_payment_method_config(UpdatePaymentMethodConfigInput {
            method: PaymentMethod::VietQr,
            enabled: true,
            min_order_vnd: 10_000,
            max_order_vnd: 0,
            expiry_minutes: 20,
            note: "update expiry only".into(),
            expected_version: 2,
            updated_by: "ops-a13".into(),
            credentials: HashMap::new(),
        })
        .await
        .unwrap();
    assert_eq!(updated_v2.version, 3);
    assert_eq!(
        updated_v2
            .credential_previews
            .0
            .get("api_key")
            .map(String::as_str),
        Some("••••a1b2")
    );

    // 4. Second credential write generates a DIFFERENT random nonce and logs write-only audit row.
    let secret_v2 = "db-live-payos-apikey-v2-c3d4";
    let mut creds_v2 = HashMap::new();
    creds_v2.insert("api_key".to_string(), secret_v2.to_string());
    svc.update_payment_method_config(UpdatePaymentMethodConfigInput {
        method: PaymentMethod::VietQr,
        enabled: true,
        min_order_vnd: 10_000,
        max_order_vnd: 0,
        expiry_minutes: 20,
        note: "rotate v2".into(),
        expected_version: 3,
        updated_by: "admin-a13".into(),
        credentials: creds_v2,
    })
    .await
    .unwrap();

    let (_, n2): (Vec<u8>, Vec<u8>) = sqlx::query_as(
        "SELECT credentials_ciphertext, credentials_nonce FROM payment_method_configs WHERE method = 'VIETQR'",
    )
    .fetch_one(&db.pool)
    .await
    .unwrap();
    assert_ne!(
        n1, n2,
        "subsequent write must generate a fresh random nonce"
    );

    let audit_rows: Vec<(String, String, Vec<String>, Value)> = sqlx::query_as(
        "SELECT method, updated_by, updated_keys, credential_previews FROM payment_credential_audit_logs ORDER BY created_at ASC",
    )
    .fetch_all(&db.pool)
    .await
    .unwrap();
    assert_eq!(audit_rows.len(), 2);
    assert_eq!(audit_rows[0].1, "accountant-a13");
    assert_eq!(audit_rows[1].1, "admin-a13");
    let audit_dump = format!("{audit_rows:?}");
    assert!(!audit_dump.contains(secret_v1));
    assert!(!audit_dump.contains(secret_v2));

    // 5. Wrong PAYMENT_CREDENTIALS_KEY fails decryption with clear error (never silently falls back).
    let wrong_box =
        SecretBox::from_base64(&STANDARD.encode([0x99; 32]), "PAYMENT_CREDENTIALS_KEY").unwrap();
    let svc_wrong = svc.clone().with_secret_box(Some(wrong_box));
    let dec_err = svc_wrong.effective_vietqr().await.unwrap_err();
    assert!(dec_err.to_string().contains("CREDENTIALS_DECRYPT_FAILED"));

    db.cleanup().await;
}

// =============================================================================
// PG Test 2: UC-A14 Outbox Event Emitted on ALL Resolution Branches
// =============================================================================

#[tokio::test]
async fn pg_a14_reconciliation_resolved_outbox_on_all_branches() {
    let Some(db) = TestDb::setup("pg_a14_all_branches").await else {
        return;
    };
    let svc = PaymentService::new(db.pool.clone(), db.base_config(), Metrics::new());

    // Helper: create pending VietQR payment and push a mismatched webhook into reconciliation_queue.
    let make_queued =
        |svc: PaymentService, tag: &'static str, expected_amt: i64, actual_amt: i64| async move {
            let ord = format!("ord-a14-{tag}-{}", Uuid::new_v4());
            let p = svc
                .create_payment(CreatePaymentInput {
                    order_group_id: ord.clone(),
                    order_id: ord.clone(),
                    user_id: "buyer-a14".into(),
                    amount_vnd: expected_amt,
                    method: PaymentMethod::VietQr,
                    shop_allocations: single_alloc(&ord, "shop-a14", expected_amt, 0),
                    expires_at: None,
                    idempotency_key: Some(format!("checkout:{ord}")),
                    supersede_previous: false,
                    sales_channel: "STOREFRONT".into(),
                    storefront_shop_id: "shop-a14".into(),
                    trace_id: format!("tr-{tag}"),
                })
                .await
                .unwrap();
            let tx_id = format!("TX-A14-{tag}-{}", Uuid::new_v4());
            let raw = json!({
                "provider": "vietqr_mock",
                "provider_tx_id": tx_id,
                "payment_id": p.payment.id.to_string(),
                "order_id": ord,
                "amount_vnd": actual_amt,
                "status": "SUCCEEDED",
                "occurred_at": Utc::now().to_rfc3339(),
            });
            let payload: IncomingWebhookPayload = serde_json::from_value(raw.clone()).unwrap();
            svc.process_verified_webhook(payload, raw, "vietqr_mock", "tr-wh")
                .await
                .unwrap();
            let item = svc
                .list_reconciliation_queue(Some("pending"), 1, 100)
                .await
                .unwrap()
                .items
                .into_iter()
                .find(|i| i.provider_tx_id == tx_id)
                .expect("queued item");
            (p.payment.id, item)
        };

    // 1. SUSPEND -> 0 outbox events.
    let (p_susp, q_susp) = make_queued(svc.clone(), "susp", 100_000, 120_000).await;
    svc.resolve_reconciliation_item(ResolveReconciliationInput {
        item_id: q_susp.id,
        action: ReconciliationActionKind::Suspend,
        payment_id: Some(p_susp),
        note: "waiting bank".into(),
        idempotency_key: format!("idem-susp-{}", Uuid::new_v4()),
        trace_id: "tr-susp".into(),
        resolved_by: "acc-1".into(),
    })
    .await
    .unwrap();
    let cnt_after_susp: i64 = sqlx::query_scalar(
        "SELECT COUNT(*)::BIGINT FROM outbox_events WHERE event_type = 'payment.reconciliation.resolved'",
    )
    .fetch_one(&db.pool)
    .await
    .unwrap();
    assert_eq!(cnt_after_susp, 0, "SUSPEND must not emit resolved event");

    // 2. ASSIGN (overpaid) -> emits 1 event with action=ASSIGN, payment_id & refund_id.
    let assign_idem = format!("idem-assign-{}", Uuid::new_v4());
    let res_assign = svc
        .resolve_reconciliation_item(ResolveReconciliationInput {
            item_id: q_susp.id,
            action: ReconciliationActionKind::Assign,
            payment_id: Some(p_susp),
            note: "assign overpaid".into(),
            idempotency_key: assign_idem.clone(),
            trace_id: "tr-assign".into(),
            resolved_by: "acc-1".into(),
        })
        .await
        .unwrap();
    assert!(res_assign.refund.is_some());

    // Replay ASSIGN -> still 1 event.
    let replay_assign = svc
        .resolve_reconciliation_item(ResolveReconciliationInput {
            item_id: q_susp.id,
            action: ReconciliationActionKind::Assign,
            payment_id: Some(p_susp),
            note: "assign overpaid".into(),
            idempotency_key: assign_idem,
            trace_id: "tr-assign-replay".into(),
            resolved_by: "acc-1".into(),
        })
        .await
        .unwrap();
    assert!(replay_assign.already_resolved);

    // 3. LinkedPayment REFUND -> emits 2nd event.
    let (p_link, q_link) = make_queued(svc.clone(), "linkrf", 200_000, 150_000).await;
    let res_link = svc
        .resolve_reconciliation_item(ResolveReconciliationInput {
            item_id: q_link.id,
            action: ReconciliationActionKind::Refund,
            payment_id: Some(p_link),
            note: "refund partial".into(),
            idempotency_key: format!("idem-link-{}", Uuid::new_v4()),
            trace_id: "tr-link".into(),
            resolved_by: "acc-2".into(),
        })
        .await
        .unwrap();
    assert!(res_link.refund.is_some());

    // 4. MarkManualRefund (unmatched) -> emits 3rd event.
    let raw_unmatched = json!({
        "provider": "vietqr_mock",
        "provider_tx_id": format!("TX-A14-UNM-{}", Uuid::new_v4()),
        "amount_vnd": 99_000,
        "status": "SUCCEEDED",
        "reference": "WRONG-MEMO",
        "occurred_at": Utc::now().to_rfc3339(),
    });
    let payload_unmatched: IncomingWebhookPayload =
        serde_json::from_value(raw_unmatched.clone()).unwrap();
    svc.process_verified_webhook(payload_unmatched, raw_unmatched, "vietqr_mock", "tr-unm")
        .await
        .unwrap();
    let q_unm = svc
        .list_reconciliation_queue(Some("pending"), 1, 100)
        .await
        .unwrap()
        .items
        .into_iter()
        .find(|i| i.expected_payment_id.is_none())
        .expect("unmatched queue item");
    svc.resolve_reconciliation_item(ResolveReconciliationInput {
        item_id: q_unm.id,
        action: ReconciliationActionKind::Refund,
        payment_id: None,
        note: "FT-RETURN-MANUAL-99".into(),
        idempotency_key: format!("idem-unm-{}", Uuid::new_v4()),
        trace_id: "tr-unm-res".into(),
        resolved_by: "acc-3".into(),
    })
    .await
    .unwrap();

    let events: Vec<(String, Value)> = sqlx::query_as(
        "SELECT aggregate_id, payload FROM outbox_events WHERE event_type = 'payment.reconciliation.resolved' ORDER BY seq ASC",
    )
    .fetch_all(&db.pool)
    .await
    .unwrap();
    assert_eq!(
        events.len(),
        3,
        "all 3 terminal resolution branches must emit outbox event"
    );
    assert_eq!(events[0].0, q_susp.id.to_string());
    assert_eq!(events[0].1["action"], "ASSIGN");
    assert_eq!(events[1].0, q_link.id.to_string());
    assert_eq!(events[1].1["action"], "REFUND");
    assert_eq!(events[1].1["payment_id"], p_link.to_string());
    assert_eq!(events[2].0, q_unm.id.to_string());
    assert_eq!(events[2].1["action"], "REFUND");

    db.cleanup().await;
}

// =============================================================================
// PG Test 3: UC-PAY03 / UC-PAY07 Run Items, PayOS & ZaloPay Daily Recon, 7-Day Backfill
// =============================================================================

#[tokio::test]
async fn pg_pay03_pay07_run_items_payos_zalopay_reconciliation_and_7day_backfill() {
    let Some(db) = TestDb::setup("pg_pay03_pay07").await else {
        return;
    };

    // Setup loopback fake PayOS server for create + per-order status query.
    let paid_codes: Arc<Mutex<HashMap<String, (String, i64)>>> =
        Arc::new(Mutex::new(HashMap::new()));
    let paid_codes_srv = paid_codes.clone();
    let payos_router = Router::new()
        .route(
            "/v2/payment-requests",
            post(|| async {
                Json(json!({
                    "code": "00",
                    "desc": "success",
                    "data": {
                        "qrCode": "000201PAYOS",
                        "checkoutUrl": "https://pay.payos.vn/web/recon-test"
                    }
                }))
            }),
        )
        .route(
            "/v2/payment-requests/{code}",
            get(move |AxumPath(code): AxumPath<String>| async move {
                let entry = paid_codes_srv.lock().unwrap().get(&code).cloned();
                if let Some((tx_id, amount)) = entry {
                    Json(json!({
                        "code": "00",
                        "desc": "success",
                        "data": {
                            "id": tx_id,
                            "status": "PAID",
                            "amountPaid": amount,
                            "transactions": [{
                                "transactionDateTime": Utc::now().to_rfc3339()
                            }]
                        }
                    }))
                } else {
                    Json(json!({
                        "code": "00",
                        "desc": "success",
                        "data": {
                            "status": "PENDING",
                            "amountPaid": 0
                        }
                    }))
                }
            }),
        );
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    tokio::spawn(async move {
        let _ = axum::serve(listener, payos_router).await;
    });

    // Setup MockZaloPay for ZaloPay daily reconciliation.
    let zp_mock = MockZaloPay::new();
    let mut cfg = db.base_config();
    cfg.vietqr_mode = VietQrMode::PayOs;
    cfg.payos_base_url = format!("http://{addr}");
    cfg.payos_client_id = "cid-recon".into();
    cfg.payos_api_key = "akey-recon".into();
    cfg.payos_checksum_key = "ckey-recon".into();
    cfg.external_max_retries = 0;

    let svc = PaymentService::new(db.pool.clone(), cfg, Metrics::new())
        .with_zalopay(ZaloPayAdapter::new_mock(zp_mock.clone()));

    let today_vn = vn_today(Utc::now());

    // 1. Create a pending PayOS payment (missed webhook) and mark it PAID on fake PayOS server.
    let p_payos = svc
        .create_payment(CreatePaymentInput {
            order_group_id: "grp-payos-heal".into(),
            order_id: "ord-payos-heal".into(),
            user_id: "buyer-1".into(),
            amount_vnd: 180_000,
            method: PaymentMethod::VietQr,
            shop_allocations: single_alloc("ord-payos-heal", "shop-1", 180_000, 0),
            expires_at: None,
            idempotency_key: Some("checkout:grp-payos-heal".into()),
            supersede_previous: false,
            sales_channel: "STOREFRONT".into(),
            storefront_shop_id: "shop-1".into(),
            trace_id: "tr-payos".into(),
        })
        .await
        .unwrap();
    let payos_numeric = i64::from_str_radix(&p_payos.payment.provider_order_code[2..10], 16)
        .unwrap()
        .to_string();
    paid_codes
        .lock()
        .unwrap()
        .insert(payos_numeric, ("PAYOS-TX-HEAL-1".to_string(), 180_000));

    let payos_report = svc.run_reconciliation(today_vn, None).await.unwrap();
    assert_eq!(payos_report.run.run_type, "payos");
    assert_eq!(payos_report.run.status, "completed");
    assert_eq!(payos_report.run.matched_count, 1);
    assert_eq!(payos_report.run.auto_healed_count, 1);

    // 2. GetReconciliationRunItems returns the run + items cleanly; unknown run -> NotFound.
    let run_items = svc
        .get_reconciliation_run_items(payos_report.run.id, 1, 50)
        .await
        .unwrap();
    assert_eq!(run_items.run.id, payos_report.run.id);
    assert_eq!(run_items.total, 1);
    assert_eq!(run_items.items.len(), 1);
    assert_eq!(
        run_items.items[0].provider_tx_id.as_deref(),
        Some("PAYOS-TX-HEAL-1")
    );

    let missing_err = svc
        .get_reconciliation_run_items(Uuid::new_v4(), 1, 50)
        .await
        .unwrap_err();
    assert!(
        matches!(missing_err, PaymentError::NotFound(ref m) if m.contains("RECONCILIATION_RUN_NOT_FOUND"))
    );

    // 3. Create 2 ZaloPay payments: one paid at ZaloPay (auto-heal), one locally succeeded but
    //    unpaid at ZaloPay (missing_provider).
    let p_zp_heal = svc
        .create_payment(CreatePaymentInput {
            order_group_id: "grp-zp-heal".into(),
            order_id: "ord-zp-heal".into(),
            user_id: "buyer-1".into(),
            amount_vnd: 240_000,
            method: PaymentMethod::ZaloPay,
            shop_allocations: single_alloc("ord-zp-heal", "shop-1", 240_000, 0),
            expires_at: None,
            idempotency_key: Some("checkout:grp-zp-heal".into()),
            supersede_previous: false,
            sales_channel: "STOREFRONT".into(),
            storefront_shop_id: "shop-1".into(),
            trace_id: "tr-zp-1".into(),
        })
        .await
        .unwrap();
    zp_mock.set_order_outcome(
        &p_zp_heal.payment.provider_order_code,
        MockBehavior::ReturnCode {
            return_code: ZALOPAY_RETURN_SUCCESS,
            sub_return_code: 1,
            return_message: "success".into(),
            amount_vnd: Some(240_000),
            zp_trans_id: Some(9876543210),
            server_time: Some(Utc::now().timestamp_millis()),
            is_processing: Some(false),
        },
    );

    let p_zp_miss = svc
        .create_payment(CreatePaymentInput {
            order_group_id: "grp-zp-miss".into(),
            order_id: "ord-zp-miss".into(),
            user_id: "buyer-1".into(),
            amount_vnd: 150_000,
            method: PaymentMethod::ZaloPay,
            shop_allocations: single_alloc("ord-zp-miss", "shop-1", 150_000, 0),
            expires_at: None,
            idempotency_key: Some("checkout:grp-zp-miss".into()),
            supersede_previous: false,
            sales_channel: "STOREFRONT".into(),
            storefront_shop_id: "shop-1".into(),
            trace_id: "tr-zp-2".into(),
        })
        .await
        .unwrap();
    sqlx::query("UPDATE payments SET status = 'succeeded', paid_at = NOW(), provider_tx_id = '999999' WHERE id = $1")
        .bind(p_zp_miss.payment.id)
        .execute(&db.pool)
        .await
        .unwrap();
    zp_mock.set_order_outcome(
        &p_zp_miss.payment.provider_order_code,
        MockBehavior::return_code(ZALOPAY_RETURN_FAIL),
    );

    // 3b. Expired local ZaloPay payment that was actually paid at ZaloPay -> LatePaymentRefund
    //     MUST populate provider_m_refund_id & provider_status='pending' so the ZaloPay refund
    //     poller dispatches wallet refund automatically.
    let p_zp_late = svc
        .create_payment(CreatePaymentInput {
            order_group_id: "grp-zp-late".into(),
            order_id: "ord-zp-late".into(),
            user_id: "buyer-1".into(),
            amount_vnd: 135_000,
            method: PaymentMethod::ZaloPay,
            shop_allocations: single_alloc("ord-zp-late", "shop-1", 135_000, 0),
            expires_at: None,
            idempotency_key: Some("checkout:grp-zp-late".into()),
            supersede_previous: false,
            sales_channel: "STOREFRONT".into(),
            storefront_shop_id: "shop-1".into(),
            trace_id: "tr-zp-3".into(),
        })
        .await
        .unwrap();
    sqlx::query("UPDATE payments SET status = 'expired' WHERE id = $1")
        .bind(p_zp_late.payment.id)
        .execute(&db.pool)
        .await
        .unwrap();
    zp_mock.set_order_outcome(
        &p_zp_late.payment.provider_order_code,
        MockBehavior::ReturnCode {
            return_code: ZALOPAY_RETURN_SUCCESS,
            sub_return_code: 1,
            return_message: "success".into(),
            amount_vnd: Some(135_000),
            zp_trans_id: Some(9876543299),
            server_time: Some(Utc::now().timestamp_millis()),
            is_processing: Some(false),
        },
    );

    let zp_report = svc
        .run_zalopay_reconciliation(today_vn, None)
        .await
        .unwrap();
    assert_eq!(zp_report.run.run_type, "zalopay");
    assert_eq!(zp_report.run.matched_count, 2);
    assert_eq!(zp_report.run.auto_healed_count, 1);
    assert_eq!(zp_report.run.missing_provider_count, 1);

    let late_rf: (Option<String>, Option<String>) = sqlx::query_as(
        "SELECT provider_m_refund_id, provider_status FROM refunds WHERE payment_id = $1 AND is_late_payment = TRUE",
    )
    .bind(p_zp_late.payment.id)
    .fetch_one(&db.pool)
    .await
    .unwrap();
    assert!(
        late_rf.0.as_deref().is_some_and(|s| !s.trim().is_empty()),
        "ZaloPay late refund from reconciliation must populate provider_m_refund_id"
    );
    assert_eq!(late_rf.1.as_deref(), Some("pending"));

    // 4. 7-day backfill scheduler tick creates completed runs for all 7 past days for both payos & zalopay,
    //    and a second tick does 0 duplicate runs.
    let mut backoff =
        ReconciliationBackoffTracker::new(Duration::from_secs(900), Duration::from_secs(14_400));
    let created_1 = run_reconciliation_backfill_tick(&svc, &mut backoff, Utc::now()).await;
    assert_eq!(created_1, 14, "7 past days x 2 providers (payos + zalopay)");
    let created_2 = run_reconciliation_backfill_tick(&svc, &mut backoff, Utc::now()).await;
    assert_eq!(created_2, 0, "already-completed days must not be re-run");

    // 5. Verify sandbox HTTP ZaloPay /v2/query path works against a fake loopback server too.
    let zp_key1 = "fake-sandbox-key1";
    let zp_srv = Router::new().route(
        "/v2/query",
        post(move |Json(body): Json<Value>| async move {
            let app_id = body["app_id"].as_i64().unwrap_or(0) as i32;
            let tid = body["app_trans_id"].as_str().unwrap_or("");
            let mac = body["mac"].as_str().unwrap_or("");
            assert_eq!(mac, compute_query_order_mac(zp_key1, app_id, tid));
            Json(json!({
                "return_code": 2,
                "return_message": "not paid",
                "sub_return_code": -49,
                "is_processing": false,
                "amount": 0,
                "zp_trans_id": 0
            }))
        }),
    );
    let zp_listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let zp_addr = zp_listener.local_addr().unwrap();
    tokio::spawn(async move {
        let _ = axum::serve(zp_listener, zp_srv).await;
    });
    let mut zp_sb_cfg = ZaloPayConfig::mock_default();
    zp_sb_cfg.mode = ZaloPayMode::Sandbox;
    zp_sb_cfg.base_url = format!("http://{zp_addr}");
    zp_sb_cfg.app_id = Some(2554);
    zp_sb_cfg.key1 = zp_key1.into();
    zp_sb_cfg.key2 = "fake-sandbox-key2".into();
    zp_sb_cfg.max_retries = 0;
    let svc_zp_sb = svc
        .clone()
        .with_zalopay(ZaloPayAdapter::try_from_zalopay_config(&zp_sb_cfg).unwrap());
    let past_day = today_vn - ChronoDuration::days(10);
    let sb_report = svc_zp_sb
        .run_zalopay_reconciliation(past_day, None)
        .await
        .unwrap();
    assert_eq!(sb_report.run.status, "completed");
    assert_eq!(sb_report.run.provider, "zalopay_sandbox");

    db.cleanup().await;
}

// =============================================================================
// PG Test 4: UC-SHIP08 RecordReturnShippingFee Balanced + Idempotent + Seller Ledger
// =============================================================================

#[tokio::test]
async fn pg_ship08_record_return_shipping_fee_balanced_idempotent_and_seller_ledger() {
    let Some(db) = TestDb::setup("pg_ship08").await else {
        return;
    };
    let svc = PaymentService::new(db.pool.clone(), db.base_config(), Metrics::new());

    // Fund order + settle escrow so seller_pending has 100,000 VND.
    let ord_id = "ord-ship08-1";
    let shop_id = "shop-ship08-1";
    let p = svc
        .create_payment(CreatePaymentInput {
            order_group_id: ord_id.into(),
            order_id: ord_id.into(),
            user_id: "buyer-ship08".into(),
            amount_vnd: 120_000,
            method: PaymentMethod::VietQr,
            shop_allocations: single_alloc(ord_id, shop_id, 100_000, 20_000),
            expires_at: None,
            idempotency_key: Some(format!("checkout:{ord_id}")),
            supersede_previous: false,
            sales_channel: "STOREFRONT".into(),
            storefront_shop_id: shop_id.into(),
            trace_id: "tr-ship08-pay".into(),
        })
        .await
        .unwrap();
    let wh_raw = json!({
        "provider": "vietqr_mock",
        "provider_tx_id": format!("TX-SHIP08-{}", Uuid::new_v4()),
        "payment_id": p.payment.id.to_string(),
        "order_id": ord_id,
        "amount_vnd": 120_000,
        "status": "SUCCEEDED",
        "occurred_at": Utc::now().to_rfc3339(),
    });
    let wh_payload: IncomingWebhookPayload = serde_json::from_value(wh_raw.clone()).unwrap();
    svc.process_verified_webhook(wh_payload, wh_raw, "vietqr_mock", "tr-ship08-wh")
        .await
        .unwrap();
    svc.settle_order_to_pending(ord_id).await.unwrap();

    // 1. SELLER bearer (35,000 <= 100,000 pending -> debits seller_pending, credits shipping_fee_payable).
    let out_s1 = svc
        .record_return_shipping_fee(RecordReturnShippingFeeInput {
            return_id: "ret-s-1".into(),
            order_id: ord_id.into(),
            shop_id: shop_id.into(),
            fee_vnd: 35_000,
            bearer: ReturnFeeBearer::Seller,
            buyer_withheld_vnd: None,
            trace_id: "tr-s1".into(),
        })
        .await
        .unwrap();
    assert!(!out_s1.already_recorded);

    // Idempotent replay returns same ledger_transaction_id with already_recorded = true.
    let out_s1_replay = svc
        .record_return_shipping_fee(RecordReturnShippingFeeInput {
            return_id: "ret-s-1".into(),
            order_id: ord_id.into(),
            shop_id: shop_id.into(),
            fee_vnd: 35_000,
            bearer: ReturnFeeBearer::Seller,
            buyer_withheld_vnd: None,
            trace_id: "tr-s1-replay".into(),
        })
        .await
        .unwrap();
    assert!(out_s1_replay.already_recorded);
    assert_eq!(
        out_s1_replay.ledger_transaction_id,
        out_s1.ledger_transaction_id
    );

    // Different fee_vnd on same return_id -> Conflict.
    let conflict = svc
        .record_return_shipping_fee(RecordReturnShippingFeeInput {
            return_id: "ret-s-1".into(),
            order_id: ord_id.into(),
            shop_id: shop_id.into(),
            fee_vnd: 40_000,
            bearer: ReturnFeeBearer::Seller,
            buyer_withheld_vnd: None,
            trace_id: "tr-s1-conflict".into(),
        })
        .await
        .unwrap_err();
    assert!(matches!(conflict, PaymentError::Conflict(_)));

    // Same fee_vnd but different bearer or shop_id on same return_id -> Conflict.
    let conflict_bearer = svc
        .record_return_shipping_fee(RecordReturnShippingFeeInput {
            return_id: "ret-s-1".into(),
            order_id: ord_id.into(),
            shop_id: shop_id.into(),
            fee_vnd: 35_000,
            bearer: ReturnFeeBearer::Buyer,
            buyer_withheld_vnd: None,
            trace_id: "tr-s1-conflict-bearer".into(),
        })
        .await
        .unwrap_err();
    assert!(matches!(conflict_bearer, PaymentError::Conflict(_)));

    let conflict_shop = svc
        .record_return_shipping_fee(RecordReturnShippingFeeInput {
            return_id: "ret-s-1".into(),
            order_id: ord_id.into(),
            shop_id: "shop-ship08-other".into(),
            fee_vnd: 35_000,
            bearer: ReturnFeeBearer::Seller,
            buyer_withheld_vnd: None,
            trace_id: "tr-s1-conflict-shop".into(),
        })
        .await
        .unwrap_err();
    assert!(matches!(conflict_shop, PaymentError::Conflict(_)));

    // 2. BUYER bearer with open pending refund -> debits refund_payable.
    let ord_b = "ord-ship08-buyer";
    let pb = svc
        .create_payment(CreatePaymentInput {
            order_group_id: ord_b.into(),
            order_id: ord_b.into(),
            user_id: "buyer-ship08".into(),
            amount_vnd: 200_000,
            method: PaymentMethod::VietQr,
            shop_allocations: single_alloc(ord_b, shop_id, 200_000, 0),
            expires_at: None,
            idempotency_key: Some(format!("checkout:{ord_b}")),
            supersede_previous: false,
            sales_channel: "STOREFRONT".into(),
            storefront_shop_id: shop_id.into(),
            trace_id: "tr-b-pay".into(),
        })
        .await
        .unwrap();
    let wh_b = json!({
        "provider": "vietqr_mock",
        "provider_tx_id": format!("TX-SHIP08-B-{}", Uuid::new_v4()),
        "payment_id": pb.payment.id.to_string(),
        "order_id": ord_b,
        "amount_vnd": 200_000,
        "status": "SUCCEEDED",
        "occurred_at": Utc::now().to_rfc3339(),
    });
    let wh_b_payload: IncomingWebhookPayload = serde_json::from_value(wh_b.clone()).unwrap();
    svc.process_verified_webhook(wh_b_payload, wh_b, "vietqr_mock", "tr-b-wh")
        .await
        .unwrap();
    svc.create_refund(CreateRefundInput {
        payment_id: Some(pb.payment.id),
        order_id: ord_b.into(),
        amount_vnd: 200_000,
        reason: "return refund".into(),
        idempotency_key: "order-return-refund:ord-ship08-buyer:1".into(),
        trace_id: "tr-b-rf".into(),
        created_by_service: true,
        require_approval_if_large: false,
        requested_by: None,
    })
    .await
    .unwrap();

    let out_b = svc
        .record_return_shipping_fee(RecordReturnShippingFeeInput {
            return_id: "ret-b-1".into(),
            order_id: ord_b.into(),
            shop_id: shop_id.into(),
            fee_vnd: 25_000,
            bearer: ReturnFeeBearer::Buyer,
            buyer_withheld_vnd: None,
            trace_id: "tr-b-fee".into(),
        })
        .await
        .unwrap();
    assert!(!out_b.already_recorded);

    // 3. PLATFORM bearer -> debits platform_promo_expense, credits shipping_fee_payable.
    let out_p = svc
        .record_return_shipping_fee(RecordReturnShippingFeeInput {
            return_id: "ret-p-1".into(),
            order_id: ord_b.into(),
            shop_id: shop_id.into(),
            fee_vnd: 15_000,
            bearer: ReturnFeeBearer::Platform,
            buyer_withheld_vnd: None,
            trace_id: "tr-p-fee".into(),
        })
        .await
        .unwrap();
    assert!(!out_p.already_recorded);

    // Verify ledger balance & seller balance & seller ledger visibility.
    let summary = svc.get_ledger_summary(None).await.unwrap();
    assert!(summary.is_balanced);
    assert_eq!(summary.unbalanced_transactions, 0);
    assert_eq!(summary.total_debits_vnd, summary.total_credits_vnd);

    let seller_bal = svc.get_seller_balance(shop_id).await.unwrap();
    assert_eq!(seller_bal.pending_vnd, 65_000);

    let seller_ledger = svc
        .list_seller_ledger(ListSellerLedgerFilter {
            shop_id: Some(shop_id.into()),
            account_filter: None,
            reference_type: Some("return_shipping_fee".into()),
            page: 1,
            page_size: 20,
        })
        .await
        .unwrap();
    assert_eq!(seller_ledger.total, 1);
    assert_eq!(seller_ledger.entries[0].delta_vnd, -35_000);
    assert!(seller_ledger.entries[0]
        .description
        .contains("Phí vận chuyển trả hàng"));

    db.cleanup().await;
}

// =============================================================================
// PG Test 5: UC-B26 Prepaid Address Surcharge Coexists With Succeeded Payment
// =============================================================================

#[tokio::test]
async fn pg_b26_prepaid_address_surcharge_coexists_with_succeeded_payment() {
    let Some(db) = TestDb::setup("pg_b26_surcharge").await else {
        return;
    };
    let svc = PaymentService::new(db.pool.clone(), db.base_config(), Metrics::new());

    let ord_id = "ord-b26-1";
    let grp_id = "grp-b26-1";
    let shop_id = "shop-b26-1";

    // 1. Create & confirm original prepaid VietQR payment (200,000 VND).
    let orig = svc
        .create_payment(CreatePaymentInput {
            order_group_id: grp_id.into(),
            order_id: ord_id.into(),
            user_id: "buyer-b26".into(),
            amount_vnd: 200_000,
            method: PaymentMethod::VietQr,
            shop_allocations: single_alloc(ord_id, shop_id, 180_000, 20_000),
            expires_at: None,
            idempotency_key: Some(format!("checkout:{grp_id}")),
            supersede_previous: false,
            sales_channel: "STOREFRONT".into(),
            storefront_shop_id: shop_id.into(),
            trace_id: "tr-b26-orig".into(),
        })
        .await
        .unwrap();
    let wh_orig = json!({
        "provider": "vietqr_mock",
        "provider_tx_id": format!("TX-B26-ORIG-{}", Uuid::new_v4()),
        "payment_id": orig.payment.id.to_string(),
        "order_id": ord_id,
        "amount_vnd": 200_000,
        "status": "SUCCEEDED",
        "occurred_at": Utc::now().to_rfc3339(),
    });
    let wh_orig_payload: IncomingWebhookPayload = serde_json::from_value(wh_orig.clone()).unwrap();
    svc.process_verified_webhook(wh_orig_payload, wh_orig, "vietqr_mock", "tr-b26-wh1")
        .await
        .unwrap();

    // 2. A second REGULAR payment for the same order is STILL blocked (UC-B25 intact).
    let dup_regular = svc
        .create_payment(CreatePaymentInput {
            order_group_id: grp_id.into(),
            order_id: ord_id.into(),
            user_id: "buyer-b26".into(),
            amount_vnd: 200_000,
            method: PaymentMethod::VietQr,
            shop_allocations: single_alloc(ord_id, shop_id, 180_000, 20_000),
            expires_at: None,
            idempotency_key: Some("regular-retry-2".into()),
            supersede_previous: false,
            sales_channel: "STOREFRONT".into(),
            storefront_shop_id: shop_id.into(),
            trace_id: "tr-b26-dup".into(),
        })
        .await
        .unwrap_err();
    assert!(matches!(dup_regular, PaymentError::Conflict(_)));

    // 3. Buyer-JWT address surcharge payment (`address-surcharge:<intent_id>`) SUCCEEDS on same order!
    let surcharge = svc
        .create_payment(CreatePaymentInput {
            order_group_id: grp_id.into(),
            order_id: ord_id.into(),
            user_id: "buyer-b26".into(),
            amount_vnd: 15_000,
            method: PaymentMethod::VietQr,
            shop_allocations: single_alloc(ord_id, shop_id, 0, 15_000),
            expires_at: None,
            idempotency_key: Some("address-surcharge:intent-001".into()),
            supersede_previous: false,
            sales_channel: "STOREFRONT".into(),
            storefront_shop_id: shop_id.into(),
            trace_id: "tr-b26-surcharge".into(),
        })
        .await
        .unwrap();
    assert_eq!(surcharge.payment.status, "pending");
    assert_eq!(surcharge.payment.amount_vnd, 15_000);

    // Confirming the surcharge payment via webhook succeeds cleanly (ConfirmPayment returns
    // canonical status "processed", sets payment status='succeeded', holds escrow, emits
    // payment.succeeded outbox, and creates 0 late refunds).
    let sur_tx_id = format!("TX-B26-SUR-{}", Uuid::new_v4());
    let wh_sur = json!({
        "provider": "vietqr_mock",
        "provider_tx_id": sur_tx_id,
        "payment_id": surcharge.payment.id.to_string(),
        "order_id": ord_id,
        "amount_vnd": 15_000,
        "status": "SUCCEEDED",
        "occurred_at": Utc::now().to_rfc3339(),
    });
    let wh_sur_payload: IncomingWebhookPayload = serde_json::from_value(wh_sur.clone()).unwrap();
    let wh_sur_res = svc
        .process_verified_webhook(wh_sur_payload, wh_sur, "vietqr_mock", "tr-b26-wh2")
        .await
        .unwrap();
    assert_eq!(wh_sur_res.status, "processed");

    let sur_after = svc
        .get_payment(Some(surcharge.payment.id), None, None)
        .await
        .unwrap();
    assert_eq!(sur_after.payment.status, "succeeded");
    assert_eq!(
        sur_after.payment.provider_tx_id.as_deref(),
        Some(sur_tx_id.as_str())
    );
    assert!(sur_after.payment.paid_at.is_some());
    assert_eq!(sur_after.allocations[0].escrow_status, "held");

    let sur_refund_count: i64 =
        sqlx::query_scalar("SELECT COUNT(*)::BIGINT FROM refunds WHERE payment_id = $1")
            .bind(surcharge.payment.id)
            .fetch_one(&db.pool)
            .await
            .unwrap();
    assert_eq!(
        sur_refund_count, 0,
        "confirmed surcharge must NOT trigger a late_payment refund"
    );

    let sur_outbox_count: i64 = sqlx::query_scalar(
        "SELECT COUNT(*)::BIGINT FROM outbox_events WHERE event_type = 'payment.succeeded' AND payload->>'payment_id' = $1",
    )
    .bind(surcharge.payment.id.to_string())
    .fetch_one(&db.pool)
    .await
    .unwrap();
    assert_eq!(
        sur_outbox_count, 1,
        "confirmed surcharge must emit payment.succeeded outbox event"
    );

    let summary = svc.get_ledger_summary(None).await.unwrap();
    assert!(summary.is_balanced);
    assert_eq!(summary.total_debits_vnd, 215_000);
    assert_eq!(summary.total_credits_vnd, 215_000);

    // 3b. ZaloPay surcharge payment on the SAME already-succeeded order also confirms cleanly
    //     via process_zalopay_callback (not treated as LateRefundQueued).
    let zp_sur = svc
        .create_payment(CreatePaymentInput {
            order_group_id: grp_id.into(),
            order_id: ord_id.into(),
            user_id: "buyer-b26".into(),
            amount_vnd: 10_000,
            method: PaymentMethod::ZaloPay,
            shop_allocations: single_alloc(ord_id, shop_id, 0, 10_000),
            expires_at: None,
            idempotency_key: Some("address-surcharge:intent-zp-001".into()),
            supersede_previous: false,
            sales_channel: "STOREFRONT".into(),
            storefront_shop_id: shop_id.into(),
            trace_id: "tr-b26-zp-sur".into(),
        })
        .await
        .unwrap();
    let zp_data = json!({
        "app_id": svc.zalopay().effective_app_id().unwrap(),
        "app_trans_id": zp_sur.payment.provider_order_code,
        "app_time": Utc::now().timestamp_millis(),
        "app_user": "buyer-b26",
        "amount": 10_000,
        "embed_data": "{}",
        "item": "[]",
        "zp_trans_id": 7788990011_i64,
        "server_time": Utc::now().timestamp_millis(),
        "channel": 38,
        "merchant_user_id": "buyer-b26",
    })
    .to_string();
    let zp_mac = compute_callback_mac(svc.zalopay().effective_key2(), &zp_data);
    let zp_outcome = svc
        .process_zalopay_callback(
            ZaloPayCallbackRequest {
                data: zp_data,
                mac: zp_mac,
                callback_type: 1,
            },
            "tr-b26-zp-cb",
        )
        .await
        .unwrap();
    assert!(
        matches!(zp_outcome, ZaloPayCallbackOutcome::Confirmed { payment_id, .. } if payment_id == zp_sur.payment.id),
        "ZaloPay surcharge callback must confirm cleanly, got: {zp_outcome:?}"
    );
    let zp_sur_after = svc
        .get_payment(Some(zp_sur.payment.id), None, None)
        .await
        .unwrap();
    assert_eq!(zp_sur_after.payment.status, "succeeded");

    // 3c. UC-B25 regression guard: a duplicate/superseded REGULAR payment webhook for an order
    //     that already has a succeeded regular payment MUST STILL queue late_payment_refund_queued.
    let ord_b25 = "ord-b25-dup-guard";
    let reg1 = svc
        .create_payment(CreatePaymentInput {
            order_group_id: ord_b25.into(),
            order_id: ord_b25.into(),
            user_id: "buyer-b26".into(),
            amount_vnd: 90_000,
            method: PaymentMethod::VietQr,
            shop_allocations: single_alloc(ord_b25, shop_id, 90_000, 0),
            expires_at: None,
            idempotency_key: Some(format!("checkout:{ord_b25}")),
            supersede_previous: false,
            sales_channel: "STOREFRONT".into(),
            storefront_shop_id: shop_id.into(),
            trace_id: "tr-b25-1".into(),
        })
        .await
        .unwrap();
    let reg2 = svc
        .create_payment(CreatePaymentInput {
            order_group_id: ord_b25.into(),
            order_id: ord_b25.into(),
            user_id: "buyer-b26".into(),
            amount_vnd: 90_000,
            method: PaymentMethod::VietQr,
            shop_allocations: single_alloc(ord_b25, shop_id, 90_000, 0),
            expires_at: reg1.payment.expires_at,
            idempotency_key: Some(format!("retry:{ord_b25}:2")),
            supersede_previous: true,
            sales_channel: "STOREFRONT".into(),
            storefront_shop_id: shop_id.into(),
            trace_id: "tr-b25-2".into(),
        })
        .await
        .unwrap();
    let wh_reg2 = json!({
        "provider": "vietqr_mock",
        "provider_tx_id": format!("TX-B25-REG2-{}", Uuid::new_v4()),
        "payment_id": reg2.payment.id.to_string(),
        "order_id": ord_b25,
        "amount_vnd": 90_000,
        "status": "SUCCEEDED",
        "occurred_at": Utc::now().to_rfc3339(),
    });
    let wh_reg2_res = svc
        .process_verified_webhook(
            serde_json::from_value(wh_reg2.clone()).unwrap(),
            wh_reg2,
            "vietqr_mock",
            "tr-b25-wh2",
        )
        .await
        .unwrap();
    assert_eq!(wh_reg2_res.status, "processed");

    let wh_reg1_late = json!({
        "provider": "vietqr_mock",
        "provider_tx_id": format!("TX-B25-REG1-LATE-{}", Uuid::new_v4()),
        "payment_id": reg1.payment.id.to_string(),
        "order_id": ord_b25,
        "amount_vnd": 90_000,
        "status": "SUCCEEDED",
        "occurred_at": Utc::now().to_rfc3339(),
    });
    let wh_reg1_res = svc
        .process_verified_webhook(
            serde_json::from_value(wh_reg1_late.clone()).unwrap(),
            wh_reg1_late,
            "vietqr_mock",
            "tr-b25-wh1",
        )
        .await
        .unwrap();
    assert_eq!(
        wh_reg1_res.status, "late_payment_refund_queued",
        "duplicate/superseded regular payment must STILL queue late refund per UC-B25"
    );

    // 4. Exact order-service B26 call pattern: dedicated `address-surcharge:<intent_id>`
    //    order_group_id/order_id/idempotency_key + refund via `address-surcharge-refund:<intent_id>`.
    let sur_ref = "address-surcharge:intent-002";
    let sur2 = svc
        .create_payment(CreatePaymentInput {
            order_group_id: sur_ref.into(),
            order_id: sur_ref.into(),
            user_id: "buyer-b26".into(),
            amount_vnd: 12_000,
            method: PaymentMethod::VietQr,
            shop_allocations: single_alloc(sur_ref, shop_id, 0, 12_000),
            expires_at: None,
            idempotency_key: Some(sur_ref.into()),
            supersede_previous: false,
            sales_channel: "STOREFRONT".into(),
            storefront_shop_id: shop_id.into(),
            trace_id: "tr-b26-sur2".into(),
        })
        .await
        .unwrap();
    let wh_sur2 = json!({
        "provider": "vietqr_mock",
        "provider_tx_id": format!("TX-B26-SUR2-{}", Uuid::new_v4()),
        "payment_id": sur2.payment.id.to_string(),
        "order_id": sur_ref,
        "amount_vnd": 12_000,
        "status": "SUCCEEDED",
        "occurred_at": Utc::now().to_rfc3339(),
    });
    let wh_sur2_payload: IncomingWebhookPayload = serde_json::from_value(wh_sur2.clone()).unwrap();
    let wh_sur2_res = svc
        .process_verified_webhook(wh_sur2_payload, wh_sur2, "vietqr_mock", "tr-b26-wh3")
        .await
        .unwrap();
    assert_eq!(wh_sur2_res.status, "processed");
    let sur2_after = svc
        .get_payment(Some(sur2.payment.id), None, None)
        .await
        .unwrap();
    assert_eq!(sur2_after.payment.status, "succeeded");

    let sur2_rf = svc
        .create_refund(CreateRefundInput {
            payment_id: Some(sur2.payment.id),
            order_id: sur_ref.into(),
            amount_vnd: 12_000,
            reason: "Late payment succeeded for aborted address-change surcharge".into(),
            idempotency_key: "address-surcharge-refund:intent-002".into(),
            trace_id: "tr-b26-rf".into(),
            created_by_service: true,
            require_approval_if_large: false,
            requested_by: None,
        })
        .await
        .unwrap();
    assert_eq!(sur2_rf.refund.amount_vnd, 12_000);
    assert_eq!(sur2_rf.refund.status, "pending");

    let summary_final = svc.get_ledger_summary(None).await.unwrap();
    assert!(summary_final.is_balanced);

    db.cleanup().await;
}

// =============================================================================
// PG Test 6: UC-B26 Pending Online Address Change Supersede (`address-pending-supersede:`)
// =============================================================================

#[tokio::test]
async fn pg_b26_address_pending_supersede_fee_change_webhooks_and_strict_parity() {
    let Some(db) = TestDb::setup("pg_b26_pending_supersede").await else {
        return;
    };
    let svc = PaymentService::new(db.pool.clone(), db.base_config(), Metrics::new());

    let grp_id = "grp-b26-pend";
    let ord_a = "ord-b26-pend-a";
    let ord_b = "ord-b26-pend-b";
    let shop_a = "shop-b26-pend-a";
    let shop_b = "shop-b26-pend-b";
    let orig_exp = Utc::now() + ChronoDuration::minutes(12);

    let make_allocs = |ship_a: i64, comm_a: i64, sub_a: i64, disc_a: i64| {
        vec![
            ShopAllocationInput {
                order_id: Some(ord_a.into()),
                order_code: Some("NM-20261211-PENDA".into()),
                shop_id: shop_a.into(),
                subtotal_vnd: sub_a,
                commission_vnd: comm_a,
                shipping_fee_vnd: ship_a,
                platform_discount_vnd: disc_a,
                sales_channel: "MARKETPLACE".into(),
                storefront_shop_id: String::new(),
            },
            ShopAllocationInput {
                order_id: Some(ord_b.into()),
                order_code: Some("NM-20261211-PENDB".into()),
                shop_id: shop_b.into(),
                subtotal_vnd: 100_000,
                commission_vnd: 3_000,
                shipping_fee_vnd: 15_000,
                platform_discount_vnd: 0,
                sales_channel: "MARKETPLACE".into(),
                storefront_shop_id: String::new(),
            },
        ]
    };

    // 1. Initial PENDING multi-shop VietQR payment: (200k + 20k - 15k) + (100k + 15k) = 320,000 VND.
    let orig = svc
        .create_payment(CreatePaymentInput {
            order_group_id: grp_id.into(),
            order_id: grp_id.into(),
            user_id: "buyer-pend".into(),
            amount_vnd: 320_000,
            method: PaymentMethod::VietQr,
            shop_allocations: make_allocs(20_000, 5_000, 200_000, 15_000),
            expires_at: Some(orig_exp),
            idempotency_key: Some(format!("checkout:{grp_id}")),
            supersede_previous: false,
            sales_channel: "MARKETPLACE".into(),
            storefront_shop_id: String::new(),
            trace_id: "tr-pend-1".into(),
        })
        .await
        .unwrap();
    assert_eq!(orig.payment.status, "pending");

    // 2. Regular supersede (without `address-pending-supersede:`) MUST still reject fee/amount change.
    let regular_fee_change = svc
        .create_payment(CreatePaymentInput {
            order_group_id: grp_id.into(),
            order_id: grp_id.into(),
            user_id: "buyer-pend".into(),
            amount_vnd: 335_000,
            method: PaymentMethod::VietQr,
            shop_allocations: make_allocs(35_000, 5_300, 200_000, 15_000),
            expires_at: Some(orig_exp),
            idempotency_key: Some("retry-regular-fee-change".into()),
            supersede_previous: true,
            sales_channel: "MARKETPLACE".into(),
            storefront_shop_id: String::new(),
            trace_id: "tr-pend-reg-fail".into(),
        })
        .await
        .unwrap_err();
    assert!(matches!(regular_fee_change, PaymentError::Conflict(_)));

    // 3. `address-pending-supersede:` MUST still reject tampering with subtotal, discount, buyer, or expiry.
    let bad_subtotal = svc
        .create_payment(CreatePaymentInput {
            order_group_id: grp_id.into(),
            order_id: grp_id.into(),
            user_id: "buyer-pend".into(),
            amount_vnd: 325_000,
            method: PaymentMethod::VietQr,
            shop_allocations: make_allocs(35_000, 5_300, 190_000, 15_000),
            expires_at: Some(orig_exp),
            idempotency_key: Some("address-pending-supersede:chg-bad-sub".into()),
            supersede_previous: true,
            sales_channel: "MARKETPLACE".into(),
            storefront_shop_id: String::new(),
            trace_id: "tr-pend-bad-sub".into(),
        })
        .await
        .unwrap_err();
    assert!(matches!(bad_subtotal, PaymentError::Conflict(_)));

    let bad_discount = svc
        .create_payment(CreatePaymentInput {
            order_group_id: grp_id.into(),
            order_id: grp_id.into(),
            user_id: "buyer-pend".into(),
            amount_vnd: 325_000,
            method: PaymentMethod::VietQr,
            shop_allocations: make_allocs(35_000, 5_300, 200_000, 25_000),
            expires_at: Some(orig_exp),
            idempotency_key: Some("address-pending-supersede:chg-bad-disc".into()),
            supersede_previous: true,
            sales_channel: "MARKETPLACE".into(),
            storefront_shop_id: String::new(),
            trace_id: "tr-pend-bad-disc".into(),
        })
        .await
        .unwrap_err();
    assert!(matches!(bad_discount, PaymentError::Conflict(_)));

    let bad_expiry = svc
        .create_payment(CreatePaymentInput {
            order_group_id: grp_id.into(),
            order_id: grp_id.into(),
            user_id: "buyer-pend".into(),
            amount_vnd: 335_000,
            method: PaymentMethod::VietQr,
            shop_allocations: make_allocs(35_000, 5_300, 200_000, 15_000),
            expires_at: Some(orig_exp + ChronoDuration::seconds(60)),
            idempotency_key: Some("address-pending-supersede:chg-bad-exp".into()),
            supersede_previous: true,
            sales_channel: "MARKETPLACE".into(),
            storefront_shop_id: String::new(),
            trace_id: "tr-pend-bad-exp".into(),
        })
        .await
        .unwrap_err();
    assert!(matches!(bad_expiry, PaymentError::FailedPrecondition(_)));

    let bad_buyer = svc
        .create_payment(CreatePaymentInput {
            order_group_id: grp_id.into(),
            order_id: grp_id.into(),
            user_id: "buyer-attacker".into(),
            amount_vnd: 335_000,
            method: PaymentMethod::VietQr,
            shop_allocations: make_allocs(35_000, 5_300, 200_000, 15_000),
            expires_at: Some(orig_exp),
            idempotency_key: Some("address-pending-supersede:chg-bad-buyer".into()),
            supersede_previous: true,
            sales_channel: "MARKETPLACE".into(),
            storefront_shop_id: String::new(),
            trace_id: "tr-pend-bad-buyer".into(),
        })
        .await
        .unwrap_err();
    assert!(matches!(bad_buyer, PaymentError::Conflict(_)));

    // 4. Valid `address-pending-supersede:<change_id>` succeeds with new shipping_fee (+15k) & commission (+300).
    let replaced = svc
        .create_payment(CreatePaymentInput {
            order_group_id: grp_id.into(),
            order_id: grp_id.into(),
            user_id: "buyer-pend".into(),
            amount_vnd: 335_000,
            method: PaymentMethod::VietQr,
            shop_allocations: make_allocs(35_000, 5_300, 200_000, 15_000),
            expires_at: Some(orig_exp),
            idempotency_key: Some("address-pending-supersede:chg-ok-1".into()),
            supersede_previous: true,
            sales_channel: "MARKETPLACE".into(),
            storefront_shop_id: String::new(),
            trace_id: "tr-pend-ok".into(),
        })
        .await
        .unwrap();
    assert_ne!(replaced.payment.id, orig.payment.id);
    assert_eq!(replaced.payment.status, "pending");
    assert_eq!(replaced.payment.amount_vnd, 335_000);

    // Old payment is superseded with cancelled allocations.
    let orig_after = svc
        .get_payment(Some(orig.payment.id), None, None)
        .await
        .unwrap();
    assert_eq!(orig_after.payment.status, "superseded");
    assert!(orig_after
        .allocations
        .iter()
        .all(|a| a.escrow_status == "cancelled"));

    // Idempotent replay of the exact same change_id returns the existing replacement payment.
    let replayed = svc
        .create_payment(CreatePaymentInput {
            order_group_id: grp_id.into(),
            order_id: grp_id.into(),
            user_id: "buyer-pend".into(),
            amount_vnd: 335_000,
            method: PaymentMethod::VietQr,
            shop_allocations: make_allocs(35_000, 5_300, 200_000, 15_000),
            expires_at: Some(orig_exp),
            idempotency_key: Some("address-pending-supersede:chg-ok-1".into()),
            supersede_previous: true,
            sales_channel: "MARKETPLACE".into(),
            storefront_shop_id: String::new(),
            trace_id: "tr-pend-replay".into(),
        })
        .await
        .unwrap();
    assert_eq!(replayed.payment.id, replaced.payment.id);

    // 5. Late SUCCEEDED webhook for the OLD superseded payment -> late_payment_refund_queued (UC-B25).
    let wh_old = json!({
        "provider": "vietqr_mock",
        "provider_tx_id": format!("TX-PEND-OLD-{}", Uuid::new_v4()),
        "payment_id": orig.payment.id.to_string(),
        "order_id": grp_id,
        "amount_vnd": 320_000,
        "status": "SUCCEEDED",
        "occurred_at": Utc::now().to_rfc3339(),
    });
    let wh_old_res = svc
        .process_verified_webhook(
            serde_json::from_value(wh_old.clone()).unwrap(),
            wh_old,
            "vietqr_mock",
            "tr-pend-wh-old",
        )
        .await
        .unwrap();
    assert_eq!(wh_old_res.status, "late_payment_refund_queued");
    let old_late_refunds: i64 = sqlx::query_scalar(
        "SELECT COUNT(*)::BIGINT FROM refunds WHERE payment_id = $1 AND is_late_payment = TRUE AND status = 'pending'",
    )
    .bind(orig.payment.id)
    .fetch_one(&db.pool)
    .await
    .unwrap();
    assert_eq!(old_late_refunds, 1);

    // 6. SUCCEEDED webhook for the NEW superseding payment -> processed & confirmed (335,000 VND).
    let wh_new = json!({
        "provider": "vietqr_mock",
        "provider_tx_id": format!("TX-PEND-NEW-{}", Uuid::new_v4()),
        "payment_id": replaced.payment.id.to_string(),
        "order_id": grp_id,
        "amount_vnd": 335_000,
        "status": "SUCCEEDED",
        "occurred_at": Utc::now().to_rfc3339(),
    });
    let wh_new_res = svc
        .process_verified_webhook(
            serde_json::from_value(wh_new.clone()).unwrap(),
            wh_new,
            "vietqr_mock",
            "tr-pend-wh-new",
        )
        .await
        .unwrap();
    assert_eq!(wh_new_res.status, "processed");
    let replaced_after = svc
        .get_payment(Some(replaced.payment.id), None, None)
        .await
        .unwrap();
    assert_eq!(replaced_after.payment.status, "succeeded");
    assert!(replaced_after
        .allocations
        .iter()
        .all(|a| a.escrow_status == "held"));

    // 7. Cannot supersede an already-succeeded payment even with `address-pending-supersede:`.
    let after_paid = svc
        .create_payment(CreatePaymentInput {
            order_group_id: grp_id.into(),
            order_id: grp_id.into(),
            user_id: "buyer-pend".into(),
            amount_vnd: 340_000,
            method: PaymentMethod::VietQr,
            shop_allocations: make_allocs(40_000, 5_400, 200_000, 15_000),
            expires_at: Some(orig_exp),
            idempotency_key: Some("address-pending-supersede:chg-after-paid".into()),
            supersede_previous: true,
            sales_channel: "MARKETPLACE".into(),
            storefront_shop_id: String::new(),
            trace_id: "tr-pend-after-paid".into(),
        })
        .await
        .unwrap_err();
    assert!(matches!(after_paid, PaymentError::Conflict(_)));

    // 8. Double-entry ledger strictly balanced: 320,000 (late refund accrual) + 335,000 (confirmed) = 655,000.
    let summary = svc.get_ledger_summary(None).await.unwrap();
    assert!(summary.is_balanced);
    assert_eq!(summary.unbalanced_transactions, 0);
    assert_eq!(summary.total_debits_vnd, 655_000);
    assert_eq!(summary.total_credits_vnd, 655_000);

    db.cleanup().await;
}
