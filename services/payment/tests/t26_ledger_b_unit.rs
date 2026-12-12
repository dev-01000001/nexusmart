mod common;

use chrono::Utc;
use serde_json::json;
use sqlx::postgres::PgPoolOptions;
use tonic::metadata::MetadataValue;
use tonic::Request;
use uuid::Uuid;

use nexusmart_payment::config::Config;
use nexusmart_payment::domain::{
    compute_post_settlement_buyer_fee_clawback_split, compute_settlement_split,
    effective_buyer_return_fee_escrow_cap, validate_record_return_shipping_fee, ChannelAttribution,
    RecordReturnShippingFeeInput, ReturnFeeBearer,
};
use nexusmart_payment::error::PaymentError;
use nexusmart_payment::grpc::pb::payment_service_server::PaymentService as PaymentServiceTrait;
use nexusmart_payment::grpc::pb::{
    RecordReturnShippingFeeRequest, ReturnFeeBearer as PbReturnFeeBearer,
};
use nexusmart_payment::grpc::PaymentGrpcServer;
use nexusmart_payment::ledger::{
    account_seller_pending, build_buyer_return_shipping_fee_tx, build_escrow_settle_tx,
    build_post_settlement_buyer_return_shipping_fee_tx, build_refund_settle_tx, build_refund_tx,
    build_vietqr_confirm_tx, InMemoryLedger, ACCOUNT_ESCROW_LIABILITY, ACCOUNT_GATEWAY_CLEARING,
    ACCOUNT_PLATFORM_PROMO_EXPENSE, ACCOUNT_REFUND_PAYABLE, ACCOUNT_SHIPPING_FEE_PAYABLE,
};
use nexusmart_payment::metrics::Metrics;
use nexusmart_payment::service::PaymentService;

