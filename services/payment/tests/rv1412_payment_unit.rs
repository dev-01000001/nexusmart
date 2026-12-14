use std::borrow::Cow;
use std::fmt;
use std::sync::atomic::{AtomicU32, Ordering};
use std::time::Duration;

use axum::http::StatusCode;
use nexusmart_payment::domain::{
    decide_cod_row_error_action, effective_large_refund_approval_amount_vnd,
    is_f11_linked_allocation_match, resolve_f11_linkage_target,
    should_require_large_refund_approval, validate_create_refund_eligibility,
    validate_seller_payout_approval_balance, CodRowErrorAction, F11AllocationLinkageMeta,
    COD_RECONCILE_DEADLOCK_MAX_RETRIES,
};
use nexusmart_payment::error::{is_pg_deadlock_sqlstate, PaymentError};
use nexusmart_payment::service::run_cod_row_with_deadlock_retry;

#[derive(Debug)]
struct MockSqlxDbError {
    code: Option<String>,
    message: String,
}

impl fmt::Display for MockSqlxDbError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.message)
    }
}

impl std::error::Error for MockSqlxDbError {}

impl sqlx::error::DatabaseError for MockSqlxDbError {
    fn message(&self) -> &str {
        &self.message
    }

    fn code(&self) -> Option<Cow<'_, str>> {
        self.code.as_deref().map(Cow::Borrowed)
    }

    fn as_error(&self) -> &(dyn std::error::Error + Send + Sync + 'static) {
        self
    }

    fn as_error_mut(&mut self) -> &mut (dyn std::error::Error + Send + Sync + 'static) {
        self
    }

    fn into_error(self: Box<Self>) -> Box<dyn std::error::Error + Send + Sync + 'static> {
        self
    }

    fn kind(&self) -> sqlx::error::ErrorKind {
        sqlx::error::ErrorKind::Other
    }
}

fn mock_pg_error(sqlstate: Option<&str>, message: &str) -> PaymentError {
    PaymentError::Database(sqlx::Error::Database(Box::new(MockSqlxDbError {
        code: sqlstate.map(str::to_string),
        message: message.to_string(),
    })))
}

/// R1-pay-01: Approving a PENDING payout must be rejected with a dedicated FailedPrecondition
/// (`PAYOUT_BLOCKED_BY_FEE_DEBT`) whenever outstanding `seller_fee_receivable` exceeds remaining
/// `seller_available`, while allowing approval when remaining available already covers the debt.
#[test]
fn test_rv1412_r1_pay_01_payout_approval_blocks_uncovered_fee_debt() {
    // 1. No debt -> approve allowed even when remaining available is 0 (full withdrawal).
    assert!(validate_seller_payout_approval_balance(0, 0).is_ok());
    assert!(validate_seller_payout_approval_balance(100_000, 0).is_ok());
    assert!(validate_seller_payout_approval_balance(0, -100).is_ok());

    // 2. Debt fully backed by remaining seller_available (L-31 re-requested net payout) -> allowed.
    assert!(validate_seller_payout_approval_balance(35_000, 35_000).is_ok());
    assert!(validate_seller_payout_approval_balance(50_000, 35_000).is_ok());

    // 3. Uncovered debt (500k held, available=0, fee_receivable=35k) -> blocked with dedicated code.
    let err = validate_seller_payout_approval_balance(0, 35_000)
        .expect_err("uncovered fee debt must block payout approval");
    assert!(
        matches!(
            err,
            PaymentError::PayoutBlockedByFeeDebt {
                available_vnd: 0,
                fee_receivable_vnd: 35_000
            }
        ),
        "unexpected error: {err:?}"
    );
    assert_eq!(err.http_status(), StatusCode::CONFLICT);
    assert_eq!(err.error_code(), "PAYOUT_BLOCKED_BY_FEE_DEBT");
    let st = err.to_tonic_status();
    assert_eq!(st.code(), tonic::Code::FailedPrecondition);
    assert!(
        st.message().starts_with("PAYOUT_BLOCKED_BY_FEE_DEBT: "),
        "expected PAYOUT_BLOCKED_BY_FEE_DEBT prefix, got: {}",
        st.message()
    );

    // 4. Partially covered debt (available=34,999 < fee_receivable=35,000) -> still blocked.
    let partial_err = validate_seller_payout_approval_balance(34_999, 35_000)
        .expect_err("partially covered fee debt must block payout approval");
    assert!(matches!(
        partial_err,
        PaymentError::PayoutBlockedByFeeDebt {
            available_vnd: 34_999,
            fee_receivable_vnd: 35_000
        }
    ));

    // 5. Negative available (defensive) with positive debt -> still blocked with available clamped to 0.
    let neg_err = validate_seller_payout_approval_balance(-5_000, 1)
        .expect_err("negative available with positive debt must block payout approval");
    assert!(matches!(
        neg_err,
        PaymentError::PayoutBlockedByFeeDebt {
            available_vnd: 0,
            fee_receivable_vnd: 1
        }
    ));
}

