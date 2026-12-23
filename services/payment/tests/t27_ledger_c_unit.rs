mod common;

use chrono::Utc;
use serde_json::json;
use sqlx::postgres::PgPoolOptions;
use tonic::metadata::MetadataValue;
use tonic::Request;
use uuid::Uuid;

use nexusmart_payment::config::Config;
use nexusmart_payment::domain::{
    allocation_needs_order_code_backfill, compute_settlement_split,
    effective_large_refund_approval_amount_vnd, order_cancel_refund_key,
    order_cancel_surcharge_refund_key, payment_status_eligible_for_settlement, ChannelAttribution,
};
use nexusmart_payment::error::PaymentError;
use nexusmart_payment::grpc::pb::payment_service_server::PaymentService as PaymentServiceTrait;
use nexusmart_payment::grpc::pb::{
    CreatePaymentRequest, CreateRefundRequest, ListRefundsRequest,
    PaymentMethod as PbPaymentMethod, RecordReturnShippingFeeRequest,
    ReturnFeeBearer as PbReturnFeeBearer, ShopAllocation as PbShopAllocation,
};
use nexusmart_payment::grpc::PaymentGrpcServer;
use nexusmart_payment::ledger::{
    account_seller_available, account_seller_fee_receivable, account_seller_pending,
    build_combined_buyer_return_shipping_fee_tx, build_escrow_release_tx, build_escrow_settle_tx,
    build_vietqr_confirm_tx, InMemoryLedger, ACCOUNT_ESCROW_LIABILITY,
    ACCOUNT_PLATFORM_FEE_REVENUE, ACCOUNT_PLATFORM_PROMO_EXPENSE, ACCOUNT_SHIPPING_FEE_PAYABLE,
};
use nexusmart_payment::metrics::Metrics;
use nexusmart_payment::service::PaymentService;
use nexusmart_payment::workers::extract_order_surcharge_refs;

fn acct_bal(ledger: &InMemoryLedger, account_id: &str) -> i64 {
    ledger
        .summary()
        .accounts
        .iter()
        .find(|a| a.account_id == account_id)
        .map(|a| a.balance_vnd)
        .unwrap_or(0)
}

