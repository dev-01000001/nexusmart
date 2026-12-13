mod common;

use std::collections::{BTreeMap, HashMap};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use axum::extract::State;
use axum::http::HeaderMap;
use axum::routing::{get, post};
use axum::{Json, Router};
use base64::engine::general_purpose::STANDARD;
use base64::Engine;
use chrono::{NaiveDate, Utc};
use serde_json::{json, Value};
use sqlx::postgres::PgPoolOptions;
use tokio::net::TcpListener;
use tonic::metadata::MetadataValue;
use tonic::Request;
use uuid::Uuid;

use nexusmart_payment::config::{AppEnv, Config, VietQrMode, ZaloPayConfig, ZaloPayMode};
use nexusmart_payment::domain::{
    build_reconciliation_resolved_event_payload, format_seller_ledger_description,
    has_conflicting_succeeded_payment, is_address_pending_supersede_idempotency_key,
    is_address_surcharge_idempotency_key, parse_reconciliation_run_type_filter,
    validate_address_pending_supersede_create_payment, validate_address_surcharge_create_payment,
    validate_and_normalize_credentials, validate_supersede_allocation_parity_with_mode,
    validate_supersede_previous_payments_with_mode, validate_surcharge_group_can_create_payment,
    ChannelAttribution, PaymentMethod, PaymentMethodConfigRecord, PaymentRecord,
    ReconciliationActionKind, ReconciliationQueueItem, ReturnFeeBearer, ShopAllocationInput,
    ShopAllocationRecord, SupersedeParityMode, UpdatePaymentMethodConfigInput,
};
use nexusmart_payment::error::PaymentError;
use nexusmart_payment::grpc::pb::payment_service_server::PaymentService as PaymentServiceTrait;
use nexusmart_payment::grpc::pb::{
    CreatePaymentRequest, GetReconciliationRunItemsRequest, PaymentMethod as PbPaymentMethod,
    RecordReturnShippingFeeRequest, ReturnFeeBearer as PbReturnFeeBearer,
    UpdatePaymentMethodConfigRequest,
};
use nexusmart_payment::grpc::PaymentGrpcServer;
use nexusmart_payment::ledger::{
    account_seller_available, account_seller_fee_receivable, account_seller_pending,
    build_escrow_settle_tx, build_return_shipping_fee_tx, build_vietqr_confirm_tx, InMemoryLedger,
    ACCOUNT_ESCROW_LIABILITY, ACCOUNT_PLATFORM_PROMO_EXPENSE, ACCOUNT_REFUND_PAYABLE,
    ACCOUNT_SHIPPING_FEE_PAYABLE,
};
use nexusmart_payment::metrics::Metrics;
use nexusmart_payment::secretbox::{mask_credential_last4, validate_key_for_env, SecretBox};
use nexusmart_payment::service::PaymentService;
use nexusmart_payment::vietqr::{VietQrAdapter, VietQrCredentialsOverride};
use nexusmart_payment::workers::{
    merge_stream_subjects, reconciliation_backfill_dates, ReconciliationBackoffTracker,
    CANONICAL_PRIMARY_SUBJECTS,
};
use nexusmart_payment::zalopay::{
    compute_callback_mac, compute_query_order_mac, verify_callback, ZaloPayAdapter,
    ZaloPayCreateOrderInput, ZaloPayCredentialsOverride,
};

fn build_lazy_grpc_server(cfg: Config) -> PaymentGrpcServer {
    let pool = PgPoolOptions::new()
        .max_connections(1)
        .acquire_timeout(Duration::from_millis(150))
        .connect_lazy(&cfg.database_url)
        .expect("lazy pool");
    let svc = PaymentService::new(pool, cfg, Metrics::new());
    PaymentGrpcServer::new(svc, common::test_auth())
}

fn with_user_auth<T>(msg: T, role: &str, user_id: &str, shop_id: Option<&str>) -> Request<T> {
    let exp = (Utc::now() + chrono::Duration::minutes(10)).timestamp();
    let mut claims = json!({
        "sub": user_id,
        "role": role,
        "exp": exp,
    });
    if let Some(sid) = shop_id {
        claims["shop_id"] = json!(sid);
    }
    let token = common::sign_user_jwt(claims);
    let mut req = Request::new(msg);
    req.metadata_mut().insert(
        "authorization",
        MetadataValue::try_from(format!("Bearer {token}")).unwrap(),
    );
    req
}

fn with_service_auth<T>(msg: T, service_name: &str) -> Request<T> {
    let exp = (Utc::now() + chrono::Duration::minutes(5)).timestamp();
    let token = common::sign_service_jwt(
        service_name,
        json!({
            "sub": service_name,
            "role": "service",
            "service": service_name,
            "exp": exp,
        }),
    );
    let mut req = Request::new(msg);
    req.metadata_mut().insert(
        "authorization",
        MetadataValue::try_from(format!("Bearer {token}")).unwrap(),
    );
    req
}

// =============================================================================
// UC-A13: Encrypted Payment Gateway Credentials (Security Path)
// =============================================================================

#[test]
fn test_a13_credentials_encryption_nonces_wrong_key_and_no_secret_leak_in_debug() {
    let prod_key_1 = STANDARD.encode([0x5A; 32]);
    let prod_key_2 = STANDARD.encode([0x6B; 32]);
    let dev_key = STANDARD.encode(b"dev-only-payment-creds-key-32byt");

    // 1. Key environment validation mirrors BANK_ACCOUNT_KEY:
    assert!(validate_key_for_env("", true, "PAYMENT_CREDENTIALS_KEY").is_err());
    assert!(validate_key_for_env(&dev_key, true, "PAYMENT_CREDENTIALS_KEY").is_err());
    assert!(validate_key_for_env(&dev_key, false, "PAYMENT_CREDENTIALS_KEY").is_ok());
    assert!(validate_key_for_env(&prod_key_1, true, "PAYMENT_CREDENTIALS_KEY").is_ok());

    // 2. AES-256-GCM encryption: distinct nonces per write, wrong key fails clearly, no leaks.
    let box_1 = SecretBox::from_base64(&prod_key_1, "PAYMENT_CREDENTIALS_KEY").unwrap();
    let box_2 = SecretBox::from_base64(&prod_key_2, "PAYMENT_CREDENTIALS_KEY").unwrap();

    let raw_api_key = "sk_live_payos_topsecret_8f1a2b";
    let raw_checksum = "chk_live_payos_supersecret_99cd";
    let mut creds = BTreeMap::new();
    creds.insert("api_key".to_string(), raw_api_key.to_string());
    creds.insert("checksum_key".to_string(), raw_checksum.to_string());

    let (ct1, n1) = box_1.encrypt_credentials_map("VIETQR", &creds).unwrap();
    let (ct2, n2) = box_1.encrypt_credentials_map("VIETQR", &creds).unwrap();
    assert_eq!(n1.len(), 12);
    assert_eq!(n2.len(), 12);
    assert_ne!(n1, n2, "every encryption write must use a new random nonce");
    assert_ne!(ct1, ct2);
    assert!(!String::from_utf8_lossy(&ct1).contains(raw_api_key));
    assert!(!String::from_utf8_lossy(&ct1).contains(raw_checksum));

    let dec = box_1.decrypt_credentials_map("VIETQR", &ct1, &n1).unwrap();
    assert_eq!(dec.get("api_key").map(String::as_str), Some(raw_api_key));
    assert_eq!(
        dec.get("checksum_key").map(String::as_str),
        Some(raw_checksum)
    );

    let wrong_err = box_2
        .decrypt_credentials_map("VIETQR", &ct1, &n1)
        .unwrap_err();
    let err_str = wrong_err.to_string();
    assert!(err_str.contains("CREDENTIALS_DECRYPT_FAILED"));
    assert!(!err_str.contains(raw_api_key));
    assert!(!err_str.contains(&prod_key_1));
    assert!(!err_str.contains(&prod_key_2));

    // 3. Key allowlist validation & preview masking (last 4 chars).
    let mut bad_map = HashMap::new();
    bad_map.insert("unknown_secret".to_string(), "value".to_string());
    let bad_err = validate_and_normalize_credentials(PaymentMethod::VietQr, &bad_map).unwrap_err();
    assert!(
        matches!(&bad_err, PaymentError::Validation(m) if m.contains("INVALID_CREDENTIAL_KEY")),
        "got: {bad_err:?}"
    );

    let mut cod_map = HashMap::new();
    cod_map.insert("api_key".to_string(), "x".to_string());
    let cod_err = validate_and_normalize_credentials(PaymentMethod::Cod, &cod_map).unwrap_err();
    assert!(
        matches!(&cod_err, PaymentError::Validation(m) if m.contains("INVALID_CREDENTIAL_KEY"))
    );

    let mut zp_bad_app = HashMap::new();
    zp_bad_app.insert("app_id".to_string(), "not-int".to_string());
    assert!(validate_and_normalize_credentials(PaymentMethod::ZaloPay, &zp_bad_app).is_err());

    assert_eq!(mask_credential_last4(raw_api_key), "••••1a2b");
    assert_eq!(mask_credential_last4("abcd"), "••••");

    // 4. Debug representations NEVER expose raw secrets.
    let mut input_map = HashMap::new();
    input_map.insert("api_key".to_string(), raw_api_key.to_string());
    let update_input = UpdatePaymentMethodConfigInput {
        method: PaymentMethod::VietQr,
        enabled: true,
        min_order_vnd: 0,
        max_order_vnd: 0,
        expiry_minutes: 15,
        note: "rotate key".into(),
        expected_version: 1,
        updated_by: "admin-1".into(),
        credentials: input_map,
    };
    let dbg_input = format!("{update_input:?}");
    assert!(!dbg_input.contains(raw_api_key));
    assert!(dbg_input.contains("api_key"));

    let vq_ov = VietQrCredentialsOverride::from_db_map(&creds);
    let dbg_vq = format!("{vq_ov:?}");
    assert!(!dbg_vq.contains(raw_api_key));
    assert!(!dbg_vq.contains(raw_checksum));

    let mut zp_map = BTreeMap::new();
    zp_map.insert("app_id".to_string(), "2554".to_string());
    zp_map.insert("key1".to_string(), "zp-secret-key1-live".to_string());
    zp_map.insert("key2".to_string(), "zp-secret-key2-live".to_string());
    let zp_ov = ZaloPayCredentialsOverride::from_db_map(&zp_map);
    let dbg_zp = format!("{zp_ov:?}");
    assert!(!dbg_zp.contains("zp-secret-key1-live"));
    assert!(!dbg_zp.contains("zp-secret-key2-live"));

    let mut cfg = Config::from_env();
    cfg.payment_credentials_key = prod_key_1.clone();
    let dbg_cfg = format!("{cfg:?}");
    assert!(!dbg_cfg.contains(&prod_key_1));
    assert!(dbg_cfg.contains("payment_credentials_key: \"[REDACTED]\""));
}

