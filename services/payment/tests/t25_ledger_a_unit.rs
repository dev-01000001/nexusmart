use nexusmart_payment::domain::{
    compute_post_settlement_buyer_fee_clawback_split, compute_post_settlement_clawback,
    compute_post_settlement_refund_split, compute_withdrawable_seller_balance_vnd,
    validate_seller_payout_balance, ChannelAttribution, ReturnFeeBearer,
};
use nexusmart_payment::error::PaymentError;
use nexusmart_payment::ledger::{
    account_seller_available, account_seller_fee_receivable, account_seller_pending,
    build_escrow_release_tx, build_escrow_settle_tx, build_return_shipping_fee_tx,
    build_seller_payout_hold_tx, build_seller_payout_reject_tx, build_vietqr_confirm_tx,
    InMemoryLedger,
};
use uuid::Uuid;

/// L-32 (ESC-01): Post-settlement clawback for a `released` allocation must drain
/// `seller_available` first and only fall back to `seller_pending` for any remainder,
/// while `pending_release` keeps pending-first order and insufficient combined total
/// returns the same `InsufficientBalance` error.
#[test]
fn test_l32_esc01_released_allocation_clawback_drains_available_first() {
    // released: available covers full clawback -> pending untouched
    assert_eq!(
        compute_post_settlement_clawback(200_000, 200_000, 200_000, true).unwrap(),
        (0, 200_000),
        "released allocation must claw back from seller_available before seller_pending"
    );

    // released: available only partially covers -> drain available first, then pending
    assert_eq!(
        compute_post_settlement_clawback(200_000, 80_000, 150_000, true).unwrap(),
        (70_000, 80_000)
    );

    // pending_release: keeps pending-first order
    assert_eq!(
        compute_post_settlement_clawback(200_000, 200_000, 200_000, false).unwrap(),
        (200_000, 0)
    );
    assert_eq!(
        compute_post_settlement_clawback(80_000, 200_000, 150_000, false).unwrap(),
        (80_000, 70_000)
    );

    // Insufficient combined total -> identical InsufficientBalance error regardless of order
    for prefer_available_first in [false, true] {
        let err =
            compute_post_settlement_clawback(100_000, 50_000, 150_001, prefer_available_first)
                .unwrap_err();
        assert!(matches!(
            err,
            PaymentError::InsufficientBalance {
                available_vnd: 150_000,
                requested_vnd: 150_001
            }
        ));
    }
}

/// L-32 (ESC-01): `compute_post_settlement_refund_split` for a `released` allocation must
/// drain `seller_available` before `seller_pending`; `pending_release` keeps pending-first.
#[test]
fn test_l32_esc01_released_refund_split_drains_available_first() {
    let released_split = compute_post_settlement_refund_split(
        "ord-1", "shop-s", 200_000, 0, 0, 0, 0, 200_000, 200_000, 200_000, "released",
    )
    .unwrap();
    assert_eq!(released_split.seller_from_pending_vnd, 0);
    assert_eq!(released_split.seller_from_available_vnd, 200_000);
    assert_eq!(released_split.total_vnd(), 200_000);

    // released with insufficient available falls back to pending for remainder
    let released_fallback = compute_post_settlement_refund_split(
        "ord-1", "shop-s", 200_000, 0, 0, 0, 0, 200_000, 200_000, 120_000, "released",
    )
    .unwrap();
    assert_eq!(released_fallback.seller_from_available_vnd, 120_000);
    assert_eq!(released_fallback.seller_from_pending_vnd, 80_000);
    assert_eq!(released_fallback.total_vnd(), 200_000);

    // pending_release drains pending first
    let pending_split = compute_post_settlement_refund_split(
        "ord-2",
        "shop-s",
        200_000,
        0,
        0,
        0,
        0,
        200_000,
        200_000,
        200_000,
        "pending_release",
    )
    .unwrap();
    assert_eq!(pending_split.seller_from_pending_vnd, 200_000);
    assert_eq!(pending_split.seller_from_available_vnd, 0);
    assert_eq!(pending_split.total_vnd(), 200_000);

    // Insufficient total rejects with same InsufficientBalance for both statuses
    for status in ["pending_release", "released"] {
        let err = compute_post_settlement_refund_split(
            "ord-1", "shop-s", 200_000, 20_000, 30_000, 0, 0, 230_000, 100_000, 79_999, status,
        )
        .unwrap_err();
        assert!(matches!(
            err,
            PaymentError::InsufficientBalance {
                available_vnd: 179_999,
                requested_vnd: 180_000
            }
        ));
    }
}