fn build_lazy_grpc_server() -> PaymentGrpcServer {
    let mut cfg = Config::from_env();
    cfg.database_url = "postgres://unit:unit@127.0.0.1:1/unit_test_db".into();
    common::apply_test_auth_config(&mut cfg);
    let pool = PgPoolOptions::new()
        .max_connections(1)
        .acquire_timeout(std::time::Duration::from_millis(150))
        .connect_lazy(&cfg.database_url)
        .expect("lazy pool");
    let svc = PaymentService::new(pool, cfg, Metrics::new());
    PaymentGrpcServer::new(svc, common::test_auth())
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

/// Round 2 Item A + IDEM-01 drop proof:
/// Keeping surcharge `shop_allocations[0].order_id = "address-surcharge:<ch_id>"` keeps every
/// allocation's `(order_id, shop_id)` naturally unique, so the existing canonical ledger keys
/// `escrow-settle:{order_id}:{shop_id}` and `escrow-release:{order_id}:{shop_id}` NEVER collide
/// between primary order P1 and prepaid surcharge(s) P2/P3 without any IDEM-01 key migration.
#[test]
fn test_t27_item_a_separate_surcharge_order_id_settle_and_release_no_collision() {
    let mut ledger = InMemoryLedger::default();
    let ch = ChannelAttribution::from_parts("STOREFRONT", "shop-t27").unwrap();
    let p1_id = Uuid::new_v4();
    let p2_id = Uuid::new_v4();
    let p3_id = Uuid::new_v4();
    let ord_id = "ord-t27-1";
    let sur_1 = "address-surcharge:ch-t27-1";
    let sur_2 = "address-surcharge:ch-t27-2";

    ledger
        .post(&build_vietqr_confirm_tx(p1_id, 200_000, ch.clone()))
        .unwrap();
    ledger
        .post(&build_vietqr_confirm_tx(p2_id, 15_000, ch.clone()))
        .unwrap();
    ledger
        .post(&build_vietqr_confirm_tx(p3_id, 10_000, ch.clone()))
        .unwrap();
    assert_eq!(acct_bal(&ledger, ACCOUNT_ESCROW_LIABILITY), 225_000);

    let split1 =
        compute_settlement_split(ord_id, "shop-t27", 180_000, 9_000, 20_000, 0, 0).unwrap();
    let split2 = compute_settlement_split(sur_1, "shop-t27", 0, 0, 15_000, 0, 0).unwrap();
    let split3 = compute_settlement_split(sur_2, "shop-t27", 0, 0, 10_000, 0, 0).unwrap();

    let settle1 = build_escrow_settle_tx(
        ord_id,
        "shop-t27",
        split1.escrow_debit_vnd,
        split1.platform_promo_debit_vnd,
        split1.seller_net_vnd,
        split1.commission_vnd,
        split1.shipping_fee_vnd,
        ch.clone(),
    )
    .unwrap();
    let settle2 = build_escrow_settle_tx(
        sur_1,
        "shop-t27",
        split2.escrow_debit_vnd,
        split2.platform_promo_debit_vnd,
        split2.seller_net_vnd,
        split2.commission_vnd,
        split2.shipping_fee_vnd,
        ch.clone(),
    )
    .unwrap();
    let settle3 = build_escrow_settle_tx(
        sur_2,
        "shop-t27",
        split3.escrow_debit_vnd,
        split3.platform_promo_debit_vnd,
        split3.seller_net_vnd,
        split3.commission_vnd,
        split3.shipping_fee_vnd,
        ch.clone(),
    )
    .unwrap();

    assert_eq!(settle1.idempotency_key, "escrow-settle:ord-t27-1:shop-t27");
    assert_eq!(
        settle2.idempotency_key,
        "escrow-settle:address-surcharge:ch-t27-1:shop-t27"
    );
    assert_eq!(
        settle3.idempotency_key,
        "escrow-settle:address-surcharge:ch-t27-2:shop-t27"
    );
    assert!(ledger.post(&settle1).unwrap());
    assert!(ledger.post(&settle2).unwrap());
    assert!(ledger.post(&settle3).unwrap());
    assert!(!ledger.post(&settle1).unwrap(), "P1 replay must be no-op");
    assert!(!ledger.post(&settle2).unwrap(), "P2 replay must be no-op");
    assert!(!ledger.post(&settle3).unwrap(), "P3 replay must be no-op");

    assert_eq!(acct_bal(&ledger, ACCOUNT_ESCROW_LIABILITY), 0);
    assert_eq!(acct_bal(&ledger, ACCOUNT_SHIPPING_FEE_PAYABLE), 45_000);
    assert_eq!(
        acct_bal(&ledger, &account_seller_pending("shop-t27")),
        171_000
    );
    assert_eq!(acct_bal(&ledger, ACCOUNT_PLATFORM_FEE_REVENUE), 9_000);

    let rel1 = build_escrow_release_tx(ord_id, "shop-t27", 171_000, ch).unwrap();
    assert_eq!(rel1.idempotency_key, "escrow-release:ord-t27-1:shop-t27");
    assert!(ledger.post(&rel1).unwrap());
    assert!(!ledger.post(&rel1).unwrap());
    assert_eq!(acct_bal(&ledger, &account_seller_pending("shop-t27")), 0);
    assert_eq!(
        acct_bal(&ledger, &account_seller_available("shop-t27")),
        171_000
    );
    assert!(ledger.summary().is_balanced);
}

#[test]
fn test_t27_cancel_surcharge_refund_keys_are_distinct() {
    let p2 = Uuid::new_v4();
    let p3 = Uuid::new_v4();
    let primary_key = order_cancel_refund_key("ord-1");
    let sur_key_2 = order_cancel_surcharge_refund_key("ord-1", p2);
    let sur_key_3 = order_cancel_surcharge_refund_key("ord-1", p3);

    assert_eq!(primary_key, "order-cancel-refund:ord-1");
    assert_eq!(sur_key_2, format!("order-cancel-refund:ord-1:{p2}"));
    assert_ne!(primary_key, sur_key_2);
    assert_ne!(sur_key_2, sur_key_3);
    assert!(sur_key_2.starts_with("order-cancel-refund:"));
}

#[test]
fn test_t27_extract_order_surcharge_refs_dedups_and_trims() {
    assert!(extract_order_surcharge_refs(&json!({})).is_empty());
    assert!(extract_order_surcharge_refs(&json!({"surcharge_refs": []})).is_empty());
    let refs = extract_order_surcharge_refs(&json!({
        "order_id": "ord-1",
        "surcharge_refs": [
            " address-surcharge:ch-1 ",
            "",
            "address-surcharge:ch-1",
            123,
            "address-surcharge:ch-2"
        ]
    }));
    assert_eq!(
        refs,
        vec![
            "address-surcharge:ch-1".to_string(),
            "address-surcharge:ch-2".to_string()
        ]
    );
}

#[test]
fn test_t27_combined_buyer_return_shipping_fee_tx_balances_and_rejects_negatives() {
    let mut ledger = InMemoryLedger::default();
    let ch = ChannelAttribution::from_parts("STOREFRONT", "shop-ret").unwrap();
    let draft = build_combined_buyer_return_shipping_fee_tx(
        "ret-1",
        "ord-1",
        "shop-ret",
        10_000, // held escrow (e.g. surcharge)
        5_000,  // seller_pending clawback
        3_000,  // seller_available clawback
        2_000,  // seller_fee_receivable
        1_000,  // commission reversal
        4_000,  // shipping reversal
        5_000,  // overflow expense
        30_000, // total carrier fee
        ch.clone(),
    )
    .unwrap();
    assert!(ledger.post(&draft).unwrap());
    assert_eq!(acct_bal(&ledger, ACCOUNT_ESCROW_LIABILITY), -10_000);
    assert_eq!(
        acct_bal(&ledger, &account_seller_pending("shop-ret")),
        -5_000
    );
    assert_eq!(
        acct_bal(&ledger, &account_seller_available("shop-ret")),
        -3_000
    );
    assert_eq!(
        acct_bal(&ledger, &account_seller_fee_receivable("shop-ret")),
        2_000
    );
    assert_eq!(acct_bal(&ledger, ACCOUNT_PLATFORM_FEE_REVENUE), -1_000);
    assert_eq!(acct_bal(&ledger, ACCOUNT_PLATFORM_PROMO_EXPENSE), 5_000);
    // Credit 30,000 - Debit 4,000 shipping reversal = +26,000 net liability
    assert_eq!(acct_bal(&ledger, ACCOUNT_SHIPPING_FEE_PAYABLE), 26_000);
    assert!(ledger.summary().is_balanced);

    // Every negative component must be rejected with Validation error.
    let bad_cases = [
        (-1, 0, 0, 0, 0, 0, 31_000),
        (0, -1, 0, 0, 0, 0, 31_000),
        (0, 0, -1, 0, 0, 0, 31_000),
        (0, 0, 0, -1, 0, 0, 31_000),
        (0, 0, 0, 0, -1, 0, 31_000),
        (0, 0, 0, 0, 0, -1, 31_000),
        (31_000, 0, 0, 0, 0, 0, -1),
    ];
    for (esc, pend, avail, recv, comm, ship, ovf) in bad_cases {
        let err = build_combined_buyer_return_shipping_fee_tx(
            "ret-bad",
            "ord-1",
            "shop-ret",
            esc,
            pend,
            avail,
            recv,
            comm,
            ship,
            ovf,
            30_000,
            ch.clone(),
        )
        .unwrap_err();
        assert!(
            matches!(err, PaymentError::Validation(_)),
            "expected Validation for negative component, got {err:?}"
        );
    }
}

/// Round 2 Item C / P2-1: `effective_large_refund_approval_amount_vnd` enforces F11 against the
/// total return operation amount across primary + surcharge legs for service callers, never lets
/// a smaller `operation_total_vnd` weaken the leg's own amount, and ignores untrusted totals from
/// end-user callers.
#[test]
fn test_t27_p2_1_effective_large_refund_approval_amount_rules() {
    // Split return: P1=990k + P2=20k = 1,010,000 >= 1M threshold.
    assert_eq!(
        effective_large_refund_approval_amount_vnd(990_000, Some(1_010_000), true).unwrap(),
        1_010_000
    );
    // Surcharge-only return: P2=1.5M, operation_total=1.5M.
    assert_eq!(
        effective_large_refund_approval_amount_vnd(1_500_000, Some(1_500_000), true).unwrap(),
        1_500_000
    );
    // Under-reported operation_total_vnd cannot weaken leg amount.
    assert_eq!(
        effective_large_refund_approval_amount_vnd(1_200_000, Some(500_000), true).unwrap(),
        1_200_000
    );
    // Absent or zero operation_total_vnd falls back to leg amount.
    assert_eq!(
        effective_large_refund_approval_amount_vnd(500_000, None, true).unwrap(),
        500_000
    );
    assert_eq!(
        effective_large_refund_approval_amount_vnd(500_000, Some(0), true).unwrap(),
        500_000
    );
    // Non-service caller cannot spoof operation_total_vnd.
    assert_eq!(
        effective_large_refund_approval_amount_vnd(500_000, Some(5_000_000), false).unwrap(),
        500_000
    );
    // Negative operation_total_vnd is rejected with Validation error.
    assert!(matches!(
        effective_large_refund_approval_amount_vnd(500_000, Some(-1), true),
        Err(PaymentError::Validation(_))
    ));
}

/// Round 2 Item B / P0-1: `ListRefunds` allows `order-service` service token ONLY when `order_id`
/// is non-empty, and rejects other services with `PermissionDenied`.
#[tokio::test]
async fn test_t27_p0_1_list_refunds_order_service_auth_and_order_id_required() {
    let server = build_lazy_grpc_server();

    // 1. Other service tokens MUST be denied.
    for svc_name in ["shipping-service", "product-service", "user-service"] {
        let err = server
            .list_refunds(with_service_auth(
                ListRefundsRequest {
                    own_shop_direct: false,
                    status: 0,
                    order_id: "ord-1".into(),
                    order_code: String::new(),
                    page: 1,
                    page_size: 50,
                },
                svc_name,
            ))
            .await
            .unwrap_err();
        assert_eq!(
            err.code(),
            tonic::Code::PermissionDenied,
            "service={svc_name} must be denied ListRefunds"
        );
    }

    // 2. order-service with empty/blank order_id MUST fail with InvalidArgument.
    for blank in ["", "   "] {
        let err = server
            .list_refunds(with_service_auth(
                ListRefundsRequest {
                    own_shop_direct: false,
                    status: 0,
                    order_id: blank.into(),
                    order_code: String::new(),
                    page: 1,
                    page_size: 50,
                },
                "order-service",
            ))
            .await
            .unwrap_err();
        assert_eq!(
            err.code(),
            tonic::Code::InvalidArgument,
            "order-service ListRefunds without order_id must fail with InvalidArgument"
        );
    }

    // 3. order-service with explicit order_id passes auth & validation (reaches lazy DB pool).
    let err = server
        .list_refunds(with_service_auth(
            ListRefundsRequest {
                own_shop_direct: false,
                status: 0,
                order_id: "ord-1".into(),
                order_code: String::new(),
                page: 1,
                page_size: 50,
            },
            "order-service",
        ))
        .await
        .unwrap_err();
    assert!(
        !matches!(
            err.code(),
            tonic::Code::Unauthenticated
                | tonic::Code::PermissionDenied
                | tonic::Code::InvalidArgument
        ),
        "order-service ListRefunds with explicit order_id must pass auth & validation, got {err:?}"
    );
}

/// Round 2 Item A + Item B/C gRPC validation checks:
/// - Prepaid surcharge `CreatePayment` uses synthetic `shop_allocations[0].order_id == "address-surcharge:<ch_id>"`.
/// - `CreateRefund` rejects negative `operation_total_vnd` with `InvalidArgument`.
/// - `RecordReturnShippingFee` accepts `surcharge_refs` from `order-service`.
#[tokio::test]
async fn test_t27_item_a_surcharge_and_round2_grpc_validation() {
    let server = build_lazy_grpc_server();

    // Item A: surcharge allocation keeps synthetic `address-surcharge:<ch_id>` order_id.
    let err = server
        .create_payment(with_service_auth(
            CreatePaymentRequest {
                order_group_id: "address-surcharge:ch-t27-1".into(),
                order_id: "address-surcharge:ch-t27-1".into(),
                user_id: "buyer-t27".into(),
                amount_vnd: 15_000,
                method: PbPaymentMethod::Vietqr as i32,
                shop_allocations: vec![PbShopAllocation {
                    order_id: "address-surcharge:ch-t27-1".into(),
                    order_code: "NM-20261213-T27A".into(),
                    shop_id: "shop-t27".into(),
                    subtotal_vnd: 0,
                    commission_vnd: 0,
                    shipping_fee_vnd: 15_000,
                    platform_discount_vnd: 0,
                    sales_channel: "STOREFRONT".into(),
                    storefront_shop_id: "shop-t27".into(),
                }],
                expires_at: None,
                idempotency_key: "address-surcharge:ch-t27-1".into(),
                supersede_previous: false,
                sales_channel: "STOREFRONT".into(),
                storefront_shop_id: "shop-t27".into(),
            },
            "order-service",
        ))
        .await
        .unwrap_err();
    assert!(
        !matches!(
            err.code(),
            tonic::Code::Unauthenticated
                | tonic::Code::PermissionDenied
                | tonic::Code::InvalidArgument
        ),
        "Item A surcharge with synthetic alloc.order_id must pass auth & validation, got {err:?}"
    );

    // Negative operation_total_vnd -> InvalidArgument.
    let neg_total_err = server
        .create_refund(with_service_auth(
            CreateRefundRequest {
                payment_id: String::new(),
                order_id: "ord-1".into(),
                amount_vnd: 100_000,
                reason: "return".into(),
                idempotency_key: "order-return-refund:ord-1".into(),
                require_approval_if_large: true,
                requested_by: "maker-1".into(),
                operation_total_vnd: -1,
            },
            "order-service",
        ))
        .await
        .unwrap_err();
    assert_eq!(neg_total_err.code(), tonic::Code::InvalidArgument);

    // RecordReturnShippingFee with surcharge_refs passes auth & validation.
    let fee_err = server
        .record_return_shipping_fee(with_service_auth(
            RecordReturnShippingFeeRequest {
                return_id: "ret-1".into(),
                order_id: "ord-1".into(),
                shop_id: "shop-1".into(),
                fee_vnd: 30_000,
                bearer: PbReturnFeeBearer::Buyer as i32,
                buyer_withheld_vnd: Some(30_000),
                surcharge_refs: vec!["address-surcharge:ch-1".into()],
            },
            "order-service",
        ))
        .await
        .unwrap_err();
    assert!(
        !matches!(
            fee_err.code(),
            tonic::Code::Unauthenticated
                | tonic::Code::PermissionDenied
                | tonic::Code::InvalidArgument
        ),
        "RecordReturnShippingFee with surcharge_refs must pass auth & validation, got {fee_err:?}"
    );
}

#[test]
fn test_t27d_p1_3_order_code_backfill_matches_surcharge_refs_not_sibling_or_aborted() {
    let match_refs = vec![
        "ord-t27-comp-1".to_string(),
        "address-surcharge:ch-comp-1".to_string(),
        "address-surcharge:ch-comp-2".to_string(),
    ];
    // Primary and applied surcharge allocations with NULL/blank order_code MUST be backfilled.
    assert!(allocation_needs_order_code_backfill(
        "ord-t27-comp-1",
        None,
        &match_refs
    ));
    assert!(allocation_needs_order_code_backfill(
        "address-surcharge:ch-comp-1",
        None,
        &match_refs
    ));
    assert!(allocation_needs_order_code_backfill(
        "address-surcharge:ch-comp-2",
        Some("   "),
        &match_refs
    ));
    // Already-populated order_code is skipped.
    assert!(!allocation_needs_order_code_backfill(
        "address-surcharge:ch-comp-1",
        Some("NM-COMP-1"),
        &match_refs
    ));
    // MARKETPLACE sibling O2 and ABORTED surcharge (not in match_refs) are NEVER touched.
    assert!(!allocation_needs_order_code_backfill(
        "ord-t27-sibling-o2",
        None,
        &match_refs
    ));
    assert!(!allocation_needs_order_code_backfill(
        "address-surcharge:ch-aborted",
        None,
        &match_refs
    ));
}

#[test]
fn test_t27f_p2_2_payment_status_eligible_for_settlement_rejects_expired_and_superseded() {
    assert!(payment_status_eligible_for_settlement(
        "VIETQR",
        "succeeded"
    ));
    assert!(payment_status_eligible_for_settlement("VIETQR", "refunded"));
    assert!(payment_status_eligible_for_settlement(
        "ZALOPAY",
        "succeeded"
    ));
    assert!(payment_status_eligible_for_settlement("COD", "succeeded"));
    assert!(payment_status_eligible_for_settlement("COD", "pending"));

    // Legacy pre-0004 rows locked via the `order_code IS NULL` OR branch MUST NOT be settled.
    assert!(!payment_status_eligible_for_settlement("VIETQR", "pending"));
    assert!(!payment_status_eligible_for_settlement("VIETQR", "expired"));
    assert!(!payment_status_eligible_for_settlement(
        "VIETQR",
        "superseded"
    ));
    assert!(!payment_status_eligible_for_settlement("VIETQR", "failed"));
    assert!(!payment_status_eligible_for_settlement(
        "VIETQR",
        "cancelled"
    ));
    assert!(!payment_status_eligible_for_settlement(
        "ZALOPAY", "expired"
    ));
    assert!(!payment_status_eligible_for_settlement("COD", "cancelled"));
}