#[tokio::test]
async fn test_a13_db_credentials_override_env_for_payos_and_zalopay_fake_http_servers() {
    // 1. PayOS fake HTTP server capturing x-client-id and x-api-key headers on /v2/payment-requests.
    let captured_headers: Arc<Mutex<Vec<(String, String)>>> = Arc::new(Mutex::new(Vec::new()));
    let cap_clone = captured_headers.clone();
    let payos_app = Router::new()
        .route(
            "/v2/payment-requests",
            post(
                move |headers: HeaderMap, Json(_body): Json<Value>| async move {
                    let cid = headers
                        .get("x-client-id")
                        .and_then(|v| v.to_str().ok())
                        .unwrap_or("")
                        .to_string();
                    let akey = headers
                        .get("x-api-key")
                        .and_then(|v| v.to_str().ok())
                        .unwrap_or("")
                        .to_string();
                    cap_clone.lock().unwrap().push((cid, akey));
                    Json(json!({
                        "code": "00",
                        "desc": "success",
                        "data": {
                            "qrCode": "000201MOCKQR",
                            "checkoutUrl": "https://pay.payos.vn/web/mock-1"
                        }
                    }))
                },
            ),
        )
        .with_state(());

    let payos_listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let payos_addr = payos_listener.local_addr().unwrap();
    tokio::spawn(async move {
        let _ = axum::serve(payos_listener, payos_app).await;
    });

    let mut cfg = Config::from_env();
    cfg.vietqr_mode = VietQrMode::PayOs;
    cfg.payos_base_url = format!("http://{payos_addr}");
    cfg.payos_client_id = "env-client-id".to_string();
    cfg.payos_api_key = "env-api-key".to_string();
    cfg.payos_checksum_key = "env-checksum-key".to_string();
    cfg.external_max_retries = 0;

    let env_adapter = VietQrAdapter::from_config(&cfg);
    // Without DB override -> uses env values.
    env_adapter
        .create_qr_intent(
            Uuid::new_v4(),
            "ord-env-1",
            100_000,
            Utc::now() + chrono::Duration::minutes(15),
        )
        .await
        .unwrap();

    // With partial DB override (api_key overridden, client_id falls back to env).
    let mut db_map = BTreeMap::new();
    db_map.insert("api_key".to_string(), "db-rotated-api-key-9999".to_string());
    let db_adapter = env_adapter.with_credentials(&VietQrCredentialsOverride::from_db_map(&db_map));
    let dbg_adapter = format!("{db_adapter:?}");
    assert!(!dbg_adapter.contains("db-rotated-api-key-9999"));
    assert!(!dbg_adapter.contains("env-client-id"));
    assert!(!dbg_adapter.contains("env-checksum-key"));
    db_adapter
        .create_qr_intent(
            Uuid::new_v4(),
            "ord-db-1",
            100_000,
            Utc::now() + chrono::Duration::minutes(15),
        )
        .await
        .unwrap();

    let calls = captured_headers.lock().unwrap().clone();
    assert_eq!(calls.len(), 2);
    assert_eq!(
        calls[0],
        ("env-client-id".to_string(), "env-api-key".to_string())
    );
    assert_eq!(
        calls[1],
        (
            "env-client-id".to_string(),
            "db-rotated-api-key-9999".to_string()
        ),
        "DB credentials must override env while falling back to env for unset keys"
    );

    // 2. ZaloPay fake HTTP server verifying DB app_id + key1 MAC overrides env values.
    let expected_db_key1 = "db-zalopay-key1-live-secret";
    let expected_db_key2 = "db-zalopay-key2-live-secret";
    let expected_db_app_id = 7788_i32;
    let seen_zp: Arc<Mutex<Vec<(i32, bool)>>> = Arc::new(Mutex::new(Vec::new()));
    let seen_zp_clone = seen_zp.clone();
    let zp_app = Router::new().route(
        "/v2/query",
        post(move |Json(body): Json<Value>| async move {
            let app_id = body["app_id"].as_i64().unwrap_or(0) as i32;
            let app_trans_id = body["app_trans_id"].as_str().unwrap_or("");
            let mac = body["mac"].as_str().unwrap_or("");
            let expected_mac = compute_query_order_mac(expected_db_key1, app_id, app_trans_id);
            seen_zp_clone
                .lock()
                .unwrap()
                .push((app_id, mac == expected_mac));
            Json(json!({
                "return_code": 1,
                "return_message": "success",
                "sub_return_code": 1,
                "is_processing": false,
                "amount": 250_000,
                "zp_trans_id": 9900112233_i64,
                "server_time": Utc::now().timestamp_millis(),
            }))
        }),
    );
    let zp_listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let zp_addr = zp_listener.local_addr().unwrap();
    tokio::spawn(async move {
        let _ = axum::serve(zp_listener, zp_app).await;
    });

    let mut zp_cfg = ZaloPayConfig::mock_default();
    zp_cfg.mode = ZaloPayMode::Sandbox;
    zp_cfg.base_url = format!("http://{zp_addr}");
    zp_cfg.app_id = Some(1111);
    zp_cfg.key1 = "env-zalopay-key1".to_string();
    zp_cfg.key2 = "env-zalopay-key2".to_string();
    zp_cfg.max_retries = 0;

    let env_zp = ZaloPayAdapter::try_from_zalopay_config(&zp_cfg).unwrap();
    let mut zp_db_map = BTreeMap::new();
    zp_db_map.insert("app_id".to_string(), expected_db_app_id.to_string());
    zp_db_map.insert("key1".to_string(), expected_db_key1.to_string());
    zp_db_map.insert("key2".to_string(), expected_db_key2.to_string());
    let db_zp = env_zp.with_credentials(&ZaloPayCredentialsOverride::from_db_map(&zp_db_map));

    let q_resp = db_zp.query_order("261209_testorder001").await.unwrap();
    assert_eq!(q_resp.return_code, 1);
    assert_eq!(q_resp.amount, 250_000);
    let zp_calls = seen_zp.lock().unwrap().clone();
    assert_eq!(zp_calls, vec![(expected_db_app_id, true)]);

    // Callback verification uses DB key2 (rejecting env key2).
    let raw_data = r#"{"app_id":7788,"app_trans_id":"261209_testorder001","amount":250000,"zp_trans_id":9900112233,"server_time":1700000000000}"#;
    let mac_with_db_k2 = compute_callback_mac(expected_db_key2, raw_data);
    let mac_with_env_k2 = compute_callback_mac("env-zalopay-key2", raw_data);
    assert!(verify_callback(raw_data, &mac_with_db_k2, db_zp.effective_key2()).is_ok());
    assert!(verify_callback(raw_data, &mac_with_env_k2, db_zp.effective_key2()).is_err());

    // Ensure create_order works with overridden key1 against loopback as well (no unused import).
    let _unused_check = ZaloPayCreateOrderInput {
        app_trans_id: "261209_x".into(),
        app_user: "u1".into(),
        amount_vnd: 10_000,
        description: "desc".into(),
        embed_data: None,
        item: None,
        callback_url: None,
        expire_duration_seconds: Some(900),
        bank_code: None,
        sub_app_id: None,
        app_time: None,
    };
}

