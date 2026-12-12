mod common;

use chrono::Utc;
use serde_json::json;
use sqlx::postgres::PgPoolOptions;
use tonic::metadata::MetadataValue;
use tonic::{Code, Request};

use nexusmart_payment::config::Config;
use nexusmart_payment::grpc::pb::payment_service_server::PaymentService as PaymentServiceTrait;
use nexusmart_payment::grpc::pb::{
    CancelPaymentRequest, CreatePaymentRequest, PaymentMethod as PbPaymentMethod,
};
use nexusmart_payment::grpc::PaymentGrpcServer;
use nexusmart_payment::metrics::Metrics;
use nexusmart_payment::service::PaymentService;

fn build_lazy_grpc_server() -> PaymentGrpcServer {
    let mut cfg = Config::from_env();
    // Point to an unreachable local port so any request that passes auth+validation fails at DB,
    // never touching a real database in unit tests.
    cfg.database_url = "postgres://nexusmart:x@127.0.0.1:1/payment_db".to_string();
    common::apply_test_auth_config(&mut cfg);
    let pool = PgPoolOptions::new()
        .max_connections(1)
        .acquire_timeout(std::time::Duration::from_millis(150))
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

fn sample_create_req(
    order_group_id: &str,
    idempotency_key: &str,
    amount_vnd: i64,
    method: PbPaymentMethod,
    supersede_previous: bool,
) -> CreatePaymentRequest {
    CreatePaymentRequest {
        order_group_id: order_group_id.to_string(),
        order_id: order_group_id.to_string(),
        user_id: "buyer-1".to_string(),
        amount_vnd,
        method: method as i32,
        shop_allocations: vec![],
        expires_at: None,
        idempotency_key: idempotency_key.to_string(),
        supersede_previous,
        sales_channel: "STOREFRONT".to_string(),
        storefront_shop_id: "shop-1".to_string(),
    }
}

/// T17 v-14 Case 1: CreatePayment must reject all end-user JWTs (including owning buyer and
/// admin/super_admin/staff) and every internal service other than `order-service` across all
/// forged payload shapes (address-pending-supersede 0 VND, fresh 0 VND checkout, address-surcharge).
#[tokio::test]
async fn test_t17_v14_create_payment_rejects_non_order_service_callers() {
    let server = build_lazy_grpc_server();

    let attack_payloads = [
        (
            "address-pending-supersede-zero-vnd",
            sample_create_req(
                "grp-v14-1",
                "address-pending-supersede:forged-chg-1",
                0,
                PbPaymentMethod::Vietqr,
                true,
            ),
        ),
        (
            "checkout-zero-vnd",
            sample_create_req(
                "grp-v14-2",
                "checkout:grp-v14-2",
                0,
                PbPaymentMethod::Vietqr,
                false,
            ),
        ),
        (
            "address-surcharge-valid-shape",
            sample_create_req(
                "address-surcharge:forged-chg-2",
                "address-surcharge:forged-chg-2",
                15_000,
                PbPaymentMethod::Vietqr,
                false,
            ),
        ),
    ];

    for (label, payload) in &attack_payloads {
        // Unauthenticated caller -> Unauthenticated.
        let unauth = server
            .create_payment(Request::new(payload.clone()))
            .await
            .unwrap_err();
        assert_eq!(
            unauth.code(),
            Code::Unauthenticated,
            "{label}: missing token must be Unauthenticated"
        );

        // End-user JWTs (including owning buyer `buyer-1` and `admin`/`super_admin`) -> PermissionDenied.
        let user_cases: &[(&str, &str, Option<&str>)] = &[
            ("buyer", "buyer-1", None),
            ("buyer", "buyer-2", None),
            ("seller", "seller-1", Some("shop-1")),
            ("admin", "admin-1", None),
            ("super_admin", "super-1", None),
            ("ops", "ops-1", None),
            ("accountant", "acc-1", None),
            ("cskh", "cskh-1", None),
            ("moderator", "mod-1", None),
        ];
        for (role, uid, shop_id) in user_cases {
            let err = server
                .create_payment(with_user_auth(payload.clone(), role, uid, *shop_id))
                .await
                .unwrap_err();
            assert_eq!(
                err.code(),
                Code::PermissionDenied,
                "{label}: user role={role} uid={uid} must receive PermissionDenied on CreatePayment, got {err:?}"
            );
        }

        // Other internal services -> PermissionDenied.
        for other_svc in ["product-service", "shipping-service", "gateway"] {
            let err = server
                .create_payment(with_service_auth(payload.clone(), other_svc))
                .await
                .unwrap_err();
            assert_eq!(
                err.code(),
                Code::PermissionDenied,
                "{label}: service={other_svc} must receive PermissionDenied on CreatePayment, got {err:?}"
            );
        }
    }
}

/// T17 v-14 Case 2: CancelPayment must reject all end-user JWTs (owning buyer, admin, super_admin,
/// staff) and all services other than `order-service` (both with `expiry_watchdog=false` and `true`).
#[tokio::test]
async fn test_t17_v14_cancel_payment_rejects_non_order_service_callers() {
    let server = build_lazy_grpc_server();

    for expiry_watchdog in [false, true] {
        let base_req = CancelPaymentRequest {
            payment_id: String::new(),
            order_group_id: "grp-v14-cancel".to_string(),
            reason: "buyer direct cancel attempt".to_string(),
            expiry_watchdog,
        };

        let unauth = server
            .cancel_payment(Request::new(base_req.clone()))
            .await
            .unwrap_err();
        assert_eq!(unauth.code(), Code::Unauthenticated);

        let user_cases: &[(&str, &str, Option<&str>)] = &[
            ("buyer", "buyer-1", None),
            ("seller", "seller-1", Some("shop-1")),
            ("admin", "admin-1", None),
            ("super_admin", "super-1", None),
            ("ops", "ops-1", None),
            ("accountant", "acc-1", None),
            ("cskh", "cskh-1", None),
            ("moderator", "mod-1", None),
        ];
        for (role, uid, shop_id) in user_cases {
            let err = server
                .cancel_payment(with_user_auth(base_req.clone(), role, uid, *shop_id))
                .await
                .unwrap_err();
            assert_eq!(
                err.code(),
                Code::PermissionDenied,
                "expiry_watchdog={expiry_watchdog}: user role={role} uid={uid} must receive PermissionDenied on CancelPayment, got {err:?}"
            );
        }

        for other_svc in ["product-service", "shipping-service", "gateway"] {
            let err = server
                .cancel_payment(with_service_auth(base_req.clone(), other_svc))
                .await
                .unwrap_err();
            assert_eq!(
                err.code(),
                Code::PermissionDenied,
                "expiry_watchdog={expiry_watchdog}: service={other_svc} must receive PermissionDenied on CancelPayment, got {err:?}"
            );
        }

        // `order-service` passes auth and reaches the lazy DB layer (Internal/Unavailable, NOT auth error).
        let svc_err = server
            .cancel_payment(with_service_auth(base_req, "order-service"))
            .await
            .unwrap_err();
        assert!(
            !matches!(
                svc_err.code(),
                Code::Unauthenticated | Code::PermissionDenied | Code::InvalidArgument
            ),
            "expiry_watchdog={expiry_watchdog}: order-service must pass CancelPayment auth, got {svc_err:?}"
        );
    }
}

/// T17 v-14 Case 4 (Option A): `order-service` CreatePayment must accept exactly the 4 Option A
/// idempotency_key shapes, keep `PermissionDenied` when `supersede_previous=true` with `checkout:*`,
/// reject malformed/unknown keys with `InvalidArgument`, and always run address-surcharge and
/// address-pending-supersede domain validators for `order-service`.
#[tokio::test]
async fn test_t17_v14_option_a_order_service_create_payment_key_shapes() {
    let server = build_lazy_grpc_server();

    // 1. All 4 valid Option A shapes pass auth & request-level validation (reach DB error).
    let valid_cases = [
        (
            "checkout",
            sample_create_req(
                "grp-opt-a-1",
                "checkout:grp-opt-a-1",
                150_000,
                PbPaymentMethod::Vietqr,
                false,
            ),
        ),
        (
            "retry",
            sample_create_req(
                "grp-opt-a-2",
                "retry:grp-opt-a-2:attempt-1",
                150_000,
                PbPaymentMethod::Zalopay,
                true,
            ),
        ),
        (
            "address-pending-supersede",
            sample_create_req(
                "grp-opt-a-3",
                "address-pending-supersede:chg-123",
                175_000,
                PbPaymentMethod::Vietqr,
                true,
            ),
        ),
        (
            "address-surcharge",
            sample_create_req(
                "address-surcharge:chg-456",
                "address-surcharge:chg-456",
                25_000,
                PbPaymentMethod::Vietqr,
                false,
            ),
        ),
    ];

    for (label, req) in valid_cases {
        let err = server
            .create_payment(with_service_auth(req, "order-service"))
            .await
            .unwrap_err();
        assert!(
            !matches!(
                err.code(),
                Code::Unauthenticated | Code::PermissionDenied | Code::InvalidArgument
            ),
            "Option A valid shape '{label}' must pass auth+validation and hit DB layer, got {err:?}"
        );
    }

    // 2. `supersede_previous=true` with `checkout:` prefix MUST keep PermissionDenied.
    let checkout_supersede_err = server
        .create_payment(with_service_auth(
            sample_create_req(
                "grp-opt-a-1",
                "checkout:grp-opt-a-1",
                150_000,
                PbPaymentMethod::Vietqr,
                true,
            ),
            "order-service",
        ))
        .await
        .unwrap_err();
    assert_eq!(
        checkout_supersede_err.code(),
        Code::PermissionDenied,
        "checkout:<group> with supersede_previous=true must return PermissionDenied, got {checkout_supersede_err:?}"
    );

    // 3. Invalid / malformed keys and address domain rule violations -> InvalidArgument.
    let invalid_cases = [
        (
            "empty-key",
            sample_create_req("grp-bad", "", 100_000, PbPaymentMethod::Vietqr, false),
        ),
        (
            "wrong-prefix-non-supersede",
            sample_create_req(
                "grp-bad",
                "custom:grp-bad",
                100_000,
                PbPaymentMethod::Vietqr,
                false,
            ),
        ),
        (
            "checkout-group-mismatch",
            sample_create_req(
                "grp-bad",
                "checkout:grp-other",
                100_000,
                PbPaymentMethod::Vietqr,
                false,
            ),
        ),
        (
            "retry-without-supersede",
            sample_create_req(
                "grp-bad",
                "retry:grp-bad:k1",
                100_000,
                PbPaymentMethod::Vietqr,
                false,
            ),
        ),
        (
            "retry-empty-suffix",
            sample_create_req(
                "grp-bad",
                "retry:grp-bad:",
                100_000,
                PbPaymentMethod::Vietqr,
                true,
            ),
        ),
        (
            "retry-other-group",
            sample_create_req(
                "grp-bad",
                "retry:grp-other:k1",
                100_000,
                PbPaymentMethod::Vietqr,
                true,
            ),
        ),
        (
            "address-pending-supersede-empty-suffix",
            sample_create_req(
                "grp-bad",
                "address-pending-supersede:",
                100_000,
                PbPaymentMethod::Vietqr,
                true,
            ),
        ),
        (
            "address-pending-supersede-without-flag",
            sample_create_req(
                "grp-bad",
                "address-pending-supersede:chg-1",
                100_000,
                PbPaymentMethod::Vietqr,
                false,
            ),
        ),
        (
            "address-pending-supersede-cod-forbidden",
            sample_create_req(
                "grp-bad",
                "address-pending-supersede:chg-1",
                100_000,
                PbPaymentMethod::Cod,
                true,
            ),
        ),
        (
            "address-surcharge-empty-suffix",
            sample_create_req(
                "address-surcharge:",
                "address-surcharge:",
                25_000,
                PbPaymentMethod::Vietqr,
                false,
            ),
        ),
        (
            "address-surcharge-group-mismatch",
            sample_create_req(
                "grp-different",
                "address-surcharge:chg-1",
                25_000,
                PbPaymentMethod::Vietqr,
                false,
            ),
        ),
        (
            "address-surcharge-with-supersede",
            sample_create_req(
                "address-surcharge:chg-1",
                "address-surcharge:chg-1",
                25_000,
                PbPaymentMethod::Vietqr,
                true,
            ),
        ),
        (
            "address-surcharge-cod-forbidden",
            sample_create_req(
                "address-surcharge:chg-1",
                "address-surcharge:chg-1",
                25_000,
                PbPaymentMethod::Cod,
                false,
            ),
        ),
        (
            "address-surcharge-zero-amount-forbidden",
            sample_create_req(
                "address-surcharge:chg-1",
                "address-surcharge:chg-1",
                0,
                PbPaymentMethod::Vietqr,
                false,
            ),
        ),
    ];

    for (label, req) in invalid_cases {
        let err = server
            .create_payment(with_service_auth(req, "order-service"))
            .await
            .unwrap_err();
        assert_eq!(
            err.code(),
            Code::InvalidArgument,
            "Option A invalid case '{label}' must return InvalidArgument, got {err:?}"
        );
    }
}