/// R1-pay-02: PostgreSQL deadlock (`40P01`) must be detected, retried bounded times, and never
/// swallowed into `missing_local` / `cod_row_error`.
#[tokio::test]
async fn test_rv1412_r1_pay_02_pg_deadlock_detection_and_cod_row_retry() {
    assert!(is_pg_deadlock_sqlstate(Some("40P01")));
    assert!(!is_pg_deadlock_sqlstate(Some("23505")));
    assert!(!is_pg_deadlock_sqlstate(Some("40001")));
    assert!(!is_pg_deadlock_sqlstate(None));

    let dl_err = mock_pg_error(Some("40P01"), "deadlock detected");
    let uniq_err = mock_pg_error(Some("23505"), "duplicate key value");
    let non_db_err = PaymentError::Validation("bad row".to_string());

    assert!(dl_err.is_pg_deadlock());
    assert!(!uniq_err.is_pg_deadlock());
    assert!(!non_db_err.is_pg_deadlock());

    // Error action classification: 40P01 retries up to max_retries then fails the run;
    // non-deadlock errors isolate immediately on attempt 0.
    assert_eq!(
        decide_cod_row_error_action(&dl_err, 0, COD_RECONCILE_DEADLOCK_MAX_RETRIES),
        CodRowErrorAction::RetryDeadlock
    );
    assert_eq!(
        decide_cod_row_error_action(
            &dl_err,
            COD_RECONCILE_DEADLOCK_MAX_RETRIES - 1,
            COD_RECONCILE_DEADLOCK_MAX_RETRIES
        ),
        CodRowErrorAction::RetryDeadlock
    );
    assert_eq!(
        decide_cod_row_error_action(
            &dl_err,
            COD_RECONCILE_DEADLOCK_MAX_RETRIES,
            COD_RECONCILE_DEADLOCK_MAX_RETRIES
        ),
        CodRowErrorAction::FailRunOnDeadlock
    );
    assert_eq!(
        decide_cod_row_error_action(&uniq_err, 0, COD_RECONCILE_DEADLOCK_MAX_RETRIES),
        CodRowErrorAction::IsolateRowError
    );
    assert_eq!(
        decide_cod_row_error_action(&non_db_err, 0, COD_RECONCILE_DEADLOCK_MAX_RETRIES),
        CodRowErrorAction::IsolateRowError
    );

    // Retry helper: recovers cleanly on transient 40P01.
    let attempts = AtomicU32::new(0);
    let recovered = run_cod_row_with_deadlock_retry(3, Duration::from_millis(0), || {
        let n = attempts.fetch_add(1, Ordering::SeqCst);
        async move {
            if n < 2 {
                Err(mock_pg_error(Some("40P01"), "transient deadlock"))
            } else {
                Ok("matched")
            }
        }
    })
    .await
    .expect("transient 40P01 should recover on retry");
    assert_eq!(recovered, "matched");
    assert_eq!(attempts.load(Ordering::SeqCst), 3);

    // Retry helper: persistent 40P01 retries max_retries times and propagates the 40P01 error.
    let persistent_attempts = AtomicU32::new(0);
    let persistent_err = run_cod_row_with_deadlock_retry(3, Duration::from_millis(0), || {
        persistent_attempts.fetch_add(1, Ordering::SeqCst);
        async move { Err::<(), _>(mock_pg_error(Some("40P01"), "persistent deadlock")) }
    })
    .await
    .expect_err("persistent 40P01 must propagate error");
    assert!(persistent_err.is_pg_deadlock());
    assert_eq!(persistent_attempts.load(Ordering::SeqCst), 4);

    // Retry helper: non-40P01 error fails immediately after 1 attempt without retrying.
    let non_dl_attempts = AtomicU32::new(0);
    let non_dl_err = run_cod_row_with_deadlock_retry(3, Duration::from_millis(0), || {
        non_dl_attempts.fetch_add(1, Ordering::SeqCst);
        async move { Err::<(), _>(mock_pg_error(Some("23505"), "unique violation")) }
    })
    .await
    .expect_err("non-deadlock error must fail without retrying");
    assert!(!non_dl_err.is_pg_deadlock());
    assert_eq!(non_dl_attempts.load(Ordering::SeqCst), 1);
}