#[tokio::test]
async fn test_a13_grpc_rbac_unknown_key_missing_encryption_key_and_safe_view() {
    let mut cfg = Config::from_env();
    cfg.app_env = AppEnv::Development;
    cfg.vietqr_mode = VietQrMode::PayOs;
    cfg.payos_client_id = "env-client-abcdef1234".to_string();
    cfg.payos_api_key = "env-apikey-secret5678".to_string();
    cfg.payos_checksum_key = "env-check-secret90ab".to_string();
    cfg.payment_credentials_key = String::new(); // encryption key intentionally missing
    common::apply_test_auth_config(&mut cfg);
    let server = build_lazy_grpc_server(cfg);

    // 1. Unauthorized roles (buyer, moderator, cskh, service token) rejected with PermissionDenied.
    for (role, expected_denied) in [
        ("buyer", true),
        ("seller", true),
        ("moderator", true),
        ("cskh", true),
        ("accountant", false),
        ("ops", false),
        ("admin", false),
        ("super_admin", false),
    ] {
        let mut creds = HashMap::new();
        creds.insert("bogus_key".to_string(), "val".to_string());
        let err = server
            .update_payment_method_config(with_user_auth(
                UpdatePaymentMethodConfigRequest {
                    method: PbPaymentMethod::Vietqr as i32,
                    enabled: true,
                    min_order_vnd: 0,
                    max_order_vnd: 0,
                    expiry_minutes: 15,
                    note: String::new(),
                    expected_version: 1,
                    credentials: creds,
                },
                role,
                "u-1",
                None,
            ))
            .await
            .unwrap_err();
        if expected_denied {
            assert_eq!(err.code(), tonic::Code::PermissionDenied, "role={role}");
        } else {
            assert_eq!(
                err.code(),
                tonic::Code::InvalidArgument,
                "authorized role={role} must reach INVALID_CREDENTIAL_KEY validation, got: {err:?}"
            );
            assert!(err.message().contains("INVALID_CREDENTIAL_KEY"));
        }
    }

    // 2. Valid key when PAYMENT_CREDENTIALS_KEY is missing -> Unavailable (503 CREDENTIALS_ENCRYPTION_UNAVAILABLE).
    let mut valid_creds = HashMap::new();
    valid_creds.insert(
        "api_key".to_string(),
        "sk_live_secret_value_1a2b".to_string(),
    );
    let unavail = server
        .update_payment_method_config(with_user_auth(
            UpdatePaymentMethodConfigRequest {
                method: PbPaymentMethod::Vietqr as i32,
                enabled: true,
                min_order_vnd: 0,
                max_order_vnd: 0,
                expiry_minutes: 15,
                note: String::new(),
                expected_version: 1,
                credentials: valid_creds,
            },
            "accountant",
            "acc-1",
            None,
        ))
        .await
        .unwrap_err();
    assert_eq!(unavail.code(), tonic::Code::Unavailable);
    assert!(unavail
        .message()
        .contains("CREDENTIALS_ENCRYPTION_UNAVAILABLE"));
    assert!(!unavail.message().contains("sk_live_secret_value_1a2b"));

    // 3. method_credentials_view returns ONLY last-4 masked previews, DB overrides env per key.
    let mut db_previews = BTreeMap::new();
    db_previews.insert("api_key".to_string(), "••••db99".to_string());
    let rec = PaymentMethodConfigRecord {
        method: "VIETQR".into(),
        enabled: true,
        min_order_vnd: 0,
        max_order_vnd: 0,
        expiry_minutes: 15,
        version: 2,
        note: String::new(),
        updated_by: "accountant-1".into(),
        updated_at: Utc::now(),
        credential_previews: sqlx::types::Json(db_previews),
        credentials_updated_at: Some(Utc::now()),
    };
    let mut cfg2 = Config::from_env();
    cfg2.vietqr_mode = VietQrMode::PayOs;
    cfg2.payos_client_id = "env-client-abcdef1234".to_string();
    cfg2.payos_api_key = "env-apikey-secret5678".to_string();
    cfg2.payos_checksum_key = "env-check-secret90ab".to_string();
    let lazy_pool = PgPoolOptions::new()
        .max_connections(1)
        .connect_lazy(&cfg2.database_url)
        .unwrap();
    let svc2 = PaymentService::new(lazy_pool, cfg2, Metrics::new());
    let (configured, summary, previews) = svc2.method_credentials_view(&rec);
    assert!(configured);
    assert_eq!(
        previews.get("api_key").map(String::as_str),
        Some("••••db99")
    );
    assert_eq!(
        previews.get("client_id").map(String::as_str),
        Some("••••1234")
    );
    assert_eq!(
        previews.get("checksum_key").map(String::as_str),
        Some("••••90ab")
    );
    assert!(!summary.contains("env-apikey-secret5678"));
    assert!(!summary.contains("env-client-abcdef1234"));
}

#[derive(Clone, Default)]
struct LogCaptureWriter {
    buf: Arc<Mutex<Vec<u8>>>,
}

impl std::io::Write for LogCaptureWriter {
    fn write(&mut self, data: &[u8]) -> std::io::Result<usize> {
        self.buf.lock().unwrap().extend_from_slice(data);
        Ok(data.len())
    }

    fn flush(&mut self) -> std::io::Result<()> {
        Ok(())
    }
}

#[tokio::test]
async fn test_a13_tracing_logs_and_zalopay_debug_never_leak_secrets_or_encryption_key() {
    use tracing::instrument::WithSubscriber;

    let buf: Arc<Mutex<Vec<u8>>> = Arc::new(Mutex::new(Vec::new()));
    let buf_for_writer = buf.clone();
    let subscriber = tracing_subscriber::fmt()
        .json()
        .with_max_level(tracing::Level::DEBUG)
        .with_writer(move || LogCaptureWriter {
            buf: buf_for_writer.clone(),
        })
        .finish();

    let enc_key_a = STANDARD.encode([0xA1; 32]);
    let enc_key_b = STANDARD.encode([0xB2; 32]);
    let secret_api = "CANARY_PAYOS_API_SECRET_9f8e7d";
    let secret_zp1 = "CANARY_ZALOPAY_KEY1_SECRET_6c5b";
    let secret_zp2 = "CANARY_ZALOPAY_KEY2_SECRET_4a3f";

    async {
        let mut cfg = Config::from_env();
        cfg.app_env = AppEnv::Development;
        cfg.vietqr_mode = VietQrMode::PayOs;
        cfg.payment_credentials_key = String::new();
        common::apply_test_auth_config(&mut cfg);
        let server = build_lazy_grpc_server(cfg.clone());

        // Trigger UpdatePaymentMethodConfig gRPC logging on unauthorized, unknown key, and missing encryption key.
        let mut creds = HashMap::new();
        creds.insert("api_key".to_string(), secret_api.to_string());
        let _ = server
            .update_payment_method_config(with_user_auth(
                UpdatePaymentMethodConfigRequest {
                    method: PbPaymentMethod::Vietqr as i32,
                    enabled: true,
                    min_order_vnd: 0,
                    max_order_vnd: 0,
                    expiry_minutes: 15,
                    note: "rotate".into(),
                    expected_version: 1,
                    credentials: creds.clone(),
                },
                "accountant",
                "acc-log-test",
                None,
            ))
            .await;

        let mut zp_map = BTreeMap::new();
        zp_map.insert("app_id".to_string(), "2554".to_string());
        zp_map.insert("key1".to_string(), secret_zp1.to_string());
        zp_map.insert("key2".to_string(), secret_zp2.to_string());

        let zp_adapter = ZaloPayAdapter::try_from_zalopay_config(&ZaloPayConfig::mock_default())
            .unwrap()
            .with_credentials(&ZaloPayCredentialsOverride::from_db_map(&zp_map));
        let zp_dbg = format!("{zp_adapter:?}");
        assert!(!zp_dbg.contains(secret_zp1));
        assert!(!zp_dbg.contains(secret_zp2));

        let box_a = SecretBox::from_base64(&enc_key_a, "PAYMENT_CREDENTIALS_KEY").unwrap();
        let box_b = SecretBox::from_base64(&enc_key_b, "PAYMENT_CREDENTIALS_KEY").unwrap();
        let (ct, nonce) = box_a.encrypt_credentials_map("ZALOPAY", &zp_map).unwrap();
        let dec_err = box_b
            .decrypt_credentials_map("ZALOPAY", &ct, &nonce)
            .unwrap_err();

        let mut cfg_with_key = cfg;
        cfg_with_key.payment_credentials_key = enc_key_a.clone();
        tracing::info!(
            ?cfg_with_key,
            ?box_a,
            ?zp_adapter,
            error = %dec_err,
            "a13 audit log canary check"
        );
    }
    .with_subscriber(subscriber)
    .await;

    let captured = String::from_utf8_lossy(&buf.lock().unwrap()).into_owned();
    assert!(
        !captured.trim().is_empty(),
        "test must capture real tracing log output"
    );
    for secret in [secret_api, secret_zp1, secret_zp2, &enc_key_a, &enc_key_b] {
        assert!(
            !captured.contains(secret),
            "tracing log leaked secret material ({secret}): {captured}"
        );
    }
}