fn build_lazy_grpc_server() -> PaymentGrpcServer {
    let mut cfg = Config::from_env();
    common::apply_test_auth_config(&mut cfg);
    let pool = PgPoolOptions::new()
        .max_connections(1)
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

fn acct_bal(ledger: &InMemoryLedger, account_id: &str) -> i64 {
    ledger
        .summary()
        .accounts
        .iter()
        .find(|a| a.account_id == account_id)
        .map(|a| a.balance_vnd)
        .unwrap_or(0)
}

/// L-30 (REF-02) pre-settlement:
/// Order 200,000 VND (Item A 15,000 + Item B 185,000, commission 0), partial return of Item A
/// with return_fee_bearer = BUYER, return_fee_vnd = 30,000, buyer_withheld_vnd = Some(15,000) ->
/// escrow is debited only 15,000, the 15,000 excess goes to platform_promo_expense, and settlement
/// credits seller_pending with the full 185,000 for kept Item B while escrow & refund_payable end at 0.
#[test]
fn test_t26_l30_partial_return_buyer_fee_exceeds_withheld_must_not_eat_seller_kept_item() {
    let mut ledger = InMemoryLedger::default();
    let ch = ChannelAttribution::from_parts("STOREFRONT", "shop-l30").unwrap();
    let pid = Uuid::new_v4();

    ledger
        .post(&build_vietqr_confirm_tx(pid, 200_000, ch.clone()))
        .unwrap();

    let (fee_tx, from_escrow) = build_buyer_return_shipping_fee_tx(
        "ret-l30-1",
        "ord-l30-1",
        30_000,
        200_000,
        Some(15_000),
        ch.clone(),
    )
    .unwrap();
    assert_eq!(from_escrow, 15_000);
    ledger.post(&fee_tx).unwrap();

    let split =
        compute_settlement_split("ord-l30-1", "shop-l30", 200_000, 0, 0, 0, from_escrow).unwrap();
    let settle_tx = build_escrow_settle_tx(
        "ord-l30-1",
        "shop-l30",
        split.escrow_debit_vnd,
        split.platform_promo_debit_vnd,
        split.seller_net_vnd,
        split.commission_vnd,
        split.shipping_fee_vnd,
        ch,
    )
    .unwrap();
    ledger.post(&settle_tx).unwrap();

    assert!(ledger.summary().is_balanced);
    assert_eq!(acct_bal(&ledger, ACCOUNT_ESCROW_LIABILITY), 0);
    assert_eq!(acct_bal(&ledger, ACCOUNT_REFUND_PAYABLE), 0);
    assert_eq!(
        acct_bal(&ledger, &account_seller_pending("shop-l30")),
        185_000,
        "seller must keep full 185,000 for kept Item B"
    );
    assert_eq!(
        acct_bal(&ledger, ACCOUNT_PLATFORM_PROMO_EXPENSE),
        15_000,
        "uncollectible 15,000 excess buyer return fee must go to platform_promo_expense"
    );
    assert_eq!(acct_bal(&ledger, ACCOUNT_SHIPPING_FEE_PAYABLE), 30_000);
}

/// L-30 (REF-02) post-settlement race:
/// When order.completed settles 200,000 to seller_pending BEFORE RecordReturnShippingFee(BUYER, 30k,
/// buyer_withheld_vnd = Some(15k)) arrives, clawback is capped at 15,000 and the remaining 15,000
/// goes to platform_promo_expense, leaving seller_pending at 185,000.
#[test]
fn test_t26_l30_partial_return_buyer_fee_post_settlement_race_caps_clawback() {
    let mut ledger = InMemoryLedger::default();
    let ch = ChannelAttribution::from_parts("STOREFRONT", "shop-l30-race").unwrap();
    let pid = Uuid::new_v4();

    ledger
        .post(&build_vietqr_confirm_tx(pid, 200_000, ch.clone()))
        .unwrap();

    let early_split =
        compute_settlement_split("ord-l30-race", "shop-l30-race", 200_000, 0, 0, 0, 0).unwrap();
    ledger
        .post(
            &build_escrow_settle_tx(
                "ord-l30-race",
                "shop-l30-race",
                early_split.escrow_debit_vnd,
                early_split.platform_promo_debit_vnd,
                early_split.seller_net_vnd,
                early_split.commission_vnd,
                early_split.shipping_fee_vnd,
                ch.clone(),
            )
            .unwrap(),
        )
        .unwrap();

    let effective_cap = effective_buyer_return_fee_escrow_cap(200_000, Some(15_000));
    assert_eq!(effective_cap, 15_000);
    let clawback_vnd = 30_000_i64.min(effective_cap);
    let overflow_vnd = 30_000 - clawback_vnd;
    let clawback = compute_post_settlement_buyer_fee_clawback_split(
        "ord-l30-race",
        "shop-l30-race",
        200_000,
        0,
        0,
        0,
        0,
        clawback_vnd,
        200_000,
        0,
        "pending_release",
    )
    .unwrap();
    let fee_tx = build_post_settlement_buyer_return_shipping_fee_tx(
        "ret-l30-race",
        "ord-l30-race",
        "shop-l30-race",
        clawback.seller_from_pending_vnd,
        clawback.seller_from_available_vnd,
        clawback.seller_to_receivable_vnd,
        clawback.commission_reversal_vnd,
        clawback.shipping_reversal_vnd,
        overflow_vnd,
        30_000,
        ch,
    )
    .unwrap();
    ledger.post(&fee_tx).unwrap();

    assert!(ledger.summary().is_balanced);
    assert_eq!(acct_bal(&ledger, ACCOUNT_ESCROW_LIABILITY), 0);
    assert_eq!(acct_bal(&ledger, ACCOUNT_REFUND_PAYABLE), 0);
    assert_eq!(
        acct_bal(&ledger, &account_seller_pending("shop-l30-race")),
        185_000
    );
    assert_eq!(acct_bal(&ledger, ACCOUNT_PLATFORM_PROMO_EXPENSE), 15_000);
    assert_eq!(acct_bal(&ledger, ACCOUNT_SHIPPING_FEE_PAYABLE), 30_000);
}

/// Full return with fee <= refund (buyer_withheld_vnd == fee), absent buyer_withheld_vnd (legacy),
/// buyer_withheld_vnd == 0, and remaining_cap < buyer_withheld_vnd edge cases.
#[test]
fn test_t26_l30_full_return_legacy_absent_zero_and_cap_edges() {
    let ch = ChannelAttribution::from_parts("STOREFRONT", "shop-l30-edges").unwrap();

    // 1. Full return with fee <= refund (200k order, 175k refund, 25k fee, buyer_withheld = Some(25k))
    {
        let mut ledger = InMemoryLedger::default();
        let pid = Uuid::new_v4();
        let rf_id = Uuid::new_v4();
        ledger
            .post(&build_vietqr_confirm_tx(pid, 200_000, ch.clone()))
            .unwrap();
        ledger
            .post(&build_refund_tx(
                rf_id,
                pid,
                175_000,
                "full return",
                ch.clone(),
            ))
            .unwrap();
        ledger
            .post(&build_refund_settle_tx(rf_id, 175_000, ch.clone()))
            .unwrap();
        let (fee_tx, from_escrow) = build_buyer_return_shipping_fee_tx(
            "ret-full-1",
            "ord-full-1",
            25_000,
            25_000,
            Some(25_000),
            ch.clone(),
        )
        .unwrap();
        assert_eq!(from_escrow, 25_000);
        ledger.post(&fee_tx).unwrap();

        assert!(ledger.summary().is_balanced);
        assert_eq!(acct_bal(&ledger, ACCOUNT_ESCROW_LIABILITY), 0);
        assert_eq!(acct_bal(&ledger, ACCOUNT_REFUND_PAYABLE), 0);
        assert_eq!(acct_bal(&ledger, ACCOUNT_PLATFORM_PROMO_EXPENSE), 0);
        assert_eq!(acct_bal(&ledger, ACCOUNT_SHIPPING_FEE_PAYABLE), 25_000);
        assert_eq!(acct_bal(&ledger, ACCOUNT_GATEWAY_CLEARING), 25_000);
    }

    // 2. Absent buyer_withheld_vnd (None) preserves previous behaviour (capped only by remaining_cap).
    {
        let mut ledger = InMemoryLedger::default();
        let pid = Uuid::new_v4();
        ledger
            .post(&build_vietqr_confirm_tx(pid, 200_000, ch.clone()))
            .unwrap();
        let (fee_tx, from_escrow) = build_buyer_return_shipping_fee_tx(
            "ret-legacy-1",
            "ord-legacy-1",
            30_000,
            200_000,
            None,
            ch.clone(),
        )
        .unwrap();
        assert_eq!(from_escrow, 30_000);
        ledger.post(&fee_tx).unwrap();

        let split = compute_settlement_split(
            "ord-legacy-1",
            "shop-l30-edges",
            200_000,
            0,
            0,
            0,
            from_escrow,
        )
        .unwrap();
        ledger
            .post(
                &build_escrow_settle_tx(
                    "ord-legacy-1",
                    "shop-l30-edges",
                    split.escrow_debit_vnd,
                    split.platform_promo_debit_vnd,
                    split.seller_net_vnd,
                    split.commission_vnd,
                    split.shipping_fee_vnd,
                    ch.clone(),
                )
                .unwrap(),
            )
            .unwrap();
        assert_eq!(acct_bal(&ledger, ACCOUNT_PLATFORM_PROMO_EXPENSE), 0);
        assert_eq!(
            acct_bal(&ledger, &account_seller_pending("shop-l30-edges")),
            170_000
        );
    }

    // 3. buyer_withheld_vnd == Some(0): entire fee booked to platform_promo_expense, 0 from escrow.
    {
        let (fee_tx, from_escrow) = build_buyer_return_shipping_fee_tx(
            "ret-zero-1",
            "ord-zero-1",
            30_000,
            200_000,
            Some(0),
            ch.clone(),
        )
        .unwrap();
        assert_eq!(from_escrow, 0);
        let mut ledger = InMemoryLedger::default();
        ledger.post(&fee_tx).unwrap();
        assert_eq!(acct_bal(&ledger, ACCOUNT_ESCROW_LIABILITY), 0);
        assert_eq!(acct_bal(&ledger, ACCOUNT_PLATFORM_PROMO_EXPENSE), 30_000);
        assert_eq!(acct_bal(&ledger, ACCOUNT_SHIPPING_FEE_PAYABLE), 30_000);
    }

    // 4. remaining_cap < buyer_withheld_vnd: min(existing_cap, buyer_withheld_vnd) governs.
    {
        assert_eq!(
            effective_buyer_return_fee_escrow_cap(10_000, Some(15_000)),
            10_000
        );
        let (fee_tx, from_escrow) = build_buyer_return_shipping_fee_tx(
            "ret-tight-1",
            "ord-tight-1",
            30_000,
            10_000,
            Some(15_000),
            ch,
        )
        .unwrap();
        assert_eq!(from_escrow, 10_000);
        let mut ledger = InMemoryLedger::default();
        ledger
            .post(&build_vietqr_confirm_tx(
                Uuid::new_v4(),
                10_000,
                ChannelAttribution::from_parts("STOREFRONT", "shop-l30-edges").unwrap(),
            ))
            .unwrap();
        ledger.post(&fee_tx).unwrap();
        assert_eq!(acct_bal(&ledger, ACCOUNT_ESCROW_LIABILITY), 0);
        assert_eq!(acct_bal(&ledger, ACCOUNT_PLATFORM_PROMO_EXPENSE), 20_000);
        assert_eq!(acct_bal(&ledger, ACCOUNT_SHIPPING_FEE_PAYABLE), 30_000);
    }
}

/// Validation & gRPC: negative buyer_withheld_vnd must be rejected with Validation / InvalidArgument
/// BEFORE touching the database, while 0 and positive values pass validation.
#[tokio::test]
async fn test_t26_l30_grpc_rejects_negative_buyer_withheld_vnd() {
    let err_domain = validate_record_return_shipping_fee(&RecordReturnShippingFeeInput {
        return_id: "ret-neg-domain".into(),
        order_id: "ord-neg-domain".into(),
        shop_id: "shop-neg-domain".into(),
        fee_vnd: 30_000,
        bearer: ReturnFeeBearer::Buyer,
        buyer_withheld_vnd: Some(-1),
        trace_id: "tr-neg".into(),
    })
    .unwrap_err();
    assert!(matches!(err_domain, PaymentError::Validation(_)));

    assert!(
        validate_record_return_shipping_fee(&RecordReturnShippingFeeInput {
            return_id: "ret-zero-domain".into(),
            order_id: "ord-zero-domain".into(),
            shop_id: "shop-zero-domain".into(),
            fee_vnd: 30_000,
            bearer: ReturnFeeBearer::Buyer,
            buyer_withheld_vnd: Some(0),
            trace_id: "tr-zero".into(),
        })
        .is_ok()
    );

    let err_ledger = build_buyer_return_shipping_fee_tx(
        "ret-neg-ledger",
        "ord-neg-ledger",
        30_000,
        200_000,
        Some(-5),
        ChannelAttribution::marketplace(),
    )
    .unwrap_err();
    assert!(matches!(err_ledger, PaymentError::Validation(_)));

    let server = build_lazy_grpc_server();
    let err = server
        .record_return_shipping_fee(with_service_auth(
            RecordReturnShippingFeeRequest {
                return_id: "ret-neg-1".into(),
                order_id: "ord-neg-1".into(),
                shop_id: "shop-neg-1".into(),
                fee_vnd: 30_000,
                bearer: PbReturnFeeBearer::Buyer as i32,
                buyer_withheld_vnd: Some(-1),
                surcharge_refs: vec![],
            },
            "order-service",
        ))
        .await
        .unwrap_err();
    assert_eq!(
        err.code(),
        tonic::Code::InvalidArgument,
        "negative buyer_withheld_vnd must fail validation with InvalidArgument, got: {err:?}"
    );
}