/// L-32 (ESC-01): `compute_post_settlement_buyer_fee_clawback_split` for a `released`
/// allocation must drain `seller_available` -> `seller_pending` -> `seller_fee_receivable`.
#[test]
fn test_l32_esc01_released_buyer_fee_clawback_drains_available_first() {
    let released = compute_post_settlement_buyer_fee_clawback_split(
        "ord-1", "shop-s", 200_000, 0, 0, 0, 0, 30_000, 200_000, 200_000, "released",
    )
    .unwrap();
    assert_eq!(released.seller_from_pending_vnd, 0);
    assert_eq!(released.seller_from_available_vnd, 30_000);
    assert_eq!(released.seller_to_receivable_vnd, 0);

    // Fallback order for released: available (10k) -> pending (15k) -> receivable (5k)
    let released_fallback = compute_post_settlement_buyer_fee_clawback_split(
        "ord-1", "shop-s", 200_000, 0, 0, 0, 0, 30_000, 15_000, 10_000, "released",
    )
    .unwrap();
    assert_eq!(released_fallback.seller_from_available_vnd, 10_000);
    assert_eq!(released_fallback.seller_from_pending_vnd, 15_000);
    assert_eq!(released_fallback.seller_to_receivable_vnd, 5_000);

    // pending_release keeps pending-first order
    let pending = compute_post_settlement_buyer_fee_clawback_split(
        "ord-2",
        "shop-s",
        200_000,
        0,
        0,
        0,
        0,
        30_000,
        200_000,
        200_000,
        "pending_release",
    )
    .unwrap();
    assert_eq!(pending.seller_from_pending_vnd, 30_000);
    assert_eq!(pending.seller_from_available_vnd, 0);
    assert_eq!(pending.seller_to_receivable_vnd, 0);
}

/// L-32 (ESC-01): `build_return_shipping_fee_tx` (SELLER bearer) on a `released` order
/// must debit `seller_available` before `seller_pending`, then `seller_fee_receivable`.
#[test]
fn test_l32_esc01_released_seller_return_fee_drains_available_first() {
    let ch = ChannelAttribution::storefront("shop-s").unwrap();
    let draft_released = build_return_shipping_fee_tx(
        "ret-esc01-seller",
        "ord-1",
        "shop-s",
        35_000,
        ReturnFeeBearer::Seller,
        200_000,
        200_000,
        true,
        ch.clone(),
    )
    .unwrap();

    let debit_of = |draft: &nexusmart_payment::ledger::LedgerTransactionDraft, acct: &str| -> i64 {
        draft
            .lines
            .iter()
            .filter(|l| l.account_id == acct)
            .map(|l| l.debit_vnd)
            .sum()
    };

    assert_eq!(
        debit_of(&draft_released, &account_seller_pending("shop-s")),
        0
    );
    assert_eq!(
        debit_of(&draft_released, &account_seller_available("shop-s")),
        35_000
    );

    // Released fallback: available (10k) -> pending (15k) -> receivable (10k)
    let draft_fallback = build_return_shipping_fee_tx(
        "ret-esc01-seller-fb",
        "ord-1",
        "shop-s",
        35_000,
        ReturnFeeBearer::Seller,
        15_000,
        10_000,
        true,
        ch.clone(),
    )
    .unwrap();
    assert_eq!(
        debit_of(&draft_fallback, &account_seller_available("shop-s")),
        10_000
    );
    assert_eq!(
        debit_of(&draft_fallback, &account_seller_pending("shop-s")),
        15_000
    );
    assert_eq!(
        debit_of(&draft_fallback, &account_seller_fee_receivable("shop-s")),
        10_000
    );

    // pending_release keeps pending-first order
    let draft_pending = build_return_shipping_fee_tx(
        "ret-esc01-seller-pend",
        "ord-2",
        "shop-s",
        35_000,
        ReturnFeeBearer::Seller,
        200_000,
        200_000,
        false,
        ch,
    )
    .unwrap();
    assert_eq!(
        debit_of(&draft_pending, &account_seller_pending("shop-s")),
        35_000
    );
    assert_eq!(
        debit_of(&draft_pending, &account_seller_available("shop-s")),
        0
    );
}

/// L-31 (PAY-01): Withdrawable payout balance must net `seller_fee_receivable` against
/// `seller_available` (floored at 0) and reject amounts exceeding `available - receivable`
/// with `InsufficientBalance`.
#[test]
fn test_l31_pay01_payout_balance_nets_seller_fee_receivable() {
    // No debt -> full available withdrawable
    assert_eq!(compute_withdrawable_seller_balance_vnd(500_000, 0), 500_000);
    assert!(validate_seller_payout_balance(500_000, 0, 500_000).is_ok());

    // Audit PAY-01 numbers: available = 500k, fee_receivable = 35k -> max withdrawable = 465k
    assert_eq!(
        compute_withdrawable_seller_balance_vnd(500_000, 35_000),
        465_000
    );
    assert!(validate_seller_payout_balance(500_000, 35_000, 465_000).is_ok());

    let err_full = validate_seller_payout_balance(500_000, 35_000, 500_000).unwrap_err();
    assert!(matches!(
        err_full,
        PaymentError::InsufficientBalance {
            available_vnd: 465_000,
            requested_vnd: 500_000
        }
    ));

    let err_one_over = validate_seller_payout_balance(500_000, 35_000, 465_001).unwrap_err();
    assert!(matches!(
        err_one_over,
        PaymentError::InsufficientBalance {
            available_vnd: 465_000,
            requested_vnd: 465_001
        }
    ));

    // Debt >= available -> withdrawable floors at 0 (never negative)
    assert_eq!(compute_withdrawable_seller_balance_vnd(20_000, 35_000), 0);
    assert_eq!(compute_withdrawable_seller_balance_vnd(35_000, 35_000), 0);
    let err_zero = validate_seller_payout_balance(20_000, 35_000, 1).unwrap_err();
    assert!(matches!(
        err_zero,
        PaymentError::InsufficientBalance {
            available_vnd: 0,
            requested_vnd: 1
        }
    ));

    // Defensive: negative receivable cannot inflate withdrawable above available
    assert_eq!(
        compute_withdrawable_seller_balance_vnd(500_000, -10_000),
        500_000
    );
    assert_eq!(compute_withdrawable_seller_balance_vnd(-5_000, 0), 0);
}