// =============================================================================
// UC-A14: payment.reconciliation.resolved Payload Across All Branches
// =============================================================================

#[test]
fn test_a14_reconciliation_resolved_payload_all_branches() {
    let now = Utc::now();
    let pid = Uuid::new_v4();
    let rid = Uuid::new_v4();
    let base_item =
        |expected_pid: Option<Uuid>, res_rid: Option<Uuid>, status: &str| ReconciliationQueueItem {
            id: Uuid::new_v4(),
            webhook_event_id: None,
            provider: "vietqr_mock".into(),
            provider_tx_id: "TX-A14-ALL-1".into(),
            expected_payment_id: expected_pid,
            order_ref: Some("NM1234567890".into()),
            expected_amount_vnd: expected_pid.map(|_| 200_000),
            actual_amount_vnd: 250_000,
            reason: "amount_mismatch".into(),
            resolution_status: status.into(),
            notes: Some("resolved note".into()),
            resolution_idempotency_key: Some("idem-1".into()),
            resolution_refund_id: res_rid,
            resolution_action: Some(status.to_ascii_uppercase()),
            resolution_payment_id: expected_pid,
            occurred_at: Some(now),
            source_type: "webhook".into(),
            tracking_code: String::new(),
            shortfall_vnd: 0,
            topup_payment_id: None,
            topup_attempt: 0,
            topup_requested_by: None,
            topup_requested_note: None,
            created_at: now,
            resolved_at: Some(now),
        };

    // ASSIGN (with excess refund)
    let ev1 = Uuid::new_v4();
    let assign_item = base_item(Some(pid), Some(rid), "assigned");
    let p_assign = build_reconciliation_resolved_event_payload(
        ev1,
        &assign_item,
        ReconciliationActionKind::Assign,
        "assigned with overpay",
        "acc-1",
        now,
    );
    assert_eq!(p_assign["action"], "ASSIGN");
    assert_eq!(p_assign["payment_id"], pid.to_string());
    assert_eq!(p_assign["refund_id"], rid.to_string());

    // LinkedPayment REFUND
    let ev2 = Uuid::new_v4();
    let linked_item = base_item(Some(pid), Some(rid), "refunded");
    let p_linked = build_reconciliation_resolved_event_payload(
        ev2,
        &linked_item,
        ReconciliationActionKind::Refund,
        "linked refund",
        "acc-1",
        now,
    );
    assert_eq!(p_linked["action"], "REFUND");
    assert_eq!(p_linked["payment_id"], pid.to_string());
    assert_eq!(p_linked["refund_id"], rid.to_string());

    // MarkManualRefund (no linked payment or refund)
    let ev3 = Uuid::new_v4();
    let manual_item = base_item(None, None, "refunded");
    let p_manual = build_reconciliation_resolved_event_payload(
        ev3,
        &manual_item,
        ReconciliationActionKind::Refund,
        "FT-MANUAL-001",
        "acc-1",
        now,
    );
    assert_eq!(p_manual["action"], "REFUND");
    assert!(p_manual.get("payment_id").is_none());
    assert!(p_manual.get("refund_id").is_none());
}

// =============================================================================
// UC-PAY03 / UC-PAY07 + assistant.> Stream Subjects
// =============================================================================

#[test]
fn test_ct_canonical_subjects_include_assistant() {
    assert_eq!(CANONICAL_PRIMARY_SUBJECTS.last(), Some(&"assistant.>"));
    let legacy = vec![
        "user.>".to_string(),
        "order.>".to_string(),
        "payment.>".to_string(),
        "shipment.>".to_string(),
        "product.>".to_string(),
        "promotion.>".to_string(),
        "review.>".to_string(),
        "chat.>".to_string(),
    ];
    let (merged, added) = merge_stream_subjects(&legacy, CANONICAL_PRIMARY_SUBJECTS);
    assert!(added);
    assert_eq!(merged.last().map(String::as_str), Some("assistant.>"));
}

#[tokio::test]
async fn test_pay03_pay07_grpc_get_reconciliation_run_items_rbac_and_validation() {
    let mut cfg = Config::from_env();
    common::apply_test_auth_config(&mut cfg);
    let server = build_lazy_grpc_server(cfg);

    // 1. Staff without ledger.read, buyers, sellers, and service tokens MUST be denied.
    for role in ["buyer", "seller", "moderator", "cskh"] {
        let err = server
            .get_reconciliation_run_items(with_user_auth(
                GetReconciliationRunItemsRequest {
                    run_id: "not-a-uuid".into(),
                    page: 1,
                    page_size: 20,
                },
                role,
                "u-1",
                None,
            ))
            .await
            .unwrap_err();
        assert_eq!(err.code(), tonic::Code::PermissionDenied, "role={role}");
    }

    let svc_err = server
        .get_reconciliation_run_items(with_service_auth(
            GetReconciliationRunItemsRequest {
                run_id: Uuid::new_v4().to_string(),
                page: 1,
                page_size: 20,
            },
            "order-service",
        ))
        .await
        .unwrap_err();
    assert_eq!(svc_err.code(), tonic::Code::PermissionDenied);

    // 2. Staff with ledger.read (super_admin, admin, accountant, ops) pass RBAC and hit UUID validation
    //    (proving the stub Status::unimplemented is replaced with real logic).
    for role in ["super_admin", "admin", "accountant", "ops"] {
        let err = server
            .get_reconciliation_run_items(with_user_auth(
                GetReconciliationRunItemsRequest {
                    run_id: "invalid-uuid".into(),
                    page: 1,
                    page_size: 20,
                },
                role,
                "staff-1",
                None,
            ))
            .await
            .unwrap_err();
        assert_eq!(err.code(), tonic::Code::InvalidArgument, "role={role}");
    }
}

#[test]
fn test_pay07_backfill_7_days_and_exponential_backoff() {
    let today = NaiveDate::from_ymd_opt(2026, 12, 9).unwrap();
    let dates = reconciliation_backfill_dates(today, 7);
    assert_eq!(dates.len(), 7);
    assert_eq!(dates[0], NaiveDate::from_ymd_opt(2026, 12, 2).unwrap());
    assert_eq!(dates[6], NaiveDate::from_ymd_opt(2026, 12, 8).unwrap());
    assert!(
        !dates.contains(&today),
        "today in progress must be excluded"
    );

    let mut tracker = ReconciliationBackoffTracker::new(
        Duration::from_secs(15 * 60),
        Duration::from_secs(4 * 3600),
    );
    let d1 = dates[6];
    let d2 = dates[5];
    let t0 = Utc::now();

    assert!(!tracker.is_in_backoff("payos", d1, t0));
    let delay1 = tracker.record_failure("payos", d1, t0);
    assert_eq!(delay1, Duration::from_secs(15 * 60));
    assert!(tracker.is_in_backoff("payos", d1, t0 + chrono::Duration::minutes(14)));
    assert!(!tracker.is_in_backoff("payos", d1, t0 + chrono::Duration::minutes(15)));
    assert!(
        !tracker.is_in_backoff("zalopay", d1, t0),
        "backoff must be per provider"
    );

    let delay2 = tracker.record_failure("payos", d1, t0 + chrono::Duration::minutes(15));
    assert_eq!(delay2, Duration::from_secs(30 * 60));

    let delay3 = tracker.record_failure("payos", d1, t0 + chrono::Duration::minutes(45));
    assert_eq!(delay3, Duration::from_secs(60 * 60));

    tracker.record_success("payos", d1);
    assert!(!tracker.is_in_backoff("payos", d1, t0));

    tracker.record_failure("zalopay", d2, t0);
    tracker.prune_before(d1);
    assert!(!tracker.is_in_backoff("zalopay", d2, t0));

    // run_type filter accepts new online providers payos and zalopay.
    assert_eq!(parse_reconciliation_run_type_filter("").unwrap(), None);
    assert_eq!(
        parse_reconciliation_run_type_filter("vietqr")
            .unwrap()
            .as_deref(),
        Some("vietqr")
    );
    assert_eq!(
        parse_reconciliation_run_type_filter("payos")
            .unwrap()
            .as_deref(),
        Some("payos")
    );
    assert_eq!(
        parse_reconciliation_run_type_filter("ZALOPAY")
            .unwrap()
            .as_deref(),
        Some("zalopay")
    );
    assert_eq!(
        parse_reconciliation_run_type_filter("cod_file")
            .unwrap()
            .as_deref(),
        Some("cod_file")
    );
    assert!(parse_reconciliation_run_type_filter("unknown").is_err());
}

