use std::collections::{HashMap, HashSet};

use serde::{Deserialize, Serialize};
use sqlx::{PgPool, Postgres, Row, Transaction};
use uuid::Uuid;

use crate::domain::{
    compute_withdrawable_seller_balance_vnd, ChannelAttribution, ReturnFeeBearer, SalesChannel,
};
use crate::error::{PaymentError, Result};

// Canonical system ledger account codes
pub const ACCOUNT_GATEWAY_CLEARING: &str = "gateway_clearing";
pub const ACCOUNT_COD_RECEIVABLE: &str = "cod_receivable";
pub const ACCOUNT_ESCROW_LIABILITY: &str = "escrow_liability";
pub const ACCOUNT_PLATFORM_FEE_REVENUE: &str = "platform_fee_revenue";
pub const ACCOUNT_PLATFORM_PROMO_EXPENSE: &str = "platform_promo_expense";
pub const ACCOUNT_SHIPPING_FEE_PAYABLE: &str = "shipping_fee_payable";
pub const ACCOUNT_REFUND_PAYABLE: &str = "refund_payable";

pub fn account_seller_pending(shop_id: &str) -> String {
    format!("seller_pending:{shop_id}")
}

pub fn account_seller_available(shop_id: &str) -> String {
    format!("seller_available:{shop_id}")
}

pub fn account_seller_payout_hold(shop_id: &str) -> String {
    format!("seller_payout_hold:{shop_id}")
}

/// Asset account tracking unpaid seller-borne return shipping fees (or post-settlement return
/// shipping fee clawbacks) when `seller_pending` + `seller_available` are insufficient, so
/// `seller_pending` and `seller_available` never go negative (UC-SHIP08).
/// Automatically offset from `seller_net_vnd` during subsequent `escrow_settle` postings.
pub fn account_seller_fee_receivable(shop_id: &str) -> String {
    format!("seller_fee_receivable:{shop_id}")
}

/// Asset account for money buyers transferred straight to the shop's own bank account
/// (`PROVIDER_SHOP_DIRECT`). Takes the place of `gateway_clearing`, which such payments never touch.
/// Its balance is the direct payments still open (in escrow or owed as refunds); 0 once all settled.
pub fn account_seller_direct(shop_id: &str) -> String {
    format!("seller_direct:{shop_id}")
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "UPPERCASE")]
pub enum AccountType {
    Asset,
    Liability,
    Revenue,
    Expense,
    Equity,
}

