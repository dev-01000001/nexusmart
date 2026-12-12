mod common;

use axum::http::StatusCode;
use chrono::Utc;
use serde_json::json;
use sqlx::postgres::PgPoolOptions;
use tonic::metadata::MetadataValue;
use tonic::Request;
use uuid::Uuid;

use nexusmart_payment::config::Config;
use nexusmart_payment::domain::{
    build_reconciliation_resolved_event_payload_with_context,
    compute_post_settlement_buyer_fee_clawback_split, compute_reconciliation_topup_shortfall,
    compute_settlement_split, format_seller_ledger_description,
    is_reconciliation_topup_idempotency_key, reconciliation_topup_idempotency_key,
    reconciliation_topup_order_ref, validate_resolve_reconciliation_idempotency_match,
    ChannelAttribution, ReconciliationActionKind, ReconciliationQueueItem,
    ReconciliationResolvedContext, ReturnFeeBearer,
};
use nexusmart_payment::error::PaymentError;
use nexusmart_payment::grpc::pb::payment_service_server::PaymentService as PaymentServiceTrait;
use nexusmart_payment::grpc::pb::{
    ReconciliationAction as PbReconciliationAction, ResolveReconciliationItemRequest,
};
use nexusmart_payment::grpc::PaymentGrpcServer;
use nexusmart_payment::ledger::{
    account_seller_available, account_seller_fee_receivable, account_seller_pending,
    build_buyer_return_shipping_fee_tx, build_escrow_settle_tx,
    build_escrow_settle_tx_with_fee_offset, build_post_settlement_buyer_return_shipping_fee_tx,
    build_refund_settle_tx, build_refund_tx, build_return_shipping_fee_tx, build_vietqr_confirm_tx,
    InMemoryLedger, ACCOUNT_ESCROW_LIABILITY, ACCOUNT_GATEWAY_CLEARING,
    ACCOUNT_PLATFORM_FEE_REVENUE, ACCOUNT_PLATFORM_PROMO_EXPENSE, ACCOUNT_REFUND_PAYABLE,
    ACCOUNT_SHIPPING_FEE_PAYABLE,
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

fn acct_bal(ledger: &InMemoryLedger, account_id: &str) -> i64 {
    ledger
        .summary()
        .accounts
        .iter()
        .find(|a| a.account_id == account_id)
        .map(|a| a.balance_vnd)
        .unwrap_or(0)
}

// =============================================================================
// UC-SHIP08: Buyer-borne return shipping fee ledger invariants (all orderings)
// =============================================================================

#[test]
fn test_r2_ship08_buyer_fee_never_debits_refund_payable_all_orderings() {
    let ch = ChannelAttribution::from_parts("STOREFRONT", "shop-ship08").unwrap();

    // Ordering 1: CreateRefund (175k) -> RecordReturnShippingFee(BUYER, 25k) while pending -> SettleRefund (175k)
    // Ordering 2: CreateRefund (175k) -> SettleRefund (175k) -> RecordReturnShippingFee(BUYER, 25k)
    // Ordering 3: RecordReturnShippingFee(BUYER, 25k) -> CreateRefund (175k) -> SettleRefund (175k)
    for ordering in 1..=3 {
        let mut ledger = InMemoryLedger::default();
        let pid = Uuid::new_v4();
        let rf_id = Uuid::new_v4();

        ledger
            .post(&build_vietqr_confirm_tx(pid, 200_000, ch.clone()))
            .unwrap();

        let refund_accrual = build_refund_tx(rf_id, pid, 175_000, "return refund", ch.clone());
        let refund_settle = build_refund_settle_tx(rf_id, 175_000, ch.clone());
        let (fee_tx, from_escrow) =
            build_buyer_return_shipping_fee_tx("ret-1", "ord-1", 25_000, 25_000, None, ch.clone())
                .unwrap();
        assert_eq!(from_escrow, 25_000);

        match ordering {
            1 => {
                ledger.post(&refund_accrual).unwrap();
                ledger.post(&fee_tx).unwrap();
                ledger.post(&refund_settle).unwrap();
            }
            2 => {
                ledger.post(&refund_accrual).unwrap();
                ledger.post(&refund_settle).unwrap();
                ledger.post(&fee_tx).unwrap();
            }
            3 => {
                let (fee_before, from_escrow_before) = build_buyer_return_shipping_fee_tx(
                    "ret-1",
                    "ord-1",
                    25_000,
                    200_000,
                    None,
                    ch.clone(),
                )
                .unwrap();
                assert_eq!(from_escrow_before, 25_000);
                ledger.post(&fee_before).unwrap();
                ledger.post(&refund_accrual).unwrap();
                ledger.post(&refund_settle).unwrap();
            }
            _ => unreachable!(),
        }

        let summary = ledger.summary();
        assert!(summary.is_balanced, "ordering {ordering}: must balance");
        assert_eq!(summary.unbalanced_transactions, 0);
        assert_eq!(
            acct_bal(&ledger, ACCOUNT_ESCROW_LIABILITY),
            0,
            "ordering {ordering}: escrow_liability must return to 0"
        );
        assert_eq!(
            acct_bal(&ledger, ACCOUNT_REFUND_PAYABLE),
            0,
            "ordering {ordering}: refund_payable must return to 0"
        );
        assert_eq!(
            acct_bal(&ledger, ACCOUNT_SHIPPING_FEE_PAYABLE),
            25_000,
            "ordering {ordering}: shipping_fee_payable must equal 25k"
        );
        assert_eq!(
            acct_bal(&ledger, ACCOUNT_GATEWAY_CLEARING),
            25_000,
            "ordering {ordering}: gateway_clearing retains 25k for carrier"
        );
    }
}

#[test]
fn test_r2_ship08_buyer_fee_exceeds_escrow_caps_escrow_to_zero_with_expense_overflow() {
    let mut ledger = InMemoryLedger::default();
    let ch = ChannelAttribution::from_parts("STOREFRONT", "shop-small").unwrap();
    let pid = Uuid::new_v4();

    // Order payable is 20,000 VND; buyer-borne return shipping fee is 25,000 VND -> 0 refund,
    // 20k taken from escrow_liability and 5k absorbed by platform_promo_expense so escrow == 0.
    ledger
        .post(&build_vietqr_confirm_tx(pid, 20_000, ch.clone()))
        .unwrap();
    let (fee_tx, from_escrow) =
        build_buyer_return_shipping_fee_tx("ret-small", "ord-small", 25_000, 20_000, None, ch)
            .unwrap();
    assert_eq!(from_escrow, 20_000);
    ledger.post(&fee_tx).unwrap();

    assert!(ledger.summary().is_balanced);
    assert_eq!(acct_bal(&ledger, ACCOUNT_ESCROW_LIABILITY), 0);
    assert_eq!(acct_bal(&ledger, ACCOUNT_REFUND_PAYABLE), 0);
    assert_eq!(acct_bal(&ledger, ACCOUNT_PLATFORM_PROMO_EXPENSE), 5_000);
    assert_eq!(acct_bal(&ledger, ACCOUNT_SHIPPING_FEE_PAYABLE), 25_000);
}

#[test]
fn test_r2_ship08_partial_return_buyer_fee_and_post_settlement_clawback_balanced() {
    let ch = ChannelAttribution::from_parts("STOREFRONT", "shop-part").unwrap();

    // Order P = 300k (R = 270k, Ship = 30k, C = 27k, D = 0).
    // Partial return for 100k gross, BUYER fee = 25k -> net buyer refund = 75k.
    // Case A: Fee recorded BEFORE order.completed escrow settlement.
    {
        let mut ledger = InMemoryLedger::default();
        let pid = Uuid::new_v4();
        let rf_id = Uuid::new_v4();
        ledger
            .post(&build_vietqr_confirm_tx(pid, 300_000, ch.clone()))
            .unwrap();
        ledger
            .post(&build_refund_tx(
                rf_id,
                pid,
                75_000,
                "partial return",
                ch.clone(),
            ))
            .unwrap();
        ledger
            .post(&build_refund_settle_tx(rf_id, 75_000, ch.clone()))
            .unwrap();
        let (fee_tx, from_escrow) = build_buyer_return_shipping_fee_tx(
            "ret-p1",
            "ord-p1",
            25_000,
            225_000,
            None,
            ch.clone(),
        )
        .unwrap();
        assert_eq!(from_escrow, 25_000);
        ledger.post(&fee_tx).unwrap();

        // Settlement deducts refunded (75k) + buyer_return_fee (25k) = 100k.
        let split =
            compute_settlement_split("ord-p1", "shop-part", 270_000, 27_000, 30_000, 0, 100_000)
                .unwrap();
        let settle_tx = build_escrow_settle_tx(
            "ord-p1",
            "shop-part",
            split.escrow_debit_vnd,
            split.platform_promo_debit_vnd,
            split.seller_net_vnd,
            split.commission_vnd,
            split.shipping_fee_vnd,
            ch.clone(),
        )
        .unwrap();
        ledger.post(&settle_tx).unwrap();

        assert!(ledger.summary().is_balanced);
        assert_eq!(acct_bal(&ledger, ACCOUNT_ESCROW_LIABILITY), 0);
        assert_eq!(acct_bal(&ledger, ACCOUNT_REFUND_PAYABLE), 0);
        assert_eq!(
            acct_bal(&ledger, &account_seller_pending("shop-part")),
            143_000
        );
        assert_eq!(acct_bal(&ledger, ACCOUNT_PLATFORM_FEE_REVENUE), 27_000);
        assert_eq!(acct_bal(&ledger, ACCOUNT_SHIPPING_FEE_PAYABLE), 55_000);
        assert_eq!(acct_bal(&ledger, ACCOUNT_GATEWAY_CLEARING), 225_000);
    }

    // Case B: Race where order.completed settled BEFORE RecordReturnShippingFee(BUYER) arrived.
    {
        let mut ledger = InMemoryLedger::default();
        let pid = Uuid::new_v4();
        let rf_id = Uuid::new_v4();
        ledger
            .post(&build_vietqr_confirm_tx(pid, 300_000, ch.clone()))
            .unwrap();
        ledger
            .post(&build_refund_tx(
                rf_id,
                pid,
                75_000,
                "partial return",
                ch.clone(),
            ))
            .unwrap();
        ledger
            .post(&build_refund_settle_tx(rf_id, 75_000, ch.clone()))
            .unwrap();

        // Premature settlement only saw 75k refunded -> settled 225k (seller_pending got 168k).
        let early_split =
            compute_settlement_split("ord-p2", "shop-part", 270_000, 27_000, 30_000, 0, 75_000)
                .unwrap();
        ledger
            .post(
                &build_escrow_settle_tx(
                    "ord-p2",
                    "shop-part",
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

        // Now RecordReturnShippingFee(BUYER, 25k) reverses the over-settled 25k from seller_pending.
        let clawback = compute_post_settlement_buyer_fee_clawback_split(
            "ord-p2",
            "shop-part",
            270_000,
            27_000,
            30_000,
            0,
            75_000,
            25_000,
            168_000,
            0,
            "pending_release",
        )
        .unwrap();
        let fee_tx = build_post_settlement_buyer_return_shipping_fee_tx(
            "ret-p2",
            "ord-p2",
            "shop-part",
            clawback.seller_from_pending_vnd,
            clawback.seller_from_available_vnd,
            clawback.seller_to_receivable_vnd,
            clawback.commission_reversal_vnd,
            clawback.shipping_reversal_vnd,
            0,
            25_000,
            ch.clone(),
        )
        .unwrap();
        ledger.post(&fee_tx).unwrap();

        assert!(ledger.summary().is_balanced);
        assert_eq!(acct_bal(&ledger, ACCOUNT_ESCROW_LIABILITY), 0);
        assert_eq!(acct_bal(&ledger, ACCOUNT_REFUND_PAYABLE), 0);
        assert_eq!(
            acct_bal(&ledger, &account_seller_pending("shop-part")),
            143_000
        );
        assert_eq!(acct_bal(&ledger, ACCOUNT_PLATFORM_FEE_REVENUE), 27_000);
        assert_eq!(acct_bal(&ledger, ACCOUNT_SHIPPING_FEE_PAYABLE), 55_000);
    }
}

#[test]
fn test_r2_ship08_seller_and_platform_bearers_regression() {
    let mut ledger = InMemoryLedger::default();
    let ch = ChannelAttribution::marketplace();
    // Seed 10k pending and 5k available -> 30k SELLER fee takes 10k pending + 5k available + 15k receivable (NEVER negative).
    let pid = Uuid::new_v4();
    ledger
        .post(&build_vietqr_confirm_tx(pid, 15_000, ch.clone()))
        .unwrap();
    ledger
        .post(
            &build_escrow_settle_tx(
                "ord-seed-reg",
                "shop-reg",
                15_000,
                0,
                15_000,
                0,
                0,
                ch.clone(),
            )
            .unwrap(),
        )
        .unwrap();
    ledger
        .post(
            &nexusmart_payment::ledger::build_escrow_release_tx(
                "ord-seed-reg",
                "shop-reg",
                5_000,
                ch.clone(),
            )
            .unwrap(),
        )
        .unwrap();

    let tx_seller = build_return_shipping_fee_tx(
        "ret-s-reg",
        "ord-s-reg",
        "shop-reg",
        30_000,
        ReturnFeeBearer::Seller,
        10_000,
        5_000,
        false,
        ch.clone(),
    )
    .unwrap();
    let tx_platform = build_return_shipping_fee_tx(
        "ret-p-reg",
        "ord-p-reg",
        "shop-reg",
        15_000,
        ReturnFeeBearer::Platform,
        0,
        0,
        false,
        ch,
    )
    .unwrap();
    ledger.post(&tx_seller).unwrap();
    ledger.post(&tx_platform).unwrap();

    assert!(ledger.summary().is_balanced);
    assert_eq!(acct_bal(&ledger, &account_seller_pending("shop-reg")), 0);
    assert_eq!(acct_bal(&ledger, &account_seller_available("shop-reg")), 0);
    assert_eq!(
        acct_bal(&ledger, &account_seller_fee_receivable("shop-reg")),
        15_000
    );
    assert_eq!(acct_bal(&ledger, ACCOUNT_PLATFORM_PROMO_EXPENSE), 15_000);
    assert_eq!(acct_bal(&ledger, ACCOUNT_SHIPPING_FEE_PAYABLE), 45_000);
}

#[test]
fn test_r2_ship08_seller_fee_receivable_never_negative_and_auto_offset() {
    let mut ledger = InMemoryLedger::default();
    let ch = ChannelAttribution::storefront("shop-debt").unwrap();

    // Brand-new shop (pending=0, available=0) incurs two 22,000 VND seller-borne return fees
    // (reproducing e2e 19_order_returns_test & 25_invariants_test): seller_available MUST stay 0!
    for (rid, oid) in [("ret-1", "ord-1"), ("ret-2", "ord-2")] {
        let tx = build_return_shipping_fee_tx(
            rid,
            oid,
            "shop-debt",
            22_000,
            ReturnFeeBearer::Seller,
            0,
            0,
            false,
            ch.clone(),
        )
        .unwrap();
        ledger.post(&tx).unwrap();
    }
    assert!(ledger.summary().is_balanced);
    assert_eq!(acct_bal(&ledger, &account_seller_pending("shop-debt")), 0);
    assert_eq!(acct_bal(&ledger, &account_seller_available("shop-debt")), 0);
    assert_eq!(
        acct_bal(&ledger, &account_seller_fee_receivable("shop-debt")),
        44_000
    );
    assert_eq!(acct_bal(&ledger, ACCOUNT_SHIPPING_FEE_PAYABLE), 44_000);
    let bal_before_settle = ledger.seller_balance("shop-debt");
    assert_eq!(bal_before_settle.pending_vnd, 0);
    assert_eq!(bal_before_settle.available_vnd, 0);

    // Subsequent completed order (seller_net = 30k < 44k debt) partially offsets debt -> 14k left.
    let pid1 = Uuid::new_v4();
    ledger
        .post(&build_vietqr_confirm_tx(pid1, 40_000, ch.clone()))
        .unwrap();
    let settle1 = build_escrow_settle_tx_with_fee_offset(
        "ord-next-1",
        "shop-debt",
        40_000,
        0,
        30_000,
        30_000,
        5_000,
        5_000,
        ch.clone(),
    )
    .unwrap();
    ledger.post(&settle1).unwrap();
    assert_eq!(acct_bal(&ledger, &account_seller_pending("shop-debt")), 0);
    assert_eq!(
        acct_bal(&ledger, &account_seller_fee_receivable("shop-debt")),
        14_000
    );

    // Second completed order (seller_net = 100k > 14k debt) clears remaining 14k debt and credits 86k pending.
    let pid2 = Uuid::new_v4();
    ledger
        .post(&build_vietqr_confirm_tx(pid2, 120_000, ch.clone()))
        .unwrap();
    let settle2 = build_escrow_settle_tx_with_fee_offset(
        "ord-next-2",
        "shop-debt",
        120_000,
        0,
        100_000,
        14_000,
        10_000,
        10_000,
        ch.clone(),
    )
    .unwrap();
    ledger.post(&settle2).unwrap();

    assert!(ledger.summary().is_balanced);
    assert_eq!(
        acct_bal(&ledger, &account_seller_fee_receivable("shop-debt")),
        0
    );
    assert_eq!(
        acct_bal(&ledger, &account_seller_pending("shop-debt")),
        86_000
    );
    assert_eq!(acct_bal(&ledger, &account_seller_available("shop-debt")), 0);
    assert_eq!(ledger.seller_balance("shop-debt").total_earned_vnd, 130_000);

    // Vietnamese ledger descriptions for seller_fee_receivable follow glossary.
    assert!(format_seller_ledger_description(
        "return_shipping_fee",
        "ret-1",
        "seller_fee_receivable:shop-debt",
        0,
        0,
    )
    .contains("Phí vận chuyển trả hàng"));
    assert!(format_seller_ledger_description(
        "escrow_settle",
        "NM-20261211-001",
        "seller_fee_receivable:shop-debt",
        5_000,
        0,
    )
    .contains("Khấu trừ công nợ"));
}

// =============================================================================
// UC-A14: REQUEST_TOPUP validation, error codes, idempotency, event payload & RBAC
// =============================================================================

#[test]
fn test_r2_a14_compute_topup_shortfall_validation_and_error_mapping() {
    assert_eq!(
        compute_reconciliation_topup_shortfall(200_000, 150_000).unwrap(),
        50_000
    );

    for (expected, actual) in [
        (200_000, 200_000),
        (200_000, 250_000),
        (200_000, 0),
        (0, 100_000),
        (-10, 50_000),
    ] {
        let err = compute_reconciliation_topup_shortfall(expected, actual).unwrap_err();
        assert!(
            matches!(err, PaymentError::ReconciliationTopupNotApplicable(_)),
            "expected ReconciliationTopupNotApplicable for ({expected}, {actual}), got {err:?}"
        );
        assert_eq!(err.http_status(), StatusCode::CONFLICT);
        assert_eq!(err.error_code(), "RECONCILIATION_TOPUP_NOT_APPLICABLE");
        let st = err.to_tonic_status();
        assert_eq!(st.code(), tonic::Code::FailedPrecondition);
        assert!(
            st.message()
                .starts_with("RECONCILIATION_TOPUP_NOT_APPLICABLE:"),
            "unexpected tonic message: {}",
            st.message()
        );
    }
}

#[test]
fn test_r2_a14_topup_keys_idempotency_and_enriched_event_payload() {
    let item_id = Uuid::new_v4();
    let orig_pid = Uuid::new_v4();
    let topup_pid = Uuid::new_v4();
    let now = Utc::now();

    assert_eq!(
        reconciliation_topup_order_ref(item_id),
        format!("reconciliation-topup:{item_id}")
    );
    assert_eq!(
        reconciliation_topup_idempotency_key(item_id, 1),
        format!("reconciliation-topup:{item_id}")
    );
    assert_eq!(
        reconciliation_topup_idempotency_key(item_id, 2),
        format!("reconciliation-topup:{item_id}:retry:2")
    );
    assert!(is_reconciliation_topup_idempotency_key(Some(
        &reconciliation_topup_idempotency_key(item_id, 1)
    )));
    assert!(is_reconciliation_topup_idempotency_key(Some(
        &reconciliation_topup_idempotency_key(item_id, 2)
    )));
    assert!(!is_reconciliation_topup_idempotency_key(Some(
        "checkout:grp-1"
    )));

    let item = ReconciliationQueueItem {
        id: item_id,
        webhook_event_id: None,
        provider: "vietqr_mock".into(),
        provider_tx_id: "TX-UNDER-1".into(),
        expected_payment_id: Some(orig_pid),
        order_ref: Some("NM-20261211-A14".into()),
        expected_amount_vnd: Some(200_000),
        actual_amount_vnd: 150_000,
        reason: "amount_mismatch".into(),
        resolution_status: "awaiting_topup".into(),
        notes: Some("Yêu cầu chuyển bù".into()),
        resolution_idempotency_key: Some("idem-topup-1".into()),
        resolution_refund_id: None,
        resolution_action: Some("REQUEST_TOPUP".into()),
        resolution_payment_id: Some(orig_pid),
        occurred_at: Some(now),
        source_type: "webhook".into(),
        tracking_code: String::new(),
        shortfall_vnd: 50_000,
        topup_payment_id: Some(topup_pid),
        topup_attempt: 1,
        topup_requested_by: Some("acc-1".into()),
        topup_requested_note: Some("Yêu cầu chuyển bù".into()),
        created_at: now,
        resolved_at: None,
    };

    assert!(validate_resolve_reconciliation_idempotency_match(
        &item,
        item_id,
        ReconciliationActionKind::RequestTopup,
        Some(orig_pid),
    )
    .is_ok());
    assert!(matches!(
        validate_resolve_reconciliation_idempotency_match(
            &item,
            item_id,
            ReconciliationActionKind::Refund,
            Some(orig_pid),
        ),
        Err(PaymentError::Conflict(_))
    ));

    let ctx = ReconciliationResolvedContext {
        order_id: "ord-sub-1".into(),
        order_group_id: "grp-1".into(),
        order_code: "NM-20261211-A14".into(),
        user_id: "buyer-a14".into(),
        storefront_shop_id: "shop-a14".into(),
    };
    let ev_topup = build_reconciliation_resolved_event_payload_with_context(
        Uuid::new_v4(),
        &item,
        ReconciliationActionKind::RequestTopup,
        "Yêu cầu chuyển bù",
        "acc-1",
        now,
        &ctx,
    );
    assert_eq!(ev_topup["action"], "REQUEST_TOPUP");
    assert_eq!(ev_topup["order_id"], "ord-sub-1");
    assert_eq!(ev_topup["user_id"], "buyer-a14");
    assert_eq!(ev_topup["shortfall_vnd"], 50_000);
    assert_eq!(ev_topup["topup_payment_id"], topup_pid.to_string());
    assert_eq!(ev_topup["order_code"], "NM-20261211-A14");
    assert_eq!(ev_topup["storefront_shop_id"], "shop-a14");

    // Non-topup branches always emit empty topup_payment_id and 0 shortfall_vnd.
    let ev_refund = build_reconciliation_resolved_event_payload_with_context(
        Uuid::new_v4(),
        &item,
        ReconciliationActionKind::Refund,
        "Hoàn lại",
        "acc-1",
        now,
        &ctx,
    );
    assert_eq!(ev_refund["action"], "REFUND");
    assert_eq!(ev_refund["order_id"], "ord-sub-1");
    assert_eq!(ev_refund["user_id"], "buyer-a14");
    assert_eq!(ev_refund["shortfall_vnd"], 0);
    assert_eq!(ev_refund["topup_payment_id"], "");
}

#[tokio::test]
async fn test_r2_a14_grpc_resolve_request_topup_rbac_and_input_validation() {
    let server = build_lazy_grpc_server();
    let req = || ResolveReconciliationItemRequest {
        item_id: Uuid::new_v4().to_string(),
        action: PbReconciliationAction::RequestTopup as i32,
        payment_id: Uuid::new_v4().to_string(),
        note: "Thiếu 50k".into(),
        idempotency_key: "idem-topup-rbac".into(),
    };

    // Unprivileged user roles & service token must be denied (reconciliation.write required).
    for role in ["buyer", "seller", "cskh", "ops"] {
        let err = server
            .resolve_reconciliation_item(with_user_auth(req(), role, "u-1", Some("shop-1")))
            .await
            .unwrap_err();
        assert_eq!(
            err.code(),
            tonic::Code::PermissionDenied,
            "role {role} must be denied"
        );
    }
    let svc_err = server
        .resolve_reconciliation_item(with_service_auth(req(), "order-service"))
        .await
        .unwrap_err();
    assert_eq!(svc_err.code(), tonic::Code::PermissionDenied);

    // Authorized accountant with empty idempotency_key fails validation before touching DB.
    let mut bad_req = req();
    bad_req.idempotency_key = "   ".into();
    let val_err = server
        .resolve_reconciliation_item(with_user_auth(bad_req, "accountant", "acc-1", None))
        .await
        .unwrap_err();
    assert_eq!(val_err.code(), tonic::Code::InvalidArgument);
}