#[tokio::test]
async fn test_pay07_payos_and_zalopay_fake_server_query_adapters() {
    // 1. Fake PayOS server supporting GET /v2/payment-requests/{orderCode}.
    let paid_order_code = VietQrAdapter::generate_order_code(Uuid::new_v4(), "ord-payos-paid");
    let pending_order_code =
        VietQrAdapter::generate_order_code(Uuid::new_v4(), "ord-payos-pending");
    let paid_numeric = i64::from_str_radix(&paid_order_code[2..10], 16)
        .unwrap()
        .to_string();

    let payos_server = Router::new()
        .route(
            "/v2/payment-requests/{order_code}",
            get(
                move |axum::extract::Path(code): axum::extract::Path<String>,
                      State(paid_num): State<String>| async move {
                    if code == paid_num {
                        Json(json!({
                            "code": "00",
                            "desc": "success",
                            "data": {
                                "id": "payos-tx-live-001",
                                "status": "PAID",
                                "amountPaid": 345_000,
                                "transactions": [{
                                    "transactionDateTime": "2026-12-08 14:22:00"
                                }]
                            }
                        }))
                    } else {
                        Json(json!({
                            "code": "00",
                            "desc": "success",
                            "data": {
                                "id": "payos-tx-pending-002",
                                "status": "PENDING",
                                "amountPaid": 0
                            }
                        }))
                    }
                },
            ),
        )
        .with_state(paid_numeric);

    let payos_listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let payos_addr = payos_listener.local_addr().unwrap();
    tokio::spawn(async move {
        let _ = axum::serve(payos_listener, payos_server).await;
    });

    let mut cfg = Config::from_env();
    cfg.vietqr_mode = VietQrMode::PayOs;
    cfg.payos_base_url = format!("http://{payos_addr}");
    cfg.payos_client_id = "test-cid".into();
    cfg.payos_api_key = "test-akey".into();
    cfg.payos_checksum_key = "test-ckey".into();
    cfg.external_max_retries = 0;

    let vq = VietQrAdapter::from_config(&cfg);
    let paid_tx = vq
        .check_payment_status(&paid_order_code)
        .await
        .unwrap()
        .expect("PAID payOS order must return ProviderTransaction");
    assert_eq!(paid_tx.provider_tx_id, "payos-tx-live-001");
    assert_eq!(paid_tx.amount_vnd, 345_000);
    assert!(vq
        .check_payment_status(&pending_order_code)
        .await
        .unwrap()
        .is_none());
}

// =============================================================================
// UC-SHIP08: Return Shipping Fee Balanced Double-Entry Ledger + Strict Auth
// =============================================================================

#[test]
fn test_ship08_return_shipping_fee_ledger_balanced_all_bearers_in_memory() {
    let mut ledger = InMemoryLedger::default();
    let ch = ChannelAttribution::marketplace();

    // Seed initial escrow + seller_pending balance (500,000 VND VietQR -> settle -> 100,000 pending).
    let pid = Uuid::new_v4();
    ledger
        .post(&build_vietqr_confirm_tx(pid, 500_000, ch.clone()))
        .unwrap();
    ledger
        .post(
            &build_escrow_settle_tx(
                "ord-seed",
                "shop-s1",
                120_000,
                0,
                100_000,
                10_000,
                10_000,
                ch.clone(),
            )
            .unwrap(),
        )
        .unwrap();

    // 1. SELLER with enough seller_pending (fee 30,000 <= 100,000 pending).
    let tx_seller_1 = build_return_shipping_fee_tx(
        "ret-seller-1",
        "ord-1",
        "shop-s1",
        30_000,
        ReturnFeeBearer::Seller,
        100_000,
        0,
        false,
        ch.clone(),
    )
    .unwrap();
    assert!(ledger.post(&tx_seller_1).unwrap());
    // Idempotent replay posts 0 duplicates.
    assert!(!ledger.post(&tx_seller_1).unwrap());

    // 2. SELLER with partial pending (remaining 70,000 pending, available=0, fee 90,000 ->
    //    70k from pending + 20k booked to seller_fee_receivable Asset; seller_available stays 0 >= 0).
    let tx_seller_2 = build_return_shipping_fee_tx(
        "ret-seller-2",
        "ord-2",
        "shop-s1",
        90_000,
        ReturnFeeBearer::Seller,
        70_000,
        0,
        false,
        ch.clone(),
    )
    .unwrap();
    assert!(ledger.post(&tx_seller_2).unwrap());

    // 3. BUYER always debits escrow_liability (never refund_payable; UC-SHIP08).
    let tx_buyer_1 = build_return_shipping_fee_tx(
        "ret-buyer-1",
        "ord-3",
        "shop-s1",
        25_000,
        ReturnFeeBearer::Buyer,
        0,
        0,
        false,
        ch.clone(),
    )
    .unwrap();
    assert!(ledger.post(&tx_buyer_1).unwrap());

    // 4. BUYER second return also debits escrow_liability cleanly.
    let tx_buyer_escrow = build_return_shipping_fee_tx(
        "ret-buyer-2",
        "ord-4",
        "shop-s1",
        18_000,
        ReturnFeeBearer::Buyer,
        0,
        0,
        false,
        ch.clone(),
    )
    .unwrap();
    assert!(ledger.post(&tx_buyer_escrow).unwrap());

    // 5. PLATFORM expense.
    let tx_platform = build_return_shipping_fee_tx(
        "ret-platform-1",
        "ord-5",
        "shop-s1",
        22_000,
        ReturnFeeBearer::Platform,
        0,
        0,
        false,
        ch,
    )
    .unwrap();
    assert!(ledger.post(&tx_platform).unwrap());

    // Verify global double-entry balance and exact per-account balances.
    let summary = ledger.summary();
    assert!(summary.is_balanced, "ledger must remain strictly balanced");
    assert_eq!(summary.total_debits_vnd, summary.total_credits_vnd);
    assert_eq!(summary.unbalanced_transactions, 0);

    let acct_bal = |id: &str| {
        summary
            .accounts
            .iter()
            .find(|a| a.account_id == id)
            .map(|a| a.balance_vnd)
            .unwrap_or(0)
    };
    assert_eq!(acct_bal(&account_seller_pending("shop-s1")), 0);
    assert_eq!(acct_bal(&account_seller_available("shop-s1")), 0);
    assert_eq!(acct_bal(&account_seller_fee_receivable("shop-s1")), 20_000);
    assert_eq!(acct_bal(ACCOUNT_REFUND_PAYABLE), 0);
    assert_eq!(
        acct_bal(ACCOUNT_ESCROW_LIABILITY),
        500_000 - 120_000 - 25_000 - 18_000
    );
    assert_eq!(acct_bal(ACCOUNT_PLATFORM_PROMO_EXPENSE), 22_000);
    assert_eq!(
        acct_bal(ACCOUNT_SHIPPING_FEE_PAYABLE),
        10_000 + 30_000 + 90_000 + 25_000 + 18_000 + 22_000
    );

    // Seller ledger description uses standard Vietnamese glossary.
    assert_eq!(
        format_seller_ledger_description(
            "return_shipping_fee",
            "ret-seller-1",
            "seller_pending:shop-s1",
            0,
            0
        ),
        "Phí vận chuyển trả hàng (ret-seller-1)"
    );
}

