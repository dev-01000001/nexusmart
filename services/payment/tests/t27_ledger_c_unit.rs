mod common;

use chrono::Utc;
use serde_json::json;
use sqlx::postgres::PgPoolOptions;
use tonic::metadata::MetadataValue;
use tonic::Request;
use uuid::Uuid;

use nexusmart_payment::config::Config;
use nexusmart_payment::domain::{
    allocation_uses_legacy_escrow_key_guard, compute_settlement_split, order_cancel_refund_key,
    order_cancel_surcharge_refund_key, ChannelAttribution,
};
use nexusmart_payment::grpc::pb::payment_service_server::PaymentService as PaymentServiceTrait;
use nexusmart_payment::grpc::pb::{
    CreatePaymentRequest, PaymentMethod as PbPaymentMethod, ShopAllocation as PbShopAllocation,
};
use nexusmart_payment::grpc::PaymentGrpcServer;
use nexusmart_payment::ledger::{
    account_seller_available, account_seller_fee_receivable, account_seller_pending,
    build_combined_buyer_return_shipping_fee_tx, build_escrow_release_tx_for_allocation,
    build_escrow_settle_tx, build_escrow_settle_tx_for_allocation, build_vietqr_confirm_tx,
    escrow_release_idempotency_key, escrow_settle_idempotency_key,
    legacy_escrow_release_idempotency_key, legacy_escrow_settle_idempotency_key, InMemoryLedger,
    ACCOUNT_ESCROW_LIABILITY, ACCOUNT_PLATFORM_FEE_REVENUE, ACCOUNT_PLATFORM_PROMO_EXPENSE,
    ACCOUNT_SHIPPING_FEE_PAYABLE,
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

/// Invariant 4 + 5 (IDEM-01): Two payments sharing the same `(order_id, shop_id)` — e.g. original
/// order payment P1 (200,000 VND) + prepaid address-change surcharge P2 (15,000 VND) — MUST both
/// post escrow settlement without idempotency-key collision, bringing `escrow_liability` to 0 and
/// crediting `shipping_fee_payable` with P1.ship + P2.ship (35,000 VND).
#[test]
fn test_t27_inv5_idem01_two_payments_same_order_and_shop_settle_must_not_collide() {
    let mut ledger = InMemoryLedger::default();
    let ch = ChannelAttribution::from_parts("STOREFRONT", "shop-t27").unwrap();
    let p1_id = Uuid::new_v4();
    let p2_id = Uuid::new_v4();
    let alloc1_id = Uuid::new_v4();
    let alloc2_id = Uuid::new_v4();

    ledger
        .post(&build_vietqr_confirm_tx(p1_id, 200_000, ch.clone()))
        .unwrap();
    ledger
        .post(&build_vietqr_confirm_tx(p2_id, 15_000, ch.clone()))
        .unwrap();
    assert_eq!(acct_bal(&ledger, ACCOUNT_ESCROW_LIABILITY), 215_000);

    let split1 =
        compute_settlement_split("ord-t27-1", "shop-t27", 180_000, 9_000, 20_000, 0, 0).unwrap();
    let split2 = compute_settlement_split("ord-t27-1", "shop-t27", 0, 0, 15_000, 0, 0).unwrap();

    let settle1 = build_escrow_settle_tx_for_allocation(
        alloc1_id,
        "ord-t27-1",
        "shop-t27",
        split1.escrow_debit_vnd,
        split1.platform_promo_debit_vnd,
        split1.seller_net_vnd,
        0,
        split1.commission_vnd,
        split1.shipping_fee_vnd,
        ch.clone(),
    )
    .unwrap();
    let settle2 = build_escrow_settle_tx_for_allocation(
        alloc2_id,
        "ord-t27-1",
        "shop-t27",
        split2.escrow_debit_vnd,
        split2.platform_promo_debit_vnd,
        split2.seller_net_vnd,
        0,
        split2.commission_vnd,
        split2.shipping_fee_vnd,
        ch,
    )
    .unwrap();

    assert_eq!(
        settle1.idempotency_key,
        escrow_settle_idempotency_key(alloc1_id, "ord-t27-1", "shop-t27")
    );
    assert_eq!(
        settle2.idempotency_key,
        escrow_settle_idempotency_key(alloc2_id, "ord-t27-1", "shop-t27")
    );
    assert_ne!(
        settle1.idempotency_key, settle2.idempotency_key,
        "IDEM-01: settle keys for two allocations of same (order_id, shop_id) must be distinct"
    );
    assert!(ledger.post(&settle1).unwrap(), "P1 settle must post");
    assert!(ledger.post(&settle2).unwrap(), "P2 settle must ALSO post");
    // Re-posting either allocation is still strictly idempotent.
    assert!(!ledger.post(&settle1).unwrap(), "P1 replay must be no-op");
    assert!(!ledger.post(&settle2).unwrap(), "P2 replay must be no-op");
    assert_eq!(
        acct_bal(&ledger, ACCOUNT_ESCROW_LIABILITY),
        0,
        "escrow_liability must reach 0 after settling both P1 and P2"
    );
    assert_eq!(
        acct_bal(&ledger, ACCOUNT_SHIPPING_FEE_PAYABLE),
        35_000,
        "shipping_fee_payable must receive both P1 (20k) and P2 (15k)"
    );
    assert_eq!(
        acct_bal(&ledger, &account_seller_pending("shop-t27")),
        171_000
    );
    assert_eq!(acct_bal(&ledger, ACCOUNT_PLATFORM_FEE_REVENUE), 9_000);
    assert!(ledger.summary().is_balanced);
}

/// Invariant 5 (IDEM-01): Two allocations for the same `(order_id, shop_id)` with positive
/// `seller_net_vnd` MUST both post escrow release without idempotency-key collision.
#[test]
fn test_t27_inv5_idem01_two_payments_same_order_and_shop_release_must_not_collide() {
    let mut ledger = InMemoryLedger::default();
    let ch = ChannelAttribution::from_parts("STOREFRONT", "shop-t27-rel").unwrap();
    let p1_id = Uuid::new_v4();
    let p2_id = Uuid::new_v4();
    let alloc1_id = Uuid::new_v4();
    let alloc2_id = Uuid::new_v4();

    ledger
        .post(&build_vietqr_confirm_tx(p1_id, 100_000, ch.clone()))
        .unwrap();
    ledger
        .post(&build_vietqr_confirm_tx(p2_id, 50_000, ch.clone()))
        .unwrap();

    let rel1 = build_escrow_release_tx_for_allocation(
        alloc1_id,
        "ord-t27-rel",
        "shop-t27-rel",
        100_000,
        ch.clone(),
    )
    .unwrap();
    let rel2 = build_escrow_release_tx_for_allocation(
        alloc2_id,
        "ord-t27-rel",
        "shop-t27-rel",
        50_000,
        ch,
    )
    .unwrap();

    assert_eq!(
        rel1.idempotency_key,
        escrow_release_idempotency_key(alloc1_id, "ord-t27-rel", "shop-t27-rel")
    );
    assert_eq!(
        rel2.idempotency_key,
        escrow_release_idempotency_key(alloc2_id, "ord-t27-rel", "shop-t27-rel")
    );
    assert_ne!(
        rel1.idempotency_key, rel2.idempotency_key,
        "IDEM-01: release keys for two allocations of same (order_id, shop_id) must be distinct"
    );
    assert!(ledger.post(&rel1).unwrap());
    assert!(ledger.post(&rel2).unwrap());
    assert!(!ledger.post(&rel1).unwrap());
    assert!(!ledger.post(&rel2).unwrap());
    assert_eq!(
        acct_bal(&ledger, &account_seller_available("shop-t27-rel")),
        150_000
    );
    assert_eq!(
        acct_bal(&ledger, &account_seller_pending("shop-t27-rel")),
        -150_000
    );
    assert!(ledger.summary().is_balanced);
}

/// Invariant 5 (upgrade safety): Pre-deploy legacy keys (`escrow-settle:{order_id}:{shop_id}` /
/// `escrow-release:{order_id}:{shop_id}`) MUST guard primary & legacy surcharge allocations from
/// double posting, while NOT blocking a new surcharge allocation sharing the real `order_id`.
#[test]
fn test_t27_inv5_legacy_escrow_key_guard_rules() {
    assert!(
        allocation_uses_legacy_escrow_key_guard(false, "ord-1"),
        "primary order allocation must consult legacy key guard to avoid double posting pre-deploy settlements"
    );
    assert!(
        !allocation_uses_legacy_escrow_key_guard(true, "ord-1"),
        "new surcharge allocation sharing real order_id must NOT be blocked by primary's legacy key"
    );
    assert!(
        allocation_uses_legacy_escrow_key_guard(true, "address-surcharge:ch-1"),
        "legacy surcharge allocation with synthetic address-surcharge:* order_id has its own legacy key"
    );

    // Simulate pre-deploy state where P1 settled under legacy key, then post-deploy runs for P1 & P2.
    let mut ledger = InMemoryLedger::default();
    let ch = ChannelAttribution::from_parts("STOREFRONT", "shop-upg").unwrap();
    let p1_id = Uuid::new_v4();
    let p2_id = Uuid::new_v4();
    let alloc2_id = Uuid::new_v4();

    ledger
        .post(&build_vietqr_confirm_tx(p1_id, 200_000, ch.clone()))
        .unwrap();
    ledger
        .post(&build_vietqr_confirm_tx(p2_id, 15_000, ch.clone()))
        .unwrap();

    // Pre-deploy P1 settle wrote legacy key `escrow-settle:ord-upg:shop-upg`.
    let legacy_p1_settle = build_escrow_settle_tx(
        "ord-upg",
        "shop-upg",
        200_000,
        0,
        171_000,
        9_000,
        20_000,
        ch.clone(),
    )
    .unwrap();
    assert_eq!(
        legacy_p1_settle.idempotency_key,
        legacy_escrow_settle_idempotency_key("ord-upg", "shop-upg")
    );
    assert_eq!(
        legacy_escrow_release_idempotency_key("ord-upg", "shop-upg"),
        "escrow-release:ord-upg:shop-upg"
    );
    assert!(ledger.post(&legacy_p1_settle).unwrap());
    assert_eq!(acct_bal(&ledger, ACCOUNT_ESCROW_LIABILITY), 15_000);

    // Post-deploy: P1 guard is true + legacy key exists -> skipped; P2 guard is false -> posts!
    assert!(allocation_uses_legacy_escrow_key_guard(false, "ord-upg"));
    assert!(!allocation_uses_legacy_escrow_key_guard(true, "ord-upg"));
    let p2_settle = build_escrow_settle_tx_for_allocation(
        alloc2_id, "ord-upg", "shop-upg", 15_000, 0, 0, 0, 0, 15_000, ch,
    )
    .unwrap();
    assert!(ledger.post(&p2_settle).unwrap());
    assert_eq!(acct_bal(&ledger, ACCOUNT_ESCROW_LIABILITY), 0);
    assert_eq!(acct_bal(&ledger, ACCOUNT_SHIPPING_FEE_PAYABLE), 35_000);
    assert_eq!(
        acct_bal(&ledger, &account_seller_pending("shop-upg")),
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
    // Both share the `order-cancel-refund:` prefix recognized by `validate_refund_idempotency_match`.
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
fn test_t27_combined_buyer_return_shipping_fee_tx_balances() {
    let mut ledger = InMemoryLedger::default();
    let ch = ChannelAttribution::from_parts("STOREFRONT", "shop-ret").unwrap();
    let draft = build_combined_buyer_return_shipping_fee_tx(
        "ret-1", "ord-1", "shop-ret", 10_000, // held escrow (e.g. surcharge)
        5_000,  // seller_pending clawback
        3_000,  // seller_available clawback
        2_000,  // seller_fee_receivable
        1_000,  // commission reversal
        4_000,  // shipping reversal
        5_000,  // overflow expense
        30_000, // total carrier fee
        ch,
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
}

/// Verify T17 Option A `validate_service_create_payment` + `validate_address_surcharge_create_payment`
/// accept a surcharge request whose `shop_allocations[0].order_id` is the real order ID `O1` while
/// `order_group_id == idempotency_key == "address-surcharge:<ch_id>"` and `supersede_previous == false`.
#[tokio::test]
async fn test_t27_option_a_surcharge_with_real_allocation_order_id_passes_validation() {
    let server = build_lazy_grpc_server();
    let err = server
        .create_payment(with_service_auth(
            CreatePaymentRequest {
                order_group_id: "address-surcharge:ch-t27-1".into(),
                order_id: "address-surcharge:ch-t27-1".into(),
                user_id: "buyer-t27".into(),
                amount_vnd: 15_000,
                method: PbPaymentMethod::Vietqr as i32,
                shop_allocations: vec![PbShopAllocation {
                    order_id: "ord-real-t27-1".into(),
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
        "Option A surcharge with real alloc.order_id must pass auth & validation, got {err:?}"
    );
}