impl AccountType {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Asset => "ASSET",
            Self::Liability => "LIABILITY",
            Self::Revenue => "REVENUE",
            Self::Expense => "EXPENSE",
            Self::Equity => "EQUITY",
        }
    }

    pub fn parse(raw: &str) -> Self {
        match raw.trim().to_ascii_uppercase().as_str() {
            "ASSET" => Self::Asset,
            "REVENUE" => Self::Revenue,
            "EXPENSE" => Self::Expense,
            "EQUITY" => Self::Equity,
            _ => Self::Liability,
        }
    }

    /// Computes normal balance sign:
    /// - ASSET / EXPENSE are debit-normal: `debits - credits`
    /// - LIABILITY / REVENUE / EQUITY are credit-normal: `credits - debits`
    pub fn signed_balance(self, total_debits: i64, total_credits: i64) -> i64 {
        match self {
            Self::Asset | Self::Expense => total_debits - total_credits,
            Self::Liability | Self::Revenue | Self::Equity => total_credits - total_debits,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LedgerLine {
    pub account_id: String,
    pub account_type: AccountType,
    pub shop_id: Option<String>,
    pub debit_vnd: i64,
    pub credit_vnd: i64,
}

impl LedgerLine {
    pub fn debit(
        account_id: impl Into<String>,
        account_type: AccountType,
        shop_id: Option<String>,
        amount_vnd: i64,
    ) -> Self {
        Self {
            account_id: account_id.into(),
            account_type,
            shop_id,
            debit_vnd: amount_vnd,
            credit_vnd: 0,
        }
    }

    pub fn credit(
        account_id: impl Into<String>,
        account_type: AccountType,
        shop_id: Option<String>,
        amount_vnd: i64,
    ) -> Self {
        Self {
            account_id: account_id.into(),
            account_type,
            shop_id,
            debit_vnd: 0,
            credit_vnd: amount_vnd,
        }
    }
}

#[derive(Debug, Clone)]
pub struct LedgerTransactionDraft {
    pub idempotency_key: String,
    pub reference_type: String,
    pub reference_id: String,
    pub description: String,
    pub channel: ChannelAttribution,
    pub lines: Vec<LedgerLine>,
}

impl LedgerTransactionDraft {
    /// Books the bank side of a confirm or refund-settle draft on the shop's own account instead
    /// of `gateway_clearing`, for payments the buyer transferred straight to the shop.
    pub fn via_shop_account(mut self, shop_id: &str) -> Self {
        for line in &mut self.lines {
            if line.account_id == ACCOUNT_GATEWAY_CLEARING {
                line.account_id = account_seller_direct(shop_id);
                line.shop_id = Some(shop_id.to_string());
            }
        }
        self
    }

    /// Strict Rust-side double-entry validation BEFORE hitting PostgreSQL.
    /// Guarantees:
    /// 1. Non-empty idempotency key & valid channel attribution
    /// 2. At least 2 entries
    /// 3. Every entry is strictly positive on exactly one side (debit OR credit, never both/zero/negative)
    /// 4. sum(debit_vnd) == sum(credit_vnd) > 0 with overflow protection
    pub fn validate(&self) -> Result<()> {
        if self.idempotency_key.trim().is_empty() {
            return Err(PaymentError::LedgerInvariant(
                "idempotency_key must not be empty".to_string(),
            ));
        }
        self.channel.validate().map_err(|e| {
            PaymentError::LedgerInvariant(format!("invalid channel attribution: {e}"))
        })?;
        if self.lines.len() < 2 {
            return Err(PaymentError::LedgerInvariant(format!(
                "ledger transaction must have at least 2 lines, got {}",
                self.lines.len()
            )));
        }

        let mut total_debit: i64 = 0;
        let mut total_credit: i64 = 0;

        for (idx, line) in self.lines.iter().enumerate() {
            if line.account_id.trim().is_empty() {
                return Err(PaymentError::LedgerInvariant(format!(
                    "line {idx} has empty account_id"
                )));
            }
            let valid_debit = line.debit_vnd > 0 && line.credit_vnd == 0;
            let valid_credit = line.credit_vnd > 0 && line.debit_vnd == 0;
            if !valid_debit && !valid_credit {
                return Err(PaymentError::LedgerInvariant(format!(
                    "line {idx} ({}) must have strictly positive debit OR credit (got debit={}, credit={})",
                    line.account_id, line.debit_vnd, line.credit_vnd
                )));
            }
            total_debit = total_debit
                .checked_add(line.debit_vnd)
                .ok_or_else(|| PaymentError::LedgerInvariant("debit sum overflow".to_string()))?;
            total_credit = total_credit
                .checked_add(line.credit_vnd)
                .ok_or_else(|| PaymentError::LedgerInvariant("credit sum overflow".to_string()))?;
        }

        if total_debit <= 0 || total_debit != total_credit {
            return Err(PaymentError::LedgerInvariant(format!(
                "unbalanced ledger transaction '{}': sum(debit)={} != sum(credit)={}",
                self.idempotency_key, total_debit, total_credit
            )));
        }

        Ok(())
    }
}

// =============================================================================
// Domain Journal Entry Builders
// =============================================================================

/// VietQR confirmed: Debit gateway_clearing, Credit escrow_liability
pub fn build_vietqr_confirm_tx(
    payment_id: Uuid,
    amount_vnd: i64,
    channel: ChannelAttribution,
) -> LedgerTransactionDraft {
    LedgerTransactionDraft {
        idempotency_key: format!("vietqr-confirm:{payment_id}"),
        reference_type: "payment_vietqr".to_string(),
        reference_id: payment_id.to_string(),
        description: format!("VietQR payment confirmed for payment {payment_id}"),
        channel,
        lines: vec![
            LedgerLine::debit(
                ACCOUNT_GATEWAY_CLEARING,
                AccountType::Asset,
                None,
                amount_vnd,
            ),
            LedgerLine::credit(
                ACCOUNT_ESCROW_LIABILITY,
                AccountType::Liability,
                None,
                amount_vnd,
            ),
        ],
    }
}

/// ZaloPay confirmed: Debit gateway_clearing, Credit escrow_liability
pub fn build_zalopay_confirm_tx(
    payment_id: Uuid,
    amount_vnd: i64,
    channel: ChannelAttribution,
) -> LedgerTransactionDraft {
    LedgerTransactionDraft {
        idempotency_key: format!("zalopay-confirm:{payment_id}"),
        reference_type: "payment_zalopay".to_string(),
        reference_id: payment_id.to_string(),
        description: format!("ZaloPay payment confirmed for payment {payment_id}"),
        channel,
        lines: vec![
            LedgerLine::debit(
                ACCOUNT_GATEWAY_CLEARING,
                AccountType::Asset,
                None,
                amount_vnd,
            ),
            LedgerLine::credit(
                ACCOUNT_ESCROW_LIABILITY,
                AccountType::Liability,
                None,
                amount_vnd,
            ),
        ],
    }
}

/// COD collected upon sub-order delivery (`order.delivered`) or completion:
/// Debit cod_receivable, Credit escrow_liability.
/// Scoped per `(payment_id, order_id, shop_id)` when `shop_id` is present so multi-shop
/// COD allocations sharing a single `order_id` never collide on `idempotency_key` (review2-P P2-7).
pub fn build_cod_collect_tx(
    payment_id: Uuid,
    order_id: &str,
    shop_id: Option<&str>,
    amount_vnd: i64,
    channel: ChannelAttribution,
) -> LedgerTransactionDraft {
    let idempotency_key = match shop_id.map(str::trim).filter(|s| !s.is_empty()) {
        Some(shop) => format!("cod-collect:{payment_id}:{order_id}:{shop}"),
        None => format!("cod-collect:{payment_id}:{order_id}"),
    };
    LedgerTransactionDraft {
        idempotency_key,
        reference_type: "payment_cod".to_string(),
        reference_id: payment_id.to_string(),
        description: format!(
            "COD collected on delivery for order {order_id} (payment {payment_id})"
        ),
        channel,
        lines: vec![
            LedgerLine::debit(ACCOUNT_COD_RECEIVABLE, AccountType::Asset, None, amount_vnd),
            LedgerLine::credit(
                ACCOUNT_ESCROW_LIABILITY,
                AccountType::Liability,
                None,
                amount_vnd,
            ),
        ],
    }
}

/// COD cash reconciled from shipping carrier (E20):
/// Debit gateway_clearing, Credit cod_receivable.
/// Scoped per `(payment_id, order_id, shop_id)` so multi-shop COD orders never collide on
/// `idempotency_key` and re-importing a CSV file posts zero duplicate ledger entries.
pub fn build_cod_reconcile_tx(
    payment_id: Uuid,
    order_id: &str,
    shop_id: &str,
    amount_vnd: i64,
    channel: ChannelAttribution,
) -> LedgerTransactionDraft {
    let oid = order_id.trim();
    let sid = shop_id.trim();
    LedgerTransactionDraft {
        idempotency_key: format!("cod-reconcile:{payment_id}:{oid}:{sid}"),
        reference_type: "cod_reconcile".to_string(),
        reference_id: payment_id.to_string(),
        description: format!(
            "COD reconciled from carrier for order {oid} shop {sid} (payment {payment_id})"
        ),
        channel,
        lines: vec![
            LedgerLine::debit(
                ACCOUNT_GATEWAY_CLEARING,
                AccountType::Asset,
                None,
                amount_vnd,
            ),
            LedgerLine::credit(ACCOUNT_COD_RECEIVABLE, AccountType::Asset, None, amount_vnd),
        ],
    }
}

/// Refund on a succeeded payment (UC-PAY04):
/// Reverses escrow liability into refund_payable under the original payment/allocation channel.
pub fn build_refund_tx(
    refund_id: Uuid,
    payment_id: Uuid,
    amount_vnd: i64,
    reason: &str,
    channel: ChannelAttribution,
) -> LedgerTransactionDraft {
    LedgerTransactionDraft {
        idempotency_key: format!("refund-accrual:{refund_id}"),
        reference_type: "refund".to_string(),
        reference_id: refund_id.to_string(),
        description: format!("Refund {refund_id} for payment {payment_id}: {reason}"),
        channel,
        lines: vec![
            LedgerLine::debit(
                ACCOUNT_ESCROW_LIABILITY,
                AccountType::Liability,
                None,
                amount_vnd,
            ),
            LedgerLine::credit(
                ACCOUNT_REFUND_PAYABLE,
                AccountType::Liability,
                None,
                amount_vnd,
            ),
        ],
    }
}

/// Refund disbursement settled out via gateway/bank:
/// Debit refund_payable, Credit gateway_clearing.
pub fn build_refund_settle_tx(
    refund_id: Uuid,
    amount_vnd: i64,
    channel: ChannelAttribution,
) -> LedgerTransactionDraft {
    LedgerTransactionDraft {
        idempotency_key: format!("refund-settle:{refund_id}"),
        reference_type: "refund_settle".to_string(),
        reference_id: refund_id.to_string(),
        description: format!("Refund {refund_id} disbursed to buyer"),
        channel,
        lines: vec![
            LedgerLine::debit(
                ACCOUNT_REFUND_PAYABLE,
                AccountType::Liability,
                None,
                amount_vnd,
            ),
            LedgerLine::credit(
                ACCOUNT_GATEWAY_CLEARING,
                AccountType::Asset,
                None,
                amount_vnd,
            ),
        ],
    }
}

/// Late/duplicate webhook received for an expired/cancelled/superseded payment (UC-PAY01 / UC-B25):
/// Money arrived in gateway_clearing and is immediately owed back to buyer in refund_payable.
pub fn build_late_payment_refund_tx(
    provider_tx_id: &str,
    amount_vnd: i64,
    channel: ChannelAttribution,
) -> LedgerTransactionDraft {
    build_gateway_clearing_refund_tx(
        format!("late-webhook-refund:{provider_tx_id}"),
        "late_payment_refund",
        provider_tx_id,
        format!("Late/superseded webhook {provider_tx_id} booked to refund_payable"),
        amount_vnd,
        channel,
    )
}

/// Reconciliation overpayment excess or manual mismatched-transfer refund (UC-A14 / PAY-B9):
/// Debit gateway_clearing, Credit refund_payable (never touches escrow_liability).
pub fn build_reconciliation_refund_tx(
    idempotency_key: &str,
    reference_id: &str,
    amount_vnd: i64,
    description: &str,
    channel: ChannelAttribution,
) -> LedgerTransactionDraft {
    build_gateway_clearing_refund_tx(
        idempotency_key.to_string(),
        "reconciliation_refund",
        reference_id,
        description.to_string(),
        amount_vnd,
        channel,
    )
}

fn build_gateway_clearing_refund_tx(
    idempotency_key: String,
    reference_type: &str,
    reference_id: &str,
    description: String,
    amount_vnd: i64,
    channel: ChannelAttribution,
) -> LedgerTransactionDraft {
    LedgerTransactionDraft {
        idempotency_key,
        reference_type: reference_type.to_string(),
        reference_id: reference_id.to_string(),
        description,
        channel,
        lines: vec![
            LedgerLine::debit(
                ACCOUNT_GATEWAY_CLEARING,
                AccountType::Asset,
                None,
                amount_vnd,
            ),
            LedgerLine::credit(
                ACCOUNT_REFUND_PAYABLE,
                AccountType::Liability,
                None,
                amount_vnd,
            ),
        ],
    }
}

/// Post-settlement refund (R4 / PAY-B2 / H-08):
/// Mirrors `build_escrow_settle_tx` in reverse:
/// - Debits `seller_pending:<shop_id>` / `seller_available:<shop_id>` up to remaining seller net (`R - C`)
/// - Debits `platform_fee_revenue` up to remaining `C`
/// - Debits `shipping_fee_payable` up to remaining `Ship`
/// - Credits `refund_payable` for the exact sum (`SUM(debit) == SUM(credit) == refund.amount_vnd`)
///
/// Never touches `escrow_liability`.
#[allow(clippy::too_many_arguments)]
pub fn build_post_settlement_refund_tx(
    refund_id: Uuid,
    payment_id: Uuid,
    shop_id: &str,
    from_pending_vnd: i64,
    from_available_vnd: i64,
    commission_reversal_vnd: i64,
    shipping_reversal_vnd: i64,
    reason: &str,
    channel: ChannelAttribution,
) -> Result<LedgerTransactionDraft> {
    if from_pending_vnd < 0
        || from_available_vnd < 0
        || commission_reversal_vnd < 0
        || shipping_reversal_vnd < 0
    {
        return Err(PaymentError::LedgerInvariant(
            "post-settlement refund reversal amounts must be non-negative".to_string(),
        ));
    }
    let total = from_pending_vnd
        .checked_add(from_available_vnd)
        .and_then(|v| v.checked_add(commission_reversal_vnd))
        .and_then(|v| v.checked_add(shipping_reversal_vnd))
        .ok_or_else(|| {
            PaymentError::LedgerInvariant("post-settlement refund overflow".to_string())
        })?;

    let mut lines = Vec::with_capacity(5);
    if from_pending_vnd > 0 {
        lines.push(LedgerLine::debit(
            account_seller_pending(shop_id),
            AccountType::Liability,
            Some(shop_id.to_string()),
            from_pending_vnd,
        ));
    }
    if from_available_vnd > 0 {
        lines.push(LedgerLine::debit(
            account_seller_available(shop_id),
            AccountType::Liability,
            Some(shop_id.to_string()),
            from_available_vnd,
        ));
    }
    if commission_reversal_vnd > 0 {
        lines.push(LedgerLine::debit(
            ACCOUNT_PLATFORM_FEE_REVENUE,
            AccountType::Revenue,
            None,
            commission_reversal_vnd,
        ));
    }
    if shipping_reversal_vnd > 0 {
        lines.push(LedgerLine::debit(
            ACCOUNT_SHIPPING_FEE_PAYABLE,
            AccountType::Liability,
            None,
            shipping_reversal_vnd,
        ));
    }
    lines.push(LedgerLine::credit(
        ACCOUNT_REFUND_PAYABLE,
        AccountType::Liability,
        None,
        total,
    ));

    let draft = LedgerTransactionDraft {
        idempotency_key: format!("refund-accrual:{refund_id}"),
        reference_type: "refund".to_string(),
        reference_id: refund_id.to_string(),
        description: format!(
            "Post-settlement refund {refund_id} for payment {payment_id} shop {shop_id}: {reason}"
        ),
        channel,
        lines,
    };
    draft.validate()?;
    Ok(draft)
}

/// Order completed -> Debit escrow_liability (P - refunded) + Debit platform_promo_expense (D),
/// Credit seller_pending:<shop_id>, platform_fee_revenue, shipping_fee_payable.
#[allow(clippy::too_many_arguments)]
pub fn build_escrow_settle_tx(
    order_id: &str,
    shop_id: &str,
    escrow_debit_vnd: i64,
    platform_promo_debit_vnd: i64,
    seller_net_vnd: i64,
    commission_vnd: i64,
    shipping_fee_vnd: i64,
    channel: ChannelAttribution,
) -> Result<LedgerTransactionDraft> {
    build_escrow_settle_tx_with_fee_offset(
        order_id,
        shop_id,
        escrow_debit_vnd,
        platform_promo_debit_vnd,
        seller_net_vnd,
        0,
        commission_vnd,
        shipping_fee_vnd,
        channel,
    )
}

/// Order completed with optional seller return-shipping-fee debt offset (UC-SHIP08):
/// Debits `escrow_liability` + `platform_promo_expense`, credits `seller_fee_receivable:<shop_id>`
/// by `fee_offset_vnd` (`0 <= fee_offset_vnd <= seller_net_vnd`) to repay prior unpaid seller
/// return shipping fees, and credits `seller_pending:<shop_id>` with the remaining
/// `seller_net_vnd - fee_offset_vnd`, plus `platform_fee_revenue` and `shipping_fee_payable`.
#[allow(clippy::too_many_arguments)]
pub fn build_escrow_settle_tx_with_fee_offset(
    order_id: &str,
    shop_id: &str,
    escrow_debit_vnd: i64,
    platform_promo_debit_vnd: i64,
    seller_net_vnd: i64,
    fee_offset_vnd: i64,
    commission_vnd: i64,
    shipping_fee_vnd: i64,
    channel: ChannelAttribution,
) -> Result<LedgerTransactionDraft> {
    if escrow_debit_vnd < 0
        || platform_promo_debit_vnd < 0
        || seller_net_vnd < 0
        || fee_offset_vnd < 0
        || fee_offset_vnd > seller_net_vnd
        || commission_vnd < 0
        || shipping_fee_vnd < 0
    {
        return Err(PaymentError::LedgerInvariant(
            "escrow settle amounts must be non-negative and fee_offset_vnd <= seller_net_vnd"
                .to_string(),
        ));
    }

    let seller_pending_credit_vnd = seller_net_vnd - fee_offset_vnd;
    let mut lines = Vec::with_capacity(6);
    if escrow_debit_vnd > 0 {
        lines.push(LedgerLine::debit(
            ACCOUNT_ESCROW_LIABILITY,
            AccountType::Liability,
            None,
            escrow_debit_vnd,
        ));
    }
    if platform_promo_debit_vnd > 0 {
        lines.push(LedgerLine::debit(
            ACCOUNT_PLATFORM_PROMO_EXPENSE,
            AccountType::Expense,
            None,
            platform_promo_debit_vnd,
        ));
    }

    if seller_pending_credit_vnd > 0 {
        lines.push(LedgerLine::credit(
            account_seller_pending(shop_id),
            AccountType::Liability,
            Some(shop_id.to_string()),
            seller_pending_credit_vnd,
        ));
    }
    if fee_offset_vnd > 0 {
        lines.push(LedgerLine::credit(
            account_seller_fee_receivable(shop_id),
            AccountType::Asset,
            Some(shop_id.to_string()),
            fee_offset_vnd,
        ));
    }
    if commission_vnd > 0 {
        lines.push(LedgerLine::credit(
            ACCOUNT_PLATFORM_FEE_REVENUE,
            AccountType::Revenue,
            None,
            commission_vnd,
        ));
    }
    if shipping_fee_vnd > 0 {
        lines.push(LedgerLine::credit(
            ACCOUNT_SHIPPING_FEE_PAYABLE,
            AccountType::Liability,
            None,
            shipping_fee_vnd,
        ));
    }

    let draft = LedgerTransactionDraft {
        idempotency_key: format!("escrow-settle:{order_id}:{shop_id}"),
        reference_type: "escrow_settle".to_string(),
        reference_id: order_id.to_string(),
        description: format!("Settle completed order {order_id} escrow for shop {shop_id}"),
        channel,
        lines,
    };
    draft.validate()?;
    Ok(draft)
}

/// Escrow release (UC-PAY05): move seller_pending:<shop_id> -> seller_available:<shop_id>.
pub fn build_escrow_release_tx(
    order_id: &str,
    shop_id: &str,
    seller_net_vnd: i64,
    channel: ChannelAttribution,
) -> Result<LedgerTransactionDraft> {
    let draft = LedgerTransactionDraft {
        idempotency_key: format!("escrow-release:{order_id}:{shop_id}"),
        reference_type: "escrow_release".to_string(),
        reference_id: order_id.to_string(),
        description: format!(
            "Release escrow to available balance for order {order_id} shop {shop_id}"
        ),
        channel,
        lines: vec![
            LedgerLine::debit(
                account_seller_pending(shop_id),
                AccountType::Liability,
                Some(shop_id.to_string()),
                seller_net_vnd,
            ),
            LedgerLine::credit(
                account_seller_available(shop_id),
                AccountType::Liability,
                Some(shop_id.to_string()),
                seller_net_vnd,
            ),
        ],
    };
    draft.validate()?;
    Ok(draft)
}

/// Posted right after `escrow_settle` of a direct-to-shop order: the shop already holds the buyer's
/// `escrow_debit_vnd`, so its `seller_net_vnd` is not payable again. The excess (commission +
/// shipping - platform discount) becomes shop debt; a shortfall (platform discount larger than the
/// fees) is owed to the shop and becomes available.
pub fn build_direct_settle_tx(
    order_id: &str,
    shop_id: &str,
    escrow_debit_vnd: i64,
    seller_net_vnd: i64,
    channel: ChannelAttribution,
) -> Result<LedgerTransactionDraft> {
    let shop = Some(shop_id.to_string());
    let mut lines = Vec::with_capacity(3);
    if seller_net_vnd > 0 {
        lines.push(LedgerLine::debit(
            account_seller_pending(shop_id),
            AccountType::Liability,
            shop.clone(),
            seller_net_vnd,
        ));
    }
    if escrow_debit_vnd > seller_net_vnd {
        lines.push(LedgerLine::debit(
            account_seller_fee_receivable(shop_id),
            AccountType::Asset,
            shop.clone(),
            escrow_debit_vnd - seller_net_vnd,
        ));
    }
    if escrow_debit_vnd > 0 {
        lines.push(LedgerLine::credit(
            account_seller_direct(shop_id),
            AccountType::Asset,
            shop.clone(),
            escrow_debit_vnd,
        ));
    }
    if seller_net_vnd > escrow_debit_vnd {
        lines.push(LedgerLine::credit(
            account_seller_available(shop_id),
            AccountType::Liability,
            shop,
            seller_net_vnd - escrow_debit_vnd,
        ));
    }
    let draft = LedgerTransactionDraft {
        idempotency_key: format!("direct-settle:{order_id}:{shop_id}"),
        reference_type: "direct_settle".to_string(),
        reference_id: order_id.to_string(),
        description: format!("Order {order_id} was paid straight to shop {shop_id}"),
        channel,
        lines,
    };
    draft.validate()?;
    Ok(draft)
}

/// Posted right before the post-settlement refund accrual of a direct-to-shop order. The shop pays
/// `amount_vnd` out of its own account, so the clawback of its share is offset, and the reversed
/// platform fees reduce its debt (any excess over `shop_debt_vnd` becomes available).
pub fn build_direct_refund_tx(
    refund_id: Uuid,
    shop_id: &str,
    amount_vnd: i64,
    fee_reversal_vnd: i64,
    shop_debt_vnd: i64,
    channel: ChannelAttribution,
) -> Result<LedgerTransactionDraft> {
    let shop = Some(shop_id.to_string());
    let debt_cut_vnd = fee_reversal_vnd.min(shop_debt_vnd.max(0));
    let mut lines = vec![LedgerLine::debit(
        account_seller_direct(shop_id),
        AccountType::Asset,
        shop.clone(),
        amount_vnd,
    )];
    if debt_cut_vnd > 0 {
        lines.push(LedgerLine::credit(
            account_seller_fee_receivable(shop_id),
            AccountType::Asset,
            shop.clone(),
            debt_cut_vnd,
        ));
    }
    if amount_vnd > debt_cut_vnd {
        lines.push(LedgerLine::credit(
            account_seller_available(shop_id),
            AccountType::Liability,
            shop,
            amount_vnd - debt_cut_vnd,
        ));
    }
    let draft = LedgerTransactionDraft {
        idempotency_key: format!("direct-refund:{refund_id}"),
        reference_type: "direct_refund".to_string(),
        reference_id: refund_id.to_string(),
        description: format!("Refund {refund_id} is paid by shop {shop_id} itself"),
        channel,
        lines,
    };
    draft.validate()?;
    Ok(draft)
}

/// Buyer-borne return shipping fee withheld from a direct-to-shop order still in escrow: the shop
/// keeps the withheld money and owes the fee to the platform.
pub fn build_direct_return_fee_tx(
    return_id: &str,
    allocation_id: Uuid,
    shop_id: &str,
    fee_vnd: i64,
    channel: ChannelAttribution,
) -> Result<LedgerTransactionDraft> {
    let shop = Some(shop_id.to_string());
    let draft = LedgerTransactionDraft {
        idempotency_key: format!("direct-return-fee:{return_id}:{allocation_id}"),
        reference_type: "direct_return_fee".to_string(),
        reference_id: return_id.to_string(),
        description: format!("Return {return_id} shipping fee withheld by shop {shop_id}"),
        channel,
        lines: vec![
            LedgerLine::debit(
                account_seller_fee_receivable(shop_id),
                AccountType::Asset,
                shop.clone(),
                fee_vnd,
            ),
            LedgerLine::credit(
                account_seller_direct(shop_id),
                AccountType::Asset,
                shop,
                fee_vnd,
            ),
        ],
    };
    draft.validate()?;
    Ok(draft)
}

/// Seller payout request hold (UC-PAY05): Debit seller_available:<shop_id>, Credit seller_payout_hold:<shop_id>.
pub fn build_seller_payout_hold_tx(
    payout_id: Uuid,
    shop_id: &str,
    amount_vnd: i64,
    channel: ChannelAttribution,
) -> Result<LedgerTransactionDraft> {
    let draft = LedgerTransactionDraft {
        idempotency_key: format!("seller-payout-hold:{payout_id}"),
        reference_type: "payout_hold".to_string(),
        reference_id: payout_id.to_string(),
        description: format!("Hold payout {payout_id} for shop {shop_id}"),
        channel,
        lines: vec![
            LedgerLine::debit(
                account_seller_available(shop_id),
                AccountType::Liability,
                Some(shop_id.to_string()),
                amount_vnd,
            ),
            LedgerLine::credit(
                account_seller_payout_hold(shop_id),
                AccountType::Liability,
                Some(shop_id.to_string()),
                amount_vnd,
            ),
        ],
    };
    draft.validate()?;
    Ok(draft)
}

/// Seller payout approved/disbursed (UC-PAY05): Debit seller_payout_hold:<shop_id>, Credit gateway_clearing.
pub fn build_seller_payout_approve_tx(
    payout_id: Uuid,
    shop_id: &str,
    amount_vnd: i64,
    channel: ChannelAttribution,
) -> Result<LedgerTransactionDraft> {
    let draft = LedgerTransactionDraft {
        idempotency_key: format!("seller-payout-approve:{payout_id}"),
        reference_type: "payout".to_string(),
        reference_id: payout_id.to_string(),
        description: format!("Approve payout {payout_id} to shop {shop_id}"),
        channel,
        lines: vec![
            LedgerLine::debit(
                account_seller_payout_hold(shop_id),
                AccountType::Liability,
                Some(shop_id.to_string()),
                amount_vnd,
            ),
            LedgerLine::credit(
                ACCOUNT_GATEWAY_CLEARING,
                AccountType::Asset,
                None,
                amount_vnd,
            ),
        ],
    };
    draft.validate()?;
    Ok(draft)
}

/// Seller payout rejected (UC-PAY05): Debit seller_payout_hold:<shop_id>, Credit seller_available:<shop_id>.
pub fn build_seller_payout_reject_tx(
    payout_id: Uuid,
    shop_id: &str,
    amount_vnd: i64,
    channel: ChannelAttribution,
) -> Result<LedgerTransactionDraft> {
    let draft = LedgerTransactionDraft {
        idempotency_key: format!("seller-payout-reject:{payout_id}"),
        reference_type: "payout_reject".to_string(),
        reference_id: payout_id.to_string(),
        description: format!("Reject payout {payout_id} and release hold for shop {shop_id}"),
        channel,
        lines: vec![
            LedgerLine::debit(
                account_seller_payout_hold(shop_id),
                AccountType::Liability,
                Some(shop_id.to_string()),
                amount_vnd,
            ),
            LedgerLine::credit(
                account_seller_available(shop_id),
                AccountType::Liability,
                Some(shop_id.to_string()),
                amount_vnd,
            ),
        ],
    };
    draft.validate()?;
    Ok(draft)
}

/// Canonical ledger description for return shipping fee postings (UC-SHIP08).
pub fn return_shipping_fee_tx_description(
    return_id: &str,
    order_id: &str,
    bearer: ReturnFeeBearer,
) -> String {
    format!(
        "Return shipping fee ({}) for return {} order {}",
        bearer.as_str(),
        return_id.trim(),
        order_id.trim()
    )
}

/// Return shipping fee ledger posting (UC-SHIP08):
/// - `SELLER`: Debit `seller_pending:<shop_id>` (up to positive pending balance) and
///   `seller_available:<shop_id>` (remainder, creating wallet debt if needed) /
///   Credit `shipping_fee_payable`.
/// - `SELLER`: Debit `seller_available:<shop_id>` first when `prefer_available_first` is `true`
///   (order allocation was already `released`), then `seller_pending:<shop_id>`, then
///   `seller_fee_receivable:<shop_id>` (`ASSET`, automatically offset from future order settlements)
///   for any shortfall so neither `seller_pending` nor `seller_available` ever goes negative
///   (when `prefer_available_first` is `false`, drains `seller_pending` first, then
///   `seller_available`, then `seller_fee_receivable`) / Credit `shipping_fee_payable`.
/// - `BUYER`: Debit `escrow_liability` (NEVER `refund_payable`: buyer refund is already net of
///   the return shipping fee, so the withheld fee remains in `escrow_liability`) /
///   Credit `shipping_fee_payable`.
/// - `PLATFORM`: Debit `platform_promo_expense` / Credit `shipping_fee_payable`.
#[allow(clippy::too_many_arguments)]
pub fn build_return_shipping_fee_tx(
    return_id: &str,
    order_id: &str,
    shop_id: &str,
    fee_vnd: i64,
    bearer: ReturnFeeBearer,
    seller_pending_balance_vnd: i64,
    seller_available_balance_vnd: i64,
    prefer_available_first: bool,
    channel: ChannelAttribution,
) -> Result<LedgerTransactionDraft> {
    let rid = return_id.trim();
    let oid = order_id.trim();
    let sid = shop_id.trim();
    if rid.is_empty() {
        return Err(PaymentError::Validation(
            "return_id is required".to_string(),
        ));
    }
    if oid.is_empty() {
        return Err(PaymentError::Validation("order_id is required".to_string()));
    }
    if fee_vnd <= 0 {
        return Err(PaymentError::Validation(
            "fee_vnd must be a positive integer VND".to_string(),
        ));
    }

    let mut lines = Vec::with_capacity(4);
    match bearer {
        ReturnFeeBearer::Seller => {
            if sid.is_empty() {
                return Err(PaymentError::Validation(
                    "shop_id is required when bearer is SELLER".to_string(),
                ));
            }
            let (from_pending, from_available, to_receivable) =
                crate::domain::split_seller_clawback_with_receivable(
                    seller_pending_balance_vnd,
                    seller_available_balance_vnd,
                    fee_vnd,
                    prefer_available_first,
                );
            if from_pending > 0 {
                lines.push(LedgerLine::debit(
                    account_seller_pending(sid),
                    AccountType::Liability,
                    Some(sid.to_string()),
                    from_pending,
                ));
            }
            if from_available > 0 {
                lines.push(LedgerLine::debit(
                    account_seller_available(sid),
                    AccountType::Liability,
                    Some(sid.to_string()),
                    from_available,
                ));
            }
            if to_receivable > 0 {
                lines.push(LedgerLine::debit(
                    account_seller_fee_receivable(sid),
                    AccountType::Asset,
                    Some(sid.to_string()),
                    to_receivable,
                ));
            }
        }
        ReturnFeeBearer::Buyer => {
            lines.push(LedgerLine::debit(
                ACCOUNT_ESCROW_LIABILITY,
                AccountType::Liability,
                None,
                fee_vnd,
            ));
        }
        ReturnFeeBearer::Platform => {
            lines.push(LedgerLine::debit(
                ACCOUNT_PLATFORM_PROMO_EXPENSE,
                AccountType::Expense,
                None,
                fee_vnd,
            ));
        }
    }
    lines.push(LedgerLine::credit(
        ACCOUNT_SHIPPING_FEE_PAYABLE,
        AccountType::Liability,
        None,
        fee_vnd,
    ));

    let draft = LedgerTransactionDraft {
        idempotency_key: format!("return-shipping-fee:{rid}"),
        reference_type: "return_shipping_fee".to_string(),
        reference_id: rid.to_string(),
        description: return_shipping_fee_tx_description(rid, oid, bearer),
        channel,
        lines,
    };
    draft.validate()?;
    Ok(draft)
}

/// Buyer-borne return shipping fee ledger posting against held escrow (UC-SHIP08 / L-30):
/// Debits `escrow_liability` up to `min(escrow_available_vnd, buyer_withheld_vnd)` when
/// `buyer_withheld_vnd` is present (or `escrow_available_vnd` when absent) and debits
/// `platform_promo_expense` for any unrecoverable overflow, crediting `shipping_fee_payable`
/// for the full carrier fee. NEVER debits `refund_payable`.
pub fn build_buyer_return_shipping_fee_tx(
    return_id: &str,
    order_id: &str,
    fee_vnd: i64,
    escrow_available_vnd: i64,
    buyer_withheld_vnd: Option<i64>,
    channel: ChannelAttribution,
) -> Result<(LedgerTransactionDraft, i64)> {
    let rid = return_id.trim();
    let oid = order_id.trim();
    if rid.is_empty() {
        return Err(PaymentError::Validation(
            "return_id is required".to_string(),
        ));
    }
    if oid.is_empty() {
        return Err(PaymentError::Validation("order_id is required".to_string()));
    }
    if fee_vnd <= 0 {
        return Err(PaymentError::Validation(
            "fee_vnd must be a positive integer VND".to_string(),
        ));
    }
    if let Some(withheld) = buyer_withheld_vnd {
        if withheld < 0 {
            return Err(PaymentError::Validation(
                "buyer_withheld_vnd must be a non-negative integer VND".to_string(),
            ));
        }
    }
    let effective_cap = crate::domain::effective_buyer_return_fee_escrow_cap(
        escrow_available_vnd,
        buyer_withheld_vnd,
    );
    let from_escrow = effective_cap.min(fee_vnd);
    let overflow = fee_vnd - from_escrow;

    let mut lines = Vec::with_capacity(3);
    if from_escrow > 0 {
        lines.push(LedgerLine::debit(
            ACCOUNT_ESCROW_LIABILITY,
            AccountType::Liability,
            None,
            from_escrow,
        ));
    }
    if overflow > 0 {
        lines.push(LedgerLine::debit(
            ACCOUNT_PLATFORM_PROMO_EXPENSE,
            AccountType::Expense,
            None,
            overflow,
        ));
    }
    lines.push(LedgerLine::credit(
        ACCOUNT_SHIPPING_FEE_PAYABLE,
        AccountType::Liability,
        None,
        fee_vnd,
    ));

    let draft = LedgerTransactionDraft {
        idempotency_key: format!("return-shipping-fee:{rid}"),
        reference_type: "return_shipping_fee".to_string(),
        reference_id: rid.to_string(),
        description: return_shipping_fee_tx_description(rid, oid, ReturnFeeBearer::Buyer),
        channel,
        lines,
    };
    draft.validate()?;
    Ok((draft, from_escrow))
}

/// Post-settlement buyer-borne return shipping fee clawback (UC-SHIP08):
/// Used when `order.completed` settled escrow on a partial return BEFORE `RecordReturnShippingFee(BUYER)`
/// arrived, reversing the over-settled seller/commission/shipping portion into `shipping_fee_payable`
/// (recording any uncovered seller portion in `seller_fee_receivable:<shop_id>` instead of pushing
/// `seller_available` negative, and any unrecoverable excess in `platform_promo_expense`) so
/// `escrow_liability`, `seller_pending`, and `seller_available` never go negative.
#[allow(clippy::too_many_arguments)]
pub fn build_post_settlement_buyer_return_shipping_fee_tx(
    return_id: &str,
    order_id: &str,
    shop_id: &str,
    seller_from_pending_vnd: i64,
    seller_from_available_vnd: i64,
    seller_to_receivable_vnd: i64,
    commission_reversal_vnd: i64,
    shipping_reversal_vnd: i64,
    overflow_expense_vnd: i64,
    fee_vnd: i64,
    channel: ChannelAttribution,
) -> Result<LedgerTransactionDraft> {
    let rid = return_id.trim();
    let oid = order_id.trim();
    let sid = shop_id.trim();
    if rid.is_empty() || oid.is_empty() || sid.is_empty() {
        return Err(PaymentError::Validation(
            "return_id, order_id, and shop_id are required".to_string(),
        ));
    }
    if fee_vnd <= 0 {
        return Err(PaymentError::Validation(
            "fee_vnd must be a positive integer VND".to_string(),
        ));
    }

    let mut lines = Vec::with_capacity(7);
    if seller_from_pending_vnd > 0 {
        lines.push(LedgerLine::debit(
            account_seller_pending(sid),
            AccountType::Liability,
            Some(sid.to_string()),
            seller_from_pending_vnd,
        ));
    }
    if seller_from_available_vnd > 0 {
        lines.push(LedgerLine::debit(
            account_seller_available(sid),
            AccountType::Liability,
            Some(sid.to_string()),
            seller_from_available_vnd,
        ));
    }
    if seller_to_receivable_vnd > 0 {
        lines.push(LedgerLine::debit(
            account_seller_fee_receivable(sid),
            AccountType::Asset,
            Some(sid.to_string()),
            seller_to_receivable_vnd,
        ));
    }
    if commission_reversal_vnd > 0 {
        lines.push(LedgerLine::debit(
            ACCOUNT_PLATFORM_FEE_REVENUE,
            AccountType::Revenue,
            None,
            commission_reversal_vnd,
        ));
    }
    if shipping_reversal_vnd > 0 {
        lines.push(LedgerLine::debit(
            ACCOUNT_SHIPPING_FEE_PAYABLE,
            AccountType::Liability,
            None,
            shipping_reversal_vnd,
        ));
    }
    if overflow_expense_vnd > 0 {
        lines.push(LedgerLine::debit(
            ACCOUNT_PLATFORM_PROMO_EXPENSE,
            AccountType::Expense,
            None,
            overflow_expense_vnd,
        ));
    }
    lines.push(LedgerLine::credit(
        ACCOUNT_SHIPPING_FEE_PAYABLE,
        AccountType::Liability,
        None,
        fee_vnd,
    ));

    let draft = LedgerTransactionDraft {
        idempotency_key: format!("return-shipping-fee:{rid}"),
        reference_type: "return_shipping_fee".to_string(),
        reference_id: rid.to_string(),
        description: return_shipping_fee_tx_description(rid, oid, ReturnFeeBearer::Buyer),
        channel,
        lines,
    };
    draft.validate()?;
    Ok(draft)
}

/// Generalized buyer-borne return shipping fee transaction combining optional pre-settlement
/// `escrow_liability` debit, optional post-settlement clawback debits, and optional
/// `platform_promo_expense` overflow into a single balanced `return-shipping-fee:{return_id}` entry
/// when an order spans multiple allocations (e.g. original payment + prepaid address surcharge).
#[allow(clippy::too_many_arguments)]
pub fn build_combined_buyer_return_shipping_fee_tx(
    return_id: &str,
    order_id: &str,
    shop_id: &str,
    escrow_debit_vnd: i64,
    seller_from_pending_vnd: i64,
    seller_from_available_vnd: i64,
    seller_to_receivable_vnd: i64,
    commission_reversal_vnd: i64,
    shipping_reversal_vnd: i64,
    overflow_expense_vnd: i64,
    fee_vnd: i64,
    channel: ChannelAttribution,
) -> Result<LedgerTransactionDraft> {
    let rid = return_id.trim();
    let oid = order_id.trim();
    let sid = shop_id.trim();
    if rid.is_empty() || oid.is_empty() || sid.is_empty() {
        return Err(PaymentError::Validation(
            "return_id, order_id, and shop_id are required".to_string(),
        ));
    }
    if fee_vnd <= 0 {
        return Err(PaymentError::Validation(
            "fee_vnd must be a positive integer VND".to_string(),
        ));
    }
    if escrow_debit_vnd < 0
        || seller_from_pending_vnd < 0
        || seller_from_available_vnd < 0
        || seller_to_receivable_vnd < 0
        || commission_reversal_vnd < 0
        || shipping_reversal_vnd < 0
        || overflow_expense_vnd < 0
    {
        return Err(PaymentError::Validation(
            "combined buyer return shipping fee debit components must be non-negative".to_string(),
        ));
    }

    let mut lines = Vec::with_capacity(8);
    if escrow_debit_vnd > 0 {
        lines.push(LedgerLine::debit(
            ACCOUNT_ESCROW_LIABILITY,
            AccountType::Liability,
            None,
            escrow_debit_vnd,
        ));
    }
    if seller_from_pending_vnd > 0 {
        lines.push(LedgerLine::debit(
            account_seller_pending(sid),
            AccountType::Liability,
            Some(sid.to_string()),
            seller_from_pending_vnd,
        ));
    }
    if seller_from_available_vnd > 0 {
        lines.push(LedgerLine::debit(
            account_seller_available(sid),
            AccountType::Liability,
            Some(sid.to_string()),
            seller_from_available_vnd,
        ));
    }
    if seller_to_receivable_vnd > 0 {
        lines.push(LedgerLine::debit(
            account_seller_fee_receivable(sid),
            AccountType::Asset,
            Some(sid.to_string()),
            seller_to_receivable_vnd,
        ));
    }
    if commission_reversal_vnd > 0 {
        lines.push(LedgerLine::debit(
            ACCOUNT_PLATFORM_FEE_REVENUE,
            AccountType::Revenue,
            None,
            commission_reversal_vnd,
        ));
    }
    if shipping_reversal_vnd > 0 {
        lines.push(LedgerLine::debit(
            ACCOUNT_SHIPPING_FEE_PAYABLE,
            AccountType::Liability,
            None,
            shipping_reversal_vnd,
        ));
    }
    if overflow_expense_vnd > 0 {
        lines.push(LedgerLine::debit(
            ACCOUNT_PLATFORM_PROMO_EXPENSE,
            AccountType::Expense,
            None,
            overflow_expense_vnd,
        ));
    }
    lines.push(LedgerLine::credit(
        ACCOUNT_SHIPPING_FEE_PAYABLE,
        AccountType::Liability,
        None,
        fee_vnd,
    ));

    let draft = LedgerTransactionDraft {
        idempotency_key: format!("return-shipping-fee:{rid}"),
        reference_type: "return_shipping_fee".to_string(),
        reference_id: rid.to_string(),
        description: return_shipping_fee_tx_description(rid, oid, ReturnFeeBearer::Buyer),
        channel,
        lines,
    };
    draft.validate()?;
    Ok(draft)
}

/// Legacy single-step seller payout helper retained for reference ledger tests:
/// Debit seller_available:<shop_id>, Credit gateway_clearing.
pub fn build_seller_payout_tx(
    payout_id: Uuid,
    shop_id: &str,
    amount_vnd: i64,
    channel: ChannelAttribution,
) -> Result<LedgerTransactionDraft> {
    let draft = LedgerTransactionDraft {
        idempotency_key: format!("seller-payout:{payout_id}"),
        reference_type: "payout".to_string(),
        reference_id: payout_id.to_string(),
        description: format!("Payout {payout_id} to shop {shop_id}"),
        channel,
        lines: vec![
            LedgerLine::debit(
                account_seller_available(shop_id),
                AccountType::Liability,
                Some(shop_id.to_string()),
                amount_vnd,
            ),
            LedgerLine::credit(
                ACCOUNT_GATEWAY_CLEARING,
                AccountType::Asset,
                None,
                amount_vnd,
            ),
        ],
    };
    draft.validate()?;
    Ok(draft)
}

// =============================================================================
// Ledger Summary & Seller Balance Views
// =============================================================================

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct AccountBalance {
    pub account_id: String,
    pub account_type: String,
    pub total_debits_vnd: i64,
    pub total_credits_vnd: i64,
    pub balance_vnd: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct LedgerSummary {
    pub sales_channel: String,
    pub total_debits_vnd: i64,
    pub total_credits_vnd: i64,
    pub is_balanced: bool,
    pub unbalanced_transactions: i64,
    pub transaction_count: i64,
    pub accounts: Vec<AccountBalance>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct SellerBalance {
    pub shop_id: String,
    pub pending_vnd: i64,
    pub available_vnd: i64,
    pub total_earned_vnd: i64,
    pub payout_pending_vnd: i64,
    pub withdrawable_vnd: i64,
}

// =============================================================================
// PostgreSQL Persistence Functions
// =============================================================================

/// Posts a double-entry transaction inside an active PostgreSQL transaction.
/// Returns `Ok(Some(tx_id))` if newly posted, or `Ok(None)` if `idempotency_key` already existed.
pub async fn post_transaction(
    tx: &mut Transaction<'_, Postgres>,
    draft: &LedgerTransactionDraft,
) -> Result<Option<Uuid>> {
    draft.validate()?;

    // Ensure every referenced account exists (creates seller_pending/seller_available lazily).
    for line in &draft.lines {
        sqlx::query(
            r#"
            INSERT INTO ledger_accounts (id, account_type, shop_id)
            VALUES ($1, $2, $3)
            ON CONFLICT (id) DO NOTHING
            "#,
        )
        .bind(&line.account_id)
        .bind(line.account_type.as_str())
        .bind(&line.shop_id)
        .execute(&mut **tx)
        .await?;
    }

    let sales_channel = draft.channel.sales_channel.as_str();
    let storefront_shop_id = &draft.channel.storefront_shop_id;
    let metadata = draft.channel.metadata_json();

    let inserted_id: Option<Uuid> = sqlx::query_scalar(
        r#"
        INSERT INTO ledger_transactions (
            idempotency_key, reference_type, reference_id, description,
            sales_channel, storefront_shop_id, metadata
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7)
        ON CONFLICT (idempotency_key) DO NOTHING
        RETURNING id
        "#,
    )
    .bind(&draft.idempotency_key)
    .bind(&draft.reference_type)
    .bind(&draft.reference_id)
    .bind(&draft.description)
    .bind(sales_channel)
    .bind(storefront_shop_id)
    .bind(&metadata)
    .fetch_optional(&mut **tx)
    .await?;

    let Some(tx_id) = inserted_id else {
        return Ok(None);
    };

    for line in &draft.lines {
        sqlx::query(
            r#"
            INSERT INTO ledger_entries (
                transaction_id, account_id, debit_vnd, credit_vnd,
                sales_channel, storefront_shop_id, metadata
            )
            VALUES ($1, $2, $3, $4, $5, $6, $7)
            "#,
        )
        .bind(tx_id)
        .bind(&line.account_id)
        .bind(line.debit_vnd)
        .bind(line.credit_vnd)
        .bind(sales_channel)
        .bind(storefront_shop_id)
        .bind(&metadata)
        .execute(&mut **tx)
        .await?;
    }

    Ok(Some(tx_id))
}

/// Queries global or channel-filtered ledger integrity and per-account balances from PostgreSQL.
pub async fn get_ledger_summary(
    pool: &PgPool,
    channel_filter: Option<SalesChannel>,
) -> Result<LedgerSummary> {
    let filter_str = channel_filter.map(SalesChannel::as_str);

    let totals = sqlx::query(
        r#"
        SELECT
            COALESCE(SUM(debit_vnd), 0)::BIGINT AS total_debits_vnd,
            COALESCE(SUM(credit_vnd), 0)::BIGINT AS total_credits_vnd
        FROM ledger_entries
        WHERE ($1::TEXT IS NULL OR sales_channel = $1)
        "#,
    )
    .bind(filter_str)
    .fetch_one(pool)
    .await?;

    let total_debits_vnd: i64 = totals.try_get("total_debits_vnd")?;
    let total_credits_vnd: i64 = totals.try_get("total_credits_vnd")?;

    let transaction_count: i64 = sqlx::query_scalar(
        r#"
        SELECT COUNT(*)::BIGINT
        FROM ledger_transactions
        WHERE ($1::TEXT IS NULL OR sales_channel = $1)
        "#,
    )
    .bind(filter_str)
    .fetch_one(pool)
    .await?;

    let unbalanced_transactions: i64 = sqlx::query_scalar(
        r#"
        SELECT COUNT(*)::BIGINT FROM (
            SELECT transaction_id
            FROM ledger_entries
            WHERE ($1::TEXT IS NULL OR sales_channel = $1)
            GROUP BY transaction_id
            HAVING SUM(debit_vnd) <> SUM(credit_vnd) OR COUNT(*) < 2
        ) unbalanced
        "#,
    )
    .bind(filter_str)
    .fetch_one(pool)
    .await?;

    let rows = sqlx::query(
        r#"
        SELECT
            a.id AS account_id,
            a.account_type AS account_type,
            COALESCE(SUM(e.debit_vnd), 0)::BIGINT AS total_debits_vnd,
            COALESCE(SUM(e.credit_vnd), 0)::BIGINT AS total_credits_vnd
        FROM ledger_accounts a
        LEFT JOIN ledger_entries e
            ON e.account_id = a.id
           AND ($1::TEXT IS NULL OR e.sales_channel = $1)
        GROUP BY a.id, a.account_type
        ORDER BY a.id ASC
        "#,
    )
    .bind(filter_str)
    .fetch_all(pool)
    .await?;

    let mut accounts = Vec::with_capacity(rows.len());
    for row in rows {
        let account_id: String = row.try_get("account_id")?;
        let account_type_str: String = row.try_get("account_type")?;
        let debits: i64 = row.try_get("total_debits_vnd")?;
        let credits: i64 = row.try_get("total_credits_vnd")?;
        let account_type = AccountType::parse(&account_type_str);
        accounts.push(AccountBalance {
            account_id,
            account_type: account_type_str,
            total_debits_vnd: debits,
            total_credits_vnd: credits,
            balance_vnd: account_type.signed_balance(debits, credits),
        });
    }

    let is_balanced = total_debits_vnd == total_credits_vnd && unbalanced_transactions == 0;

    Ok(LedgerSummary {
        sales_channel: filter_str.unwrap_or("").to_string(),
        total_debits_vnd,
        total_credits_vnd,
        is_balanced,
        unbalanced_transactions,
        transaction_count,
        accounts,
    })
}

/// Computes ledger-backed pending, available, withdrawable, and net total earned VND balances for a shop (UC-S17 / PAY-B12).
/// `total_earned_vnd` equals total settled credits into `seller_pending:<shop>` minus any
/// post-settlement refund clawbacks (`reference_type = 'refund'`) debited from seller accounts;
/// releases to available and payouts do not reduce `total_earned_vnd`.
/// `withdrawable_vnd` nets `seller_fee_receivable:<shop>` (`ASSET`, `debit_vnd - credit_vnd`)
/// against `available_vnd` via `compute_withdrawable_seller_balance_vnd`, read-only without locks
/// or lazy account creation.
pub async fn get_seller_balance(pool: &PgPool, shop_id: &str) -> Result<SellerBalance> {
    let pending_acct = account_seller_pending(shop_id);
    let available_acct = account_seller_available(shop_id);
    let payout_hold_acct = account_seller_payout_hold(shop_id);
    let fee_receivable_acct = account_seller_fee_receivable(shop_id);

    let row = sqlx::query(
        r#"
        SELECT
            COALESCE(SUM(CASE WHEN e.account_id = $1 THEN e.credit_vnd - e.debit_vnd ELSE 0 END), 0)::BIGINT AS pending_vnd,
            COALESCE(SUM(CASE WHEN e.account_id = $2 THEN e.credit_vnd - e.debit_vnd ELSE 0 END), 0)::BIGINT AS available_vnd,
            COALESCE(SUM(CASE WHEN e.account_id = $3 THEN e.credit_vnd - e.debit_vnd ELSE 0 END), 0)::BIGINT AS payout_pending_vnd,
            COALESCE(SUM(CASE WHEN e.account_id = $4 THEN e.debit_vnd - e.credit_vnd ELSE 0 END), 0)::BIGINT AS fee_receivable_vnd,
            (
                COALESCE(SUM(CASE WHEN e.account_id = $1 THEN e.credit_vnd ELSE 0 END), 0)
                + COALESCE(SUM(CASE WHEN lt.reference_type = 'escrow_settle' AND e.account_id = $4 THEN e.credit_vnd ELSE 0 END), 0)
                - COALESCE(SUM(CASE WHEN lt.reference_type = 'refund' AND e.account_id IN ($1, $2) THEN e.debit_vnd ELSE 0 END), 0)
            )::BIGINT AS total_earned_vnd
        FROM ledger_entries e
        JOIN ledger_transactions lt ON lt.id = e.transaction_id
        WHERE e.account_id IN ($1, $2, $3, $4)
        "#,
    )
    .bind(&pending_acct)
    .bind(&available_acct)
    .bind(&payout_hold_acct)
    .bind(&fee_receivable_acct)
    .fetch_one(pool)
    .await?;

    let pending_vnd: i64 = row.try_get("pending_vnd")?;
    let available_vnd: i64 = row.try_get("available_vnd")?;
    let payout_pending_vnd: i64 = row.try_get("payout_pending_vnd")?;
    let fee_receivable_vnd: i64 = row.try_get("fee_receivable_vnd")?;
    let total_earned_vnd: i64 = row.try_get("total_earned_vnd")?;
    let withdrawable_vnd =
        compute_withdrawable_seller_balance_vnd(available_vnd, fee_receivable_vnd);

    Ok(SellerBalance {
        shop_id: shop_id.to_string(),
        pending_vnd,
        available_vnd,
        total_earned_vnd,
        payout_pending_vnd,
        withdrawable_vnd,
    })
}

/// Locks `seller_available:<shop_id>`, `seller_fee_receivable:<shop_id>`, and
/// `seller_pending:<shop_id>` in deterministic ascending order inside an active TX and returns
/// `(pending_vnd, available_vnd, fee_receivable_vnd)` (UC-SHIP08).
pub async fn lock_and_get_seller_fee_accounts_tx(
    tx: &mut Transaction<'_, Postgres>,
    shop_id: &str,
) -> Result<(i64, i64, i64)> {
    let available_acct = account_seller_available(shop_id);
    let fee_receivable_acct = account_seller_fee_receivable(shop_id);
    let pending_acct = account_seller_pending(shop_id);

    for (acct, acct_type) in [
        (&available_acct, "LIABILITY"),
        (&fee_receivable_acct, "ASSET"),
        (&pending_acct, "LIABILITY"),
    ] {
        sqlx::query(
            r#"
            INSERT INTO ledger_accounts (id, account_type, shop_id)
            VALUES ($1, $2, $3)
            ON CONFLICT (id) DO NOTHING
            "#,
        )
        .bind(acct)
        .bind(acct_type)
        .bind(shop_id)
        .execute(&mut **tx)
        .await?;
    }

    sqlx::query(
        r#"
        SELECT id FROM ledger_accounts
        WHERE id IN ($1, $2, $3)
        ORDER BY id ASC
        FOR UPDATE
        "#,
    )
    .bind(&available_acct)
    .bind(&fee_receivable_acct)
    .bind(&pending_acct)
    .fetch_all(&mut **tx)
    .await?;

    let row = sqlx::query(
        r#"
        SELECT
            COALESCE(SUM(CASE WHEN account_id = $1 THEN credit_vnd - debit_vnd ELSE 0 END), 0)::BIGINT AS pending_vnd,
            COALESCE(SUM(CASE WHEN account_id = $2 THEN credit_vnd - debit_vnd ELSE 0 END), 0)::BIGINT AS available_vnd,
            COALESCE(SUM(CASE WHEN account_id = $3 THEN debit_vnd - credit_vnd ELSE 0 END), 0)::BIGINT AS fee_receivable_vnd
        FROM ledger_entries
        WHERE account_id IN ($1, $2, $3)
        "#,
    )
    .bind(&pending_acct)
    .bind(&available_acct)
    .bind(&fee_receivable_acct)
    .fetch_one(&mut **tx)
    .await?;

    let pending_vnd: i64 = row.try_get("pending_vnd")?;
    let available_vnd: i64 = row.try_get("available_vnd")?;
    let fee_receivable_vnd: i64 = row.try_get("fee_receivable_vnd")?;

    Ok((pending_vnd, available_vnd, fee_receivable_vnd))
}

/// Locks `seller_available:<shop_id>`, `seller_fee_receivable:<shop_id>`, and
/// `seller_payout_hold:<shop_id>` in deterministic alphabetical order
/// (`seller_available < seller_fee_receivable < seller_payout_hold < seller_pending`) inside an
/// active DB transaction to serialize payout mutations with fee-receivable postings, and returns
/// `(available_vnd, fee_receivable_vnd)` (R1-pay-01 / L-31).
pub async fn lock_seller_payout_accounts_tx(
    tx: &mut Transaction<'_, Postgres>,
    shop_id: &str,
) -> Result<(i64, i64)> {
    let available_acct = account_seller_available(shop_id);
    let fee_receivable_acct = account_seller_fee_receivable(shop_id);
    let payout_hold_acct = account_seller_payout_hold(shop_id);

    for (acct, acct_type) in [
        (&available_acct, "LIABILITY"),
        (&fee_receivable_acct, "ASSET"),
        (&payout_hold_acct, "LIABILITY"),
    ] {
        sqlx::query(
            r#"
            INSERT INTO ledger_accounts (id, account_type, shop_id)
            VALUES ($1, $2, $3)
            ON CONFLICT (id) DO NOTHING
            "#,
        )
        .bind(acct)
        .bind(acct_type)
        .bind(shop_id)
        .execute(&mut **tx)
        .await?;
    }

    sqlx::query(
        r#"
        SELECT id FROM ledger_accounts
        WHERE id IN ($1, $2, $3)
        ORDER BY id ASC
        FOR UPDATE
        "#,
    )
    .bind(&available_acct)
    .bind(&fee_receivable_acct)
    .bind(&payout_hold_acct)
    .fetch_all(&mut **tx)
    .await?;

    let row = sqlx::query(
        r#"
        SELECT
            COALESCE(SUM(CASE WHEN account_id = $1 THEN credit_vnd - debit_vnd ELSE 0 END), 0)::BIGINT AS available_vnd,
            COALESCE(SUM(CASE WHEN account_id = $2 THEN debit_vnd - credit_vnd ELSE 0 END), 0)::BIGINT AS fee_receivable_vnd
        FROM ledger_entries
        WHERE account_id IN ($1, $2)
        "#,
    )
    .bind(&available_acct)
    .bind(&fee_receivable_acct)
    .fetch_one(&mut **tx)
    .await?;

    let available_vnd: i64 = row.try_get("available_vnd")?;
    let fee_receivable_vnd: i64 = row.try_get("fee_receivable_vnd")?;

    Ok((available_vnd, fee_receivable_vnd))
}

/// Queries available balance inside an active DB transaction (locking the account row to prevent
/// concurrent over-withdrawal race conditions).
pub async fn get_seller_available_balance_tx(
    tx: &mut Transaction<'_, Postgres>,
    shop_id: &str,
) -> Result<i64> {
    let available_acct = account_seller_available(shop_id);

    // Ensure account exists and acquire row lock for this shop's available account
    sqlx::query(
        r#"
        INSERT INTO ledger_accounts (id, account_type, shop_id)
        VALUES ($1, 'LIABILITY', $2)
        ON CONFLICT (id) DO NOTHING
        "#,
    )
    .bind(&available_acct)
    .bind(shop_id)
    .execute(&mut **tx)
    .await?;

    sqlx::query("SELECT id FROM ledger_accounts WHERE id = $1 FOR UPDATE")
        .bind(&available_acct)
        .fetch_one(&mut **tx)
        .await?;

    let available_vnd: i64 = sqlx::query_scalar(
        r#"
        SELECT COALESCE(SUM(credit_vnd) - SUM(debit_vnd), 0)::BIGINT
        FROM ledger_entries
        WHERE account_id = $1
        "#,
    )
    .bind(&available_acct)
    .fetch_one(&mut **tx)
    .await?;

    Ok(available_vnd)
}

/// Locks both `seller_available:<shop_id>` and `seller_pending:<shop_id>` in deterministic
/// alphabetical order inside an active DB transaction and returns `(pending_vnd, available_vnd)`.
pub async fn lock_and_get_seller_balances_tx(
    tx: &mut Transaction<'_, Postgres>,
    shop_id: &str,
) -> Result<(i64, i64)> {
    let available_acct = account_seller_available(shop_id);
    let pending_acct = account_seller_pending(shop_id);

    // Ensure both accounts exist before locking in alphabetical order (available < pending).
    for acct in [&available_acct, &pending_acct] {
        sqlx::query(
            r#"
            INSERT INTO ledger_accounts (id, account_type, shop_id)
            VALUES ($1, 'LIABILITY', $2)
            ON CONFLICT (id) DO NOTHING
            "#,
        )
        .bind(acct)
        .bind(shop_id)
        .execute(&mut **tx)
        .await?;
    }

    sqlx::query(
        r#"
        SELECT id FROM ledger_accounts
        WHERE id IN ($1, $2)
        ORDER BY id ASC
        FOR UPDATE
        "#,
    )
    .bind(&available_acct)
    .bind(&pending_acct)
    .fetch_all(&mut **tx)
    .await?;

    let pending_vnd: i64 = sqlx::query_scalar(
        r#"
        SELECT COALESCE(SUM(credit_vnd) - SUM(debit_vnd), 0)::BIGINT
        FROM ledger_entries
        WHERE account_id = $1
        "#,
    )
    .bind(&pending_acct)
    .fetch_one(&mut **tx)
    .await?;

    let available_vnd: i64 = sqlx::query_scalar(
        r#"
        SELECT COALESCE(SUM(credit_vnd) - SUM(debit_vnd), 0)::BIGINT
        FROM ledger_entries
        WHERE account_id = $1
        "#,
    )
    .bind(&available_acct)
    .fetch_one(&mut **tx)
    .await?;

    Ok((pending_vnd, available_vnd))
}

// =============================================================================
// In-Memory Reference Ledger (for exhaustive unit testing of all accounting flows)
// =============================================================================

#[derive(Debug, Clone)]
pub struct InMemoryLedgerTx {
    pub idempotency_key: String,
    pub reference_type: String,
    pub reference_id: String,
    pub channel: ChannelAttribution,
    pub metadata: serde_json::Value,
    pub lines: Vec<LedgerLine>,
}

#[derive(Debug, Default)]
pub struct InMemoryLedger {
    seen_keys: HashSet<String>,
    account_types: HashMap<String, AccountType>,
    transactions: Vec<InMemoryLedgerTx>,
}

impl InMemoryLedger {
    pub fn post(&mut self, draft: &LedgerTransactionDraft) -> Result<bool> {
        draft.validate()?;
        if !self.seen_keys.insert(draft.idempotency_key.clone()) {
            return Ok(false);
        }
        for line in &draft.lines {
            self.account_types
                .entry(line.account_id.clone())
                .or_insert(line.account_type);
        }
        self.transactions.push(InMemoryLedgerTx {
            idempotency_key: draft.idempotency_key.clone(),
            reference_type: draft.reference_type.clone(),
            reference_id: draft.reference_id.clone(),
            channel: draft.channel.clone(),
            metadata: draft.channel.metadata_json(),
            lines: draft.lines.clone(),
        });
        Ok(true)
    }

    pub fn transactions(&self) -> &[InMemoryLedgerTx] {
        &self.transactions
    }

    pub fn seller_balance(&self, shop_id: &str) -> SellerBalance {
        let pending_acct = account_seller_pending(shop_id);
        let available_acct = account_seller_available(shop_id);
        let payout_hold_acct = account_seller_payout_hold(shop_id);
        let fee_receivable_acct = account_seller_fee_receivable(shop_id);
        let pending_vnd = self.balance_of(&pending_acct);
        let available_vnd = self.balance_of(&available_acct);
        let payout_pending_vnd = self.balance_of(&payout_hold_acct);
        let fee_receivable_vnd = self.balance_of(&fee_receivable_acct);
        let mut settled_credits = 0_i64;
        let mut refund_clawbacks = 0_i64;
        for tx in &self.transactions {
            for line in &tx.lines {
                if line.account_id == pending_acct
                    || (tx.reference_type == "escrow_settle"
                        && line.account_id == fee_receivable_acct)
                {
                    settled_credits += line.credit_vnd;
                }
                if tx.reference_type == "refund"
                    && (line.account_id == pending_acct || line.account_id == available_acct)
                {
                    refund_clawbacks += line.debit_vnd;
                }
            }
        }
        SellerBalance {
            shop_id: shop_id.to_string(),
            pending_vnd,
            available_vnd,
            total_earned_vnd: settled_credits - refund_clawbacks,
            payout_pending_vnd,
            withdrawable_vnd: compute_withdrawable_seller_balance_vnd(
                available_vnd,
                fee_receivable_vnd,
            ),
        }
    }

    pub fn balance_of(&self, account_id: &str) -> i64 {
        let Some(&ty) = self.account_types.get(account_id) else {
            return 0;
        };
        let mut debits = 0_i64;
        let mut credits = 0_i64;
        for tx in &self.transactions {
            for line in &tx.lines {
                if line.account_id == account_id {
                    debits += line.debit_vnd;
                    credits += line.credit_vnd;
                }
            }
        }
        ty.signed_balance(debits, credits)
    }

    pub fn summary(&self) -> LedgerSummary {
        self.summary_for_channel(None)
    }

    pub fn summary_for_channel(&self, channel_filter: Option<SalesChannel>) -> LedgerSummary {
        let mut per_account: HashMap<String, (AccountType, i64, i64)> = self
            .account_types
            .iter()
            .map(|(id, ty)| (id.clone(), (*ty, 0, 0)))
            .collect();
        let mut tx_count = 0_i64;

        for tx in &self.transactions {
            if let Some(ch) = channel_filter {
                if tx.channel.sales_channel != ch {
                    continue;
                }
            }
            tx_count += 1;
            for line in &tx.lines {
                let entry =
                    per_account
                        .entry(line.account_id.clone())
                        .or_insert((line.account_type, 0, 0));
                entry.1 += line.debit_vnd;
                entry.2 += line.credit_vnd;
            }
        }

        let mut total_debits = 0_i64;
        let mut total_credits = 0_i64;
        let mut accounts: Vec<AccountBalance> = per_account
            .into_iter()
            .map(|(id, (ty, d, c))| {
                total_debits += d;
                total_credits += c;
                AccountBalance {
                    account_id: id,
                    account_type: ty.as_str().to_string(),
                    total_debits_vnd: d,
                    total_credits_vnd: c,
                    balance_vnd: ty.signed_balance(d, c),
                }
            })
            .collect();
        accounts.sort_by(|a, b| a.account_id.cmp(&b.account_id));

        LedgerSummary {
            sales_channel: channel_filter
                .map(SalesChannel::as_str)
                .unwrap_or("")
                .to_string(),
            total_debits_vnd: total_debits,
            total_credits_vnd: total_credits,
            is_balanced: total_debits == total_credits,
            unbalanced_transactions: 0,
            transaction_count: tx_count,
            accounts,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_unbalanced_transaction_rejected() {
        let draft = LedgerTransactionDraft {
            idempotency_key: "bad-tx-1".into(),
            reference_type: "test".into(),
            reference_id: "1".into(),
            description: "unbalanced".into(),
            channel: ChannelAttribution::marketplace(),
            lines: vec![
                LedgerLine::debit(ACCOUNT_GATEWAY_CLEARING, AccountType::Asset, None, 100_000),
                LedgerLine::credit(
                    ACCOUNT_ESCROW_LIABILITY,
                    AccountType::Liability,
                    None,
                    99_999,
                ),
            ],
        };
        assert!(matches!(
            draft.validate(),
            Err(PaymentError::LedgerInvariant(_))
        ));
    }

    #[test]
    fn test_zero_or_negative_or_single_line_rejected() {
        let zero_line = LedgerTransactionDraft {
            idempotency_key: "bad-zero".into(),
            reference_type: "test".into(),
            reference_id: "1".into(),
            description: "zero".into(),
            channel: ChannelAttribution::marketplace(),
            lines: vec![
                LedgerLine::debit(ACCOUNT_GATEWAY_CLEARING, AccountType::Asset, None, 0),
                LedgerLine::credit(ACCOUNT_ESCROW_LIABILITY, AccountType::Liability, None, 0),
            ],
        };
        assert!(zero_line.validate().is_err());

        let negative_line = LedgerTransactionDraft {
            idempotency_key: "bad-neg".into(),
            reference_type: "test".into(),
            reference_id: "1".into(),
            description: "neg".into(),
            channel: ChannelAttribution::marketplace(),
            lines: vec![
                LedgerLine::debit(ACCOUNT_GATEWAY_CLEARING, AccountType::Asset, None, -5000),
                LedgerLine::credit(
                    ACCOUNT_ESCROW_LIABILITY,
                    AccountType::Liability,
                    None,
                    -5000,
                ),
            ],
        };
        assert!(negative_line.validate().is_err());

        let single_line = LedgerTransactionDraft {
            idempotency_key: "bad-single".into(),
            reference_type: "test".into(),
            reference_id: "1".into(),
            description: "single".into(),
            channel: ChannelAttribution::marketplace(),
            lines: vec![LedgerLine::debit(
                ACCOUNT_GATEWAY_CLEARING,
                AccountType::Asset,
                None,
                10_000,
            )],
        };
        assert!(single_line.validate().is_err());
    }

    #[test]
    fn test_full_lifecycle_ledger_stays_balanced_across_all_scenarios() {
        let mut ledger = InMemoryLedger::default();
        let mp = ChannelAttribution::marketplace();

        // 1. VietQR payment confirmed: 330,000 VND (shop subtotal 300,000, commission 15,000, shipping 30,000)
        let pay_qr = Uuid::new_v4();
        assert!(ledger
            .post(&build_vietqr_confirm_tx(pay_qr, 330_000, mp.clone()))
            .unwrap());
        // Duplicate posting with same idempotency_key is a no-op
        assert!(!ledger
            .post(&build_vietqr_confirm_tx(pay_qr, 330_000, mp.clone()))
            .unwrap());
        assert!(ledger.summary().is_balanced);
        assert_eq!(ledger.balance_of(ACCOUNT_GATEWAY_CLEARING), 330_000);
        assert_eq!(ledger.balance_of(ACCOUNT_ESCROW_LIABILITY), 330_000);

        // 2. COD payment collected on delivery: 200,000 VND
        let pay_cod = Uuid::new_v4();
        assert!(ledger
            .post(&build_cod_collect_tx(
                pay_cod,
                "ord-cod-life",
                Some("shop-B"),
                200_000,
                mp.clone()
            ))
            .unwrap());
        assert!(ledger.summary().is_balanced);
        assert_eq!(ledger.balance_of(ACCOUNT_COD_RECEIVABLE), 200_000);
        assert_eq!(ledger.balance_of(ACCOUNT_ESCROW_LIABILITY), 530_000);

        // 3. COD reconciled from shipping carrier (idempotent per payment+order+shop)
        assert!(ledger
            .post(&build_cod_reconcile_tx(
                pay_cod,
                "ord-cod-life",
                "shop-B",
                200_000,
                mp.clone()
            ))
            .unwrap());
        assert!(!ledger
            .post(&build_cod_reconcile_tx(
                pay_cod,
                "ord-cod-life",
                "shop-B",
                200_000,
                mp.clone()
            ))
            .unwrap());
        assert!(ledger.summary().is_balanced);
        assert_eq!(ledger.balance_of(ACCOUNT_COD_RECEIVABLE), 0);
        assert_eq!(ledger.balance_of(ACCOUNT_GATEWAY_CLEARING), 530_000);

        // 4. Order completes -> escrow settled to seller_pending + platform_fee_revenue + shipping_fee_payable
        let settle_tx = build_escrow_settle_tx(
            "ord-qr-1",
            "shop-A",
            330_000,
            0,
            285_000,
            15_000,
            30_000,
            mp.clone(),
        )
        .unwrap();
        assert!(ledger.post(&settle_tx).unwrap());
        assert!(ledger.summary().is_balanced);
        assert_eq!(
            ledger.balance_of(&account_seller_pending("shop-A")),
            285_000
        );
        assert_eq!(ledger.balance_of(ACCOUNT_PLATFORM_FEE_REVENUE), 15_000);
        assert_eq!(ledger.balance_of(ACCOUNT_SHIPPING_FEE_PAYABLE), 30_000);
        assert_eq!(ledger.balance_of(ACCOUNT_ESCROW_LIABILITY), 200_000);

        // 5. Escrow released -> seller_pending moves to seller_available
        let release_tx =
            build_escrow_release_tx("ord-qr-1", "shop-A", 285_000, mp.clone()).unwrap();
        assert!(ledger.post(&release_tx).unwrap());
        assert!(ledger.summary().is_balanced);
        assert_eq!(ledger.balance_of(&account_seller_pending("shop-A")), 0);
        assert_eq!(
            ledger.balance_of(&account_seller_available("shop-A")),
            285_000
        );

        // 6. Seller payout of 200,000 VND
        let payout_id = Uuid::new_v4();
        let payout_tx = build_seller_payout_tx(payout_id, "shop-A", 200_000, mp.clone()).unwrap();
        assert!(ledger.post(&payout_tx).unwrap());
        assert!(ledger.summary().is_balanced);
        assert_eq!(
            ledger.balance_of(&account_seller_available("shop-A")),
            85_000
        );
        assert_eq!(ledger.balance_of(ACCOUNT_GATEWAY_CLEARING), 330_000);

        // 7. Partial refund on COD order (50,000 VND) + disburse
        let refund_id = Uuid::new_v4();
        assert!(ledger
            .post(&build_refund_tx(
                refund_id,
                pay_cod,
                50_000,
                "partial return",
                mp.clone()
            ))
            .unwrap());
        assert!(ledger
            .post(&build_refund_settle_tx(refund_id, 50_000, mp.clone()))
            .unwrap());
        assert!(ledger.summary().is_balanced);
        assert_eq!(ledger.balance_of(ACCOUNT_REFUND_PAYABLE), 0);
        assert_eq!(ledger.balance_of(ACCOUNT_ESCROW_LIABILITY), 150_000);

        // 8. Late webhook on expired payment -> booked to refund_payable
        assert!(ledger
            .post(&build_late_payment_refund_tx("BANK-TX-LATE-1", 120_000, mp))
            .unwrap());

        let summary = ledger.summary();
        assert!(summary.is_balanced);
        assert_eq!(summary.total_debits_vnd, summary.total_credits_vnd);
        assert_eq!(ledger.balance_of(ACCOUNT_REFUND_PAYABLE), 120_000);
    }

    #[test]
    fn test_r1_settlement_with_platform_promo_expense_exact_example() {
        // Brief example: G=229,000, voucher san=30,000, commission=11,450, Ship=26,000 => P=225,000
        // Seller MUST receive 217,550 and platform_promo_expense = 30,000.
        let mut ledger = InMemoryLedger::default();
        let mp = ChannelAttribution::marketplace();
        let pay_id = Uuid::new_v4();

        assert!(ledger
            .post(&build_vietqr_confirm_tx(pay_id, 225_000, mp.clone()))
            .unwrap());
        let settle = build_escrow_settle_tx(
            "ord-r1", "shop-1", 225_000, 30_000, 217_550, 11_450, 26_000, mp,
        )
        .unwrap();
        assert!(ledger.post(&settle).unwrap());

        let summary = ledger.summary();
        assert!(summary.is_balanced);
        assert_eq!(ledger.balance_of(ACCOUNT_ESCROW_LIABILITY), 0);
        assert_eq!(ledger.balance_of(ACCOUNT_PLATFORM_PROMO_EXPENSE), 30_000);
        assert_eq!(
            ledger.balance_of(&account_seller_pending("shop-1")),
            217_550
        );
        assert_eq!(ledger.balance_of(ACCOUNT_PLATFORM_FEE_REVENUE), 11_450);
        assert_eq!(ledger.balance_of(ACCOUNT_SHIPPING_FEE_PAYABLE), 26_000);
    }

    #[test]
    fn test_r1_zero_payable_order_settles_without_gateway_clearing() {
        // 0 VND order: R=200,000, C=10,000, Ship=20,000, D=220,000, P=0.
        // No gateway_clearing entry; settlement debits platform_promo_expense 220,000 and pays seller 190,000.
        let mut ledger = InMemoryLedger::default();
        let mp = ChannelAttribution::marketplace();
        let settle = build_escrow_settle_tx(
            "ord-zero",
            "shop-z",
            0,
            220_000,
            190_000,
            10_000,
            20_000,
            mp.clone(),
        )
        .unwrap();
        assert!(ledger.post(&settle).unwrap());
        let release = build_escrow_release_tx("ord-zero", "shop-z", 190_000, mp).unwrap();
        assert!(ledger.post(&release).unwrap());

        assert!(ledger.summary().is_balanced);
        assert_eq!(ledger.balance_of(ACCOUNT_GATEWAY_CLEARING), 0);
        assert_eq!(ledger.balance_of(ACCOUNT_ESCROW_LIABILITY), 0);
        assert_eq!(ledger.balance_of(ACCOUNT_PLATFORM_PROMO_EXPENSE), 220_000);
        assert_eq!(
            ledger.balance_of(&account_seller_available("shop-z")),
            190_000
        );
    }

    #[test]
    fn test_r2_cod_awaiting_to_delivered_and_cancel_leaves_zero_entries() {
        // Cancelled COD before delivery -> 0 transactions posted, cod_receivable = 0, escrow = 0.
        let cancelled_ledger = InMemoryLedger::default();
        assert_eq!(cancelled_ledger.balance_of(ACCOUNT_COD_RECEIVABLE), 0);
        assert_eq!(cancelled_ledger.balance_of(ACCOUNT_ESCROW_LIABILITY), 0);
        assert_eq!(cancelled_ledger.summary().transaction_count, 0);

        // Multi-shop COD: sub-order 1 delivers -> posts cod_receivable -> escrow_liability for P1 only.
        let mut ledger = InMemoryLedger::default();
        let mp = ChannelAttribution::marketplace();
        let pay_id = Uuid::new_v4();
        let collect1 =
            build_cod_collect_tx(pay_id, "ord-cod-1", Some("shop-1"), 256_500, mp.clone());
        assert!(ledger.post(&collect1).unwrap());
        // Idempotent replay of order.delivered for ord-cod-1 is a no-op
        assert!(!ledger.post(&collect1).unwrap());
        assert_eq!(ledger.balance_of(ACCOUNT_COD_RECEIVABLE), 256_500);
        assert_eq!(ledger.balance_of(ACCOUNT_ESCROW_LIABILITY), 256_500);
        assert!(ledger.summary().is_balanced);

        // review2-P P2-7: Two COD allocations sharing the same `order_id` with distinct `shop_id`
        // must both post to cod_receivable + escrow_liability without colliding on idempotency_key.
        let shared_pay = Uuid::new_v4();
        assert!(ledger
            .post(&build_cod_collect_tx(
                shared_pay,
                "grp-shared",
                Some("shop-A"),
                100_000,
                mp.clone()
            ))
            .unwrap());
        assert!(ledger
            .post(&build_cod_collect_tx(
                shared_pay,
                "grp-shared",
                Some("shop-B"),
                200_000,
                mp
            ))
            .unwrap());
        assert_eq!(ledger.balance_of(ACCOUNT_COD_RECEIVABLE), 556_500);
        assert_eq!(ledger.balance_of(ACCOUNT_ESCROW_LIABILITY), 556_500);
        assert!(ledger.summary().is_balanced);
    }

    #[test]
    fn test_r4_partial_refund_before_and_after_settlement_never_overdraws_escrow() {
        let mut ledger = InMemoryLedger::default();
        let mp = ChannelAttribution::marketplace();
        let pay_id = Uuid::new_v4();

        // 2-shop VietQR payment: Shop1 P1=255,000 (R=229k, C=11.45k, Ship=26k), Shop2 P2=463,000 (R=429k, C=21.45k, Ship=34k)
        assert!(ledger
            .post(&build_vietqr_confirm_tx(pay_id, 718_000, mp.clone()))
            .unwrap());

        // Case A: Partial refund 10,000 on Shop 2 BEFORE settlement
        let rf_before = Uuid::new_v4();
        assert!(ledger
            .post(&build_refund_tx(
                rf_before,
                pay_id,
                10_000,
                "partial",
                mp.clone()
            ))
            .unwrap());
        // Settle Shop 2 with escrow_debit = 463,000 - 10,000 = 453,000; seller_net = 407,550 - 10,000 = 397,550
        let settle2 = build_escrow_settle_tx(
            "ord-2",
            "shop-2",
            453_000,
            0,
            397_550,
            21_450,
            34_000,
            mp.clone(),
        )
        .unwrap();
        assert!(ledger.post(&settle2).unwrap());
        assert!(ledger
            .post(&build_escrow_release_tx("ord-2", "shop-2", 397_550, mp.clone()).unwrap())
            .unwrap());
        // Escrow remaining MUST equal exactly Shop 1's P1 = 255,000 (not 245,000!)
        assert_eq!(ledger.balance_of(ACCOUNT_ESCROW_LIABILITY), 255_000);
        assert_eq!(
            ledger.balance_of(&account_seller_available("shop-2")),
            397_550
        );

        // Case B: Settle + release Shop 1 (217,550 -> available), then post-settlement refund 5,000
        let settle1 = build_escrow_settle_tx(
            "ord-1",
            "shop-1",
            255_000,
            0,
            217_550,
            11_450,
            26_000,
            mp.clone(),
        )
        .unwrap();
        assert!(ledger.post(&settle1).unwrap());
        assert!(ledger
            .post(&build_escrow_release_tx("ord-1", "shop-1", 217_550, mp.clone()).unwrap())
            .unwrap());
        assert_eq!(ledger.balance_of(ACCOUNT_ESCROW_LIABILITY), 0);

        let rf_after = Uuid::new_v4();
        let clawback = build_post_settlement_refund_tx(
            rf_after,
            pay_id,
            "shop-1",
            0,
            5_000,
            0,
            0,
            "post-settle refund",
            mp,
        )
        .unwrap();
        assert!(ledger.post(&clawback).unwrap());

        assert!(ledger.summary().is_balanced);
        // Escrow stays at 0 (NEVER negative!) and shop-1 available dropped by 5,000
        assert_eq!(ledger.balance_of(ACCOUNT_ESCROW_LIABILITY), 0);
        assert_eq!(
            ledger.balance_of(&account_seller_available("shop-1")),
            212_550
        );
        assert_eq!(ledger.balance_of(ACCOUNT_REFUND_PAYABLE), 15_000);
    }

    #[test]
    fn test_w2_two_step_refund_settlement_and_reconciliation_ledger_balance() {
        let mut ledger = InMemoryLedger::default();
        let mp = ChannelAttribution::marketplace();
        let pay_id = Uuid::new_v4();

        // 1. Confirm VietQR payment of 250,000 VND
        assert!(ledger
            .post(&build_vietqr_confirm_tx(pay_id, 250_000, mp.clone()))
            .unwrap());

        // 2. Two-step refund: CreateRefund -> Credit refund_payable, SettleRefund (2x) -> only 1 posting, refund_payable returns to 0
        let rf_id = Uuid::new_v4();
        assert!(ledger
            .post(&build_refund_tx(
                rf_id,
                pay_id,
                100_000,
                "partial",
                mp.clone()
            ))
            .unwrap());
        assert_eq!(ledger.balance_of(ACCOUNT_REFUND_PAYABLE), 100_000);
        assert!(ledger
            .post(&build_refund_settle_tx(rf_id, 100_000, mp.clone()))
            .unwrap());
        assert!(!ledger
            .post(&build_refund_settle_tx(rf_id, 100_000, mp.clone()))
            .unwrap());
        assert_eq!(ledger.balance_of(ACCOUNT_REFUND_PAYABLE), 0);
        assert_eq!(ledger.balance_of(ACCOUNT_GATEWAY_CLEARING), 150_000);
        assert_eq!(ledger.balance_of(ACCOUNT_ESCROW_LIABILITY), 150_000);

        // 3. Reconciliation ASSIGN overpay: expected 200k, actual 230k (excess 30k)
        let pay_over = Uuid::new_v4();
        assert!(ledger
            .post(&build_vietqr_confirm_tx(pay_over, 200_000, mp.clone()))
            .unwrap());
        assert!(ledger
            .post(&build_reconciliation_refund_tx(
                "recon-overpay:item-1",
                "TX-OVER-1",
                30_000,
                "overpayment excess",
                mp.clone(),
            ))
            .unwrap());
        assert_eq!(ledger.balance_of(ACCOUNT_ESCROW_LIABILITY), 350_000);
        assert_eq!(ledger.balance_of(ACCOUNT_REFUND_PAYABLE), 30_000);
        assert_eq!(ledger.balance_of(ACCOUNT_GATEWAY_CLEARING), 380_000);

        let overpay_rf_id = Uuid::new_v4();
        assert!(ledger
            .post(&build_refund_settle_tx(overpay_rf_id, 30_000, mp.clone()))
            .unwrap());
        assert_eq!(ledger.balance_of(ACCOUNT_REFUND_PAYABLE), 0);
        assert_eq!(ledger.balance_of(ACCOUNT_GATEWAY_CLEARING), 350_000);

        // 4. Reconciliation REFUND (mismatched transfer 90k returned to buyer)
        assert!(ledger
            .post(&build_reconciliation_refund_tx(
                "recon-refund:item-2",
                "TX-MISMATCH-2",
                90_000,
                "mismatched refund",
                mp.clone(),
            ))
            .unwrap());
        assert_eq!(ledger.balance_of(ACCOUNT_REFUND_PAYABLE), 90_000);
        assert_eq!(ledger.balance_of(ACCOUNT_ESCROW_LIABILITY), 350_000);

        let mismatch_rf_id = Uuid::new_v4();
        assert!(ledger
            .post(&build_refund_settle_tx(mismatch_rf_id, 90_000, mp))
            .unwrap());
        assert_eq!(ledger.balance_of(ACCOUNT_REFUND_PAYABLE), 0);
        assert_eq!(ledger.balance_of(ACCOUNT_GATEWAY_CLEARING), 350_000);
        assert!(ledger.summary().is_balanced);
    }

    #[test]
    fn test_w2_seller_balance_total_earned_reflects_post_settlement_clawback() {
        let mut ledger = InMemoryLedger::default();
        let mp = ChannelAttribution::marketplace();
        let pay_id = Uuid::new_v4();
        assert!(ledger
            .post(&build_vietqr_confirm_tx(pay_id, 255_000, mp.clone()))
            .unwrap());
        assert!(ledger
            .post(
                &build_escrow_settle_tx(
                    "ord-1",
                    "shop-x",
                    255_000,
                    0,
                    217_550,
                    11_450,
                    26_000,
                    mp.clone(),
                )
                .unwrap()
            )
            .unwrap());

        let b1 = ledger.seller_balance("shop-x");
        assert_eq!(b1.pending_vnd, 217_550);
        assert_eq!(b1.available_vnd, 0);
        assert_eq!(b1.total_earned_vnd, 217_550);

        // Release to available does not change total_earned_vnd
        assert!(ledger
            .post(&build_escrow_release_tx("ord-1", "shop-x", 217_550, mp.clone()).unwrap())
            .unwrap());
        let b2 = ledger.seller_balance("shop-x");
        assert_eq!(b2.pending_vnd, 0);
        assert_eq!(b2.available_vnd, 217_550);
        assert_eq!(b2.total_earned_vnd, 217_550);

        // Payout does not reduce total_earned_vnd
        assert!(ledger
            .post(&build_seller_payout_tx(Uuid::new_v4(), "shop-x", 100_000, mp.clone()).unwrap())
            .unwrap());
        let b3 = ledger.seller_balance("shop-x");
        assert_eq!(b3.available_vnd, 117_550);
        assert_eq!(b3.total_earned_vnd, 217_550);

        // Post-settlement refund clawback reduces both available_vnd and total_earned_vnd
        assert!(ledger
            .post(
                &build_post_settlement_refund_tx(
                    Uuid::new_v4(),
                    pay_id,
                    "shop-x",
                    0,
                    17_550,
                    0,
                    0,
                    "post-settlement refund",
                    mp,
                )
                .unwrap()
            )
            .unwrap());
        let b4 = ledger.seller_balance("shop-x");
        assert_eq!(b4.available_vnd, 100_000);
        assert_eq!(b4.total_earned_vnd, 200_000);
        assert!(ledger.summary().is_balanced);
    }

    #[test]
    fn test_w2b_settlement_refund_release_with_shop_discounts_and_payment_fee() {
        use crate::domain::{compute_post_settlement_clawback, compute_settlement_split};

        let mut ledger = InMemoryLedger::default();
        let mp = ChannelAttribution::marketplace();

        // Scenario 1: VietQR order with P_shop=50k, V_shop=20k, S_shop=20k, Ship=35k, D=50k
        // R=410k, P=395k, C_cat=21,500 + C_pay=5,925 => C_total=27,425 => seller_net=382,575
        let pay_qr = Uuid::new_v4();
        assert!(ledger
            .post(&build_vietqr_confirm_tx(pay_qr, 395_000, mp.clone()))
            .unwrap());

        // Pre-settlement partial refund of 45,000 VND
        let rf_pre = Uuid::new_v4();
        assert!(ledger
            .post(&build_refund_tx(
                rf_pre,
                pay_qr,
                45_000,
                "partial defect",
                mp.clone()
            ))
            .unwrap());
        assert!(ledger
            .post(&build_refund_settle_tx(rf_pre, 45_000, mp.clone()))
            .unwrap());

        // Settle completed order after partial refund
        let split1 = compute_settlement_split(
            "ord-w2b-qr",
            "shop-1",
            410_000,
            27_425,
            35_000,
            50_000,
            45_000,
        )
        .unwrap();
        assert_eq!(split1.escrow_debit_vnd, 350_000);
        assert_eq!(split1.platform_promo_debit_vnd, 50_000);
        assert_eq!(split1.seller_net_vnd, 337_575);
        assert_eq!(split1.commission_vnd, 27_425);
        assert_eq!(split1.shipping_fee_vnd, 35_000);

        let settle_tx1 = build_escrow_settle_tx(
            &split1.order_id,
            &split1.shop_id,
            split1.escrow_debit_vnd,
            split1.platform_promo_debit_vnd,
            split1.seller_net_vnd,
            split1.commission_vnd,
            split1.shipping_fee_vnd,
            mp.clone(),
        )
        .unwrap();
        assert!(ledger.post(&settle_tx1).unwrap());
        assert_eq!(ledger.balance_of(ACCOUNT_ESCROW_LIABILITY), 0);
        assert_eq!(ledger.balance_of(ACCOUNT_PLATFORM_FEE_REVENUE), 27_425);
        assert_eq!(ledger.balance_of(ACCOUNT_PLATFORM_PROMO_EXPENSE), 50_000);
        assert_eq!(ledger.balance_of(ACCOUNT_SHIPPING_FEE_PAYABLE), 35_000);
        assert_eq!(ledger.seller_balance("shop-1").pending_vnd, 337_575);

        // Release escrow to available
        assert!(ledger
            .post(&build_escrow_release_tx("ord-w2b-qr", "shop-1", 337_575, mp.clone()).unwrap())
            .unwrap());
        assert_eq!(ledger.seller_balance("shop-1").pending_vnd, 0);
        assert_eq!(ledger.seller_balance("shop-1").available_vnd, 337_575);

        // Post-settlement refund clawback of 37,575 VND (drains available, leaves escrow at 0)
        let (from_p, from_a) = compute_post_settlement_clawback(0, 337_575, 37_575, true).unwrap();
        let rf_post = Uuid::new_v4();
        assert!(ledger
            .post(
                &build_post_settlement_refund_tx(
                    rf_post,
                    pay_qr,
                    "shop-1",
                    from_p,
                    from_a,
                    0,
                    0,
                    "post-settle",
                    mp.clone(),
                )
                .unwrap()
            )
            .unwrap());
        assert!(ledger
            .post(&build_refund_settle_tx(rf_post, 37_575, mp.clone()))
            .unwrap());
        assert_eq!(ledger.balance_of(ACCOUNT_ESCROW_LIABILITY), 0);
        assert_eq!(ledger.seller_balance("shop-1").available_vnd, 300_000);
        assert_eq!(ledger.seller_balance("shop-1").total_earned_vnd, 300_000);

        // Scenario 2: Fee capped at R (C_total == R => seller_net == 0) + Ship = 30k
        let pay_cap = Uuid::new_v4();
        assert!(ledger
            .post(&build_vietqr_confirm_tx(pay_cap, 40_000, mp.clone()))
            .unwrap());
        let split_cap =
            compute_settlement_split("ord-w2b-cap", "shop-2", 10_000, 10_000, 30_000, 0, 0)
                .unwrap();
        assert_eq!(split_cap.seller_net_vnd, 0);
        let settle_cap = build_escrow_settle_tx(
            &split_cap.order_id,
            &split_cap.shop_id,
            split_cap.escrow_debit_vnd,
            split_cap.platform_promo_debit_vnd,
            split_cap.seller_net_vnd,
            split_cap.commission_vnd,
            split_cap.shipping_fee_vnd,
            mp.clone(),
        )
        .unwrap();
        assert!(ledger.post(&settle_cap).unwrap());
        assert_eq!(ledger.seller_balance("shop-2").pending_vnd, 0);
        assert_eq!(ledger.balance_of(ACCOUNT_PLATFORM_FEE_REVENUE), 37_425);

        // Scenario 3: COD order with shop discount + shop freeship + COD payment fee (200 bps)
        // G=300k, P_shop=30k, S_shop=20k, Ship=25k, D=0 => R=250k, P=275k
        // C_cat=13,500 + C_pay=5,500 => C_total=19,000 => seller_net=231,000
        let pay_cod = Uuid::new_v4();
        assert!(ledger
            .post(&build_cod_collect_tx(
                pay_cod,
                "ord-w2b-cod",
                Some("shop-3"),
                275_000,
                mp.clone(),
            ))
            .unwrap());
        let split_cod =
            compute_settlement_split("ord-w2b-cod", "shop-3", 250_000, 19_000, 25_000, 0, 0)
                .unwrap();
        assert!(ledger
            .post(
                &build_escrow_settle_tx(
                    &split_cod.order_id,
                    &split_cod.shop_id,
                    split_cod.escrow_debit_vnd,
                    split_cod.platform_promo_debit_vnd,
                    split_cod.seller_net_vnd,
                    split_cod.commission_vnd,
                    split_cod.shipping_fee_vnd,
                    mp.clone(),
                )
                .unwrap()
            )
            .unwrap());
        assert!(ledger
            .post(&build_escrow_release_tx("ord-w2b-cod", "shop-3", 231_000, mp.clone()).unwrap())
            .unwrap());
        assert_eq!(ledger.seller_balance("shop-3").available_vnd, 231_000);
        assert_eq!(ledger.balance_of(ACCOUNT_ESCROW_LIABILITY), 0);

        // Scenario 4: Zero-payable with trimmed S_shop (R=0, C=0, Ship=25k, D=25k, P=0)
        let split_zero =
            compute_settlement_split("ord-w2b-zero", "shop-4", 0, 0, 25_000, 25_000, 0).unwrap();
        assert!(ledger
            .post(
                &build_escrow_settle_tx(
                    &split_zero.order_id,
                    &split_zero.shop_id,
                    split_zero.escrow_debit_vnd,
                    split_zero.platform_promo_debit_vnd,
                    split_zero.seller_net_vnd,
                    split_zero.commission_vnd,
                    split_zero.shipping_fee_vnd,
                    mp,
                )
                .unwrap()
            )
            .unwrap());

        let summary = ledger.summary();
        assert!(summary.is_balanced);
        assert_eq!(summary.total_debits_vnd, summary.total_credits_vnd);
        assert_eq!(ledger.balance_of(ACCOUNT_ESCROW_LIABILITY), 0);
        assert_eq!(ledger.balance_of(ACCOUNT_REFUND_PAYABLE), 0);
    }

    #[test]
    fn test_w3b_e20_build_cod_reconcile_tx_multishop_keys_and_balance() {
        let mut ledger = InMemoryLedger::default();
        let mp = ChannelAttribution::marketplace();
        let pid = Uuid::new_v4();

        // Two sub-orders under ONE multi-shop COD payment collect into cod_receivable
        assert!(ledger
            .post(&build_cod_collect_tx(
                pid,
                "ord-1",
                Some("shop-1"),
                220_000,
                mp.clone()
            ))
            .unwrap());
        assert!(ledger
            .post(&build_cod_collect_tx(
                pid,
                "ord-2",
                Some("shop-2"),
                320_000,
                mp.clone()
            ))
            .unwrap());
        assert_eq!(ledger.balance_of(ACCOUNT_COD_RECEIVABLE), 540_000);

        let tx1 = build_cod_reconcile_tx(pid, "ord-1", "shop-1", 220_000, mp.clone());
        let tx2 = build_cod_reconcile_tx(pid, "ord-2", "shop-2", 320_000, mp);
        assert_eq!(
            tx1.idempotency_key,
            format!("cod-reconcile:{pid}:ord-1:shop-1")
        );
        assert_eq!(
            tx2.idempotency_key,
            format!("cod-reconcile:{pid}:ord-2:shop-2")
        );
        assert_ne!(tx1.idempotency_key, tx2.idempotency_key);

        assert!(ledger.post(&tx1).unwrap());
        assert!(ledger.post(&tx2).unwrap());
        // Replay posts 0 new ledger transactions
        assert!(!ledger.post(&tx1).unwrap());
        assert!(!ledger.post(&tx2).unwrap());

        let summary = ledger.summary();
        assert!(summary.is_balanced);
        assert_eq!(summary.transaction_count, 4);
        assert_eq!(summary.total_debits_vnd, summary.total_credits_vnd);
        assert_eq!(ledger.balance_of(ACCOUNT_COD_RECEIVABLE), 0);
        assert_eq!(ledger.balance_of(ACCOUNT_GATEWAY_CLEARING), 540_000);
    }

    #[test]
    fn test_sales_channel_ledger_partitioning_matches_unfiltered_100_percent() {
        let mut ledger = InMemoryLedger::default();
        let mp = ChannelAttribution::marketplace();
        let sf_a = ChannelAttribution::storefront("shop-A").unwrap();

        // MARKETPLACE VietQR + escrow settle + release
        let pay_mp = Uuid::new_v4();
        ledger
            .post(&build_vietqr_confirm_tx(pay_mp, 330_000, mp.clone()))
            .unwrap();
        ledger
            .post(
                &build_escrow_settle_tx(
                    "ord-mp-1",
                    "shop-A",
                    330_000,
                    0,
                    285_000,
                    15_000,
                    30_000,
                    mp.clone(),
                )
                .unwrap(),
            )
            .unwrap();
        ledger
            .post(&build_escrow_release_tx("ord-mp-1", "shop-A", 285_000, mp).unwrap())
            .unwrap();

        // STOREFRONT VietQR + refund + COD
        let pay_sf_qr = Uuid::new_v4();
        let pay_sf_cod = Uuid::new_v4();
        let refund_sf = Uuid::new_v4();
        ledger
            .post(&build_vietqr_confirm_tx(pay_sf_qr, 250_000, sf_a.clone()))
            .unwrap();
        ledger
            .post(&build_refund_tx(
                refund_sf,
                pay_sf_qr,
                100_000,
                "storefront partial refund",
                sf_a.clone(),
            ))
            .unwrap();
        ledger
            .post(&build_cod_collect_tx(
                pay_sf_cod,
                "ord-sf-cod-1",
                Some("shop-A"),
                180_000,
                sf_a.clone(),
            ))
            .unwrap();

        // Verify refund metadata retained original STOREFRONT attribution
        let refund_tx = ledger
            .transactions()
            .iter()
            .find(|t| t.reference_type == "refund")
            .unwrap();
        assert_eq!(refund_tx.channel, sf_a);
        assert_eq!(
            refund_tx.metadata,
            serde_json::json!({"sales_channel": "STOREFRONT", "storefront_shop_id": "shop-A"})
        );

        let all = ledger.summary_for_channel(None);
        let only_mp = ledger.summary_for_channel(Some(SalesChannel::Marketplace));
        let only_sf = ledger.summary_for_channel(Some(SalesChannel::Storefront));

        assert!(all.is_balanced);
        assert!(only_mp.is_balanced);
        assert!(only_sf.is_balanced);

        assert_eq!(all.sales_channel, "");
        assert_eq!(only_mp.sales_channel, "MARKETPLACE");
        assert_eq!(only_sf.sales_channel, "STOREFRONT");

        assert_eq!(
            only_mp.total_debits_vnd + only_sf.total_debits_vnd,
            all.total_debits_vnd
        );
        assert_eq!(
            only_mp.total_credits_vnd + only_sf.total_credits_vnd,
            all.total_credits_vnd
        );
        assert_eq!(
            only_mp.transaction_count + only_sf.transaction_count,
            all.transaction_count
        );

        // Every account's debits, credits, and signed balance add up to 100% of unfiltered
        assert_eq!(only_mp.accounts.len(), all.accounts.len());
        assert_eq!(only_sf.accounts.len(), all.accounts.len());
        for i in 0..all.accounts.len() {
            assert_eq!(all.accounts[i].account_id, only_mp.accounts[i].account_id);
            assert_eq!(all.accounts[i].account_id, only_sf.accounts[i].account_id);
            assert_eq!(
                only_mp.accounts[i].total_debits_vnd + only_sf.accounts[i].total_debits_vnd,
                all.accounts[i].total_debits_vnd
            );
            assert_eq!(
                only_mp.accounts[i].total_credits_vnd + only_sf.accounts[i].total_credits_vnd,
                all.accounts[i].total_credits_vnd
            );
            assert_eq!(
                only_mp.accounts[i].balance_vnd + only_sf.accounts[i].balance_vnd,
                all.accounts[i].balance_vnd
            );
        }
    }

    #[test]
    fn test_zalopay_confirm_and_account_type_invariants() {
        let mut ledger = InMemoryLedger::default();
        let sf = ChannelAttribution::storefront("shop-Z").unwrap();

        let pay_zp = Uuid::new_v4();
        let confirm_draft = build_zalopay_confirm_tx(pay_zp, 330_000, sf.clone());
        assert_eq!(confirm_draft.reference_type, "payment_zalopay");
        assert!(ledger.post(&confirm_draft).unwrap());
        assert!(!ledger.post(&confirm_draft).unwrap());
        assert_eq!(ledger.balance_of(ACCOUNT_GATEWAY_CLEARING), 330_000);
        assert_eq!(ledger.balance_of(ACCOUNT_ESCROW_LIABILITY), 330_000);

        let settle = build_escrow_settle_tx(
            "ord-zp-1",
            "shop-Z",
            330_000,
            0,
            285_000,
            15_000,
            30_000,
            sf.clone(),
        )
        .unwrap();
        assert!(ledger.post(&settle).unwrap());
        assert_eq!(
            ledger.balance_of(&account_seller_pending("shop-Z")),
            285_000
        );
        assert_eq!(ledger.balance_of(ACCOUNT_PLATFORM_FEE_REVENUE), 15_000);
        assert_eq!(ledger.balance_of(ACCOUNT_SHIPPING_FEE_PAYABLE), 30_000);

        // Post-settlement partial refund within seller_net claws back from seller_pending (retains C & Ship).
        let rf_post = Uuid::new_v4();
        let clawback = build_post_settlement_refund_tx(
            rf_post,
            pay_zp,
            "shop-Z",
            100_000,
            0,
            0,
            0,
            "zalopay post-settle return",
            sf,
        )
        .unwrap();
        assert!(ledger.post(&clawback).unwrap());
        assert_eq!(
            ledger.balance_of(&account_seller_pending("shop-Z")),
            185_000
        );
        assert_eq!(ledger.balance_of(ACCOUNT_PLATFORM_FEE_REVENUE), 15_000);
        assert_eq!(ledger.balance_of(ACCOUNT_SHIPPING_FEE_PAYABLE), 30_000);
        assert_eq!(ledger.balance_of(ACCOUNT_REFUND_PAYABLE), 100_000);
        assert!(ledger.summary().is_balanced);

        // H-08: Full post-settlement refund on settled order (R=100k, C=10k, Ship=20k, D=0 -> P=120k)
        // reverses seller_pending (90k) + platform_fee_revenue (10k) + shipping_fee_payable (20k)
        // without over-clawing seller balance!
        let mut h08_ledger = InMemoryLedger::default();
        let mp = ChannelAttribution::marketplace();
        let pay_h08 = Uuid::new_v4();
        assert!(h08_ledger
            .post(&build_vietqr_confirm_tx(pay_h08, 120_000, mp.clone()))
            .unwrap());
        let settle_h08 = crate::domain::compute_settlement_split(
            "ord-h08", "shop-h08", 100_000, 10_000, 20_000, 0, 0,
        )
        .unwrap();
        assert!(h08_ledger
            .post(
                &build_escrow_settle_tx(
                    &settle_h08.order_id,
                    &settle_h08.shop_id,
                    settle_h08.escrow_debit_vnd,
                    settle_h08.platform_promo_debit_vnd,
                    settle_h08.seller_net_vnd,
                    settle_h08.commission_vnd,
                    settle_h08.shipping_fee_vnd,
                    mp.clone(),
                )
                .unwrap()
            )
            .unwrap());
        let rev = crate::domain::compute_post_settlement_refund_split(
            "ord-h08",
            "shop-h08",
            100_000,
            10_000,
            20_000,
            0,
            0,
            120_000,
            h08_ledger.seller_balance("shop-h08").pending_vnd,
            h08_ledger.seller_balance("shop-h08").available_vnd,
            "pending_release",
        )
        .unwrap();
        let rf_h08 = Uuid::new_v4();
        assert!(h08_ledger
            .post(
                &build_post_settlement_refund_tx(
                    rf_h08,
                    pay_h08,
                    "shop-h08",
                    rev.seller_from_pending_vnd,
                    rev.seller_from_available_vnd,
                    rev.commission_reversal_vnd,
                    rev.shipping_reversal_vnd,
                    "full post-settlement refund",
                    mp.clone(),
                )
                .unwrap()
            )
            .unwrap());
        assert!(h08_ledger
            .post(&build_refund_settle_tx(rf_h08, 120_000, mp))
            .unwrap());
        assert!(h08_ledger.summary().is_balanced);
        assert_eq!(h08_ledger.seller_balance("shop-h08").pending_vnd, 0);
        assert_eq!(h08_ledger.seller_balance("shop-h08").total_earned_vnd, 0);
        assert_eq!(h08_ledger.balance_of(ACCOUNT_PLATFORM_FEE_REVENUE), 0);
        assert_eq!(h08_ledger.balance_of(ACCOUNT_SHIPPING_FEE_PAYABLE), 0);
        assert_eq!(h08_ledger.balance_of(ACCOUNT_ESCROW_LIABILITY), 0);
        assert_eq!(h08_ledger.balance_of(ACCOUNT_REFUND_PAYABLE), 0);
        assert_eq!(h08_ledger.balance_of(ACCOUNT_GATEWAY_CLEARING), 0);

        // AccountType coverage
        assert_eq!(AccountType::parse("ASSET"), AccountType::Asset);
        assert_eq!(AccountType::parse("REVENUE"), AccountType::Revenue);
        assert_eq!(AccountType::parse("EXPENSE"), AccountType::Expense);
        assert_eq!(AccountType::parse("EQUITY"), AccountType::Equity);
        assert_eq!(AccountType::parse("LIABILITY"), AccountType::Liability);
        assert_eq!(AccountType::Expense.as_str(), "EXPENSE");
        assert_eq!(AccountType::Equity.as_str(), "EQUITY");
        assert_eq!(AccountType::Expense.signed_balance(500, 100), 400);
        assert_eq!(AccountType::Equity.signed_balance(100, 500), 400);
    }

    #[test]
    fn test_seller_payout_two_step_workflow_invariants_approve_reject_and_guards() {
        use crate::domain::{
            validate_payout_decision_actor, validate_payout_decision_input,
            validate_payout_idempotency_match, validate_payout_request_input,
            validate_seller_payout_approval_balance, validate_seller_payout_balance,
            DecideSellerPayoutInput, PayoutDecision, RequestSellerPayoutInput, SellerPayoutRecord,
        };
        use chrono::Utc;

        /// In-memory reference harness exercising the exact UC-PAY05 state machine & double-entry
        /// ledger rules (sufficient balance, idempotency replay, 1 PENDING/shop, approve, reject,
        /// double-decide rejection, bank readiness).
        #[derive(Default)]
        struct InMemoryPayoutEngine {
            ledger: InMemoryLedger,
            payouts: Vec<SellerPayoutRecord>,
        }

        impl InMemoryPayoutEngine {
            fn request(
                &mut self,
                input: RequestSellerPayoutInput,
                bank_ready: bool,
            ) -> Result<SellerPayoutRecord> {
                validate_payout_request_input(&input)?;
                let shop = input.shop_id.trim();
                let key = input.idempotency_key.trim();

                if let Some(existing) = self
                    .payouts
                    .iter()
                    .find(|p| p.shop_id == shop && p.idempotency_key == key)
                {
                    validate_payout_idempotency_match(existing, shop, key, input.amount_vnd)?;
                    return Ok(existing.clone());
                }
                if !bank_ready {
                    return Err(PaymentError::BankAccountNotReady(
                        "bank account not verified or locked".into(),
                    ));
                }
                if self
                    .payouts
                    .iter()
                    .any(|p| p.shop_id == shop && p.status == "PENDING")
                {
                    return Err(PaymentError::PayoutPendingExists(
                        "shop already has a pending payout".into(),
                    ));
                }
                let avail = self.ledger.seller_balance(shop).available_vnd;
                let fee_receivable = self.ledger.balance_of(&account_seller_fee_receivable(shop));
                validate_seller_payout_balance(avail, fee_receivable, input.amount_vnd)?;

                let payout = SellerPayoutRecord {
                    id: Uuid::new_v4(),
                    shop_id: shop.to_string(),
                    amount_vnd: input.amount_vnd,
                    bank_name: "Vietcombank".into(),
                    bank_account_masked: "****0123".into(),
                    account_holder_name: "NGUYEN VAN SELLER".into(),
                    status: "PENDING".into(),
                    idempotency_key: key.to_string(),
                    requested_by: input.requested_by_user_id,
                    decided_by: String::new(),
                    reject_reason: String::new(),
                    transfer_ref: String::new(),
                    created_at: Utc::now(),
                    decided_at: None,
                    completed_at: None,
                };
                let draft = build_seller_payout_hold_tx(
                    payout.id,
                    shop,
                    input.amount_vnd,
                    ChannelAttribution::storefront(shop)?,
                )?;
                self.ledger.post(&draft)?;
                self.payouts.push(payout.clone());
                Ok(payout)
            }

            fn decide(&mut self, input: DecideSellerPayoutInput) -> Result<SellerPayoutRecord> {
                let reason = validate_payout_decision_input(&input)?;
                let payout = self
                    .payouts
                    .iter_mut()
                    .find(|p| p.id == input.payout_id)
                    .ok_or_else(|| PaymentError::NotFound("payout not found".into()))?;
                if payout.status != "PENDING" {
                    return Err(PaymentError::FailedPrecondition(format!(
                        "payout {} is already {}",
                        payout.id, payout.status
                    )));
                }
                validate_payout_decision_actor(&payout.requested_by, &input.decided_by_user_id)?;
                let ch = ChannelAttribution::storefront(&payout.shop_id)?;
                let now = Utc::now();
                match input.decision {
                    PayoutDecision::Approve => {
                        let avail = self.ledger.seller_balance(&payout.shop_id).available_vnd;
                        let fee_receivable = self
                            .ledger
                            .balance_of(&account_seller_fee_receivable(&payout.shop_id));
                        validate_seller_payout_approval_balance(avail, fee_receivable)?;
                        let draft = build_seller_payout_approve_tx(
                            payout.id,
                            &payout.shop_id,
                            payout.amount_vnd,
                            ch,
                        )?;
                        self.ledger.post(&draft)?;
                        payout.status = "COMPLETED".into();
                        payout.decided_by = input.decided_by_user_id;
                        payout.transfer_ref = format!("MOCKBANK-{}", Uuid::new_v4());
                        payout.decided_at = Some(now);
                        payout.completed_at = Some(now);
                    }
                    PayoutDecision::Reject => {
                        let draft = build_seller_payout_reject_tx(
                            payout.id,
                            &payout.shop_id,
                            payout.amount_vnd,
                            ch,
                        )?;
                        self.ledger.post(&draft)?;
                        payout.status = "REJECTED".into();
                        payout.decided_by = input.decided_by_user_id;
                        payout.reject_reason = reason;
                        payout.decided_at = Some(now);
                    }
                }
                Ok(payout.clone())
            }
        }

        let mut engine = InMemoryPayoutEngine::default();
        let shop = "shop-payout-test";
        let sf = ChannelAttribution::storefront(shop).unwrap();

        // Seed 500,000 VND VietQR -> settle 450,000 seller net -> release to seller_available.
        let pay_id = Uuid::new_v4();
        engine
            .ledger
            .post(&build_vietqr_confirm_tx(pay_id, 500_000, sf.clone()))
            .unwrap();
        engine
            .ledger
            .post(
                &build_escrow_settle_tx(
                    "ord-p1",
                    shop,
                    500_000,
                    0,
                    450_000,
                    20_000,
                    30_000,
                    sf.clone(),
                )
                .unwrap(),
            )
            .unwrap();
        engine
            .ledger
            .post(&build_escrow_release_tx("ord-p1", shop, 450_000, sf).unwrap())
            .unwrap();

        let bal0 = engine.ledger.seller_balance(shop);
        assert_eq!(bal0.available_vnd, 450_000);
        assert_eq!(bal0.payout_pending_vnd, 0);
        assert_eq!(bal0.total_earned_vnd, 450_000);

        // 1. Unverified / locked bank account -> BankAccountNotReady.
        let bank_err = engine
            .request(
                RequestSellerPayoutInput {
                    shop_id: shop.into(),
                    amount_vnd: 100_000,
                    idempotency_key: "key-bank-unready".into(),
                    requested_by_user_id: "seller-u1".into(),
                },
                false,
            )
            .unwrap_err();
        assert!(matches!(bank_err, PaymentError::BankAccountNotReady(_)));

        // 2. Over-withdrawal -> InsufficientBalance with exact available_vnd.
        let over_err = engine
            .request(
                RequestSellerPayoutInput {
                    shop_id: shop.into(),
                    amount_vnd: 450_001,
                    idempotency_key: "key-over".into(),
                    requested_by_user_id: "seller-u1".into(),
                },
                true,
            )
            .unwrap_err();
        assert!(matches!(
            over_err,
            PaymentError::InsufficientBalance {
                available_vnd: 450_000,
                requested_vnd: 450_001
            }
        ));

        // 3. Valid payout request #1 (200,000 VND) -> PENDING, moves available -> payout_hold.
        let p1 = engine
            .request(
                RequestSellerPayoutInput {
                    shop_id: shop.into(),
                    amount_vnd: 200_000,
                    idempotency_key: "key-p1".into(),
                    requested_by_user_id: "seller-u1".into(),
                },
                true,
            )
            .unwrap();
        assert_eq!(p1.status, "PENDING");
        let bal_after_req1 = engine.ledger.seller_balance(shop);
        assert_eq!(bal_after_req1.available_vnd, 250_000);
        assert_eq!(bal_after_req1.payout_pending_vnd, 200_000);
        assert_eq!(bal_after_req1.total_earned_vnd, 450_000);
        let sum1 = engine.ledger.summary();
        assert!(sum1.is_balanced);
        assert_eq!(sum1.total_debits_vnd, sum1.total_credits_vnd);

        // 4. Duplicate idempotency key -> returns same payout, zero extra ledger entries.
        let p1_replay = engine
            .request(
                RequestSellerPayoutInput {
                    shop_id: shop.into(),
                    amount_vnd: 200_000,
                    idempotency_key: "key-p1".into(),
                    requested_by_user_id: "seller-u1".into(),
                },
                true,
            )
            .unwrap();
        assert_eq!(p1_replay.id, p1.id);
        assert_eq!(engine.ledger.seller_balance(shop).available_vnd, 250_000);
        assert_eq!(
            engine.ledger.seller_balance(shop).payout_pending_vnd,
            200_000
        );

        // 5. Second PENDING payout with new key while p1 is still PENDING -> PayoutPendingExists.
        let pending_err = engine
            .request(
                RequestSellerPayoutInput {
                    shop_id: shop.into(),
                    amount_vnd: 50_000,
                    idempotency_key: "key-p1-second".into(),
                    requested_by_user_id: "seller-u1".into(),
                },
                true,
            )
            .unwrap_err();
        assert!(matches!(pending_err, PaymentError::PayoutPendingExists(_)));

        // 6. Reject without reason -> Validation error; self-decision -> Forbidden.
        let no_reason_err = engine
            .decide(DecideSellerPayoutInput {
                payout_id: p1.id,
                decision: PayoutDecision::Reject,
                reason: "   ".into(),
                decided_by_user_id: "admin-1".into(),
            })
            .unwrap_err();
        assert!(matches!(no_reason_err, PaymentError::Validation(_)));

        let self_decide_err = engine
            .decide(DecideSellerPayoutInput {
                payout_id: p1.id,
                decision: PayoutDecision::Approve,
                reason: String::new(),
                decided_by_user_id: "seller-u1".into(),
            })
            .unwrap_err();
        assert!(matches!(self_decide_err, PaymentError::Forbidden(_)));

        // 7. Reject p1 -> REJECTED, restores available_vnd to 450,000 and clears payout_pending_vnd to 0.
        let p1_rejected = engine
            .decide(DecideSellerPayoutInput {
                payout_id: p1.id,
                decision: PayoutDecision::Reject,
                reason: "Thông tin tài khoản cần rà soát lại".into(),
                decided_by_user_id: "admin-1".into(),
            })
            .unwrap();
        assert_eq!(p1_rejected.status, "REJECTED");
        assert_eq!(
            p1_rejected.reject_reason,
            "Thông tin tài khoản cần rà soát lại"
        );
        assert!(p1_rejected.decided_at.is_some());
        let bal_after_reject = engine.ledger.seller_balance(shop);
        assert_eq!(bal_after_reject.available_vnd, 450_000);
        assert_eq!(bal_after_reject.payout_pending_vnd, 0);
        assert_eq!(bal_after_reject.total_earned_vnd, 450_000);
        assert_eq!(engine.ledger.balance_of(ACCOUNT_GATEWAY_CLEARING), 500_000);
        assert!(engine.ledger.summary().is_balanced);

        // 8. Deciding an already-REJECTED payout a second time -> FailedPrecondition.
        let double_reject = engine
            .decide(DecideSellerPayoutInput {
                payout_id: p1.id,
                decision: PayoutDecision::Approve,
                reason: String::new(),
                decided_by_user_id: "admin-1".into(),
            })
            .unwrap_err();
        assert!(matches!(double_reject, PaymentError::FailedPrecondition(_)));

        // 9. New payout request #2 (300,000 VND) succeeds now that p1 is no longer PENDING -> Approve.
        let p2 = engine
            .request(
                RequestSellerPayoutInput {
                    shop_id: shop.into(),
                    amount_vnd: 300_000,
                    idempotency_key: "key-p2".into(),
                    requested_by_user_id: "seller-u1".into(),
                },
                true,
            )
            .unwrap();
        assert_eq!(engine.ledger.seller_balance(shop).available_vnd, 150_000);
        assert_eq!(
            engine.ledger.seller_balance(shop).payout_pending_vnd,
            300_000
        );

        let p2_approved = engine
            .decide(DecideSellerPayoutInput {
                payout_id: p2.id,
                decision: PayoutDecision::Approve,
                reason: String::new(),
                decided_by_user_id: "accountant-1".into(),
            })
            .unwrap();
        assert_eq!(p2_approved.status, "COMPLETED");
        assert!(p2_approved.transfer_ref.starts_with("MOCKBANK-"));
        assert!(p2_approved.decided_at.is_some());
        let bal_after_approve = engine.ledger.seller_balance(shop);
        assert_eq!(bal_after_approve.available_vnd, 150_000);
        assert_eq!(bal_after_approve.payout_pending_vnd, 0);
        assert_eq!(bal_after_approve.total_earned_vnd, 450_000);
        // gateway_clearing started at 500,000 and paid out 300,000 -> 200,000 remaining.
        assert_eq!(engine.ledger.balance_of(ACCOUNT_GATEWAY_CLEARING), 200_000);
        let final_sum = engine.ledger.summary();
        assert!(final_sum.is_balanced);
        assert_eq!(final_sum.total_debits_vnd, final_sum.total_credits_vnd);

        // 10. Deciding an already-COMPLETED payout a second time -> FailedPrecondition.
        let double_approve = engine
            .decide(DecideSellerPayoutInput {
                payout_id: p2.id,
                decision: PayoutDecision::Reject,
                reason: "too late".into(),
                decided_by_user_id: "accountant-1".into(),
            })
            .unwrap_err();
        assert!(matches!(
            double_approve,
            PaymentError::FailedPrecondition(_)
        ));

        // 11. SEC-07: Another shop reusing the exact same idempotency_key ("key-p1") creates its own payout.
        let shop_b = "shop-payout-test-b";
        let sf_b = ChannelAttribution::storefront(shop_b).unwrap();
        engine
            .ledger
            .post(&build_vietqr_confirm_tx(
                Uuid::new_v4(),
                200_000,
                sf_b.clone(),
            ))
            .unwrap();
        engine
            .ledger
            .post(
                &build_escrow_settle_tx(
                    "ord-pb",
                    shop_b,
                    200_000,
                    0,
                    180_000,
                    10_000,
                    10_000,
                    sf_b.clone(),
                )
                .unwrap(),
            )
            .unwrap();
        engine
            .ledger
            .post(&build_escrow_release_tx("ord-pb", shop_b, 180_000, sf_b).unwrap())
            .unwrap();
        let pb1 = engine
            .request(
                RequestSellerPayoutInput {
                    shop_id: shop_b.into(),
                    amount_vnd: 120_000,
                    idempotency_key: "key-p1".into(),
                    requested_by_user_id: "seller-u2".into(),
                },
                true,
            )
            .unwrap();
        assert_ne!(pb1.id, p1.id);
        assert_eq!(pb1.shop_id, shop_b);
        assert_eq!(pb1.amount_vnd, 120_000);
        assert!(engine.ledger.summary().is_balanced);

        // 12. R1-pay-01: Approving a PENDING payout when outstanding seller_fee_receivable exceeds
        // remaining seller_available MUST be rejected (funds remain in seller_payout_hold until
        // accountant rejects and seller re-requests net of debt).
        let shop_c = "shop-payout-rv1412-01";
        let sf_c = ChannelAttribution::storefront(shop_c).unwrap();
        engine
            .ledger
            .post(&build_vietqr_confirm_tx(
                Uuid::new_v4(),
                500_000,
                sf_c.clone(),
            ))
            .unwrap();
        engine
            .ledger
            .post(
                &build_escrow_settle_tx("ord-pc", shop_c, 500_000, 0, 500_000, 0, 0, sf_c.clone())
                    .unwrap(),
            )
            .unwrap();
        engine
            .ledger
            .post(&build_escrow_release_tx("ord-pc", shop_c, 500_000, sf_c.clone()).unwrap())
            .unwrap();
        let pc1 = engine
            .request(
                RequestSellerPayoutInput {
                    shop_id: shop_c.into(),
                    amount_vnd: 500_000,
                    idempotency_key: "key-pc1".into(),
                    requested_by_user_id: "seller-uc".into(),
                },
                true,
            )
            .unwrap();
        // Book 35,000 VND seller return shipping fee while available=0, pending=0 -> receivable=35k.
        engine
            .ledger
            .post(
                &build_return_shipping_fee_tx(
                    "ret-pc1",
                    "ord-pc",
                    shop_c,
                    35_000,
                    crate::domain::ReturnFeeBearer::Seller,
                    0,
                    0,
                    true,
                    sf_c,
                )
                .unwrap(),
            )
            .unwrap();
        assert_eq!(
            engine
                .ledger
                .balance_of(&account_seller_fee_receivable(shop_c)),
            35_000
        );
        let approve_blocked = engine
            .decide(DecideSellerPayoutInput {
                payout_id: pc1.id,
                decision: PayoutDecision::Approve,
                reason: String::new(),
                decided_by_user_id: "accountant-1".into(),
            })
            .expect_err("R1-pay-01: Approve MUST fail when seller_fee_receivable (35k) > seller_available (0)");
        assert!(matches!(
            approve_blocked,
            PaymentError::PayoutBlockedByFeeDebt {
                available_vnd: 0,
                fee_receivable_vnd: 35_000
            }
        ));
        assert_eq!(
            engine
                .ledger
                .balance_of(&account_seller_payout_hold(shop_c)),
            500_000
        );
        assert_eq!(
            engine
                .ledger
                .balance_of(&account_seller_fee_receivable(shop_c)),
            35_000
        );

        // Reject returns 500k to available -> seller re-requests 465k (net of 35k debt) -> Approve succeeds.
        let pc1_rej = engine
            .decide(DecideSellerPayoutInput {
                payout_id: pc1.id,
                decision: PayoutDecision::Reject,
                reason: "outstanding fee debt".into(),
                decided_by_user_id: "accountant-1".into(),
            })
            .unwrap();
        assert_eq!(pc1_rej.status, "REJECTED");
        let pc2 = engine
            .request(
                RequestSellerPayoutInput {
                    shop_id: shop_c.into(),
                    amount_vnd: 465_000,
                    idempotency_key: "key-pc2".into(),
                    requested_by_user_id: "seller-uc".into(),
                },
                true,
            )
            .unwrap();
        let pc2_ok = engine
            .decide(DecideSellerPayoutInput {
                payout_id: pc2.id,
                decision: PayoutDecision::Approve,
                reason: String::new(),
                decided_by_user_id: "accountant-1".into(),
            })
            .unwrap();
        assert_eq!(pc2_ok.status, "COMPLETED");
        assert_eq!(engine.ledger.seller_balance(shop_c).available_vnd, 35_000);
        assert_eq!(
            engine
                .ledger
                .balance_of(&account_seller_fee_receivable(shop_c)),
            35_000
        );
        assert!(engine.ledger.summary().is_balanced);
    }
}