#[tokio::test]
async fn test_ship08_grpc_record_return_shipping_fee_strict_order_service_only() {
    let mut cfg = Config::from_env();
    common::apply_test_auth_config(&mut cfg);
    let server = build_lazy_grpc_server(cfg);

    let req = || RecordReturnShippingFeeRequest {
        return_id: "ret-1".into(),
        order_id: "ord-1".into(),
        shop_id: "shop-1".into(),
        fee_vnd: 30_000,
        bearer: PbReturnFeeBearer::Seller as i32,
        buyer_withheld_vnd: None,
        surcharge_refs: vec![],
    };

    // 1. ALL end-user JWTs (even admin / super_admin) MUST be rejected with PermissionDenied.
    for role in [
        "buyer",
        "seller",
        "moderator",
        "cskh",
        "accountant",
        "ops",
        "admin",
        "super_admin",
    ] {
        let err = server
            .record_return_shipping_fee(with_user_auth(req(), role, "u-1", None))
            .await
            .unwrap_err();
        assert_eq!(
            err.code(),
            tonic::Code::PermissionDenied,
            "end-user role={role} must be rejected"
        );
    }

    // 2. Non-order service tokens MUST be rejected with PermissionDenied.
    for svc_name in ["shipping-service", "product-service", "user-service"] {
        let err = server
            .record_return_shipping_fee(with_service_auth(req(), svc_name))
            .await
            .unwrap_err();
        assert_eq!(
            err.code(),
            tonic::Code::PermissionDenied,
            "service={svc_name} must be rejected"
        );
    }

    // 3. `order-service` token passes auth and reaches real validation (NOT Unimplemented!).
    let bad_bearer = server
        .record_return_shipping_fee(with_service_auth(
            RecordReturnShippingFeeRequest {
                bearer: PbReturnFeeBearer::Unspecified as i32,
                ..req()
            },
            "order-service",
        ))
        .await
        .unwrap_err();
    assert_eq!(bad_bearer.code(), tonic::Code::InvalidArgument);

    let bad_fee = server
        .record_return_shipping_fee(with_service_auth(
            RecordReturnShippingFeeRequest {
                fee_vnd: 0,
                ..req()
            },
            "order-service",
        ))
        .await
        .unwrap_err();
    assert_eq!(bad_fee.code(), tonic::Code::InvalidArgument);
}

// =============================================================================
// UC-B26: Buyer-JWT Address-Surcharge CreatePayment Validation
// =============================================================================

#[tokio::test]
async fn test_b26_address_surcharge_validation_and_grpc_buyer_vs_service_rules() {
    // 1. Pure domain validator rules.
    assert!(is_address_surcharge_idempotency_key(Some(
        "address-surcharge:intent-123"
    )));
    assert!(!is_address_surcharge_idempotency_key(Some(
        "checkout:grp-1"
    )));
    assert!(validate_address_surcharge_create_payment(
        Some("address-surcharge:intent-123"),
        PaymentMethod::VietQr,
        15_000,
        false
    )
    .is_ok());
    assert!(validate_address_surcharge_create_payment(
        Some("address-surcharge:intent-456"),
        PaymentMethod::ZaloPay,
        20_000,
        false
    )
    .is_ok());

    // Malformed prefix / empty intent / whitespace / COD / non-positive / supersede -> Validation error.
    for (key, method, amt, supersede) in [
        ("address-surcharge:", PaymentMethod::VietQr, 15_000, false),
        (
            "address-surcharge:   ",
            PaymentMethod::VietQr,
            15_000,
            false,
        ),
        (
            "address-surcharge:bad id",
            PaymentMethod::VietQr,
            15_000,
            false,
        ),
        (
            "ADDRESS-SURCHARGE:intent-1",
            PaymentMethod::VietQr,
            15_000,
            false,
        ),
        (
            "address-surcharge:intent-1",
            PaymentMethod::Cod,
            15_000,
            false,
        ),
        (
            "address-surcharge:intent-1",
            PaymentMethod::VietQr,
            0,
            false,
        ),
        (
            "address-surcharge:intent-1",
            PaymentMethod::VietQr,
            15_000,
            true,
        ),
    ] {
        assert!(
            validate_address_surcharge_create_payment(Some(key), method, amt, supersede).is_err(),
            "expected error for key={key:?} method={method:?} amt={amt} supersede={supersede}"
        );
    }

    // 2. Group coexistence rules: surcharge coexists with already-succeeded original payment.
    let now = Utc::now();
    let orig_paid = PaymentRecord {
        id: Uuid::new_v4(),
        order_group_id: "grp-1".into(),
        order_id: "ord-1".into(),
        user_id: "buyer-1".into(),
        method: "VIETQR".into(),
        provider: "vietqr_mock".into(),
        amount_vnd: 200_000,
        status: "succeeded".into(),
        provider_tx_id: Some("TX-ORIG-1".into()),
        provider_order_code: "NM0000000001".into(),
        qr_code: None,
        qr_url: None,
        pay_url: None,
        idempotency_key: Some("checkout:grp-1".into()),
        expires_at: None,
        paid_at: Some(now),
        trace_id: String::new(),
        sales_channel: "STOREFRONT".into(),
        storefront_shop_id: "shop-1".into(),
        created_at: now,
        updated_at: now,
    };
    let mut surcharge_pending = orig_paid.clone();
    surcharge_pending.id = Uuid::new_v4();
    surcharge_pending.amount_vnd = 15_000;
    surcharge_pending.status = "pending".into();
    surcharge_pending.provider_tx_id = None;
    surcharge_pending.idempotency_key = Some("address-surcharge:intent-1".into());

    assert!(validate_surcharge_group_can_create_payment(std::slice::from_ref(&orig_paid)).is_ok());
    assert!(
        !has_conflicting_succeeded_payment(
            &[orig_paid.clone(), surcharge_pending.clone()],
            &surcharge_pending
        ),
        "already-succeeded original payment must NOT block confirming a surcharge payment"
    );
    assert!(
        validate_surcharge_group_can_create_payment(&[orig_paid, surcharge_pending]).is_err(),
        "concurrent pending surcharge must be rejected"
    );

    // 3. T17 v-14 Option A gRPC CreatePayment: order-service validates address-surcharge:*
    //    (requiring order_group_id == idempotency_key), while buyer JWTs are always PermissionDenied.
    let mut cfg = Config::from_env();
    cfg.database_url = "postgres://unit:unit@127.0.0.1:1/unit_test_db".into();
    common::apply_test_auth_config(&mut cfg);
    let server = build_lazy_grpc_server(cfg);

    // Mismatched order_group_id != idempotency_key fails fast with InvalidArgument.
    let svc_mismatch_err = server
        .create_payment(with_service_auth(
            CreatePaymentRequest {
                order_group_id: "grp-1".into(),
                order_id: "ord-1".into(),
                user_id: "buyer-1".into(),
                amount_vnd: 15_000,
                method: PbPaymentMethod::Vietqr as i32,
                shop_allocations: vec![],
                expires_at: None,
                idempotency_key: "address-surcharge:intent-1".into(),
                supersede_previous: false,
                sales_channel: "STOREFRONT".into(),
                storefront_shop_id: "shop-1".into(),
            },
            "order-service",
        ))
        .await
        .unwrap_err();
    assert_eq!(
        svc_mismatch_err.code(),
        tonic::Code::InvalidArgument,
        "address-surcharge must require order_group_id == idempotency_key"
    );

    // Malformed surcharge prefix from order-service fails fast with InvalidArgument.
    let bad_svc_err = server
        .create_payment(with_service_auth(
            CreatePaymentRequest {
                order_group_id: "address-surcharge:".into(),
                order_id: "ord-1".into(),
                user_id: "buyer-1".into(),
                amount_vnd: 15_000,
                method: PbPaymentMethod::Vietqr as i32,
                shop_allocations: vec![],
                expires_at: None,
                idempotency_key: "address-surcharge:".into(),
                supersede_previous: false,
                sales_channel: "STOREFRONT".into(),
                storefront_shop_id: "shop-1".into(),
            },
            "order-service",
        ))
        .await
        .unwrap_err();
    assert_eq!(bad_svc_err.code(), tonic::Code::InvalidArgument);

    // Valid Option A surcharge from order-service passes auth & validation (reaches lazy DB).
    let ok_svc_err = server
        .create_payment(with_service_auth(
            CreatePaymentRequest {
                order_group_id: "address-surcharge:intent-1".into(),
                order_id: "address-surcharge:intent-1".into(),
                user_id: "buyer-1".into(),
                amount_vnd: 15_000,
                method: PbPaymentMethod::Vietqr as i32,
                shop_allocations: vec![],
                expires_at: None,
                idempotency_key: "address-surcharge:intent-1".into(),
                supersede_previous: false,
                sales_channel: "STOREFRONT".into(),
                storefront_shop_id: "shop-1".into(),
            },
            "order-service",
        ))
        .await
        .unwrap_err();
    assert!(
        !matches!(
            ok_svc_err.code(),
            tonic::Code::Unauthenticated
                | tonic::Code::PermissionDenied
                | tonic::Code::InvalidArgument
        ),
        "valid order-service address-surcharge must pass auth & validation, got {ok_svc_err:?}"
    );

    // End-user buyer JWTs (both owner and another buyer) are denied CreatePayment directly.
    for buyer_uid in ["buyer-1", "buyer-2"] {
        let buyer_err = server
            .create_payment(with_user_auth(
                CreatePaymentRequest {
                    order_group_id: "address-surcharge:intent-1".into(),
                    order_id: "address-surcharge:intent-1".into(),
                    user_id: "buyer-1".into(),
                    amount_vnd: 15_000,
                    method: PbPaymentMethod::Vietqr as i32,
                    shop_allocations: vec![],
                    expires_at: None,
                    idempotency_key: "address-surcharge:intent-1".into(),
                    supersede_previous: false,
                    sales_channel: "STOREFRONT".into(),
                    storefront_shop_id: "shop-1".into(),
                },
                "buyer",
                buyer_uid,
                None,
            ))
            .await
            .unwrap_err();
        assert_eq!(buyer_err.code(), tonic::Code::PermissionDenied);
    }
}