/// R1-pay-03: F11 two-person approval linkage between primary order payment and address-surcharge
/// payments must use the strict T27j matching rule `(non-empty order_code, shop_id, user_id)` and
/// aggregate 24h manual refunds across linked payments for both admin and order-service calls.
#[test]
fn test_rv1412_r1_pay_03_f11_linked_payment_matching_and_rolling_sum() {
    // 1. Target allocation resolution for single-shop and multi-shop payments.
    let multi_allocs = vec![
        F11AllocationLinkageMeta {
            order_id: "ord-1".to_string(),
            shop_id: "shop-1".to_string(),
            order_code: Some("  NM-20261214-RV03  ".to_string()),
        },
        F11AllocationLinkageMeta {
            order_id: "ord-2".to_string(),
            shop_id: "shop-2".to_string(),
            order_code: Some("NM-20261214-OTHER".to_string()),
        },
    ];
    assert_eq!(
        resolve_f11_linkage_target(&multi_allocs, "ord-1", "grp-1", "grp-1"),
        Some(("ord-1", "shop-1", "NM-20261214-RV03"))
    );
    // Multi-shop payment with empty requested_order_id cannot ambiguously pick one allocation.
    assert_eq!(
        resolve_f11_linkage_target(&multi_allocs, "", "grp-1", "grp-1"),
        None
    );

    // Single-allocation surcharge payment resolves even when requested_order_id is empty.
    let single_sur = vec![F11AllocationLinkageMeta {
        order_id: "address-surcharge:ch-1".to_string(),
        shop_id: "shop-1".to_string(),
        order_code: Some("nm-20261214-rv03".to_string()),
    }];
    assert_eq!(
        resolve_f11_linkage_target(
            &single_sur,
            "",
            "address-surcharge:ch-1",
            "address-surcharge:ch-1"
        ),
        Some(("address-surcharge:ch-1", "shop-1", "nm-20261214-rv03"))
    );

    // Blank/missing order_code never participates in cross-payment linkage.
    let blank_code = vec![F11AllocationLinkageMeta {
        order_id: "ord-blank".to_string(),
        shop_id: "shop-1".to_string(),
        order_code: Some("   ".to_string()),
    }];
    assert_eq!(
        resolve_f11_linkage_target(&blank_code, "ord-blank", "grp-b", "grp-b"),
        None
    );

    // 2. T27j strict matching predicate across primary <-> surcharge <-> sibling surcharge.
    // Primary -> surcharge: match (case-insensitive trimmed order_code + same shop + same buyer).
    assert!(is_f11_linked_allocation_match(
        "ord-1",
        "shop-1",
        "NM-20261214-RV03",
        "buyer-1",
        "address-surcharge:ch-1",
        "shop-1",
        Some(" nm-20261214-rv03 "),
        "buyer-1",
    ));
    // Surcharge -> primary: match.
    assert!(is_f11_linked_allocation_match(
        "address-surcharge:ch-1",
        "shop-1",
        "NM-20261214-RV03",
        "buyer-1",
        "ord-1",
        "shop-1",
        Some("NM-20261214-RV03"),
        "buyer-1",
    ));
    // Surcharge -> sibling surcharge on same order: match.
    assert!(is_f11_linked_allocation_match(
        "address-surcharge:ch-1",
        "shop-1",
        "NM-20261214-RV03",
        "buyer-1",
        "address-surcharge:ch-2",
        "shop-1",
        Some("NM-20261214-RV03"),
        "buyer-1",
    ));
    // Primary -> different primary: MUST NOT cross-match even if order_code were duplicated.
    assert!(!is_f11_linked_allocation_match(
        "ord-1",
        "shop-1",
        "NM-20261214-RV03",
        "buyer-1",
        "ord-2",
        "shop-1",
        Some("NM-20261214-RV03"),
        "buyer-1",
    ));
    // Different buyer -> MUST NOT match.
    assert!(!is_f11_linked_allocation_match(
        "ord-1",
        "shop-1",
        "NM-20261214-RV03",
        "buyer-1",
        "address-surcharge:ch-1",
        "shop-1",
        Some("NM-20261214-RV03"),
        "buyer-2",
    ));
    // Different shop -> MUST NOT match.
    assert!(!is_f11_linked_allocation_match(
        "ord-1",
        "shop-1",
        "NM-20261214-RV03",
        "buyer-1",
        "address-surcharge:ch-1",
        "shop-2",
        Some("NM-20261214-RV03"),
        "buyer-1",
    ));
    // Different order_code or blank order_code -> MUST NOT match.
    assert!(!is_f11_linked_allocation_match(
        "ord-1",
        "shop-1",
        "NM-20261214-RV03",
        "buyer-1",
        "address-surcharge:ch-1",
        "shop-1",
        Some("NM-20261214-DIFF"),
        "buyer-1",
    ));
    assert!(!is_f11_linked_allocation_match(
        "ord-1",
        "shop-1",
        "NM-20261214-RV03",
        "buyer-1",
        "address-surcharge:ch-1",
        "shop-1",
        Some("   "),
        "buyer-1",
    ));

    // 3. Rolling 24h sum across P1 (900k) + P2 (200k) triggers F11 for both admin and order-service.
    let admin_eff = effective_large_refund_approval_amount_vnd(200_000, None, false).unwrap();
    assert!(should_require_large_refund_approval(
        admin_eff, 900_000, 1_000_000
    ));
    let order_eff =
        effective_large_refund_approval_amount_vnd(200_000, Some(200_000), true).unwrap();
    assert!(should_require_large_refund_approval(
        order_eff, 900_000, 1_000_000
    ));
}