/// T31: `SellerBalance.withdrawable_vnd` must equal `max(0, available_vnd - fee_receivable_vnd)`:
/// - no fee debt -> `withdrawable_vnd == available_vnd`;
/// - available 190,000 with fee debt 30,000 -> `available_vnd = 190_000`, `withdrawable_vnd = 160_000`;
/// - fee debt exceeding available -> `withdrawable_vnd = 0`.
#[test]
fn test_t31_seller_balance_withdrawable_vnd_nets_fee_receivable() {
    let mut ledger = InMemoryLedger::default();

    // Case 1 & 2: shop with available 190,000 -> no debt first, then 30,000 fee receivable debt.
    let shop = "shop-t31-unit";
    let ch = ChannelAttribution::storefront(shop).unwrap();
    let pay_id = Uuid::new_v4();
    ledger
        .post(&build_vietqr_confirm_tx(pay_id, 200_000, ch.clone()))
        .unwrap();
    ledger
        .post(
            &build_escrow_settle_tx(
                "ord-t31-1",
                shop,
                200_000,
                0,
                190_000,
                10_000,
                0,
                ch.clone(),
            )
            .unwrap(),
        )
        .unwrap();
    ledger
        .post(&build_escrow_release_tx("ord-t31-1", shop, 190_000, ch.clone()).unwrap())
        .unwrap();

    // No debt -> withdrawable_vnd == available_vnd == 190,000.
    let bal_no_debt = ledger.seller_balance(shop);
    assert_eq!(bal_no_debt.available_vnd, 190_000);
    assert_eq!(bal_no_debt.withdrawable_vnd, 190_000);

    // Hold full 190,000 for payout, record 30,000 SELLER return fee while available=0, then reject payout.
    let po_id = Uuid::new_v4();
    ledger
        .post(&build_seller_payout_hold_tx(po_id, shop, 190_000, ch.clone()).unwrap())
        .unwrap();
    ledger
        .post(
            &build_return_shipping_fee_tx(
                "ret-t31-1",
                "ord-t31-1",
                shop,
                30_000,
                ReturnFeeBearer::Seller,
                0,
                0,
                false,
                ch.clone(),
            )
            .unwrap(),
        )
        .unwrap();
    ledger
        .post(&build_seller_payout_reject_tx(po_id, shop, 190_000, ch).unwrap())
        .unwrap();

    let bal_with_debt = ledger.seller_balance(shop);
    assert_eq!(bal_with_debt.available_vnd, 190_000);
    assert_eq!(bal_with_debt.withdrawable_vnd, 160_000);

    // Case 3: fee debt (220,000) > available (190,000) -> withdrawable_vnd = 0.
    let shop_over = "shop-t31-overdebt";
    let ch_over = ChannelAttribution::storefront(shop_over).unwrap();
    let pay_over = Uuid::new_v4();
    ledger
        .post(&build_vietqr_confirm_tx(pay_over, 200_000, ch_over.clone()))
        .unwrap();
    ledger
        .post(
            &build_escrow_settle_tx(
                "ord-t31-2",
                shop_over,
                200_000,
                0,
                190_000,
                10_000,
                0,
                ch_over.clone(),
            )
            .unwrap(),
        )
        .unwrap();
    ledger
        .post(&build_escrow_release_tx("ord-t31-2", shop_over, 190_000, ch_over.clone()).unwrap())
        .unwrap();
    let po_over = Uuid::new_v4();
    ledger
        .post(&build_seller_payout_hold_tx(po_over, shop_over, 190_000, ch_over.clone()).unwrap())
        .unwrap();
    ledger
        .post(
            &build_return_shipping_fee_tx(
                "ret-t31-2",
                "ord-t31-2",
                shop_over,
                220_000,
                ReturnFeeBearer::Seller,
                0,
                0,
                false,
                ch_over.clone(),
            )
            .unwrap(),
        )
        .unwrap();
    ledger
        .post(&build_seller_payout_reject_tx(po_over, shop_over, 190_000, ch_over).unwrap())
        .unwrap();

    let bal_overdebt = ledger.seller_balance(shop_over);
    assert_eq!(bal_overdebt.available_vnd, 190_000);
    assert_eq!(bal_overdebt.withdrawable_vnd, 0);
}