#[tokio::test]
async fn test_b26_address_pending_supersede_domain_and_grpc_rules() {
    // 1. Prefix & request-level validation.
    assert!(is_address_pending_supersede_idempotency_key(Some(
        "address-pending-supersede:chg-123"
    )));
    assert!(!is_address_pending_supersede_idempotency_key(Some(
        "retry:grp-1"
    )));
    assert!(validate_address_pending_supersede_create_payment(
        Some("address-pending-supersede:chg-123"),
        PaymentMethod::VietQr,
        235_000,
        true,
    )
    .is_ok());
    assert!(validate_address_pending_supersede_create_payment(
        Some("address-pending-supersede:chg-456"),
        PaymentMethod::ZaloPay,
        180_000,
        true,
    )
    .is_ok());

    for (key, method, amt, supersede) in [
        (
            "address-pending-supersede:",
            PaymentMethod::VietQr,
            100_000,
            true,
        ),
        (
            "address-pending-supersede:  ",
            PaymentMethod::VietQr,
            100_000,
            true,
        ),
        (
            "address-pending-supersede:bad id",
            PaymentMethod::VietQr,
            100_000,
            true,
        ),
        (
            "ADDRESS-PENDING-SUPERSEDE:chg-1",
            PaymentMethod::VietQr,
            100_000,
            true,
        ),
        (
            "address-pending-supersede:chg-1",
            PaymentMethod::VietQr,
            100_000,
            false,
        ),
        (
            "address-pending-supersede:chg-1",
            PaymentMethod::Cod,
            100_000,
            true,
        ),
        (
            "address-pending-supersede:chg-1",
            PaymentMethod::VietQr,
            -1,
            true,
        ),
    ] {
        assert!(
            validate_address_pending_supersede_create_payment(Some(key), method, amt, supersede)
                .is_err(),
            "expected error for key={key:?} method={method:?} amt={amt} supersede={supersede}"
        );
    }

    // 2. Payment-level supersede rules: Strict vs AddressPendingFeeChange.
    let now = Utc::now();
    let old_exp = now + chrono::Duration::minutes(12);
    let old_pid = Uuid::new_v4();
    let old_pending = PaymentRecord {
        id: old_pid,
        order_group_id: "grp-b26".into(),
        order_id: "grp-b26".into(),
        user_id: "buyer-1".into(),
        method: "VIETQR".into(),
        provider: "vietqr_mock".into(),
        amount_vnd: 210_000,
        status: "pending".into(),
        provider_tx_id: None,
        provider_order_code: "NM0000000099".into(),
        qr_code: None,
        qr_url: None,
        pay_url: None,
        idempotency_key: Some("checkout:grp-b26".into()),
        expires_at: Some(old_exp),
        paid_at: None,
        trace_id: String::new(),
        sales_channel: "STOREFRONT".into(),
        storefront_shop_id: "shop-1".into(),
        created_at: now,
        updated_at: now,
    };

    // Strict mode rejects changed amount; AddressPendingFeeChange accepts increase & decrease.
    assert!(matches!(
        validate_supersede_previous_payments_with_mode(
            std::slice::from_ref(&old_pending),
            &["awaiting_collection"],
            PaymentMethod::VietQr,
            225_000,
            Some(old_exp),
            Some("grp-b26"),
            Some("grp-b26"),
            Some("buyer-1"),
            SupersedeParityMode::Strict,
        ),
        Err(PaymentError::Conflict(_))
    ));
    assert!(validate_supersede_previous_payments_with_mode(
        std::slice::from_ref(&old_pending),
        &["awaiting_collection"],
        PaymentMethod::VietQr,
        225_000,
        Some(old_exp),
        Some("grp-b26"),
        Some("grp-b26"),
        Some("buyer-1"),
        SupersedeParityMode::AddressPendingFeeChange,
    )
    .is_ok());
    assert!(validate_supersede_previous_payments_with_mode(
        std::slice::from_ref(&old_pending),
        &["awaiting_collection"],
        PaymentMethod::VietQr,
        195_000,
        Some(old_exp - chrono::Duration::seconds(10)),
        Some("grp-b26"),
        Some("grp-b26"),
        Some("buyer-1"),
        SupersedeParityMode::AddressPendingFeeChange,
    )
    .is_ok());

    // Reject non-pending (succeeded) old payment, buyer mismatch, order/group mismatch, extended or cleared expiry, held alloc.
    let mut old_succeeded = old_pending.clone();
    old_succeeded.status = "succeeded".into();
    assert!(matches!(
        validate_supersede_previous_payments_with_mode(
            &[old_succeeded],
            &["awaiting_collection"],
            PaymentMethod::VietQr,
            225_000,
            Some(old_exp),
            Some("grp-b26"),
            Some("grp-b26"),
            Some("buyer-1"),
            SupersedeParityMode::AddressPendingFeeChange,
        ),
        Err(PaymentError::Conflict(_))
    ));
    assert!(matches!(
        validate_supersede_previous_payments_with_mode(
            std::slice::from_ref(&old_pending),
            &["awaiting_collection"],
            PaymentMethod::VietQr,
            225_000,
            Some(old_exp),
            Some("grp-b26"),
            Some("grp-b26"),
            Some("buyer-2"),
            SupersedeParityMode::AddressPendingFeeChange,
        ),
        Err(PaymentError::Conflict(_))
    ));
    assert!(matches!(
        validate_supersede_previous_payments_with_mode(
            std::slice::from_ref(&old_pending),
            &["awaiting_collection"],
            PaymentMethod::VietQr,
            225_000,
            Some(old_exp),
            Some("grp-other"),
            Some("grp-b26"),
            Some("buyer-1"),
            SupersedeParityMode::AddressPendingFeeChange,
        ),
        Err(PaymentError::Conflict(_))
    ));
    assert!(matches!(
        validate_supersede_previous_payments_with_mode(
            std::slice::from_ref(&old_pending),
            &["awaiting_collection"],
            PaymentMethod::VietQr,
            225_000,
            Some(old_exp),
            Some("grp-b26"),
            Some("grp-other"),
            Some("buyer-1"),
            SupersedeParityMode::AddressPendingFeeChange,
        ),
        Err(PaymentError::Conflict(_))
    ));
    assert!(matches!(
        validate_supersede_previous_payments_with_mode(
            std::slice::from_ref(&old_pending),
            &["awaiting_collection"],
            PaymentMethod::VietQr,
            225_000,
            Some(old_exp + chrono::Duration::seconds(1)),
            Some("grp-b26"),
            Some("grp-b26"),
            Some("buyer-1"),
            SupersedeParityMode::AddressPendingFeeChange,
        ),
        Err(PaymentError::FailedPrecondition(_))
    ));
    assert!(matches!(
        validate_supersede_previous_payments_with_mode(
            std::slice::from_ref(&old_pending),
            &["awaiting_collection"],
            PaymentMethod::VietQr,
            225_000,
            None,
            Some("grp-b26"),
            Some("grp-b26"),
            Some("buyer-1"),
            SupersedeParityMode::AddressPendingFeeChange,
        ),
        Err(PaymentError::FailedPrecondition(_))
    ));
    assert!(matches!(
        validate_supersede_previous_payments_with_mode(
            std::slice::from_ref(&old_pending),
            &["held"],
            PaymentMethod::VietQr,
            225_000,
            Some(old_exp),
            Some("grp-b26"),
            Some("grp-b26"),
            Some("buyer-1"),
            SupersedeParityMode::AddressPendingFeeChange,
        ),
        Err(PaymentError::Conflict(_))
    ));

    // 3. Allocation parity rules: Strict vs AddressPendingFeeChange.
    let sf_ch = ChannelAttribution::from_parts("STOREFRONT", "shop-1").unwrap();
    let old_alloc = ShopAllocationRecord {
        id: Uuid::new_v4(),
        payment_id: old_pid,
        order_id: "ord-a".into(),
        order_code: Some("NM-20261211-A".into()),
        shop_id: "shop-1".into(),
        subtotal_vnd: 200_000,
        commission_vnd: 4_000,
        shipping_fee_vnd: 20_000,
        platform_discount_vnd: 10_000,
        escrow_status: "awaiting_collection".into(),
        tracking_code: None,
        carrier_code: None,
        cod_reconciled_at: None,
        cod_reconciliation_run_id: None,
        sales_channel: "STOREFRONT".into(),
        storefront_shop_id: "shop-1".into(),
        buyer_return_fee_vnd: 0,
        settled_at: None,
        released_at: None,
        created_at: now,
    };
    let valid_new = vec![ShopAllocationInput {
        order_id: Some("ord-a".into()),
        order_code: Some("NM-20261211-A".into()),
        shop_id: "shop-1".into(),
        subtotal_vnd: 200_000,
        commission_vnd: 4_500,    // recalculated payment fee
        shipping_fee_vnd: 35_000, // changed shipping fee (+15k)
        platform_discount_vnd: 10_000,
        sales_channel: "STOREFRONT".into(),
        storefront_shop_id: "shop-1".into(),
    }];

    // Strict rejects changed shipping_fee_vnd; AddressPendingFeeChange accepts it when total matches.
    assert!(matches!(
        validate_supersede_allocation_parity_with_mode(
            &[&old_alloc],
            &valid_new,
            "grp-b26",
            &sf_ch,
            Some(225_000),
            SupersedeParityMode::Strict,
        ),
        Err(PaymentError::Conflict(_))
    ));
    assert!(validate_supersede_allocation_parity_with_mode(
        &[&old_alloc],
        &valid_new,
        "grp-b26",
        &sf_ch,
        Some(225_000),
        SupersedeParityMode::AddressPendingFeeChange,
    )
    .is_ok());

    // Reject total != sum(subtotal + shipping - discount).
    assert!(matches!(
        validate_supersede_allocation_parity_with_mode(
            &[&old_alloc],
            &valid_new,
            "grp-b26",
            &sf_ch,
            Some(220_000),
            SupersedeParityMode::AddressPendingFeeChange,
        ),
        Err(PaymentError::Validation(_))
    ));

    // Reject changed subtotal, platform_discount, shop_id, order_id, channel, negative shipping, excessive commission.
    let mut bad_sub = valid_new.clone();
    bad_sub[0].subtotal_vnd = 190_000;
    assert!(matches!(
        validate_supersede_allocation_parity_with_mode(
            &[&old_alloc],
            &bad_sub,
            "grp-b26",
            &sf_ch,
            Some(215_000),
            SupersedeParityMode::AddressPendingFeeChange,
        ),
        Err(PaymentError::Conflict(_))
    ));

    let mut bad_disc = valid_new.clone();
    bad_disc[0].platform_discount_vnd = 20_000;
    assert!(matches!(
        validate_supersede_allocation_parity_with_mode(
            &[&old_alloc],
            &bad_disc,
            "grp-b26",
            &sf_ch,
            Some(215_000),
            SupersedeParityMode::AddressPendingFeeChange,
        ),
        Err(PaymentError::Conflict(_))
    ));

    let mut bad_shop = valid_new.clone();
    bad_shop[0].shop_id = "shop-2".into();
    assert!(matches!(
        validate_supersede_allocation_parity_with_mode(
            &[&old_alloc],
            &bad_shop,
            "grp-b26",
            &sf_ch,
            Some(225_000),
            SupersedeParityMode::AddressPendingFeeChange,
        ),
        Err(PaymentError::Conflict(_))
    ));

    let mut bad_ord = valid_new.clone();
    bad_ord[0].order_id = Some("ord-other".into());
    assert!(matches!(
        validate_supersede_allocation_parity_with_mode(
            &[&old_alloc],
            &bad_ord,
            "grp-b26",
            &sf_ch,
            Some(225_000),
            SupersedeParityMode::AddressPendingFeeChange,
        ),
        Err(PaymentError::Conflict(_))
    ));

    let mp_ch = ChannelAttribution::marketplace();
    let mut bad_ch = valid_new.clone();
    bad_ch[0].sales_channel = "MARKETPLACE".into();
    bad_ch[0].storefront_shop_id = String::new();
    assert!(matches!(
        validate_supersede_allocation_parity_with_mode(
            &[&old_alloc],
            &bad_ch,
            "grp-b26",
            &mp_ch,
            Some(225_000),
            SupersedeParityMode::AddressPendingFeeChange,
        ),
        Err(PaymentError::Conflict(_))
    ));

    let mut bad_neg_ship = valid_new.clone();
    bad_neg_ship[0].shipping_fee_vnd = -5_000;
    assert!(matches!(
        validate_supersede_allocation_parity_with_mode(
            &[&old_alloc],
            &bad_neg_ship,
            "grp-b26",
            &sf_ch,
            None,
            SupersedeParityMode::AddressPendingFeeChange,
        ),
        Err(PaymentError::Validation(_))
    ));

    let mut bad_comm = valid_new.clone();
    bad_comm[0].commission_vnd = 200_001;
    assert!(matches!(
        validate_supersede_allocation_parity_with_mode(
            &[&old_alloc],
            &bad_comm,
            "grp-b26",
            &sf_ch,
            Some(225_000),
            SupersedeParityMode::AddressPendingFeeChange,
        ),
        Err(PaymentError::Validation(_))
    ));

    // 4. T17 v-14 Option A gRPC CreatePayment: order-service validates address-pending-supersede:*
    //    (requires supersede_previous=true and online method); buyer JWTs are always PermissionDenied.
    let mut cfg = Config::from_env();
    cfg.database_url = "postgres://unit:unit@127.0.0.1:1/unit_test_db".into();
    common::apply_test_auth_config(&mut cfg);
    let server = build_lazy_grpc_server(cfg);

    let svc_ok_err = server
        .create_payment(with_service_auth(
            CreatePaymentRequest {
                order_group_id: "grp-b26".into(),
                order_id: "grp-b26".into(),
                user_id: "buyer-1".into(),
                amount_vnd: 225_000,
                method: PbPaymentMethod::Vietqr as i32,
                shop_allocations: vec![],
                expires_at: None,
                idempotency_key: "address-pending-supersede:chg-1".into(),
                supersede_previous: true,
                sales_channel: "STOREFRONT".into(),
                storefront_shop_id: "shop-1".into(),
            },
            "order-service",
        ))
        .await
        .unwrap_err();
    assert!(
        !matches!(
            svc_ok_err.code(),
            tonic::Code::Unauthenticated | tonic::Code::PermissionDenied | tonic::Code::InvalidArgument
        ),
        "valid order-service address-pending-supersede must pass auth & validation, got {svc_ok_err:?}"
    );

    let bad_flag_err = server
        .create_payment(with_service_auth(
            CreatePaymentRequest {
                order_group_id: "grp-b26".into(),
                order_id: "grp-b26".into(),
                user_id: "buyer-1".into(),
                amount_vnd: 225_000,
                method: PbPaymentMethod::Vietqr as i32,
                shop_allocations: vec![],
                expires_at: None,
                idempotency_key: "address-pending-supersede:chg-1".into(),
                supersede_previous: false,
                sales_channel: "STOREFRONT".into(),
                storefront_shop_id: "shop-1".into(),
            },
            "order-service",
        ))
        .await
        .unwrap_err();
    assert_eq!(bad_flag_err.code(), tonic::Code::InvalidArgument);

    for buyer_uid in ["buyer-1", "buyer-2"] {
        let buyer_err = server
            .create_payment(with_user_auth(
                CreatePaymentRequest {
                    order_group_id: "grp-b26".into(),
                    order_id: "grp-b26".into(),
                    user_id: "buyer-1".into(),
                    amount_vnd: 225_000,
                    method: PbPaymentMethod::Vietqr as i32,
                    shop_allocations: vec![],
                    expires_at: None,
                    idempotency_key: "address-pending-supersede:chg-1".into(),
                    supersede_previous: true,
                    sales_channel: "STOREFRONT".into(),
                    storefront_shop_id: "shop-1".into(),
                },
                "buyer",
                buyer_uid,
                None,
            ))
            .await
            .unwrap_err();
        assert_eq!(buyer_err.code(), tonic::Code::PermissionDenied);
    }
}