/// R1-pay-05: `DecideRefundApproval` (staff checker, `created_by_service = false`) must use
/// `validate_create_refund_eligibility` so an already-refunded allocation returns
/// `FailedPrecondition("REFUND_EXCEEDS_PAID: ...")` consistent with L-39.
#[test]
fn test_rv1412_r1_pay_05_decide_refund_approval_eligibility_matches_l39() {
    for method in ["VIETQR", "ZALOPAY", "COD"] {
        let err = validate_create_refund_eligibility(
            method,
            "refunded",
            1_200_000,
            Some("refunded"),
            1_200_000,
            false,
        )
        .expect_err("already fully refunded allocation must fail");
        assert!(
            matches!(
                err,
                PaymentError::RefundExceedsPaid {
                    remaining_vnd: 0,
                    requested_vnd: 1_200_000
                }
            ),
            "method={method}: expected RefundExceedsPaid, got {err:?}"
        );
        assert_eq!(err.error_code(), "REFUND_EXCEEDS_PAID");
        let st = err.to_tonic_status();
        assert_eq!(st.code(), tonic::Code::FailedPrecondition);
        assert!(
            st.message().starts_with("REFUND_EXCEEDS_PAID: "),
            "method={method}: expected REFUND_EXCEEDS_PAID prefix, got {}",
            st.message()
        );
    }

    // Non-refunded invalid states must keep returning Conflict (AlreadyExists).
    let uncollected_cod = validate_create_refund_eligibility(
        "COD",
        "pending",
        500_000,
        Some("awaiting_collection"),
        100_000,
        false,
    )
    .expect_err("uncollected COD must fail");
    assert_eq!(
        uncollected_cod.to_tonic_status().code(),
        tonic::Code::AlreadyExists
    );
}
