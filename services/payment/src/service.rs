use std::collections::{BTreeMap, HashMap, HashSet};
use std::sync::Arc;

use chrono::{DateTime, Duration, NaiveDate, Utc};
use serde::{Deserialize, Serialize};
use serde_json::json;
use sqlx::{PgPool, Postgres, Row, Transaction};
use tokio::sync::broadcast;
use tracing::{error, info, warn};
use uuid::Uuid;

use crate::config::{Config, VietQrMode, ZaloPayMode};
use crate::domain::{
    allocation_buyer_payable_vnd, allocation_needs_order_code_backfill,
    build_payout_decided_event_payload, build_reconciliation_resolved_event_payload_with_context,
    cod_reconcile_mismatch_provider_tx_id, cod_reconcile_provider_tx_id,
    compute_capped_escrow_release_vnd, compute_post_settlement_buyer_fee_clawback_split,
    compute_post_settlement_refund_split, compute_reconciliation_assign_split,
    compute_reconciliation_topup_shortfall, compute_settlement_split, compute_shop_discount_vnd,
    compute_suborder_refund_amount, decide_cod_allocation_reconciliation,
    decide_cod_row_error_action, decide_reconciliation_match_action,
    decide_return_allocation_action, decide_zalopay_cancel_final_state,
    decide_zalopay_expiry_query_error, decide_zalopay_watchdog_deferral,
    decide_zalopay_window_exhausted, effective_large_refund_approval_amount_vnd,
    find_cod_carrier_mismatch, format_seller_ledger_description_with_order_code,
    format_settlement_note_with_masked_account, has_conflicting_succeeded_payment,
    is_address_pending_supersede_idempotency_key, is_address_surcharge_idempotency_key,
    is_address_surcharge_payment, is_online_method, is_payment_already_cancelled_terminal,
    is_reconciliation_topup_idempotency_key, is_reconciliation_topup_payment,
    is_released_escrow_status, late_payment_refund_key, normalize_cod_carrier_code,
    normalize_provider_tx_id, order_cancel_refund_key, order_cancel_surcharge_refund_key,
    order_expiry_candidate_indices, parse_reconciliation_topup_item_id,
    payment_status_eligible_for_settlement, plan_cod_shipping_fee_adjustment, plan_initial_payment,
    plan_reconciliation_refund, reconciliation_channel_matches, reconciliation_overpay_key,
    reconciliation_provider_matches_method, reconciliation_refund_key,
    reconciliation_topup_idempotency_key, reconciliation_topup_order_ref,
    resolve_cod_payment_status, resolve_f11_linkage_target, select_payment_for_group_action,
    should_require_large_refund_approval, utc_to_vn_date,
    validate_address_pending_supersede_create_payment, validate_address_surcharge_create_payment,
    validate_adjust_cod_shipping_fee_input, validate_allocations_sum,
    validate_and_normalize_credentials, validate_cod_fee_adjustment_replay,
    validate_cod_reconciliation_rows, validate_create_refund_eligibility,
    validate_group_can_create_payment, validate_payment_idempotency_match,
    validate_payment_method_eligibility, validate_payout_bank_snapshot_matches,
    validate_payout_decision_actor, validate_payout_decision_input,
    validate_payout_idempotency_match, validate_payout_request_input,
    validate_reconciliation_provider_tx_accountable, validate_record_return_shipping_fee,
    validate_refund_bank_account, validate_refund_idempotency_match,
    validate_resolve_reconciliation_idempotency_match, validate_seller_payout_approval_balance,
    validate_seller_payout_balance, validate_set_fee_config,
    validate_settle_refund_idempotency_match, validate_suborder_refund_cap,
    validate_supersede_allocation_parity_with_mode, validate_supersede_previous_payments_with_mode,
    validate_surcharge_group_can_create_payment, validate_update_payment_method_config,
    vn_day_utc_bounds, vn_today, zalopay_late_sweep_backoff, AdjustCodShippingFeeInput,
    AdjustCodShippingFeeOutput, AssignAmountSplit, AwaitingTopupInfo, ChannelAttribution,
    CodAllocationMatchDecision, CodFeeAdjustmentRecord, CodReconciliationRowInput,
    CodRowErrorAction, CreatePaymentInput, CreateRefundInput, CreateRefundOutput,
    DecideRefundApprovalInput, DecideSellerPayoutInput, F11AllocationLinkageMeta,
    GetFeeConfigFilter, GetFeeConfigResult, GetReconciliationRunItemsResult, GroupPaymentSelection,
    ImportCodReconciliationInput, ListReconciliationQueueResult, ListReconciliationRunsFilter,
    ListReconciliationRunsResult, ListRefundsFilter, ListRefundsResult, ListSellerLedgerFilter,
    ListSellerLedgerResult, ListSellerPayoutsFilter, ListSellerPayoutsResult,
    PaymentFeeConfigRecord, PaymentMethod, PaymentMethodConfigRecord, PaymentRecord,
    PaymentSseEvent, PaymentWithAllocations, PayoutDecision, PostSettlementRefundSplit,
    ProviderTxAccountingState, ReconciliationActionKind, ReconciliationDecision,
    ReconciliationItemRecord, ReconciliationQueueItem, ReconciliationRefundPlan,
    ReconciliationReport, ReconciliationResolvedContext, ReconciliationRunRecord,
    RecordReturnShippingFeeInput, RecordReturnShippingFeeOutput, RefundRecord,
    RequestSellerPayoutInput, ResolveReconciliationInput, ResolveReconciliationOutput,
    ReturnAllocationAction, ReturnFeeBearer, SalesChannel, SellerLedgerAccountFilter,
    SellerLedgerEntryRecord, SellerPayoutRecord, SetFeeConfigInput, SettleRefundInput,
    SettleRefundOutput, ShopAllocationRecord, SubmitRefundBankAccountInput, SupersedeParityMode,
    UpdatePaymentMethodConfigInput, ZaloPayCancelFinalStateAction, ZaloPayExpiryQueryErrorDecision,
    ZaloPayWatchdogDeferralAction, ZaloPayWatchdogDeferralKind, ZaloPayWindowExhaustedDecision,
    COD_RECONCILE_DEADLOCK_MAX_RETRIES, ERR_COD_ALREADY_COLLECTED, EVENT_PAYMENT_PAYOUT_DECIDED,
    EVENT_PAYMENT_RECONCILIATION_RESOLVED, PROVIDER_FINAL_STATUS_AMOUNT_MISMATCH,
    PROVIDER_FINAL_STATUS_LATE_REFUND_QUEUED, PROVIDER_FINAL_STATUS_MANUAL_REVIEW,
    PROVIDER_FINAL_STATUS_NOT_PAID, PROVIDER_FINAL_STATUS_PAID_CONFIRMED, PROVIDER_SHOP_DIRECT,
    REFUND_PROVIDER_STATUS_FAILED, REFUND_PROVIDER_STATUS_PENDING,
    REFUND_PROVIDER_STATUS_PROCESSING, REFUND_PROVIDER_STATUS_SUCCEEDED,
    ZALOPAY_DEFAULT_EXPIRY_MINUTES, ZALOPAY_EXPIRY_QUERY_MAX_ATTEMPTS,
    ZALOPAY_EXPIRY_QUERY_MIN_COOLDOWN_SECS,
};
use crate::error::{PaymentError, Result};
use crate::ledger::{
    self, build_buyer_return_shipping_fee_tx, build_cod_collect_tx, build_cod_reconcile_tx,
    build_combined_buyer_return_shipping_fee_tx, build_direct_refund_tx,
    build_direct_return_fee_tx, build_direct_settle_tx, build_escrow_release_tx,
    build_escrow_settle_tx_with_fee_offset, build_late_payment_refund_tx,
    build_post_settlement_refund_tx, build_reconciliation_refund_tx, build_refund_settle_tx,
    build_refund_tx, build_return_shipping_fee_tx, build_seller_payout_approve_tx,
    build_seller_payout_hold_tx, build_seller_payout_reject_tx, build_vietqr_confirm_tx,
    build_zalopay_confirm_tx, return_shipping_fee_tx_description, LedgerSummary, SellerBalance,
};
use crate::metrics::Metrics;
use crate::secretbox::{mask_credential_last4, SecretBox};
use crate::telemetry::{mask_bank_account, mask_secret};
use crate::user_bank::{GrpcUserBankProvider, PayoutBankAccountProvider};
use crate::vietqr::{
    build_shop_direct_intent, extract_occurred_at_from_json, parse_provider_timestamp,
    shop_account_in_qr, shop_account_qr_base, ProviderTransaction, VietQrAdapter,
    VietQrCredentialsOverride, VietQrIntent,
};
use crate::webhook_security::{
    decide_webhook_action, IncomingWebhookPayload, ShopTransfer, WebhookDecision,
    WebhookEventStatus,
};
use crate::zalopay::{
    check_server_time_window, generate_app_trans_id, generate_m_refund_id,
    is_zalopay_refund_transient_sub_code, m_refund_id_matches_vn_day,
    rotate_m_refund_id_for_vn_day, validate_zalopay_pay_url, verify_callback, ZaloPayAdapter,
    ZaloPayCallbackData, ZaloPayCallbackRequest, ZaloPayCreateOrderInput,
    ZaloPayCredentialsOverride, ZaloPayRefundInput, ZALOPAY_CALLBACK_RETURN_INVALID_MAC,
    ZALOPAY_CALLBACK_RETURN_RETRY, ZALOPAY_CALLBACK_RETURN_SUCCESS, ZALOPAY_RETURN_FAIL,
    ZALOPAY_RETURN_PROCESSING, ZALOPAY_RETURN_SUCCESS,
};

/// `payments.provider_tx_id` prefix of transfers confirmed by the receiving shop itself.
const SHOP_CONFIRM_TX_PREFIX: &str = "shop-confirm:";
/// `provider_tx_id` of a direct payment that SePay saw arriving on the shop's account.
const SHOP_SEPAY_TX_PREFIX: &str = "shop-sepay:";

pub const FEE_CONFIG_ACTIVE_BY_METHOD_SQL: &str = r#"
SELECT id, seq, payment_method, fee_bps, effective_from, created_by, note, created_at
FROM payment_fee_configs
WHERE payment_method = $1
  AND effective_from <= $2
ORDER BY payment_method ASC, effective_from DESC, seq DESC
LIMIT 1
"#;

pub const FEE_CONFIG_ACTIVE_ALL_SQL: &str = r#"
SELECT DISTINCT ON (payment_method)
    id, seq, payment_method, fee_bps, effective_from, created_by, note, created_at
FROM payment_fee_configs
WHERE effective_from <= $1
ORDER BY payment_method ASC, effective_from DESC, seq DESC
"#;

pub const FEE_CONFIG_HISTORY_BY_METHOD_SQL: &str = r#"
SELECT id, seq, payment_method, fee_bps, effective_from, created_by, note, created_at
FROM payment_fee_configs
WHERE payment_method = $1
ORDER BY payment_method ASC, effective_from DESC, seq DESC
"#;

pub const FEE_CONFIG_HISTORY_ALL_SQL: &str = r#"
SELECT id, seq, payment_method, fee_bps, effective_from, created_by, note, created_at
FROM payment_fee_configs
ORDER BY effective_from DESC, seq DESC
"#;

/// Timeout (10 minutes) after which a `cod_file` reconciliation run still in `'running'`
/// state is considered stranded (e.g. abrupt process shutdown) and swept to `'failed'`.
pub const STALE_COD_RECONCILIATION_RUN_TIMEOUT_SECS: i64 = 600;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WebhookProcessResult {
    pub status: String,
    pub provider_tx_id: String,
    pub payment_id: Option<Uuid>,
    pub duplicate: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EscrowReleaseResult {
    pub order_id: String,
    pub released: bool,
    pub released_amount_vnd: i64,
    pub already_released: bool,
}

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct ZaloPayLateSweepStats {
    pub claimed: usize,
    pub late_refunds_queued: usize,
    pub amount_mismatches: usize,
    pub concluded_not_paid: usize,
    pub retried: usize,
    pub escalated_manual_review: usize,
}

#[derive(Debug, Clone, sqlx::FromRow)]
struct ZaloPayLateSweepRow {
    id: Uuid,
    order_group_id: String,
    order_id: String,
    provider: String,
    amount_vnd: i64,
    provider_order_code: String,
    expires_at: Option<DateTime<Utc>>,
    created_at: DateTime<Utc>,
    provider_check_attempts: i32,
}

/// Result of processing a `POST /webhooks/zalopay` callback (F2, F2-bis, F5).
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ZaloPayCallbackOutcome {
    Confirmed {
        payment_id: Uuid,
        provider_tx_id: String,
    },
    Duplicate {
        payment_id: Option<Uuid>,
        provider_tx_id: String,
    },
    QueuedReconciliation {
        payment_id: Option<Uuid>,
        provider_tx_id: String,
        reason: String,
    },
    LateRefundQueued {
        payment_id: Uuid,
        provider_tx_id: String,
        reason: String,
    },
    Ignored {
        reason: String,
    },
    InvalidMac,
    Rejected {
        reason: String,
    },
    RetryableError {
        reason: String,
    },
}

impl ZaloPayCallbackOutcome {
    /// Returns the exact ZaloPay callback response `(return_code, return_message)` per F2-bis:
    /// `1` (success / duplicate / queued / terminal ignore), `-1` (invalid MAC / rejected),
    /// `0` (temporary error / processing so ZaloPay retries up to 3x).
    pub fn zalopay_return_code(&self) -> (i32, &'static str) {
        match self {
            Self::Confirmed { .. } => (ZALOPAY_CALLBACK_RETURN_SUCCESS, "success"),
            Self::Duplicate { .. } => (ZALOPAY_CALLBACK_RETURN_SUCCESS, "success"),
            Self::QueuedReconciliation { .. } => (ZALOPAY_CALLBACK_RETURN_SUCCESS, "success"),
            Self::LateRefundQueued { .. } => (ZALOPAY_CALLBACK_RETURN_SUCCESS, "success"),
            Self::Ignored { .. } => (ZALOPAY_CALLBACK_RETURN_SUCCESS, "success"),
            Self::InvalidMac => (ZALOPAY_CALLBACK_RETURN_INVALID_MAC, "mac not equal"),
            Self::Rejected { .. } => (ZALOPAY_CALLBACK_RETURN_INVALID_MAC, "rejected"),
            Self::RetryableError { .. } => (ZALOPAY_CALLBACK_RETURN_RETRY, "retry"),
        }
    }
}

#[derive(Clone)]
pub struct PaymentService {
    pool: PgPool,
    config: Config,
    vietqr: VietQrAdapter,
    zalopay: ZaloPayAdapter,
    bank_provider: Arc<dyn PayoutBankAccountProvider>,
    secret_box: Option<SecretBox>,
    metrics: Metrics,
    sse_tx: broadcast::Sender<PaymentSseEvent>,
}

impl PaymentService {
    pub fn new(pool: PgPool, config: Config, metrics: Metrics) -> Self {
        let vietqr = VietQrAdapter::from_config(&config);
        let zalopay = ZaloPayAdapter::from_config(&config)
            .expect("valid ZaloPayConfig when constructing PaymentService");
        let bank_provider: Arc<dyn PayoutBankAccountProvider> =
            Arc::new(GrpcUserBankProvider::new(
                config.user_grpc_addr.clone(),
                config.service_jwt_private_key.clone(),
            ));
        let secret_box = if config.payment_credentials_key.trim().is_empty() {
            None
        } else {
            SecretBox::from_base64(&config.payment_credentials_key, "PAYMENT_CREDENTIALS_KEY").ok()
        };
        let (sse_tx, _) = broadcast::channel(512);
        Self {
            pool,
            config,
            vietqr,
            zalopay,
            bank_provider,
            secret_box,
            metrics,
            sse_tx,
        }
    }

    /// Replaces the credential encryption box (used in tests for key-rotation / wrong-key checks).
    pub fn with_secret_box(mut self, secret_box: Option<SecretBox>) -> Self {
        self.secret_box = secret_box;
        self
    }

    /// Replaces the ZaloPay adapter (used by tests to inject controllable `MockZaloPay` outcomes).
    pub fn with_zalopay(mut self, zalopay: ZaloPayAdapter) -> Self {
        self.zalopay = zalopay;
        self
    }

    /// Replaces the user bank-account provider (used by tests to inject deterministic bank states).
    pub fn with_bank_provider(mut self, provider: Arc<dyn PayoutBankAccountProvider>) -> Self {
        self.bank_provider = provider;
        self
    }

    pub fn pool(&self) -> &PgPool {
        &self.pool
    }

    pub fn config(&self) -> &Config {
        &self.config
    }

    pub fn metrics(&self) -> &Metrics {
        &self.metrics
    }

    pub fn vietqr(&self) -> &VietQrAdapter {
        &self.vietqr
    }

    pub fn zalopay(&self) -> &ZaloPayAdapter {
        &self.zalopay
    }

    /// Decrypts stored DB credentials for `method` when `PAYMENT_CREDENTIALS_KEY` is configured
    /// and ciphertext exists in `payment_method_configs` (UC-A13).
    /// Reads directly from PostgreSQL without stale caching so key rotations take effect
    /// immediately across all replicas. Fails closed if stored ciphertext cannot be decrypted.
    async fn load_db_credentials_map(
        &self,
        method: &str,
    ) -> Result<Option<BTreeMap<String, String>>> {
        let Some(ref secret_box) = self.secret_box else {
            return Ok(None);
        };
        type EncryptedCredentialsRow = (Option<Vec<u8>>, Option<Vec<u8>>);
        let row: Option<EncryptedCredentialsRow> = sqlx::query_as(
            r#"
            SELECT credentials_ciphertext, credentials_nonce
            FROM payment_method_configs
            WHERE method = $1
            "#,
        )
        .bind(method)
        .fetch_optional(&self.pool)
        .await?;
        match row {
            Some((Some(ct), Some(nonce))) => {
                let map = secret_box.decrypt_credentials_map(method, &ct, &nonce)?;
                Ok(Some(map))
            }
            _ => Ok(None),
        }
    }

    /// Returns a `VietQrAdapter` with decrypted DB credentials overlaid on env defaults (DB > env).
    pub async fn effective_vietqr(&self) -> Result<VietQrAdapter> {
        if let Some(map) = self.load_db_credentials_map("VIETQR").await? {
            return Ok(self
                .vietqr
                .with_credentials(&VietQrCredentialsOverride::from_db_map(&map)));
        }
        Ok(self.vietqr.clone())
    }

    /// Returns a `ZaloPayAdapter` with decrypted DB credentials overlaid on env defaults (DB > env).
    pub async fn effective_zalopay(&self) -> Result<ZaloPayAdapter> {
        if let Some(map) = self.load_db_credentials_map("ZALOPAY").await? {
            return Ok(self
                .zalopay
                .with_credentials(&ZaloPayCredentialsOverride::from_db_map(&map)));
        }
        Ok(self.zalopay.clone())
    }

    /// Returns safe, redacted credential status and per-key last-4 previews for admin views
    /// (`payment_methods.read` / `UpdatePaymentMethodConfig`, UC-A13).
    /// DB previews override env previews per key; plaintext secrets are NEVER returned.
    pub fn method_credentials_view(
        &self,
        rec: &PaymentMethodConfigRecord,
    ) -> (bool, String, HashMap<String, String>) {
        let db_previews = &rec.credential_previews.0;
        let mut previews: HashMap<String, String> = HashMap::new();
        let method_upper = rec.method.trim().to_ascii_uppercase();

        let (base_configured, base_preview) = self.method_credentials_info(&method_upper);

        match method_upper.as_str() {
            "COD" => (true, String::new(), previews),
            "VIETQR" => {
                match self.config.vietqr_mode {
                    VietQrMode::PayOs => {
                        if !self.config.payos_client_id.trim().is_empty() {
                            previews.insert(
                                "client_id".to_string(),
                                mask_credential_last4(&self.config.payos_client_id),
                            );
                        }
                        if !self.config.payos_api_key.trim().is_empty() {
                            previews.insert(
                                "api_key".to_string(),
                                mask_credential_last4(&self.config.payos_api_key),
                            );
                        }
                        if !self.config.payos_checksum_key.trim().is_empty() {
                            previews.insert(
                                "checksum_key".to_string(),
                                mask_credential_last4(&self.config.payos_checksum_key),
                            );
                        }
                    }
                    VietQrMode::Sepay => {
                        if !self.config.sepay_api_token.trim().is_empty() {
                            previews.insert(
                                "api_token".to_string(),
                                mask_credential_last4(&self.config.sepay_api_token),
                            );
                        }
                    }
                    VietQrMode::Mock | VietQrMode::Shop => {}
                }
                for (k, v) in db_previews {
                    previews.insert(k.clone(), v.clone());
                }
                let configured = match self.config.vietqr_mode {
                    VietQrMode::Mock | VietQrMode::Shop => true,
                    VietQrMode::PayOs => {
                        previews.contains_key("client_id")
                            && previews.contains_key("api_key")
                            && previews.contains_key("checksum_key")
                    }
                    VietQrMode::Sepay => previews.contains_key("api_token"),
                };
                let summary = if db_previews.is_empty() {
                    base_preview
                } else {
                    let mut parts: Vec<String> = db_previews
                        .iter()
                        .map(|(k, v)| format!("{k}={v}"))
                        .collect();
                    parts.sort();
                    format!(
                        "mode={} (db) {}",
                        self.config.vietqr_mode.as_str(),
                        parts.join(" ")
                    )
                };
                (configured, summary, previews)
            }
            "ZALOPAY" => {
                if let Some(id) = self.zalopay.config().app_id.filter(|&v| v > 0) {
                    previews.insert("app_id".to_string(), mask_credential_last4(&id.to_string()));
                }
                if !self.zalopay.config().key1.trim().is_empty() {
                    previews.insert(
                        "key1".to_string(),
                        mask_credential_last4(&self.zalopay.config().key1),
                    );
                }
                if !self.zalopay.config().key2.trim().is_empty() {
                    previews.insert(
                        "key2".to_string(),
                        mask_credential_last4(&self.zalopay.config().key2),
                    );
                }
                for (k, v) in db_previews {
                    previews.insert(k.clone(), v.clone());
                }
                let configured = match self.zalopay.mode() {
                    ZaloPayMode::Mock => true,
                    ZaloPayMode::Sandbox => {
                        previews.contains_key("app_id")
                            && previews.contains_key("key1")
                            && previews.contains_key("key2")
                    }
                };
                let summary = if db_previews.is_empty() {
                    base_preview
                } else {
                    let mut parts: Vec<String> = db_previews
                        .iter()
                        .map(|(k, v)| format!("{k}={v}"))
                        .collect();
                    parts.sort();
                    format!(
                        "mode={} (db) {}",
                        self.zalopay.mode().as_str(),
                        parts.join(" ")
                    )
                };
                (configured, summary, previews)
            }
            _ => (base_configured, base_preview, previews),
        }
    }

    /// Returns safe, redacted credential status for admin payment-method config views (F1/F6).
    /// Never exposes plaintext keys, tokens, or secrets.
    pub fn method_credentials_info(&self, method: &str) -> (bool, String) {
        match method.trim().to_ascii_uppercase().as_str() {
            "COD" => (true, String::new()),
            "VIETQR" => match self.config.vietqr_mode {
                VietQrMode::Shop => (true, "mode=shop".to_string()),
                VietQrMode::Mock => (
                    true,
                    format!(
                        "mode=mock bank={} acc={}",
                        self.config.vietqr_bank_bin,
                        mask_bank_account(&self.config.vietqr_account_no)
                    ),
                ),
                VietQrMode::PayOs => {
                    let configured = !self.config.payos_client_id.trim().is_empty()
                        && !self.config.payos_api_key.trim().is_empty()
                        && !self.config.payos_checksum_key.trim().is_empty();
                    let preview = if configured {
                        format!(
                            "mode=payos client_id={}",
                            mask_secret(&self.config.payos_client_id)
                        )
                    } else {
                        "mode=payos (unconfigured)".to_string()
                    };
                    (configured, preview)
                }
                VietQrMode::Sepay => {
                    let configured = !self.config.sepay_api_token.trim().is_empty();
                    let preview = if configured {
                        format!(
                            "mode=sepay bank={} token={}",
                            self.config.sepay_bank_code,
                            mask_secret(&self.config.sepay_api_token)
                        )
                    } else {
                        "mode=sepay (unconfigured)".to_string()
                    };
                    (configured, preview)
                }
            },
            "ZALOPAY" => match self.zalopay.mode() {
                ZaloPayMode::Mock => (
                    true,
                    format!(
                        "mode=mock app_id={} key1={} key2={}",
                        self.zalopay.config().effective_app_id().unwrap_or(1),
                        mask_secret(self.zalopay.effective_key1()),
                        mask_secret(self.zalopay.effective_key2())
                    ),
                ),
                ZaloPayMode::Sandbox => {
                    let configured = self.zalopay.config().credentials_configured();
                    let preview = if configured {
                        format!(
                            "mode=sandbox {}",
                            self.zalopay.config().credential_preview()
                        )
                    } else {
                        "mode=sandbox (unconfigured)".to_string()
                    };
                    (configured, preview)
                }
            },
            _ => (false, String::new()),
        }
    }

    /// Reads `payment_method_configs` directly from PostgreSQL without caching (F6 / UC-A13).
    pub async fn get_payment_method_configs(
        &self,
        method_filter: Option<PaymentMethod>,
    ) -> Result<Vec<PaymentMethodConfigRecord>> {
        let rows = if let Some(method) = method_filter {
            sqlx::query_as::<_, PaymentMethodConfigRecord>(
                r#"
                SELECT method, enabled, min_order_vnd, max_order_vnd, expiry_minutes,
                       version, note, updated_by, updated_at,
                       credential_previews, credentials_updated_at
                FROM payment_method_configs
                WHERE method = $1
                "#,
            )
            .bind(method.as_str())
            .fetch_all(&self.pool)
            .await?
        } else {
            sqlx::query_as::<_, PaymentMethodConfigRecord>(
                r#"
                SELECT method, enabled, min_order_vnd, max_order_vnd, expiry_minutes,
                       version, note, updated_by, updated_at,
                       credential_previews, credentials_updated_at
                FROM payment_method_configs
                ORDER BY
                    CASE method
                        WHEN 'COD' THEN 1
                        WHEN 'VIETQR' THEN 2
                        WHEN 'ZALOPAY' THEN 3
                        ELSE 99
                    END
                "#,
            )
            .fetch_all(&self.pool)
            .await?
        };
        Ok(rows)
    }

    /// Updates a payment method configuration with optimistic locking (`expected_version`),
    /// prevents disabling the last remaining enabled payment method (F6/F7), and optionally
    /// encrypts write-only gateway credentials with AES-256-GCM + fresh random nonce (UC-A13).
    pub async fn update_payment_method_config(
        &self,
        input: UpdatePaymentMethodConfigInput,
    ) -> Result<PaymentMethodConfigRecord> {
        validate_update_payment_method_config(&input)?;
        let normalized_creds =
            validate_and_normalize_credentials(input.method, &input.credentials)?;
        let target_method = input.method.as_str();
        let note = input.note.trim().to_string();
        let updated_by = input.updated_by.trim().to_string();

        if !normalized_creds.is_empty() && self.secret_box.is_none() {
            return Err(PaymentError::ServiceUnavailable(
                "CREDENTIALS_ENCRYPTION_UNAVAILABLE: PAYMENT_CREDENTIALS_KEY is not configured"
                    .to_string(),
            ));
        }

        let mut tx = self.pool.begin().await?;

        // Lock all payment_method_configs rows in deterministic alphabetical order so two
        // concurrent disables of the last two enabled methods can NEVER both succeed (F7).
        let all_configs = sqlx::query_as::<_, PaymentMethodConfigRecord>(
            r#"
            SELECT method, enabled, min_order_vnd, max_order_vnd, expiry_minutes,
                   version, note, updated_by, updated_at,
                   credential_previews, credentials_updated_at
            FROM payment_method_configs
            ORDER BY method ASC
            FOR UPDATE
            "#,
        )
        .fetch_all(&mut *tx)
        .await?;

        let Some(current) = all_configs.iter().find(|c| c.method == target_method) else {
            return Err(PaymentError::NotFound(format!(
                "payment method config '{target_method}' not found"
            )));
        };

        if current.version != input.expected_version {
            return Err(PaymentError::FailedPrecondition(format!(
                "VERSION_CONFLICT: expected version {}, current version {} for {}",
                input.expected_version, current.version, target_method
            )));
        }

        if !input.enabled {
            let other_enabled_count = all_configs
                .iter()
                .filter(|c| c.method != target_method && c.enabled)
                .count();
            if other_enabled_count == 0 {
                return Err(PaymentError::Validation(
                    "cannot disable the last enabled payment method".to_string(),
                ));
            }
        }

        let updated_keys: Vec<String> = normalized_creds.keys().cloned().collect();
        let updated = if !normalized_creds.is_empty() {
            let secret_box = self.secret_box.as_ref().ok_or_else(|| {
                PaymentError::ServiceUnavailable(
                    "CREDENTIALS_ENCRYPTION_UNAVAILABLE: PAYMENT_CREDENTIALS_KEY is not configured"
                        .to_string(),
                )
            })?;

            let existing_enc: (Option<Vec<u8>>, Option<Vec<u8>>) = sqlx::query_as(
                r#"
                SELECT credentials_ciphertext, credentials_nonce
                FROM payment_method_configs
                WHERE method = $1
                "#,
            )
            .bind(target_method)
            .fetch_one(&mut *tx)
            .await?;

            let mut merged = match existing_enc {
                (Some(ct), Some(nonce)) => {
                    secret_box.decrypt_credentials_map(target_method, &ct, &nonce)?
                }
                _ => BTreeMap::new(),
            };
            for (k, v) in normalized_creds {
                merged.insert(k, v);
            }

            let previews: BTreeMap<String, String> = merged
                .iter()
                .map(|(k, v)| (k.clone(), mask_credential_last4(v)))
                .collect();
            let (ciphertext, nonce) = secret_box.encrypt_credentials_map(target_method, &merged)?;

            let row = sqlx::query_as::<_, PaymentMethodConfigRecord>(
                r#"
                UPDATE payment_method_configs
                SET enabled = $1,
                    min_order_vnd = $2,
                    max_order_vnd = $3,
                    expiry_minutes = $4,
                    note = $5,
                    updated_by = $6,
                    updated_at = NOW(),
                    version = version + 1,
                    credentials_ciphertext = $7,
                    credentials_nonce = $8,
                    credential_previews = $9,
                    credentials_updated_at = NOW(),
                    credentials_updated_by = $6
                WHERE method = $10 AND version = $11
                RETURNING method, enabled, min_order_vnd, max_order_vnd, expiry_minutes,
                          version, note, updated_by, updated_at,
                          credential_previews, credentials_updated_at
                "#,
            )
            .bind(input.enabled)
            .bind(input.min_order_vnd)
            .bind(input.max_order_vnd)
            .bind(input.expiry_minutes)
            .bind(&note)
            .bind(&updated_by)
            .bind(&ciphertext)
            .bind(nonce.as_slice())
            .bind(sqlx::types::Json(&previews))
            .bind(target_method)
            .bind(input.expected_version)
            .fetch_optional(&mut *tx)
            .await?
            .ok_or_else(|| {
                PaymentError::FailedPrecondition(format!(
                    "VERSION_CONFLICT: concurrent modification for {target_method}"
                ))
            })?;

            // Write-only audit log inside the same transaction (who, when, gateway, key names — NEVER values).
            sqlx::query(
                r#"
                INSERT INTO payment_credential_audit_logs (
                    method, updated_by, updated_keys, credential_previews
                )
                VALUES ($1, $2, $3, $4)
                "#,
            )
            .bind(target_method)
            .bind(&updated_by)
            .bind(&updated_keys)
            .bind(sqlx::types::Json(&previews))
            .execute(&mut *tx)
            .await?;

            row
        } else {
            sqlx::query_as::<_, PaymentMethodConfigRecord>(
                r#"
                UPDATE payment_method_configs
                SET enabled = $1,
                    min_order_vnd = $2,
                    max_order_vnd = $3,
                    expiry_minutes = $4,
                    note = $5,
                    updated_by = $6,
                    updated_at = NOW(),
                    version = version + 1
                WHERE method = $7 AND version = $8
                RETURNING method, enabled, min_order_vnd, max_order_vnd, expiry_minutes,
                          version, note, updated_by, updated_at,
                          credential_previews, credentials_updated_at
                "#,
            )
            .bind(input.enabled)
            .bind(input.min_order_vnd)
            .bind(input.max_order_vnd)
            .bind(input.expiry_minutes)
            .bind(&note)
            .bind(&updated_by)
            .bind(target_method)
            .bind(input.expected_version)
            .fetch_optional(&mut *tx)
            .await?
            .ok_or_else(|| {
                PaymentError::FailedPrecondition(format!(
                    "VERSION_CONFLICT: concurrent modification for {target_method}"
                ))
            })?
        };

        tx.commit().await?;
        info!(
            method = target_method,
            enabled = updated.enabled,
            min_order_vnd = updated.min_order_vnd,
            max_order_vnd = updated.max_order_vnd,
            expiry_minutes = updated.expiry_minutes,
            version = updated.version,
            updated_by = %updated.updated_by,
            credentials_updated = !updated_keys.is_empty(),
            updated_credential_keys = ?updated_keys,
            credentials_updated_at = ?updated.credentials_updated_at,
            "payment method configuration updated"
        );
        Ok(updated)
    }

    pub fn subscribe_sse(&self) -> broadcast::Receiver<PaymentSseEvent> {
        self.sse_tx.subscribe()
    }

    pub async fn check_ready(&self) -> Result<()> {
        sqlx::query_scalar::<_, i32>("SELECT 1")
            .fetch_one(&self.pool)
            .await?;
        Ok(())
    }

    fn emit_sse(&self, payment: &PaymentRecord) {
        let _ = self.sse_tx.send(PaymentSseEvent {
            payment_id: payment.id,
            order_group_id: payment.order_group_id.clone(),
            order_id: payment.order_id.clone(),
            status: payment.status.clone(),
            amount_vnd: payment.amount_vnd,
            provider_tx_id: payment.provider_tx_id.clone(),
            updated_at: payment.updated_at,
        });
    }

    /// Creates a COD or VietQR payment intent.
    /// - Idempotent when `idempotency_key` matches an existing payment with identical caller & params.
    /// - Implements UC-B25 (retry / change method): supersedes any existing `pending` payment for the
    ///   same `order_id` or `order_group_id`; rejects if already succeeded/refunded or terminal.
    /// - For COD (`amount_vnd > 0`): starts in `pending` / `awaiting_collection` with NO ledger
    ///   posting until delivery (`order.delivered`) or completion (`order.completed` / `ReleaseEscrow`).
    /// - For 0 VND fully-subsidized orders: starts in `succeeded` / `held` with no QR and no clearing tx.
    /// - For VietQR (`amount_vnd > 0`): generates QR link/payload via VietQrAdapter with 15-minute default expiry.
    pub async fn create_payment(
        &self,
        input: CreatePaymentInput,
    ) -> Result<PaymentWithAllocations> {
        let order_group_id = if !input.order_group_id.trim().is_empty() {
            input.order_group_id.trim().to_string()
        } else {
            input.order_id.trim().to_string()
        };
        let order_id = if !input.order_id.trim().is_empty() {
            input.order_id.trim().to_string()
        } else {
            order_group_id.clone()
        };

        if order_id.is_empty() {
            return Err(PaymentError::Validation(
                "order_group_id or order_id is required".to_string(),
            ));
        }
        if input.user_id.trim().is_empty() {
            return Err(PaymentError::Validation("user_id is required".to_string()));
        }

        // UC-A14: `reconciliation-topup:` payments are reserved exclusively for
        // `ResolveReconciliationItem(REQUEST_TOPUP)` and cannot be created via external `CreatePayment`.
        if is_reconciliation_topup_idempotency_key(input.idempotency_key.as_deref())
            || order_id.starts_with(crate::domain::RECONCILIATION_TOPUP_IDEMPOTENCY_PREFIX)
            || order_group_id.starts_with(crate::domain::RECONCILIATION_TOPUP_IDEMPOTENCY_PREFIX)
        {
            return Err(PaymentError::Validation(
                "reconciliation-topup prefix is reserved for internal reconciliation top-up requests"
                    .to_string(),
            ));
        }

        // UC-B26: Validate prepaid address-change surcharge and pending-supersede idempotency keys.
        validate_address_surcharge_create_payment(
            input.idempotency_key.as_deref(),
            input.method,
            input.amount_vnd,
            input.supersede_previous,
        )?;
        validate_address_pending_supersede_create_payment(
            input.idempotency_key.as_deref(),
            input.method,
            input.amount_vnd,
            input.supersede_previous,
        )?;
        let is_surcharge = is_address_surcharge_idempotency_key(input.idempotency_key.as_deref());
        let supersede_mode =
            if is_address_pending_supersede_idempotency_key(input.idempotency_key.as_deref()) {
                SupersedeParityMode::AddressPendingFeeChange
            } else {
                SupersedeParityMode::Strict
            };

        // Validate R1 money model: amount_vnd >= 0 and sum(R + Ship - D) == amount_vnd
        validate_allocations_sum(input.amount_vnd, &input.shop_allocations)?;
        let channel =
            ChannelAttribution::from_parts(&input.sales_channel, &input.storefront_shop_id)?;
        channel.validate_allocations(&input.shop_allocations)?;
        let initial_plan = plan_initial_payment(input.method, input.amount_vnd)?;

        // Fast idempotency check before external VietQR call (P0-2: verify caller & params match)
        if let Some(ref key) = input.idempotency_key {
            if !key.trim().is_empty() {
                if let Some(existing) = sqlx::query_as::<_, PaymentRecord>(
                    "SELECT * FROM payments WHERE idempotency_key = $1",
                )
                .bind(key)
                .fetch_optional(&self.pool)
                .await?
                {
                    validate_payment_idempotency_match(
                        &existing,
                        &input.user_id,
                        &order_group_id,
                        input.amount_vnd,
                        input.method,
                    )?;
                    if ChannelAttribution::from_db(
                        &existing.sales_channel,
                        &existing.storefront_shop_id,
                    ) != channel
                    {
                        return Err(PaymentError::Conflict(
                            "idempotency_key already used with different payment parameters"
                                .to_string(),
                        ));
                    }
                    let allocations = fetch_allocations_pool(&self.pool, existing.id).await?;
                    let awaiting_topup = fetch_awaiting_topup_pool(&self.pool, &existing).await?;
                    return Ok(PaymentWithAllocations {
                        payment: existing,
                        allocations,
                        awaiting_topup,
                    });
                }
            }
        }

        // F6/F7: Load payment_method_configs directly from DB (fail closed if unreadable/missing).
        let method_cfg = sqlx::query_as::<_, PaymentMethodConfigRecord>(
            r#"
            SELECT method, enabled, min_order_vnd, max_order_vnd, expiry_minutes,
                   version, note, updated_by, updated_at
            FROM payment_method_configs
            WHERE method = $1
            "#,
        )
        .bind(input.method.as_str())
        .fetch_optional(&self.pool)
        .await?
        .ok_or_else(|| {
            PaymentError::Internal(format!(
                "payment method config '{}' missing from payment_method_configs",
                input.method.as_str()
            ))
        })?;
        validate_payment_method_eligibility(&method_cfg, input.method, input.amount_vnd)?;

        let payment_id = Uuid::new_v4();
        let now = Utc::now();
        let expires_at = if initial_plan.create_qr {
            Some(input.expires_at.unwrap_or_else(|| {
                if method_cfg.expiry_minutes > 0 {
                    now + Duration::minutes(i64::from(method_cfg.expiry_minutes))
                } else {
                    now + Duration::seconds(self.config.vietqr_expiry_secs)
                }
            }))
        } else if initial_plan.create_zalopay {
            let mins = if method_cfg.expiry_minutes >= 5 {
                method_cfg.expiry_minutes
            } else {
                ZALOPAY_DEFAULT_EXPIRY_MINUTES
            };
            Some(
                input
                    .expires_at
                    .unwrap_or_else(|| now + Duration::minutes(i64::from(mins))),
            )
        } else {
            None
        };

        let (provider, provider_order_code, qr_code, qr_url, pay_url) = if initial_plan.create_qr {
            let effective_vietqr = self.effective_vietqr().await?;
            let intent = if effective_vietqr.mode() == VietQrMode::Shop {
                self.create_shop_direct_intent(&input, &channel, payment_id, &order_id)
                    .await?
            } else {
                effective_vietqr
                    .create_qr_intent(
                        payment_id,
                        &order_id,
                        input.amount_vnd,
                        expires_at.unwrap_or(now),
                    )
                    .await?
            };
            (
                intent.provider,
                intent.provider_order_code,
                (!intent.qr_code.is_empty()).then_some(intent.qr_code),
                Some(intent.qr_url),
                None,
            )
        } else if initial_plan.create_zalopay {
            let effective_zalopay = self.effective_zalopay().await?;
            let app_trans_id = generate_app_trans_id(payment_id, now);
            let exp_dt = expires_at.unwrap_or_else(|| {
                now + Duration::minutes(i64::from(ZALOPAY_DEFAULT_EXPIRY_MINUTES))
            });
            let expire_duration_seconds = (exp_dt - now).num_seconds();
            let resp = effective_zalopay
                .create_order(&ZaloPayCreateOrderInput {
                    app_trans_id: app_trans_id.clone(),
                    app_user: input.user_id.clone(),
                    amount_vnd: input.amount_vnd,
                    description: format!("NexusMart thanh toan don {order_id}"),
                    embed_data: None,
                    item: None,
                    callback_url: None,
                    expire_duration_seconds: Some(expire_duration_seconds),
                    bank_code: None,
                    sub_app_id: None,
                    app_time: Some(now),
                })
                .await?;
            if resp.return_code != ZALOPAY_RETURN_SUCCESS {
                return Err(PaymentError::Provider(format!(
                    "zalopay create_order failed: return_code={} sub_return_code={} msg={}",
                    resp.return_code, resp.sub_return_code, resp.return_message
                )));
            }
            let safe_pay_url = validate_zalopay_pay_url(&resp.order_url, effective_zalopay.mode())?;
            let qr_code = (!resp.qr_code.trim().is_empty()).then_some(resp.qr_code);
            (
                effective_zalopay.mode().provider_name().to_string(),
                app_trans_id,
                qr_code,
                None,
                Some(safe_pay_url),
            )
        } else {
            let provider = match input.method {
                PaymentMethod::Cod => "cod".to_string(),
                PaymentMethod::VietQr | PaymentMethod::ZaloPay => "zero_payable".to_string(),
            };
            (
                provider,
                VietQrAdapter::generate_order_code(payment_id, &order_id),
                None,
                None,
                None,
            )
        };
        let initial_status = initial_plan.initial_status;
        let paid_at = initial_plan.mark_paid_now.then(Utc::now);

        let mut tx = self.pool.begin().await?;

        // Serialize concurrent create/confirm operations for this order / checkout group (P1-5).
        // Acquiring the group lock before the in-TX idempotency check prevents a concurrent
        // buyer/service CreatePayment (e.g. 0-VND payment starting in `succeeded`) that commits
        // between the fast check and the lock from tripping `validate_group_can_create_payment`.
        let existing_group_payments =
            lock_payment_group_tx(&mut tx, &order_id, &order_group_id).await?;

        // Re-check idempotency inside transaction after acquiring group lock (P0-2 / W2b-r5):
        // returns the existing payment verbatim with its real status (including expired/cancelled/
        // succeeded) without resurrecting or superseding it.
        if let Some(ref key) = input.idempotency_key {
            if !key.trim().is_empty() {
                if let Some(existing) = sqlx::query_as::<_, PaymentRecord>(
                    "SELECT * FROM payments WHERE idempotency_key = $1",
                )
                .bind(key)
                .fetch_optional(&mut *tx)
                .await?
                {
                    validate_payment_idempotency_match(
                        &existing,
                        &input.user_id,
                        &order_group_id,
                        input.amount_vnd,
                        input.method,
                    )?;
                    if ChannelAttribution::from_db(
                        &existing.sales_channel,
                        &existing.storefront_shop_id,
                    ) != channel
                    {
                        return Err(PaymentError::Conflict(
                            "idempotency_key already used with different payment parameters"
                                .to_string(),
                        ));
                    }
                    let allocations = fetch_allocations_tx(&mut tx, existing.id).await?;
                    tx.commit().await?;
                    let awaiting_topup = fetch_awaiting_topup_pool(&self.pool, &existing).await?;
                    return Ok(PaymentWithAllocations {
                        payment: existing,
                        allocations,
                        awaiting_topup,
                    });
                }
            }
        }

        // F6/F7: Re-verify method config under FOR SHARE inside the transaction so a concurrent
        // admin disable/bounds update cannot race past the pre-call check.
        let locked_method_cfg = sqlx::query_as::<_, PaymentMethodConfigRecord>(
            r#"
            SELECT method, enabled, min_order_vnd, max_order_vnd, expiry_minutes,
                   version, note, updated_by, updated_at
            FROM payment_method_configs
            WHERE method = $1
            FOR SHARE
            "#,
        )
        .bind(input.method.as_str())
        .fetch_optional(&mut *tx)
        .await?
        .ok_or_else(|| {
            PaymentError::Internal(format!(
                "payment method config '{}' missing from payment_method_configs",
                input.method.as_str()
            ))
        })?;
        validate_payment_method_eligibility(&locked_method_cfg, input.method, input.amount_vnd)?;

        // UC-B25 / R3 / P2-7 / UC-B26: reject if group already succeeded/refunded for regular
        // payments, while allowing prepaid address-surcharge payments (`address-surcharge:<intent_id>`)
        // to coexist with an already-succeeded original order payment.
        if is_surcharge {
            validate_surcharge_group_can_create_payment(&existing_group_payments)?;
        } else {
            let existing_statuses: Vec<&str> = existing_group_payments
                .iter()
                .filter(|p| !is_address_surcharge_idempotency_key(p.idempotency_key.as_deref()))
                .map(|p| p.status.as_str())
                .collect();
            validate_group_can_create_payment(&existing_statuses, input.supersede_previous)?;
        }

        // Enforce immutability of sales_channel & storefront_shop_id across payment retries/supersedes.
        if existing_group_payments.iter().any(|p| {
            ChannelAttribution::from_db(&p.sales_channel, &p.storefront_shop_id) != channel
        }) {
            return Err(PaymentError::Validation(format!(
                "sales_channel and storefront_shop_id are immutable for order {order_id}"
            )));
        }

        // F5 / p4 Item K / H-07: Defense-in-depth guards for `supersede_previous = true`:
        // old payment must be online, same `amount_vnd`, zero held/settled/refunded allocations,
        // exact shop allocation parity (allowing only commission_vnd within 0..=subtotal_vnd to vary),
        // and new online expiry must not exceed old expiry.
        if input.supersede_previous {
            let old_pending: Vec<PaymentRecord> = existing_group_payments
                .iter()
                .filter(|p| p.status == "pending")
                .cloned()
                .collect();
            let old_pending_ids: Vec<Uuid> = old_pending.iter().map(|p| p.id).collect();
            let old_allocs: Vec<ShopAllocationRecord> = if old_pending_ids.is_empty() {
                Vec::new()
            } else {
                sqlx::query_as::<_, ShopAllocationRecord>(
                    r#"
                    SELECT *
                    FROM payment_shop_allocations
                    WHERE payment_id = ANY($1)
                    ORDER BY id ASC
                    FOR UPDATE
                    "#,
                )
                .bind(&old_pending_ids)
                .fetch_all(&mut *tx)
                .await?
            };
            let status_refs: Vec<&str> = old_allocs
                .iter()
                .map(|a| a.escrow_status.as_str())
                .collect();
            validate_supersede_previous_payments_with_mode(
                &old_pending,
                &status_refs,
                input.method,
                input.amount_vnd,
                expires_at,
                Some(&order_id),
                Some(&order_group_id),
                Some(&input.user_id),
                supersede_mode,
            )?;
            for old in &old_pending {
                let per_payment_allocs: Vec<&ShopAllocationRecord> = old_allocs
                    .iter()
                    .filter(|a| a.payment_id == old.id)
                    .collect();
                validate_supersede_allocation_parity_with_mode(
                    &per_payment_allocs,
                    &input.shop_allocations,
                    &order_id,
                    &channel,
                    Some(input.amount_vnd),
                    supersede_mode,
                )?;
            }
        }

        // UC-B25 / C-01: ONLY supersede prior pending intents when `supersede_previous == true`.
        let superseded_ids: Vec<Uuid> = if input.supersede_previous {
            sqlx::query_scalar(
                r#"
                UPDATE payments
                SET status = 'superseded', updated_at = NOW()
                WHERE (order_id = $1 OR order_group_id = $2) AND status = 'pending'
                RETURNING id
                "#,
            )
            .bind(&order_id)
            .bind(&order_group_id)
            .fetch_all(&mut *tx)
            .await?
        } else {
            Vec::new()
        };

        for old_id in &superseded_ids {
            sqlx::query(
                r#"
                UPDATE payment_shop_allocations
                SET escrow_status = 'cancelled'
                WHERE payment_id = $1 AND escrow_status = 'awaiting_collection'
                "#,
            )
            .bind(old_id)
            .execute(&mut *tx)
            .await?;
        }

        let insert_res = sqlx::query_as::<_, PaymentRecord>(
            r#"
            INSERT INTO payments (
                id, order_group_id, order_id, user_id, method, provider,
                amount_vnd, status, provider_order_code, qr_code, qr_url, pay_url,
                idempotency_key, expires_at, paid_at, trace_id,
                sales_channel, storefront_shop_id
            )
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18)
            RETURNING *
            "#,
        )
        .bind(payment_id)
        .bind(&order_group_id)
        .bind(&order_id)
        .bind(&input.user_id)
        .bind(input.method.as_str())
        .bind(&provider)
        .bind(input.amount_vnd)
        .bind(initial_status)
        .bind(&provider_order_code)
        .bind(&qr_code)
        .bind(&qr_url)
        .bind(&pay_url)
        .bind(
            input
                .idempotency_key
                .as_deref()
                .filter(|s| !s.trim().is_empty()),
        )
        .bind(expires_at)
        .bind(paid_at)
        .bind(&input.trace_id)
        .bind(channel.sales_channel.as_str())
        .bind(&channel.storefront_shop_id)
        .fetch_one(&mut *tx)
        .await;

        let payment = match insert_res {
            Ok(p) => p,
            Err(err)
                if is_unique_violation(&err, "idempotency_key")
                    || is_unique_violation(&err, "idx_payments_one_succeeded_per_order")
                    || is_unique_violation(&err, "idx_payments_one_succeeded_per_group") =>
            {
                // Concurrent duplicate idempotency_key race (including 0-VND payments where a
                // partial succeeded unique index can fire alongside payments_idempotency_key_key):
                // roll back and return the winning row if its idempotency_key & params match.
                let _ = tx.rollback().await;
                if let Some(ref key) = input.idempotency_key {
                    if !key.trim().is_empty() {
                        if let Some(existing) = sqlx::query_as::<_, PaymentRecord>(
                            "SELECT * FROM payments WHERE idempotency_key = $1",
                        )
                        .bind(key)
                        .fetch_optional(&self.pool)
                        .await?
                        {
                            validate_payment_idempotency_match(
                                &existing,
                                &input.user_id,
                                &order_group_id,
                                input.amount_vnd,
                                input.method,
                            )?;
                            if ChannelAttribution::from_db(
                                &existing.sales_channel,
                                &existing.storefront_shop_id,
                            ) != channel
                            {
                                return Err(PaymentError::Conflict(
                                    "idempotency_key already used with different payment parameters"
                                        .to_string(),
                                ));
                            }
                            let allocations =
                                fetch_allocations_pool(&self.pool, existing.id).await?;
                            let awaiting_topup =
                                fetch_awaiting_topup_pool(&self.pool, &existing).await?;
                            return Ok(PaymentWithAllocations {
                                payment: existing,
                                allocations,
                                awaiting_topup,
                            });
                        }
                    }
                }
                if is_unique_violation(&err, "idx_payments_one_succeeded_per_order")
                    || is_unique_violation(&err, "idx_payments_one_succeeded_per_group")
                {
                    return Err(PaymentError::Conflict(format!(
                        "order {order_id} already has a succeeded payment"
                    )));
                }
                return Err(PaymentError::Database(err));
            }
            Err(err) => return Err(PaymentError::Database(err)),
        };

        let mut allocations = Vec::with_capacity(input.shop_allocations.len());
        for alloc in &input.shop_allocations {
            let alloc_order_id = alloc
                .order_id
                .as_deref()
                .filter(|s| !s.trim().is_empty())
                .unwrap_or(&order_id);
            let alloc_order_code = alloc
                .order_code
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty());
            let rec = sqlx::query_as::<_, ShopAllocationRecord>(
                r#"
                INSERT INTO payment_shop_allocations (
                    payment_id, order_id, order_code, shop_id, subtotal_vnd, commission_vnd,
                    shipping_fee_vnd, platform_discount_vnd, escrow_status,
                    sales_channel, storefront_shop_id
                )
                VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
                RETURNING *
                "#,
            )
            .bind(payment.id)
            .bind(alloc_order_id)
            .bind(alloc_order_code)
            .bind(&alloc.shop_id)
            .bind(alloc.subtotal_vnd)
            .bind(alloc.commission_vnd)
            .bind(alloc.shipping_fee_vnd)
            .bind(alloc.platform_discount_vnd)
            .bind(initial_plan.initial_escrow_status)
            .bind(channel.sales_channel.as_str())
            .bind(&channel.storefront_shop_id)
            .fetch_one(&mut *tx)
            .await?;
            allocations.push(rec);
        }

        if let (Some(shop_id), Some(alloc)) = (payment.direct_shop_id(), allocations.first()) {
            insert_outbox_event(
                &mut tx,
                "payment.direct_pending",
                &payment.order_group_id,
                &input.trace_id,
                json!({
                    "payment_id": payment.id.to_string(),
                    "order_id": alloc.order_id,
                    "order_code": alloc.order_code,
                    "shop_id": shop_id,
                    "amount_vnd": payment.amount_vnd,
                    "transfer_code": payment.provider_order_code,
                    "expires_at": payment.expires_at,
                }),
            )
            .await?;
        }

        // Note (R2 COD & R1 0 VND):
        // - COD starts in `pending` / `awaiting_collection` with NO ledger posting until `order.delivered`.
        // - 0 VND starts in `succeeded` / `held` with NO QR and NO `gateway_clearing` posting.

        tx.commit().await?;
        self.emit_sse(&payment);
        for old_id in superseded_ids {
            if let Err(err) = self
                .cancel_awaiting_topup_for_original_payment(
                    old_id,
                    NOTE_ORIG_SUPERSEDED_BEFORE_TOPUP,
                )
                .await
            {
                warn!(
                    trace_id = %input.trace_id,
                    payment_id = %old_id,
                    error = %err,
                    "failed to revert awaiting_topup reconciliation item after payment supersede"
                );
            }
        }

        info!(
            trace_id = %input.trace_id,
            payment_id = %payment.id,
            order_group_id = %payment.order_group_id,
            order_id = %payment.order_id,
            method = %payment.method,
            amount_vnd = payment.amount_vnd,
            status = %payment.status,
            "payment intent created"
        );

        Ok(PaymentWithAllocations {
            payment,
            allocations,
            awaiting_topup: None,
        })
    }

    /// VietQR intent pointing at the shop's own verified bank account (`VIETQR_MODE=shop`).
    /// Fails with `PAYMENT_METHOD_DISABLED` when the shop cannot receive this transfer.
    async fn create_shop_direct_intent(
        &self,
        input: &CreatePaymentInput,
        channel: &ChannelAttribution,
        payment_id: Uuid,
        order_id: &str,
    ) -> Result<VietQrIntent> {
        let disabled =
            |m: &str| PaymentError::FailedPrecondition(format!("PAYMENT_METHOD_DISABLED: {m}"));
        if is_address_surcharge_idempotency_key(input.idempotency_key.as_deref()) {
            return Err(disabled(
                "đơn đã chuyển khoản thẳng cho cửa hàng nên chưa thu thêm được phí đổi địa chỉ",
            ));
        }
        let shop_id = match input.shop_allocations.as_slice() {
            [alloc] if alloc.shop_id == channel.storefront_shop_id => alloc.shop_id.as_str(),
            _ => {
                return Err(disabled(
                    "VietQR chỉ áp dụng cho đơn đặt trên website của một cửa hàng",
                ))
            }
        };
        let not_ready = |e| match e {
            PaymentError::BankAccountNotReady(_) => {
                disabled("cửa hàng chưa sẵn sàng nhận chuyển khoản VietQR")
            }
            other => other,
        };
        let account = self
            .bank_provider
            .get_verified_bank_account(shop_id)
            .await
            .map_err(not_ready)?;
        build_shop_direct_intent(
            &VietQrAdapter::generate_order_code(payment_id, order_id),
            input.amount_vnd,
            &account,
        )
        .map_err(not_ready)
    }

    /// Whether VietQR can be offered for this shop. Always true outside `VIETQR_MODE=shop`.
    pub async fn shop_can_receive_vietqr(&self, shop_id: &str) -> bool {
        if self.vietqr.mode() != VietQrMode::Shop {
            return true;
        }
        match self.bank_provider.get_verified_bank_account(shop_id).await {
            Ok(account) => shop_account_qr_base(&account).is_ok(),
            Err(PaymentError::BankAccountNotReady(_)) => false,
            Err(err) => {
                warn!(shop_id = %shop_id, error = %err, "cannot check shop bank account; hiding VietQR");
                false
            }
        }
    }

    /// The shop confirms that the buyer's transfer for `order_id` reached its own bank account
    /// (`PROVIDER_SHOP_DIRECT` payments only). Idempotent once the payment has succeeded.
    pub async fn confirm_direct_payment(
        &self,
        order_id: &str,
        shop_id: &str,
        trace_id: &str,
    ) -> Result<PaymentWithAllocations> {
        let found = self.get_payment(None, None, Some(order_id)).await?;
        if !found.allocations.iter().any(|a| a.shop_id == shop_id) {
            return Err(PaymentError::Forbidden(
                "seller can only confirm payments of own shop".to_string(),
            ));
        }
        if found.payment.direct_shop_id() != Some(shop_id) {
            return Err(PaymentError::FailedPrecondition(
                "NOT_DIRECT_PAYMENT: this order was not paid straight to the shop".to_string(),
            ));
        }

        let provider_tx_id = format!("{SHOP_CONFIRM_TX_PREFIX}{}", found.payment.id);
        let mut tx = self.pool.begin().await?;
        lock_provider_tx_xact(&mut tx, &provider_tx_id).await?;
        let group = lock_payment_group_tx(
            &mut tx,
            &found.payment.order_id,
            &found.payment.order_group_id,
        )
        .await?;
        let locked = group
            .iter()
            .find(|p| p.id == found.payment.id)
            .cloned()
            .ok_or_else(|| PaymentError::NotFound("payment not found".to_string()))?;
        if matches!(locked.status.as_str(), "succeeded" | "refunded") {
            tx.commit().await?;
            return Ok(PaymentWithAllocations {
                payment: locked,
                ..found
            });
        }
        if direct_payment_closed_tx(&mut tx, &group, &locked).await? {
            return Err(PaymentError::FailedPrecondition(format!(
                "DIRECT_PAYMENT_CLOSED: payment is '{}', the shop must return any received money to the buyer",
                locked.status
            )));
        }
        let confirmed = confirm_online_payment_tx(
            &mut tx,
            &locked,
            &provider_tx_id,
            None,
            None,
            trace_id,
            &self.metrics,
        )
        .await?;
        let allocations = fetch_allocations_tx(&mut tx, confirmed.id).await?;
        tx.commit().await?;
        self.emit_sse(&confirmed);
        info!(
            trace_id = %trace_id,
            payment_id = %confirmed.id,
            shop_id = %shop_id,
            amount_vnd = confirmed.amount_vnd,
            "shop confirmed a transfer received on its own bank account"
        );
        Ok(PaymentWithAllocations {
            payment: confirmed,
            allocations,
            awaiting_topup: None,
        })
    }

    /// SePay reported a transfer on a bank account. Confirms the direct payment it belongs to when
    /// account, code and amount all match (`PROVIDER_SHOP_DIRECT` only, ADR-0013). Anything else
    /// changes no money: the shop holds the transfer, so the platform books no refund and queues
    /// nothing, and the shop can still confirm a pending payment by hand.
    pub async fn process_shop_transfer(
        &self,
        transfer: &ShopTransfer,
        trace_id: &str,
    ) -> Result<WebhookProcessResult> {
        let provider_tx_id =
            normalize_provider_tx_id(&format!("{SHOP_SEPAY_TX_PREFIX}{}", transfer.sepay_id))?;
        let mut tx = self.pool.begin().await?;
        // Serializes retries of the same transfer, so the existence check below cannot race.
        lock_provider_tx_xact(&mut tx, &provider_tx_id).await?;
        let seen: Option<Option<Uuid>> =
            sqlx::query_scalar("SELECT payment_id FROM webhook_events WHERE provider_tx_id = $1")
                .bind(&provider_tx_id)
                .fetch_optional(&mut *tx)
                .await?;
        if let Some(payment_id) = seen {
            self.metrics.record_webhook("duplicate_ignored");
            return Ok(WebhookProcessResult {
                status: "duplicate_ignored".to_string(),
                provider_tx_id,
                payment_id,
                duplicate: true,
            });
        }

        let found =
            find_payment_for_webhook_tx(&mut tx, None, Some(&transfer.order_code), None, None)
                .await?
                .filter(|p| p.direct_shop_id().is_some());
        let Some(found) = found else {
            self.metrics.record_webhook("shop_transfer_unknown_code");
            warn!(trace_id = %trace_id, "SePay transfer code matches no direct payment");
            return Ok(WebhookProcessResult {
                status: "ignored".to_string(),
                provider_tx_id,
                payment_id: None,
                duplicate: false,
            });
        };
        let group = lock_payment_group_tx(&mut tx, &found.order_id, &found.order_group_id).await?;
        let payment = group
            .iter()
            .find(|p| p.id == found.id)
            .cloned()
            .ok_or_else(|| PaymentError::NotFound("payment not found".to_string()))?;

        let own_account = payment.qr_url.as_deref().and_then(shop_account_in_qr);
        let (status, event_status) = if own_account != Some(transfer.account_number.as_str()) {
            ("account_mismatch", "mismatched")
        } else if transfer.amount_vnd != payment.amount_vnd {
            ("amount_mismatch", "mismatched")
        } else if matches!(payment.status.as_str(), "succeeded" | "refunded") {
            ("already_confirmed", "ignored")
        } else if direct_payment_closed_tx(&mut tx, &group, &payment).await? {
            ("payment_closed", "ignored")
        } else {
            ("processed", "processed")
        };

        let confirmed = if status == "processed" {
            let paid_at = transfer
                .transaction_date
                .as_deref()
                .and_then(parse_provider_timestamp);
            Some(
                confirm_online_payment_tx(
                    &mut tx,
                    &payment,
                    &provider_tx_id,
                    paid_at,
                    None,
                    trace_id,
                    &self.metrics,
                )
                .await?,
            )
        } else {
            None
        };
        // Only what is needed to trace the transfer: the full payload carries the account balance
        // and the buyer's name.
        sqlx::query(
            r#"
            INSERT INTO webhook_events (
                provider, provider_tx_id, payment_id, order_ref, amount_vnd, status, raw_payload,
                signature_verified, processed_at
            )
            VALUES ($1, $2, $3, $4, $5, $6, $7, TRUE, NOW())
            "#,
        )
        .bind(PROVIDER_SHOP_DIRECT)
        .bind(&provider_tx_id)
        .bind(payment.id)
        .bind(&transfer.order_code)
        .bind(transfer.amount_vnd)
        .bind(event_status)
        .bind(json!({
            "id": transfer.sepay_id,
            "code": transfer.order_code,
            "transferAmount": transfer.amount_vnd,
            "transactionDate": transfer.transaction_date,
            "result": status,
        }))
        .execute(&mut *tx)
        .await?;
        tx.commit().await?;

        if let Some(ref confirmed) = confirmed {
            self.metrics.record_webhook("confirmed");
            self.emit_sse(confirmed);
            info!(
                trace_id = %trace_id,
                payment_id = %payment.id,
                amount_vnd = payment.amount_vnd,
                "SePay confirmed a transfer received on the shop's own bank account"
            );
        } else {
            self.metrics.record_webhook(status);
            warn!(
                trace_id = %trace_id,
                payment_id = %payment.id,
                payment_status = %payment.status,
                reason = status,
                expected_amount_vnd = payment.amount_vnd,
                actual_amount_vnd = transfer.amount_vnd,
                "SePay transfer did not confirm the direct payment; the shop has to check it"
            );
        }
        Ok(WebhookProcessResult {
            status: status.to_string(),
            provider_tx_id,
            payment_id: Some(payment.id),
            duplicate: false,
        })
    }

    /// Adjusts `shipping_fee_vnd` (increase or decrease) on a single sub-order's uncollected COD
    /// allocation (`payment.method == "COD"`, `payment.status == "pending"`,
    /// `allocation.escrow_status == "awaiting_collection"`) and recomputes parent `payments.amount_vnd`
    /// over all non-cancelled allocations in a single ACID transaction with zero ledger postings (G2).
    pub async fn adjust_cod_shipping_fee(
        &self,
        input: AdjustCodShippingFeeInput,
    ) -> Result<AdjustCodShippingFeeOutput> {
        let (order_id, idempotency_key) = validate_adjust_cod_shipping_fee_input(
            &input.order_id,
            &input.idempotency_key,
            input.new_shipping_fee_vnd,
        )?;

        let mut tx = self.pool.begin().await?;

        if let Some(existing) = fetch_cod_fee_adjustment_by_key_tx(&mut tx, idempotency_key).await?
        {
            let out = build_cod_adjustment_replay_tx(
                &mut tx,
                &existing,
                order_id,
                input.new_shipping_fee_vnd,
            )
            .await?;
            tx.commit().await?;
            return Ok(out);
        }

        let group_keys: Option<(String, String)> = sqlx::query_as(
            r#"
            SELECT p.order_id, p.order_group_id
            FROM payments p
            LEFT JOIN payment_shop_allocations a ON a.payment_id = p.id
            WHERE a.order_id = $1 OR p.order_id = $1
            ORDER BY
                CASE p.status
                    WHEN 'succeeded' THEN 1
                    WHEN 'pending' THEN 2
                    ELSE 3
                END,
                p.created_at DESC
            LIMIT 1
            "#,
        )
        .bind(order_id)
        .fetch_optional(&mut *tx)
        .await?;

        let Some((pay_order_id, pay_group_id)) = group_keys else {
            return Err(PaymentError::NotFound(format!(
                "payment not found for order {order_id}"
            )));
        };

        // Lock checkout payment group in deterministic `ORDER BY id ASC FOR UPDATE` order
        // (matching `collect_cod_order_allocations_tx` / `order.delivered` to prevent deadlocks).
        let mut group = lock_payment_group_tx(&mut tx, &pay_order_id, &pay_group_id).await?;
        if select_payment_for_group_action(&group) == GroupPaymentSelection::AllSupersededRetry {
            group = lock_payment_group_tx(&mut tx, &pay_order_id, &pay_group_id).await?;
        }
        let payment = match select_payment_for_group_action(&group) {
            GroupPaymentSelection::Found(idx) => group.swap_remove(idx),
            GroupPaymentSelection::Empty => {
                return Err(PaymentError::NotFound(format!(
                    "payment not found for order {order_id}"
                )));
            }
            GroupPaymentSelection::AllSupersededRetry => {
                return Err(PaymentError::FailedPrecondition(format!(
                    "{ERR_COD_ALREADY_COLLECTED}: payment was superseded"
                )));
            }
        };

        // Re-check idempotency after acquiring the payment row lock so concurrent duplicate calls
        // serialize cleanly into `already_applied = true` even if `order.delivered` followed.
        if let Some(existing) = fetch_cod_fee_adjustment_by_key_tx(&mut tx, idempotency_key).await?
        {
            let out = build_cod_adjustment_replay_tx(
                &mut tx,
                &existing,
                order_id,
                input.new_shipping_fee_vnd,
            )
            .await?;
            tx.commit().await?;
            return Ok(out);
        }

        let locked_allocs = sqlx::query_as::<_, ShopAllocationRecord>(
            r#"
            SELECT * FROM payment_shop_allocations
            WHERE payment_id = $1
            ORDER BY id ASC
            FOR UPDATE
            "#,
        )
        .bind(payment.id)
        .fetch_all(&mut *tx)
        .await?;

        let plan = plan_cod_shipping_fee_adjustment(
            &payment,
            &locked_allocs,
            order_id,
            input.new_shipping_fee_vnd,
        )?;

        sqlx::query(
            r#"
            UPDATE payment_shop_allocations
            SET shipping_fee_vnd = $1
            WHERE id = $2
            "#,
        )
        .bind(plan.new_shipping_fee_vnd)
        .bind(plan.allocation_id)
        .execute(&mut *tx)
        .await?;

        let updated_payment = sqlx::query_as::<_, PaymentRecord>(
            r#"
            UPDATE payments
            SET amount_vnd = $1, updated_at = NOW()
            WHERE id = $2
            RETURNING *
            "#,
        )
        .bind(plan.new_payment_amount_vnd)
        .bind(payment.id)
        .fetch_one(&mut *tx)
        .await?;

        let adj_insert = sqlx::query(
            r#"
            INSERT INTO cod_fee_adjustments (
                idempotency_key, payment_id, order_id,
                old_shipping_fee_vnd, new_shipping_fee_vnd, new_order_payable_vnd
            )
            VALUES ($1, $2, $3, $4, $5, $6)
            "#,
        )
        .bind(idempotency_key)
        .bind(payment.id)
        .bind(order_id)
        .bind(plan.old_shipping_fee_vnd)
        .bind(plan.new_shipping_fee_vnd)
        .bind(plan.new_order_payable_vnd)
        .execute(&mut *tx)
        .await;

        if let Err(err) = adj_insert {
            if is_unique_violation(&err, "idempotency_key") {
                let _ = tx.rollback().await;
                if let Some(existing) = sqlx::query_as::<_, CodFeeAdjustmentRecord>(
                    "SELECT * FROM cod_fee_adjustments WHERE idempotency_key = $1",
                )
                .bind(idempotency_key)
                .fetch_optional(&self.pool)
                .await?
                {
                    validate_cod_fee_adjustment_replay(
                        &existing,
                        order_id,
                        input.new_shipping_fee_vnd,
                    )?;
                    let replay_payment =
                        sqlx::query_as::<_, PaymentRecord>("SELECT * FROM payments WHERE id = $1")
                            .bind(existing.payment_id)
                            .fetch_one(&self.pool)
                            .await?;
                    let replay_allocs =
                        fetch_allocations_pool(&self.pool, replay_payment.id).await?;
                    return Ok(AdjustCodShippingFeeOutput {
                        payment: PaymentWithAllocations {
                            payment: replay_payment,
                            allocations: replay_allocs,
                            awaiting_topup: None,
                        },
                        old_shipping_fee_vnd: existing.old_shipping_fee_vnd,
                        new_shipping_fee_vnd: existing.new_shipping_fee_vnd,
                        new_order_payable_vnd: existing.new_order_payable_vnd,
                        already_applied: true,
                    });
                }
            }
            return Err(PaymentError::Database(err));
        }

        let allocations = fetch_allocations_tx(&mut tx, updated_payment.id).await?;
        tx.commit().await?;
        self.emit_sse(&updated_payment);

        info!(
            trace_id = %input.trace_id,
            payment_id = %updated_payment.id,
            order_id = %order_id,
            old_shipping_fee_vnd = plan.old_shipping_fee_vnd,
            new_shipping_fee_vnd = plan.new_shipping_fee_vnd,
            new_order_payable_vnd = plan.new_order_payable_vnd,
            new_payment_amount_vnd = updated_payment.amount_vnd,
            "adjusted uncollected COD shipping fee (0 ledger postings)"
        );

        Ok(AdjustCodShippingFeeOutput {
            payment: PaymentWithAllocations {
                payment: updated_payment,
                allocations,
                awaiting_topup: None,
            },
            old_shipping_fee_vnd: plan.old_shipping_fee_vnd,
            new_shipping_fee_vnd: plan.new_shipping_fee_vnd,
            new_order_payable_vnd: plan.new_order_payable_vnd,
            already_applied: false,
        })
    }

    /// Retrieves a payment and its shop allocations by payment_id, order_group_id, or order_id
    /// (including sub-order IDs in `payment_shop_allocations`).
    pub async fn get_payment(
        &self,
        payment_id: Option<Uuid>,
        order_group_id: Option<&str>,
        order_id: Option<&str>,
    ) -> Result<PaymentWithAllocations> {
        let maybe = if let Some(pid) = payment_id {
            sqlx::query_as::<_, PaymentRecord>("SELECT * FROM payments WHERE id = $1")
                .bind(pid)
                .fetch_optional(&self.pool)
                .await?
        } else if let Some(gid) = order_group_id.filter(|s| !s.trim().is_empty()) {
            sqlx::query_as::<_, PaymentRecord>(
                r#"
                SELECT * FROM payments
                WHERE order_group_id = $1 OR order_id = $1
                ORDER BY
                    CASE status
                        WHEN 'succeeded' THEN 1
                        WHEN 'pending' THEN 2
                        ELSE 3
                    END,
                    created_at DESC
                LIMIT 1
                "#,
            )
            .bind(gid)
            .fetch_optional(&self.pool)
            .await?
        } else if let Some(oid) = order_id.filter(|s| !s.trim().is_empty()) {
            sqlx::query_as::<_, PaymentRecord>(
                r#"
                SELECT p.*
                FROM payments p
                LEFT JOIN payment_shop_allocations a ON a.payment_id = p.id
                WHERE p.order_id = $1 OR p.order_group_id = $1 OR a.order_id = $1
                ORDER BY
                    CASE p.status
                        WHEN 'succeeded' THEN 1
                        WHEN 'pending' THEN 2
                        ELSE 3
                    END,
                    p.created_at DESC
                LIMIT 1
                "#,
            )
            .bind(oid)
            .fetch_optional(&self.pool)
            .await?
        } else {
            return Err(PaymentError::Validation(
                "payment_id, order_group_id, or order_id must be provided".to_string(),
            ));
        };

        let payment =
            maybe.ok_or_else(|| PaymentError::NotFound("payment not found".to_string()))?;
        let allocations = fetch_allocations_pool(&self.pool, payment.id).await?;
        let awaiting_topup = fetch_awaiting_topup_pool(&self.pool, &payment).await?;
        Ok(PaymentWithAllocations {
            payment,
            allocations,
            awaiting_topup,
        })
    }

    /// Cancels a pending payment intent by `payment_id` or `order_group_id`.
    ///
    /// Per F3 / p4 Item A: when the target payment is a `pending` `ZALOPAY` intent, queries
    /// `/v2/query` outside any DB transaction (short timeout) before cancelling:
    /// - `return_code == 1`: confirms the payment on the standard online path (or queues late
    ///   refund / amount mismatch) and returns `Conflict` as if already `succeeded`, so `order`'s
    ///   expiry watchdog re-reads `GetPayment` and confirms the order instead of cancelling it.
    /// - `2` / `3` / network error / timeout: proceeds to cancel normally and leaves the row
    ///   eligible for the p3 bounded late-payment sweep.
    pub async fn cancel_payment(
        &self,
        payment_id: Option<Uuid>,
        order_group_id: Option<&str>,
        reason: &str,
        trace_id: &str,
    ) -> Result<PaymentWithAllocations> {
        self.cancel_payment_with_options(payment_id, order_group_id, reason, trace_id, false)
            .await
    }

    pub async fn cancel_payment_with_options(
        &self,
        payment_id: Option<Uuid>,
        order_group_id: Option<&str>,
        reason: &str,
        trace_id: &str,
        expiry_watchdog: bool,
    ) -> Result<PaymentWithAllocations> {
        if payment_id.is_none() && order_group_id.is_none_or(|s| s.trim().is_empty()) {
            return Err(PaymentError::Validation(
                "payment_id or order_group_id is required".to_string(),
            ));
        }

        // p4 Item A: Read-only peek outside DB TX so pending ZALOPAY payments check `/v2/query`
        // before cancelling (protects against order expiry watchdog racing a lost callback).
        let zalopay_peek: Option<PaymentRecord> = if let Some(pid) = payment_id {
            sqlx::query_as::<_, PaymentRecord>(
                "SELECT * FROM payments WHERE id = $1 AND method = 'ZALOPAY' AND status = 'pending'",
            )
            .bind(pid)
            .fetch_optional(&self.pool)
            .await?
        } else if let Some(gid) = order_group_id.filter(|s| !s.trim().is_empty()) {
            sqlx::query_as::<_, PaymentRecord>(
                r#"
                SELECT * FROM payments
                WHERE (order_id = $1 OR order_group_id = $1)
                  AND method = 'ZALOPAY'
                  AND status = 'pending'
                ORDER BY created_at DESC
                LIMIT 1
                "#,
            )
            .bind(gid)
            .fetch_optional(&self.pool)
            .await?
        } else {
            None
        };

        let mut cancel_zalopay_last_query: Option<(Option<i32>, Option<bool>)> = None;
        let mut cancel_final_state_action = ZaloPayCancelFinalStateAction::KeepExisting;

        if let Some(zp_cand) = zalopay_peek {
            let effective_zalopay = self.effective_zalopay().await?;
            let query_timeout = self
                .config
                .zalopay
                .http_timeout
                .min(std::time::Duration::from_secs(5));
            match tokio::time::timeout(
                query_timeout,
                effective_zalopay.query_order(&zp_cand.provider_order_code),
            )
            .await
            {
                Ok(Ok(resp))
                    if resp.return_code == ZALOPAY_RETURN_SUCCESS
                        && resp.zp_trans_id > 0
                        && resp.amount > 0 =>
                {
                    cancel_zalopay_last_query =
                        Some((Some(resp.return_code), Some(resp.is_processing)));
                    let provider_tx_id = resp.zp_trans_id.to_string();
                    let occurred_at = resp
                        .normalized_server_time()
                        .ok()
                        .flatten()
                        .or_else(|| Some(Utc::now()));
                    let zalopay_app_id = effective_zalopay.effective_app_id().ok();

                    let mut tx = self.pool.begin().await?;
                    // Strict global lock ordering: provider_tx advisory lock BEFORE payment group lock.
                    lock_provider_tx_xact(&mut tx, &provider_tx_id).await?;
                    let group =
                        lock_payment_group_tx(&mut tx, &zp_cand.order_id, &zp_cand.order_group_id)
                            .await?;
                    if let Some(locked) = group.iter().find(|p| p.id == zp_cand.id).cloned() {
                        if matches!(locked.status.as_str(), "succeeded" | "refunded") {
                            tx.commit().await?;
                            return Err(PaymentError::Conflict(format!(
                                "cannot cancel payment in status '{}'",
                                locked.status
                            )));
                        }
                        if locked.status == "pending" {
                            let acct =
                                check_provider_tx_accounting_tx(&mut tx, &provider_tx_id).await?;
                            if !acct.is_accounted() {
                                if resp.amount == locked.amount_vnd {
                                    let order_already_succeeded =
                                        has_conflicting_succeeded_payment(&group, &locked);
                                    let has_cancelled_alloc =
                                        has_cancelled_allocation_tx(&mut tx, locked.id).await?;
                                    if order_already_succeeded || has_cancelled_alloc {
                                        let next_status = if has_cancelled_alloc {
                                            "cancelled"
                                        } else {
                                            "superseded"
                                        };
                                        record_late_payment_refund_tx(
                                            &mut tx,
                                            &locked,
                                            &provider_tx_id,
                                            resp.amount,
                                            Some(next_status),
                                            "auto_closed:cancel_query_late_refund",
                                            zalopay_app_id,
                                            &self.metrics,
                                        )
                                        .await?;
                                        let updated = sqlx::query_as::<_, PaymentRecord>(
                                            "SELECT * FROM payments WHERE id = $1",
                                        )
                                        .bind(locked.id)
                                        .fetch_one(&mut *tx)
                                        .await?;
                                        let allocations =
                                            fetch_allocations_tx(&mut tx, updated.id).await?;
                                        tx.commit().await?;
                                        return Ok(PaymentWithAllocations {
                                            payment: updated,
                                            allocations,
                                            awaiting_topup: None,
                                        });
                                    } else {
                                        let confirmed = confirm_online_payment_tx(
                                            &mut tx,
                                            &locked,
                                            &provider_tx_id,
                                            occurred_at,
                                            Some("auto_closed:cancel_query_confirm"),
                                            trace_id,
                                            &self.metrics,
                                        )
                                        .await?;
                                        tx.commit().await?;
                                        self.emit_sse(&confirmed);
                                        if !is_reconciliation_topup_payment(&confirmed) {
                                            self.cancel_awaiting_topup_after_original_paid(
                                                confirmed.id,
                                                trace_id,
                                            )
                                            .await;
                                        }
                                        info!(
                                            trace_id = %trace_id,
                                            payment_id = %confirmed.id,
                                            provider_tx_id = %provider_tx_id,
                                            "ZaloPay /v2/query returned 1 during cancel_payment; confirmed instead of cancelling"
                                        );
                                        return Err(PaymentError::Conflict(
                                            "cannot cancel payment in status 'succeeded'"
                                                .to_string(),
                                        ));
                                    }
                                } else {
                                    // Mismatched amount: enqueue reconciliation once and mark amount_mismatch
                                    // before cancelling below so the order does not confirm on wrong amount.
                                    enqueue_reconciliation_item_tx(
                                        &mut tx,
                                        None,
                                        &locked.provider,
                                        &provider_tx_id,
                                        Some(locked.id),
                                        Some(&locked.provider_order_code),
                                        Some(locked.amount_vnd),
                                        resp.amount,
                                        "amount_mismatch",
                                        occurred_at,
                                        "reconciliation",
                                        None,
                                    )
                                    .await?;
                                    sqlx::query(
                                        r#"
                                        UPDATE payments
                                        SET provider_final_status = COALESCE(provider_final_status, $1),
                                            provider_next_check_at = NULL,
                                            updated_at = NOW()
                                        WHERE id = $2
                                        "#,
                                    )
                                    .bind(PROVIDER_FINAL_STATUS_AMOUNT_MISMATCH)
                                    .bind(locked.id)
                                    .execute(&mut *tx)
                                    .await?;
                                }
                            }
                        }
                    }
                    tx.commit().await?;
                }
                Ok(Ok(resp)) if resp.return_code == ZALOPAY_RETURN_SUCCESS => {
                    // F-08 / H-11 / UC-PAY06: Never confirm without valid `zp_trans_id`/`amount`
                    // and NEVER cancel a payment that ZaloPay reports as paid (`return_code == 1`)
                    // with incomplete metadata. Route through the shared attempt counter, cooldown,
                    // and `reconciliation_queue` (`manual_review`) ceiling escalation.
                    let detail = format!(
                        "zalopay return_code=1 with incomplete metadata (zp_trans_id={}, amount={})",
                        resp.zp_trans_id, resp.amount
                    );
                    let _ = self
                        .handle_zalopay_watchdog_deferral(
                            &zp_cand,
                            ZaloPayWatchdogDeferralKind::IncompletePaid,
                            (Some(resp.return_code), Some(resp.is_processing)),
                            &detail,
                            trace_id,
                        )
                        .await?;
                }
                Ok(Ok(resp)) => {
                    cancel_zalopay_last_query =
                        Some((Some(resp.return_code), Some(resp.is_processing)));
                    // F-09 + F-10: `return_code == 2` concludes `not_paid` (stops late sweep);
                    // `return_code == 3` (processing) or unknown clears `manual_review`, clears
                    // `provider_next_check_at`, and resets `provider_check_attempts = 0` so the
                    // 24h late-payment sweep starts with fresh 60s backoff and catches late money.
                    cancel_final_state_action = decide_zalopay_cancel_final_state(resp.return_code);
                    info!(
                        trace_id = %trace_id,
                        payment_id = %zp_cand.id,
                        app_trans_id = %zp_cand.provider_order_code,
                        return_code = resp.return_code,
                        is_processing = resp.is_processing,
                        final_state_action = cancel_final_state_action.as_sql_mode(),
                        "ZaloPay /v2/query returned non-success during cancel_payment; cancelling"
                    );
                }
                Ok(Err(e)) => {
                    cancel_zalopay_last_query = Some((None, None));
                    if expiry_watchdog {
                        cancel_final_state_action = self
                            .handle_zalopay_watchdog_deferral(
                                &zp_cand,
                                ZaloPayWatchdogDeferralKind::ProviderError,
                                (None, None),
                                &e.to_string(),
                                trace_id,
                            )
                            .await?;
                    } else {
                        cancel_final_state_action = ZaloPayCancelFinalStateAction::ReopenLateSweep;
                        warn!(
                            trace_id = %trace_id,
                            payment_id = %zp_cand.id,
                            app_trans_id = %zp_cand.provider_order_code,
                            error = %e,
                            "ZaloPay /v2/query error during cancel_payment; cancelling and leaving for p3 late sweep"
                        );
                    }
                }
                Err(_) => {
                    cancel_zalopay_last_query = Some((None, None));
                    if expiry_watchdog {
                        cancel_final_state_action = self
                            .handle_zalopay_watchdog_deferral(
                                &zp_cand,
                                ZaloPayWatchdogDeferralKind::ProviderError,
                                (None, None),
                                "zalopay query timed out",
                                trace_id,
                            )
                            .await?;
                    } else {
                        cancel_final_state_action = ZaloPayCancelFinalStateAction::ReopenLateSweep;
                        warn!(
                            trace_id = %trace_id,
                            payment_id = %zp_cand.id,
                            app_trans_id = %zp_cand.provider_order_code,
                            "ZaloPay /v2/query timed out during cancel_payment; cancelling and leaving for p3 late sweep"
                        );
                    }
                }
            }
        }

        let mut tx = self.pool.begin().await?;

        let payment = if let Some(pid) = payment_id {
            // D9-bis point 9: lock the entire checkout payment group in ascending id order before
            // emitting `payment.failed` with `aggregate_id = order_group_id` so concurrent actions
            // on sibling attempts (e.g., retry VietQR P1 vs P2) never invert outbox `seq`.
            let (pay_order_id, pay_group_id): (String, String) =
                sqlx::query_as("SELECT order_id, order_group_id FROM payments WHERE id = $1")
                    .bind(pid)
                    .fetch_optional(&mut *tx)
                    .await?
                    .ok_or_else(|| {
                        PaymentError::NotFound("pending payment not found".to_string())
                    })?;
            let group = lock_payment_group_tx(&mut tx, &pay_order_id, &pay_group_id).await?;
            group
                .into_iter()
                .find(|p| p.id == pid)
                .ok_or_else(|| PaymentError::NotFound("pending payment not found".to_string()))?
        } else if let Some(gid) = order_group_id.filter(|s| !s.trim().is_empty()) {
            // review2-P P1-3: lock group in ascending id order and retry once on an all-superseded
            // Read Committed EPQ snapshot so concurrent `create_payment(supersede_previous=true)`
            // never causes `cancel_payment(order_group_id)` to miss the newly inserted P2.
            let mut group = lock_payment_group_tx(&mut tx, gid, gid).await?;
            if select_payment_for_group_action(&group) == GroupPaymentSelection::AllSupersededRetry
            {
                group = lock_payment_group_tx(&mut tx, gid, gid).await?;
            }
            match select_payment_for_group_action(&group) {
                GroupPaymentSelection::Found(idx) => group.swap_remove(idx),
                GroupPaymentSelection::Empty => {
                    return Err(PaymentError::NotFound(
                        "pending payment not found".to_string(),
                    ));
                }
                GroupPaymentSelection::AllSupersededRetry => {
                    return Err(PaymentError::Conflict(
                        "payment group was concurrently superseded; retry cancellation".to_string(),
                    ));
                }
            }
        } else {
            return Err(PaymentError::Validation(
                "payment_id or order_group_id is required".to_string(),
            ));
        };

        // P1-3: Terminal unpaid states (`cancelled`, `expired`, `failed`, `superseded`) are
        // already cancelled (idempotent success); paid states (`succeeded`, `refunded`) stay Conflict.
        if is_payment_already_cancelled_terminal(&payment.status) {
            let allocations = fetch_allocations_tx(&mut tx, payment.id).await?;
            tx.commit().await?;
            return Ok(PaymentWithAllocations {
                payment,
                allocations,
                awaiting_topup: None,
            });
        }
        if payment.status != "pending" {
            return Err(PaymentError::Conflict(format!(
                "cannot cancel payment in status '{}'",
                payment.status
            )));
        }

        // UC-A14: Hold expiry of the original pending payment while an underpayment reconciliation
        // item is `awaiting_topup`, so order-expiry watchdog defers without cancelling the order.
        // Explicit user/admin cancellations (`expiry_watchdog == false`) remain allowed and
        // cancel the linked top-up payment + revert the reconciliation item back to `pending`.
        if expiry_watchdog {
            let awaiting_topup: bool = sqlx::query_scalar(
                r#"
                SELECT EXISTS(
                    SELECT 1
                    FROM reconciliation_queue
                    WHERE expected_payment_id = $1
                      AND resolution_status = 'awaiting_topup'
                )
                "#,
            )
            .bind(payment.id)
            .fetch_one(&mut *tx)
            .await?;
            if awaiting_topup {
                return Err(PaymentError::FailedPrecondition(
                    "PAYMENT_AWAITING_TOPUP: payment has an active reconciliation top-up request; deferring expiry"
                        .to_string(),
                ));
            }
        }

        if payment.method == "COD" {
            sqlx::query(
                r#"
                UPDATE payment_shop_allocations
                SET escrow_status = 'cancelled'
                WHERE payment_id = $1 AND escrow_status = 'awaiting_collection'
                "#,
            )
            .bind(payment.id)
            .execute(&mut *tx)
            .await?;

            let updated = sync_cod_payment_status_tx(&mut tx, payment.id, &payment.status)
                .await?
                .unwrap_or(payment);
            let allocations = fetch_allocations_tx(&mut tx, updated.id).await?;
            tx.commit().await?;
            self.emit_sse(&updated);
            return Ok(PaymentWithAllocations {
                payment: updated,
                allocations,
                awaiting_topup: None,
            });
        }

        sqlx::query(
            r#"
            UPDATE payment_shop_allocations
            SET escrow_status = 'cancelled'
            WHERE payment_id = $1 AND escrow_status IN ('awaiting_collection', 'held')
            "#,
        )
        .bind(payment.id)
        .execute(&mut *tx)
        .await?;

        let (has_cancel_zp_query, cancel_zp_rc, cancel_zp_proc) = match cancel_zalopay_last_query {
            Some((rc, is_proc)) if payment.method == "ZALOPAY" => (true, rc, is_proc),
            _ => (false, None, None),
        };
        let cancel_final_mode = if payment.method == "ZALOPAY" {
            cancel_final_state_action.as_sql_mode()
        } else {
            ZaloPayCancelFinalStateAction::KeepExisting.as_sql_mode()
        };
        let updated = sqlx::query_as::<_, PaymentRecord>(
            r#"
            UPDATE payments
            SET status = 'cancelled',
                provider_final_status = CASE
                    WHEN $5 = 'not_paid'
                         AND (provider_final_status IS NULL OR provider_final_status = 'manual_review')
                        THEN 'not_paid'
                    WHEN $5 = 'reopen'
                         AND provider_final_status = 'manual_review'
                        THEN NULL
                    ELSE provider_final_status
                END,
                provider_next_check_at = CASE
                    WHEN $5 IN ('not_paid', 'reopen') THEN NULL
                    ELSE provider_next_check_at
                END,
                provider_check_attempts = CASE
                    WHEN $5 = 'reopen' THEN 0
                    ELSE provider_check_attempts
                END,
                provider_last_checked_at = CASE
                    WHEN $2 THEN NOW()
                    ELSE provider_last_checked_at
                END,
                provider_last_query_return_code = CASE
                    WHEN $2 THEN $3
                    ELSE provider_last_query_return_code
                END,
                provider_last_query_is_processing = CASE
                    WHEN $2 THEN $4
                    ELSE provider_last_query_is_processing
                END,
                updated_at = NOW()
            WHERE id = $1
            RETURNING *
            "#,
        )
        .bind(payment.id)
        .bind(has_cancel_zp_query)
        .bind(cancel_zp_rc)
        .bind(cancel_zp_proc)
        .bind(cancel_final_mode)
        .fetch_one(&mut *tx)
        .await?;

        let effective_reason = if reason.trim().is_empty() {
            "cancelled"
        } else {
            reason.trim()
        };

        insert_outbox_event(
            &mut tx,
            "payment.failed",
            &updated.order_group_id,
            trace_id,
            build_cancelled_payment_failed_payload(&updated, effective_reason),
        )
        .await?;

        let allocations = fetch_allocations_tx(&mut tx, updated.id).await?;
        tx.commit().await?;
        self.emit_sse(&updated);
        if !expiry_watchdog && !is_reconciliation_topup_payment(&updated) {
            if let Err(err) = self
                .cancel_awaiting_topup_for_original_payment(
                    updated.id,
                    "Đơn hàng gốc đã hủy trong lúc chờ chuyển bù",
                )
                .await
            {
                warn!(
                    trace_id = %trace_id,
                    payment_id = %updated.id,
                    error = %err,
                    "failed to revert awaiting_topup reconciliation item after payment cancellation"
                );
            }
        }
        Ok(PaymentWithAllocations {
            payment: updated,
            allocations,
            awaiting_topup: None,
        })
    }

    /// Processes a signature-verified webhook payload inside a strict ACID PostgreSQL transaction.
    /// Gate guarantee: sending the same `provider_tx_id` 10 times processes & ledger-posts ONCE,
    /// returning `Ok(WebhookProcessResult { duplicate: true, .. })` on all repeats.
    pub async fn process_verified_webhook(
        &self,
        mut payload: IncomingWebhookPayload,
        raw_json: serde_json::Value,
        default_provider: &str,
        trace_id: &str,
    ) -> Result<WebhookProcessResult> {
        payload.normalize_and_validate()?;

        let webhook_status = payload.classify_status();
        if webhook_status == WebhookEventStatus::NonFinal {
            // P1-1: Non-final statuses (PENDING/PROCESSING) must NOT insert into webhook_events
            // or claim provider_tx_id, so a subsequent SUCCEEDED webhook with the same tx ID
            // processes normally instead of being treated as duplicate.
            self.metrics.record_webhook("ignored");
            info!(
                trace_id = %trace_id,
                provider_tx_id = %payload.provider_tx_id,
                webhook_status = %payload.status,
                "non-final webhook status ignored without recording provider_tx_id"
            );
            let payment_id = payload.parsed_payment_id();
            return Ok(WebhookProcessResult {
                status: "ignored".to_string(),
                provider_tx_id: payload.provider_tx_id,
                payment_id,
                duplicate: false,
            });
        }

        let provider = payload
            .provider
            .clone()
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| default_provider.to_string());

        let parsed_payment_id = payload.parsed_payment_id();
        let extracted_code = payload.extracted_order_code();
        let order_ref = payload.effective_order_ref().map(ToString::to_string);
        let webhook_occurred_at = payload
            .occurred_at
            .as_deref()
            .and_then(parse_provider_timestamp);

        let mut tx = self.pool.begin().await?;

        // P0-1: Serialize all gateway_clearing accounting paths per provider_tx_id BEFORE acquiring
        // any table/group row locks to guarantee zero AB-BA deadlocks and zero double debits.
        lock_provider_tx_xact(&mut tx, &payload.provider_tx_id).await?;

        // Step 1: Atomic DB-level deduplication by unique `provider_tx_id`
        let inserted_event_id: Option<Uuid> = sqlx::query_scalar(
            r#"
            INSERT INTO webhook_events (
                provider, provider_tx_id, order_ref, amount_vnd, status, raw_payload, signature_verified
            )
            VALUES ($1, $2, $3, $4, 'ignored', $5, TRUE)
            ON CONFLICT (provider_tx_id) DO NOTHING
            RETURNING id
            "#,
        )
        .bind(&provider)
        .bind(&payload.provider_tx_id)
        .bind(order_ref.as_deref().or(extracted_code.as_deref()))
        .bind(payload.amount_vnd)
        .bind(&raw_json)
        .fetch_optional(&mut *tx)
        .await?;

        let Some(webhook_event_id) = inserted_event_id else {
            // p4 Item G: Verify whether the existing `webhook_events.provider_tx_id` belongs to the
            // same provider and payment/order_ref. Cross-provider or cross-payment collisions must
            // NEVER be silently dropped as duplicates — enqueue once for reconciliation + log ERROR.
            let existing_row: Option<(Uuid, String, Option<Uuid>, Option<String>)> =
                sqlx::query_as(
                    "SELECT id, provider, payment_id, order_ref FROM webhook_events WHERE provider_tx_id = $1",
                )
                .bind(&payload.provider_tx_id)
                .fetch_optional(&mut *tx)
                .await?;

            let incoming_candidate = find_payment_for_webhook_tx(
                &mut tx,
                parsed_payment_id,
                extracted_code.as_deref(),
                payload.order_group_id.as_deref(),
                payload.order_id.as_deref(),
            )
            .await?;
            let incoming_payment_id = incoming_candidate
                .as_ref()
                .map(|p| p.id)
                .or(parsed_payment_id);
            let incoming_order_ref = order_ref.as_deref().or(extracted_code.as_deref());

            if let Some((existing_id, existing_provider, existing_payment_id, existing_order_ref)) =
                existing_row
            {
                if !is_same_webhook_target(
                    &existing_provider,
                    existing_payment_id,
                    existing_order_ref.as_deref(),
                    &provider,
                    incoming_payment_id,
                    incoming_order_ref,
                ) {
                    let target_key = incoming_payment_id
                        .map(|id| id.to_string())
                        .or_else(|| incoming_order_ref.map(ToString::to_string))
                        .unwrap_or_else(|| "unknown".to_string());
                    let collision_tx_id = format!(
                        "tx-collision:{}:{}:{}",
                        provider, payload.provider_tx_id, target_key
                    );
                    enqueue_reconciliation_item_tx(
                        &mut tx,
                        Some(existing_id),
                        &provider,
                        &collision_tx_id,
                        incoming_payment_id,
                        incoming_order_ref,
                        incoming_candidate.as_ref().map(|p| p.amount_vnd),
                        payload.amount_vnd,
                        "provider_tx_id_collision",
                        webhook_occurred_at,
                        "webhook",
                        None,
                    )
                    .await?;
                    tx.commit().await?;
                    self.metrics.record_webhook("provider_tx_id_collision");
                    error!(
                        trace_id = %trace_id,
                        provider_tx_id = %payload.provider_tx_id,
                        existing_provider = %existing_provider,
                        incoming_provider = %provider,
                        existing_payment_id = ?existing_payment_id,
                        incoming_payment_id = ?incoming_payment_id,
                        existing_order_ref = ?existing_order_ref,
                        incoming_order_ref = ?incoming_order_ref,
                        "webhook provider_tx_id collision across providers or payments; queued for manual reconciliation"
                    );
                    return Ok(WebhookProcessResult {
                        status: "provider_tx_id_collision".to_string(),
                        provider_tx_id: payload.provider_tx_id,
                        payment_id: incoming_payment_id,
                        duplicate: false,
                    });
                }
            }

            tx.commit().await?;
            self.metrics.record_webhook("duplicate_ignored");
            info!(
                trace_id = %trace_id,
                provider_tx_id = %payload.provider_tx_id,
                "duplicate webhook ignored idempotently"
            );
            return Ok(WebhookProcessResult {
                status: "duplicate_ignored".to_string(),
                provider_tx_id: payload.provider_tx_id,
                payment_id: incoming_payment_id,
                duplicate: true,
            });
        };

        // Step 2: Locate matching payment read-only first, then lock the entire checkout group
        // in strictly ascending `id` order (`ORDER BY id ASC FOR UPDATE`) to eliminate AB-BA
        // deadlocks with `create_payment` or sibling webhooks (P1-5).
        let candidate = find_payment_for_webhook_tx(
            &mut tx,
            parsed_payment_id,
            extracted_code.as_deref(),
            payload.order_group_id.as_deref(),
            payload.order_id.as_deref(),
        )
        .await?;

        let (payment, order_already_succeeded, has_cancelled_alloc) = if let Some(found) = candidate
        {
            let group =
                lock_payment_group_tx(&mut tx, &found.order_id, &found.order_group_id).await?;
            let locked = group
                .iter()
                .find(|p| p.id == found.id)
                .cloned()
                .unwrap_or(found);
            let already_succeeded = has_conflicting_succeeded_payment(&group, &locked);
            let cancelled_alloc = has_cancelled_allocation_tx(&mut tx, locked.id).await?;
            (Some(locked), already_succeeded, cancelled_alloc)
        } else {
            (None, false, false)
        };

        // P0-1: If this provider_tx_id was already accounted for by reconciliation/expiry/queue
        // (on payments, finalized reconciliation_queue, or tx-scoped refunds), skip double debit.
        if webhook_status == WebhookEventStatus::Succeeded {
            let acct = check_provider_tx_accounting_tx(&mut tx, &payload.provider_tx_id).await?;
            if acct.is_accounted() {
                sqlx::query(
                    r#"
                    UPDATE webhook_events
                    SET payment_id = $1, status = 'processed', processed_at = NOW()
                    WHERE id = $2
                    "#,
                )
                .bind(payment.as_ref().map(|p| p.id))
                .bind(webhook_event_id)
                .execute(&mut *tx)
                .await?;

                tx.commit().await?;
                self.metrics.record_webhook("already_accounted");
                info!(
                    trace_id = %trace_id,
                    provider_tx_id = %payload.provider_tx_id,
                    "webhook skipped idempotently because provider_tx_id is already accounted for"
                );
                return Ok(WebhookProcessResult {
                    status: "already_accounted".to_string(),
                    provider_tx_id: payload.provider_tx_id,
                    payment_id: payment.map(|p| p.id),
                    duplicate: true,
                });
            }
        }

        let decision = if webhook_status == WebhookEventStatus::Unexpected {
            WebhookDecision::QueueReconciliation {
                reason: "unexpected_webhook_status",
            }
        } else if let Some(p) = payment.as_ref().filter(|p| p.method != "VIETQR") {
            WebhookDecision::QueueReconciliation {
                reason: if p.method == "COD" {
                    "unexpected_cod_webhook"
                } else {
                    "webhook_method_mismatch"
                },
            }
        } else {
            let base = decide_webhook_action(
                payment.as_ref().map(|p| p.status.as_str()),
                payment.as_ref().map(|p| p.amount_vnd),
                payload.amount_vnd,
                webhook_status,
                order_already_succeeded,
                has_cancelled_alloc,
            );
            // UC-A14: Any transfer arriving for a non-pending reconciliation top-up payment
            // (e.g. after the original payment was paid in full, the order was cancelled, or the
            // top-up expired) goes into `reconciliation_queue` with zero ledger postings so
            // accounting can REFUND it, distinguishing already-paid vs cancelled original payments.
            match (&payment, base) {
                (Some(p), WebhookDecision::LatePaymentRefund { .. })
                    if is_reconciliation_topup_payment(p) =>
                {
                    let reason = classify_late_topup_reason_tx(&mut tx, p).await?;
                    WebhookDecision::QueueReconciliation { reason }
                }
                (_, other) => other,
            }
        };

        match decision {
            WebhookDecision::IgnoreNonFinal => {
                unreachable!("non-final webhook returns before DB transaction")
            }
            WebhookDecision::QueueReconciliation { reason } => {
                // P1-1: Deduplicate via advisory lock + WHERE NOT EXISTS + ON CONFLICT DO NOTHING
                // (never aborts tx with 25P02, works with or without unique index on provider_tx_id).
                enqueue_reconciliation_item_with_note_tx(
                    &mut tx,
                    Some(webhook_event_id),
                    &provider,
                    &payload.provider_tx_id,
                    payment.as_ref().map(|p| p.id),
                    order_ref.as_deref().or(extracted_code.as_deref()),
                    payment.as_ref().map(|p| p.amount_vnd),
                    payload.amount_vnd,
                    reason,
                    webhook_occurred_at,
                    "webhook",
                    None,
                    late_topup_queue_note(reason),
                )
                .await?;

                sqlx::query(
                    r#"
                    UPDATE webhook_events
                    SET payment_id = $1, status = 'mismatched', processed_at = NOW()
                    WHERE id = $2
                    "#,
                )
                .bind(payment.as_ref().map(|p| p.id))
                .bind(webhook_event_id)
                .execute(&mut *tx)
                .await?;

                tx.commit().await?;
                self.metrics.record_webhook(reason);
                warn!(
                    trace_id = %trace_id,
                    provider_tx_id = %payload.provider_tx_id,
                    reason = reason,
                    actual_amount_vnd = payload.amount_vnd,
                    expected_amount_vnd = ?payment.as_ref().map(|p| p.amount_vnd),
                    "webhook queued for manual reconciliation"
                );

                Ok(WebhookProcessResult {
                    status: format!("queued_for_reconciliation:{reason}"),
                    provider_tx_id: payload.provider_tx_id,
                    payment_id: payment.map(|p| p.id),
                    duplicate: false,
                })
            }

            WebhookDecision::MarkFailed => {
                let p = payment.expect("payment present for MarkFailed");
                let updated = if p.status == "pending" {
                    sqlx::query(
                        r#"
                        UPDATE payment_shop_allocations
                        SET escrow_status = 'cancelled'
                        WHERE payment_id = $1 AND escrow_status IN ('awaiting_collection', 'held')
                        "#,
                    )
                    .bind(p.id)
                    .execute(&mut *tx)
                    .await?;

                    // P1-1: Do NOT store provider_tx_id on failed payments so failed webhooks
                    // never occupy payments.provider_tx_id UNIQUE or mask a subsequent real transfer.
                    let row = sqlx::query_as::<_, PaymentRecord>(
                        r#"
                        UPDATE payments
                        SET status = 'failed', updated_at = NOW()
                        WHERE id = $1
                        RETURNING *
                        "#,
                    )
                    .bind(p.id)
                    .fetch_one(&mut *tx)
                    .await?;

                    if is_reconciliation_topup_payment(&row) {
                        // UC-A14: Top-up failure reverts the reconciliation item back to `pending`
                        // with a note and NEVER emits a synthetic order payment.failed event.
                        revert_awaiting_topup_item_tx(
                            &mut tx,
                            row.id,
                            "Thanh toán chuyển bù thất bại",
                        )
                        .await?;
                    } else {
                        insert_outbox_event(
                            &mut tx,
                            "payment.failed",
                            &row.order_group_id,
                            trace_id,
                            json!({
                                "payment_id": row.id.to_string(),
                                "order_group_id": row.order_group_id,
                                "order_id": row.order_id,
                                "user_id": row.user_id,
                                "reason": payload.status,
                                "sales_channel": row.sales_channel,
                                "storefront_shop_id": row.storefront_shop_id,
                            }),
                        )
                        .await?;
                    }
                    Some(row)
                } else {
                    None
                };

                sqlx::query(
                    r#"
                    UPDATE webhook_events
                    SET payment_id = $1, status = 'processed', processed_at = NOW()
                    WHERE id = $2
                    "#,
                )
                .bind(p.id)
                .bind(webhook_event_id)
                .execute(&mut *tx)
                .await?;

                tx.commit().await?;
                self.metrics.record_webhook("failed");
                if let Some(ref u) = updated {
                    self.emit_sse(u);
                }

                Ok(WebhookProcessResult {
                    status: "payment_marked_failed".to_string(),
                    provider_tx_id: payload.provider_tx_id,
                    payment_id: Some(p.id),
                    duplicate: false,
                })
            }

            WebhookDecision::LatePaymentRefund { reason } => {
                let p = payment.expect("payment present for LatePaymentRefund");
                let pending_next_status = if reason == "payment_has_cancelled_allocation" {
                    Some("cancelled")
                } else if reason == "order_already_has_succeeded_payment" {
                    Some("superseded")
                } else {
                    None
                };
                record_late_payment_refund_tx(
                    &mut tx,
                    &p,
                    &payload.provider_tx_id,
                    payload.amount_vnd,
                    pending_next_status,
                    "auto_closed:webhook_late_refund",
                    None,
                    &self.metrics,
                )
                .await?;

                sqlx::query(
                    r#"
                    UPDATE webhook_events
                    SET payment_id = $1, status = 'late_refund_queued', processed_at = NOW()
                    WHERE id = $2
                    "#,
                )
                .bind(p.id)
                .bind(webhook_event_id)
                .execute(&mut *tx)
                .await?;

                tx.commit().await?;
                self.metrics.record_webhook("late_refund_queued");
                warn!(
                    trace_id = %trace_id,
                    payment_id = %p.id,
                    order_id = %p.order_id,
                    provider_tx_id = %payload.provider_tx_id,
                    reason = reason,
                    "late/superseded webhook triggered automatic pending late_payment refund"
                );

                Ok(WebhookProcessResult {
                    status: "late_payment_refund_queued".to_string(),
                    provider_tx_id: payload.provider_tx_id,
                    payment_id: Some(p.id),
                    duplicate: false,
                })
            }

            WebhookDecision::ConfirmPayment => {
                let p = payment.expect("payment present for ConfirmPayment");
                let confirm_outcome = confirm_online_or_topup_payment_tx(
                    &mut tx,
                    &p,
                    &payload.provider_tx_id,
                    webhook_occurred_at,
                    Some(webhook_event_id),
                    "webhook",
                    Some("auto_closed:webhook_confirm"),
                    trace_id,
                    &self.metrics,
                )
                .await?;

                match confirm_outcome {
                    OnlineConfirmOutcome::Confirmed {
                        payment: updated,
                        original_payment,
                    } => {
                        sqlx::query(
                            r#"
                            UPDATE webhook_events
                            SET payment_id = $1, status = 'processed', processed_at = NOW()
                            WHERE id = $2
                            "#,
                        )
                        .bind(p.id)
                        .bind(webhook_event_id)
                        .execute(&mut *tx)
                        .await?;

                        tx.commit().await?;

                        self.metrics.record_webhook("confirmed");
                        self.emit_sse(&updated);
                        if let Some(ref orig) = original_payment {
                            self.emit_sse(orig);
                        } else if !is_reconciliation_topup_payment(&updated) {
                            self.cancel_awaiting_topup_after_original_paid(updated.id, trace_id)
                                .await;
                        }
                        info!(
                            trace_id = %trace_id,
                            payment_id = %updated.id,
                            original_payment_id = ?original_payment.as_ref().map(|o| o.id),
                            order_group_id = %updated.order_group_id,
                            order_id = %updated.order_id,
                            provider_tx_id = %payload.provider_tx_id,
                            amount_vnd = updated.amount_vnd,
                            "VietQR payment confirmed via webhook"
                        );

                        Ok(WebhookProcessResult {
                            status: "processed".to_string(),
                            provider_tx_id: payload.provider_tx_id,
                            payment_id: Some(updated.id),
                            duplicate: false,
                        })
                    }
                    OnlineConfirmOutcome::TopupRejected {
                        topup_payment,
                        reason,
                    } => {
                        sqlx::query(
                            r#"
                            UPDATE webhook_events
                            SET payment_id = $1, status = 'mismatched', processed_at = NOW()
                            WHERE id = $2
                            "#,
                        )
                        .bind(p.id)
                        .bind(webhook_event_id)
                        .execute(&mut *tx)
                        .await?;

                        tx.commit().await?;
                        self.metrics.record_webhook(reason);
                        self.emit_sse(&topup_payment);
                        warn!(
                            trace_id = %trace_id,
                            topup_payment_id = %topup_payment.id,
                            provider_tx_id = %payload.provider_tx_id,
                            amount_vnd = topup_payment.amount_vnd,
                            reason = reason,
                            "reconciliation top-up transfer could not be applied to original payment; queued for manual refund"
                        );

                        Ok(WebhookProcessResult {
                            status: format!("queued_for_reconciliation:{reason}"),
                            provider_tx_id: payload.provider_tx_id,
                            payment_id: Some(topup_payment.id),
                            duplicate: false,
                        })
                    }
                }
            }
        }
    }

    /// Processes an incoming ZaloPay v2 callback (`POST /webhooks/zalopay`) per F2, F2-bis & F5.
    ///
    /// Strict verification order (F2 / F2-bis):
    /// 1. Constant-time MAC verification `HMAC-SHA256(key2, raw_data)` — fail returns `InvalidMac`
    ///    (`return_code = -1`) with **zero DB writes**; never logs keys, full MAC, or raw body.
    /// 2. Parse `data` & verify `app_id` and `app_trans_id` match one of our `ZALOPAY` payments.
    /// 3. Normalize `server_time` (seconds vs milliseconds, threshold `1e11`); if `|now - server_time| > 300s`,
    ///    NEVER confirm from callback body — query `/v2/query` and process strictly from the
    ///    authoritative query response.
    /// 4. Check `amount` (mismatch -> `reconciliation_queue`, 0 confirm).
    /// 5. Idempotent deduplication by `zp_trans_id` (`webhook_events.provider_tx_id UNIQUE`);
    ///    late/superseded payments create a `late_payment` refund without confirming the order (F5).
    pub async fn process_zalopay_callback(
        &self,
        req: ZaloPayCallbackRequest,
        trace_id: &str,
    ) -> Result<ZaloPayCallbackOutcome> {
        let effective_zalopay = self.effective_zalopay().await?;
        // Production safety guard: refuse mock mode or placeholder key2 in production.
        effective_zalopay.ensure_callback_usable()?;

        // Step 1: Constant-time MAC verification FIRST (0 DB reads/writes on failure).
        if verify_callback(&req.data, &req.mac, effective_zalopay.effective_key2()).is_err() {
            self.metrics.record_webhook("zalopay_rejected_signature");
            warn!(
                trace_id = %trace_id,
                callback_type = req.callback_type,
                "rejected ZaloPay callback due to invalid MAC"
            );
            return Ok(ZaloPayCallbackOutcome::InvalidMac);
        }

        if req.callback_type != 1 {
            self.metrics.record_webhook("zalopay_unsupported_type");
            warn!(
                trace_id = %trace_id,
                callback_type = req.callback_type,
                "rejected unsupported ZaloPay callback type"
            );
            return Ok(ZaloPayCallbackOutcome::Rejected {
                reason: "unsupported callback type".to_string(),
            });
        }

        // Step 2: Parse callback payload and verify app_id + app_trans_id match our ZALOPAY payment.
        let data: ZaloPayCallbackData = match serde_json::from_str(&req.data) {
            Ok(d) => d,
            Err(_) => {
                self.metrics.record_webhook("zalopay_invalid_data");
                warn!(
                    trace_id = %trace_id,
                    "rejected ZaloPay callback with malformed data JSON"
                );
                return Ok(ZaloPayCallbackOutcome::Rejected {
                    reason: "invalid callback data".to_string(),
                });
            }
        };

        let expected_app_id = effective_zalopay.effective_app_id()?;
        if data.app_id != expected_app_id {
            self.metrics.record_webhook("zalopay_app_id_mismatch");
            warn!(
                trace_id = %trace_id,
                received_app_id = data.app_id,
                expected_app_id = expected_app_id,
                "rejected ZaloPay callback due to app_id mismatch"
            );
            return Ok(ZaloPayCallbackOutcome::Rejected {
                reason: "app_id mismatch".to_string(),
            });
        }

        let app_trans_id = data.app_trans_id.trim();
        if app_trans_id.is_empty() || data.zp_trans_id <= 0 || data.amount <= 0 {
            self.metrics.record_webhook("zalopay_invalid_fields");
            return Ok(ZaloPayCallbackOutcome::Rejected {
                reason: "missing or invalid app_trans_id, zp_trans_id, or amount".to_string(),
            });
        }

        let Some(found_payment) = sqlx::query_as::<_, PaymentRecord>(
            "SELECT * FROM payments WHERE provider_order_code = $1 AND method = 'ZALOPAY'",
        )
        .bind(app_trans_id)
        .fetch_optional(&self.pool)
        .await?
        else {
            self.metrics.record_webhook("zalopay_unknown_app_trans_id");
            warn!(
                trace_id = %trace_id,
                app_trans_id = app_trans_id,
                "rejected ZaloPay callback for unknown app_trans_id"
            );
            return Ok(ZaloPayCallbackOutcome::Rejected {
                reason: "app_trans_id not found".to_string(),
            });
        };

        // Step 3: Normalize server_time (s vs ms per F2-bis) and enforce 300s replay window.
        let time_check = match check_server_time_window(
            data.server_time,
            Utc::now(),
            self.config.webhook_replay_window_secs,
        ) {
            Ok(c) => c,
            Err(_) => {
                self.metrics.record_webhook("zalopay_invalid_server_time");
                return Ok(ZaloPayCallbackOutcome::Rejected {
                    reason: "invalid server_time".to_string(),
                });
            }
        };

        let (effective_amount_vnd, effective_zp_trans_id, effective_paid_at, verified_via_query) =
            if time_check.within_window {
                (
                    data.amount,
                    data.zp_trans_id,
                    Some(time_check.normalized_at),
                    false,
                )
            } else {
                warn!(
                    trace_id = %trace_id,
                    payment_id = %found_payment.id,
                    app_trans_id = app_trans_id,
                    drift_secs = time_check.drift_secs,
                    "ZaloPay callback server_time outside replay window; querying /v2/query authoritatively"
                );
                let query_resp = match effective_zalopay.query_order(app_trans_id).await {
                    Ok(q) => q,
                    Err(e) => {
                        self.metrics.record_webhook("zalopay_query_retry");
                        warn!(
                            trace_id = %trace_id,
                            payment_id = %found_payment.id,
                            app_trans_id = app_trans_id,
                            error = %e,
                            "ZaloPay /v2/query failed during stale callback verification; requesting retry"
                        );
                        return Ok(ZaloPayCallbackOutcome::RetryableError {
                            reason: "query_order temporarily unavailable".to_string(),
                        });
                    }
                };

                match query_resp.return_code {
                    ZALOPAY_RETURN_SUCCESS => {
                        if query_resp.zp_trans_id <= 0 || query_resp.amount <= 0 {
                            self.metrics.record_webhook("zalopay_query_incomplete");
                            return Ok(ZaloPayCallbackOutcome::RetryableError {
                                reason: "incomplete query_order result".to_string(),
                            });
                        }
                        let q_paid_at = query_resp
                            .normalized_server_time()
                            .ok()
                            .flatten()
                            .or(Some(time_check.normalized_at));
                        (query_resp.amount, query_resp.zp_trans_id, q_paid_at, true)
                    }
                    ZALOPAY_RETURN_PROCESSING => {
                        self.metrics.record_webhook("zalopay_query_processing");
                        return Ok(ZaloPayCallbackOutcome::RetryableError {
                            reason: "order still processing".to_string(),
                        });
                    }
                    _ => {
                        self.metrics.record_webhook("zalopay_query_not_paid");
                        info!(
                            trace_id = %trace_id,
                            payment_id = %found_payment.id,
                            app_trans_id = app_trans_id,
                            query_return_code = query_resp.return_code,
                            "stale ZaloPay callback ignored because /v2/query reported non-success"
                        );
                        return Ok(ZaloPayCallbackOutcome::Ignored {
                            reason: "query_order reported payment not succeeded".to_string(),
                        });
                    }
                }
            };

        let provider_tx_id = effective_zp_trans_id.to_string();
        let provider_name = effective_zalopay.mode().provider_name().to_string();
        // Safe structured metadata only — NEVER persist raw MAC or signing keys.
        let safe_raw_payload = json!({
            "app_id": data.app_id,
            "app_trans_id": app_trans_id,
            "zp_trans_id": effective_zp_trans_id,
            "amount": effective_amount_vnd,
            "server_time": data.server_time,
            "verified_via_query": verified_via_query,
        });

        let mut tx = self.pool.begin().await?;

        // Step 4 & 5: Advisory lock -> idempotent webhook_events insert (UNIQUE provider_tx_id) ->
        // lock payment group -> amount check & confirmation / mismatch queue / late refund.
        lock_provider_tx_xact(&mut tx, &provider_tx_id).await?;

        let inserted_event_id: Option<Uuid> = sqlx::query_scalar(
            r#"
            INSERT INTO webhook_events (
                provider, provider_tx_id, order_ref, amount_vnd, status, raw_payload, signature_verified
            )
            VALUES ($1, $2, $3, $4, 'ignored', $5, TRUE)
            ON CONFLICT (provider_tx_id) DO NOTHING
            RETURNING id
            "#,
        )
        .bind(&provider_name)
        .bind(&provider_tx_id)
        .bind(app_trans_id)
        .bind(effective_amount_vnd)
        .bind(&safe_raw_payload)
        .fetch_optional(&mut *tx)
        .await?;

        let Some(webhook_event_id) = inserted_event_id else {
            // p4 Item G: Distinguish true duplicate (same provider + same payment/order_ref) from
            // cross-provider (VietQR <-> ZaloPay) or cross-payment `provider_tx_id` collision.
            let existing_row: Option<(Uuid, String, Option<Uuid>, Option<String>)> =
                sqlx::query_as(
                    "SELECT id, provider, payment_id, order_ref FROM webhook_events WHERE provider_tx_id = $1",
                )
                .bind(&provider_tx_id)
                .fetch_optional(&mut *tx)
                .await?;

            if let Some((existing_id, existing_provider, existing_payment_id, existing_order_ref)) =
                existing_row
            {
                if !is_same_webhook_target(
                    &existing_provider,
                    existing_payment_id,
                    existing_order_ref.as_deref(),
                    &provider_name,
                    Some(found_payment.id),
                    Some(app_trans_id),
                ) {
                    let collision_tx_id = format!(
                        "tx-collision:{}:{}:{}",
                        provider_name, provider_tx_id, found_payment.id
                    );
                    enqueue_reconciliation_item_tx(
                        &mut tx,
                        Some(existing_id),
                        &provider_name,
                        &collision_tx_id,
                        Some(found_payment.id),
                        Some(app_trans_id),
                        Some(found_payment.amount_vnd),
                        effective_amount_vnd,
                        "provider_tx_id_collision",
                        effective_paid_at,
                        "webhook",
                        None,
                    )
                    .await?;
                    tx.commit().await?;
                    self.metrics.record_webhook("zalopay_tx_collision");
                    error!(
                        trace_id = %trace_id,
                        provider_tx_id = %provider_tx_id,
                        existing_provider = %existing_provider,
                        incoming_provider = %provider_name,
                        existing_payment_id = ?existing_payment_id,
                        incoming_payment_id = %found_payment.id,
                        existing_order_ref = ?existing_order_ref,
                        incoming_order_ref = %app_trans_id,
                        "ZaloPay callback provider_tx_id collision across providers or payments; queued for manual reconciliation"
                    );
                    return Ok(ZaloPayCallbackOutcome::QueuedReconciliation {
                        payment_id: Some(found_payment.id),
                        provider_tx_id: collision_tx_id,
                        reason: "provider_tx_id_collision".to_string(),
                    });
                }
            }

            tx.commit().await?;
            self.metrics.record_webhook("zalopay_duplicate_ignored");
            info!(
                trace_id = %trace_id,
                provider_tx_id = %provider_tx_id,
                app_trans_id = app_trans_id,
                "duplicate ZaloPay callback ignored idempotently"
            );
            return Ok(ZaloPayCallbackOutcome::Duplicate {
                payment_id: Some(found_payment.id),
                provider_tx_id,
            });
        };

        let group = lock_payment_group_tx(
            &mut tx,
            &found_payment.order_id,
            &found_payment.order_group_id,
        )
        .await?;
        let locked = group
            .iter()
            .find(|p| p.id == found_payment.id)
            .cloned()
            .unwrap_or(found_payment);
        let order_already_succeeded = has_conflicting_succeeded_payment(&group, &locked);
        let has_cancelled_alloc = has_cancelled_allocation_tx(&mut tx, locked.id).await?;

        let acct = check_provider_tx_accounting_tx(&mut tx, &provider_tx_id).await?;
        if acct.is_accounted() {
            sqlx::query(
                r#"
                UPDATE webhook_events
                SET payment_id = $1, status = 'processed', processed_at = NOW()
                WHERE id = $2
                "#,
            )
            .bind(locked.id)
            .bind(webhook_event_id)
            .execute(&mut *tx)
            .await?;

            tx.commit().await?;
            self.metrics.record_webhook("zalopay_already_accounted");
            return Ok(ZaloPayCallbackOutcome::Duplicate {
                payment_id: Some(locked.id),
                provider_tx_id,
            });
        }

        let decision = decide_webhook_action(
            Some(locked.status.as_str()),
            Some(locked.amount_vnd),
            effective_amount_vnd,
            WebhookEventStatus::Succeeded,
            order_already_succeeded,
            has_cancelled_alloc,
        );

        match decision {
            WebhookDecision::QueueReconciliation { reason } => {
                enqueue_reconciliation_item_tx(
                    &mut tx,
                    Some(webhook_event_id),
                    &provider_name,
                    &provider_tx_id,
                    Some(locked.id),
                    Some(app_trans_id),
                    Some(locked.amount_vnd),
                    effective_amount_vnd,
                    reason,
                    effective_paid_at,
                    "webhook",
                    None,
                )
                .await?;

                sqlx::query(
                    r#"
                    UPDATE payments
                    SET provider_final_status = COALESCE(provider_final_status, $1),
                        provider_next_check_at = NULL,
                        updated_at = NOW()
                    WHERE id = $2
                    "#,
                )
                .bind(PROVIDER_FINAL_STATUS_AMOUNT_MISMATCH)
                .bind(locked.id)
                .execute(&mut *tx)
                .await?;

                sqlx::query(
                    r#"
                    UPDATE webhook_events
                    SET payment_id = $1, status = 'mismatched', processed_at = NOW()
                    WHERE id = $2
                    "#,
                )
                .bind(locked.id)
                .bind(webhook_event_id)
                .execute(&mut *tx)
                .await?;

                tx.commit().await?;
                self.metrics.record_webhook(reason);
                warn!(
                    trace_id = %trace_id,
                    payment_id = %locked.id,
                    provider_tx_id = %provider_tx_id,
                    reason = reason,
                    expected_amount_vnd = locked.amount_vnd,
                    actual_amount_vnd = effective_amount_vnd,
                    "ZaloPay callback queued for manual reconciliation"
                );
                Ok(ZaloPayCallbackOutcome::QueuedReconciliation {
                    payment_id: Some(locked.id),
                    provider_tx_id,
                    reason: reason.to_string(),
                })
            }
            WebhookDecision::LatePaymentRefund { reason } => {
                let pending_next_status = if reason == "payment_has_cancelled_allocation" {
                    Some("cancelled")
                } else if reason == "order_already_has_succeeded_payment" {
                    Some("superseded")
                } else {
                    None
                };
                record_late_payment_refund_tx(
                    &mut tx,
                    &locked,
                    &provider_tx_id,
                    effective_amount_vnd,
                    pending_next_status,
                    "auto_closed:zalopay_late_refund",
                    Some(expected_app_id),
                    &self.metrics,
                )
                .await?;

                sqlx::query(
                    r#"
                    UPDATE webhook_events
                    SET payment_id = $1, status = 'late_refund_queued', processed_at = NOW()
                    WHERE id = $2
                    "#,
                )
                .bind(locked.id)
                .bind(webhook_event_id)
                .execute(&mut *tx)
                .await?;

                tx.commit().await?;
                self.metrics.record_webhook("zalopay_late_refund_queued");
                warn!(
                    trace_id = %trace_id,
                    payment_id = %locked.id,
                    order_id = %locked.order_id,
                    provider_tx_id = %provider_tx_id,
                    reason = reason,
                    "late/superseded ZaloPay callback queued automatic late_payment refund"
                );
                Ok(ZaloPayCallbackOutcome::LateRefundQueued {
                    payment_id: locked.id,
                    provider_tx_id,
                    reason: reason.to_string(),
                })
            }
            WebhookDecision::ConfirmPayment => {
                let updated = confirm_online_payment_tx(
                    &mut tx,
                    &locked,
                    &provider_tx_id,
                    effective_paid_at,
                    Some("auto_closed:zalopay_callback_confirm"),
                    trace_id,
                    &self.metrics,
                )
                .await?;

                sqlx::query(
                    r#"
                    UPDATE webhook_events
                    SET payment_id = $1, status = 'processed', processed_at = NOW()
                    WHERE id = $2
                    "#,
                )
                .bind(locked.id)
                .bind(webhook_event_id)
                .execute(&mut *tx)
                .await?;

                tx.commit().await?;
                self.metrics.record_webhook("zalopay_confirmed");
                self.emit_sse(&updated);
                if !is_reconciliation_topup_payment(&updated) {
                    self.cancel_awaiting_topup_after_original_paid(updated.id, trace_id)
                        .await;
                }
                info!(
                    trace_id = %trace_id,
                    payment_id = %updated.id,
                    order_group_id = %updated.order_group_id,
                    order_id = %updated.order_id,
                    provider_tx_id = %provider_tx_id,
                    amount_vnd = updated.amount_vnd,
                    verified_via_query = verified_via_query,
                    "ZaloPay payment confirmed via callback"
                );
                Ok(ZaloPayCallbackOutcome::Confirmed {
                    payment_id: updated.id,
                    provider_tx_id,
                })
            }
            WebhookDecision::IgnoreNonFinal | WebhookDecision::MarkFailed => {
                tx.commit().await?;
                Ok(ZaloPayCallbackOutcome::Ignored {
                    reason: "non-confirmable callback decision".to_string(),
                })
            }
        }
    }

    /// Creates an idempotent refund capped at `paid_amount - already_refunded` (UC-PAY04 / F4 / F11).
    /// - When `require_approval_if_large == true` (manual admin refunds and `AdminResolveReturn`):
    ///   requires non-empty `requested_by`; if `amount_vnd >= PAYMENT_LARGE_REFUND_APPROVAL_VND` OR
    ///   the 24-hour rolling sum of manual refunds (`pending_approval`, `pending`, `completed`,
    ///   `manual_review`; excluding `rejected`) on the same `payment_id` plus `amount_vnd` reaches
    ///   the threshold, saves `status = 'pending_approval'` with **0 ledger postings and 0 outbox
    ///   events** until a different checker approves via [`Self::decide_refund_approval`].
    /// - When `require_approval_if_large == false` (automatic saga cancel / late payment, or legs
    ///   1..N of an admin-decided multi-payment return): bypasses two-person approval (never enters
    ///   `pending_approval`). For trusted service callers (`created_by_service == true`), a
    ///   non-empty trimmed `requested_by` is still persisted solely for maker attribution and
    ///   inclusion in the 24-hour F11 rolling manual refund sum; empty/absent `requested_by` stays
    ///   `NULL` (PRE-01).
    /// - For `ZALOPAY` payments entering `pending`: persists `provider_m_refund_id` and
    ///   `provider_status = 'pending'` in the DB transaction BEFORE dispatching `/v2/refund` (F4).
    pub async fn create_refund(&self, input: CreateRefundInput) -> Result<CreateRefundOutput> {
        self.create_refund_with_operation_total(input, None).await
    }

    /// Creates a refund with an optional `operation_total_vnd` across all payment legs of a single
    /// return refund operation so F11 large-refund two-person approval evaluates against
    /// `max(amount_vnd, operation_total_vnd)` + rolling 24h manual refunds (P2-1).
    pub async fn create_refund_with_operation_total(
        &self,
        input: CreateRefundInput,
        operation_total_vnd: Option<i64>,
    ) -> Result<CreateRefundOutput> {
        let mut out = self.create_refund_inner(input, operation_total_vnd).await?;
        self.hydrate_refund_order_code(&mut out.refund).await?;
        Ok(out)
    }

    async fn create_refund_inner(
        &self,
        input: CreateRefundInput,
        operation_total_vnd: Option<i64>,
    ) -> Result<CreateRefundOutput> {
        if input.idempotency_key.trim().is_empty() {
            return Err(PaymentError::Validation(
                "idempotency_key is required for refunds".to_string(),
            ));
        }
        if input.amount_vnd <= 0 {
            return Err(PaymentError::Validation(
                "refund amount_vnd must be positive".to_string(),
            ));
        }
        if operation_total_vnd.is_some_and(|total| total < 0) {
            return Err(PaymentError::Validation(
                "operation_total_vnd must be >= 0".to_string(),
            ));
        }
        let effective_approval_amount_vnd = effective_large_refund_approval_amount_vnd(
            input.amount_vnd,
            operation_total_vnd,
            input.created_by_service,
        )?;

        // F11 + PRE-01: When `require_approval_if_large == true`, non-empty `requested_by` is
        // mandatory. When `require_approval_if_large == false`, two-person approval is bypassed
        // (never enters `pending_approval`), while trusted service callers (`created_by_service`)
        // may still persist a trimmed non-empty `requested_by` (e.g. return legs 1..N) solely for
        // maker attribution and inclusion in the 24-hour F11 rolling manual refund sum.
        let trimmed_requested_by = input
            .requested_by
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string);
        let effective_requested_by: Option<String> = if input.require_approval_if_large {
            let maker = trimmed_requested_by.ok_or_else(|| {
                PaymentError::Validation(
                    "requested_by is required when require_approval_if_large is true".to_string(),
                )
            })?;
            Some(maker)
        } else if input.created_by_service {
            trimmed_requested_by
        } else {
            None
        };

        let mut tx = self.pool.begin().await?;

        if let Some(existing) =
            sqlx::query_as::<_, RefundRecord>("SELECT * FROM refunds WHERE idempotency_key = $1")
                .bind(&input.idempotency_key)
                .fetch_optional(&mut *tx)
                .await?
        {
            validate_existing_refund_replay(&mut *tx, &existing, &input).await?;
            tx.commit().await?;
            return Ok(CreateRefundOutput {
                refund: existing,
                already_existed: true,
            });
        }

        // D9-bis point 9 + R1-pay-03: locate target payment read-only first, then lock the entire
        // checkout payment group (plus any T27j-linked primary/address-surcharge payment groups
        // when F11 two-person approval applies) in ascending id order (`lock_payment_groups_tx`)
        // BEFORE locking allocations and inserting `payment.refunded` with
        // `aggregate_id = payment.order_group_id`.
        let target_meta: Option<(Uuid, String, String, String)> =
            if let Some(pid) = input.payment_id {
                sqlx::query_as(
                    "SELECT id, order_id, order_group_id, user_id FROM payments WHERE id = $1",
                )
                .bind(pid)
                .fetch_optional(&mut *tx)
                .await?
            } else if !input.order_id.trim().is_empty() {
                sqlx::query_as(
                    r#"
                SELECT p.id, p.order_id, p.order_group_id, p.user_id
                FROM payments p
                LEFT JOIN payment_shop_allocations a ON a.payment_id = p.id
                WHERE (p.order_id = $1 OR p.order_group_id = $1 OR a.order_id = $1)
                ORDER BY
                    CASE p.status
                        WHEN 'succeeded' THEN 1
                        WHEN 'refunded' THEN 2
                        WHEN 'pending' THEN 3
                        ELSE 4
                    END,
                    p.created_at DESC
                LIMIT 1
                "#,
                )
                .bind(input.order_id.trim())
                .fetch_optional(&mut *tx)
                .await?
            } else {
                return Err(PaymentError::Validation(
                    "payment_id or order_id is required for refund".to_string(),
                ));
            };

        let Some((target_payment_id, pay_order_id, pay_group_id, pay_user_id)) = target_meta else {
            return Err(PaymentError::NotFound(
                "payment not found for refund".to_string(),
            ));
        };

        let group = if input.require_approval_if_large {
            let mut lock_group_keys: Vec<(String, String)> =
                vec![(pay_order_id.clone(), pay_group_id.clone())];
            let pre_alloc_rows: Vec<(String, String, Option<String>)> = sqlx::query_as(
                r#"
                SELECT order_id, shop_id, order_code
                FROM payment_shop_allocations
                WHERE payment_id = $1
                ORDER BY id ASC
                "#,
            )
            .bind(target_payment_id)
            .fetch_all(&mut *tx)
            .await?;
            let pre_allocs: Vec<F11AllocationLinkageMeta> = pre_alloc_rows
                .into_iter()
                .map(|(order_id, shop_id, order_code)| F11AllocationLinkageMeta {
                    order_id,
                    shop_id,
                    order_code,
                })
                .collect();
            if let Some((alloc_order_id, alloc_shop_id, alloc_order_code)) =
                resolve_f11_linkage_target(
                    &pre_allocs,
                    input.order_id.trim(),
                    &pay_order_id,
                    &pay_group_id,
                )
            {
                let linked = find_linked_f11_payments_tx(
                    &mut tx,
                    alloc_order_id,
                    alloc_shop_id,
                    alloc_order_code,
                    &pay_user_id,
                )
                .await?;
                for (_, linked_oid, linked_gid) in linked {
                    if !lock_group_keys
                        .iter()
                        .any(|(o, g)| o == &linked_oid && g == &linked_gid)
                    {
                        lock_group_keys.push((linked_oid, linked_gid));
                    }
                }
            }
            lock_payment_groups_tx(&mut tx, &lock_group_keys).await?
        } else {
            lock_payment_group_tx(&mut tx, &pay_order_id, &pay_group_id).await?
        };
        let payment = group
            .into_iter()
            .find(|p| p.id == target_payment_id)
            .ok_or_else(|| PaymentError::NotFound("payment not found for refund".to_string()))?;

        let allocations = sqlx::query_as::<_, ShopAllocationRecord>(
            r#"
            SELECT * FROM payment_shop_allocations
            WHERE payment_id = $1
            ORDER BY id ASC
            FOR UPDATE
            "#,
        )
        .bind(payment.id)
        .fetch_all(&mut *tx)
        .await?;

        let requested_order_id = input.order_id.trim();
        let target_alloc: Option<&ShopAllocationRecord> = if allocations.is_empty() {
            None
        } else if let Some(a) = allocations
            .iter()
            .find(|a| a.order_id == requested_order_id)
        {
            Some(a)
        } else if allocations.len() == 1
            && (requested_order_id.is_empty()
                || requested_order_id == payment.order_id
                || requested_order_id == payment.order_group_id)
        {
            Some(&allocations[0])
        } else {
            return Err(PaymentError::Validation(format!(
                "order_id '{requested_order_id}' does not match any sub-order allocation on payment {}",
                payment.id
            )));
        };

        validate_create_refund_eligibility(
            &payment.method,
            &payment.status,
            payment.amount_vnd,
            target_alloc.map(|a| a.escrow_status.as_str()),
            input.amount_vnd,
            input.created_by_service,
        )?;

        let order_id = if let Some(alloc) = target_alloc {
            alloc.order_id.clone()
        } else if requested_order_id.is_empty() {
            payment.order_id.clone()
        } else {
            requested_order_id.to_string()
        };

        // Total funds actually collected into escrow for this payment.
        // For multi-shop COD, only delivered/collected allocations have been booked to escrow.
        let payment_collected_vnd = if payment.method == "COD" && !allocations.is_empty() {
            let mut sum = 0_i64;
            for a in &allocations {
                if matches!(
                    a.escrow_status.as_str(),
                    "held" | "pending_release" | "released" | "refunded"
                ) {
                    sum = sum
                        .checked_add(allocation_buyer_payable_vnd(a)?)
                        .ok_or_else(|| {
                            PaymentError::LedgerInvariant("collected COD sum overflow".to_string())
                        })?;
                }
            }
            sum
        } else {
            payment.amount_vnd
        };

        let already_refunded_vnd: i64 = sqlx::query_scalar(
            r#"
            SELECT COALESCE(SUM(amount_vnd), 0)::BIGINT
            FROM refunds
            WHERE payment_id = $1
              AND status IN ('pending', 'completed', 'manual_review')
              AND affects_escrow
              AND NOT is_late_payment
            "#,
        )
        .bind(payment.id)
        .fetch_one(&mut *tx)
        .await?;

        let payment_buyer_return_fees_vnd: i64 = allocations
            .iter()
            .map(|a| a.buyer_return_fee_vnd.max(0))
            .sum();
        let payment_already_consumed_vnd =
            already_refunded_vnd.saturating_add(payment_buyer_return_fees_vnd);

        let suborder_alloc_payable = target_alloc.map(allocation_buyer_payable_vnd).transpose()?;

        let suborder_already_refunded_vnd: i64 = if let Some(alloc) = target_alloc {
            sum_suborder_refunded_tx(
                &mut tx,
                payment.id,
                &alloc.order_id,
                &payment.order_id,
                allocations.len() == 1,
            )
            .await?
        } else {
            0
        };
        let suborder_buyer_return_fee_vnd: i64 = target_alloc
            .map(|a| a.buyer_return_fee_vnd.max(0))
            .unwrap_or(0);
        let suborder_already_consumed_vnd =
            suborder_already_refunded_vnd.saturating_add(suborder_buyer_return_fee_vnd);

        let (remaining_after, suborder_remaining_after) = validate_suborder_refund_cap(
            payment_collected_vnd,
            payment_already_consumed_vnd,
            suborder_alloc_payable,
            suborder_already_consumed_vnd,
            input.amount_vnd,
        )?;

        // F11 + R1-pay-03: Under the linked payment-groups lock (strictly serializing concurrent
        // split-refund races across primary and `address-surcharge:*` payments), evaluate the
        // 24-hour rolling manual refund total across all payment_ids linked to the same order
        // (counting pending_approval + executed manual refunds, excluding rejected).
        if input.require_approval_if_large {
            let mut rolling_payment_ids: Vec<Uuid> = vec![payment.id];
            if let Some(alloc) = target_alloc {
                if let Some(code) = alloc
                    .order_code
                    .as_deref()
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                {
                    let linked = find_linked_f11_payments_tx(
                        &mut tx,
                        &alloc.order_id,
                        &alloc.shop_id,
                        code,
                        &payment.user_id,
                    )
                    .await?;
                    for (pid, _, _) in linked {
                        if !rolling_payment_ids.contains(&pid) {
                            rolling_payment_ids.push(pid);
                        }
                    }
                }
            }

            let rolling_24h_manual_sum_vnd: i64 = sqlx::query_scalar(
                r#"
                SELECT COALESCE(SUM(amount_vnd), 0)::BIGINT
                FROM refunds
                WHERE payment_id = ANY($1)
                  AND requested_by IS NOT NULL
                  AND requested_by <> ''
                  AND NOT is_late_payment
                  AND status IN ('pending_approval', 'pending', 'completed', 'manual_review')
                  AND created_at >= NOW() - INTERVAL '24 hours'
                "#,
            )
            .bind(&rolling_payment_ids)
            .fetch_one(&mut *tx)
            .await?;

            if should_require_large_refund_approval(
                effective_approval_amount_vnd,
                rolling_24h_manual_sum_vnd,
                self.config.large_refund_approval_vnd,
            ) {
                let pending_approval_insert = sqlx::query_as::<_, RefundRecord>(
                    r#"
                    INSERT INTO refunds (
                        payment_id, order_id, amount_vnd, reason, status, idempotency_key,
                        requested_by, created_by_service, is_late_payment, affects_escrow
                    )
                    VALUES ($1, $2, $3, $4, 'pending_approval', $5, $6, $7, FALSE, TRUE)
                    RETURNING *
                    "#,
                )
                .bind(payment.id)
                .bind(&order_id)
                .bind(input.amount_vnd)
                .bind(&input.reason)
                .bind(&input.idempotency_key)
                .bind(effective_requested_by.as_deref())
                .bind(input.created_by_service)
                .fetch_one(&mut *tx)
                .await;

                let refund = match pending_approval_insert {
                    Ok(r) => r,
                    Err(err) if is_unique_violation(&err, "idempotency_key") => {
                        let _ = tx.rollback().await;
                        if let Some(existing) = sqlx::query_as::<_, RefundRecord>(
                            "SELECT * FROM refunds WHERE idempotency_key = $1",
                        )
                        .bind(&input.idempotency_key)
                        .fetch_optional(&self.pool)
                        .await?
                        {
                            validate_existing_refund_replay(&self.pool, &existing, &input).await?;
                            return Ok(CreateRefundOutput {
                                refund: existing,
                                already_existed: true,
                            });
                        }
                        return Err(PaymentError::Database(err));
                    }
                    Err(err) => return Err(PaymentError::Database(err)),
                };

                tx.commit().await?;
                info!(
                    trace_id = %input.trace_id,
                    refund_id = %refund.id,
                    payment_id = %payment.id,
                    amount_vnd = refund.amount_vnd,
                    rolling_24h_manual_sum_vnd = rolling_24h_manual_sum_vnd,
                    threshold_vnd = self.config.large_refund_approval_vnd,
                    requested_by = ?refund.requested_by,
                    "large refund queued in pending_approval (0 ledger postings, 0 outbox events)"
                );
                return Ok(CreateRefundOutput {
                    refund,
                    already_existed: false,
                });
            }
        }

        // If allocation has already been settled (`pending_release` or `released`), mirror
        // `compute_settlement_split` in reverse: reverse `seller_pending`/`seller_available`
        // up to remaining seller net (`R - C`), then `platform_fee_revenue` up to remaining `C`,
        // then `shipping_fee_payable` up to remaining `Ship` (H-08 / R4 / PAY-B2).
        let post_settlement_clawback: Option<(String, PostSettlementRefundSplit)> =
            match target_alloc {
                Some(alloc)
                    if matches!(alloc.escrow_status.as_str(), "pending_release" | "released") =>
                {
                    let (pending_bal, available_bal) = if payment.direct_shop_id().is_some() {
                        // Paid by the shop itself; covered by `post_direct_refund_tx` below.
                        (0, input.amount_vnd)
                    } else {
                        ledger::lock_and_get_seller_balances_tx(&mut tx, &alloc.shop_id).await?
                    };
                    let split = compute_post_settlement_refund_split(
                        &alloc.order_id,
                        &alloc.shop_id,
                        alloc.subtotal_vnd,
                        alloc.commission_vnd,
                        alloc.shipping_fee_vnd,
                        alloc.platform_discount_vnd,
                        suborder_already_consumed_vnd,
                        input.amount_vnd,
                        pending_bal,
                        available_bal,
                        &alloc.escrow_status,
                    )?;
                    Some((alloc.shop_id.clone(), split))
                }
                _ => None,
            };

        // F4: For ZALOPAY payments, persist deterministic `provider_m_refund_id` and
        // `provider_status = 'pending'` BEFORE calling `/v2/refund` so retries never double-refund.
        let refund_id = Uuid::new_v4();
        let (provider_m_refund_id, provider_status) = if payment.method == "ZALOPAY" {
            let effective_zalopay = self.effective_zalopay().await?;
            let app_id = effective_zalopay.effective_app_id()?;
            (
                Some(generate_m_refund_id(app_id, refund_id, Utc::now())),
                Some(REFUND_PROVIDER_STATUS_PENDING),
            )
        } else {
            (None, None)
        };

        let refund_insert = sqlx::query_as::<_, RefundRecord>(
            r#"
            INSERT INTO refunds (
                id, payment_id, order_id, amount_vnd, reason, status, idempotency_key,
                provider_m_refund_id, provider_status, requested_by, created_by_service,
                is_late_payment, affects_escrow
            )
            VALUES ($1, $2, $3, $4, $5, 'pending', $6, $7, $8, $9, $10, FALSE, TRUE)
            RETURNING *
            "#,
        )
        .bind(refund_id)
        .bind(payment.id)
        .bind(&order_id)
        .bind(input.amount_vnd)
        .bind(&input.reason)
        .bind(&input.idempotency_key)
        .bind(provider_m_refund_id.as_deref())
        .bind(provider_status)
        .bind(effective_requested_by.as_deref())
        .bind(input.created_by_service)
        .fetch_one(&mut *tx)
        .await;

        let refund = match refund_insert {
            Ok(r) => r,
            Err(err) if is_unique_violation(&err, "idempotency_key") => {
                // Concurrent duplicate idempotency_key race: roll back and validate winning refund (P2-8 / P3-8).
                let _ = tx.rollback().await;
                if let Some(existing) = sqlx::query_as::<_, RefundRecord>(
                    "SELECT * FROM refunds WHERE idempotency_key = $1",
                )
                .bind(&input.idempotency_key)
                .fetch_optional(&self.pool)
                .await?
                {
                    validate_existing_refund_replay(&self.pool, &existing, &input).await?;
                    return Ok(CreateRefundOutput {
                        refund: existing,
                        already_existed: true,
                    });
                }
                return Err(PaymentError::Database(err));
            }
            Err(err) => return Err(PaymentError::Database(err)),
        };

        // D10 (N11): Determine `is_post_settlement` inside the SAME transaction where `allocations`
        // are locked `FOR UPDATE`, matching the exact ledger path posted below.
        let is_post_settlement = post_settlement_clawback.is_some();
        let channel = resolve_refund_channel_tx(&mut tx, &payment, &order_id).await?;
        if let (Some(_), Some((shop_id, split))) =
            (payment.direct_shop_id(), post_settlement_clawback.as_ref())
        {
            post_direct_refund_tx(&mut tx, &refund, shop_id, split, &channel, &self.metrics)
                .await?;
        }

        let draft = if let Some((shop_id, split)) = post_settlement_clawback {
            build_post_settlement_refund_tx(
                refund.id,
                payment.id,
                &shop_id,
                split.seller_from_pending_vnd,
                split.seller_from_available_vnd,
                split.commission_reversal_vnd,
                split.shipping_reversal_vnd,
                &refund.reason,
                channel,
            )?
        } else {
            build_refund_tx(
                refund.id,
                payment.id,
                refund.amount_vnd,
                &refund.reason,
                channel,
            )
        };
        if ledger::post_transaction(&mut tx, &draft).await?.is_some() {
            self.metrics.record_ledger_tx("refund");
        }

        // Mark only the refunded sub-order's allocation as refunded when fully refunded
        // (including post-settlement `pending_release`/`released` clawback — P2-9) so partial
        // refunds or sibling shops stay intact.
        if suborder_remaining_after == Some(0) || remaining_after == 0 {
            if let Some(alloc) = target_alloc {
                sqlx::query(
                    r#"
                    UPDATE payment_shop_allocations
                    SET escrow_status = 'refunded'
                    WHERE id = $1 AND escrow_status IN ('held', 'pending_release', 'released')
                    "#,
                )
                .bind(alloc.id)
                .execute(&mut *tx)
                .await?;
            }
        }

        let remaining_active_allocs: i64 = sqlx::query_scalar(
            r#"
            SELECT COUNT(*)::BIGINT
            FROM payment_shop_allocations
            WHERE payment_id = $1
              AND escrow_status IN ('awaiting_collection', 'held', 'pending_release')
            "#,
        )
        .bind(payment.id)
        .fetch_one(&mut *tx)
        .await?;

        let sse_updated = if remaining_after == 0 && remaining_active_allocs == 0 {
            sqlx::query_as::<_, PaymentRecord>(
                "UPDATE payments SET status = 'refunded', updated_at = NOW() WHERE id = $1 RETURNING *",
            )
            .bind(payment.id)
            .fetch_optional(&mut *tx)
            .await?
        } else {
            None
        };

        insert_outbox_event(
            &mut tx,
            "payment.refunded",
            &payment.order_group_id,
            &input.trace_id,
            build_payment_refunded_payload(&refund, &payment, &order_id, is_post_settlement),
        )
        .await?;

        tx.commit().await?;
        if let Some(ref updated) = sse_updated {
            self.emit_sse(updated);
        }

        // F4: Dispatch ZaloPay wallet refund outside the DB transaction (m_refund_id already saved).
        let final_refund = if payment.method == "ZALOPAY" {
            self.dispatch_zalopay_refund_best_effort(refund.id, &input.trace_id)
                .await
                .unwrap_or(refund)
        } else {
            refund
        };

        info!(
            trace_id = %input.trace_id,
            refund_id = %final_refund.id,
            payment_id = %payment.id,
            amount_vnd = final_refund.amount_vnd,
            status = %final_refund.status,
            "refund created and accrued in double-entry ledger"
        );
        Ok(CreateRefundOutput {
            refund: final_refund,
            already_existed: false,
        })
    }

    /// Approves or rejects a `pending_approval` large refund request (F11 Maker-Checker).
    /// - Enforces `approved_by <> requested_by` in application logic (`MAKER_CHECKER_CONFLICT`,
    ///   HTTP 403 / gRPC `PermissionDenied`) AND at DB CHECK level (`chk_refunds_maker_ne_checker`).
    /// - Serializes concurrent checker approvals via `lock_payment_group_tx` + `FOR UPDATE` on the
    ///   refund row; a second concurrent checker sees non-`pending_approval` and gets
    ///   `FailedPrecondition`.
    /// - On `approve == true`: re-checks refund eligibility and remaining refundable cap under lock,
    ///   transitions `pending_approval -> pending`, posts the double-entry ledger transaction, and
    ///   writes outbox `payment.refunded` inside ONE DB transaction (then dispatches ZaloPay wallet
    ///   refund if `ZALOPAY`).
    /// - On `approve == false`: transitions `pending_approval -> rejected` with 0 ledger postings
    ///   and writes outbox `payment.refund_rejected` (`aggregate_id = order_group_id`) inside the
    ///   SAME DB transaction so `order` can reopen an associated `REFUNDING` return (F11).
    pub async fn decide_refund_approval(
        &self,
        input: DecideRefundApprovalInput,
    ) -> Result<RefundRecord> {
        let mut decided = self.decide_refund_approval_inner(input).await?;
        self.hydrate_refund_order_code(&mut decided).await?;
        Ok(decided)
    }

    async fn decide_refund_approval_inner(
        &self,
        input: DecideRefundApprovalInput,
    ) -> Result<RefundRecord> {
        let checker = input.checker_user_id.trim();
        if checker.is_empty() {
            return Err(PaymentError::Unauthorized(
                "authenticated checker identity is required".to_string(),
            ));
        }
        let approval_note = input.note.trim();

        let mut tx = self.pool.begin().await?;

        let meta: (Uuid, String, String) = sqlx::query_as(
            r#"
            SELECT p.id, p.order_id, p.order_group_id
            FROM refunds r
            JOIN payments p ON p.id = r.payment_id
            WHERE r.id = $1
            "#,
        )
        .bind(input.refund_id)
        .fetch_optional(&mut *tx)
        .await?
        .ok_or_else(|| PaymentError::NotFound("refund not found".to_string()))?;

        let (payment_id, pay_order_id, pay_group_id) = meta;
        let group = lock_payment_group_tx(&mut tx, &pay_order_id, &pay_group_id).await?;
        let payment = group
            .into_iter()
            .find(|p| p.id == payment_id)
            .ok_or_else(|| PaymentError::NotFound("payment not found for refund".to_string()))?;

        let refund =
            sqlx::query_as::<_, RefundRecord>("SELECT * FROM refunds WHERE id = $1 FOR UPDATE")
                .bind(input.refund_id)
                .fetch_optional(&mut *tx)
                .await?
                .ok_or_else(|| PaymentError::NotFound("refund not found".to_string()))?;

        if refund.status != "pending_approval" {
            return Err(PaymentError::FailedPrecondition(format!(
                "refund {} is not pending approval (status='{}')",
                refund.id, refund.status
            )));
        }

        if refund.requested_by.as_deref().map(str::trim) == Some(checker) {
            return Err(PaymentError::Forbidden(
                "MAKER_CHECKER_CONFLICT: refund requester cannot approve or reject their own request"
                    .to_string(),
            ));
        }

        if !input.approve {
            let rejected = sqlx::query_as::<_, RefundRecord>(
                r#"
                UPDATE refunds
                SET status = 'rejected',
                    approved_by = $1,
                    approved_at = NOW(),
                    approval_note = $2,
                    updated_at = NOW()
                WHERE id = $3 AND status = 'pending_approval'
                RETURNING *
                "#,
            )
            .bind(checker)
            .bind((!approval_note.is_empty()).then_some(approval_note))
            .bind(refund.id)
            .fetch_optional(&mut *tx)
            .await?
            .ok_or_else(|| {
                PaymentError::FailedPrecondition(format!(
                    "refund {} was already decided concurrently",
                    refund.id
                ))
            })?;

            let reject_reason = if !approval_note.is_empty() {
                approval_note
            } else {
                "refund_approval_rejected"
            };
            insert_outbox_event(
                &mut tx,
                "payment.refund_rejected",
                &payment.order_group_id,
                &input.trace_id,
                json!({
                    "refund_id": rejected.id.to_string(),
                    "payment_id": rejected.payment_id.to_string(),
                    "order_id": rejected.order_id,
                    "user_id": payment.user_id,
                    "amount_vnd": rejected.amount_vnd,
                    "reason": reject_reason,
                    "rejected_by": checker,
                    "idempotency_key": rejected.idempotency_key,
                    "sales_channel": payment.sales_channel,
                    "storefront_shop_id": payment.storefront_shop_id,
                }),
            )
            .await?;

            tx.commit().await?;
            info!(
                trace_id = %input.trace_id,
                refund_id = %rejected.id,
                payment_id = %payment.id,
                approved_by = checker,
                "large refund approval request rejected and payment.refund_rejected queued in outbox (0 ledger postings)"
            );
            return Ok(rejected);
        }

        // Approve branch: lock allocations, re-validate eligibility + remaining refundable cap +
        // post-settlement clawback, transition to `pending`, post ledger, and insert outbox in 1 TX.
        let allocations = sqlx::query_as::<_, ShopAllocationRecord>(
            r#"
            SELECT * FROM payment_shop_allocations
            WHERE payment_id = $1
            ORDER BY id ASC
            FOR UPDATE
            "#,
        )
        .bind(payment.id)
        .fetch_all(&mut *tx)
        .await?;

        let target_alloc: Option<&ShopAllocationRecord> = if allocations.is_empty() {
            None
        } else if let Some(a) = allocations.iter().find(|a| a.order_id == refund.order_id) {
            Some(a)
        } else if allocations.len() == 1
            && (refund.order_id == payment.order_id || refund.order_id == payment.order_group_id)
        {
            Some(&allocations[0])
        } else {
            return Err(PaymentError::Conflict(format!(
                "order_id '{}' does not match any sub-order allocation on payment {}",
                refund.order_id, payment.id
            )));
        };

        validate_create_refund_eligibility(
            &payment.method,
            &payment.status,
            payment.amount_vnd,
            target_alloc.map(|a| a.escrow_status.as_str()),
            refund.amount_vnd,
            false,
        )?;

        let payment_collected_vnd = if payment.method == "COD" && !allocations.is_empty() {
            let mut sum = 0_i64;
            for a in &allocations {
                if matches!(
                    a.escrow_status.as_str(),
                    "held" | "pending_release" | "released" | "refunded"
                ) {
                    sum = sum
                        .checked_add(allocation_buyer_payable_vnd(a)?)
                        .ok_or_else(|| {
                            PaymentError::LedgerInvariant("collected COD sum overflow".to_string())
                        })?;
                }
            }
            sum
        } else {
            payment.amount_vnd
        };

        let already_refunded_vnd: i64 = sqlx::query_scalar(
            r#"
            SELECT COALESCE(SUM(amount_vnd), 0)::BIGINT
            FROM refunds
            WHERE payment_id = $1
              AND status IN ('pending', 'completed', 'manual_review')
              AND affects_escrow
              AND NOT is_late_payment
            "#,
        )
        .bind(payment.id)
        .fetch_one(&mut *tx)
        .await?;

        let payment_buyer_return_fees_vnd: i64 = allocations
            .iter()
            .map(|a| a.buyer_return_fee_vnd.max(0))
            .sum();
        let payment_already_consumed_vnd =
            already_refunded_vnd.saturating_add(payment_buyer_return_fees_vnd);

        let suborder_alloc_payable = target_alloc.map(allocation_buyer_payable_vnd).transpose()?;
        let suborder_already_refunded_vnd: i64 = if let Some(alloc) = target_alloc {
            sum_suborder_refunded_tx(
                &mut tx,
                payment.id,
                &alloc.order_id,
                &payment.order_id,
                allocations.len() == 1,
            )
            .await?
        } else {
            0
        };
        let suborder_buyer_return_fee_vnd: i64 = target_alloc
            .map(|a| a.buyer_return_fee_vnd.max(0))
            .unwrap_or(0);
        let suborder_already_consumed_vnd =
            suborder_already_refunded_vnd.saturating_add(suborder_buyer_return_fee_vnd);

        let (remaining_after, suborder_remaining_after) = validate_suborder_refund_cap(
            payment_collected_vnd,
            payment_already_consumed_vnd,
            suborder_alloc_payable,
            suborder_already_consumed_vnd,
            refund.amount_vnd,
        )?;

        let post_settlement_clawback: Option<(String, PostSettlementRefundSplit)> =
            match target_alloc {
                Some(alloc)
                    if matches!(alloc.escrow_status.as_str(), "pending_release" | "released") =>
                {
                    let (pending_bal, available_bal) = if payment.direct_shop_id().is_some() {
                        // Paid by the shop itself; covered by `post_direct_refund_tx` below.
                        (0, refund.amount_vnd)
                    } else {
                        ledger::lock_and_get_seller_balances_tx(&mut tx, &alloc.shop_id).await?
                    };
                    let split = compute_post_settlement_refund_split(
                        &alloc.order_id,
                        &alloc.shop_id,
                        alloc.subtotal_vnd,
                        alloc.commission_vnd,
                        alloc.shipping_fee_vnd,
                        alloc.platform_discount_vnd,
                        suborder_already_consumed_vnd,
                        refund.amount_vnd,
                        pending_bal,
                        available_bal,
                        &alloc.escrow_status,
                    )?;
                    Some((alloc.shop_id.clone(), split))
                }
                _ => None,
            };

        let (provider_m_refund_id, provider_status) = if payment.method == "ZALOPAY" {
            let effective_zalopay = self.effective_zalopay().await?;
            let app_id = effective_zalopay.effective_app_id()?;
            (
                Some(generate_m_refund_id(app_id, refund.id, Utc::now())),
                Some(REFUND_PROVIDER_STATUS_PENDING),
            )
        } else {
            (None, None)
        };

        let approved = sqlx::query_as::<_, RefundRecord>(
            r#"
            UPDATE refunds
            SET status = 'pending',
                approved_by = $1,
                approved_at = NOW(),
                approval_note = $2,
                provider_m_refund_id = COALESCE(provider_m_refund_id, $3),
                provider_status = COALESCE(provider_status, $4),
                updated_at = NOW()
            WHERE id = $5 AND status = 'pending_approval'
            RETURNING *
            "#,
        )
        .bind(checker)
        .bind((!approval_note.is_empty()).then_some(approval_note))
        .bind(provider_m_refund_id.as_deref())
        .bind(provider_status)
        .bind(refund.id)
        .fetch_optional(&mut *tx)
        .await?
        .ok_or_else(|| {
            PaymentError::FailedPrecondition(format!(
                "refund {} was already decided concurrently",
                refund.id
            ))
        })?;

        let is_post_settlement = post_settlement_clawback.is_some();
        let channel = resolve_refund_channel_tx(&mut tx, &payment, &approved.order_id).await?;
        if let (Some(_), Some((shop_id, split))) =
            (payment.direct_shop_id(), post_settlement_clawback.as_ref())
        {
            post_direct_refund_tx(&mut tx, &approved, shop_id, split, &channel, &self.metrics)
                .await?;
        }
        let draft = if let Some((shop_id, split)) = post_settlement_clawback {
            build_post_settlement_refund_tx(
                approved.id,
                payment.id,
                &shop_id,
                split.seller_from_pending_vnd,
                split.seller_from_available_vnd,
                split.commission_reversal_vnd,
                split.shipping_reversal_vnd,
                &approved.reason,
                channel,
            )?
        } else {
            build_refund_tx(
                approved.id,
                payment.id,
                approved.amount_vnd,
                &approved.reason,
                channel,
            )
        };
        if ledger::post_transaction(&mut tx, &draft).await?.is_some() {
            self.metrics.record_ledger_tx("refund");
        }

        if suborder_remaining_after == Some(0) || remaining_after == 0 {
            if let Some(alloc) = target_alloc {
                sqlx::query(
                    r#"
                    UPDATE payment_shop_allocations
                    SET escrow_status = 'refunded'
                    WHERE id = $1 AND escrow_status IN ('held', 'pending_release', 'released')
                    "#,
                )
                .bind(alloc.id)
                .execute(&mut *tx)
                .await?;
            }
        }

        let remaining_active_allocs: i64 = sqlx::query_scalar(
            r#"
            SELECT COUNT(*)::BIGINT
            FROM payment_shop_allocations
            WHERE payment_id = $1
              AND escrow_status IN ('awaiting_collection', 'held', 'pending_release')
            "#,
        )
        .bind(payment.id)
        .fetch_one(&mut *tx)
        .await?;

        let sse_updated = if remaining_after == 0 && remaining_active_allocs == 0 {
            sqlx::query_as::<_, PaymentRecord>(
                "UPDATE payments SET status = 'refunded', updated_at = NOW() WHERE id = $1 RETURNING *",
            )
            .bind(payment.id)
            .fetch_optional(&mut *tx)
            .await?
        } else {
            None
        };

        insert_outbox_event(
            &mut tx,
            "payment.refunded",
            &payment.order_group_id,
            &input.trace_id,
            build_payment_refunded_payload(
                &approved,
                &payment,
                &approved.order_id,
                is_post_settlement,
            ),
        )
        .await?;

        tx.commit().await?;
        if let Some(ref updated) = sse_updated {
            self.emit_sse(updated);
        }

        let final_refund = if payment.method == "ZALOPAY" {
            self.dispatch_zalopay_refund_best_effort(approved.id, &input.trace_id)
                .await
                .unwrap_or(approved)
        } else {
            approved
        };

        info!(
            trace_id = %input.trace_id,
            refund_id = %final_refund.id,
            payment_id = %payment.id,
            approved_by = checker,
            amount_vnd = final_refund.amount_vnd,
            status = %final_refund.status,
            "large refund approved and posted to double-entry ledger"
        );
        Ok(final_refund)
    }

    /// Worst-case HTTP duration across retries plus safety margin for ZaloPay wallet refund leases
    /// (F4 / p4 Item B): always >= 90s so a sibling replica never collides with an in-flight call.
    pub fn zalopay_refund_lease_duration(&self) -> Duration {
        let max_attempts = (self.config.zalopay.max_retries as i64).saturating_add(1);
        let http_secs = self.config.zalopay.http_timeout.as_secs() as i64;
        let computed = http_secs.saturating_mul(max_attempts).saturating_add(30);
        Duration::seconds(computed.max(90))
    }

    /// Best-effort immediate dispatch of a newly created/approved ZaloPay wallet refund (F4).
    /// Claims the row with `FOR UPDATE SKIP LOCKED`, persists a unique lease token + lease expiry
    /// (`> worst-case HTTP`), rotates `m_refund_id` if never sent and GMT+7 day rolled over
    /// (p4 Item D), and calls `/v2/refund` strictly outside any DB transaction.
    pub async fn dispatch_zalopay_refund_best_effort(
        &self,
        refund_id: Uuid,
        trace_id: &str,
    ) -> Result<RefundRecord> {
        let now = Utc::now();
        let lease_token = Uuid::new_v4();
        let lease_until = now + self.zalopay_refund_lease_duration();

        let mut tx = self.pool.begin().await?;
        let claimed: Option<ZaloPayRefundClaimRow> = sqlx::query_as(
            r#"
            SELECT r.id, r.payment_id, r.order_id, r.amount_vnd, r.reason, r.idempotency_key,
                   r.provider_m_refund_id, r.provider_status, r.provider_dispatch_attempted,
                   p.provider_tx_id, p.order_id AS payment_order_id,
                   p.order_group_id AS payment_order_group_id, p.user_id AS payment_user_id,
                   p.sales_channel AS payment_sales_channel,
                   p.storefront_shop_id AS payment_storefront_shop_id
            FROM refunds r
            JOIN payments p ON p.id = r.payment_id
            WHERE r.id = $1
              AND r.status = 'pending'
              AND r.provider_m_refund_id IS NOT NULL
              AND r.provider_status = 'pending'
              AND (r.provider_lease_token IS NULL OR r.provider_lease_until <= $2)
            FOR UPDATE OF r SKIP LOCKED
            "#,
        )
        .bind(refund_id)
        .bind(now)
        .fetch_optional(&mut *tx)
        .await?;

        let Some(mut row) = claimed else {
            tx.commit().await?;
            return sqlx::query_as::<_, RefundRecord>("SELECT * FROM refunds WHERE id = $1")
                .bind(refund_id)
                .fetch_one(&self.pool)
                .await
                .map_err(PaymentError::Database);
        };

        // p4 Item D: Never-sent refund crossing GMT+7 midnight rotates `m_refund_id` inside the
        // claim transaction BEFORE calling `/v2/refund`.
        if !row.provider_dispatch_attempted {
            if let Some(ref current_mref) = row.provider_m_refund_id {
                if !m_refund_id_matches_vn_day(current_mref, now) {
                    if let Ok(effective_zalopay) = self.effective_zalopay().await {
                        if let Ok(app_id) = effective_zalopay.effective_app_id() {
                            let rotated =
                                rotate_m_refund_id_for_vn_day(app_id, row.id, current_mref, now);
                            row.provider_m_refund_id = Some(rotated);
                        }
                    }
                }
            }
        }

        sqlx::query(
            r#"
            UPDATE refunds
            SET provider_m_refund_id = $1,
                provider_status = $2,
                provider_dispatch_attempted = TRUE,
                provider_lease_token = $3,
                provider_lease_until = $4,
                updated_at = NOW()
            WHERE id = $5
            "#,
        )
        .bind(row.provider_m_refund_id.as_deref())
        .bind(REFUND_PROVIDER_STATUS_PROCESSING)
        .bind(lease_token)
        .bind(lease_until)
        .bind(row.id)
        .execute(&mut *tx)
        .await?;
        tx.commit().await?;

        self.execute_claimed_zalopay_refund(&row, true, lease_token, now, trace_id)
            .await?;

        sqlx::query_as::<_, RefundRecord>("SELECT * FROM refunds WHERE id = $1")
            .bind(refund_id)
            .fetch_one(&self.pool)
            .await
            .map_err(PaymentError::Database)
    }

    /// Background poller for ZaloPay wallet refunds (`pending` -> `/v2/refund`, `processing` ->
    /// `/v2/query_refund`) using `FOR UPDATE OF r SKIP LOCKED` + lease/CAS tokens (F4 / p4 Item B).
    pub async fn poll_zalopay_refunds(&self) -> Result<usize> {
        self.poll_zalopay_refunds_with_options(
            Utc::now(),
            Duration::seconds(5),
            self.zalopay_refund_lease_duration(),
        )
        .await
    }

    /// Same as [`Self::poll_zalopay_refunds`] with an explicit post-HTTP re-poll cooldown
    /// (in-flight HTTP calls remain protected by the full lease duration >= 90s).
    pub async fn poll_zalopay_refunds_with_cooldown(&self, cooldown: Duration) -> Result<usize> {
        self.poll_zalopay_refunds_with_options(
            Utc::now(),
            cooldown,
            self.zalopay_refund_lease_duration(),
        )
        .await
    }

    /// Deterministic entrypoint for [`Self::poll_zalopay_refunds`] with explicit clock `now`,
    /// post-HTTP `cooldown`, and in-flight `lease_duration` (used by p4 B/D race & midnight tests).
    pub async fn poll_zalopay_refunds_with_options(
        &self,
        now: DateTime<Utc>,
        cooldown: Duration,
        lease_duration: Duration,
    ) -> Result<usize> {
        let cutoff = now - cooldown;
        let lease_until = now + lease_duration;
        let mut tx = self.pool.begin().await?;

        let claimed: Vec<ZaloPayRefundClaimRow> = sqlx::query_as(
            r#"
            SELECT r.id, r.payment_id, r.order_id, r.amount_vnd, r.reason, r.idempotency_key,
                   r.provider_m_refund_id, r.provider_status, r.provider_dispatch_attempted,
                   p.provider_tx_id, p.order_id AS payment_order_id,
                   p.order_group_id AS payment_order_group_id, p.user_id AS payment_user_id,
                   p.sales_channel AS payment_sales_channel,
                   p.storefront_shop_id AS payment_storefront_shop_id
            FROM refunds r
            JOIN payments p ON p.id = r.payment_id
            WHERE r.status = 'pending'
              AND r.provider_m_refund_id IS NOT NULL
              AND r.provider_status IN ('pending', 'processing')
              AND (
                  (r.provider_lease_token IS NULL AND (r.provider_status = 'pending' OR r.updated_at <= $1))
                  OR (r.provider_lease_until IS NOT NULL AND r.provider_lease_until <= $2)
              )
            ORDER BY r.provider_lease_until ASC NULLS FIRST, r.updated_at ASC
            LIMIT 20
            FOR UPDATE OF r SKIP LOCKED
            "#,
        )
        .bind(cutoff)
        .bind(now)
        .fetch_all(&mut *tx)
        .await?;

        if claimed.is_empty() {
            tx.commit().await?;
            return Ok(0);
        }

        let zalopay_app_id = self
            .effective_zalopay()
            .await
            .ok()
            .and_then(|z| z.effective_app_id().ok());
        let mut work_items: Vec<(ZaloPayRefundClaimRow, bool, Uuid)> =
            Vec::with_capacity(claimed.len());

        for mut row in claimed {
            let needs_create =
                row.provider_status.as_deref() == Some(REFUND_PROVIDER_STATUS_PENDING);
            let lease_token = Uuid::new_v4();

            // p4 Item D: Only rotate `m_refund_id` at claim time when `/v2/refund` was NEVER sent
            // before (`provider_status == 'pending' && !provider_dispatch_attempted`). If already
            // dispatched before, we MUST query_refund with the original `m_refund_id` first.
            if needs_create && !row.provider_dispatch_attempted {
                if let (Some(app_id), Some(current_mref)) =
                    (zalopay_app_id, row.provider_m_refund_id.as_deref())
                {
                    if !m_refund_id_matches_vn_day(current_mref, now) {
                        let rotated =
                            rotate_m_refund_id_for_vn_day(app_id, row.id, current_mref, now);
                        row.provider_m_refund_id = Some(rotated);
                    }
                }
            }

            sqlx::query(
                r#"
                UPDATE refunds
                SET provider_m_refund_id = $1,
                    provider_status = $2,
                    provider_dispatch_attempted = CASE WHEN $3 THEN TRUE ELSE provider_dispatch_attempted END,
                    provider_lease_token = $4,
                    provider_lease_until = $5,
                    updated_at = NOW()
                WHERE id = $6
                "#,
            )
            .bind(row.provider_m_refund_id.as_deref())
            .bind(REFUND_PROVIDER_STATUS_PROCESSING)
            .bind(needs_create)
            .bind(lease_token)
            .bind(lease_until)
            .bind(row.id)
            .execute(&mut *tx)
            .await?;

            work_items.push((row, needs_create, lease_token));
        }

        tx.commit().await?;

        let mut processed = 0usize;
        for (row, needs_create, lease_token) in work_items {
            if let Err(e) = self
                .execute_claimed_zalopay_refund(
                    &row,
                    needs_create,
                    lease_token,
                    now,
                    "zalopay-refund-poller",
                )
                .await
            {
                warn!(
                    refund_id = %row.id,
                    error = %e,
                    "failed processing claimed ZaloPay refund; will retry on next poll"
                );
            } else {
                processed += 1;
            }
        }
        Ok(processed)
    }

    async fn release_zalopay_refund_lease_cas(
        &self,
        refund_id: Uuid,
        lease_token: Uuid,
        provider_refund_id: Option<&str>,
    ) -> Result<bool> {
        let res = sqlx::query(
            r#"
            UPDATE refunds
            SET provider_refund_id = COALESCE(provider_refund_id, $1),
                provider_lease_token = NULL,
                provider_lease_until = NULL,
                updated_at = NOW()
            WHERE id = $2
              AND status = 'pending'
              AND provider_status = 'processing'
              AND provider_lease_token = $3
            "#,
        )
        .bind(provider_refund_id)
        .bind(refund_id)
        .bind(lease_token)
        .execute(&self.pool)
        .await?;
        Ok(res.rows_affected() > 0)
    }

    async fn execute_claimed_zalopay_refund(
        &self,
        row: &ZaloPayRefundClaimRow,
        needs_create: bool,
        lease_token: Uuid,
        now: DateTime<Utc>,
        trace_id: &str,
    ) -> Result<()> {
        let Some(ref m_refund_id) = row.provider_m_refund_id else {
            return Ok(());
        };

        if needs_create {
            let Some(zp_trans_id) =
                resolve_zalopay_zp_trans_id(row.provider_tx_id.as_deref(), &row.idempotency_key)
            else {
                self.finalize_zalopay_refund_manual_review(
                    row,
                    lease_token,
                    "Không tìm thấy mã giao dịch ZaloPay để hoàn tiền tự động; cần kế toán xử lý thủ công.",
                    "missing zp_trans_id for ZaloPay wallet refund",
                )
                .await?;
                return Ok(());
            };

            let effective_zalopay = self.effective_zalopay().await?;
            let resp = match effective_zalopay
                .refund(&ZaloPayRefundInput {
                    m_refund_id: m_refund_id.clone(),
                    zp_trans_id,
                    amount_vnd: row.amount_vnd,
                    refund_fee_amount_vnd: None,
                    description: row.reason.clone(),
                    timestamp: Some(now),
                })
                .await
            {
                Ok(r) => r,
                Err(e) => {
                    warn!(
                        refund_id = %row.id,
                        m_refund_id = %m_refund_id,
                        error = %e,
                        "ZaloPay /v2/refund transport error; keeping provider_status='processing' for query_refund poll"
                    );
                    let _ = self
                        .release_zalopay_refund_lease_cas(row.id, lease_token, None)
                        .await;
                    return Ok(());
                }
            };

            let provider_ref_str = if resp.refund_id > 0 {
                resp.refund_id.to_string()
            } else {
                m_refund_id.clone()
            };

            match resp.return_code {
                ZALOPAY_RETURN_SUCCESS => {
                    self.finalize_zalopay_refund_settled(
                        row,
                        m_refund_id,
                        &provider_ref_str,
                        trace_id,
                    )
                    .await?;
                }
                ZALOPAY_RETURN_PROCESSING => {
                    let pid = (resp.refund_id > 0).then_some(provider_ref_str.as_str());
                    let _ = self
                        .release_zalopay_refund_lease_cas(row.id, lease_token, pid)
                        .await;
                }
                ZALOPAY_RETURN_FAIL
                    if is_zalopay_refund_transient_sub_code(resp.sub_return_code) =>
                {
                    warn!(
                        refund_id = %row.id,
                        m_refund_id = %m_refund_id,
                        sub_return_code = resp.sub_return_code,
                        "transient ZaloPay /v2/refund error; will verify via query_refund"
                    );
                    let _ = self
                        .release_zalopay_refund_lease_cas(row.id, lease_token, None)
                        .await;
                }
                _ => {
                    // p4 Item B: Before escalating ANY non-transient `/v2/refund` error (especially
                    // duplicate `m_refund_id`) to `manual_review`, ALWAYS query `/v2/query_refund`
                    // first so an already-accepted/settled refund is NEVER double-refunded manually.
                    match effective_zalopay.query_refund(m_refund_id, Some(now)).await {
                        Ok(q_resp) if q_resp.return_code == ZALOPAY_RETURN_SUCCESS => {
                            self.finalize_zalopay_refund_settled(
                                row,
                                m_refund_id,
                                m_refund_id,
                                trace_id,
                            )
                            .await?;
                        }
                        Ok(q_resp)
                            if q_resp.return_code == ZALOPAY_RETURN_PROCESSING
                                || (q_resp.return_code == ZALOPAY_RETURN_FAIL
                                    && is_zalopay_refund_transient_sub_code(
                                        q_resp.sub_return_code,
                                    )) =>
                        {
                            warn!(
                                refund_id = %row.id,
                                m_refund_id = %m_refund_id,
                                refund_sub_code = resp.sub_return_code,
                                query_return_code = q_resp.return_code,
                                query_sub_code = q_resp.sub_return_code,
                                "ZaloPay /v2/refund failed but /v2/query_refund reports active/transient state; keeping processing"
                            );
                            let _ = self
                                .release_zalopay_refund_lease_cas(row.id, lease_token, None)
                                .await;
                        }
                        Err(e) => {
                            warn!(
                                refund_id = %row.id,
                                m_refund_id = %m_refund_id,
                                error = %e,
                                "ZaloPay /v2/query_refund transport error after /v2/refund failure; keeping processing instead of manual_review"
                            );
                            let _ = self
                                .release_zalopay_refund_lease_cas(row.id, lease_token, None)
                                .await;
                        }
                        Ok(q_resp) => {
                            let note = format!(
                                "Hoàn tiền tự động qua ZaloPay không thành công (mã phản hồi {}); cần kế toán xử lý thủ công.",
                                resp.return_code
                            );
                            let detail = format!(
                                "zalopay refund permanent error (verified via query_refund rc={} sub={}): return_code={} sub_return_code={} msg={}",
                                q_resp.return_code,
                                q_resp.sub_return_code,
                                resp.return_code,
                                resp.sub_return_code,
                                resp.return_message
                            );
                            self.finalize_zalopay_refund_manual_review(
                                row,
                                lease_token,
                                &note,
                                &detail,
                            )
                            .await?;
                        }
                    }
                }
            }
            return Ok(());
        }

        // Row was already in `processing` -> poll `/v2/query_refund` with the persisted `m_refund_id`.
        let effective_zalopay = self.effective_zalopay().await?;
        let q_resp = match effective_zalopay.query_refund(m_refund_id, Some(now)).await {
            Ok(r) => r,
            Err(e) => {
                warn!(
                    refund_id = %row.id,
                    m_refund_id = %m_refund_id,
                    error = %e,
                    "ZaloPay /v2/query_refund transport error; keeping processing for retry"
                );
                let _ = self
                    .release_zalopay_refund_lease_cas(row.id, lease_token, None)
                    .await;
                return Ok(());
            }
        };

        match q_resp.return_code {
            ZALOPAY_RETURN_SUCCESS => {
                self.finalize_zalopay_refund_settled(row, m_refund_id, m_refund_id, trace_id)
                    .await?;
            }
            ZALOPAY_RETURN_PROCESSING => {
                let _ = self
                    .release_zalopay_refund_lease_cas(row.id, lease_token, None)
                    .await;
            }
            ZALOPAY_RETURN_FAIL if q_resp.sub_return_code == -101 => {
                // M_REFUND_ID_NOT_FOUND: confirmed not present at ZaloPay.
                // p4 Item B: Strict CAS by `provider_lease_token` AND `provider_refund_id IS NULL`
                // so a stale replica can NEVER roll back a refund that another replica already accepted.
                // p4 Item D: If GMT+7 day rolled over, rotate `provider_m_refund_id` in this DB TX
                // BEFORE any subsequent `/v2/refund` HTTP call.
                let next_m_refund_id = if !m_refund_id_matches_vn_day(m_refund_id, now) {
                    if let Ok(app_id) = effective_zalopay.effective_app_id() {
                        rotate_m_refund_id_for_vn_day(app_id, row.id, m_refund_id, now)
                    } else {
                        m_refund_id.clone()
                    }
                } else {
                    m_refund_id.clone()
                };

                sqlx::query(
                    r#"
                    UPDATE refunds
                    SET provider_m_refund_id = $1,
                        provider_status = $2,
                        provider_dispatch_attempted = FALSE,
                        provider_lease_token = NULL,
                        provider_lease_until = NULL,
                        updated_at = NOW()
                    WHERE id = $3
                      AND status = 'pending'
                      AND provider_status = 'processing'
                      AND provider_lease_token = $4
                      AND provider_refund_id IS NULL
                    "#,
                )
                .bind(&next_m_refund_id)
                .bind(REFUND_PROVIDER_STATUS_PENDING)
                .bind(row.id)
                .bind(lease_token)
                .execute(&self.pool)
                .await?;
            }
            ZALOPAY_RETURN_FAIL if is_zalopay_refund_transient_sub_code(q_resp.sub_return_code) => {
                warn!(
                    refund_id = %row.id,
                    m_refund_id = %m_refund_id,
                    sub_return_code = q_resp.sub_return_code,
                    "transient ZaloPay /v2/query_refund error; will retry later"
                );
                let _ = self
                    .release_zalopay_refund_lease_cas(row.id, lease_token, None)
                    .await;
            }
            _ => {
                let note = format!(
                    "Không thể xác nhận hoàn tiền tự động qua ZaloPay (mã phản hồi {}); cần kế toán xử lý thủ công.",
                    q_resp.return_code
                );
                let detail = format!(
                    "zalopay query_refund permanent error: return_code={} sub_return_code={} msg={}",
                    q_resp.return_code, q_resp.sub_return_code, q_resp.return_message
                );
                self.finalize_zalopay_refund_manual_review(row, lease_token, &note, &detail)
                    .await?;
            }
        }
        Ok(())
    }

    async fn finalize_zalopay_refund_settled(
        &self,
        row: &ZaloPayRefundClaimRow,
        m_refund_id: &str,
        provider_refund_id: &str,
        trace_id: &str,
    ) -> Result<()> {
        let mut tx = self.pool.begin().await?;
        let _locked_group =
            lock_payment_group_tx(&mut tx, &row.payment_order_id, &row.payment_order_group_id)
                .await?;

        let Some(refund) =
            sqlx::query_as::<_, RefundRecord>("SELECT * FROM refunds WHERE id = $1 FOR UPDATE")
                .bind(row.id)
                .fetch_optional(&mut *tx)
                .await?
        else {
            tx.commit().await?;
            return Ok(());
        };

        if refund.status != "pending" {
            tx.commit().await?;
            return Ok(());
        }

        let settle_key = format!("zalopay-refund-settle:{m_refund_id}");
        let effective_provider_refund_id = refund
            .provider_refund_id
            .as_deref()
            .filter(|s| !s.trim().is_empty())
            .unwrap_or(provider_refund_id);

        let updated = sqlx::query_as::<_, RefundRecord>(
            r#"
            UPDATE refunds
            SET status = 'completed',
                provider_status = $1,
                provider_refund_id = $2,
                provider_lease_token = NULL,
                provider_lease_until = NULL,
                settlement_idempotency_key = COALESCE(settlement_idempotency_key, $3),
                settlement_note = COALESCE(settlement_note, $4),
                settled_at = NOW(),
                updated_at = NOW()
            WHERE id = $5 AND status = 'pending'
            RETURNING *
            "#,
        )
        .bind(REFUND_PROVIDER_STATUS_SUCCEEDED)
        .bind(effective_provider_refund_id)
        .bind(&settle_key)
        .bind(format!("Đã hoàn tiền về ví ZaloPay ({m_refund_id})"))
        .bind(refund.id)
        .fetch_optional(&mut *tx)
        .await?;

        let Some(updated) = updated else {
            tx.commit().await?;
            return Ok(());
        };

        let channel = ChannelAttribution::from_db(
            &row.payment_sales_channel,
            &row.payment_storefront_shop_id,
        );
        let draft = build_refund_settle_tx(updated.id, updated.amount_vnd, channel);
        if ledger::post_transaction(&mut tx, &draft).await?.is_some() {
            self.metrics.record_ledger_tx("refund_settle");
        }

        let is_post_settlement = is_refund_post_settlement_tx(&mut tx, updated.id).await?;
        insert_outbox_event(
            &mut tx,
            "payment.refund_settled",
            &row.payment_order_group_id,
            trace_id,
            build_payment_refund_settled_payload(
                &updated,
                &row.payment_user_id,
                "ZALOPAY",
                &row.payment_sales_channel,
                &row.payment_storefront_shop_id,
                is_post_settlement,
            ),
        )
        .await?;

        tx.commit().await?;
        info!(
            trace_id = %trace_id,
            refund_id = %updated.id,
            payment_id = %updated.payment_id,
            m_refund_id = %m_refund_id,
            amount_vnd = updated.amount_vnd,
            "ZaloPay wallet refund settled in double-entry ledger"
        );
        Ok(())
    }

    async fn finalize_zalopay_refund_manual_review(
        &self,
        row: &ZaloPayRefundClaimRow,
        lease_token: Uuid,
        note: &str,
        detail: &str,
    ) -> Result<()> {
        let mut tx = self.pool.begin().await?;
        let _locked_group =
            lock_payment_group_tx(&mut tx, &row.payment_order_id, &row.payment_order_group_id)
                .await?;

        let res = sqlx::query(
            r#"
            UPDATE refunds
            SET status = 'manual_review',
                provider_status = $1,
                provider_lease_token = NULL,
                provider_lease_until = NULL,
                settlement_note = $2,
                updated_at = NOW()
            WHERE id = $3
              AND status = 'pending'
              AND provider_status = 'processing'
              AND provider_lease_token = $4
            "#,
        )
        .bind(REFUND_PROVIDER_STATUS_FAILED)
        .bind(note)
        .bind(row.id)
        .bind(lease_token)
        .execute(&mut *tx)
        .await?;

        tx.commit().await?;
        if res.rows_affected() > 0 {
            warn!(
                refund_id = %row.id,
                payment_id = %row.payment_id,
                note = %note,
                detail = %detail,
                "ZaloPay wallet refund moved to manual_review (0 settlement ledger postings)"
            );
        }
        Ok(())
    }

    /// Lists refunds with pagination.
    /// - Admins see all matching refunds.
    /// - Non-admins (buyers) are strictly scoped to payments owned by `caller_user_id`; querying an
    ///   `order_id` belonging solely to another user returns `Forbidden` (403).
    pub async fn list_refunds(&self, filter: ListRefundsFilter) -> Result<ListRefundsResult> {
        let page = filter.page.max(1);
        let page_size = if filter.page_size <= 0 {
            20
        } else {
            filter.page_size.min(100)
        };
        let offset = i64::from(page - 1) * i64::from(page_size);

        let status_filter = filter
            .status
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty());
        let order_filter = filter
            .order_id
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty());
        let order_code_filter = filter
            .order_code
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty());

        let owner_filter: Option<&str> = if filter.is_admin {
            None
        } else {
            let uid = filter
                .caller_user_id
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .ok_or_else(|| {
                    PaymentError::Unauthorized("authenticated user_id required".to_string())
                })?;

            // Defense-in-depth: if buyer queries a specific order_id belonging to another user, reject 403.
            if let Some(oid) = order_filter {
                let row = sqlx::query(
                    r#"
                    SELECT
                        COALESCE(BOOL_OR(p.user_id = $2), FALSE) AS owns_any,
                        COUNT(*)::BIGINT AS total_matches
                    FROM payments p
                    LEFT JOIN payment_shop_allocations a ON a.payment_id = p.id
                    WHERE p.order_id = $1 OR p.order_group_id = $1 OR a.order_id = $1
                    "#,
                )
                .bind(oid)
                .bind(uid)
                .fetch_one(&self.pool)
                .await?;
                let owns_any: bool = row.try_get("owns_any")?;
                let total_matches: i64 = row.try_get("total_matches")?;
                if total_matches > 0 && !owns_any {
                    return Err(PaymentError::Forbidden(
                        "cannot access refunds for another user's order".to_string(),
                    ));
                }
            }
            if let Some(code) = order_code_filter {
                let row = sqlx::query(
                    r#"
                    SELECT
                        COALESCE(BOOL_OR(p.user_id = $2), FALSE) AS owns_any,
                        COUNT(*)::BIGINT AS total_matches
                    FROM payments p
                    JOIN payment_shop_allocations a ON a.payment_id = p.id
                    WHERE a.order_code IS NOT NULL
                      AND LOWER(BTRIM(a.order_code)) = LOWER($1)
                    "#,
                )
                .bind(code)
                .bind(uid)
                .fetch_one(&self.pool)
                .await?;
                let owns_any: bool = row.try_get("owns_any")?;
                let total_matches: i64 = row.try_get("total_matches")?;
                if total_matches > 0 && !owns_any {
                    return Err(PaymentError::Forbidden(
                        "cannot access refunds for another user's order".to_string(),
                    ));
                }
            }
            Some(uid)
        };

        let total: i64 = sqlx::query_scalar(
            r#"
            SELECT COUNT(*)::BIGINT
            FROM refunds r
            JOIN payments p ON p.id = r.payment_id
            WHERE ($1::TEXT IS NULL OR p.user_id = $1)
              AND ($2::TEXT IS NULL OR r.status = $2)
              AND (
                  $3::TEXT IS NULL
                  OR r.order_id = $3
                  OR p.order_group_id = $3
                  OR (
                      (r.is_late_payment OR NOT r.affects_escrow)
                      AND EXISTS (
                          SELECT 1
                          FROM payment_shop_allocations a
                          WHERE a.payment_id = p.id AND a.order_id = $3
                      )
                  )
                  OR (
                      r.order_id = p.order_id
                      AND EXISTS (
                          SELECT 1
                          FROM payment_shop_allocations a
                          WHERE a.payment_id = p.id AND a.order_id = $3
                      )
                      AND (
                          SELECT COUNT(*)
                          FROM payment_shop_allocations a2
                          WHERE a2.payment_id = p.id
                      ) = 1
                  )
                  OR (
                      -- T27j: Include address-surcharge refund legs belonging to the same order
                      -- (exact non-empty order_code + shop_id + buyer user_id match, strictly
                      -- scoped to `address-surcharge:` allocations and non-surcharge `$3` queries
                      -- so sibling sub-orders or peer surcharge intents are never cross-matched).
                      r.order_id LIKE 'address-surcharge:%'
                      AND $3 NOT LIKE 'address-surcharge:%'
                      AND EXISTS (
                          SELECT 1
                          FROM payment_shop_allocations a_sur
                          JOIN payment_shop_allocations a_ord
                            ON a_ord.order_id = $3
                           AND a_ord.shop_id = a_sur.shop_id
                           AND a_ord.order_code IS NOT NULL
                           AND BTRIM(a_ord.order_code) <> ''
                           AND LOWER(BTRIM(a_sur.order_code)) = LOWER(BTRIM(a_ord.order_code))
                          JOIN payments p_ord
                            ON p_ord.id = a_ord.payment_id
                           AND p_ord.user_id = p.user_id
                          WHERE a_sur.payment_id = r.payment_id
                            AND a_sur.order_id = r.order_id
                            AND a_sur.order_code IS NOT NULL
                            AND BTRIM(a_sur.order_code) <> ''
                      )
                  )
              )
              AND (
                  $4::TEXT IS NULL
                  OR EXISTS (
                      SELECT 1
                      FROM payment_shop_allocations a
                      WHERE a.payment_id = r.payment_id
                        AND (
                            a.order_id = r.order_id
                            OR r.is_late_payment
                            OR NOT r.affects_escrow
                        )
                        AND a.order_code IS NOT NULL
                        AND LOWER(BTRIM(a.order_code)) = LOWER($4)
                  )
              )
            "#,
        )
        .bind(owner_filter)
        .bind(status_filter)
        .bind(order_filter)
        .bind(order_code_filter)
        .fetch_one(&self.pool)
        .await?;

        let refunds = sqlx::query_as::<_, RefundRecord>(
            r#"
            SELECT
                r.*,
                COALESCE(
                    (
                        SELECT BTRIM(a.order_code)
                        FROM payment_shop_allocations a
                        WHERE a.payment_id = r.payment_id
                          AND a.order_id = r.order_id
                          AND a.order_code IS NOT NULL
                          AND BTRIM(a.order_code) <> ''
                        ORDER BY a.created_at ASC, a.id ASC
                        LIMIT 1
                    ),
                    CASE
                        WHEN r.is_late_payment OR NOT r.affects_escrow THEN (
                            SELECT NULLIF(BTRIM(MIN(a.order_code)), '')
                            FROM payment_shop_allocations a
                            WHERE a.payment_id = r.payment_id
                            HAVING COUNT(*) = 1
                        )
                        ELSE NULL
                    END
                ) AS order_code,
                (p.provider = 'shop_direct' AND r.affects_escrow AND NOT r.is_late_payment)
                    AS direct_to_shop
            FROM refunds r
            JOIN payments p ON p.id = r.payment_id
            WHERE ($1::TEXT IS NULL OR p.user_id = $1)
              AND ($2::TEXT IS NULL OR r.status = $2)
              AND (
                  $3::TEXT IS NULL
                  OR r.order_id = $3
                  OR p.order_group_id = $3
                  OR (
                      (r.is_late_payment OR NOT r.affects_escrow)
                      AND EXISTS (
                          SELECT 1
                          FROM payment_shop_allocations a
                          WHERE a.payment_id = p.id AND a.order_id = $3
                      )
                  )
                  OR (
                      r.order_id = p.order_id
                      AND EXISTS (
                          SELECT 1
                          FROM payment_shop_allocations a
                          WHERE a.payment_id = p.id AND a.order_id = $3
                      )
                      AND (
                          SELECT COUNT(*)
                          FROM payment_shop_allocations a2
                          WHERE a2.payment_id = p.id
                      ) = 1
                  )
                  OR (
                      -- T27j: Include address-surcharge refund legs belonging to the same order
                      -- (exact non-empty order_code + shop_id + buyer user_id match, strictly
                      -- scoped to `address-surcharge:` allocations and non-surcharge `$3` queries
                      -- so sibling sub-orders or peer surcharge intents are never cross-matched).
                      r.order_id LIKE 'address-surcharge:%'
                      AND $3 NOT LIKE 'address-surcharge:%'
                      AND EXISTS (
                          SELECT 1
                          FROM payment_shop_allocations a_sur
                          JOIN payment_shop_allocations a_ord
                            ON a_ord.order_id = $3
                           AND a_ord.shop_id = a_sur.shop_id
                           AND a_ord.order_code IS NOT NULL
                           AND BTRIM(a_ord.order_code) <> ''
                           AND LOWER(BTRIM(a_sur.order_code)) = LOWER(BTRIM(a_ord.order_code))
                          JOIN payments p_ord
                            ON p_ord.id = a_ord.payment_id
                           AND p_ord.user_id = p.user_id
                          WHERE a_sur.payment_id = r.payment_id
                            AND a_sur.order_id = r.order_id
                            AND a_sur.order_code IS NOT NULL
                            AND BTRIM(a_sur.order_code) <> ''
                      )
                  )
              )
              AND (
                  $4::TEXT IS NULL
                  OR EXISTS (
                      SELECT 1
                      FROM payment_shop_allocations a
                      WHERE a.payment_id = r.payment_id
                        AND (
                            a.order_id = r.order_id
                            OR r.is_late_payment
                            OR NOT r.affects_escrow
                        )
                        AND a.order_code IS NOT NULL
                        AND LOWER(BTRIM(a.order_code)) = LOWER($4)
                  )
              )
            ORDER BY r.created_at DESC, r.id DESC
            LIMIT $5 OFFSET $6
            "#,
        )
        .bind(owner_filter)
        .bind(status_filter)
        .bind(order_filter)
        .bind(order_code_filter)
        .bind(i64::from(page_size))
        .bind(offset)
        .fetch_all(&self.pool)
        .await?;

        Ok(ListRefundsResult { refunds, total })
    }

    async fn hydrate_refund_order_code(&self, refund: &mut RefundRecord) -> Result<()> {
        if refund
            .order_code
            .as_deref()
            .is_some_and(|s| !s.trim().is_empty())
        {
            return Ok(());
        }
        let direct = sqlx::query_scalar::<_, String>(
            r#"
            SELECT BTRIM(order_code)
            FROM payment_shop_allocations
            WHERE payment_id = $1
              AND order_id = $2
              AND order_code IS NOT NULL
              AND BTRIM(order_code) <> ''
            ORDER BY created_at ASC, id ASC
            LIMIT 1
            "#,
        )
        .bind(refund.payment_id)
        .bind(&refund.order_id)
        .fetch_optional(&self.pool)
        .await?;

        if direct.is_some() || (!refund.is_late_payment && refund.affects_escrow) {
            refund.order_code = direct;
            return Ok(());
        }

        refund.order_code = sqlx::query_scalar::<_, Option<String>>(
            r#"
            SELECT NULLIF(BTRIM(MIN(order_code)), '')
            FROM payment_shop_allocations
            WHERE payment_id = $1
            HAVING COUNT(*) = 1
            "#,
        )
        .bind(refund.payment_id)
        .fetch_optional(&self.pool)
        .await?
        .flatten();
        Ok(())
    }

    /// Saves or updates the buyer's receiving bank account on a `pending` refund (PAY-B11 / UC-PAY04).
    /// Strictly enforces payment ownership (`payment.user_id == caller_user_id`), editable until settled.
    pub async fn submit_refund_bank_account(
        &self,
        input: SubmitRefundBankAccountInput,
    ) -> Result<RefundRecord> {
        let mut updated = self.submit_refund_bank_account_inner(input).await?;
        self.hydrate_refund_order_code(&mut updated).await?;
        Ok(updated)
    }

    async fn submit_refund_bank_account_inner(
        &self,
        input: SubmitRefundBankAccountInput,
    ) -> Result<RefundRecord> {
        let caller_uid = input.caller_user_id.trim();
        if caller_uid.is_empty() {
            return Err(PaymentError::Unauthorized(
                "authenticated user_id is required".to_string(),
            ));
        }
        let (bank_code, bank_account_number, bank_account_masked, bank_account_name) =
            validate_refund_bank_account(
                &input.bank_code,
                &input.bank_account_number,
                &input.bank_account_name,
            )?;

        let mut tx = self.pool.begin().await?;

        let row = sqlx::query(
            r#"
            SELECT r.status AS refund_status, p.user_id AS payment_user_id
            FROM refunds r
            JOIN payments p ON p.id = r.payment_id
            WHERE r.id = $1
            FOR UPDATE OF r
            "#,
        )
        .bind(input.refund_id)
        .fetch_optional(&mut *tx)
        .await?
        .ok_or_else(|| PaymentError::NotFound("refund not found".to_string()))?;

        let refund_status: String = row.try_get("refund_status")?;
        let payment_user_id: String = row.try_get("payment_user_id")?;

        if payment_user_id != caller_uid {
            return Err(PaymentError::Forbidden(
                "cannot submit bank account for another user's refund".to_string(),
            ));
        }
        if !matches!(refund_status.as_str(), "pending" | "manual_review") {
            return Err(PaymentError::Conflict(format!(
                "cannot update bank account for refund in status '{refund_status}'"
            )));
        }

        let updated = sqlx::query_as::<_, RefundRecord>(
            r#"
            UPDATE refunds
            SET bank_code = $1,
                bank_account_number = $2,
                bank_account_masked = $3,
                bank_account_name = $4,
                updated_at = NOW()
            WHERE id = $5
            RETURNING *
            "#,
        )
        .bind(&bank_code)
        .bind(&bank_account_number)
        .bind(&bank_account_masked)
        .bind(&bank_account_name)
        .bind(input.refund_id)
        .fetch_one(&mut *tx)
        .await?;

        tx.commit().await?;
        info!(
            refund_id = %updated.id,
            bank_code = %bank_code,
            bank_account_masked = %bank_account_masked,
            "buyer submitted refund receiving bank account"
        );
        Ok(updated)
    }

    /// Settles a `pending` refund after bank transfer disbursement (PAY-B11 / UC-PAY04).
    /// Admin-only; idempotent by `idempotency_key` and refund state; posts Debit `refund_payable`
    /// / Credit `gateway_clearing` (`build_refund_settle_tx`) and emits `payment.refund_settled`.
    pub async fn settle_refund(&self, input: SettleRefundInput) -> Result<SettleRefundOutput> {
        let mut out = self.settle_refund_inner(input).await?;
        self.hydrate_refund_order_code(&mut out.refund).await?;
        Ok(out)
    }

    /// The shop that must pay this refund itself, because the buyer transferred straight to it.
    async fn refund_paying_shop(&self, refund_id: Uuid) -> Result<Option<String>> {
        Ok(sqlx::query_scalar(
            r#"
            SELECT p.storefront_shop_id
            FROM refunds r
            JOIN payments p ON p.id = r.payment_id
            WHERE r.id = $1 AND p.provider = $2 AND r.affects_escrow AND NOT r.is_late_payment
            "#,
        )
        .bind(refund_id)
        .bind(PROVIDER_SHOP_DIRECT)
        .fetch_optional(&self.pool)
        .await?)
    }

    /// The seller records that the shop has transferred a direct-to-shop refund back to the buyer.
    pub async fn settle_direct_refund(
        &self,
        shop_id: &str,
        input: SettleRefundInput,
    ) -> Result<SettleRefundOutput> {
        if self.refund_paying_shop(input.refund_id).await?.as_deref() != Some(shop_id) {
            return Err(PaymentError::Forbidden(
                "seller can only settle refunds paid by own shop".to_string(),
            ));
        }
        self.settle_refund(input).await
    }

    /// Refunds of one order that `shop_id` must pay itself, newest first.
    pub async fn list_direct_refunds(
        &self,
        shop_id: &str,
        order_id: &str,
    ) -> Result<Vec<RefundRecord>> {
        Ok(sqlx::query_as::<_, RefundRecord>(
            r#"
            SELECT r.*, TRUE AS direct_to_shop
            FROM refunds r
            JOIN payments p ON p.id = r.payment_id
            WHERE r.order_id = $1 AND p.provider = $2 AND p.storefront_shop_id = $3
              AND r.affects_escrow AND NOT r.is_late_payment
            ORDER BY r.created_at DESC, r.id DESC
            LIMIT 100
            "#,
        )
        .bind(order_id)
        .bind(PROVIDER_SHOP_DIRECT)
        .bind(shop_id)
        .fetch_all(&self.pool)
        .await?)
    }

    async fn settle_refund_inner(&self, input: SettleRefundInput) -> Result<SettleRefundOutput> {
        let provider_refund_id = input.provider_refund_id.trim();
        let idempotency_key = input.idempotency_key.trim();
        let note = input.note.trim();

        if idempotency_key.is_empty() {
            return Err(PaymentError::Validation(
                "idempotency_key is required to settle refund".to_string(),
            ));
        }
        if provider_refund_id.is_empty() {
            return Err(PaymentError::Validation(
                "provider_refund_id (transfer reference) is required".to_string(),
            ));
        }

        let mut tx = self.pool.begin().await?;

        if let Some(existing) = sqlx::query_as::<_, RefundRecord>(
            "SELECT * FROM refunds WHERE settlement_idempotency_key = $1 FOR UPDATE",
        )
        .bind(idempotency_key)
        .fetch_optional(&mut *tx)
        .await?
        {
            validate_settle_refund_idempotency_match(
                &existing,
                input.refund_id,
                provider_refund_id,
            )?;
            tx.commit().await?;
            return Ok(SettleRefundOutput {
                refund: existing,
                already_settled: true,
            });
        }

        // D9-bis point 9: lock the parent payment's checkout group (`payments ORDER BY id ASC`)
        // BEFORE locking the refund row so `payment.refund_settled` is strictly serialized with
        // `payment.refunded` / `payment.succeeded` on the same `order_group_id` without AB-BA deadlock.
        let refund_payment_meta: (Uuid, String, String, String, String, String) = sqlx::query_as(
            r#"
            SELECT p.id, p.order_id, p.order_group_id, p.user_id,
                   p.sales_channel, p.storefront_shop_id
            FROM refunds r
            JOIN payments p ON p.id = r.payment_id
            WHERE r.id = $1
            "#,
        )
        .bind(input.refund_id)
        .fetch_optional(&mut *tx)
        .await?
        .ok_or_else(|| PaymentError::NotFound("refund not found".to_string()))?;

        let (
            _,
            pay_order_id,
            pay_group_id,
            payment_user_id,
            pay_sales_channel,
            pay_storefront_shop_id,
        ) = refund_payment_meta;
        let _locked_group = lock_payment_group_tx(&mut tx, &pay_order_id, &pay_group_id).await?;

        let refund =
            sqlx::query_as::<_, RefundRecord>("SELECT * FROM refunds WHERE id = $1 FOR UPDATE")
                .bind(input.refund_id)
                .fetch_optional(&mut *tx)
                .await?
                .ok_or_else(|| PaymentError::NotFound("refund not found".to_string()))?;

        if refund.settlement_idempotency_key.as_deref() == Some(idempotency_key) {
            validate_settle_refund_idempotency_match(&refund, input.refund_id, provider_refund_id)?;
            tx.commit().await?;
            return Ok(SettleRefundOutput {
                refund,
                already_settled: true,
            });
        }
        if refund.status == "completed" {
            return Err(PaymentError::Conflict(format!(
                "refund {} is already settled with a different idempotency_key",
                refund.id
            )));
        }
        if !matches!(refund.status.as_str(), "pending" | "manual_review") {
            return Err(PaymentError::Conflict(format!(
                "cannot settle refund in status '{}'",
                refund.status
            )));
        }
        // F4 / p4 Item C: Reject manual bank settlement while a ZaloPay wallet refund is still
        // managed automatically (only allow manual settlement after permanent failure into
        // `manual_review` with `provider_status = 'failed'`).
        if refund
            .provider_m_refund_id
            .as_deref()
            .is_some_and(|s| !s.trim().is_empty())
            && !(refund.status == "manual_review"
                && refund.provider_status.as_deref() == Some(REFUND_PROVIDER_STATUS_FAILED))
        {
            return Err(PaymentError::Conflict(format!(
                "ZALOPAY_REFUND_AUTO_MANAGED: refund {} is being processed automatically by ZaloPay (status='{}', provider_status={:?}); manual settlement is only allowed after failure in manual_review",
                refund.id, refund.status, refund.provider_status
            )));
        }

        validate_settle_refund_bank_or_note(refund.bank_account_number.as_deref(), note)?;

        let effective_settlement_note = format_settlement_note_with_masked_account(
            note,
            refund.bank_code.as_deref(),
            refund.bank_account_masked.as_deref(),
        );

        let update_res = sqlx::query_as::<_, RefundRecord>(
            r#"
            UPDATE refunds
            SET status = 'completed',
                provider_refund_id = $1,
                settlement_note = $2,
                settlement_idempotency_key = $3,
                settled_at = NOW(),
                updated_at = NOW()
            WHERE id = $4
            RETURNING *
            "#,
        )
        .bind(provider_refund_id)
        .bind(effective_settlement_note.as_deref())
        .bind(idempotency_key)
        .bind(refund.id)
        .fetch_one(&mut *tx)
        .await;

        let updated = match update_res {
            Ok(r) => r,
            Err(err) if is_unique_violation(&err, "settlement_idempotency_key") => {
                let _ = tx.rollback().await;
                if let Some(existing) = sqlx::query_as::<_, RefundRecord>(
                    "SELECT * FROM refunds WHERE settlement_idempotency_key = $1",
                )
                .bind(idempotency_key)
                .fetch_optional(&self.pool)
                .await?
                {
                    validate_settle_refund_idempotency_match(
                        &existing,
                        input.refund_id,
                        provider_refund_id,
                    )?;
                    return Ok(SettleRefundOutput {
                        refund: existing,
                        already_settled: true,
                    });
                }
                return Err(PaymentError::Database(err));
            }
            Err(err) => return Err(PaymentError::Database(err)),
        };

        let channel = ChannelAttribution::from_db(&pay_sales_channel, &pay_storefront_shop_id);
        let draft = build_refund_settle_tx(updated.id, updated.amount_vnd, channel);
        let draft = match self.refund_paying_shop(updated.id).await?.as_deref() {
            Some(shop_id) => draft.via_shop_account(shop_id),
            None => draft,
        };
        if ledger::post_transaction(&mut tx, &draft).await?.is_some() {
            self.metrics.record_ledger_tx("refund_settle");
        }

        let is_post_settlement = is_refund_post_settlement_tx(&mut tx, updated.id).await?;
        insert_outbox_event(
            &mut tx,
            "payment.refund_settled",
            &pay_group_id,
            &input.trace_id,
            build_payment_refund_settled_payload(
                &updated,
                &payment_user_id,
                "BANK_TRANSFER",
                &pay_sales_channel,
                &pay_storefront_shop_id,
                is_post_settlement,
            ),
        )
        .await?;

        tx.commit().await?;
        info!(
            trace_id = %input.trace_id,
            refund_id = %updated.id,
            payment_id = %updated.payment_id,
            amount_vnd = updated.amount_vnd,
            provider_refund_id = %provider_refund_id,
            "refund settled and posted to double-entry ledger"
        );
        Ok(SettleRefundOutput {
            refund: updated,
            already_settled: false,
        })
    }

    /// Settles a completed order from `escrow_liability` into `seller_pending:<shop_id>`,
    /// `platform_fee_revenue`, and `shipping_fee_payable` (UC-PAY05 / UC-S17). Idempotent.
    pub async fn settle_order_to_pending(&self, order_id: &str) -> Result<usize> {
        let mut tx = self.pool.begin().await?;
        let settled =
            settle_order_to_pending_tx(&mut tx, order_id, None, None, None, &[], &self.metrics)
                .await?;
        tx.commit().await?;
        Ok(settled)
    }

    /// Releases escrow for a single sub-order `order_id` (optionally scoped to `shop_id`) from
    /// `seller_pending:<shop_id>` to `seller_available:<shop_id>` (early release override for admin).
    /// Review P1-4: ONLY allows allocations already settled to `pending_release` (after `order.completed`);
    /// rejects with `409 Conflict` if any active allocation is still `awaiting_collection` or `held`.
    /// SEC-06: strictly matches `payment_shop_allocations.order_id = $1` (never parent `payments.order_id`
    /// or `payments.order_group_id`) so passing a checkout group ID returns `NotFound` and never releases
    /// sibling shops in a multi-shop MARKETPLACE checkout.
    /// SEC2b: when no active payment matches, distinguishes a real allocation whose payment is
    /// `cancelled|expired|failed|superseded` (`Conflict`) from an unknown or group ID (`NotFound`).
    pub async fn release_escrow(
        &self,
        order_id: &str,
        shop_id_filter: Option<&str>,
    ) -> Result<EscrowReleaseResult> {
        let order_id = order_id.trim();
        if order_id.is_empty() {
            return Err(PaymentError::Validation("order_id is required".to_string()));
        }
        let shop_filter = shop_id_filter.map(str::trim).filter(|s| !s.is_empty());

        let mut tx = self.pool.begin().await?;

        // P2-7: Lock the checkout payment group (`payments ORDER BY id ASC`) BEFORE locking
        // `payment_shop_allocations` so `release_escrow` matches the global lock order
        // (`payments -> payment_shop_allocations -> ledger_accounts`) and cannot AB-BA deadlock
        // with multi-row `UPDATE payment_shop_allocations` in confirm/cancel/expire paths.
        let group_keys: Option<(String, String)> = sqlx::query_as(
            r#"
            SELECT p.order_id, p.order_group_id
            FROM payments p
            JOIN payment_shop_allocations a ON a.payment_id = p.id
            WHERE a.order_id = $1
              AND ($2::TEXT IS NULL OR a.shop_id = $2)
              AND p.status NOT IN ('cancelled', 'expired', 'failed', 'superseded')
            ORDER BY p.id ASC
            LIMIT 1
            "#,
        )
        .bind(order_id)
        .bind(shop_filter)
        .fetch_optional(&mut *tx)
        .await?;
        let Some((pay_order_id, pay_group_id)) = group_keys else {
            return Err(
                classify_missing_escrow_allocation_tx(&mut tx, order_id, shop_filter).await?,
            );
        };
        let _locked_group = lock_payment_group_tx(&mut tx, &pay_order_id, &pay_group_id).await?;

        let active_allocs = sqlx::query_as::<_, ShopAllocationRecord>(
            r#"
            SELECT a.*
            FROM payment_shop_allocations a
            JOIN payments p ON p.id = a.payment_id
            WHERE a.order_id = $1
              AND ($2::TEXT IS NULL OR a.shop_id = $2)
              AND p.status NOT IN ('cancelled', 'expired', 'failed', 'superseded')
            ORDER BY a.id ASC
            FOR UPDATE OF a
            "#,
        )
        .bind(order_id)
        .bind(shop_filter)
        .fetch_all(&mut *tx)
        .await?;

        if active_allocs.is_empty() {
            return Err(
                classify_missing_escrow_allocation_tx(&mut tx, order_id, shop_filter).await?,
            );
        }

        if let Some(unsettled) = active_allocs
            .iter()
            .find(|a| matches!(a.escrow_status.as_str(), "awaiting_collection" | "held"))
        {
            return Err(PaymentError::Conflict(format!(
                "cannot release escrow for order {order_id}: allocation {} is in status '{}' (order must be completed and settled to pending_release first)",
                unsettled.id, unsettled.escrow_status
            )));
        }

        let pending_allocs: Vec<ShopAllocationRecord> = active_allocs
            .iter()
            .filter(|a| a.escrow_status == "pending_release")
            .cloned()
            .collect();

        if pending_allocs.is_empty() {
            if active_allocs.iter().any(|a| a.escrow_status == "released") {
                tx.commit().await?;
                return Ok(EscrowReleaseResult {
                    order_id: order_id.to_string(),
                    released: true,
                    released_amount_vnd: 0,
                    already_released: true,
                });
            }
            let alloc = &active_allocs[0];
            return Err(PaymentError::Conflict(format!(
                "cannot release escrow for order {order_id}: allocation {} is in status '{}'",
                alloc.id, alloc.escrow_status
            )));
        }

        // F11 / p4 Item F: Never release `seller_pending -> seller_available` while any
        // `pending_approval` refund exists on a target allocation.
        for alloc in &pending_allocs {
            let (pay_order_id, alloc_count) =
                fetch_payment_order_meta_tx(&mut tx, alloc.payment_id).await?;
            if has_pending_approval_refund_for_alloc_tx(
                &mut tx,
                alloc.payment_id,
                &alloc.order_id,
                &pay_order_id,
                alloc_count == 1,
            )
            .await?
            {
                return Err(PaymentError::Conflict(format!(
                    "cannot release escrow for order {}: allocation {} has a refund pending approval",
                    alloc.order_id, alloc.id
                )));
            }
        }

        // Pre-lock each shop's ledger accounts in deterministic sorted order to prevent AB-BA deadlocks.
        let mut target_shop_ids: Vec<String> =
            pending_allocs.iter().map(|a| a.shop_id.clone()).collect();
        target_shop_ids.sort();
        target_shop_ids.dedup();
        for shop_id in &target_shop_ids {
            let _ = ledger::lock_and_get_seller_balances_tx(&mut tx, shop_id).await?;
        }

        let mut total_released_vnd = 0_i64;
        for alloc in pending_allocs {
            total_released_vnd += release_pending_allocation_tx(
                &mut tx,
                &alloc,
                self.config.seller_hold_hours,
                &self.metrics,
            )
            .await?;
        }

        tx.commit().await?;

        info!(
            order_id = %order_id,
            total_released_vnd = total_released_vnd,
            "escrow released to seller available balance"
        );

        Ok(EscrowReleaseResult {
            order_id: order_id.to_string(),
            released: true,
            released_amount_vnd: total_released_vnd,
            already_released: false,
        })
    }

    /// Background sweep releasing matured `pending_release` allocations whose
    /// `settled_at + PAYMENT_SELLER_HOLD_HOURS <= NOW()` on PostgreSQL clock (PAY-B7 / P3-2 / p4 Item F).
    /// Defers allocations with any open `pending_approval` refund until the checker decides.
    /// Safe across multiple replicas (`FOR UPDATE SKIP LOCKED`), reuses
    /// `release_pending_allocation_tx`, and preserves global lock order (`payments -> allocation -> ledger`).
    pub async fn release_matured_escrow_holds(&self) -> Result<usize> {
        let hold_hours_i32 = clamp_hold_hours(self.config.seller_hold_hours);
        let candidate_ids: Vec<Uuid> = sqlx::query_scalar(
            r#"
            SELECT a.id
            FROM payment_shop_allocations a
            JOIN payments p ON p.id = a.payment_id
            WHERE a.escrow_status = 'pending_release'
              AND a.settled_at IS NOT NULL
              AND a.settled_at <= NOW() - make_interval(hours => $1)
              AND (p.status IN ('succeeded', 'refunded') OR (p.method = 'COD' AND p.status = 'pending'))
              AND NOT EXISTS (
                  SELECT 1
                  FROM refunds r
                  WHERE r.payment_id = a.payment_id
                    AND (
                        r.order_id = a.order_id
                        OR (
                            (SELECT COUNT(*) FROM payment_shop_allocations a2 WHERE a2.payment_id = a.payment_id) = 1
                            AND r.order_id = p.order_id
                        )
                    )
                    AND r.status = 'pending_approval'
                    AND r.affects_escrow
                    AND NOT r.is_late_payment
              )
            ORDER BY a.settled_at ASC, a.id ASC
            LIMIT 50
            "#,
        )
        .bind(hold_hours_i32)
        .fetch_all(&self.pool)
        .await?;

        if candidate_ids.is_empty() {
            return Ok(0);
        }

        let mut released_count = 0usize;
        for alloc_id in candidate_ids {
            match self
                .release_single_matured_allocation(alloc_id, hold_hours_i32)
                .await
            {
                Ok(true) => released_count += 1,
                Ok(false) => {}
                Err(e) => {
                    warn!(
                        allocation_id = %alloc_id,
                        error = %e,
                        "failed releasing matured escrow hold allocation; will retry next tick"
                    );
                }
            }
        }

        if released_count > 0 {
            info!(
                released_count = released_count,
                hold_hours = self.config.seller_hold_hours,
                "released matured seller escrow holds"
            );
        }
        Ok(released_count)
    }

    async fn release_single_matured_allocation(
        &self,
        alloc_id: Uuid,
        hold_hours_i32: i32,
    ) -> Result<bool> {
        let mut tx = self.pool.begin().await?;
        // Lock the parent payment row first (`SKIP LOCKED`) to match global lock ordering
        // (`payments -> payment_shop_allocations -> ledger_accounts`) and serialize cleanly
        // with concurrent `create_refund` creating a `pending_approval` row (p4 Item F).
        let locked_pay: Option<(Uuid, String)> = sqlx::query_as(
            r#"
            SELECT p.id, p.order_id
            FROM payments p
            JOIN payment_shop_allocations a ON a.payment_id = p.id
            WHERE a.id = $1
            FOR UPDATE OF p SKIP LOCKED
            "#,
        )
        .bind(alloc_id)
        .fetch_optional(&mut *tx)
        .await?;
        let Some((payment_id, payment_order_id)) = locked_pay else {
            tx.commit().await?;
            return Ok(false);
        };

        let alloc_opt = sqlx::query_as::<_, ShopAllocationRecord>(
            r#"
            SELECT a.*
            FROM payment_shop_allocations a
            JOIN payments p ON p.id = a.payment_id
            WHERE a.id = $1
              AND a.escrow_status = 'pending_release'
              AND a.settled_at IS NOT NULL
              AND a.settled_at <= NOW() - make_interval(hours => $2)
              AND (p.status IN ('succeeded', 'refunded') OR (p.method = 'COD' AND p.status = 'pending'))
            FOR UPDATE OF a SKIP LOCKED
            "#,
        )
        .bind(alloc_id)
        .bind(hold_hours_i32)
        .fetch_optional(&mut *tx)
        .await?;

        let Some(alloc) = alloc_opt else {
            tx.commit().await?;
            return Ok(false);
        };

        let alloc_count: i64 = sqlx::query_scalar(
            "SELECT COUNT(*)::BIGINT FROM payment_shop_allocations WHERE payment_id = $1",
        )
        .bind(payment_id)
        .fetch_one(&mut *tx)
        .await?;
        if has_pending_approval_refund_for_alloc_tx(
            &mut tx,
            payment_id,
            &alloc.order_id,
            &payment_order_id,
            alloc_count == 1,
        )
        .await?
        {
            tx.commit().await?;
            return Ok(false);
        }

        let released_vnd = release_pending_allocation_tx(
            &mut tx,
            &alloc,
            self.config.seller_hold_hours,
            &self.metrics,
        )
        .await?;
        tx.commit().await?;
        info!(
            allocation_id = %alloc.id,
            order_id = %alloc.order_id,
            shop_id = %alloc.shop_id,
            released_vnd = released_vnd,
            "matured escrow hold released to seller available balance"
        );
        Ok(true)
    }

    /// Creates a PENDING seller payout request (UC-PAY05), immediately holding funds via
    /// Debit `seller_available:<shop>` / Credit `seller_payout_hold:<shop>` in one transaction.
    /// Fetches verified bank metadata from `user.GetShopBankAccountForPayout` (service token),
    /// enforces at most one PENDING payout per shop, and is idempotent by `(shop_id, idempotency_key)`.
    pub async fn request_seller_payout(
        &self,
        input: RequestSellerPayoutInput,
    ) -> Result<SellerPayoutRecord> {
        validate_payout_request_input(&input)?;
        let shop_id = input.shop_id.trim();
        let idempotency_key = input.idempotency_key.trim();
        let requested_by = input.requested_by_user_id.trim();

        // Fast idempotent replay check (scoped per shop_id) before calling user service.
        if let Some(existing) = sqlx::query_as::<_, SellerPayoutRecord>(
            "SELECT * FROM seller_payouts WHERE shop_id = $1 AND idempotency_key = $2",
        )
        .bind(shop_id)
        .bind(idempotency_key)
        .fetch_optional(&self.pool)
        .await?
        {
            validate_payout_idempotency_match(
                &existing,
                shop_id,
                idempotency_key,
                input.amount_vnd,
            )?;
            return Ok(existing);
        }

        // Fetch verified bank account from user service BEFORE holding DB locks.
        let bank = self
            .bank_provider
            .get_verified_bank_account(shop_id)
            .await?;

        let mut tx = self.pool.begin().await?;

        // Lock seller_available:<shop>, seller_fee_receivable:<shop>, and seller_pending:<shop>
        // in deterministic ascending order (same order as `lock_and_get_seller_fee_accounts_tx`)
        // to serialize concurrent withdrawals and return-fee debt postings (L-31 / PAY-01).
        let (_, available_vnd, fee_receivable_vnd) =
            ledger::lock_and_get_seller_fee_accounts_tx(&mut tx, shop_id).await?;

        // Re-check (shop_id, idempotency_key) inside the lock to handle concurrent identical replays cleanly.
        if let Some(existing) = sqlx::query_as::<_, SellerPayoutRecord>(
            "SELECT * FROM seller_payouts WHERE shop_id = $1 AND idempotency_key = $2",
        )
        .bind(shop_id)
        .bind(idempotency_key)
        .fetch_optional(&mut *tx)
        .await?
        {
            validate_payout_idempotency_match(
                &existing,
                shop_id,
                idempotency_key,
                input.amount_vnd,
            )?;
            tx.commit().await?;
            return Ok(existing);
        }

        // Enforce at most one open PENDING payout per shop.
        let has_pending: Option<Uuid> = sqlx::query_scalar(
            "SELECT id FROM seller_payouts WHERE shop_id = $1 AND status = 'PENDING' LIMIT 1",
        )
        .bind(shop_id)
        .fetch_optional(&mut *tx)
        .await?;
        if has_pending.is_some() {
            return Err(PaymentError::PayoutPendingExists(
                "shop already has a pending payout request".to_string(),
            ));
        }

        validate_seller_payout_balance(available_vnd, fee_receivable_vnd, input.amount_vnd)?;

        let insert_res = sqlx::query_as::<_, SellerPayoutRecord>(
            r#"
            INSERT INTO seller_payouts (
                shop_id,
                amount_vnd,
                bank_name,
                bank_account_masked,
                account_holder_name,
                status,
                idempotency_key,
                requested_by
            )
            VALUES ($1, $2, $3, $4, $5, 'PENDING', $6, $7)
            RETURNING *
            "#,
        )
        .bind(shop_id)
        .bind(input.amount_vnd)
        .bind(&bank.bank_name)
        .bind(&bank.bank_account_masked)
        .bind(&bank.account_holder_name)
        .bind(idempotency_key)
        .bind(requested_by)
        .fetch_one(&mut *tx)
        .await;

        let payout = match insert_res {
            Ok(p) => p,
            Err(sqlx::Error::Database(db_err)) if db_err.code().as_deref() == Some("23505") => {
                let constraint = db_err.constraint().unwrap_or("");
                if constraint == "uq_seller_payouts_one_pending_per_shop" {
                    return Err(PaymentError::PayoutPendingExists(
                        "shop already has a pending payout request".to_string(),
                    ));
                }
                return Err(PaymentError::Conflict(
                    "duplicate seller payout idempotency_key".to_string(),
                ));
            }
            Err(err) => return Err(PaymentError::Database(err)),
        };

        let channel = ChannelAttribution::storefront(shop_id)?;
        let draft = build_seller_payout_hold_tx(payout.id, shop_id, input.amount_vnd, channel)?;
        if ledger::post_transaction(&mut tx, &draft).await?.is_some() {
            self.metrics.record_ledger_tx("payout_hold");
        }

        tx.commit().await?;
        info!(
            payout_id = %payout.id,
            shop_id = %payout.shop_id,
            amount_vnd = payout.amount_vnd,
            bank_account_masked = %payout.bank_account_masked,
            "seller payout requested and held"
        );
        Ok(payout)
    }

    /// Lists paginated seller payout requests, optionally filtered by `shop_id` and `status`.
    pub async fn list_seller_payouts(
        &self,
        filter: ListSellerPayoutsFilter,
    ) -> Result<ListSellerPayoutsResult> {
        let page = filter.page.max(1);
        let page_size = if filter.page_size <= 0 {
            20
        } else {
            filter.page_size.min(100)
        };
        let offset = i64::from(page - 1) * i64::from(page_size);

        let shop_filter = filter
            .shop_id
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty());
        let status_filter = filter
            .status
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_ascii_uppercase);

        let total: i64 = sqlx::query_scalar(
            r#"
            SELECT COUNT(*)::BIGINT
            FROM seller_payouts
            WHERE ($1::TEXT IS NULL OR shop_id = $1)
              AND ($2::TEXT IS NULL OR UPPER(status) = $2)
            "#,
        )
        .bind(shop_filter)
        .bind(status_filter.as_deref())
        .fetch_one(&self.pool)
        .await?;

        let items = sqlx::query_as::<_, SellerPayoutRecord>(
            r#"
            SELECT *
            FROM seller_payouts
            WHERE ($1::TEXT IS NULL OR shop_id = $1)
              AND ($2::TEXT IS NULL OR UPPER(status) = $2)
            ORDER BY created_at DESC, id DESC
            LIMIT $3 OFFSET $4
            "#,
        )
        .bind(shop_filter)
        .bind(status_filter.as_deref())
        .bind(i64::from(page_size))
        .bind(offset)
        .fetch_all(&self.pool)
        .await?;

        Ok(ListSellerPayoutsResult {
            items,
            page,
            page_size,
            total,
        })
    }

    /// Approves or rejects a `PENDING` seller payout inside a single transaction (`FOR UPDATE`).
    /// - `APPROVE`: Debit `seller_payout_hold:<shop>` / Credit `gateway_clearing`, status `COMPLETED`,
    ///   `transfer_ref = "MOCKBANK-<uuid>"`.
    /// - `REJECT`: Debit `seller_payout_hold:<shop>` / Credit `seller_available:<shop>`,
    ///   status `REJECTED`, stores `reject_reason`.
    pub async fn decide_seller_payout(
        &self,
        input: DecideSellerPayoutInput,
    ) -> Result<SellerPayoutRecord> {
        let reason = validate_payout_decision_input(&input)?;
        let decided_by = input.decided_by_user_id.trim();

        // M-20: On APPROVE, re-verify the shop's live bank account and 24h freeze status outside
        // the DB transaction so an account unverified, changed, or frozen after request cannot be paid.
        let verified_bank_snapshot = if matches!(input.decision, PayoutDecision::Approve) {
            let pre_shop_id: Option<String> =
                sqlx::query_scalar("SELECT shop_id FROM seller_payouts WHERE id = $1")
                    .bind(input.payout_id)
                    .fetch_optional(&self.pool)
                    .await?;
            if let Some(shop_id) = pre_shop_id {
                Some(
                    self.bank_provider
                        .get_verified_bank_account(&shop_id)
                        .await?,
                )
            } else {
                None
            }
        } else {
            None
        };

        let mut tx = self.pool.begin().await?;

        let locked = sqlx::query_as::<_, SellerPayoutRecord>(
            "SELECT * FROM seller_payouts WHERE id = $1 FOR UPDATE",
        )
        .bind(input.payout_id)
        .fetch_optional(&mut *tx)
        .await?;

        let Some(payout) = locked else {
            return Err(PaymentError::NotFound(
                "seller payout not found".to_string(),
            ));
        };

        let current_status = payout.status.trim().to_ascii_uppercase();
        if current_status != "PENDING" {
            return Err(PaymentError::FailedPrecondition(format!(
                "payout {} is already {}",
                payout.id, current_status
            )));
        }

        // ponytail: maker-checker bắt buộc trước khi nối ngân hàng thật
        validate_payout_decision_actor(&payout.requested_by, decided_by)?;

        // Lock seller_available, seller_fee_receivable, and seller_payout_hold in ascending
        // alphabetical order (R1-pay-01 / L-31) to serialize with return-fee debt postings.
        let (available_vnd, fee_receivable_vnd) =
            ledger::lock_seller_payout_accounts_tx(&mut tx, &payout.shop_id).await?;
        let channel = ChannelAttribution::storefront(&payout.shop_id)?;

        let updated = match input.decision {
            PayoutDecision::Approve => {
                if let Some(ref live_bank) = verified_bank_snapshot {
                    validate_payout_bank_snapshot_matches(
                        &payout.bank_name,
                        &payout.bank_account_masked,
                        &payout.account_holder_name,
                        &live_bank.bank_name,
                        &live_bank.bank_account_masked,
                        &live_bank.account_holder_name,
                    )?;
                }
                // R1-pay-01 (L-31): Refuse approval if outstanding seller_fee_receivable exceeds
                // remaining seller_available (do not disburse held funds or auto-offset debt).
                validate_seller_payout_approval_balance(available_vnd, fee_receivable_vnd)?;
                let transfer_ref = format!("MOCKBANK-{}", Uuid::new_v4());
                let rec = sqlx::query_as::<_, SellerPayoutRecord>(
                    r#"
                    UPDATE seller_payouts
                    SET status = 'COMPLETED',
                        decided_by = $2,
                        transfer_ref = $3,
                        decided_at = NOW(),
                        completed_at = NOW()
                    WHERE id = $1
                    RETURNING *
                    "#,
                )
                .bind(payout.id)
                .bind(decided_by)
                .bind(&transfer_ref)
                .fetch_one(&mut *tx)
                .await?;

                let draft = build_seller_payout_approve_tx(
                    payout.id,
                    &payout.shop_id,
                    payout.amount_vnd,
                    channel,
                )?;
                if ledger::post_transaction(&mut tx, &draft).await?.is_some() {
                    self.metrics.record_ledger_tx("payout");
                }
                rec
            }
            PayoutDecision::Reject => {
                let rec = sqlx::query_as::<_, SellerPayoutRecord>(
                    r#"
                    UPDATE seller_payouts
                    SET status = 'REJECTED',
                        decided_by = $2,
                        reject_reason = $3,
                        decided_at = NOW()
                    WHERE id = $1
                    RETURNING *
                    "#,
                )
                .bind(payout.id)
                .bind(decided_by)
                .bind(&reason)
                .fetch_one(&mut *tx)
                .await?;

                let draft = build_seller_payout_reject_tx(
                    payout.id,
                    &payout.shop_id,
                    payout.amount_vnd,
                    channel,
                )?;
                if ledger::post_transaction(&mut tx, &draft).await?.is_some() {
                    self.metrics.record_ledger_tx("payout_reject");
                }
                rec
            }
        };

        // Row `updated.id` is already locked FOR UPDATE before inserting into `outbox_events`.
        let decided_at = updated.decided_at.unwrap_or_else(Utc::now);
        let event_payload =
            build_payout_decided_event_payload(&updated, input.decision, decided_at);
        let trace_id = crate::telemetry::current_trace_id();
        insert_outbox_event(
            &mut tx,
            EVENT_PAYMENT_PAYOUT_DECIDED,
            &updated.id.to_string(),
            &trace_id,
            event_payload,
        )
        .await?;

        tx.commit().await?;
        info!(
            payout_id = %updated.id,
            shop_id = %updated.shop_id,
            amount_vnd = updated.amount_vnd,
            status = %updated.status,
            decided_by = %updated.decided_by,
            transfer_ref = %updated.transfer_ref,
            "seller payout decision applied"
        );
        Ok(updated)
    }

    /// Posts a balanced double-entry ledger transaction for return shipping fee allocation
    /// (UC-SHIP08, `order-service` only, idempotent by `idempotency_key = "return-shipping-fee:" + return_id`):
    /// - `SELLER`: Debit `seller_pending:<shop_id>` (up to available pending), then
    ///   `seller_available:<shop_id>` (up to available balance), then
    ///   `seller_fee_receivable:<shop_id>` (`ASSET`, automatically offset from future order
    ///   settlements) for any shortfall so `seller_pending` and `seller_available` never go
    ///   negative / Credit `shipping_fee_payable`.
    /// - `BUYER`: Debit `escrow_liability` up to the sub-order's remaining unrefunded escrow
    ///   capped further by `buyer_withheld_vnd` when provided (NEVER `refund_payable`, because
    ///   the buyer's refund amount was already reduced by `min(gross_refund_target, return_fee_vnd)`
    ///   in `order`) and `platform_promo_expense` for any unrecoverable overflow when `fee_vnd`
    ///   exceeds `min(remaining_cap, buyer_withheld_vnd)` (or post-settlement seller/commission/
    ///   shipping clawback capped by the same effective cap if `order.completed` settled escrow
    ///   first on a partial return) / Credit `shipping_fee_payable`. Also increments
    ///   `payment_shop_allocations.buyer_return_fee_vnd` by the actual escrow/clawback amount and
    ///   closes fully consumed escrow.
    /// - `PLATFORM`: Debit `platform_promo_expense` / Credit `shipping_fee_payable`.
    pub async fn record_return_shipping_fee(
        &self,
        input: RecordReturnShippingFeeInput,
    ) -> Result<RecordReturnShippingFeeOutput> {
        self.record_return_shipping_fee_with_surcharges(input, &[])
            .await
    }

    /// Records a return shipping fee to the ledger, additionally allowing `ReturnFeeBearer::Buyer`
    /// to draw withheld fees from explicitly supplied applied paid address-change surcharges
    /// (`surcharge_refs = ["address-surcharge:<change_id>", ...]`) without ever touching aborted
    /// or unapplied surcharges (L-29 / P1-1 / P1-2).
    pub async fn record_return_shipping_fee_with_surcharges(
        &self,
        input: RecordReturnShippingFeeInput,
        surcharge_refs: &[String],
    ) -> Result<RecordReturnShippingFeeOutput> {
        validate_record_return_shipping_fee(&input)?;
        let return_id = input.return_id.trim();
        let order_id = input.order_id.trim();
        let shop_id = input.shop_id.trim();
        let idem_key = format!("return-shipping-fee:{return_id}");
        let expected_desc = return_shipping_fee_tx_description(return_id, order_id, input.bearer);

        let mut tx = self.pool.begin().await?;

        if let Some(existing_id) = check_existing_return_shipping_fee_tx(
            &mut tx,
            &idem_key,
            input.fee_vnd,
            &expected_desc,
            input.bearer,
            shop_id,
        )
        .await?
        {
            tx.commit().await?;
            return Ok(RecordReturnShippingFeeOutput {
                ledger_transaction_id: existing_id,
                already_recorded: true,
            });
        }

        let mut sse_updated_list: Vec<PaymentRecord> = Vec::new();

        if input.bearer == ReturnFeeBearer::Buyer {
            let match_refs = build_order_ref_set(order_id, surcharge_refs);
            // Locate active payment groups for this sub-order (`order_id`) plus any explicitly
            // supplied applied paid address-change surcharge refs (`surcharge_refs`), and lock
            // in strict global order: `payments (ORDER BY id ASC) -> payment_shop_allocations
            // (ORDER BY id ASC) -> ledger_accounts` (L-29 / P1-2).
            let group_keys: Vec<(String, String)> = sqlx::query_as(
                r#"
                SELECT DISTINCT p.order_id, p.order_group_id
                FROM payment_shop_allocations a
                JOIN payments p ON p.id = a.payment_id
                WHERE a.order_id = ANY($1)
                  AND p.status NOT IN ('cancelled', 'expired', 'failed', 'superseded')
                "#,
            )
            .bind(&match_refs)
            .fetch_all(&mut *tx)
            .await?;

            let mut buyer_alloc_updates: Vec<(PaymentRecord, ShopAllocationRecord, i64, i64, i64)> =
                Vec::new();
            let draft = if !group_keys.is_empty() {
                let mut active_payments: Vec<PaymentRecord> =
                    lock_payment_groups_tx(&mut tx, &group_keys)
                        .await?
                        .into_iter()
                        .filter(|p| {
                            !matches!(
                                p.status.as_str(),
                                "cancelled" | "expired" | "failed" | "superseded"
                            )
                        })
                        .collect();
                // Process primary order payment before any address-surcharge payments so buyer
                // fee recovery and channel attribution prefer the primary order allocation.
                active_payments.sort_by(|a, b| {
                    is_address_surcharge_payment(a)
                        .cmp(&is_address_surcharge_payment(b))
                        .then_with(|| a.created_at.cmp(&b.created_at))
                        .then_with(|| a.id.cmp(&b.id))
                });

                let active_pids: Vec<Uuid> = active_payments.iter().map(|p| p.id).collect();
                let all_locked_allocs = if active_pids.is_empty() {
                    Vec::new()
                } else {
                    sqlx::query_as::<_, ShopAllocationRecord>(
                        r#"
                        SELECT *
                        FROM payment_shop_allocations
                        WHERE payment_id = ANY($1)
                        ORDER BY id ASC
                        FOR UPDATE
                        "#,
                    )
                    .bind(&active_pids)
                    .fetch_all(&mut *tx)
                    .await?
                };

                let mut allocs_by_payment: HashMap<Uuid, Vec<ShopAllocationRecord>> =
                    HashMap::new();
                for alloc in all_locked_allocs {
                    allocs_by_payment
                        .entry(alloc.payment_id)
                        .or_default()
                        .push(alloc);
                }

                let mut channel_opt: Option<ChannelAttribution> = None;
                for payment in &active_payments {
                    if let Some(p_allocs) = allocs_by_payment.get(&payment.id) {
                        if let Some(alloc) = p_allocs
                            .iter()
                            .find(|a| match_refs.iter().any(|r| r == &a.order_id))
                        {
                            channel_opt = Some(ChannelAttribution::from_db(
                                &alloc.sales_channel,
                                &alloc.storefront_shop_id,
                            ));
                            break;
                        }
                    }
                }
                let channel = channel_opt
                    .or_else(|| {
                        active_payments.first().map(|p| {
                            ChannelAttribution::from_db(&p.sales_channel, &p.storefront_shop_id)
                        })
                    })
                    .unwrap_or_else(ChannelAttribution::marketplace);

                let mut remaining_fee_to_recover = match input.buyer_withheld_vnd {
                    Some(withheld) => input.fee_vnd.min(withheld.max(0)),
                    None => input.fee_vnd,
                };
                let mut total_escrow_debit_vnd = 0_i64;
                let mut total_seller_from_pending_vnd = 0_i64;
                let mut total_seller_from_available_vnd = 0_i64;
                let mut total_seller_to_receivable_vnd = 0_i64;
                let mut total_commission_reversal_vnd = 0_i64;
                let mut total_shipping_reversal_vnd = 0_i64;
                let mut post_settlement_shop_id: Option<String> = None;
                let mut locked_seller_balances: HashMap<String, (i64, i64)> = HashMap::new();

                for payment in &active_payments {
                    if remaining_fee_to_recover <= 0 {
                        break;
                    }
                    let Some(p_allocs) = allocs_by_payment.get(&payment.id) else {
                        continue;
                    };
                    let is_single_alloc = p_allocs.len() == 1;
                    for alloc in p_allocs
                        .iter()
                        .filter(|a| match_refs.iter().any(|r| r == &a.order_id))
                    {
                        if remaining_fee_to_recover <= 0 {
                            break;
                        }
                        let alloc_payable = allocation_buyer_payable_vnd(alloc)?;
                        let suborder_refunded = sum_suborder_refunded_tx(
                            &mut tx,
                            payment.id,
                            &alloc.order_id,
                            &payment.order_id,
                            is_single_alloc,
                        )
                        .await?;
                        let already_consumed =
                            suborder_refunded.saturating_add(alloc.buyer_return_fee_vnd.max(0));
                        let remaining_cap = alloc_payable.saturating_sub(already_consumed).max(0);
                        let take_vnd = remaining_fee_to_recover.min(remaining_cap);
                        if take_vnd <= 0 {
                            continue;
                        }

                        match alloc.escrow_status.as_str() {
                            "held" => {
                                total_escrow_debit_vnd =
                                    total_escrow_debit_vnd.saturating_add(take_vnd);
                                remaining_fee_to_recover -= take_vnd;
                                buyer_alloc_updates.push((
                                    payment.clone(),
                                    alloc.clone(),
                                    take_vnd,
                                    already_consumed,
                                    alloc_payable,
                                ));
                            }
                            "pending_release" | "released" => {
                                let (pending_bal, available_bal) = if let Some(&bals) =
                                    locked_seller_balances.get(&alloc.shop_id)
                                {
                                    bals
                                } else {
                                    let (p_bal, a_bal, _) =
                                        ledger::lock_and_get_seller_fee_accounts_tx(
                                            &mut tx,
                                            &alloc.shop_id,
                                        )
                                        .await?;
                                    locked_seller_balances
                                        .insert(alloc.shop_id.clone(), (p_bal, a_bal));
                                    (p_bal, a_bal)
                                };
                                let split = compute_post_settlement_buyer_fee_clawback_split(
                                    &alloc.order_id,
                                    &alloc.shop_id,
                                    alloc.subtotal_vnd,
                                    alloc.commission_vnd,
                                    alloc.shipping_fee_vnd,
                                    alloc.platform_discount_vnd,
                                    already_consumed,
                                    take_vnd,
                                    pending_bal,
                                    available_bal,
                                    &alloc.escrow_status,
                                )?;
                                locked_seller_balances.insert(
                                    alloc.shop_id.clone(),
                                    (
                                        pending_bal.saturating_sub(split.seller_from_pending_vnd),
                                        available_bal
                                            .saturating_sub(split.seller_from_available_vnd),
                                    ),
                                );
                                total_seller_from_pending_vnd = total_seller_from_pending_vnd
                                    .saturating_add(split.seller_from_pending_vnd);
                                total_seller_from_available_vnd = total_seller_from_available_vnd
                                    .saturating_add(split.seller_from_available_vnd);
                                total_seller_to_receivable_vnd = total_seller_to_receivable_vnd
                                    .saturating_add(split.seller_to_receivable_vnd);
                                total_commission_reversal_vnd = total_commission_reversal_vnd
                                    .saturating_add(split.commission_reversal_vnd);
                                total_shipping_reversal_vnd = total_shipping_reversal_vnd
                                    .saturating_add(split.shipping_reversal_vnd);
                                if post_settlement_shop_id.is_none() {
                                    post_settlement_shop_id = Some(alloc.shop_id.clone());
                                }
                                remaining_fee_to_recover -= take_vnd;
                                buyer_alloc_updates.push((
                                    payment.clone(),
                                    alloc.clone(),
                                    take_vnd,
                                    already_consumed,
                                    alloc_payable,
                                ));
                            }
                            _ => {
                                // Already refunded / uncollected COD / cancelled: never debit
                                // escrow_liability or refund_payable below zero.
                            }
                        }
                    }
                }

                let recovered_total = total_escrow_debit_vnd
                    .saturating_add(total_seller_from_pending_vnd)
                    .saturating_add(total_seller_from_available_vnd)
                    .saturating_add(total_seller_to_receivable_vnd)
                    .saturating_add(total_commission_reversal_vnd)
                    .saturating_add(total_shipping_reversal_vnd);
                let overflow_vnd = input.fee_vnd.saturating_sub(recovered_total);

                if let Some(post_shop) = post_settlement_shop_id {
                    build_combined_buyer_return_shipping_fee_tx(
                        return_id,
                        order_id,
                        &post_shop,
                        total_escrow_debit_vnd,
                        total_seller_from_pending_vnd,
                        total_seller_from_available_vnd,
                        total_seller_to_receivable_vnd,
                        total_commission_reversal_vnd,
                        total_shipping_reversal_vnd,
                        overflow_vnd,
                        input.fee_vnd,
                        channel,
                    )?
                } else {
                    let (d, _) = build_buyer_return_shipping_fee_tx(
                        return_id,
                        order_id,
                        input.fee_vnd,
                        total_escrow_debit_vnd,
                        Some(total_escrow_debit_vnd),
                        channel,
                    )?;
                    d
                }
            } else {
                // No payment/allocation row for order_id (e.g. 0 VND exchange replacement order):
                // never debit escrow_liability or refund_payable below zero.
                let (d, _) = build_buyer_return_shipping_fee_tx(
                    return_id,
                    order_id,
                    input.fee_vnd,
                    0,
                    None,
                    ChannelAttribution::marketplace(),
                )?;
                d
            };

            if let Some(tx_id) = ledger::post_transaction(&mut tx, &draft).await? {
                let mut payments_to_sync: Vec<PaymentRecord> = Vec::new();
                for (payment, alloc, consumed_delta, already_consumed, alloc_payable) in
                    buyer_alloc_updates
                {
                    if consumed_delta > 0
                        && alloc.escrow_status == "held"
                        && payment.direct_shop_id().is_some()
                    {
                        let draft = build_direct_return_fee_tx(
                            return_id,
                            alloc.id,
                            &alloc.shop_id,
                            consumed_delta,
                            ChannelAttribution::from_db(
                                &alloc.sales_channel,
                                &alloc.storefront_shop_id,
                            ),
                        )?;
                        ledger::post_transaction(&mut tx, &draft).await?;
                        self.metrics.record_ledger_tx("direct_return_fee");
                    }
                    if consumed_delta > 0 {
                        sqlx::query(
                            r#"
                            UPDATE payment_shop_allocations
                            SET buyer_return_fee_vnd = buyer_return_fee_vnd + $1
                            WHERE id = $2
                            "#,
                        )
                        .bind(consumed_delta)
                        .bind(alloc.id)
                        .execute(&mut *tx)
                        .await?;
                    }
                    if alloc_payable > 0
                        && already_consumed.saturating_add(consumed_delta) >= alloc_payable
                    {
                        sqlx::query(
                            r#"
                            UPDATE payment_shop_allocations
                            SET escrow_status = 'refunded'
                            WHERE id = $1
                              AND escrow_status IN ('held', 'pending_release', 'released')
                            "#,
                        )
                        .bind(alloc.id)
                        .execute(&mut *tx)
                        .await?;
                        if !payments_to_sync.iter().any(|p| p.id == payment.id) {
                            payments_to_sync.push(payment);
                        }
                    }
                }

                for payment in payments_to_sync {
                    if payment.method == "COD" {
                        if let Some(u) =
                            sync_cod_payment_status_tx(&mut tx, payment.id, &payment.status).await?
                        {
                            sse_updated_list.push(u);
                        }
                    } else if payment.status == "succeeded" {
                        let remaining_active_allocs: i64 = sqlx::query_scalar(
                            r#"
                            SELECT COUNT(*)::BIGINT
                            FROM payment_shop_allocations
                            WHERE payment_id = $1
                              AND escrow_status IN ('awaiting_collection', 'held', 'pending_release')
                            "#,
                        )
                        .bind(payment.id)
                        .fetch_one(&mut *tx)
                        .await?;
                        if remaining_active_allocs == 0 {
                            let total_refunded: i64 = sqlx::query_scalar(
                                r#"
                                SELECT COALESCE(SUM(amount_vnd), 0)::BIGINT
                                FROM refunds
                                WHERE payment_id = $1
                                  AND status IN ('pending', 'completed', 'manual_review')
                                  AND affects_escrow
                                  AND NOT is_late_payment
                                "#,
                            )
                            .bind(payment.id)
                            .fetch_one(&mut *tx)
                            .await?;
                            let total_buyer_fees: i64 = sqlx::query_scalar(
                                r#"
                                SELECT COALESCE(SUM(buyer_return_fee_vnd), 0)::BIGINT
                                FROM payment_shop_allocations
                                WHERE payment_id = $1
                                "#,
                            )
                            .bind(payment.id)
                            .fetch_one(&mut *tx)
                            .await?;
                            if total_refunded.saturating_add(total_buyer_fees) >= payment.amount_vnd
                            {
                                if let Some(u) = sqlx::query_as::<_, PaymentRecord>(
                                    "UPDATE payments SET status = 'refunded', updated_at = NOW() WHERE id = $1 RETURNING *",
                                )
                                .bind(payment.id)
                                .fetch_optional(&mut *tx)
                                .await?
                                {
                                    sse_updated_list.push(u);
                                }
                            }
                        }
                    }
                }
                tx.commit().await?;
                for updated in &sse_updated_list {
                    self.emit_sse(updated);
                }
                self.metrics.record_ledger_tx("return_shipping_fee");
                info!(
                    trace_id = %input.trace_id,
                    return_id = return_id,
                    order_id = order_id,
                    shop_id = shop_id,
                    fee_vnd = input.fee_vnd,
                    buyer_withheld_vnd = ?input.buyer_withheld_vnd,
                    bearer = input.bearer.as_str(),
                    ledger_transaction_id = %tx_id,
                    "return shipping fee recorded to ledger"
                );
                return Ok(RecordReturnShippingFeeOutput {
                    ledger_transaction_id: tx_id,
                    already_recorded: false,
                });
            }

            let existing_id = check_existing_return_shipping_fee_tx(
                &mut tx,
                &idem_key,
                input.fee_vnd,
                &expected_desc,
                input.bearer,
                shop_id,
            )
            .await?
            .ok_or_else(|| {
                PaymentError::Internal(format!(
                    "return shipping fee '{idem_key}' conflicted on insert but was not found"
                ))
            })?;
            tx.commit().await?;
            return Ok(RecordReturnShippingFeeOutput {
                ledger_transaction_id: existing_id,
                already_recorded: true,
            });
        }

        let (seller_pending_balance, seller_available_balance) =
            if input.bearer == ReturnFeeBearer::Seller {
                let (pending_bal, available_bal, _) =
                    ledger::lock_and_get_seller_fee_accounts_tx(&mut tx, shop_id).await?;
                (pending_bal, available_bal)
            } else {
                (0, 0)
            };

        // Resolve channel attribution and escrow status from the order's active allocation/payment
        // AFTER locking seller ledger accounts so `escrow_status` / `released_at` stay consistent
        // with concurrent escrow releases (L-32 / ESC-01), defaulting to MARKETPLACE / pending-first.
        let alloc_meta = sqlx::query_as::<_, (String, String, String, Option<DateTime<Utc>>)>(
            r#"
            SELECT a.sales_channel, a.storefront_shop_id, a.escrow_status, a.released_at
            FROM payment_shop_allocations a
            JOIN payments p ON p.id = a.payment_id
            WHERE a.order_id = $1
            ORDER BY (p.status NOT IN ('cancelled', 'expired', 'failed', 'superseded')) DESC,
                     a.created_at DESC
            LIMIT 1
            "#,
        )
        .bind(order_id)
        .fetch_optional(&mut *tx)
        .await?;

        let (channel, prefer_available_first) = match alloc_meta {
            Some((sc, sid, escrow_status, released_at)) => {
                let prefer_avail = is_released_escrow_status(&escrow_status)
                    || (escrow_status.trim().eq_ignore_ascii_case("refunded")
                        && released_at.is_some());
                (ChannelAttribution::from_db(&sc, &sid), prefer_avail)
            }
            None => (ChannelAttribution::marketplace(), false),
        };

        let draft = build_return_shipping_fee_tx(
            return_id,
            order_id,
            shop_id,
            input.fee_vnd,
            input.bearer,
            seller_pending_balance,
            seller_available_balance,
            prefer_available_first,
            channel,
        )?;

        if let Some(tx_id) = ledger::post_transaction(&mut tx, &draft).await? {
            tx.commit().await?;
            self.metrics.record_ledger_tx("return_shipping_fee");
            info!(
                trace_id = %input.trace_id,
                return_id = return_id,
                order_id = order_id,
                shop_id = shop_id,
                fee_vnd = input.fee_vnd,
                bearer = input.bearer.as_str(),
                ledger_transaction_id = %tx_id,
                "return shipping fee recorded to ledger"
            );
            return Ok(RecordReturnShippingFeeOutput {
                ledger_transaction_id: tx_id,
                already_recorded: false,
            });
        }

        // Concurrent duplicate race hit `ON CONFLICT (idempotency_key) DO NOTHING`: read winner.
        let existing_id = check_existing_return_shipping_fee_tx(
            &mut tx,
            &idem_key,
            input.fee_vnd,
            &expected_desc,
            input.bearer,
            shop_id,
        )
        .await?
        .ok_or_else(|| {
            PaymentError::Internal(format!(
                "return shipping fee '{idem_key}' conflicted on insert but was not found"
            ))
        })?;
        tx.commit().await?;
        Ok(RecordReturnShippingFeeOutput {
            ledger_transaction_id: existing_id,
            already_recorded: true,
        })
    }

    pub async fn get_ledger_summary(
        &self,
        channel_filter: Option<SalesChannel>,
    ) -> Result<LedgerSummary> {
        ledger::get_ledger_summary(&self.pool, channel_filter).await
    }

    pub async fn get_seller_balance(&self, shop_id: &str) -> Result<SellerBalance> {
        if shop_id.trim().is_empty() {
            return Err(PaymentError::Validation("shop_id is required".to_string()));
        }
        ledger::get_seller_balance(&self.pool, shop_id).await
    }

    /// Queries effective payment fee configurations at `at_time` (defaults to now), optionally
    /// including full append-only history & scheduled future entries (UC-A09).
    pub async fn get_fee_config(&self, filter: GetFeeConfigFilter) -> Result<GetFeeConfigResult> {
        let at_time = filter.at_time.unwrap_or_else(Utc::now);
        let method_str: Option<&str> = filter.method.map(PaymentMethod::as_str);

        let active_configs = if let Some(method) = method_str {
            sqlx::query_as::<_, PaymentFeeConfigRecord>(FEE_CONFIG_ACTIVE_BY_METHOD_SQL)
                .bind(method)
                .bind(at_time)
                .fetch_all(&self.pool)
                .await?
        } else {
            sqlx::query_as::<_, PaymentFeeConfigRecord>(FEE_CONFIG_ACTIVE_ALL_SQL)
                .bind(at_time)
                .fetch_all(&self.pool)
                .await?
        };

        let history = if filter.include_history {
            if let Some(method) = method_str {
                sqlx::query_as::<_, PaymentFeeConfigRecord>(FEE_CONFIG_HISTORY_BY_METHOD_SQL)
                    .bind(method)
                    .fetch_all(&self.pool)
                    .await?
            } else {
                sqlx::query_as::<_, PaymentFeeConfigRecord>(FEE_CONFIG_HISTORY_ALL_SQL)
                    .fetch_all(&self.pool)
                    .await?
            }
        } else {
            Vec::new()
        };

        Ok(GetFeeConfigResult {
            active_configs,
            history,
        })
    }

    /// Appends a new immutable payment fee configuration entry (UC-A09).
    /// `effective_from` defaults to now when omitted; past timestamps and bps outside 0..=2000 are rejected.
    pub async fn set_fee_config(&self, input: SetFeeConfigInput) -> Result<PaymentFeeConfigRecord> {
        let now = Utc::now();
        let (effective_from, note) =
            validate_set_fee_config(input.fee_bps, input.effective_from, &input.note, now)?;
        let created_by = input.created_by.trim();

        let rec = sqlx::query_as::<_, PaymentFeeConfigRecord>(
            r#"
            INSERT INTO payment_fee_configs (payment_method, fee_bps, effective_from, created_by, note)
            VALUES ($1, $2, $3, $4, $5)
            RETURNING id, seq, payment_method, fee_bps, effective_from, created_by, note, created_at
            "#,
        )
        .bind(input.method.as_str())
        .bind(input.fee_bps)
        .bind(effective_from)
        .bind(created_by)
        .bind(&note)
        .fetch_one(&self.pool)
        .await?;

        info!(
            fee_config_id = %rec.id,
            payment_method = %rec.payment_method,
            fee_bps = rec.fee_bps,
            effective_from = %rec.effective_from,
            created_by = %rec.created_by,
            "payment fee config scheduled"
        );

        Ok(rec)
    }

    /// Lists paginated double-entry ledger entries on `seller_pending:<shop>` and
    /// `seller_available:<shop>` accounts with Vietnamese descriptions (UC-S17).
    pub async fn list_seller_ledger(
        &self,
        filter: ListSellerLedgerFilter,
    ) -> Result<ListSellerLedgerResult> {
        let page = filter.page.max(1);
        let page_size = if filter.page_size <= 0 {
            20
        } else {
            filter.page_size.min(100)
        };
        let offset = i64::from(page - 1) * i64::from(page_size);

        let ref_type_filter = filter
            .reference_type
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty());

        let shop_filter: Option<&str> = match filter.shop_id.as_deref() {
            Some(raw) => {
                let sid = raw.trim();
                if sid.is_empty() {
                    return Err(PaymentError::Validation("shop_id is required".to_string()));
                }
                Some(sid)
            }
            None => None,
        };
        let acct_mode = match filter.account_filter {
            None => "all",
            Some(SellerLedgerAccountFilter::Pending) => "pending",
            Some(SellerLedgerAccountFilter::Available) => "available",
        };

        let total: i64 = sqlx::query_scalar(
            r#"
            SELECT COUNT(*)::BIGINT
            FROM ledger_accounts a
            JOIN ledger_entries e ON e.account_id = a.id
            JOIN ledger_transactions lt ON lt.id = e.transaction_id
            WHERE a.shop_id IS NOT NULL
              AND ($1::TEXT IS NULL OR a.shop_id = $1)
              AND (
                  ($2 = 'all' AND (a.id = 'seller_pending:' || a.shop_id OR a.id = 'seller_available:' || a.shop_id OR a.id = 'seller_fee_receivable:' || a.shop_id))
                  OR ($2 = 'pending' AND a.id = 'seller_pending:' || a.shop_id)
                  OR ($2 = 'available' AND a.id = 'seller_available:' || a.shop_id)
              )
              AND ($3::TEXT IS NULL OR lt.reference_type = $3)
            "#,
        )
        .bind(shop_filter)
        .bind(acct_mode)
        .bind(ref_type_filter)
        .fetch_one(&self.pool)
        .await?;

        let rows = sqlx::query(
            r#"
            WITH page_entries AS (
                SELECT
                    e.id,
                    e.transaction_id,
                    e.account_id,
                    a.shop_id,
                    lt.reference_type,
                    lt.reference_id,
                    e.debit_vnd,
                    e.credit_vnd,
                    e.created_at
                FROM ledger_accounts a
                JOIN ledger_entries e ON e.account_id = a.id
                JOIN ledger_transactions lt ON lt.id = e.transaction_id
                WHERE a.shop_id IS NOT NULL
                  AND ($1::TEXT IS NULL OR a.shop_id = $1)
                  AND (
                      ($2 = 'all' AND (a.id = 'seller_pending:' || a.shop_id OR a.id = 'seller_available:' || a.shop_id OR a.id = 'seller_fee_receivable:' || a.shop_id))
                      OR ($2 = 'pending' AND a.id = 'seller_pending:' || a.shop_id)
                      OR ($2 = 'available' AND a.id = 'seller_available:' || a.shop_id)
                  )
                  AND ($3::TEXT IS NULL OR lt.reference_type = $3)
                ORDER BY e.created_at DESC, e.id DESC
                LIMIT $4 OFFSET $5
            )
            SELECT
                pe.id,
                pe.transaction_id,
                pe.account_id,
                pe.reference_type,
                pe.reference_id,
                pe.debit_vnd,
                pe.credit_vnd,
                pe.created_at,
                COALESCE((
                    SELECT SUM(fe.credit_vnd)::BIGINT
                    FROM ledger_entries fe
                    WHERE fe.transaction_id = pe.transaction_id
                      AND fe.account_id = 'platform_fee_revenue'
                ), 0)::BIGINT AS platform_fee_vnd,
                CASE
                    WHEN pe.reference_type = 'escrow_settle' THEN COALESCE((
                        SELECT psa.shop_discount_vnd
                        FROM payment_shop_allocations psa
                        WHERE psa.order_id = pe.reference_id
                          AND psa.shop_id = pe.shop_id
                          AND psa.escrow_status IN ('pending_release', 'released', 'refunded')
                        ORDER BY psa.settled_at DESC NULLS LAST, psa.created_at DESC
                        LIMIT 1
                    ), 0)::BIGINT
                    ELSE 0::BIGINT
                END AS shop_discount_vnd,
                COALESCE(
                    CASE
                        WHEN pe.reference_type IN ('escrow_settle', 'escrow_release', 'direct_settle') THEN (
                            SELECT NULLIF(BTRIM(psa.order_code), '')
                            FROM payment_shop_allocations psa
                            WHERE psa.order_id = pe.reference_id
                              AND psa.order_code IS NOT NULL
                              AND BTRIM(psa.order_code) <> ''
                            ORDER BY psa.created_at DESC
                            LIMIT 1
                        )
                        WHEN pe.reference_type IN ('refund', 'direct_refund') THEN (
                            SELECT NULLIF(BTRIM(psa.order_code), '')
                            FROM refunds r
                            JOIN payment_shop_allocations psa ON psa.order_id = r.order_id
                            WHERE r.id::TEXT = pe.reference_id
                              AND psa.order_code IS NOT NULL
                              AND BTRIM(psa.order_code) <> ''
                            ORDER BY psa.created_at DESC
                            LIMIT 1
                        )
                        ELSE NULL
                    END,
                    ''
                ) AS order_code
            FROM page_entries pe
            ORDER BY pe.created_at DESC, pe.id DESC
            "#,
        )
        .bind(shop_filter)
        .bind(acct_mode)
        .bind(ref_type_filter)
        .bind(i64::from(page_size))
        .bind(offset)
        .fetch_all(&self.pool)
        .await?;

        let mut entries = Vec::with_capacity(rows.len());
        for row in rows {
            let id: Uuid = row.try_get("id")?;
            let transaction_id: Uuid = row.try_get("transaction_id")?;
            let account_code: String = row.try_get("account_id")?;
            let reference_type: String = row.try_get("reference_type")?;
            let reference_id: String = row.try_get("reference_id")?;
            let debit_vnd: i64 = row.try_get("debit_vnd")?;
            let credit_vnd: i64 = row.try_get("credit_vnd")?;
            let created_at: DateTime<Utc> = row.try_get("created_at")?;
            let platform_fee_vnd: i64 = row.try_get("platform_fee_vnd")?;
            let shop_discount_vnd: i64 = row.try_get("shop_discount_vnd")?;
            let order_code: String = row.try_get("order_code")?;
            let order_code_opt = (!order_code.trim().is_empty()).then_some(order_code.as_str());
            let description = format_seller_ledger_description_with_order_code(
                &reference_type,
                &reference_id,
                order_code_opt,
                &account_code,
                platform_fee_vnd,
                shop_discount_vnd,
            );
            entries.push(SellerLedgerEntryRecord {
                id,
                transaction_id,
                account_code,
                reference_type,
                reference_id,
                description,
                debit_vnd,
                credit_vnd,
                delta_vnd: credit_vnd - debit_vnd,
                created_at,
            });
        }

        Ok(ListSellerLedgerResult { entries, total })
    }

    pub async fn list_reconciliation_queue(
        &self,
        status_filter: Option<&str>,
        page: i32,
        page_size: i32,
    ) -> Result<ListReconciliationQueueResult> {
        let normalized_status = match status_filter.map(str::trim).filter(|s| !s.is_empty()) {
            None => None,
            Some(raw) => {
                let lower = raw.to_ascii_lowercase();
                if !matches!(
                    lower.as_str(),
                    "pending" | "awaiting_topup" | "assigned" | "refunded" | "suspended"
                ) {
                    return Err(PaymentError::Validation(format!(
                        "invalid reconciliation queue status '{raw}'; expected pending|assigned|refunded|suspended"
                    )));
                }
                Some(lower)
            }
        };

        let page = page.max(1);
        let page_size = if page_size <= 0 {
            20
        } else {
            page_size.min(100)
        };
        let offset = i64::from(page - 1) * i64::from(page_size);

        let total: i64 = sqlx::query_scalar(
            r#"
            SELECT COUNT(*)::BIGINT
            FROM reconciliation_queue
            WHERE ($1::TEXT IS NULL OR resolution_status = $1)
            "#,
        )
        .bind(normalized_status.as_deref())
        .fetch_one(&self.pool)
        .await?;

        let items = sqlx::query_as::<_, ReconciliationQueueItem>(
            r#"
            SELECT *
            FROM reconciliation_queue
            WHERE ($1::TEXT IS NULL OR resolution_status = $1)
            ORDER BY created_at DESC, id DESC
            LIMIT $2 OFFSET $3
            "#,
        )
        .bind(normalized_status.as_deref())
        .bind(i64::from(page_size))
        .bind(offset)
        .fetch_all(&self.pool)
        .await?;

        Ok(ListReconciliationQueueResult { items, total })
    }

    /// Resolves a mismatched transaction in `reconciliation_queue` (PAY-B9 / UC-A14):
    /// - `ASSIGN`: validates payment group (same rules/lock order as webhook), rejects underpayment
    ///   or cancelled/already-paid group with 409, confirms exact amount, or confirms + creates a
    ///   pending excess refund (`Debit gateway_clearing / Credit refund_payable`) on overpayment.
    /// - `REFUND`:
    ///   - With target `payment_id` (explicit or `expected_payment_id`): posts
    ///     `Debit gateway_clearing / Credit refund_payable` and creates a `pending` refund.
    ///   - Without any linked payment (unmatched transfer never posted to the double-entry ledger):
    ///     requires a non-empty `note` (manual transfer reference), marks the item `refunded`
    ///     without creating a `refunds` row or ledger posting, and writes one
    ///     `payment.reconciliation.resolved` outbox event in the same transaction.
    /// - `SUSPEND`: marks item `suspended` with required note; may be resolved again later.
    ///
    /// Idempotent by `idempotency_key`; finalized (`assigned`/`refunded`) items reject new attempts with 409.
    pub async fn resolve_reconciliation_item(
        &self,
        input: ResolveReconciliationInput,
    ) -> Result<ResolveReconciliationOutput> {
        let mut out = self.resolve_reconciliation_item_inner(input).await?;
        if let Some(ref mut refund) = out.refund {
            self.hydrate_refund_order_code(refund).await?;
        }
        Ok(out)
    }

    async fn resolve_reconciliation_item_inner(
        &self,
        input: ResolveReconciliationInput,
    ) -> Result<ResolveReconciliationOutput> {
        let idempotency_key = input.idempotency_key.trim();
        let note = input.note.trim();

        if idempotency_key.is_empty() {
            return Err(PaymentError::Validation(
                "idempotency_key is required to resolve reconciliation item".to_string(),
            ));
        }
        if input.action == ReconciliationActionKind::Suspend && note.is_empty() {
            return Err(PaymentError::Validation(
                "note is required when suspending a reconciliation item".to_string(),
            ));
        }

        let mut tx = self.pool.begin().await?;

        // Read-only idempotency lookup BEFORE acquiring advisory/row locks so already-committed
        // replays return immediately without blocking or creating lock-order inversions.
        if let Some(existing) = sqlx::query_as::<_, ReconciliationQueueItem>(
            "SELECT * FROM reconciliation_queue WHERE resolution_idempotency_key = $1",
        )
        .bind(idempotency_key)
        .fetch_optional(&mut *tx)
        .await?
        {
            validate_resolve_reconciliation_idempotency_match(
                &existing,
                input.item_id,
                input.action,
                input.payment_id,
            )?;
            let refund = match existing.resolution_refund_id {
                Some(rid) => {
                    sqlx::query_as::<_, RefundRecord>("SELECT * FROM refunds WHERE id = $1")
                        .bind(rid)
                        .fetch_optional(&mut *tx)
                        .await?
                }
                None => None,
            };
            let topup_payment = match existing.topup_payment_id {
                Some(tid) => {
                    sqlx::query_as::<_, PaymentRecord>("SELECT * FROM payments WHERE id = $1")
                        .bind(tid)
                        .fetch_optional(&mut *tx)
                        .await?
                }
                None => None,
            };
            tx.commit().await?;
            return Ok(ResolveReconciliationOutput {
                item: existing,
                refund,
                topup_payment,
                already_resolved: true,
            });
        }

        // UC-A14: For REQUEST_TOPUP, pre-validate read-only and create the VietQR top-up QR intent
        // strictly OUTSIDE the DB transaction so external provider HTTP calls never hold PG locks.
        struct PreparedTopupIntent {
            payment_id: Uuid,
            order_ref: String,
            shortfall_vnd: i64,
            expires_at: DateTime<Utc>,
            provider: String,
            provider_order_code: String,
            qr_code: String,
            qr_url: String,
        }
        let prepared_topup: Option<PreparedTopupIntent> = if input.action
            == ReconciliationActionKind::RequestTopup
        {
            let peek_item = sqlx::query_as::<_, ReconciliationQueueItem>(
                "SELECT * FROM reconciliation_queue WHERE id = $1",
            )
            .bind(input.item_id)
            .fetch_optional(&mut *tx)
            .await?
            .ok_or_else(|| {
                PaymentError::NotFound("reconciliation queue item not found".to_string())
            })?;

            if !matches!(
                peek_item.resolution_status.as_str(),
                "pending" | "suspended"
            ) {
                return Err(PaymentError::ReconciliationTopupNotApplicable(format!(
                    "reconciliation item {} is in status '{}' and cannot request top-up",
                    peek_item.id, peek_item.resolution_status
                )));
            }
            if peek_item.source_type == "cod_file" {
                return Err(PaymentError::ReconciliationTopupNotApplicable(
                    "COD file reconciliation items cannot request VietQR top-up".to_string(),
                ));
            }

            let target_payment_id = input
                .payment_id
                .or(peek_item.expected_payment_id)
                .ok_or_else(|| {
                    PaymentError::Validation("payment_id is required for REQUEST_TOPUP".to_string())
                })?;

            let peek_payment =
                sqlx::query_as::<_, PaymentRecord>("SELECT * FROM payments WHERE id = $1")
                    .bind(target_payment_id)
                    .fetch_optional(&mut *tx)
                    .await?
                    .ok_or_else(|| {
                        PaymentError::NotFound("target payment not found".to_string())
                    })?;

            if is_reconciliation_topup_payment(&peek_payment)
                || is_address_surcharge_idempotency_key(peek_payment.idempotency_key.as_deref())
            {
                return Err(PaymentError::ReconciliationTopupNotApplicable(
                    "cannot request top-up against a synthetic surcharge or top-up payment"
                        .to_string(),
                ));
            }
            if !peek_payment.method.trim().eq_ignore_ascii_case("VIETQR")
                || !reconciliation_provider_matches_method(
                    &peek_item.provider,
                    &peek_payment.method,
                )
            {
                return Err(PaymentError::ReconciliationTopupNotApplicable(format!(
                    "cannot request VietQR top-up for provider '{}' against payment {} with method '{}' (only VIETQR payments support REQUEST_TOPUP; use REFUND for underpaid non-VIETQR transfers)",
                    peek_item.provider, peek_payment.id, peek_payment.method
                )));
            }
            if peek_payment.status != "pending" {
                return Err(PaymentError::ReconciliationTopupNotApplicable(format!(
                    "target payment {} is in status '{}' (expected 'pending')",
                    peek_payment.id, peek_payment.status
                )));
            }
            let shortfall_vnd = compute_reconciliation_topup_shortfall(
                peek_payment.amount_vnd,
                peek_item.actual_amount_vnd,
            )?;
            let vietqr_expiry_minutes: Option<i32> = sqlx::query_scalar(
                "SELECT expiry_minutes FROM payment_method_configs WHERE method = 'VIETQR'",
            )
            .fetch_optional(&mut *tx)
            .await?;
            tx.commit().await?;

            let now = Utc::now();
            let topup_expires_at = match vietqr_expiry_minutes {
                Some(mins) if mins > 0 => now + Duration::minutes(i64::from(mins)),
                _ => now + Duration::seconds(self.config.vietqr_expiry_secs),
            };
            let topup_payment_id = Uuid::new_v4();
            let topup_order_ref = reconciliation_topup_order_ref(peek_item.id);
            let effective_vietqr = self.effective_vietqr().await?;
            let intent = effective_vietqr
                .create_qr_intent(
                    topup_payment_id,
                    &topup_order_ref,
                    shortfall_vnd,
                    topup_expires_at,
                )
                .await?;

            tx = self.pool.begin().await?;
            Some(PreparedTopupIntent {
                payment_id: topup_payment_id,
                order_ref: topup_order_ref,
                shortfall_vnd,
                expires_at: topup_expires_at,
                provider: intent.provider,
                provider_order_code: intent.provider_order_code,
                qr_code: intent.qr_code,
                qr_url: intent.qr_url,
            })
        } else {
            None
        };

        // Locate provider_tx_id read-only first, then acquire the transaction-scoped advisory
        // lock per provider_tx_id BEFORE locking reconciliation_queue or payments rows (P0-1).
        let target_provider_tx_id: String =
            sqlx::query_scalar("SELECT provider_tx_id FROM reconciliation_queue WHERE id = $1")
                .bind(input.item_id)
                .fetch_optional(&mut *tx)
                .await?
                .ok_or_else(|| {
                    PaymentError::NotFound("reconciliation queue item not found".to_string())
                })?;

        lock_provider_tx_xact(&mut tx, &target_provider_tx_id).await?;

        let locked_siblings = sqlx::query_as::<_, ReconciliationQueueItem>(
            r#"
            SELECT * FROM reconciliation_queue
            WHERE provider_tx_id = $1
            ORDER BY id ASC
            FOR UPDATE
            "#,
        )
        .bind(&target_provider_tx_id)
        .fetch_all(&mut *tx)
        .await?;

        let item = locked_siblings
            .iter()
            .find(|row| row.id == input.item_id)
            .cloned()
            .ok_or_else(|| {
                PaymentError::NotFound("reconciliation queue item not found".to_string())
            })?;

        // Handles concurrent identical retry that raced past the initial idempotency lookup
        // before the winning transaction committed.
        if item.resolution_idempotency_key.as_deref() == Some(idempotency_key) {
            validate_resolve_reconciliation_idempotency_match(
                &item,
                input.item_id,
                input.action,
                input.payment_id,
            )?;
            let refund = match item.resolution_refund_id {
                Some(rid) => {
                    sqlx::query_as::<_, RefundRecord>("SELECT * FROM refunds WHERE id = $1")
                        .bind(rid)
                        .fetch_optional(&mut *tx)
                        .await?
                }
                None => None,
            };
            let topup_payment = match item.topup_payment_id {
                Some(tid) => {
                    sqlx::query_as::<_, PaymentRecord>("SELECT * FROM payments WHERE id = $1")
                        .bind(tid)
                        .fetch_optional(&mut *tx)
                        .await?
                }
                None => None,
            };
            tx.commit().await?;
            return Ok(ResolveReconciliationOutput {
                item,
                refund,
                topup_payment,
                already_resolved: true,
            });
        }

        if !matches!(item.resolution_status.as_str(), "pending" | "suspended") {
            if input.action == ReconciliationActionKind::RequestTopup {
                return Err(PaymentError::ReconciliationTopupNotApplicable(format!(
                    "reconciliation item {} is in status '{}' and cannot request top-up",
                    item.id, item.resolution_status
                )));
            }
            return Err(PaymentError::Conflict(format!(
                "reconciliation item {} is already finalized with status '{}'",
                item.id, item.resolution_status
            )));
        }

        let acct = check_provider_tx_accounting_tx(&mut tx, &item.provider_tx_id).await?;
        validate_reconciliation_provider_tx_accountable(&item.provider_tx_id, acct)?;

        match input.action {
            ReconciliationActionKind::Assign | ReconciliationActionKind::Refund
                if item.source_type == "cod_file" =>
            {
                Err(PaymentError::Conflict(
                    "COD file reconciliation items cannot be resolved via VietQR ASSIGN/REFUND; re-import carrier file after fixing or use SUSPEND".to_string(),
                ))
            }
            ReconciliationActionKind::RequestTopup if item.source_type == "cod_file" => {
                Err(PaymentError::ReconciliationTopupNotApplicable(
                    "COD file reconciliation items cannot request VietQR top-up".to_string(),
                ))
            }
            ReconciliationActionKind::Suspend => {
                // P1-5: Validate optional payment_id against payments before writing FK column.
                if let Some(pid) = input.payment_id {
                    let exists: bool =
                        sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM payments WHERE id = $1)")
                            .bind(pid)
                            .fetch_one(&mut *tx)
                            .await?;
                    if !exists {
                        return Err(PaymentError::NotFound(
                            "target payment not found".to_string(),
                        ));
                    }
                }

                let updated = sqlx::query_as::<_, ReconciliationQueueItem>(
                    r#"
                    UPDATE reconciliation_queue
                    SET resolution_status = 'suspended',
                        notes = $1,
                        resolution_idempotency_key = $2,
                        resolution_action = $3,
                        resolution_payment_id = $4
                    WHERE id = $5
                    RETURNING *
                    "#,
                )
                .bind(note)
                .bind(idempotency_key)
                .bind(input.action.as_str())
                .bind(input.payment_id)
                .bind(item.id)
                .fetch_one(&mut *tx)
                .await
                .map_err(map_recon_idempotency_conflict)?;

                tx.commit().await?;
                info!(
                    trace_id = %input.trace_id,
                    item_id = %updated.id,
                    "reconciliation queue item suspended"
                );
                Ok(ResolveReconciliationOutput {
                    item: updated,
                    refund: None,
                    topup_payment: None,
                    already_resolved: false,
                })
            }

            ReconciliationActionKind::RequestTopup => {
                let prepared = prepared_topup.ok_or_else(|| {
                    PaymentError::Internal(
                        "missing prepared VietQR intent for REQUEST_TOPUP".to_string(),
                    )
                })?;
                let target_payment_id =
                    input
                        .payment_id
                        .or(item.expected_payment_id)
                        .ok_or_else(|| {
                            PaymentError::Validation(
                                "payment_id is required for REQUEST_TOPUP".to_string(),
                            )
                        })?;

                let found =
                    sqlx::query_as::<_, PaymentRecord>("SELECT * FROM payments WHERE id = $1")
                        .bind(target_payment_id)
                        .fetch_optional(&mut *tx)
                        .await?
                        .ok_or_else(|| {
                            PaymentError::NotFound("target payment not found".to_string())
                        })?;

                let group =
                    lock_payment_group_tx(&mut tx, &found.order_id, &found.order_group_id).await?;
                let locked = group
                    .iter()
                    .find(|p| p.id == found.id)
                    .cloned()
                    .unwrap_or(found);

                if is_reconciliation_topup_payment(&locked)
                    || is_address_surcharge_idempotency_key(locked.idempotency_key.as_deref())
                {
                    return Err(PaymentError::ReconciliationTopupNotApplicable(
                        "cannot request top-up against a synthetic surcharge or top-up payment"
                            .to_string(),
                    ));
                }
                if !locked.method.trim().eq_ignore_ascii_case("VIETQR")
                    || !reconciliation_provider_matches_method(&item.provider, &locked.method)
                {
                    return Err(PaymentError::ReconciliationTopupNotApplicable(format!(
                        "cannot request VietQR top-up for '{}' transfer against payment {} with method '{}' (only VIETQR payments support REQUEST_TOPUP; use REFUND for underpaid non-VIETQR transfers)",
                        item.provider, locked.id, locked.method
                    )));
                }

                let order_already_succeeded = has_conflicting_succeeded_payment(&group, &locked);
                let group_has_terminal_unpaid = group.iter().any(|p| {
                    p.id != locked.id
                        && !is_address_surcharge_idempotency_key(p.idempotency_key.as_deref())
                        && matches!(p.status.as_str(), "cancelled" | "expired" | "failed")
                });
                let has_cancelled_alloc = has_cancelled_allocation_tx(&mut tx, locked.id).await?;
                if locked.status != "pending"
                    || order_already_succeeded
                    || group_has_terminal_unpaid
                    || has_cancelled_alloc
                {
                    return Err(PaymentError::ReconciliationTopupNotApplicable(format!(
                        "target payment {} is not awaiting payment (status='{}', group_cancelled={}, already_succeeded={})",
                        locked.id,
                        locked.status,
                        group_has_terminal_unpaid || has_cancelled_alloc,
                        order_already_succeeded
                    )));
                }

                let shortfall_vnd =
                    compute_reconciliation_topup_shortfall(locked.amount_vnd, item.actual_amount_vnd)?;
                if shortfall_vnd != prepared.shortfall_vnd {
                    return Err(PaymentError::ReconciliationTopupNotApplicable(
                        "target payment amount changed concurrently; retry REQUEST_TOPUP".to_string(),
                    ));
                }

                let other_awaiting_topup: bool = sqlx::query_scalar(
                    r#"
                    SELECT EXISTS(
                        SELECT 1
                        FROM reconciliation_queue
                        WHERE expected_payment_id = $1
                          AND resolution_status = 'awaiting_topup'
                          AND id <> $2
                    )
                    "#,
                )
                .bind(locked.id)
                .bind(item.id)
                .fetch_one(&mut *tx)
                .await?;
                if other_awaiting_topup {
                    return Err(PaymentError::ReconciliationTopupNotApplicable(format!(
                        "target payment {} already has another reconciliation item awaiting top-up",
                        locked.id
                    )));
                }

                let next_attempt = item.topup_attempt.saturating_add(1).max(1);
                let topup_idem_key = reconciliation_topup_idempotency_key(item.id, next_attempt);
                let topup_payment = sqlx::query_as::<_, PaymentRecord>(
                    r#"
                    INSERT INTO payments (
                        id, order_group_id, order_id, user_id, method, provider,
                        amount_vnd, status, provider_order_code, qr_code, qr_url, pay_url,
                        idempotency_key, expires_at, trace_id, sales_channel, storefront_shop_id
                    )
                    VALUES ($1, $2, $3, $4, 'VIETQR', $5, $6, 'pending', $7, $8, $9, NULL, $10, $11, $12, $13, $14)
                    RETURNING *
                    "#,
                )
                .bind(prepared.payment_id)
                .bind(&prepared.order_ref)
                .bind(&prepared.order_ref)
                .bind(&locked.user_id)
                .bind(&prepared.provider)
                .bind(shortfall_vnd)
                .bind(&prepared.provider_order_code)
                .bind(&prepared.qr_code)
                .bind(&prepared.qr_url)
                .bind(&topup_idem_key)
                .bind(prepared.expires_at)
                .bind(&input.trace_id)
                .bind(&locked.sales_channel)
                .bind(&locked.storefront_shop_id)
                .fetch_one(&mut *tx)
                .await?;

                let updated_item = sqlx::query_as::<_, ReconciliationQueueItem>(
                    r#"
                    UPDATE reconciliation_queue
                    SET resolution_status = 'awaiting_topup',
                        expected_payment_id = $1,
                        expected_amount_vnd = $2,
                        shortfall_vnd = $3,
                        topup_payment_id = $4,
                        topup_attempt = $5,
                        topup_requested_by = $6,
                        topup_requested_note = $7,
                        notes = COALESCE(NULLIF($7, ''), notes),
                        resolution_idempotency_key = $8,
                        resolution_action = $9,
                        resolution_payment_id = $10,
                        resolved_at = NULL
                    WHERE id = $11
                    RETURNING *
                    "#,
                )
                .bind(locked.id)
                .bind(locked.amount_vnd)
                .bind(shortfall_vnd)
                .bind(topup_payment.id)
                .bind(next_attempt)
                .bind(&input.resolved_by)
                .bind(note)
                .bind(idempotency_key)
                .bind(input.action.as_str())
                .bind(input.payment_id)
                .bind(item.id)
                .fetch_one(&mut *tx)
                .await
                .map_err(map_recon_idempotency_conflict)?;

                let resolved_note = if note.is_empty() {
                    updated_item.notes.as_deref().unwrap_or("")
                } else {
                    note
                };
                let event_id = emit_reconciliation_resolved_outbox_tx(
                    &mut tx,
                    &updated_item,
                    input.action,
                    resolved_note,
                    &input.resolved_by,
                    &input.trace_id,
                )
                .await?;

                tx.commit().await?;
                info!(
                    trace_id = %input.trace_id,
                    item_id = %updated_item.id,
                    original_payment_id = %locked.id,
                    topup_payment_id = %topup_payment.id,
                    shortfall_vnd = shortfall_vnd,
                    event_id = %event_id,
                    "reconciliation queue item moved to awaiting_topup with VietQR top-up payment"
                );
                Ok(ResolveReconciliationOutput {
                    item: updated_item,
                    refund: None,
                    topup_payment: Some(topup_payment),
                    already_resolved: false,
                })
            }

            ReconciliationActionKind::Assign => {
                let target_payment_id =
                    input
                        .payment_id
                        .or(item.expected_payment_id)
                        .ok_or_else(|| {
                            PaymentError::Validation(
                                "payment_id is required for ASSIGN".to_string(),
                            )
                        })?;

                let found =
                    sqlx::query_as::<_, PaymentRecord>("SELECT * FROM payments WHERE id = $1")
                        .bind(target_payment_id)
                        .fetch_optional(&mut *tx)
                        .await?
                        .ok_or_else(|| {
                            PaymentError::NotFound("target payment not found".to_string())
                        })?;

                // Lock entire checkout group in ascending id order (identical to webhook confirmation path).
                let group =
                    lock_payment_group_tx(&mut tx, &found.order_id, &found.order_group_id).await?;
                let locked = group
                    .iter()
                    .find(|p| p.id == found.id)
                    .cloned()
                    .unwrap_or(found);

                if !is_online_method(&locked.method) {
                    return Err(PaymentError::Conflict(
                        "can only assign mismatched transfer to an online payment (VIETQR or ZALOPAY)".to_string(),
                    ));
                }
                // F2 / p4 Item H: Ensure reconciliation item's provider matches target payment's method.
                if !reconciliation_provider_matches_method(&item.provider, &locked.method) {
                    return Err(PaymentError::Conflict(format!(
                        "cannot assign '{}' transfer to payment {} with method '{}'",
                        item.provider, locked.id, locked.method
                    )));
                }
                let order_already_succeeded = has_conflicting_succeeded_payment(&group, &locked);
                let group_has_terminal_unpaid = group.iter().any(|p| {
                    p.id != locked.id
                        && !is_address_surcharge_idempotency_key(p.idempotency_key.as_deref())
                        && matches!(p.status.as_str(), "cancelled" | "expired" | "failed")
                });
                let has_cancelled_alloc = has_cancelled_allocation_tx(&mut tx, locked.id).await?;

                if locked.status != "pending"
                    || order_already_succeeded
                    || group_has_terminal_unpaid
                    || has_cancelled_alloc
                {
                    return Err(PaymentError::Conflict(format!(
                        "cannot assign transfer to payment {} (status='{}', group_cancelled={}, already_succeeded={})",
                        locked.id,
                        locked.status,
                        group_has_terminal_unpaid || has_cancelled_alloc,
                        order_already_succeeded
                    )));
                }

                let split =
                    compute_reconciliation_assign_split(locked.amount_vnd, item.actual_amount_vnd)?;

                // P1-3: Preserve actual transfer timestamp (item.occurred_at -> webhook_events -> item.created_at)
                // so assigning a prior-day transfer on the next day does not trigger false missing_provider.
                let transfer_paid_at = match item.occurred_at {
                    Some(ts) => Some(ts),
                    None => sqlx::query(
                        r#"
                        SELECT raw_payload, received_at
                        FROM webhook_events
                        WHERE ($1::UUID IS NOT NULL AND id = $1)
                           OR provider_tx_id = $2
                        ORDER BY CASE WHEN id = $1 THEN 0 ELSE 1 END
                        LIMIT 1
                        "#,
                    )
                    .bind(item.webhook_event_id)
                    .bind(&item.provider_tx_id)
                    .fetch_optional(&mut *tx)
                    .await?
                    .map(|row| {
                        let raw_payload: serde_json::Value =
                            row.try_get("raw_payload").unwrap_or_default();
                        let received_at: DateTime<Utc> =
                            row.try_get("received_at").unwrap_or(item.created_at);
                        extract_occurred_at_from_json(&raw_payload).unwrap_or(received_at)
                    })
                    .or(Some(item.created_at)),
                };

                let (confirmed, confirmed_original) = match confirm_online_or_topup_payment_tx(
                    &mut tx,
                    &locked,
                    &item.provider_tx_id,
                    transfer_paid_at,
                    item.webhook_event_id,
                    &item.source_type,
                    None,
                    &input.trace_id,
                    &self.metrics,
                )
                .await?
                {
                    OnlineConfirmOutcome::Confirmed {
                        payment,
                        original_payment,
                    } => (payment, original_payment),
                    OnlineConfirmOutcome::TopupRejected { .. } => {
                        return Err(PaymentError::Conflict(format!(
                            "cannot assign transfer to top-up payment {}: original order payment is no longer pending",
                            locked.id
                        )));
                    }
                };

                let excess_refund = match split {
                    AssignAmountSplit::Exact { .. } => None,
                    AssignAmountSplit::Overpaid { excess_vnd, .. } => {
                        let rf_key = reconciliation_overpay_key(&item.provider_tx_id);
                        let rf_reason = if note.is_empty() {
                            "reconciliation_overpayment".to_string()
                        } else {
                            format!("reconciliation_overpayment: {note}")
                        };
                        let channel = ChannelAttribution::from_db(
                            &locked.sales_channel,
                            &locked.storefront_shop_id,
                        );
                        let draft = build_reconciliation_refund_tx(
                            &rf_key,
                            &item.provider_tx_id,
                            excess_vnd,
                            &format!(
                                "Overpayment excess {excess_vnd} VND for provider_tx_id {}",
                                item.provider_tx_id
                            ),
                            channel,
                        );
                        if ledger::post_transaction(&mut tx, &draft).await?.is_some() {
                            self.metrics.record_ledger_tx("reconciliation_refund");
                        }

                        let rf = sqlx::query_as::<_, RefundRecord>(
                            r#"
                            INSERT INTO refunds (
                                payment_id, order_id, amount_vnd, reason, status, idempotency_key,
                                is_late_payment, affects_escrow
                            )
                            VALUES ($1, $2, $3, $4, 'pending', $5, FALSE, FALSE)
                            ON CONFLICT (idempotency_key) DO UPDATE SET updated_at = NOW()
                            RETURNING *
                            "#,
                        )
                        .bind(locked.id)
                        .bind(&locked.order_id)
                        .bind(excess_vnd)
                        .bind(&rf_reason)
                        .bind(&rf_key)
                        .fetch_one(&mut *tx)
                        .await?;
                        Some(rf)
                    }
                };

                let updated_item = sqlx::query_as::<_, ReconciliationQueueItem>(
                    r#"
                    UPDATE reconciliation_queue
                    SET resolution_status = 'assigned',
                        expected_payment_id = $1,
                        expected_amount_vnd = $2,
                        notes = COALESCE(NULLIF($3, ''), notes),
                        resolution_idempotency_key = $4,
                        resolution_refund_id = $5,
                        resolution_action = $6,
                        resolution_payment_id = $7,
                        resolved_at = NOW()
                    WHERE id = $8
                    RETURNING *
                    "#,
                )
                .bind(confirmed.id)
                .bind(confirmed.amount_vnd)
                .bind(note)
                .bind(idempotency_key)
                .bind(excess_refund.as_ref().map(|r| r.id))
                .bind(input.action.as_str())
                .bind(input.payment_id)
                .bind(item.id)
                .fetch_one(&mut *tx)
                .await
                .map_err(map_recon_idempotency_conflict)?;

                let resolved_note = if note.is_empty() {
                    updated_item.notes.as_deref().unwrap_or("")
                } else {
                    note
                };
                let event_id = emit_reconciliation_resolved_outbox_tx(
                    &mut tx,
                    &updated_item,
                    input.action,
                    resolved_note,
                    &input.resolved_by,
                    &input.trace_id,
                )
                .await?;

                tx.commit().await?;
                self.emit_sse(&confirmed);
                if let Some(ref orig) = confirmed_original {
                    self.emit_sse(orig);
                } else if !is_reconciliation_topup_payment(&confirmed) {
                    self.cancel_awaiting_topup_after_original_paid(confirmed.id, &input.trace_id)
                        .await;
                }
                info!(
                    trace_id = %input.trace_id,
                    item_id = %updated_item.id,
                    payment_id = %confirmed.id,
                    excess_refund_id = ?excess_refund.as_ref().map(|r| r.id),
                    event_id = %event_id,
                    "reconciliation queue item resolved via ASSIGN"
                );
                Ok(ResolveReconciliationOutput {
                    item: updated_item,
                    refund: excess_refund,
                    topup_payment: None,
                    already_resolved: false,
                })
            }

            ReconciliationActionKind::Refund => {
                let refund_plan =
                    plan_reconciliation_refund(input.payment_id, item.expected_payment_id, note)?;
                if item.actual_amount_vnd <= 0 {
                    return Err(PaymentError::Conflict(
                        "cannot refund reconciliation item with non-positive actual_amount_vnd"
                            .to_string(),
                    ));
                }

                match refund_plan {
                    ReconciliationRefundPlan::LinkedPayment(target_payment_id) => {
                        let target_payment = sqlx::query_as::<_, PaymentRecord>(
                            "SELECT * FROM payments WHERE id = $1",
                        )
                        .bind(target_payment_id)
                        .fetch_optional(&mut *tx)
                        .await?
                        .ok_or_else(|| {
                            PaymentError::NotFound("target payment not found".to_string())
                        })?;

                        let rf_key = reconciliation_refund_key(&item.provider_tx_id);
                        let rf_reason = if note.is_empty() {
                            "reconciliation_refund".to_string()
                        } else {
                            note.to_string()
                        };
                        let channel = ChannelAttribution::from_db(
                            &target_payment.sales_channel,
                            &target_payment.storefront_shop_id,
                        );
                        let draft = build_reconciliation_refund_tx(
                            &rf_key,
                            &item.provider_tx_id,
                            item.actual_amount_vnd,
                            &format!(
                                "Mismatched transfer {} booked to refund_payable via reconciliation item {}",
                                item.provider_tx_id, item.id
                            ),
                            channel,
                        );
                        if ledger::post_transaction(&mut tx, &draft).await?.is_some() {
                            self.metrics.record_ledger_tx("reconciliation_refund");
                        }

                        let refund = sqlx::query_as::<_, RefundRecord>(
                            r#"
                            INSERT INTO refunds (
                                payment_id, order_id, amount_vnd, reason, status, idempotency_key,
                                is_late_payment, affects_escrow
                            )
                            VALUES ($1, $2, $3, $4, 'pending', $5, FALSE, FALSE)
                            ON CONFLICT (idempotency_key) DO UPDATE SET updated_at = NOW()
                            RETURNING *
                            "#,
                        )
                        .bind(target_payment.id)
                        .bind(&target_payment.order_id)
                        .bind(item.actual_amount_vnd)
                        .bind(&rf_reason)
                        .bind(&rf_key)
                        .fetch_one(&mut *tx)
                        .await?;

                        let updated_item = sqlx::query_as::<_, ReconciliationQueueItem>(
                            r#"
                            UPDATE reconciliation_queue
                            SET resolution_status = 'refunded',
                                expected_payment_id = $1,
                                notes = COALESCE(NULLIF($2, ''), notes),
                                resolution_idempotency_key = $3,
                                resolution_refund_id = $4,
                                resolution_action = $5,
                                resolution_payment_id = $6,
                                resolved_at = NOW()
                            WHERE id = $7
                            RETURNING *
                            "#,
                        )
                        .bind(target_payment.id)
                        .bind(note)
                        .bind(idempotency_key)
                        .bind(refund.id)
                        .bind(input.action.as_str())
                        .bind(input.payment_id)
                        .bind(item.id)
                        .fetch_one(&mut *tx)
                        .await
                        .map_err(map_recon_idempotency_conflict)?;

                        let resolved_note = if note.is_empty() {
                            updated_item.notes.as_deref().unwrap_or("")
                        } else {
                            note
                        };
                        let event_id = emit_reconciliation_resolved_outbox_tx(
                            &mut tx,
                            &updated_item,
                            input.action,
                            resolved_note,
                            &input.resolved_by,
                            &input.trace_id,
                        )
                        .await?;

                        tx.commit().await?;
                        info!(
                            trace_id = %input.trace_id,
                            item_id = %updated_item.id,
                            payment_id = %target_payment.id,
                            refund_id = %refund.id,
                            event_id = %event_id,
                            amount_vnd = refund.amount_vnd,
                            "reconciliation queue item resolved via REFUND"
                        );
                        Ok(ResolveReconciliationOutput {
                            item: updated_item,
                            refund: Some(refund),
                            topup_payment: None,
                            already_resolved: false,
                        })
                    }

                    ReconciliationRefundPlan::MarkManualRefund {
                        note: manual_refund_note,
                    } => {
                        // UC-A14: Unmatched incoming transfer (no linked payment_id or
                        // expected_payment_id) was never posted to the double-entry ledger on
                        // webhook/reconciliation ingestion, so marking it as manually refunded
                        // creates neither a `refunds` row nor a ledger entry.
                        let updated_item = sqlx::query_as::<_, ReconciliationQueueItem>(
                            r#"
                            UPDATE reconciliation_queue
                            SET resolution_status = 'refunded',
                                notes = $1,
                                resolution_idempotency_key = $2,
                                resolution_refund_id = NULL,
                                resolution_action = $3,
                                resolution_payment_id = NULL,
                                resolved_at = NOW()
                            WHERE id = $4
                            RETURNING *
                            "#,
                        )
                        .bind(manual_refund_note)
                        .bind(idempotency_key)
                        .bind(input.action.as_str())
                        .bind(item.id)
                        .fetch_one(&mut *tx)
                        .await
                        .map_err(map_recon_idempotency_conflict)?;

                        let event_id = emit_reconciliation_resolved_outbox_tx(
                            &mut tx,
                            &updated_item,
                            input.action,
                            manual_refund_note,
                            &input.resolved_by,
                            &input.trace_id,
                        )
                        .await?;

                        tx.commit().await?;
                        info!(
                            trace_id = %input.trace_id,
                            item_id = %updated_item.id,
                            provider_tx_id = %updated_item.provider_tx_id,
                            event_id = %event_id,
                            amount_vnd = updated_item.actual_amount_vnd,
                            resolved_by = %input.resolved_by,
                            "unmatched reconciliation queue item marked manually refunded"
                        );
                        Ok(ResolveReconciliationOutput {
                            item: updated_item,
                            refund: None,
                            topup_payment: None,
                            already_resolved: false,
                        })
                    }
                }
            }
        }
    }

    fn zalopay_expiry_cooldown(&self) -> Duration {
        let min_cd = Duration::seconds(ZALOPAY_EXPIRY_QUERY_MIN_COOLDOWN_SECS);
        Duration::from_std(self.config.expiration_scan_interval)
            .unwrap_or(min_cd)
            .max(min_cd)
    }

    /// Background scanner for expired pending online payments (VietQR & ZaloPay, UC-PAY06 / F3).
    /// Queries provider outside any DB transaction and processes each candidate in its own
    /// short group-locked transaction (`ORDER BY id ASC FOR UPDATE`) so one conflict never
    /// rolls back the batch (review-B P1-4 / P1-5).
    ///
    /// Per UC-PAY06 / F3 / F-08 / F-10: for `ZALOPAY`, claims candidates via a short Phase-1
    /// `FOR UPDATE SKIP LOCKED` transaction filtered by `zalopay_expiry_cooldown()` (stamping
    /// `provider_last_checked_at = now` before releasing locks) so concurrent scanners and order
    /// watchdogs cannot burn through `ZALOPAY_EXPIRY_QUERY_MAX_ATTEMPTS`, then calls `/v2/query`:
    /// - `return_code == 1` with valid `zp_trans_id`/`amount` confirms instead of expiring;
    /// - `return_code == 1` with missing `zp_trans_id`/`amount` (`DeferIncompletePaid`) OR
    ///   network/timeout/circuit-open error defers expiry (keeps `pending`), increments
    ///   `provider_check_attempts`, and at `ZALOPAY_EXPIRY_QUERY_MAX_ATTEMPTS` escalates to
    ///   `reconciliation_queue` (`manual_review`) without auto-cancelling or auto-confirming;
    /// - `return_code == 2` expires and concludes `not_paid`;
    /// - `return_code == 3` (or other non-1/2) expires and schedules bounded 24h late-payment sweep.
    pub async fn scan_expired_payments(&self) -> Result<usize> {
        self.scan_expired_payments_at(Utc::now(), self.zalopay_expiry_cooldown())
            .await
    }

    /// Deterministic entrypoint for [`Self::scan_expired_payments`] with explicit clock and
    /// ZaloPay cooldown duration (F-10) for multi-replica / cooldown integration tests.
    pub async fn scan_expired_payments_at(
        &self,
        now: DateTime<Utc>,
        zalopay_cooldown: Duration,
    ) -> Result<usize> {
        // H-11: Query VIETQR and ZALOPAY independently (LIMIT 50 each) so stuck/unreachable
        // VietQR provider batches can never starve expired ZaloPay payments.
        // UC-A14: Hold pending payments that have an active `awaiting_topup` reconciliation item
        // so the original order is never expired while waiting for the buyer's top-up transfer.
        let mut expired_candidates = sqlx::query_as::<_, PaymentRecord>(
            r#"
            SELECT * FROM payments
            WHERE status = 'pending'
              AND method = 'VIETQR'
              AND expires_at IS NOT NULL
              AND expires_at <= $1
              AND NOT EXISTS (
                  SELECT 1
                  FROM reconciliation_queue rq
                  WHERE rq.expected_payment_id = payments.id
                    AND rq.resolution_status = 'awaiting_topup'
              )
            ORDER BY expires_at ASC
            LIMIT 50
            "#,
        )
        .bind(now)
        .fetch_all(&self.pool)
        .await?;

        // F-10: Phase-1 short multi-replica claim TX (`FOR UPDATE SKIP LOCKED`) for pending
        // expired ZALOPAY payments. Filters by cooldown and stamps `provider_last_checked_at = $1`
        // BEFORE releasing row locks and calling `/v2/query` so concurrent scanner replicas and
        // order watchdogs never duplicate queries or burn through the retry ceiling in seconds.
        let zp_cutoff = now - zalopay_cooldown.max(Duration::zero());
        let mut zp_claim_tx = self.pool.begin().await?;
        let zalopay_candidates = sqlx::query_as::<_, PaymentRecord>(
            r#"
            SELECT * FROM payments
            WHERE status = 'pending'
              AND method = 'ZALOPAY'
              AND provider_final_status IS NULL
              AND expires_at IS NOT NULL
              AND expires_at <= $1
              AND (provider_last_checked_at IS NULL OR provider_last_checked_at <= $2)
              AND NOT EXISTS (
                  SELECT 1
                  FROM reconciliation_queue rq
                  WHERE rq.expected_payment_id = payments.id
                    AND rq.resolution_status = 'awaiting_topup'
              )
            ORDER BY provider_last_checked_at ASC NULLS FIRST, expires_at ASC
            LIMIT 50
            FOR UPDATE SKIP LOCKED
            "#,
        )
        .bind(now)
        .bind(zp_cutoff)
        .fetch_all(&mut *zp_claim_tx)
        .await?;
        for cand in &zalopay_candidates {
            sqlx::query(
                r#"
                UPDATE payments
                SET provider_last_checked_at = $1,
                    updated_at = NOW()
                WHERE id = $2
                "#,
            )
            .bind(now)
            .bind(cand.id)
            .execute(&mut *zp_claim_tx)
            .await?;
        }
        zp_claim_tx.commit().await?;
        expired_candidates.extend(zalopay_candidates);

        let mut expired_count = 0usize;

        if !expired_candidates.is_empty() {
            // P1-2: Fetch VietQR (SePay/Mock) batch feed ONCE per tick only when VietQR candidates
            // exist. If VietQR feed fails, defer only VietQR candidates without blocking ZaloPay (F3).
            let has_vietqr_candidates = expired_candidates.iter().any(|c| c.method == "VIETQR");
            let effective_vietqr = if has_vietqr_candidates {
                Some(self.effective_vietqr().await?)
            } else {
                None
            };
            let has_zalopay_candidates = expired_candidates.iter().any(|c| c.method == "ZALOPAY");
            let effective_zalopay = if has_zalopay_candidates {
                Some(self.effective_zalopay().await?)
            } else {
                None
            };
            let mut vietqr_feed_failed = false;
            let batch_feed_by_code: Option<HashMap<String, Vec<ProviderTransaction>>> =
                if let Some(ref vq) = effective_vietqr {
                    match vq.list_recent_transactions_for_expiry().await {
                        Ok(Some(list)) => {
                            let mut by_code: HashMap<String, Vec<ProviderTransaction>> =
                                HashMap::new();
                            for ptx in list {
                                if !ptx.provider_order_code.is_empty() {
                                    by_code
                                        .entry(ptx.provider_order_code.clone())
                                        .or_default()
                                        .push(ptx);
                                }
                            }
                            Some(by_code)
                        }
                        Ok(None) => None, // PayOS: per-payment status endpoint
                        Err(e) => {
                            vietqr_feed_failed = true;
                            warn!(
                                candidate_count = expired_candidates.len(),
                                error = %e,
                                "VietQR batch feed unreachable during expiration scan; deferring VietQR expiry for this tick"
                            );
                            None
                        }
                    }
                } else {
                    None
                };

            let zalopay_app_id = effective_zalopay
                .as_ref()
                .unwrap_or(&self.zalopay)
                .effective_app_id()
                .ok();

            for candidate in expired_candidates {
                let mut zalopay_concluded_not_paid = false;
                let mut zalopay_last_query: Option<(Option<i32>, Option<bool>)> = None;
                let matching_txs: Vec<ProviderTransaction> = if candidate.method == "ZALOPAY" {
                    // UC-PAY06 / F3: Query ZaloPay `/v2/query` before expiring.
                    // `return_code == 1` -> confirm; `2` -> expire & mark `not_paid`;
                    // `3` -> expire & schedule bounded 24h late-payment sweep;
                    // network/timeout/circuit-open error -> keep `pending` and retry next tick up
                    // to `ZALOPAY_EXPIRY_QUERY_MAX_ATTEMPTS`, then escalate to `reconciliation_queue`
                    // (`manual_review`) without auto-cancelling or auto-confirming.
                    let query_res = effective_zalopay
                        .as_ref()
                        .unwrap_or(&self.zalopay)
                        .query_order(&candidate.provider_order_code)
                        .await;
                    match classify_zalopay_expiry_query_result(&query_res, now) {
                        ZaloPayExpiryQueryOutcome::Confirm {
                            zp_trans_id,
                            amount_vnd,
                            occurred_at,
                            return_code,
                            is_processing,
                        } => {
                            zalopay_last_query = Some((Some(return_code), Some(is_processing)));
                            vec![ProviderTransaction {
                                provider_tx_id: zp_trans_id.to_string(),
                                provider_order_code: candidate.provider_order_code.clone(),
                                amount_vnd,
                                status: "SUCCEEDED".to_string(),
                                occurred_at,
                            }]
                        }
                        ZaloPayExpiryQueryOutcome::DeferIncompletePaid {
                            zp_trans_id,
                            amount_vnd,
                            is_processing,
                        } => {
                            // F-08 / H-11: Never auto-confirm without valid zp_trans_id/amount and
                            // NEVER auto-cancel when return_code == 1. Count attempts, update
                            // `provider_last_checked_at`, and escalate to `reconciliation_queue`
                            // (`manual_review`) at ceiling so it stops starving other payments.
                            let detail = format!(
                                "zalopay return_code=1 with incomplete metadata (zp_trans_id={zp_trans_id}, amount={amount_vnd})"
                            );
                            self.record_zalopay_expiry_deferral(
                                &candidate,
                                ZaloPayWatchdogDeferralKind::IncompletePaid,
                                (Some(ZALOPAY_RETURN_SUCCESS), Some(is_processing)),
                                now,
                                &detail,
                            )
                            .await?;
                            continue;
                        }
                        ZaloPayExpiryQueryOutcome::Expire {
                            concluded_not_paid,
                            return_code,
                            is_processing,
                        } => {
                            zalopay_last_query = Some((Some(return_code), Some(is_processing)));
                            if concluded_not_paid {
                                zalopay_concluded_not_paid = true;
                            }
                            info!(
                                payment_id = %candidate.id,
                                app_trans_id = %candidate.provider_order_code,
                                return_code = return_code,
                                is_processing = is_processing,
                                "ZaloPay /v2/query returned non-success at expiry; proceeding to expire"
                            );
                            Vec::new()
                        }
                        ZaloPayExpiryQueryOutcome::ProviderError => {
                            let err_msg = query_res
                                .err()
                                .map(|e| e.to_string())
                                .unwrap_or_else(|| "unknown zalopay query error".to_string());
                            self.record_zalopay_expiry_deferral(
                                &candidate,
                                ZaloPayWatchdogDeferralKind::ProviderError,
                                (None, None),
                                now,
                                &err_msg,
                            )
                            .await?;
                            continue;
                        }
                    }
                } else {
                    if vietqr_feed_failed {
                        continue;
                    }
                    match &batch_feed_by_code {
                        Some(by_code) => by_code
                            .get(&candidate.provider_order_code)
                            .cloned()
                            .unwrap_or_default(),
                        None => match effective_vietqr
                            .as_ref()
                            .unwrap_or(&self.vietqr)
                            .check_payment_status(&candidate.provider_order_code)
                            .await
                        {
                            Ok(Some(ptx)) => vec![ptx],
                            Ok(None) => Vec::new(),
                            Err(e) => {
                                warn!(
                                    payment_id = %candidate.id,
                                    error = %e,
                                    "provider unreachable during expiration check; deferring expiry"
                                );
                                continue;
                            }
                        },
                    }
                };

                // P1-2: Prioritize exact-amount transfers ahead of mismatched transfers, and skip
                // any already-accounted transfer so an earlier wrong/refunded transfer never hides
                // a valid subsequent payment for the same order code.
                let amounts: Vec<i64> = matching_txs.iter().map(|t| t.amount_vnd).collect();
                let ordered_indices =
                    order_expiry_candidate_indices(&amounts, candidate.amount_vnd);

                let mut handled = false;
                for idx in ordered_indices {
                    let provider_tx = &matching_txs[idx];
                    let mut tx = self.pool.begin().await?;
                    // P0-1: Acquire per-provider_tx_id advisory lock BEFORE payment group lock.
                    lock_provider_tx_xact(&mut tx, &provider_tx.provider_tx_id).await?;
                    let group = lock_payment_group_tx(
                        &mut tx,
                        &candidate.order_id,
                        &candidate.order_group_id,
                    )
                    .await?;
                    let Some(payment) = group.iter().find(|p| p.id == candidate.id).cloned() else {
                        tx.commit().await?;
                        handled = true;
                        break;
                    };

                    let acct =
                        check_provider_tx_accounting_tx(&mut tx, &provider_tx.provider_tx_id)
                            .await?;
                    if acct.is_accounted() {
                        info!(
                            payment_id = %payment.id,
                            provider_tx_id = %provider_tx.provider_tx_id,
                            "candidate provider_tx_id is already accounted for; checking remaining transfers"
                        );
                        tx.commit().await?;
                        if payment.status != "pending" {
                            handled = true;
                            break;
                        }
                        continue;
                    }

                    // F3 / p4 Item A: Payment left `pending` (e.g. concurrent RetryPayment or
                    // CancelPayment) while `/v2/query` or feed lookup was in flight — NEVER drop
                    // the confirmed payment evidence; route exact-amount to `record_late_payment_refund_tx`
                    // or mismatched-amount to `reconciliation_queue` strictly once.
                    if payment.status != "pending" {
                        if provider_tx.amount_vnd == payment.amount_vnd {
                            if is_reconciliation_topup_payment(&payment) {
                                let reason =
                                    classify_late_topup_reason_tx(&mut tx, &payment).await?;
                                enqueue_reconciliation_item_with_note_tx(
                                    &mut tx,
                                    None,
                                    &payment.provider,
                                    &provider_tx.provider_tx_id,
                                    Some(payment.id),
                                    Some(&payment.order_id),
                                    Some(payment.amount_vnd),
                                    provider_tx.amount_vnd,
                                    reason,
                                    Some(provider_tx.occurred_at),
                                    "reconciliation",
                                    None,
                                    late_topup_queue_note(reason),
                                )
                                .await?;
                                tx.commit().await?;
                                handled = true;
                                break;
                            }
                            let zp_app = if payment.method == "ZALOPAY" {
                                zalopay_app_id
                            } else {
                                None
                            };
                            record_late_payment_refund_tx(
                                &mut tx,
                                &payment,
                                &provider_tx.provider_tx_id,
                                provider_tx.amount_vnd,
                                None,
                                "auto_closed:expiry_scan_raced_late_refund",
                                zp_app,
                                &self.metrics,
                            )
                            .await?;
                            tx.commit().await?;
                            warn!(
                                payment_id = %payment.id,
                                status = %payment.status,
                                provider_tx_id = %provider_tx.provider_tx_id,
                                amount_vnd = provider_tx.amount_vnd,
                                "payment left pending during expiry query; routed confirmed transfer to late_payment refund"
                            );
                            handled = true;
                            break;
                        } else {
                            enqueue_reconciliation_item_tx(
                                &mut tx,
                                None,
                                &payment.provider,
                                &provider_tx.provider_tx_id,
                                Some(payment.id),
                                Some(&payment.order_id),
                                Some(payment.amount_vnd),
                                provider_tx.amount_vnd,
                                "expired_amount_mismatch",
                                Some(provider_tx.occurred_at),
                                "reconciliation",
                                None,
                            )
                            .await?;
                            if payment.method == "ZALOPAY" {
                                sqlx::query(
                                    r#"
                                    UPDATE payments
                                    SET provider_final_status = COALESCE(provider_final_status, $1),
                                        provider_next_check_at = NULL,
                                        updated_at = NOW()
                                    WHERE id = $2
                                    "#,
                                )
                                .bind(PROVIDER_FINAL_STATUS_AMOUNT_MISMATCH)
                                .bind(payment.id)
                                .execute(&mut *tx)
                                .await?;
                            }
                            tx.commit().await?;
                            warn!(
                                payment_id = %payment.id,
                                status = %payment.status,
                                provider_tx_id = %provider_tx.provider_tx_id,
                                expected_amount_vnd = payment.amount_vnd,
                                actual_amount_vnd = provider_tx.amount_vnd,
                                "payment left pending during expiry query with mismatched transfer; queued for reconciliation"
                            );
                            handled = true;
                            continue;
                        }
                    }

                    if provider_tx.amount_vnd == payment.amount_vnd {
                        let order_already_succeeded =
                            has_conflicting_succeeded_payment(&group, &payment);
                        let has_cancelled_alloc =
                            has_cancelled_allocation_tx(&mut tx, payment.id).await?;
                        if order_already_succeeded || has_cancelled_alloc {
                            let next_status = if has_cancelled_alloc {
                                "cancelled"
                            } else {
                                "superseded"
                            };
                            let zp_app = if payment.method == "ZALOPAY" {
                                zalopay_app_id
                            } else {
                                None
                            };
                            record_late_payment_refund_tx(
                                &mut tx,
                                &payment,
                                &provider_tx.provider_tx_id,
                                provider_tx.amount_vnd,
                                Some(next_status),
                                "auto_closed:expiry_scan_late_refund",
                                zp_app,
                                &self.metrics,
                            )
                            .await?;
                            tx.commit().await?;
                        } else {
                            match confirm_online_or_topup_payment_tx(
                                &mut tx,
                                &payment,
                                &provider_tx.provider_tx_id,
                                Some(provider_tx.occurred_at),
                                None,
                                "reconciliation",
                                Some("auto_closed:expiry_scan_confirm"),
                                &payment.trace_id,
                                &self.metrics,
                            )
                            .await?
                            {
                                OnlineConfirmOutcome::Confirmed {
                                    payment: confirmed,
                                    original_payment,
                                } => {
                                    tx.commit().await?;
                                    self.emit_sse(&confirmed);
                                    if let Some(ref orig) = original_payment {
                                        self.emit_sse(orig);
                                    } else if !is_reconciliation_topup_payment(&confirmed) {
                                        self.cancel_awaiting_topup_after_original_paid(
                                            confirmed.id,
                                            &confirmed.trace_id,
                                        )
                                        .await;
                                    }
                                }
                                OnlineConfirmOutcome::TopupRejected { topup_payment, .. } => {
                                    tx.commit().await?;
                                    self.emit_sse(&topup_payment);
                                }
                            }
                        }
                        handled = true;
                        break;
                    }

                    // P2-7: Unaccounted mismatched transfer — enqueue once into reconciliation_queue
                    // and continue checking (will expire below if no exact transfer matches).
                    enqueue_reconciliation_item_tx(
                        &mut tx,
                        None,
                        &payment.provider,
                        &provider_tx.provider_tx_id,
                        Some(payment.id),
                        Some(&payment.order_id),
                        Some(payment.amount_vnd),
                        provider_tx.amount_vnd,
                        "expired_amount_mismatch",
                        Some(provider_tx.occurred_at),
                        "reconciliation",
                        None,
                    )
                    .await?;
                    if payment.method == "ZALOPAY" {
                        sqlx::query(
                            r#"
                            UPDATE payments
                            SET provider_final_status = COALESCE(provider_final_status, $1),
                                provider_next_check_at = NULL,
                                updated_at = NOW()
                            WHERE id = $2
                            "#,
                        )
                        .bind(PROVIDER_FINAL_STATUS_AMOUNT_MISMATCH)
                        .bind(payment.id)
                        .execute(&mut *tx)
                        .await?;
                    }
                    tx.commit().await?;
                    warn!(
                        payment_id = %payment.id,
                        provider_tx_id = %provider_tx.provider_tx_id,
                        expected_amount_vnd = payment.amount_vnd,
                        actual_amount_vnd = provider_tx.amount_vnd,
                        "expired payment had mismatched provider transfer; queued for reconciliation"
                    );
                }

                if handled {
                    continue;
                }

                let mut tx = self.pool.begin().await?;
                let group =
                    lock_payment_group_tx(&mut tx, &candidate.order_id, &candidate.order_group_id)
                        .await?;
                let Some(payment) = group.iter().find(|p| p.id == candidate.id).cloned() else {
                    tx.commit().await?;
                    continue;
                };
                if payment.status != "pending" {
                    tx.commit().await?;
                    continue;
                }

                // UC-A14: Re-verify under group lock that no `awaiting_topup` reconciliation item
                // protects this original payment from expiry.
                let awaiting_topup: bool = sqlx::query_scalar(
                    r#"
                    SELECT EXISTS(
                        SELECT 1
                        FROM reconciliation_queue
                        WHERE expected_payment_id = $1
                          AND resolution_status = 'awaiting_topup'
                    )
                    "#,
                )
                .bind(payment.id)
                .fetch_one(&mut *tx)
                .await?;
                if awaiting_topup {
                    tx.commit().await?;
                    continue;
                }

                sqlx::query(
                    r#"
                    UPDATE payment_shop_allocations
                    SET escrow_status = 'cancelled'
                    WHERE payment_id = $1 AND escrow_status IN ('awaiting_collection', 'held')
                    "#,
                )
                .bind(payment.id)
                .execute(&mut *tx)
                .await?;

                let (exp_final_status, exp_attempts, exp_next_check) =
                    if payment.method == "ZALOPAY" {
                        if zalopay_concluded_not_paid {
                            (Some(PROVIDER_FINAL_STATUS_NOT_PAID), 1_i32, None)
                        } else {
                            (None, 1_i32, Some(now + zalopay_late_sweep_backoff(1, 60)))
                        }
                    } else {
                        (None, 0_i32, None)
                    };

                let (has_exp_zp_query, exp_zp_rc, exp_zp_proc) = match zalopay_last_query {
                    Some((rc, is_proc)) if payment.method == "ZALOPAY" => (true, rc, is_proc),
                    _ => (false, None, None),
                };

                let updated = sqlx::query_as::<_, PaymentRecord>(
                    r#"
                    UPDATE payments
                    SET status = 'expired',
                        provider_final_status = COALESCE(provider_final_status, $2),
                        provider_check_attempts = CASE
                            WHEN $3 > 0 AND COALESCE(provider_final_status, $2) IS NULL THEN $3
                            ELSE GREATEST(provider_check_attempts, $3)
                        END,
                        provider_last_checked_at = CASE WHEN $3 > 0 THEN $8 ELSE provider_last_checked_at END,
                        provider_next_check_at = CASE
                            WHEN COALESCE(provider_final_status, $2) IS NOT NULL THEN NULL
                            ELSE COALESCE(provider_next_check_at, $4)
                        END,
                        provider_last_query_return_code = CASE
                            WHEN $5 THEN $6
                            ELSE provider_last_query_return_code
                        END,
                        provider_last_query_is_processing = CASE
                            WHEN $5 THEN $7
                            ELSE provider_last_query_is_processing
                        END,
                        updated_at = NOW()
                    WHERE id = $1 AND status = 'pending'
                    RETURNING *
                    "#,
                )
                .bind(payment.id)
                .bind(exp_final_status)
                .bind(exp_attempts)
                .bind(exp_next_check)
                .bind(has_exp_zp_query)
                .bind(exp_zp_rc)
                .bind(exp_zp_proc)
                .bind(now)
                .fetch_optional(&mut *tx)
                .await?;

                let Some(updated) = updated else {
                    tx.commit().await?;
                    continue;
                };

                if is_reconciliation_topup_payment(&updated) {
                    // UC-A14: Expired top-up payment reverts the reconciliation queue item back to
                    // `pending` with a note so accounting can REFUND or retry REQUEST_TOPUP, and
                    // NEVER emits a synthetic order payment.expired event.
                    revert_awaiting_topup_item_tx(
                        &mut tx,
                        updated.id,
                        "Yêu cầu chuyển bù đã hết hạn",
                    )
                    .await?;
                } else {
                    insert_outbox_event(
                        &mut tx,
                        "payment.expired",
                        &updated.order_group_id,
                        &updated.trace_id,
                        json!({
                            "payment_id": updated.id.to_string(),
                            "order_group_id": updated.order_group_id,
                            "order_id": updated.order_id,
                            "user_id": updated.user_id,
                            "reason": "payment_timeout_expired",
                            "sales_channel": updated.sales_channel,
                            "storefront_shop_id": updated.storefront_shop_id,
                        }),
                    )
                    .await?;
                }

                tx.commit().await?;
                self.emit_sse(&updated);
                expired_count += 1;
            }
        }

        if expired_count > 0 {
            info!(
                expired_count = expired_count,
                "expired pending online payments"
            );
        }

        // p3 Item 1: Bounded-window multi-replica sweep for terminal unpaid ZALOPAY payments
        // (`superseded`, `expired`, `cancelled`) whose callbacks were lost or whose expiry query
        // was inconclusive (`3` / network error).
        let late_sweep_window = Duration::from_std(self.config.zalopay_late_sweep_window)
            .unwrap_or_else(|_| Duration::hours(24));
        if let Err(e) = self
            .scan_unsettled_zalopay_payments_with_options(
                now,
                late_sweep_window,
                self.config.zalopay_late_sweep_batch_limit,
                60,
            )
            .await
        {
            error!(error = %e, "unsettled ZaloPay late-payment sweep error");
        }

        Ok(expired_count)
    }

    /// Persists a deferred ZaloPay expiry `/v2/query` result (either transport/timeout/circuit-open
    /// error OR `return_code == 1` with incomplete `zp_trans_id`/`amount`, UC-PAY06 / F-08) under
    /// the payment group lock:
    /// - Under `ZALOPAY_EXPIRY_QUERY_MAX_ATTEMPTS`: increments `provider_check_attempts` and
    ///   updates `provider_last_checked_at` while keeping `status = 'pending'` so a later tick retries.
    /// - At/above the ceiling: keeps `status = 'pending'` (never auto-cancels, never auto-confirms),
    ///   marks `provider_final_status = 'manual_review'`, and enqueues `reconciliation_queue` so it
    ///   stops starving other expired payments.
    async fn record_zalopay_expiry_deferral(
        &self,
        candidate: &PaymentRecord,
        kind: ZaloPayWatchdogDeferralKind,
        last_query: (Option<i32>, Option<bool>),
        now: DateTime<Utc>,
        detail: &str,
    ) -> Result<()> {
        let mut tx = self.pool.begin().await?;
        let group =
            lock_payment_group_tx(&mut tx, &candidate.order_id, &candidate.order_group_id).await?;
        let Some(locked) = group.iter().find(|p| p.id == candidate.id) else {
            tx.commit().await?;
            return Ok(());
        };
        if locked.status != "pending" {
            tx.commit().await?;
            return Ok(());
        }

        let (current_attempts, current_final): (i32, Option<String>) = sqlx::query_as(
            "SELECT provider_check_attempts, provider_final_status FROM payments WHERE id = $1",
        )
        .bind(locked.id)
        .fetch_one(&mut *tx)
        .await?;
        if current_final.is_some() {
            tx.commit().await?;
            return Ok(());
        }

        let (last_rc, last_is_proc) = last_query;
        match decide_zalopay_expiry_query_error(current_attempts, ZALOPAY_EXPIRY_QUERY_MAX_ATTEMPTS)
        {
            ZaloPayExpiryQueryErrorDecision::DeferAndRetry { next_attempts } => {
                sqlx::query(
                    r#"
                    UPDATE payments
                    SET provider_check_attempts = $1,
                        provider_last_checked_at = $2,
                        provider_last_query_return_code = $3,
                        provider_last_query_is_processing = $4,
                        updated_at = NOW()
                    WHERE id = $5 AND status = 'pending' AND provider_final_status IS NULL
                    "#,
                )
                .bind(next_attempts)
                .bind(now)
                .bind(last_rc)
                .bind(last_is_proc)
                .bind(locked.id)
                .execute(&mut *tx)
                .await?;
                tx.commit().await?;
                warn!(
                    payment_id = %locked.id,
                    app_trans_id = %locked.provider_order_code,
                    deferral_kind = ?kind,
                    attempts = next_attempts,
                    max_attempts = ZALOPAY_EXPIRY_QUERY_MAX_ATTEMPTS,
                    detail = detail,
                    "ZaloPay /v2/query deferred at expiry; keeping pending for next tick (UC-PAY06 / F-08)"
                );
            }
            ZaloPayExpiryQueryErrorDecision::EscalateManualReview { next_attempts } => {
                let (unresolved_tx_id, recon_reason) =
                    zalopay_expiry_escalation_identity(kind, &locked.provider_order_code);
                enqueue_reconciliation_item_tx(
                    &mut tx,
                    None,
                    &locked.provider,
                    &unresolved_tx_id,
                    Some(locked.id),
                    Some(&locked.provider_order_code),
                    Some(locked.amount_vnd),
                    0,
                    recon_reason,
                    Some(now),
                    "reconciliation",
                    None,
                )
                .await?;
                sqlx::query(
                    r#"
                    UPDATE payments
                    SET provider_check_attempts = $1,
                        provider_final_status = $2,
                        provider_last_checked_at = $3,
                        provider_next_check_at = NULL,
                        provider_last_query_return_code = $4,
                        provider_last_query_is_processing = $5,
                        updated_at = NOW()
                    WHERE id = $6 AND status = 'pending' AND provider_final_status IS NULL
                    "#,
                )
                .bind(next_attempts)
                .bind(PROVIDER_FINAL_STATUS_MANUAL_REVIEW)
                .bind(now)
                .bind(last_rc)
                .bind(last_is_proc)
                .bind(locked.id)
                .execute(&mut *tx)
                .await?;
                tx.commit().await?;
                error!(
                    payment_id = %locked.id,
                    order_id = %locked.order_id,
                    order_group_id = %locked.order_group_id,
                    app_trans_id = %locked.provider_order_code,
                    deferral_kind = ?kind,
                    reason = recon_reason,
                    attempts = next_attempts,
                    max_attempts = ZALOPAY_EXPIRY_QUERY_MAX_ATTEMPTS,
                    detail = detail,
                    "ZaloPay /v2/query deferral hit retry ceiling at expiry; keeping payment pending and escalating to reconciliation_queue (manual_review)"
                );
            }
        }
        Ok(())
    }

    /// Handles a deferred ZaloPay `/v2/query` result inside `cancel_payment_with_options`
    /// (transport/timeout/circuit-open error for `expiry_watchdog = true`, OR `return_code == 1`
    /// with incomplete `zp_trans_id`/`amount` for any cancel path — UC-PAY06 / F-08 / F-10):
    /// - Within cooldown (`provider_last_checked_at + cooldown > now`): returns `ServiceUnavailable`
    ///   without burning `provider_check_attempts`.
    /// - Below `ZALOPAY_EXPIRY_QUERY_MAX_ATTEMPTS`: increments `provider_check_attempts`, stamps
    ///   `provider_last_checked_at`, keeps `status = 'pending'`, and returns `ServiceUnavailable`.
    /// - At ceiling (or already `manual_review`):
    ///   - `ProviderError`: ensures `reconciliation_queue` row exists and returns
    ///     `Ok(ZaloPayCancelFinalStateAction::ReopenLateSweep)` so `cancel_payment` cancels with
    ///     F3 late sweep (`provider_final_status = NULL`, `provider_check_attempts = 0`).
    ///   - `IncompletePaid` (`return_code == 1`): ensures `reconciliation_queue` row exists, marks
    ///     `provider_final_status = 'manual_review'`, keeps `status = 'pending'`, and returns
    ///     `Err(PaymentError::FailedPrecondition(...))` (NEVER auto-confirms, NEVER auto-cancels).
    async fn handle_zalopay_watchdog_deferral(
        &self,
        candidate: &PaymentRecord,
        kind: ZaloPayWatchdogDeferralKind,
        last_query: (Option<i32>, Option<bool>),
        detail: &str,
        trace_id: &str,
    ) -> Result<ZaloPayCancelFinalStateAction> {
        let now = Utc::now();
        let cooldown = self.zalopay_expiry_cooldown();
        let mut tx = self.pool.begin().await?;
        let group =
            lock_payment_group_tx(&mut tx, &candidate.order_id, &candidate.order_group_id).await?;
        let Some(locked) = group.iter().find(|p| p.id == candidate.id) else {
            tx.commit().await?;
            return Ok(ZaloPayCancelFinalStateAction::KeepExisting);
        };
        if locked.status != "pending" {
            tx.commit().await?;
            return Ok(ZaloPayCancelFinalStateAction::KeepExisting);
        }

        let (current_attempts, current_final, last_checked_at): (
            i32,
            Option<String>,
            Option<DateTime<Utc>>,
        ) = sqlx::query_as(
            r#"
            SELECT provider_check_attempts, provider_final_status, provider_last_checked_at
            FROM payments
            WHERE id = $1
            "#,
        )
        .bind(locked.id)
        .fetch_one(&mut *tx)
        .await?;

        let (last_rc, last_is_proc) = last_query;
        match decide_zalopay_watchdog_deferral(
            kind,
            current_attempts,
            current_final.as_deref(),
            last_checked_at,
            now,
            cooldown,
            ZALOPAY_EXPIRY_QUERY_MAX_ATTEMPTS,
        ) {
            ZaloPayWatchdogDeferralAction::CooldownDefer => {
                tx.commit().await?;
                warn!(
                    trace_id = %trace_id,
                    payment_id = %locked.id,
                    app_trans_id = %locked.provider_order_code,
                    deferral_kind = ?kind,
                    attempts = current_attempts,
                    cooldown_secs = cooldown.num_seconds(),
                    detail = detail,
                    "ZaloPay /v2/query deferral within cooldown; deferring without burning attempt (F-10)"
                );
                Err(PaymentError::ServiceUnavailable(format!(
                    "ZALOPAY_QUERY_COOLDOWN: deferring expiry cancellation within {}s cooldown (attempts {current_attempts}/{ZALOPAY_EXPIRY_QUERY_MAX_ATTEMPTS}): {detail}",
                    cooldown.num_seconds()
                )))
            }
            ZaloPayWatchdogDeferralAction::IncrementAndDefer { next_attempts } => {
                sqlx::query(
                    r#"
                    UPDATE payments
                    SET provider_check_attempts = $1,
                        provider_last_checked_at = $2,
                        provider_last_query_return_code = $3,
                        provider_last_query_is_processing = $4,
                        updated_at = NOW()
                    WHERE id = $5 AND status = 'pending' AND provider_final_status IS NULL
                    "#,
                )
                .bind(next_attempts)
                .bind(now)
                .bind(last_rc)
                .bind(last_is_proc)
                .bind(locked.id)
                .execute(&mut *tx)
                .await?;
                tx.commit().await?;
                warn!(
                    trace_id = %trace_id,
                    payment_id = %locked.id,
                    app_trans_id = %locked.provider_order_code,
                    deferral_kind = ?kind,
                    attempts = next_attempts,
                    max_attempts = ZALOPAY_EXPIRY_QUERY_MAX_ATTEMPTS,
                    detail = detail,
                    "ZaloPay /v2/query deferred during cancel_payment; keeping pending (UC-PAY06 / F-08)"
                );
                let code_prefix = match kind {
                    ZaloPayWatchdogDeferralKind::ProviderError => "ZALOPAY_QUERY_UNREACHABLE",
                    ZaloPayWatchdogDeferralKind::IncompletePaid => "ZALOPAY_QUERY_INCOMPLETE",
                };
                Err(PaymentError::ServiceUnavailable(format!(
                    "{code_prefix}: deferring expiry cancellation (attempt {next_attempts}/{ZALOPAY_EXPIRY_QUERY_MAX_ATTEMPTS}): {detail}"
                )))
            }
            ZaloPayWatchdogDeferralAction::EscalateAndAllowCancel {
                next_attempts,
                already_manual_review,
            } => {
                if !already_manual_review {
                    let (unresolved_tx_id, recon_reason) =
                        zalopay_expiry_escalation_identity(kind, &locked.provider_order_code);
                    enqueue_reconciliation_item_tx(
                        &mut tx,
                        None,
                        &locked.provider,
                        &unresolved_tx_id,
                        Some(locked.id),
                        Some(&locked.provider_order_code),
                        Some(locked.amount_vnd),
                        0,
                        recon_reason,
                        Some(now),
                        "reconciliation",
                        None,
                    )
                    .await?;
                    sqlx::query(
                        r#"
                        UPDATE payments
                        SET provider_check_attempts = $1,
                            provider_last_checked_at = $2,
                            provider_last_query_return_code = $3,
                            provider_last_query_is_processing = $4,
                            updated_at = NOW()
                        WHERE id = $5 AND status = 'pending' AND provider_final_status IS NULL
                        "#,
                    )
                    .bind(next_attempts)
                    .bind(now)
                    .bind(last_rc)
                    .bind(last_is_proc)
                    .bind(locked.id)
                    .execute(&mut *tx)
                    .await?;
                }
                tx.commit().await?;
                if already_manual_review {
                    warn!(
                        trace_id = %trace_id,
                        payment_id = %locked.id,
                        app_trans_id = %locked.provider_order_code,
                        attempts = next_attempts,
                        detail = detail,
                        "ZaloPay /v2/query unreachable during expiry watchdog cancel on manual_review payment; cancelling with F3 late sweep while preserving reconciliation_queue"
                    );
                } else {
                    error!(
                        trace_id = %trace_id,
                        payment_id = %locked.id,
                        order_id = %locked.order_id,
                        order_group_id = %locked.order_group_id,
                        app_trans_id = %locked.provider_order_code,
                        attempts = next_attempts,
                        max_attempts = ZALOPAY_EXPIRY_QUERY_MAX_ATTEMPTS,
                        detail = detail,
                        "ZaloPay /v2/query unreachable across retry ceiling during expiry watchdog cancel; enqueued reconciliation_queue and proceeding with F3 cancel + late sweep"
                    );
                }
                Ok(ZaloPayCancelFinalStateAction::ReopenLateSweep)
            }
            ZaloPayWatchdogDeferralAction::EscalateManualReviewBlockCancel {
                next_attempts,
                already_manual_review,
            } => {
                let (unresolved_tx_id, recon_reason) =
                    zalopay_expiry_escalation_identity(kind, &locked.provider_order_code);
                enqueue_reconciliation_item_tx(
                    &mut tx,
                    None,
                    &locked.provider,
                    &unresolved_tx_id,
                    Some(locked.id),
                    Some(&locked.provider_order_code),
                    Some(locked.amount_vnd),
                    0,
                    recon_reason,
                    Some(now),
                    "reconciliation",
                    None,
                )
                .await?;
                if !already_manual_review {
                    sqlx::query(
                        r#"
                        UPDATE payments
                        SET provider_check_attempts = $1,
                            provider_final_status = $2,
                            provider_last_checked_at = $3,
                            provider_next_check_at = NULL,
                            provider_last_query_return_code = $4,
                            provider_last_query_is_processing = $5,
                            updated_at = NOW()
                        WHERE id = $6 AND status = 'pending' AND provider_final_status IS NULL
                        "#,
                    )
                    .bind(next_attempts)
                    .bind(PROVIDER_FINAL_STATUS_MANUAL_REVIEW)
                    .bind(now)
                    .bind(last_rc)
                    .bind(last_is_proc)
                    .bind(locked.id)
                    .execute(&mut *tx)
                    .await?;
                } else {
                    sqlx::query(
                        r#"
                        UPDATE payments
                        SET provider_last_checked_at = $1,
                            provider_last_query_return_code = $2,
                            provider_last_query_is_processing = $3,
                            updated_at = NOW()
                        WHERE id = $4 AND status = 'pending'
                        "#,
                    )
                    .bind(now)
                    .bind(last_rc)
                    .bind(last_is_proc)
                    .bind(locked.id)
                    .execute(&mut *tx)
                    .await?;
                }
                tx.commit().await?;
                error!(
                    trace_id = %trace_id,
                    payment_id = %locked.id,
                    order_id = %locked.order_id,
                    order_group_id = %locked.order_group_id,
                    app_trans_id = %locked.provider_order_code,
                    reason = recon_reason,
                    attempts = next_attempts,
                    max_attempts = ZALOPAY_EXPIRY_QUERY_MAX_ATTEMPTS,
                    detail = detail,
                    "ZaloPay /v2/query reported incomplete paid (return_code=1) across retry ceiling; escalated to reconciliation_queue (manual_review) and blocking cancel (F-08)"
                );
                Err(PaymentError::FailedPrecondition(format!(
                    "ZALOPAY_INCOMPLETE_PAID_MANUAL_REVIEW: zalopay reported paid (return_code=1) without valid transaction metadata across retry ceiling; escalated to reconciliation_queue and keeping payment pending ({detail})"
                )))
            }
            ZaloPayWatchdogDeferralAction::KeepExistingAllowCancel => {
                tx.commit().await?;
                Ok(ZaloPayCancelFinalStateAction::KeepExisting)
            }
        }
    }

    /// Sweeps terminal unpaid `ZALOPAY` payments (`superseded`, `expired`, `cancelled`) that have
    /// not yet received a definitive provider conclusion within the configured post-expiry window
    /// (default 24h, exponential backoff, batch-limited, multi-replica safe via `FOR UPDATE SKIP LOCKED`)
    /// — p3 Item 1.
    pub async fn scan_unsettled_zalopay_payments(&self) -> Result<ZaloPayLateSweepStats> {
        let window = Duration::from_std(self.config.zalopay_late_sweep_window)
            .unwrap_or_else(|_| Duration::hours(24));
        self.scan_unsettled_zalopay_payments_with_options(
            Utc::now(),
            window,
            self.config.zalopay_late_sweep_batch_limit,
            60,
        )
        .await
    }

    /// Deterministic entrypoint for [`Self::scan_unsettled_zalopay_payments`] with explicit clock,
    /// finite window duration, batch limit, and base retry backoff (seconds) for race/backoff tests.
    pub async fn scan_unsettled_zalopay_payments_with_options(
        &self,
        now: DateTime<Utc>,
        window: Duration,
        batch_limit: i64,
        base_backoff_secs: i64,
    ) -> Result<ZaloPayLateSweepStats> {
        let limit = batch_limit.clamp(1, 200);
        let mut stats = ZaloPayLateSweepStats::default();

        // Phase 1: Short multi-replica claim TX (`FOR UPDATE SKIP LOCKED`).
        // Atomically increments `provider_check_attempts` and sets a forward lease in
        // `provider_next_check_at` BEFORE releasing locks so a sibling replica running at the same
        // instant skips these rows and never duplicates outbound `/v2/query` calls.
        let mut claim_tx = self.pool.begin().await?;
        let claimed: Vec<ZaloPayLateSweepRow> = sqlx::query_as(
            r#"
            SELECT id, order_group_id, order_id, provider, amount_vnd,
                   provider_order_code, expires_at, created_at, provider_check_attempts
            FROM payments
            WHERE method = 'ZALOPAY'
              AND status IN ('superseded', 'expired', 'cancelled')
              AND provider_final_status IS NULL
              AND (provider_next_check_at IS NULL OR provider_next_check_at <= $1)
            ORDER BY provider_next_check_at ASC NULLS FIRST, updated_at ASC
            LIMIT $2
            FOR UPDATE SKIP LOCKED
            "#,
        )
        .bind(now)
        .bind(limit)
        .fetch_all(&mut *claim_tx)
        .await?;

        if claimed.is_empty() {
            claim_tx.commit().await?;
            return Ok(stats);
        }

        for row in &claimed {
            let new_attempts = row.provider_check_attempts.saturating_add(1);
            let claim_lease = zalopay_late_sweep_backoff(new_attempts, base_backoff_secs)
                .max(Duration::seconds(30));
            sqlx::query(
                r#"
                UPDATE payments
                SET provider_check_attempts = $1,
                    provider_last_checked_at = $2,
                    provider_next_check_at = $3,
                    updated_at = NOW()
                WHERE id = $4 AND provider_final_status IS NULL
                "#,
            )
            .bind(new_attempts)
            .bind(now)
            .bind(now + claim_lease)
            .bind(row.id)
            .execute(&mut *claim_tx)
            .await?;
        }
        claim_tx.commit().await?;

        stats.claimed = claimed.len();
        let effective_zalopay = self.effective_zalopay().await?;
        let zalopay_app_id = effective_zalopay.effective_app_id().ok();

        // Phase 2: Query ZaloPay `/v2/query` outside any DB transaction, then apply each outcome
        // in its own short advisory-locked + group-locked transaction.
        for row in claimed {
            let new_attempts = row.provider_check_attempts.saturating_add(1);
            let window_anchor = row.expires_at.unwrap_or(row.created_at);
            let window_exhausted = now >= window_anchor + window;

            let query_res = effective_zalopay
                .query_order(&row.provider_order_code)
                .await;
            let (last_rc, last_is_proc) = match &query_res {
                Ok(resp) => (Some(resp.return_code), Some(resp.is_processing)),
                Err(_) => (None, None),
            };

            match query_res {
                Ok(resp)
                    if resp.return_code == ZALOPAY_RETURN_SUCCESS
                        && resp.zp_trans_id > 0
                        && resp.amount > 0 =>
                {
                    let provider_tx_id = resp.zp_trans_id.to_string();
                    let occurred_at = resp.normalized_server_time().ok().flatten().or(Some(now));

                    let mut tx = self.pool.begin().await?;
                    // Exact same lock ordering as `process_zalopay_callback`:
                    // advisory lock on `zp_trans_id` BEFORE checkout payment group lock.
                    lock_provider_tx_xact(&mut tx, &provider_tx_id).await?;
                    let group =
                        lock_payment_group_tx(&mut tx, &row.order_id, &row.order_group_id).await?;
                    let Some(locked) = group.iter().find(|p| p.id == row.id).cloned() else {
                        tx.commit().await?;
                        continue;
                    };

                    if locked.status == "succeeded" {
                        sqlx::query(
                            r#"
                            UPDATE payments
                            SET provider_final_status = $1,
                                provider_next_check_at = NULL,
                                provider_last_query_return_code = $2,
                                provider_last_query_is_processing = $3,
                                updated_at = NOW()
                            WHERE id = $4
                            "#,
                        )
                        .bind(PROVIDER_FINAL_STATUS_PAID_CONFIRMED)
                        .bind(last_rc)
                        .bind(last_is_proc)
                        .bind(locked.id)
                        .execute(&mut *tx)
                        .await?;
                        tx.commit().await?;
                        continue;
                    }

                    let acct = check_provider_tx_accounting_tx(&mut tx, &provider_tx_id).await?;
                    if acct.is_accounted() {
                        sqlx::query(
                            r#"
                            UPDATE payments
                            SET provider_final_status = COALESCE(provider_final_status, $1),
                                provider_next_check_at = NULL,
                                provider_last_query_return_code = $2,
                                provider_last_query_is_processing = $3,
                                updated_at = NOW()
                            WHERE id = $4
                            "#,
                        )
                        .bind(PROVIDER_FINAL_STATUS_LATE_REFUND_QUEUED)
                        .bind(last_rc)
                        .bind(last_is_proc)
                        .bind(locked.id)
                        .execute(&mut *tx)
                        .await?;
                        tx.commit().await?;
                        continue;
                    }

                    let order_already_succeeded =
                        has_conflicting_succeeded_payment(&group, &locked);
                    let has_cancelled_alloc =
                        has_cancelled_allocation_tx(&mut tx, locked.id).await?;

                    // Identical decision matrix as `process_zalopay_callback` (F2 / F5).
                    let decision = decide_webhook_action(
                        Some(locked.status.as_str()),
                        Some(locked.amount_vnd),
                        resp.amount,
                        WebhookEventStatus::Succeeded,
                        order_already_succeeded,
                        has_cancelled_alloc,
                    );

                    match decision {
                        WebhookDecision::QueueReconciliation { reason } => {
                            enqueue_reconciliation_item_tx(
                                &mut tx,
                                None,
                                &row.provider,
                                &provider_tx_id,
                                Some(locked.id),
                                Some(&row.provider_order_code),
                                Some(locked.amount_vnd),
                                resp.amount,
                                reason,
                                occurred_at,
                                "reconciliation",
                                None,
                            )
                            .await?;
                            sqlx::query(
                                r#"
                                UPDATE payments
                                SET provider_final_status = $1,
                                    provider_next_check_at = NULL,
                                    provider_last_query_return_code = $2,
                                    provider_last_query_is_processing = $3,
                                    updated_at = NOW()
                                WHERE id = $4
                                "#,
                            )
                            .bind(PROVIDER_FINAL_STATUS_AMOUNT_MISMATCH)
                            .bind(last_rc)
                            .bind(last_is_proc)
                            .bind(locked.id)
                            .execute(&mut *tx)
                            .await?;
                            tx.commit().await?;
                            stats.amount_mismatches += 1;
                            warn!(
                                payment_id = %locked.id,
                                app_trans_id = %row.provider_order_code,
                                provider_tx_id = %provider_tx_id,
                                expected_amount_vnd = locked.amount_vnd,
                                actual_amount_vnd = resp.amount,
                                reason = reason,
                                "ZaloPay late sweep discovered paid transaction with mismatched amount; queued for manual reconciliation"
                            );
                        }
                        WebhookDecision::LatePaymentRefund { reason } => {
                            let pending_next_status =
                                if reason == "payment_has_cancelled_allocation" {
                                    Some("cancelled")
                                } else if reason == "order_already_has_succeeded_payment" {
                                    Some("superseded")
                                } else {
                                    None
                                };
                            record_late_payment_refund_tx(
                                &mut tx,
                                &locked,
                                &provider_tx_id,
                                resp.amount,
                                pending_next_status,
                                "auto_closed:zalopay_late_sweep_refund",
                                zalopay_app_id,
                                &self.metrics,
                            )
                            .await?;
                            sqlx::query(
                                r#"
                                UPDATE payments
                                SET provider_last_query_return_code = $1,
                                    provider_last_query_is_processing = $2
                                WHERE id = $3
                                "#,
                            )
                            .bind(last_rc)
                            .bind(last_is_proc)
                            .bind(locked.id)
                            .execute(&mut *tx)
                            .await?;
                            tx.commit().await?;
                            stats.late_refunds_queued += 1;
                            warn!(
                                payment_id = %locked.id,
                                order_id = %locked.order_id,
                                app_trans_id = %row.provider_order_code,
                                provider_tx_id = %provider_tx_id,
                                amount_vnd = resp.amount,
                                reason = reason,
                                "ZaloPay late sweep recovered lost-callback payment and queued automatic late_payment refund"
                            );
                        }
                        WebhookDecision::ConfirmPayment
                        | WebhookDecision::IgnoreNonFinal
                        | WebhookDecision::MarkFailed => {
                            // Defensive fallback: terminal unpaid payments never hit ConfirmPayment.
                            tx.commit().await?;
                        }
                    }
                }
                Ok(resp) if resp.return_code == ZALOPAY_RETURN_FAIL => {
                    // Conclusive unpaid/failed at ZaloPay -> mark final and stop sweeping.
                    sqlx::query(
                        r#"
                        UPDATE payments
                        SET provider_final_status = $1,
                            provider_next_check_at = NULL,
                            provider_last_query_return_code = $2,
                            provider_last_query_is_processing = $3,
                            updated_at = NOW()
                        WHERE id = $4 AND provider_final_status IS NULL
                        "#,
                    )
                    .bind(PROVIDER_FINAL_STATUS_NOT_PAID)
                    .bind(last_rc)
                    .bind(last_is_proc)
                    .bind(row.id)
                    .execute(&self.pool)
                    .await?;
                    stats.concluded_not_paid += 1;
                    info!(
                        payment_id = %row.id,
                        app_trans_id = %row.provider_order_code,
                        sub_return_code = resp.sub_return_code,
                        "ZaloPay late sweep concluded payment not_paid (return_code=2); stopped sweeping"
                    );
                }
                res if window_exhausted => {
                    // p5: Finite 24h window elapsed without return_code=1/2.
                    // Persist `(provider_last_query_return_code, provider_last_query_is_processing)`
                    // in Postgres and decide strictly from the persisted tuple (zero in-memory state):
                    // - `return_code=3, is_processing=false` -> buyer abandoned unpaid order ->
                    //   conclude `not_paid` with INFO log, do NOT enqueue `reconciliation_queue`.
                    // - `is_processing=true`, unknown return_code, or network error -> escalate to
                    //   `reconciliation_queue` + `provider_final_status = 'manual_review'` + ERROR log.
                    let query_err_detail = res.err().map(|e| e.to_string());
                    let mut tx = self.pool.begin().await?;
                    let current_final: Option<String> = sqlx::query_scalar(
                        "SELECT provider_final_status FROM payments WHERE id = $1 FOR UPDATE",
                    )
                    .bind(row.id)
                    .fetch_optional(&mut *tx)
                    .await?
                    .flatten();

                    if current_final.is_none() {
                        match decide_zalopay_window_exhausted(last_rc, last_is_proc) {
                            ZaloPayWindowExhaustedDecision::ConcludeNotPaid => {
                                sqlx::query(
                                    r#"
                                    UPDATE payments
                                    SET provider_final_status = $1,
                                        provider_next_check_at = NULL,
                                        provider_last_query_return_code = $2,
                                        provider_last_query_is_processing = $3,
                                        updated_at = NOW()
                                    WHERE id = $4 AND provider_final_status IS NULL
                                    "#,
                                )
                                .bind(PROVIDER_FINAL_STATUS_NOT_PAID)
                                .bind(last_rc)
                                .bind(last_is_proc)
                                .bind(row.id)
                                .execute(&mut *tx)
                                .await?;
                                tx.commit().await?;
                                stats.concluded_not_paid += 1;
                                info!(
                                    payment_id = %row.id,
                                    order_id = %row.order_id,
                                    order_group_id = %row.order_group_id,
                                    app_trans_id = %row.provider_order_code,
                                    last_return_code = last_rc,
                                    last_is_processing = last_is_proc,
                                    attempts = new_attempts,
                                    window_hours = window.num_hours(),
                                    "ZaloPay late-payment sweep exhausted finite window on unpaid order (return_code=3, is_processing=false); concluded not_paid"
                                );
                            }
                            ZaloPayWindowExhaustedDecision::EscalateManualReview => {
                                let unresolved_tx_id =
                                    format!("zalopay-unresolved:{}", row.provider_order_code);
                                enqueue_reconciliation_item_tx(
                                    &mut tx,
                                    None,
                                    &row.provider,
                                    &unresolved_tx_id,
                                    Some(row.id),
                                    Some(&row.provider_order_code),
                                    Some(row.amount_vnd),
                                    0,
                                    "zalopay_late_sweep_window_exhausted",
                                    Some(now),
                                    "reconciliation",
                                    None,
                                )
                                .await?;
                                sqlx::query(
                                    r#"
                                    UPDATE payments
                                    SET provider_final_status = $1,
                                        provider_next_check_at = NULL,
                                        provider_last_query_return_code = $2,
                                        provider_last_query_is_processing = $3,
                                        updated_at = NOW()
                                    WHERE id = $4 AND provider_final_status IS NULL
                                    "#,
                                )
                                .bind(PROVIDER_FINAL_STATUS_MANUAL_REVIEW)
                                .bind(last_rc)
                                .bind(last_is_proc)
                                .bind(row.id)
                                .execute(&mut *tx)
                                .await?;
                                tx.commit().await?;
                                stats.escalated_manual_review += 1;
                                error!(
                                    payment_id = %row.id,
                                    order_id = %row.order_id,
                                    order_group_id = %row.order_group_id,
                                    app_trans_id = %row.provider_order_code,
                                    last_return_code = last_rc,
                                    last_is_processing = last_is_proc,
                                    error = query_err_detail.as_deref(),
                                    attempts = new_attempts,
                                    window_hours = window.num_hours(),
                                    "ZaloPay late-payment sweep exhausted finite window without unpaid conclusion; escalated to reconciliation_queue (manual_review)"
                                );
                            }
                        }
                    } else {
                        tx.commit().await?;
                    }
                }
                Ok(resp) => {
                    // Inside finite window: never conclude early (including `3, is_processing=false`);
                    // persist the latest observation to Postgres and retry on exponential backoff.
                    let retry_delay = zalopay_late_sweep_backoff(new_attempts, base_backoff_secs);
                    sqlx::query(
                        r#"
                        UPDATE payments
                        SET provider_next_check_at = $1,
                            provider_last_query_return_code = $2,
                            provider_last_query_is_processing = $3,
                            updated_at = NOW()
                        WHERE id = $4 AND provider_final_status IS NULL
                        "#,
                    )
                    .bind(now + retry_delay)
                    .bind(last_rc)
                    .bind(last_is_proc)
                    .bind(row.id)
                    .execute(&self.pool)
                    .await?;
                    stats.retried += 1;
                    if resp.return_code == ZALOPAY_RETURN_PROCESSING && !resp.is_processing {
                        info!(
                            payment_id = %row.id,
                            app_trans_id = %row.provider_order_code,
                            return_code = resp.return_code,
                            is_processing = resp.is_processing,
                            attempts = new_attempts,
                            next_retry_secs = retry_delay.num_seconds(),
                            "ZaloPay late sweep saw unpaid order inside finite window; scheduled exponential backoff retry"
                        );
                    } else {
                        warn!(
                            payment_id = %row.id,
                            app_trans_id = %row.provider_order_code,
                            return_code = resp.return_code,
                            is_processing = resp.is_processing,
                            attempts = new_attempts,
                            next_retry_secs = retry_delay.num_seconds(),
                            "ZaloPay late sweep got non-final return_code; scheduled exponential backoff retry"
                        );
                    }
                }
                Err(e) => {
                    // Transient network/timeout/CB error inside finite window -> clear stale
                    // persisted query state to NULL and schedule exponential backoff retry.
                    let retry_delay = zalopay_late_sweep_backoff(new_attempts, base_backoff_secs);
                    sqlx::query(
                        r#"
                        UPDATE payments
                        SET provider_next_check_at = $1,
                            provider_last_query_return_code = NULL,
                            provider_last_query_is_processing = NULL,
                            updated_at = NOW()
                        WHERE id = $2 AND provider_final_status IS NULL
                        "#,
                    )
                    .bind(now + retry_delay)
                    .bind(row.id)
                    .execute(&self.pool)
                    .await?;
                    stats.retried += 1;
                    warn!(
                        payment_id = %row.id,
                        app_trans_id = %row.provider_order_code,
                        attempts = new_attempts,
                        next_retry_secs = retry_delay.num_seconds(),
                        error = %e,
                        "ZaloPay late sweep /v2/query transport error; scheduled exponential backoff retry"
                    );
                }
            }
        }

        Ok(stats)
    }

    /// Returns the canonical `reconciliation_runs.run_type` for the active VietQR mode
    /// (`"payos"` when `VIETQR_MODE=payos`, `"vietqr"` for SePay/mock).
    pub fn online_vietqr_run_type(&self) -> &'static str {
        match self.vietqr.mode() {
            VietQrMode::PayOs => "payos",
            VietQrMode::Sepay | VietQrMode::Mock | VietQrMode::Shop => "vietqr",
        }
    }

    /// Returns VN dates >= `since_date` that already have a `completed` (or recently started
    /// `running`) unfiltered reconciliation run for `run_type` (UC-PAY07 7-day backfill).
    pub async fn list_completed_or_active_reconciliation_dates(
        &self,
        run_type: &str,
        since_date: NaiveDate,
    ) -> Result<HashSet<NaiveDate>> {
        let rows: Vec<NaiveDate> = sqlx::query_scalar(
            r#"
            SELECT DISTINCT run_date
            FROM reconciliation_runs
            WHERE run_type = $1
              AND sales_channel = ''
              AND run_date >= $2
              AND (
                  status = 'completed'
                  OR (status = 'running' AND created_at > NOW() - INTERVAL '10 minutes')
              )
            "#,
        )
        .bind(run_type)
        .bind(since_date)
        .fetch_all(&self.pool)
        .await?;
        Ok(rows.into_iter().collect())
    }

    /// Runs daily reconciliation comparing local VietQR payments vs provider feed (UC-PAY07 / PAY-B8):
    /// - `VietQrMode::Mock`: reads recorded provider transactions from `webhook_events` (`run_type = 'vietqr'`).
    /// - `VietQrMode::Sepay`: pulls paginated bank statement feed (`run_type = 'vietqr'`).
    /// - `VietQrMode::PayOs`: payOS lacks a batch list API, so queries each payment-request of the VN day
    ///   via `GET /v2/payment-requests/{orderCode}` (`run_type = 'payos'`).
    /// - Evaluates `run_date` strictly in `Asia/Ho_Chi_Minh` (`vn_day_utc_bounds`), rejecting future dates (400).
    /// - On ANY error after creating the `reconciliation_runs` row, transitions `status = 'failed'` (P1-1).
    pub async fn run_reconciliation(
        &self,
        run_date: NaiveDate,
        channel_filter: Option<SalesChannel>,
    ) -> Result<ReconciliationReport> {
        let today_vn = vn_today(Utc::now());
        if run_date > today_vn {
            return Err(PaymentError::Validation(format!(
                "reconciliation date {run_date} cannot be in the future (today in Asia/Ho_Chi_Minh is {today_vn})"
            )));
        }

        let effective_vietqr = self.effective_vietqr().await?;
        let provider_name = effective_vietqr.mode().as_str().to_string();
        let run_type = match effective_vietqr.mode() {
            VietQrMode::PayOs => "payos",
            VietQrMode::Sepay | VietQrMode::Mock | VietQrMode::Shop => "vietqr",
        };
        let filter_str = channel_filter.map(SalesChannel::as_str).unwrap_or("");
        let run_id: Uuid = sqlx::query_scalar(
            r#"
            INSERT INTO reconciliation_runs (provider, run_date, status, run_type, sales_channel)
            VALUES ($1, $2, 'running', $3, $4)
            RETURNING id
            "#,
        )
        .bind(&provider_name)
        .bind(run_date)
        .bind(run_type)
        .bind(filter_str)
        .fetch_one(&self.pool)
        .await?;

        let run_res = async {
            let provider_txs: Vec<ProviderTransaction> = match effective_vietqr.mode() {
                // Shop mode has no platform feed; webhooks recorded before the switch still count.
                VietQrMode::Mock | VietQrMode::Shop => {
                    self.load_mock_provider_transactions_for_vn_date(run_date)
                        .await?
                }
                VietQrMode::Sepay => effective_vietqr
                    .list_provider_transactions(run_date)
                    .await?
                    .into_iter()
                    .filter(|ptx| utc_to_vn_date(ptx.occurred_at) == run_date)
                    .collect(),
                VietQrMode::PayOs => {
                    self.collect_payos_transactions_for_vn_date(&effective_vietqr, run_date)
                        .await?
                }
            };
            self.execute_online_reconciliation_run(
                run_id,
                "VIETQR",
                &provider_name,
                run_date,
                channel_filter,
                provider_txs,
                None,
            )
            .await
        }
        .await;

        match run_res {
            Ok(report) => Ok(report),
            Err(err) => {
                let _ = sqlx::query(
                    "UPDATE reconciliation_runs SET status = 'failed', completed_at = NOW() WHERE id = $1 AND status = 'running'",
                )
                .bind(run_id)
                .execute(&self.pool)
                .await;
                warn!(
                    run_id = %run_id,
                    provider = %provider_name,
                    run_type = run_type,
                    run_date = %run_date,
                    error = %err,
                    "reconciliation run failed; marked status='failed'"
                );
                Err(err)
            }
        }
    }

    /// Runs daily online reconciliation for ZaloPay (`run_type = 'zalopay'`, UC-PAY07).
    /// Queries each ZaloPay payment of the VN calendar day via `/v2/query` (mock engine in
    /// `ZaloPayMode::Mock`, HTTP `/v2/query` in `ZaloPayMode::Sandbox`), reusing the exact same
    /// auto-heal, late-refund, amount-mismatch queue, and missing-provider classification engine.
    pub async fn run_zalopay_reconciliation(
        &self,
        run_date: NaiveDate,
        channel_filter: Option<SalesChannel>,
    ) -> Result<ReconciliationReport> {
        let today_vn = vn_today(Utc::now());
        if run_date > today_vn {
            return Err(PaymentError::Validation(format!(
                "reconciliation date {run_date} cannot be in the future (today in Asia/Ho_Chi_Minh is {today_vn})"
            )));
        }

        let effective_zalopay = self.effective_zalopay().await?;
        let provider_name = effective_zalopay.mode().provider_name().to_string();
        let filter_str = channel_filter.map(SalesChannel::as_str).unwrap_or("");
        let run_id: Uuid = sqlx::query_scalar(
            r#"
            INSERT INTO reconciliation_runs (provider, run_date, status, run_type, sales_channel)
            VALUES ($1, $2, 'running', 'zalopay', $3)
            RETURNING id
            "#,
        )
        .bind(&provider_name)
        .bind(run_date)
        .bind(filter_str)
        .fetch_one(&self.pool)
        .await?;

        let run_res = async {
            let zalopay_app_id = effective_zalopay.effective_app_id().ok();
            let provider_txs = self
                .collect_zalopay_transactions_for_vn_date(&effective_zalopay, run_date)
                .await?;
            self.execute_online_reconciliation_run(
                run_id,
                "ZALOPAY",
                &provider_name,
                run_date,
                channel_filter,
                provider_txs,
                zalopay_app_id,
            )
            .await
        }
        .await;

        match run_res {
            Ok(report) => Ok(report),
            Err(err) => {
                let _ = sqlx::query(
                    "UPDATE reconciliation_runs SET status = 'failed', completed_at = NOW() WHERE id = $1 AND status = 'running'",
                )
                .bind(run_id)
                .execute(&self.pool)
                .await;
                warn!(
                    run_id = %run_id,
                    provider = %provider_name,
                    run_type = "zalopay",
                    run_date = %run_date,
                    error = %err,
                    "ZaloPay reconciliation run failed; marked status='failed'"
                );
                Err(err)
            }
        }
    }

    /// Queries each local `VIETQR` payment of `run_date` (Asia/Ho_Chi_Minh) against payOS
    /// `GET /v2/payment-requests/{orderCode}` because payOS provides no daily statement listing API.
    async fn collect_payos_transactions_for_vn_date(
        &self,
        adapter: &VietQrAdapter,
        run_date: NaiveDate,
    ) -> Result<Vec<ProviderTransaction>> {
        let (start_utc, end_utc) = vn_day_utc_bounds(run_date);
        let day_payments = sqlx::query_as::<_, PaymentRecord>(
            r#"
            SELECT * FROM payments
            WHERE method = 'VIETQR'
              AND amount_vnd > 0
              AND (
                  (paid_at >= $1 AND paid_at < $2)
                  OR (created_at >= $1 AND created_at < $2)
              )
            ORDER BY created_at ASC, id ASC
            "#,
        )
        .bind(start_utc)
        .bind(end_utc)
        .fetch_all(&self.pool)
        .await?;

        let mut seen_tx_ids: HashSet<String> = HashSet::new();
        let mut out = Vec::new();
        for p in &day_payments {
            if let Some(ptx) = adapter.check_payment_status(&p.provider_order_code).await? {
                if seen_tx_ids.insert(ptx.provider_tx_id.clone()) {
                    out.push(ptx);
                }
            }
        }
        Ok(out)
    }

    /// Queries each local `ZALOPAY` payment of `run_date` (Asia/Ho_Chi_Minh) via ZaloPay `/v2/query`.
    async fn collect_zalopay_transactions_for_vn_date(
        &self,
        adapter: &ZaloPayAdapter,
        run_date: NaiveDate,
    ) -> Result<Vec<ProviderTransaction>> {
        let (start_utc, end_utc) = vn_day_utc_bounds(run_date);
        let day_payments = sqlx::query_as::<_, PaymentRecord>(
            r#"
            SELECT * FROM payments
            WHERE method = 'ZALOPAY'
              AND amount_vnd > 0
              AND (
                  (paid_at >= $1 AND paid_at < $2)
                  OR (created_at >= $1 AND created_at < $2)
              )
            ORDER BY created_at ASC, id ASC
            "#,
        )
        .bind(start_utc)
        .bind(end_utc)
        .fetch_all(&self.pool)
        .await?;

        let mut seen_tx_ids: HashSet<String> = HashSet::new();
        let mut out = Vec::new();
        for p in &day_payments {
            let resp = adapter.query_order(&p.provider_order_code).await?;
            if resp.return_code == ZALOPAY_RETURN_SUCCESS {
                if resp.zp_trans_id <= 0 || resp.amount <= 0 {
                    return Err(PaymentError::Provider(format!(
                        "zalopay query_order returned incomplete paid metadata for {} (zp_trans_id={}, amount={})",
                        p.provider_order_code, resp.zp_trans_id, resp.amount
                    )));
                }
                let occurred_at = resp
                    .normalized_server_time()
                    .ok()
                    .flatten()
                    .or(p.paid_at)
                    .unwrap_or(p.created_at);
                let ptx = ProviderTransaction::new(
                    resp.zp_trans_id.to_string(),
                    p.provider_order_code.clone(),
                    resp.amount,
                    "succeeded".to_string(),
                    occurred_at,
                )?;
                if seen_tx_ids.insert(ptx.provider_tx_id.clone()) {
                    out.push(ptx);
                }
            }
        }
        Ok(out)
    }

    #[allow(clippy::too_many_arguments)]
    async fn execute_online_reconciliation_run(
        &self,
        run_id: Uuid,
        target_method: &str,
        provider_name: &str,
        run_date: NaiveDate,
        channel_filter: Option<SalesChannel>,
        provider_txs: Vec<ProviderTransaction>,
        zalopay_app_id: Option<i32>,
    ) -> Result<ReconciliationReport> {
        let (start_utc, end_utc) = vn_day_utc_bounds(run_date);

        // Manager review P2-3 (cross-midnight) + independent review P2-1 & P3-3:
        // 1. Look up local payments matching the provider feed by `provider_tx_id` or
        //    `provider_order_code` WITHOUT restricting `created_at`.
        // 2. For `missing_provider`, check BOTH `succeeded` and `refunded` payments
        //    using an index-aligned split predicate.
        let feed_tx_ids: Vec<String> = provider_txs
            .iter()
            .map(|t| t.provider_tx_id.clone())
            .filter(|s| !s.is_empty())
            .collect();
        let feed_order_codes: Vec<String> = provider_txs
            .iter()
            .map(|t| t.provider_order_code.trim().to_string())
            .filter(|s| !s.is_empty())
            .collect();

        let matched_candidates = if feed_tx_ids.is_empty() && feed_order_codes.is_empty() {
            Vec::new()
        } else {
            sqlx::query_as::<_, PaymentRecord>(
                r#"
                SELECT * FROM payments
                WHERE method = $1
                  AND provider <> 'shop_direct'
                  AND amount_vnd > 0
                  AND (
                      provider_tx_id = ANY($2)
                      OR provider_order_code = ANY($3)
                  )
                "#,
            )
            .bind(target_method)
            .bind(&feed_tx_ids)
            .bind(&feed_order_codes)
            .fetch_all(&self.pool)
            .await?
        };

        let local_paid_payments = sqlx::query_as::<_, PaymentRecord>(
            r#"
            SELECT * FROM payments
            WHERE method = $1
              AND provider <> 'shop_direct'
              AND amount_vnd > 0
              AND status IN ('succeeded', 'refunded')
              AND (
                  (paid_at >= $2 AND paid_at < $3)
                  OR (paid_at IS NULL AND created_at >= $2 AND created_at < $3)
              )
            "#,
        )
        .bind(target_method)
        .bind(start_utc)
        .bind(end_utc)
        .fetch_all(&self.pool)
        .await?;

        let mut by_tx_id: HashMap<String, &PaymentRecord> = HashMap::new();
        let mut by_order_code: HashMap<String, &PaymentRecord> = HashMap::new();
        for p in &matched_candidates {
            if let Some(ref ptx) = p.provider_tx_id {
                by_tx_id.insert(ptx.clone(), p);
            }
            by_order_code.insert(p.provider_order_code.clone(), p);
        }

        // Deterministic sort by `(order_group_id, payment_id, provider_tx_id)` (review2-P P2-5).
        let mut ordered_txs: Vec<(&ProviderTransaction, Option<&PaymentRecord>)> = provider_txs
            .iter()
            .map(|ptx| {
                let local_opt = by_tx_id
                    .get(&ptx.provider_tx_id)
                    .copied()
                    .or_else(|| by_order_code.get(&ptx.provider_order_code).copied());
                (ptx, local_opt)
            })
            .collect();
        ordered_txs.sort_by(|(a_tx, a_loc), (b_tx, b_loc)| {
            let a_key = a_loc.map(|p| (p.order_group_id.as_str(), p.id));
            let b_key = b_loc.map(|p| (p.order_group_id.as_str(), p.id));
            a_key
                .cmp(&b_key)
                .then_with(|| a_tx.provider_tx_id.cmp(&b_tx.provider_tx_id))
        });

        let mut matched_payment_ids: HashSet<Uuid> = HashSet::new();
        let mut matched_count = 0_i32;
        let mut missing_local_count = 0_i32;
        let mut missing_provider_count = 0_i32;
        let mut amount_mismatch_count = 0_i32;
        let mut auto_healed_count = 0_i32;
        let mut items = Vec::new();
        let mut fast_path_matched: Vec<FastPathMatchedItem> = Vec::new();

        for (ptx, local_opt) in ordered_txs {
            if let Some(local) = local_opt {
                if !reconciliation_channel_matches(&local.sales_channel, channel_filter) {
                    continue;
                }
            } else if channel_filter.is_some() {
                // Provider-only transactions have no local channel; report only on unfiltered runs.
                continue;
            }

            // Fast path (L-02): settled local payment already exact-matched on `provider_tx_id`
            // and `amount_vnd` needs no per-item lock/transaction and writes no ledger entries;
            // defer its `matched` row to the single batch commit at the end of the run.
            if let Some(local) = local_opt {
                if is_fast_path_reconciliation_match(local, ptx) {
                    let local_ch = ChannelAttribution::from_db(
                        &local.sales_channel,
                        &local.storefront_shop_id,
                    );
                    matched_payment_ids.insert(local.id);
                    matched_count += 1;
                    fast_path_matched.push(FastPathMatchedItem {
                        payment_id: local.id,
                        provider_tx_id: ptx.provider_tx_id.clone(),
                        amount_vnd: local.amount_vnd,
                        sales_channel: local_ch.sales_channel.as_str().to_string(),
                        storefront_shop_id: local_ch.storefront_shop_id,
                    });
                    continue;
                }
            }

            let mut tx = self.pool.begin().await?;
            // P0-1: Serialize per provider_tx_id BEFORE acquiring payment group locks.
            lock_provider_tx_xact(&mut tx, &ptx.provider_tx_id).await?;

            match local_opt {
                None => {
                    let acct =
                        check_provider_tx_accounting_tx(&mut tx, &ptx.provider_tx_id).await?;
                    if acct.is_accounted() {
                        matched_count += 1;
                        items.push(
                            insert_reconciliation_item(
                                &mut tx,
                                run_id,
                                "matched",
                                None,
                                Some(&ptx.provider_tx_id),
                                None,
                                Some(ptx.amount_vnd),
                                "Đã hạch toán qua đối soát thủ công hoặc hoàn tiền",
                                "",
                                "",
                            )
                            .await?,
                        );
                    } else {
                        missing_local_count += 1;
                        items.push(
                            insert_reconciliation_item(
                                &mut tx,
                                run_id,
                                "missing_local",
                                None,
                                Some(&ptx.provider_tx_id),
                                None,
                                Some(ptx.amount_vnd),
                                "Có trên sao kê cổng thanh toán nhưng thiếu giao dịch trên hệ thống",
                                "",
                                "",
                            )
                            .await?,
                        );
                        // P2-3(a): Enqueue missing_local into manual reconciliation_queue.
                        let order_ref = if ptx.provider_order_code.trim().is_empty() {
                            None
                        } else {
                            Some(ptx.provider_order_code.as_str())
                        };
                        enqueue_reconciliation_item_tx(
                            &mut tx,
                            None,
                            provider_name,
                            &ptx.provider_tx_id,
                            None,
                            order_ref,
                            None,
                            ptx.amount_vnd,
                            "reconciliation_missing_local",
                            Some(ptx.occurred_at),
                            "reconciliation",
                            None,
                        )
                        .await?;
                    }
                    tx.commit().await?;
                }
                Some(local) => {
                    // P1-4 / P1-5 / P2-5: lock ONLY this payment's checkout group in ascending id
                    // order inside a short per-item transaction.
                    let group =
                        lock_payment_group_tx(&mut tx, &local.order_id, &local.order_group_id)
                            .await?;
                    let current = group
                        .iter()
                        .find(|p| p.id == local.id)
                        .cloned()
                        .unwrap_or_else(|| local.clone());
                    let local_ch = ChannelAttribution::from_db(
                        &current.sales_channel,
                        &current.storefront_shop_id,
                    );

                    // P0-1 & P2-2: If this provider_tx_id is ALREADY accounted for (recorded on a
                    // payment, finalized assigned/refunded in reconciliation_queue, or refunded
                    // via late-webhook/recon-refund/recon-overpay), skip all gateway_clearing writes
                    // and classify as matched instead of repeating amount_mismatch or double-booking.
                    let acct =
                        check_provider_tx_accounting_tx(&mut tx, &ptx.provider_tx_id).await?;
                    if acct.is_accounted() {
                        let matches_local_confirmed_tx =
                            current.provider_tx_id.as_deref() == Some(ptx.provider_tx_id.as_str());
                        if matches_local_confirmed_tx
                            || !matches!(current.status.as_str(), "succeeded" | "refunded")
                        {
                            matched_payment_ids.insert(local.id);
                        }
                        matched_count += 1;
                        let detail =
                            if matches_local_confirmed_tx && current.amount_vnd == ptx.amount_vnd {
                                "Khớp giao dịch"
                            } else {
                                "Đã hạch toán (đối soát thủ công hoặc hoàn tiền)"
                            };
                        items.push(
                            insert_reconciliation_item(
                                &mut tx,
                                run_id,
                                "matched",
                                Some(current.id),
                                Some(&ptx.provider_tx_id),
                                Some(current.amount_vnd),
                                Some(ptx.amount_vnd),
                                detail,
                                local_ch.sales_channel.as_str(),
                                &local_ch.storefront_shop_id,
                            )
                            .await?,
                        );
                        tx.commit().await?;
                        continue;
                    }

                    let order_already_succeeded =
                        has_conflicting_succeeded_payment(&group, &current);
                    let has_cancelled_alloc =
                        has_cancelled_allocation_tx(&mut tx, current.id).await?;

                    let decision = decide_reconciliation_match_action(
                        &current.status,
                        current.amount_vnd,
                        ptx.amount_vnd,
                        current.provider_tx_id.as_deref(),
                        &ptx.provider_tx_id,
                        order_already_succeeded,
                        has_cancelled_alloc,
                    );

                    // Do not let a duplicate transfer (`TX-2` != `current.provider_tx_id`) mask
                    // a missing original `TX-1` for an already-succeeded/refunded payment (P2-6).
                    if !(decision == ReconciliationDecision::LatePaymentRefund
                        && matches!(current.status.as_str(), "succeeded" | "refunded"))
                    {
                        matched_payment_ids.insert(local.id);
                    }

                    let mut healed_sse: Vec<PaymentRecord> = Vec::new();
                    let mut healed_direct_originals: Vec<(Uuid, String)> = Vec::new();

                    match decision {
                        ReconciliationDecision::AmountMismatch => {
                            amount_mismatch_count += 1;
                            items.push(
                                insert_reconciliation_item(
                                    &mut tx,
                                    run_id,
                                    "amount_mismatch",
                                    Some(current.id),
                                    Some(&ptx.provider_tx_id),
                                    Some(current.amount_vnd),
                                    Some(ptx.amount_vnd),
                                    "amount mismatch between local payment and provider",
                                    local_ch.sales_channel.as_str(),
                                    &local_ch.storefront_shop_id,
                                )
                                .await?,
                            );

                            enqueue_reconciliation_item_tx(
                                &mut tx,
                                None,
                                provider_name,
                                &ptx.provider_tx_id,
                                Some(current.id),
                                Some(&current.order_id),
                                Some(current.amount_vnd),
                                ptx.amount_vnd,
                                "reconciliation_amount_mismatch",
                                Some(ptx.occurred_at),
                                "reconciliation",
                                None,
                            )
                            .await?;
                        }
                        ReconciliationDecision::AutoHealAndMatch => {
                            match confirm_online_or_topup_payment_tx(
                                &mut tx,
                                &current,
                                &ptx.provider_tx_id,
                                Some(ptx.occurred_at),
                                None,
                                "reconciliation",
                                Some("auto_closed:reconciliation_auto_heal"),
                                &current.trace_id,
                                &self.metrics,
                            )
                            .await?
                            {
                                OnlineConfirmOutcome::Confirmed {
                                    payment: healed,
                                    original_payment,
                                } => {
                                    if original_payment.is_none()
                                        && !is_reconciliation_topup_payment(&healed)
                                    {
                                        healed_direct_originals
                                            .push((healed.id, healed.trace_id.clone()));
                                    }
                                    healed_sse.push(healed);
                                    if let Some(orig) = original_payment {
                                        healed_sse.push(*orig);
                                    }
                                    auto_healed_count += 1;
                                    matched_count += 1;
                                    items.push(
                                        insert_reconciliation_item(
                                            &mut tx,
                                            run_id,
                                            "matched",
                                            Some(current.id),
                                            Some(&ptx.provider_tx_id),
                                            Some(current.amount_vnd),
                                            Some(ptx.amount_vnd),
                                            "Hệ thống tự đồng bộ giao dịch bị thiếu thông báo từ cổng thanh toán",
                                            local_ch.sales_channel.as_str(),
                                            &local_ch.storefront_shop_id,
                                        )
                                        .await?,
                                    );
                                }
                                OnlineConfirmOutcome::TopupRejected {
                                    topup_payment,
                                    reason,
                                } => {
                                    healed_sse.push(topup_payment);
                                    amount_mismatch_count += 1;
                                    let recon_note = if reason == "topup_order_already_paid" {
                                        "Tiền chuyển bù đến sau khi giao dịch gốc đã thanh toán đủ; đã chuyển sang hàng đợi đối soát"
                                    } else {
                                        "Tiền chuyển bù đến sau khi đơn hàng gốc đã hủy; đã chuyển sang hàng đợi đối soát"
                                    };
                                    items.push(
                                        insert_reconciliation_item(
                                            &mut tx,
                                            run_id,
                                            "amount_mismatch",
                                            Some(current.id),
                                            Some(&ptx.provider_tx_id),
                                            Some(current.amount_vnd),
                                            Some(ptx.amount_vnd),
                                            recon_note,
                                            local_ch.sales_channel.as_str(),
                                            &local_ch.storefront_shop_id,
                                        )
                                        .await?,
                                    );
                                }
                            }
                        }
                        ReconciliationDecision::LatePaymentRefund => {
                            if is_reconciliation_topup_payment(&current) {
                                amount_mismatch_count += 1;
                                let reason =
                                    classify_late_topup_reason_tx(&mut tx, &current).await?;
                                enqueue_reconciliation_item_with_note_tx(
                                    &mut tx,
                                    None,
                                    provider_name,
                                    &ptx.provider_tx_id,
                                    Some(current.id),
                                    Some(&current.order_id),
                                    Some(current.amount_vnd),
                                    ptx.amount_vnd,
                                    reason,
                                    Some(ptx.occurred_at),
                                    "reconciliation",
                                    None,
                                    late_topup_queue_note(reason),
                                )
                                .await?;
                                let recon_note = if reason == "topup_order_already_paid" {
                                    "Tiền chuyển bù đến sau khi giao dịch gốc đã thanh toán đủ; đã chuyển sang hàng đợi đối soát"
                                } else {
                                    "Tiền chuyển bù đến sau khi đơn hàng gốc đã hủy; đã chuyển sang hàng đợi đối soát"
                                };
                                items.push(
                                    insert_reconciliation_item(
                                        &mut tx,
                                        run_id,
                                        "amount_mismatch",
                                        Some(current.id),
                                        Some(&ptx.provider_tx_id),
                                        Some(current.amount_vnd),
                                        Some(ptx.amount_vnd),
                                        recon_note,
                                        local_ch.sales_channel.as_str(),
                                        &local_ch.storefront_shop_id,
                                    )
                                    .await?,
                                );
                            } else {
                                let pending_next_status = if current.status == "pending" {
                                    Some(if has_cancelled_alloc {
                                        "cancelled"
                                    } else {
                                        "superseded"
                                    })
                                } else {
                                    None
                                };
                                record_late_payment_refund_tx(
                                    &mut tx,
                                    &current,
                                    &ptx.provider_tx_id,
                                    ptx.amount_vnd,
                                    pending_next_status,
                                    "auto_closed:reconciliation_late_refund",
                                    zalopay_app_id,
                                    &self.metrics,
                                )
                                .await?;
                                matched_count += 1;
                                items.push(
                                    insert_reconciliation_item(
                                        &mut tx,
                                        run_id,
                                        "matched",
                                        Some(current.id),
                                        Some(&ptx.provider_tx_id),
                                        Some(current.amount_vnd),
                                        Some(ptx.amount_vnd),
                                        "Thanh toán trễ, trùng lặp hoặc đơn hàng đã đóng; đã tự động tạo yêu cầu hoàn tiền",
                                        local_ch.sales_channel.as_str(),
                                        &local_ch.storefront_shop_id,
                                    )
                                    .await?,
                                );
                            }
                        }
                        _ => {
                            matched_count += 1;
                            items.push(
                                insert_reconciliation_item(
                                    &mut tx,
                                    run_id,
                                    "matched",
                                    Some(current.id),
                                    Some(&ptx.provider_tx_id),
                                    Some(current.amount_vnd),
                                    Some(ptx.amount_vnd),
                                    "Khớp giao dịch",
                                    local_ch.sales_channel.as_str(),
                                    &local_ch.storefront_shop_id,
                                )
                                .await?,
                            );
                        }
                    }

                    tx.commit().await?;
                    for h in &healed_sse {
                        self.emit_sse(h);
                    }
                    for (orig_pid, orig_trace) in healed_direct_originals {
                        self.cancel_awaiting_topup_after_original_paid(orig_pid, &orig_trace)
                            .await;
                    }
                }
            }
        }

        let mut tx = self.pool.begin().await?;
        if !fast_path_matched.is_empty() {
            let fast_items =
                insert_fast_path_matched_items_tx(&mut tx, run_id, &fast_path_matched).await?;
            items.extend(fast_items);
        }
        for local in &local_paid_payments {
            if !reconciliation_channel_matches(&local.sales_channel, channel_filter) {
                continue;
            }
            if !matched_payment_ids.contains(&local.id) {
                let local_ch =
                    ChannelAttribution::from_db(&local.sales_channel, &local.storefront_shop_id);
                missing_provider_count += 1;
                items.push(
                    insert_reconciliation_item(
                        &mut tx,
                        run_id,
                        "missing_provider",
                        Some(local.id),
                        local.provider_tx_id.as_deref(),
                        Some(local.amount_vnd),
                        None,
                        "Giao dịch đã thành công/hoàn tiền trên hệ thống nhưng thiếu trên sao kê cổng thanh toán",
                        local_ch.sales_channel.as_str(),
                        &local_ch.storefront_shop_id,
                    )
                    .await?,
                );
            }
        }

        let total_rows =
            matched_count + missing_local_count + missing_provider_count + amount_mismatch_count;
        let total_matched_vnd: i64 = items
            .iter()
            .filter(|it| it.classification == "matched")
            .fold(0_i64, |acc, it| {
                acc.saturating_add(it.provider_amount_vnd.or(it.local_amount_vnd).unwrap_or(0))
            });

        let run = sqlx::query_as::<_, ReconciliationRunRecord>(
            r#"
            UPDATE reconciliation_runs
            SET matched_count = $1,
                missing_local_count = $2,
                missing_provider_count = $3,
                amount_mismatch_count = $4,
                auto_healed_count = $5,
                total_rows = $6,
                total_matched_vnd = $7,
                status = 'completed',
                completed_at = NOW()
            WHERE id = $8
            RETURNING *
            "#,
        )
        .bind(matched_count)
        .bind(missing_local_count)
        .bind(missing_provider_count)
        .bind(amount_mismatch_count)
        .bind(auto_healed_count)
        .bind(total_rows)
        .bind(total_matched_vnd)
        .bind(run_id)
        .fetch_one(&mut *tx)
        .await?;

        tx.commit().await?;

        info!(
            run_id = %run.id,
            matched = run.matched_count,
            missing_local = run.missing_local_count,
            missing_provider = run.missing_provider_count,
            amount_mismatch = run.amount_mismatch_count,
            auto_healed = run.auto_healed_count,
            "reconciliation run completed"
        );

        Ok(ReconciliationReport { run, items })
    }

    /// Reads durable mock provider transactions from `webhook_events` for the given VN date (PAY-B8 / P3-1).
    /// Bounds SQL scan on `w.received_at` by `vn_day_utc_bounds(run_date)` ± 1 day before filtering exact `occurred_at`.
    async fn load_mock_provider_transactions_for_vn_date(
        &self,
        run_date: NaiveDate,
    ) -> Result<Vec<ProviderTransaction>> {
        let (start_utc, end_utc) = vn_day_utc_bounds(run_date);
        let rows = sqlx::query(
            r#"
            SELECT
                w.provider_tx_id,
                w.amount_vnd,
                w.order_ref,
                w.raw_payload,
                w.received_at,
                p.provider_order_code AS payment_order_code
            FROM webhook_events w
            LEFT JOIN payments p ON p.id = w.payment_id
            WHERE w.signature_verified = TRUE
              AND LOWER(w.provider) NOT LIKE 'zalopay%'
              AND w.provider <> 'shop_direct'
              AND (p.id IS NULL OR p.method = 'VIETQR')
              AND w.amount_vnd > 0
              AND w.received_at >= $1 - INTERVAL '1 day'
              AND w.received_at < $2 + INTERVAL '1 day'
              AND COALESCE(LOWER(w.raw_payload->>'status'), 'succeeded')
                  NOT IN ('failed', 'cancelled', 'canceled', 'expired')
            ORDER BY w.received_at ASC
            "#,
        )
        .bind(start_utc)
        .bind(end_utc)
        .fetch_all(&self.pool)
        .await?;

        let mut out = Vec::new();
        for row in rows {
            let provider_tx_id: String = row.try_get("provider_tx_id")?;
            let amount_vnd: i64 = row.try_get("amount_vnd")?;
            let order_ref: Option<String> = row.try_get("order_ref")?;
            let raw_payload: serde_json::Value = row.try_get("raw_payload")?;
            let received_at: chrono::DateTime<Utc> = row.try_get("received_at")?;
            let payment_order_code: Option<String> = row.try_get("payment_order_code")?;

            let occurred_at = extract_occurred_at_from_json(&raw_payload).unwrap_or(received_at);
            if utc_to_vn_date(occurred_at) != run_date {
                continue;
            }

            let provider_order_code = payment_order_code
                .filter(|s| !s.trim().is_empty())
                .or_else(|| {
                    serde_json::from_value::<IncomingWebhookPayload>(raw_payload.clone())
                        .ok()
                        .and_then(|p| p.extracted_order_code())
                })
                .or(order_ref)
                .unwrap_or_default();

            if let Ok(ptx) = ProviderTransaction::new(
                provider_tx_id,
                provider_order_code,
                amount_vnd,
                "succeeded".to_string(),
                occurred_at,
            ) {
                out.push(ptx);
            }
        }
        Ok(out)
    }

    /// Imports a carrier COD settlement CSV batch row-by-row (E20 / E20-bis):
    /// - Records a `reconciliation_runs` row with `run_type = 'cod_file'` and `file_sha256`
    ///   (NEVER skips re-importing based on `file_sha256`: re-uploading after `order.delivered`
    ///   must reconcile previously `not_delivered` rows and auto-close their queue entries).
    /// - Processes each row in its OWN short transaction serialized via
    ///   `lock_provider_tx_xact("cod:<carrier>:<tracking>")` + `FOR UPDATE` on matching COD
    ///   `payment_shop_allocations` so one bad row never blocks others and concurrent imports
    ///   of the same file post strictly one ledger transaction per `(payment_id, order_id, shop_id)`.
    /// - Does NOT alter the `order.completed -> seller_pending` settlement flow.
    pub async fn import_cod_reconciliation(
        &self,
        input: ImportCodReconciliationInput,
    ) -> Result<ReconciliationReport> {
        let carrier_code = normalize_cod_carrier_code(&input.carrier_code)?;
        validate_cod_reconciliation_rows(&input.rows)?;
        let today_vn = vn_today(Utc::now());
        if input.run_date > today_vn {
            return Err(PaymentError::Validation(format!(
                "reconciliation date {} cannot be in the future (today in Asia/Ho_Chi_Minh is {today_vn})",
                input.run_date
            )));
        }

        let file_name = input.file_name.trim();
        let file_sha256 = input.file_sha256.trim();
        let created_by = input.created_by.trim();
        let total_rows = input.rows.len() as i32;

        let (run_id, run_created_at): (Uuid, DateTime<Utc>) = sqlx::query_as(
            r#"
            INSERT INTO reconciliation_runs (
                provider, run_date, status, run_type, file_sha256, file_name,
                total_rows, created_by
            )
            VALUES ($1, $2, 'running', 'cod_file', $3, $4, $5, $6)
            RETURNING id, created_at
            "#,
        )
        .bind(&carrier_code)
        .bind(input.run_date)
        .bind(file_sha256)
        .bind(file_name)
        .bind(total_rows)
        .bind(created_by)
        .fetch_one(&self.pool)
        .await?;

        // Run row processing in a detached-safe Tokio task so client/gateway cancellation
        // (dropping the tonic RPC future) never strands `reconciliation_runs.status = 'running'`.
        let svc = self.clone();
        let rows = input.rows;
        let handle = tokio::spawn(async move {
            svc.execute_cod_reconciliation_run(
                run_id,
                run_created_at,
                carrier_code,
                total_rows,
                rows,
            )
            .await
        });

        match handle.await {
            Ok(res) => res,
            Err(join_err) => {
                let _ = sqlx::query(
                    "UPDATE reconciliation_runs SET status = 'failed', completed_at = NOW() WHERE id = $1 AND status = 'running'",
                )
                .bind(run_id)
                .execute(&self.pool)
                .await;
                Err(PaymentError::Internal(format!(
                    "COD reconciliation task failed: {join_err}"
                )))
            }
        }
    }

    async fn execute_cod_reconciliation_run(
        &self,
        run_id: Uuid,
        run_created_at: DateTime<Utc>,
        carrier_code: String,
        total_rows: i32,
        rows: Vec<CodReconciliationRowInput>,
    ) -> Result<ReconciliationReport> {
        let mut matched_count = 0_i32;
        let mut already_reconciled_count = 0_i32;
        let mut missing_local_count = 0_i32;
        let mut amount_mismatch_count = 0_i32;
        let mut not_delivered_count = 0_i32;
        let mut total_matched_vnd = 0_i64;
        let mut items = Vec::with_capacity(rows.len());

        for (idx, row) in rows.iter().enumerate() {
            let line_number = if row.line_number > 0 {
                row.line_number
            } else {
                (idx as i32) + 1
            };
            match run_cod_row_with_deadlock_retry(
                COD_RECONCILE_DEADLOCK_MAX_RETRIES,
                std::time::Duration::from_millis(25),
                || {
                    self.process_single_cod_reconciliation_row(
                        run_id,
                        run_created_at,
                        &carrier_code,
                        line_number,
                        row,
                    )
                },
            )
            .await
            {
                Ok(CodRowOutcome::Matched { item, matched_vnd }) => {
                    matched_count += 1;
                    total_matched_vnd = total_matched_vnd.saturating_add(matched_vnd);
                    items.push(item);
                }
                Ok(CodRowOutcome::AlreadyReconciled(item)) => {
                    already_reconciled_count += 1;
                    items.push(item);
                }
                Ok(CodRowOutcome::MissingLocal(item)) => {
                    missing_local_count += 1;
                    items.push(item);
                }
                Ok(CodRowOutcome::AmountMismatch(item)) => {
                    amount_mismatch_count += 1;
                    items.push(item);
                }
                Ok(CodRowOutcome::NotDelivered(item)) => {
                    not_delivered_count += 1;
                    items.push(item);
                }
                Err(row_err) if row_err.is_pg_deadlock() => {
                    error!(
                        run_id = %run_id,
                        carrier = %carrier_code,
                        line_number = line_number,
                        tracking_code = %row.tracking_code.trim(),
                        error = %row_err,
                        "COD reconciliation row failed with PostgreSQL deadlock (40P01) after retries; failing run without recording fake missing_local/cod_row_error"
                    );
                    let _ = sqlx::query(
                        "UPDATE reconciliation_runs SET status = 'failed', completed_at = NOW() WHERE id = $1 AND status = 'running'",
                    )
                    .bind(run_id)
                    .execute(&self.pool)
                    .await;
                    return Err(row_err);
                }
                Err(row_err) => {
                    warn!(
                        run_id = %run_id,
                        carrier = %carrier_code,
                        line_number = line_number,
                        tracking_code = %row.tracking_code.trim(),
                        error = %row_err,
                        "isolated COD reconciliation row error; continuing remaining rows"
                    );
                    missing_local_count += 1;
                    let fallback_tx_id =
                        format!("cod:{carrier_code}:row-error:{run_id}:{line_number}");
                    let details = "Lỗi xử lý dòng dữ liệu; đã chuyển kiểm tra thủ công";
                    if let Ok(mut err_tx) = self.pool.begin().await {
                        let _ = enqueue_cod_reconciliation_item_tx(
                            &mut err_tx,
                            &carrier_code,
                            &fallback_tx_id,
                            row.tracking_code.trim(),
                            None,
                            (!row.order_code.trim().is_empty()).then_some(row.order_code.trim()),
                            None,
                            row.cod_amount_vnd,
                            "cod_row_error",
                            None,
                        )
                        .await;
                        if let Ok(rec) = insert_reconciliation_item_ext(
                            &mut err_tx,
                            run_id,
                            "missing_local",
                            None,
                            Some(&fallback_tx_id),
                            None,
                            Some(row.cod_amount_vnd),
                            details,
                            row.tracking_code.trim(),
                            row.order_code.trim(),
                            line_number,
                            "",
                            "",
                        )
                        .await
                        {
                            if err_tx.commit().await.is_ok() {
                                items.push(rec);
                                continue;
                            }
                        }
                    }
                    // If DB itself failed even to record the fallback error item, mark run failed.
                    let _ = sqlx::query(
                        "UPDATE reconciliation_runs SET status = 'failed', completed_at = NOW() WHERE id = $1 AND status = 'running'",
                    )
                    .bind(run_id)
                    .execute(&self.pool)
                    .await;
                    return Err(row_err);
                }
            }
        }

        let run = match sqlx::query_as::<_, ReconciliationRunRecord>(
            r#"
            UPDATE reconciliation_runs
            SET matched_count = $1,
                already_reconciled_count = $2,
                missing_local_count = $3,
                missing_provider_count = 0,
                amount_mismatch_count = $4,
                not_delivered_count = $5,
                total_rows = $6,
                total_matched_vnd = $7,
                status = 'completed',
                completed_at = NOW()
            WHERE id = $8
              AND status = 'running'
            RETURNING *
            "#,
        )
        .bind(matched_count)
        .bind(already_reconciled_count)
        .bind(missing_local_count)
        .bind(amount_mismatch_count)
        .bind(not_delivered_count)
        .bind(total_rows)
        .bind(total_matched_vnd)
        .bind(run_id)
        .fetch_optional(&self.pool)
        .await
        {
            Ok(Some(r)) => r,
            Ok(None) => {
                warn!(
                    run_id = %run_id,
                    carrier = %carrier_code,
                    total_rows = total_rows,
                    matched = matched_count,
                    already_reconciled = already_reconciled_count,
                    missing_local = missing_local_count,
                    amount_mismatch = amount_mismatch_count,
                    not_delivered = not_delivered_count,
                    total_matched_vnd = total_matched_vnd,
                    "COD reconciliation run was no longer 'running' at finalization (likely timed out to 'failed'); skipping overwrite to 'completed'"
                );
                let existing = sqlx::query_as::<_, ReconciliationRunRecord>(
                    "SELECT * FROM reconciliation_runs WHERE id = $1",
                )
                .bind(run_id)
                .fetch_optional(&self.pool)
                .await?
                .ok_or_else(|| {
                    PaymentError::NotFound(format!("reconciliation run {run_id} not found"))
                })?;
                return Ok(ReconciliationReport {
                    run: existing,
                    items,
                });
            }
            Err(err) => {
                let _ = sqlx::query(
                    "UPDATE reconciliation_runs SET status = 'failed', completed_at = NOW() WHERE id = $1 AND status = 'running'",
                )
                .bind(run_id)
                .execute(&self.pool)
                .await;
                return Err(err.into());
            }
        };

        info!(
            run_id = %run.id,
            carrier = %carrier_code,
            total_rows = run.total_rows,
            matched = run.matched_count,
            already_reconciled = run.already_reconciled_count,
            missing_local = run.missing_local_count,
            amount_mismatch = run.amount_mismatch_count,
            not_delivered = run.not_delivered_count,
            total_matched_vnd = run.total_matched_vnd,
            "COD file reconciliation run completed"
        );

        Ok(ReconciliationReport { run, items })
    }

    async fn process_single_cod_reconciliation_row(
        &self,
        run_id: Uuid,
        run_created_at: DateTime<Utc>,
        carrier_code: &str,
        line_number: i32,
        row: &CodReconciliationRowInput,
    ) -> Result<CodRowOutcome> {
        let tracking_code = row.tracking_code.trim();
        let order_code = row.order_code.trim();
        let delivered_at_raw = row.delivered_at.trim();
        let delivered_at = (!delivered_at_raw.is_empty())
            .then(|| parse_provider_timestamp(delivered_at_raw))
            .flatten();

        if tracking_code.is_empty() {
            let mut tx = self.pool.begin().await?;
            let invalid_tx_id = format!("cod:{carrier_code}:invalid:{run_id}:{line_number}");
            enqueue_cod_reconciliation_item_tx(
                &mut tx,
                carrier_code,
                &invalid_tx_id,
                "",
                None,
                (!order_code.is_empty()).then_some(order_code),
                None,
                row.cod_amount_vnd,
                "cod_invalid_row",
                delivered_at,
            )
            .await?;
            let item = insert_reconciliation_item_ext(
                &mut tx,
                run_id,
                "missing_local",
                None,
                Some(&invalid_tx_id),
                None,
                Some(row.cod_amount_vnd),
                "invalid row: tracking_code is empty",
                "",
                order_code,
                line_number,
                "",
                "",
            )
            .await?;
            tx.commit().await?;
            return Ok(CodRowOutcome::MissingLocal(item));
        }

        let cod_tx_id = cod_reconcile_provider_tx_id(carrier_code, tracking_code);
        let mut tx = self.pool.begin().await?;

        // Serialize concurrent imports / queue resolutions for this (carrier, tracking_code)
        // BEFORE locking payments / payment_shop_allocations so the global lock order remains
        // strictly acyclic (`provider_tx advisory -> payments -> payment_shop_allocations -> ledger_accounts`).
        lock_provider_tx_xact(&mut tx, &cod_tx_id).await?;

        // R1-pay-02: Discover matching COD payment groups read-only first, then lock `payments`
        // (`ORDER BY id ASC FOR UPDATE`) BEFORE locking `payment_shop_allocations` so FK checks
        // (`reconciliation_items` / `reconciliation_queue` -> `payments(id)`) never AB-BA deadlock
        // with concurrent `payments -> payment_shop_allocations` flows.
        let mut group_keys: Vec<(String, String)> = sqlx::query_as(
            r#"
            SELECT DISTINCT p.order_id, p.order_group_id
            FROM payment_shop_allocations a
            JOIN payments p ON p.id = a.payment_id
            WHERE p.method = 'COD'
              AND p.status <> 'superseded'
              AND a.tracking_code = $1
            "#,
        )
        .bind(tracking_code)
        .fetch_all(&mut *tx)
        .await?;

        // E20 fallback discovery: `order_code` is used ONLY when the COD allocation does not yet store a tracking_code.
        if group_keys.is_empty() && !order_code.is_empty() {
            group_keys = sqlx::query_as(
                r#"
                SELECT DISTINCT p.order_id, p.order_group_id
                FROM payment_shop_allocations a
                JOIN payments p ON p.id = a.payment_id
                WHERE p.method = 'COD'
                  AND p.status <> 'superseded'
                  AND COALESCE(BTRIM(a.tracking_code), '') = ''
                  AND (a.order_id = $1 OR a.order_code = $1)
                "#,
            )
            .bind(order_code)
            .fetch_all(&mut *tx)
            .await?;
        }

        let locked_cod_payment_ids: Vec<Uuid> = if group_keys.is_empty() {
            Vec::new()
        } else {
            lock_payment_groups_tx(&mut tx, &group_keys)
                .await?
                .into_iter()
                .filter(|p| p.method == "COD" && p.status != "superseded")
                .map(|p| p.id)
                .collect()
        };

        // Primary lookup strictly by tracking_code on locked live COD payments.
        let mut allocs = if locked_cod_payment_ids.is_empty() {
            Vec::new()
        } else {
            sqlx::query_as::<_, ShopAllocationRecord>(
                r#"
                SELECT a.*
                FROM payment_shop_allocations a
                WHERE a.payment_id = ANY($1)
                  AND a.tracking_code = $2
                ORDER BY a.id ASC
                FOR UPDATE OF a
                "#,
            )
            .bind(&locked_cod_payment_ids)
            .bind(tracking_code)
            .fetch_all(&mut *tx)
            .await?
        };

        // E20 fallback: `order_code` is used ONLY when the COD allocation does not yet store a tracking_code.
        if allocs.is_empty() && !order_code.is_empty() && !locked_cod_payment_ids.is_empty() {
            allocs = sqlx::query_as::<_, ShopAllocationRecord>(
                r#"
                SELECT a.*
                FROM payment_shop_allocations a
                WHERE a.payment_id = ANY($1)
                  AND COALESCE(BTRIM(a.tracking_code), '') = ''
                  AND (a.order_id = $2 OR a.order_code = $2)
                ORDER BY a.id ASC
                FOR UPDATE OF a
                "#,
            )
            .bind(&locked_cod_payment_ids)
            .bind(order_code)
            .fetch_all(&mut *tx)
            .await?;
        }

        if allocs.is_empty() {
            enqueue_cod_reconciliation_item_tx(
                &mut tx,
                carrier_code,
                &cod_tx_id,
                tracking_code,
                None,
                (!order_code.is_empty()).then_some(order_code),
                None,
                row.cod_amount_vnd,
                "cod_missing_local",
                delivered_at,
            )
            .await?;
            let item = insert_reconciliation_item_ext(
                &mut tx,
                run_id,
                "missing_local",
                None,
                Some(&cod_tx_id),
                None,
                Some(row.cod_amount_vnd),
                "tracking_code not found in local COD allocations",
                tracking_code,
                order_code,
                line_number,
                "",
                "",
            )
            .await?;
            tx.commit().await?;
            return Ok(CodRowOutcome::MissingLocal(item));
        }

        let mut expected_payable_vnd = 0_i64;
        for alloc in &allocs {
            let sub_payable = allocation_buyer_payable_vnd(alloc)?;
            expected_payable_vnd =
                expected_payable_vnd
                    .checked_add(sub_payable)
                    .ok_or_else(|| {
                        PaymentError::LedgerInvariant("COD expected payable overflow".to_string())
                    })?;
        }
        let primary_payment_id = allocs[0].payment_id;
        let primary_order_id = allocs[0].order_id.clone();
        let primary_ch =
            ChannelAttribution::from_db(&allocs[0].sales_channel, &allocs[0].storefront_shop_id);

        // Reject carrier mismatch when the allocation already records a non-empty `carrier_code`
        // differing from the uploaded file's carrier (applies to both tracking_code and order_code).
        let stored_carriers: Vec<Option<&str>> =
            allocs.iter().map(|a| a.carrier_code.as_deref()).collect();
        if let Some(alloc_carrier) = find_cod_carrier_mismatch(&stored_carriers, carrier_code) {
            let details = format!(
                "carrier mismatch: allocation carrier='{alloc_carrier}' vs file carrier='{carrier_code}'"
            );
            enqueue_cod_reconciliation_item_tx(
                &mut tx,
                carrier_code,
                &cod_tx_id,
                tracking_code,
                Some(primary_payment_id),
                Some(&primary_order_id),
                Some(expected_payable_vnd),
                row.cod_amount_vnd,
                "cod_carrier_mismatch",
                delivered_at,
            )
            .await?;
            let item = insert_reconciliation_item_ext(
                &mut tx,
                run_id,
                "missing_local",
                Some(primary_payment_id),
                Some(&cod_tx_id),
                Some(expected_payable_vnd),
                Some(row.cod_amount_vnd),
                &details,
                tracking_code,
                &primary_order_id,
                line_number,
                primary_ch.sales_channel.as_str(),
                &primary_ch.storefront_shop_id,
            )
            .await?;
            tx.commit().await?;
            return Ok(CodRowOutcome::MissingLocal(item));
        }

        let escrow_statuses: Vec<&str> = allocs.iter().map(|a| a.escrow_status.as_str()).collect();
        let all_already_reconciled = allocs.iter().all(|a| a.cod_reconciled_at.is_some());

        match decide_cod_allocation_reconciliation(
            &escrow_statuses,
            expected_payable_vnd,
            row.cod_amount_vnd,
            all_already_reconciled,
        ) {
            CodAllocationMatchDecision::NotDelivered { cancelled } => {
                let (reason, details) = if cancelled {
                    (
                        "cod_order_cancelled",
                        "COD order allocation is cancelled; cannot reconcile",
                    )
                } else {
                    (
                        "cod_not_delivered",
                        "COD order not yet delivered (awaiting_collection)",
                    )
                };
                enqueue_cod_reconciliation_item_tx(
                    &mut tx,
                    carrier_code,
                    &cod_tx_id,
                    tracking_code,
                    Some(primary_payment_id),
                    Some(&primary_order_id),
                    Some(expected_payable_vnd),
                    row.cod_amount_vnd,
                    reason,
                    delivered_at,
                )
                .await?;
                let item = insert_reconciliation_item_ext(
                    &mut tx,
                    run_id,
                    "not_delivered",
                    Some(primary_payment_id),
                    Some(&cod_tx_id),
                    Some(expected_payable_vnd),
                    Some(row.cod_amount_vnd),
                    details,
                    tracking_code,
                    &primary_order_id,
                    line_number,
                    primary_ch.sales_channel.as_str(),
                    &primary_ch.storefront_shop_id,
                )
                .await?;
                tx.commit().await?;
                Ok(CodRowOutcome::NotDelivered(item))
            }
            CodAllocationMatchDecision::AmountMismatch => {
                // Always key `cod_amount_mismatch` with the reported amount so multiple distinct
                // mismatch amounts for the same tracking_code never overwrite each other, while
                // keeping replays idempotent and deduplicating any legacy open base-key mismatch row.
                let mismatch_tx_id = cod_reconcile_mismatch_provider_tx_id(
                    carrier_code,
                    tracking_code,
                    row.cod_amount_vnd,
                );
                let has_legacy_open_same_amount: bool = sqlx::query_scalar(
                    r#"
                    SELECT EXISTS(
                        SELECT 1
                        FROM reconciliation_queue
                        WHERE provider_tx_id = $1
                          AND reason = 'cod_amount_mismatch'
                          AND actual_amount_vnd = $2
                          AND resolution_status IN ('pending', 'suspended')
                    )
                    "#,
                )
                .bind(&cod_tx_id)
                .bind(row.cod_amount_vnd)
                .fetch_one(&mut *tx)
                .await?;
                let queue_tx_id = if has_legacy_open_same_amount {
                    &cod_tx_id
                } else {
                    &mismatch_tx_id
                };
                let details = format!(
                    "COD amount mismatch: local={} VND vs carrier={} VND",
                    expected_payable_vnd, row.cod_amount_vnd
                );
                enqueue_cod_reconciliation_item_tx(
                    &mut tx,
                    carrier_code,
                    queue_tx_id,
                    tracking_code,
                    Some(primary_payment_id),
                    Some(&primary_order_id),
                    Some(expected_payable_vnd),
                    row.cod_amount_vnd,
                    "cod_amount_mismatch",
                    delivered_at,
                )
                .await?;
                let item = insert_reconciliation_item_ext(
                    &mut tx,
                    run_id,
                    "amount_mismatch",
                    Some(primary_payment_id),
                    Some(queue_tx_id),
                    Some(expected_payable_vnd),
                    Some(row.cod_amount_vnd),
                    &details,
                    tracking_code,
                    &primary_order_id,
                    line_number,
                    primary_ch.sales_channel.as_str(),
                    &primary_ch.storefront_shop_id,
                )
                .await?;
                tx.commit().await?;
                Ok(CodRowOutcome::AmountMismatch(item))
            }
            CodAllocationMatchDecision::AlreadyReconciled => {
                // Only auto-close stale pre-delivery / missing_local queue entries created BEFORE
                // this run; NEVER close `cod_amount_mismatch` or `cod_carrier_mismatch` rows.
                auto_close_cod_reconciliation_queue_tx(
                    &mut tx,
                    carrier_code,
                    &cod_tx_id,
                    tracking_code,
                    primary_payment_id,
                    expected_payable_vnd,
                    "auto_closed:cod_already_reconciled",
                    Some(&["cod_not_delivered", "cod_missing_local"]),
                    run_created_at,
                )
                .await?;
                let item = insert_reconciliation_item_ext(
                    &mut tx,
                    run_id,
                    "already_reconciled",
                    Some(primary_payment_id),
                    Some(&cod_tx_id),
                    Some(expected_payable_vnd),
                    Some(row.cod_amount_vnd),
                    "COD allocation already reconciled previously",
                    tracking_code,
                    &primary_order_id,
                    line_number,
                    primary_ch.sales_channel.as_str(),
                    &primary_ch.storefront_shop_id,
                )
                .await?;
                tx.commit().await?;
                Ok(CodRowOutcome::AlreadyReconciled(item))
            }
            CodAllocationMatchDecision::MatchAndPost => {
                // Aggregate per `(payment_id, order_id, shop_id)` so multi-shop COD orders post
                // deterministic `cod-reconcile:{payment_id}:{order_id}:{shop_id}` entries without collisions.
                let mut grouped: Vec<(Uuid, String, String, i64, ChannelAttribution)> = Vec::new();
                for alloc in &allocs {
                    let sub_payable = allocation_buyer_payable_vnd(alloc)?;
                    if let Some(entry) = grouped.iter_mut().find(|(pid, oid, sid, _, _)| {
                        *pid == alloc.payment_id && oid == &alloc.order_id && sid == &alloc.shop_id
                    }) {
                        entry.3 = entry.3.checked_add(sub_payable).ok_or_else(|| {
                            PaymentError::LedgerInvariant("COD reconcile overflow".to_string())
                        })?;
                    } else {
                        grouped.push((
                            alloc.payment_id,
                            alloc.order_id.clone(),
                            alloc.shop_id.clone(),
                            sub_payable,
                            ChannelAttribution::from_db(
                                &alloc.sales_channel,
                                &alloc.storefront_shop_id,
                            ),
                        ));
                    }
                }

                let mut posted_any = false;
                let mut posted_vnd = 0_i64;
                for (pid, oid, sid, amt_vnd, ch) in &grouped {
                    if *amt_vnd > 0 {
                        let draft = build_cod_reconcile_tx(*pid, oid, sid, *amt_vnd, ch.clone());
                        if ledger::post_transaction(&mut tx, &draft).await?.is_some() {
                            self.metrics.record_ledger_tx("cod_reconcile");
                            posted_any = true;
                            posted_vnd = posted_vnd.saturating_add(*amt_vnd);
                        }
                    }
                }

                for alloc in &allocs {
                    sqlx::query(
                        r#"
                        UPDATE payment_shop_allocations
                        SET cod_reconciled_at = COALESCE(cod_reconciled_at, NOW()),
                            cod_reconciliation_run_id = COALESCE(cod_reconciliation_run_id, $1),
                            tracking_code = COALESCE(NULLIF(BTRIM(tracking_code), ''), $2),
                            carrier_code = COALESCE(NULLIF(BTRIM(carrier_code), ''), $3)
                        WHERE id = $4
                        "#,
                    )
                    .bind(run_id)
                    .bind(tracking_code)
                    .bind(carrier_code)
                    .bind(alloc.id)
                    .execute(&mut *tx)
                    .await?;
                }

                // E20-bis: automatically close open COD queue rows for this (carrier, tracking_code)
                // created strictly BEFORE the current run (rows emitted by earlier lines of the
                // same file stay `pending`, and `cod_carrier_mismatch` is never auto-closed).
                let close_reasons: Option<&[&str]> = if posted_any {
                    None
                } else {
                    Some(&["cod_not_delivered", "cod_missing_local"])
                };
                auto_close_cod_reconciliation_queue_tx(
                    &mut tx,
                    carrier_code,
                    &cod_tx_id,
                    tracking_code,
                    primary_payment_id,
                    expected_payable_vnd,
                    if posted_any {
                        "auto_closed:cod_file_matched"
                    } else {
                        "auto_closed:cod_already_reconciled"
                    },
                    close_reasons,
                    run_created_at,
                )
                .await?;

                if posted_any {
                    let item = insert_reconciliation_item_ext(
                        &mut tx,
                        run_id,
                        "matched",
                        Some(primary_payment_id),
                        Some(&cod_tx_id),
                        Some(expected_payable_vnd),
                        Some(row.cod_amount_vnd),
                        "matched and cleared cod_receivable into gateway_clearing",
                        tracking_code,
                        &primary_order_id,
                        line_number,
                        primary_ch.sales_channel.as_str(),
                        &primary_ch.storefront_shop_id,
                    )
                    .await?;
                    tx.commit().await?;
                    Ok(CodRowOutcome::Matched {
                        item,
                        matched_vnd: posted_vnd,
                    })
                } else {
                    let item = insert_reconciliation_item_ext(
                        &mut tx,
                        run_id,
                        "already_reconciled",
                        Some(primary_payment_id),
                        Some(&cod_tx_id),
                        Some(expected_payable_vnd),
                        Some(row.cod_amount_vnd),
                        "Đơn COD đã được ghi nhận đối soát trước đó",
                        tracking_code,
                        &primary_order_id,
                        line_number,
                        primary_ch.sales_channel.as_str(),
                        &primary_ch.storefront_shop_id,
                    )
                    .await?;
                    tx.commit().await?;
                    Ok(CodRowOutcome::AlreadyReconciled(item))
                }
            }
        }
    }

    /// Lists paginated reconciliation runs filtered optionally by `run_type` (`"vietqr"` | `"cod_file"`)
    /// and `sales_channel` (`"MARKETPLACE"` | `"STOREFRONT"`).
    pub async fn list_reconciliation_runs(
        &self,
        filter: ListReconciliationRunsFilter,
    ) -> Result<ListReconciliationRunsResult> {
        let page = filter.page.max(1);
        let page_size = if filter.page_size <= 0 {
            20
        } else {
            filter.page_size.min(100)
        };
        let offset = i64::from(page - 1) * i64::from(page_size);
        let channel_str = filter.sales_channel.map(SalesChannel::as_str);

        let total: i64 = sqlx::query_scalar(
            r#"
            SELECT COUNT(*)::BIGINT
            FROM reconciliation_runs
            WHERE ($1::TEXT IS NULL OR run_type = $1)
              AND ($2::TEXT IS NULL OR sales_channel = $2)
            "#,
        )
        .bind(filter.run_type.as_deref())
        .bind(channel_str)
        .fetch_one(&self.pool)
        .await?;

        let runs = sqlx::query_as::<_, ReconciliationRunRecord>(
            r#"
            SELECT *
            FROM reconciliation_runs
            WHERE ($1::TEXT IS NULL OR run_type = $1)
              AND ($2::TEXT IS NULL OR sales_channel = $2)
            ORDER BY created_at DESC, id DESC
            LIMIT $3 OFFSET $4
            "#,
        )
        .bind(filter.run_type.as_deref())
        .bind(channel_str)
        .bind(i64::from(page_size))
        .bind(offset)
        .fetch_all(&self.pool)
        .await?;

        Ok(ListReconciliationRunsResult { runs, total })
    }

    /// Loads a historical reconciliation run and its paginated line items from `reconciliation_items`
    /// for inspection and CSV re-export (UC-PAY03 / UC-PAY07).
    pub async fn get_reconciliation_run_items(
        &self,
        run_id: Uuid,
        page: i32,
        page_size: i32,
    ) -> Result<GetReconciliationRunItemsResult> {
        let run = sqlx::query_as::<_, ReconciliationRunRecord>(
            "SELECT * FROM reconciliation_runs WHERE id = $1",
        )
        .bind(run_id)
        .fetch_optional(&self.pool)
        .await?
        .ok_or_else(|| {
            PaymentError::NotFound(format!(
                "RECONCILIATION_RUN_NOT_FOUND: reconciliation run {run_id} not found"
            ))
        })?;

        let page = page.max(1);
        let page_size = if page_size <= 0 {
            100
        } else {
            page_size.min(500)
        };
        let offset = i64::from(page - 1) * i64::from(page_size);

        let total: i64 = sqlx::query_scalar(
            "SELECT COUNT(*)::BIGINT FROM reconciliation_items WHERE run_id = $1",
        )
        .bind(run_id)
        .fetch_one(&self.pool)
        .await?;

        let items = sqlx::query_as::<_, ReconciliationItemRecord>(
            r#"
            SELECT *
            FROM reconciliation_items
            WHERE run_id = $1
            ORDER BY line_number ASC, created_at ASC, id ASC
            LIMIT $2 OFFSET $3
            "#,
        )
        .bind(run_id)
        .bind(i64::from(page_size))
        .bind(offset)
        .fetch_all(&self.pool)
        .await?;

        Ok(GetReconciliationRunItemsResult {
            run,
            items,
            total,
            page,
            page_size,
        })
    }

    /// Lists historical reconciliation runs ordered newest-first (thin alias kept for phase-0b clients).
    pub async fn list_reconciliation_reports(
        &self,
        limit: i32,
        channel_filter: Option<SalesChannel>,
    ) -> Result<Vec<ReconciliationRunRecord>> {
        let effective_limit = if limit <= 0 { 30 } else { limit.min(100) } as i64;
        let filter_str = channel_filter.map(SalesChannel::as_str);
        let rows = sqlx::query_as::<_, ReconciliationRunRecord>(
            r#"
            SELECT *
            FROM reconciliation_runs
            WHERE ($1::TEXT IS NULL OR sales_channel = $1)
            ORDER BY created_at DESC, id DESC
            LIMIT $2
            "#,
        )
        .bind(filter_str)
        .bind(effective_limit)
        .fetch_all(&self.pool)
        .await?;
        Ok(rows)
    }

    /// Marks stale `cod_file` reconciliation runs stuck in `'running'` longer than `stale_after`
    /// (e.g. after an abrupt process shutdown) as `'failed'` with `completed_at = NOW()`.
    pub async fn fail_stale_cod_reconciliation_runs(&self, stale_after: Duration) -> Result<u64> {
        let timeout_secs = stale_after.num_seconds().max(0) as f64;
        let res = sqlx::query(
            r#"
            UPDATE reconciliation_runs
            SET status = 'failed',
                completed_at = NOW()
            WHERE run_type = 'cod_file'
              AND status = 'running'
              AND created_at <= NOW() - make_interval(secs => $1)
            "#,
        )
        .bind(timeout_secs)
        .execute(&self.pool)
        .await?;

        let affected = res.rows_affected();
        if affected > 0 {
            warn!(
                stale_runs_failed = affected,
                timeout_secs = stale_after.num_seconds().max(0),
                "marked stale running COD reconciliation runs as failed"
            );
        }
        Ok(affected)
    }

    /// Atomically claims `event_id` in `processed_nats_events` and settles `order.completed`
    /// escrow to `seller_pending:<shop_id>` in the SAME PostgreSQL transaction (docs/contracts.md:269).
    /// review2-P P1-2: because `order.completed` is only emitted after `DELIVERED -> COMPLETED`,
    /// idempotently collects any still-`awaiting_collection` COD allocations right before settling
    /// so lost/delayed `order.delivered` + failed best-effort `ReleaseEscrow` never strand seller funds in DLQ.
    pub async fn process_order_completed_event(
        &self,
        event_id: &str,
        order_id: &str,
        trace_id: &str,
    ) -> Result<bool> {
        self.process_order_completed_event_with_surcharges(
            event_id,
            order_id,
            None,
            None,
            &[],
            trace_id,
        )
        .await
    }

    pub async fn process_order_completed_event_with_details(
        &self,
        event_id: &str,
        order_id: &str,
        order_code: Option<&str>,
        gross_subtotal_vnd: Option<i64>,
        trace_id: &str,
    ) -> Result<bool> {
        self.process_order_completed_event_with_surcharges(
            event_id,
            order_id,
            order_code,
            gross_subtotal_vnd,
            &[],
            trace_id,
        )
        .await
    }

    /// Processes `order.completed`, settling both the primary order allocation and any explicitly
    /// applied prepaid address-change surcharge allocations passed in `surcharge_refs` in the SAME
    /// transaction, strictly preserving global lock order
    /// (`payments -> payment_shop_allocations -> ledger_accounts`, L-29 / ESC-02 / P1-3).
    pub async fn process_order_completed_event_with_surcharges(
        &self,
        event_id: &str,
        order_id: &str,
        order_code: Option<&str>,
        gross_subtotal_vnd: Option<i64>,
        surcharge_refs: &[String],
        trace_id: &str,
    ) -> Result<bool> {
        let mut tx = self.pool.begin().await?;
        if !claim_nats_event_tx(&mut tx, event_id, "order.completed").await? {
            tx.commit().await?;
            return Ok(false);
        }

        let cod_sse = collect_cod_order_allocations_tx(
            &mut tx,
            order_id,
            None,
            None,
            trace_id,
            &self.metrics,
        )
        .await?;
        let _ = settle_order_to_pending_tx(
            &mut tx,
            order_id,
            None,
            order_code,
            gross_subtotal_vnd,
            surcharge_refs,
            &self.metrics,
        )
        .await?;
        tx.commit().await?;
        if let Some(ref u) = cod_sse {
            self.emit_sse(u);
        }
        Ok(true)
    }

    /// Atomically claims `event_id` in `processed_nats_events` and records COD cash collection
    /// on `order.delivered` (R2 / PAY-B4), while persisting `tracking_code`, `carrier_code`,
    /// and `order_code` onto `payment_shop_allocations` for E20 COD carrier reconciliation:
    /// - Posts Debit `cod_receivable` / Credit `escrow_liability` for this sub-order's `P`.
    /// - Transitions this sub-order's allocation `awaiting_collection -> held`.
    /// - Emits `payment.succeeded` for the delivered sub-order.
    /// - Transitions parent COD payment to `'succeeded'` once all active allocations are collected.
    pub async fn process_order_delivered_event_with_shipping(
        &self,
        event_id: &str,
        order_id: &str,
        tracking_code: Option<&str>,
        carrier_code: Option<&str>,
        order_code: Option<&str>,
        trace_id: &str,
    ) -> Result<bool> {
        let mut tx = self.pool.begin().await?;
        if !claim_nats_event_tx(&mut tx, event_id, "order.delivered").await? {
            tx.commit().await?;
            return Ok(false);
        }

        let shipping_meta = CodShippingMeta::from_opts(tracking_code, carrier_code, order_code);
        let sse_updated = collect_cod_order_allocations_tx(
            &mut tx,
            order_id,
            None,
            shipping_meta.as_ref(),
            trace_id,
            &self.metrics,
        )
        .await?;
        backfill_allocation_order_code_tx(&mut tx, order_id, order_code).await?;

        tx.commit().await?;
        if let Some(ref u) = sse_updated {
            self.emit_sse(u);
        }
        Ok(true)
    }

    /// Atomically claims `event_id` in `processed_nats_events` and handles `order.returned` (R2 / Wave 2a):
    /// - Uncollected COD (`awaiting_collection`) or zero-payable (`P == 0`, `held`) allocations for
    ///   both `SHIPPING` and `RETURN_REQUESTED`: marks allocation `'cancelled'` and syncs parent
    ///   payment status with zero ledger postings.
    /// - Paid collected allocations (`P > 0`, `held`) or already-`refunded` allocations: no-op
    ///   (for `RETURN_REQUESTED`, `order` calls idempotent `CreateRefund` for remaining `P - refunded_vnd`,
    ///   moving allocation to `'refunded'`, so no double booking occurs regardless of arrival order).
    pub async fn process_order_returned_event(
        &self,
        event_id: &str,
        order_id: &str,
        from_status: Option<&str>,
        trace_id: &str,
    ) -> Result<bool> {
        let mut tx = self.pool.begin().await?;
        if !claim_nats_event_tx(&mut tx, event_id, "order.returned").await? {
            tx.commit().await?;
            return Ok(false);
        }

        let target_meta: Option<(Uuid, String, String)> = sqlx::query_as(
            r#"
            SELECT p.id, p.order_id, p.order_group_id
            FROM payments p
            LEFT JOIN payment_shop_allocations a ON a.payment_id = p.id
            WHERE (a.order_id = $1 OR p.order_id = $1)
              AND p.status IN ('pending', 'succeeded')
            ORDER BY
                CASE p.status
                    WHEN 'succeeded' THEN 1
                    WHEN 'pending' THEN 2
                    ELSE 3
                END,
                p.created_at DESC
            LIMIT 1
            "#,
        )
        .bind(order_id)
        .fetch_optional(&mut *tx)
        .await?;

        let Some((target_pid, pay_order_id, pay_group_id)) = target_meta else {
            tx.commit().await?;
            return Ok(true);
        };

        let group = lock_payment_group_tx(&mut tx, &pay_order_id, &pay_group_id).await?;
        let Some(payment) = group
            .into_iter()
            .find(|p| p.id == target_pid && matches!(p.status.as_str(), "pending" | "succeeded"))
        else {
            tx.commit().await?;
            return Ok(true);
        };

        let allocs = sqlx::query_as::<_, ShopAllocationRecord>(
            r#"
            SELECT * FROM payment_shop_allocations
            WHERE payment_id = $1 AND order_id = $2
            ORDER BY id ASC
            FOR UPDATE
            "#,
        )
        .bind(payment.id)
        .bind(order_id)
        .fetch_all(&mut *tx)
        .await?;

        let mut cancelled_any = false;
        let mut need_cod_collect = false;
        let mut sse_updated: Option<PaymentRecord> = None;

        if allocs.is_empty() && payment.method == "COD" && payment.status == "pending" {
            // P2-6: Legacy single-order COD without payment_shop_allocations rows.
            let total_allocs: i64 = sqlx::query_scalar(
                "SELECT COUNT(*)::BIGINT FROM payment_shop_allocations WHERE payment_id = $1",
            )
            .bind(payment.id)
            .fetch_one(&mut *tx)
            .await?;

            if total_allocs == 0 {
                match decide_return_allocation_action(
                    &payment.method,
                    from_status,
                    "awaiting_collection",
                    payment.amount_vnd,
                ) {
                    ReturnAllocationAction::CollectCodForRefund => {
                        need_cod_collect = true;
                    }
                    ReturnAllocationAction::CancelAllocation => {
                        sse_updated = sqlx::query_as::<_, PaymentRecord>(
                            r#"
                            UPDATE payments
                            SET status = 'cancelled', updated_at = NOW()
                            WHERE id = $1 AND status = 'pending'
                            RETURNING *
                            "#,
                        )
                        .bind(payment.id)
                        .fetch_optional(&mut *tx)
                        .await?;
                    }
                    ReturnAllocationAction::DeferPostDeliveryReturn => {}
                }
            }
        }

        for alloc in allocs {
            let buyer_payable = allocation_buyer_payable_vnd(&alloc)?;
            match decide_return_allocation_action(
                &payment.method,
                from_status,
                &alloc.escrow_status,
                buyer_payable,
            ) {
                ReturnAllocationAction::CancelAllocation => {
                    sqlx::query(
                        r#"
                        UPDATE payment_shop_allocations
                        SET escrow_status = 'cancelled'
                        WHERE id = $1 AND escrow_status IN ('awaiting_collection', 'held')
                        "#,
                    )
                    .bind(alloc.id)
                    .execute(&mut *tx)
                    .await?;
                    cancelled_any = true;
                }
                ReturnAllocationAction::CollectCodForRefund => {
                    // Manager review P1-1: post-delivery return (`RETURN_REQUESTED`) on P > 0 COD
                    // means buyer already paid cash (`order.delivered` delayed/DLQ); collect COD
                    // into `held` idempotently so `order`'s `CreateRefund` succeeds.
                    need_cod_collect = true;
                }
                ReturnAllocationAction::DeferPostDeliveryReturn => {
                    // Paid collected order (`P > 0`, handled by `order`'s idempotent `CreateRefund`)
                    // or already refunded/cancelled allocation -> no-op to avoid double booking.
                    info!(
                        trace_id = %trace_id,
                        payment_id = %payment.id,
                        order_id = %order_id,
                        from_status = ?from_status,
                        escrow_status = %alloc.escrow_status,
                        "order.returned requires no additional consumer mutation for allocation"
                    );
                }
            }
        }

        if need_cod_collect {
            sse_updated = collect_cod_order_allocations_tx(
                &mut tx,
                order_id,
                None,
                None,
                trace_id,
                &self.metrics,
            )
            .await?;
        }
        if cancelled_any {
            if payment.method == "COD" && payment.status == "pending" {
                let current_status = sse_updated
                    .as_ref()
                    .map(|p| p.status.as_str())
                    .unwrap_or(payment.status.as_str());
                if let Some(u) =
                    sync_cod_payment_status_tx(&mut tx, payment.id, current_status).await?
                {
                    sse_updated = Some(u);
                }
            } else if payment.status == "succeeded" {
                // review2-P P3-9 + ponytail: handles both 0 VND payment -> cancelled AND
                // multi-shop VietQR (paid sibling 100% refunded + 0 VND sub-order returned) -> refunded.
                if let Some(u) =
                    sync_succeeded_payment_after_alloc_cancel_tx(&mut tx, &payment).await?
                {
                    sse_updated = Some(u);
                }
            }
        }

        tx.commit().await?;
        if let Some(ref u) = sse_updated {
            self.emit_sse(u);
        }
        Ok(true)
    }

    /// Atomically claims `event_id` in `processed_nats_events` and processes `order.cancelled`
    /// in the SAME PostgreSQL transaction:
    /// - Pending COD: cancels uncollected allocation (`awaiting_collection -> cancelled`) with zero
    ///   ledger entries; transitions payment to `'cancelled'`, `'succeeded'`, or `'refunded'` (P2-9).
    /// - Pending VietQR: cancels ALL awaiting/held allocations and transitions payment -> `'cancelled'`
    ///   immediately on the first `order.cancelled` (P0-3) because a VietQR intent collects the whole
    ///   checkout group as one lump sum and cannot be partially confirmed.
    /// - Succeeded 0 VND: marks cancelled sub-order allocation `'cancelled'` so it cannot be settled.
    /// - Succeeded VietQR: refunds ONLY the cancelled sub-order's buyer-payable amount (`R + Ship - D`),
    ///   never sibling shops and excluding late-payment refunds.
    pub async fn process_order_cancelled_event(
        &self,
        event_id: &str,
        order_id: &str,
        trace_id: &str,
    ) -> Result<bool> {
        self.process_order_cancelled_event_with_surcharges(event_id, order_id, &[], trace_id)
            .await
    }

    /// Processes `order.cancelled` across BOTH the primary checkout payment group and any
    /// prepaid address-change surcharge payments (new allocations sharing `a.order_id = order_id`
    /// plus legacy pre-deploy allocations referenced via `surcharge_refs`) in ONE transaction
    /// (L-29 / REF-01).
    pub async fn process_order_cancelled_event_with_surcharges(
        &self,
        event_id: &str,
        order_id: &str,
        surcharge_refs: &[String],
        trace_id: &str,
    ) -> Result<bool> {
        let mut tx = self.pool.begin().await?;
        if !claim_nats_event_tx(&mut tx, event_id, "order.cancelled").await? {
            tx.commit().await?;
            return Ok(false);
        }

        let match_refs = build_order_ref_set(order_id, surcharge_refs);
        if match_refs.is_empty() {
            tx.commit().await?;
            return Ok(true);
        }

        // review2-P P1-3 + L-29: locate ALL matching checkout/surcharge payment groups read-only
        // first, then lock all groups together in strict global ascending `id` order
        // (`lock_payment_groups_tx`). If all visible primary-group rows are `superseded` (Read
        // Committed EPQ race with concurrent `create_payment(supersede_previous=true)`), re-lock
        // once with a fresh statement snapshot, or return `Conflict` so JetStream retries.
        let group_keys: Vec<(String, String)> = sqlx::query_as(
            r#"
            SELECT DISTINCT p.order_id, p.order_group_id
            FROM payments p
            LEFT JOIN payment_shop_allocations a ON a.payment_id = p.id
            WHERE p.order_id = ANY($1) OR p.order_group_id = ANY($1) OR a.order_id = ANY($1)
            "#,
        )
        .bind(&match_refs)
        .fetch_all(&mut *tx)
        .await?;

        if group_keys.is_empty() {
            tx.commit().await?;
            return Ok(true);
        }

        let mut locked_all = lock_payment_groups_tx(&mut tx, &group_keys).await?;
        let (mut primary_group, mut surcharge_payments): (Vec<PaymentRecord>, Vec<PaymentRecord>) =
            locked_all
                .drain(..)
                .partition(|p| !is_address_surcharge_payment(p));

        if select_payment_for_group_action(&primary_group)
            == GroupPaymentSelection::AllSupersededRetry
        {
            let mut relocked = lock_payment_groups_tx(&mut tx, &group_keys).await?;
            let (p_grp, s_grp) = relocked
                .drain(..)
                .partition(|p| !is_address_surcharge_payment(p));
            primary_group = p_grp;
            surcharge_payments = s_grp;
        }

        let mut targets: Vec<(PaymentRecord, bool)> = Vec::new();
        match select_payment_for_group_action(&primary_group) {
            GroupPaymentSelection::Found(idx) => {
                targets.push((primary_group.swap_remove(idx), false));
            }
            GroupPaymentSelection::Empty => {}
            GroupPaymentSelection::AllSupersededRetry => {
                return Err(PaymentError::Conflict(format!(
                    "payment for order {order_id} was concurrently superseded; retrying cancellation"
                )));
            }
        }

        surcharge_payments.retain(|p| matches!(p.status.as_str(), "pending" | "succeeded"));
        surcharge_payments.sort_by(|a, b| {
            a.created_at
                .cmp(&b.created_at)
                .then_with(|| a.id.cmp(&b.id))
        });
        for sp in surcharge_payments {
            targets.push((sp, true));
        }

        if targets.is_empty() {
            tx.commit().await?;
            return Ok(true);
        }

        let mut sse_updated_list: Vec<PaymentRecord> = Vec::new();
        let mut zalopay_auto_refund_ids: Vec<Uuid> = Vec::new();

        for (payment, is_surcharge) in targets {
            let mut payment_sse: Option<PaymentRecord> = None;

            match payment.status.as_str() {
                "pending" if payment.method == "COD" => {
                    if payment.order_id == order_id || payment.order_group_id == order_id {
                        sqlx::query(
                            r#"
                            UPDATE payment_shop_allocations
                            SET escrow_status = 'cancelled'
                            WHERE payment_id = $1 AND escrow_status = 'awaiting_collection'
                            "#,
                        )
                        .bind(payment.id)
                        .execute(&mut *tx)
                        .await?;
                    } else {
                        sqlx::query(
                            r#"
                            UPDATE payment_shop_allocations
                            SET escrow_status = 'cancelled'
                            WHERE payment_id = $1
                              AND order_id = $2
                              AND escrow_status = 'awaiting_collection'
                            "#,
                        )
                        .bind(payment.id)
                        .bind(order_id)
                        .execute(&mut *tx)
                        .await?;
                    }

                    payment_sse =
                        sync_cod_payment_status_tx(&mut tx, payment.id, &payment.status).await?;
                }
                "pending" => {
                    // P0-3: Pending VIETQR/ZALOPAY collects the whole group as one lump sum
                    // (`P1 + P2`), so cancelling any sub-order cancels the entire pending intent
                    // immediately so a racing webhook `SUCCEEDED` triggers `LatePaymentRefund`.
                    sqlx::query(
                        r#"
                        UPDATE payment_shop_allocations
                        SET escrow_status = 'cancelled'
                        WHERE payment_id = $1
                          AND escrow_status IN ('awaiting_collection', 'held')
                        "#,
                    )
                    .bind(payment.id)
                    .execute(&mut *tx)
                    .await?;

                    let updated = sqlx::query_as::<_, PaymentRecord>(
                        r#"
                        UPDATE payments
                        SET status = 'cancelled', updated_at = NOW()
                        WHERE id = $1
                        RETURNING *
                        "#,
                    )
                    .bind(payment.id)
                    .fetch_one(&mut *tx)
                    .await?;
                    payment_sse = Some(updated);
                }
                "succeeded" if payment.amount_vnd == 0 => {
                    // 0 VND fully-subsidized order cancelled: cancel allocation so it cannot settle.
                    sqlx::query(
                        r#"
                        UPDATE payment_shop_allocations
                        SET escrow_status = 'cancelled'
                        WHERE payment_id = $1
                          AND (order_id = $2 OR ($3 AND order_id = ANY($4)))
                          AND escrow_status = 'held'
                        "#,
                    )
                    .bind(payment.id)
                    .bind(order_id)
                    .bind(is_surcharge)
                    .bind(&match_refs)
                    .execute(&mut *tx)
                    .await?;

                    payment_sse =
                        sync_succeeded_payment_after_alloc_cancel_tx(&mut tx, &payment).await?;
                }
                "succeeded" if is_online_method(&payment.method) => {
                    let already_refunded: i64 = sqlx::query_scalar(
                        r#"
                        SELECT COALESCE(SUM(amount_vnd), 0)::BIGINT
                        FROM refunds
                        WHERE payment_id = $1
                          AND status IN ('pending', 'completed', 'manual_review')
                          AND affects_escrow
                          AND NOT is_late_payment
                        "#,
                    )
                    .bind(payment.id)
                    .fetch_one(&mut *tx)
                    .await?;

                    // D10 (N11): Lock allocations FOR UPDATE inside the same transaction so settlement
                    // status cannot race with `order.completed` while deciding pre-settlement auto-refund.
                    let locked_allocs = sqlx::query_as::<_, ShopAllocationRecord>(
                        r#"
                        SELECT *
                        FROM payment_shop_allocations
                        WHERE payment_id = $1
                        ORDER BY id ASC
                        FOR UPDATE
                        "#,
                    )
                    .bind(payment.id)
                    .fetch_all(&mut *tx)
                    .await?;

                    let total_alloc_count = locked_allocs.len() as i64;
                    let mut suborder_held_count: i64 = 0;
                    let mut suborder_alloc_total: i64 = 0;
                    let mut suborder_buyer_return_fees: i64 = 0;
                    let mut matched_alloc_order_id: Option<String> = None;
                    let total_buyer_return_fees: i64 = locked_allocs
                        .iter()
                        .map(|a| a.buyer_return_fee_vnd.max(0))
                        .sum();
                    for alloc in &locked_allocs {
                        let alloc_matches = if is_surcharge {
                            match_refs.iter().any(|r| r == &alloc.order_id)
                                || (total_alloc_count == 1
                                    && match_refs.iter().any(|r| {
                                        r == &payment.order_id || r == &payment.order_group_id
                                    }))
                        } else {
                            alloc.order_id == order_id
                        };
                        if alloc_matches && alloc.escrow_status == "held" {
                            if matched_alloc_order_id.is_none() {
                                matched_alloc_order_id = Some(alloc.order_id.clone());
                            }
                            suborder_held_count += 1;
                            suborder_buyer_return_fees = suborder_buyer_return_fees
                                .saturating_add(alloc.buyer_return_fee_vnd.max(0));
                            let payable = allocation_buyer_payable_vnd(alloc)?;
                            suborder_alloc_total =
                                suborder_alloc_total.checked_add(payable).ok_or_else(|| {
                                    PaymentError::LedgerInvariant(
                                        "suborder allocation total overflow".to_string(),
                                    )
                                })?;
                        }
                    }

                    let refund_order_id = matched_alloc_order_id.as_deref().unwrap_or(order_id);

                    let suborder_already_refunded = sum_suborder_refunded_tx(
                        &mut tx,
                        payment.id,
                        refund_order_id,
                        &payment.order_id,
                        total_alloc_count == 1,
                    )
                    .await?;

                    let suborder_remaining_alloc = suborder_alloc_total.saturating_sub(
                        suborder_already_refunded.saturating_add(suborder_buyer_return_fees),
                    );

                    let refund_amount = compute_suborder_refund_amount(
                        payment.amount_vnd,
                        already_refunded.saturating_add(total_buyer_return_fees),
                        total_alloc_count > 0,
                        suborder_remaining_alloc,
                    );

                    if refund_amount == 0 && suborder_held_count > 0 {
                        // 0 VND buyer-payable sub-order inside a multi-shop payment -> cancel allocation.
                        sqlx::query(
                            r#"
                            UPDATE payment_shop_allocations
                            SET escrow_status = 'cancelled'
                            WHERE payment_id = $1 AND order_id = $2 AND escrow_status = 'held'
                            "#,
                        )
                        .bind(payment.id)
                        .bind(refund_order_id)
                        .execute(&mut *tx)
                        .await?;

                        payment_sse =
                            sync_succeeded_payment_after_alloc_cancel_tx(&mut tx, &payment).await?;
                    } else if refund_amount > 0 {
                        // Deterministic key matching OrderService.CancelOrder:
                        // - Primary payment: `"order-cancel-refund:<order_id>"`
                        // - Address surcharge payment: `"order-cancel-refund:<order_id>:<payment_id>"`
                        // so sync CreateRefund and async order.cancelled deduplicate regardless of order.
                        let refund_key = if is_surcharge {
                            order_cancel_surcharge_refund_key(order_id, payment.id)
                        } else {
                            order_cancel_refund_key(order_id)
                        };
                        let refund_id = Uuid::new_v4();
                        let (provider_m_refund_id, provider_status) = if payment.method == "ZALOPAY"
                        {
                            let effective_zalopay = self.effective_zalopay().await?;
                            let app_id = effective_zalopay.effective_app_id()?;
                            (
                                Some(generate_m_refund_id(app_id, refund_id, Utc::now())),
                                Some(REFUND_PROVIDER_STATUS_PENDING),
                            )
                        } else {
                            (None, None)
                        };
                        let inserted_refund = sqlx::query_as::<_, RefundRecord>(
                            r#"
                            INSERT INTO refunds (
                                id, payment_id, order_id, amount_vnd, reason, status, idempotency_key,
                                provider_m_refund_id, provider_status,
                                created_by_service, is_late_payment, affects_escrow
                            )
                            VALUES ($1, $2, $3, $4, 'order_cancelled_auto_refund', 'pending', $5, $6, $7, TRUE, FALSE, TRUE)
                            ON CONFLICT (idempotency_key) DO NOTHING
                            RETURNING *
                            "#,
                        )
                        .bind(refund_id)
                        .bind(payment.id)
                        .bind(refund_order_id)
                        .bind(refund_amount)
                        .bind(&refund_key)
                        .bind(provider_m_refund_id.as_deref())
                        .bind(provider_status)
                        .fetch_optional(&mut *tx)
                        .await?;

                        if let Some(refund) = inserted_refund {
                            if payment.method == "ZALOPAY" {
                                zalopay_auto_refund_ids.push(refund.id);
                            }
                            let channel =
                                resolve_refund_channel_tx(&mut tx, &payment, refund_order_id)
                                    .await?;
                            let draft = build_refund_tx(
                                refund.id,
                                payment.id,
                                refund.amount_vnd,
                                &refund.reason,
                                channel,
                            );
                            if ledger::post_transaction(&mut tx, &draft).await?.is_some() {
                                self.metrics.record_ledger_tx("refund");
                            }

                            // Mark ONLY the cancelled sub-order's allocation as refunded
                            sqlx::query(
                                r#"
                                UPDATE payment_shop_allocations
                                SET escrow_status = 'refunded'
                                WHERE payment_id = $1 AND order_id = $2 AND escrow_status = 'held'
                                "#,
                            )
                            .bind(payment.id)
                            .bind(refund_order_id)
                            .execute(&mut *tx)
                            .await?;

                            let remaining_active_allocs: i64 = sqlx::query_scalar(
                                r#"
                                SELECT COUNT(*)::BIGINT
                                FROM payment_shop_allocations
                                WHERE payment_id = $1
                                  AND escrow_status IN ('awaiting_collection', 'held', 'pending_release')
                                "#,
                            )
                            .bind(payment.id)
                            .fetch_one(&mut *tx)
                            .await?;

                            let remaining_after = payment.amount_vnd.saturating_sub(
                                already_refunded
                                    .saturating_add(total_buyer_return_fees)
                                    .saturating_add(refund.amount_vnd),
                            );

                            if remaining_after == 0 && remaining_active_allocs == 0 {
                                payment_sse = sqlx::query_as::<_, PaymentRecord>(
                                    "UPDATE payments SET status = 'refunded', updated_at = NOW() WHERE id = $1 RETURNING *",
                                )
                                .bind(payment.id)
                                .fetch_optional(&mut *tx)
                                .await?;
                            }

                            // Auto-cancel refund only touches `held` (pre-settlement) escrow or legacy
                            // unsettled payments, verified under `FOR UPDATE` above -> `is_post_settlement = false`.
                            insert_outbox_event(
                                &mut tx,
                                "payment.refunded",
                                &payment.order_group_id,
                                trace_id,
                                build_payment_refunded_payload(
                                    &refund,
                                    &payment,
                                    refund_order_id,
                                    false,
                                ),
                            )
                            .await?;
                        }
                    }
                }
                _ => {}
            }

            if let Some(updated) = payment_sse {
                sse_updated_list.push(updated);
            }
        }

        tx.commit().await?;
        for updated in &sse_updated_list {
            self.emit_sse(updated);
            if updated.status == "cancelled" && !is_reconciliation_topup_payment(updated) {
                if let Err(err) = self
                    .cancel_awaiting_topup_for_original_payment(
                        updated.id,
                        "Đơn hàng gốc đã hủy trong lúc chờ chuyển bù",
                    )
                    .await
                {
                    warn!(
                        trace_id = %trace_id,
                        payment_id = %updated.id,
                        error = %err,
                        "failed to revert awaiting_topup reconciliation item after order.cancelled"
                    );
                }
            }
        }
        for refund_id in zalopay_auto_refund_ids {
            let _ = self
                .dispatch_zalopay_refund_best_effort(refund_id, trace_id)
                .await;
        }
        Ok(true)
    }

    /// Best-effort follow-up after an original payment transitions to `succeeded` on any direct
    /// confirmation path (webhook, ZaloPay callback, expiry scan, reconciliation auto-heal, ASSIGN):
    /// cancels any pending synthetic top-up payment and reverts the `awaiting_topup` queue item back
    /// to `pending` with an accurate note indicating the original payment was paid in full.
    async fn cancel_awaiting_topup_after_original_paid(
        &self,
        orig_payment_id: Uuid,
        trace_id: &str,
    ) {
        if let Err(err) = self
            .cancel_awaiting_topup_for_original_payment(
                orig_payment_id,
                NOTE_ORIG_PAID_BEFORE_TOPUP,
            )
            .await
        {
            warn!(
                trace_id = %trace_id,
                payment_id = %orig_payment_id,
                error = %err,
                "failed to cancel awaiting_topup item after original payment succeeded"
            );
        }
    }

    /// Cancels any pending synthetic top-up payment linked to `orig_payment_id` and reverts its
    /// `awaiting_topup` reconciliation item back to `pending` (UC-A14).
    /// Runs in a dedicated follow-up transaction after `orig_payment_id` is committed as terminal,
    /// preserving the strict DAG lock order (`topup_payment -> reconciliation_queue -> orig_payment`).
    async fn cancel_awaiting_topup_for_original_payment(
        &self,
        orig_payment_id: Uuid,
        note: &str,
    ) -> Result<()> {
        let topup_ids: Vec<Uuid> = sqlx::query_scalar(
            r#"
            SELECT topup_payment_id
            FROM reconciliation_queue
            WHERE expected_payment_id = $1
              AND resolution_status = 'awaiting_topup'
              AND topup_payment_id IS NOT NULL
            ORDER BY id ASC
            "#,
        )
        .bind(orig_payment_id)
        .fetch_all(&self.pool)
        .await?;

        for topup_pid in topup_ids {
            let mut tx = self.pool.begin().await?;
            let cancelled_topup = sqlx::query_as::<_, PaymentRecord>(
                r#"
                UPDATE payments
                SET status = 'cancelled', updated_at = NOW()
                WHERE id = $1 AND status = 'pending'
                RETURNING *
                "#,
            )
            .bind(topup_pid)
            .fetch_optional(&mut *tx)
            .await?;

            revert_awaiting_topup_item_tx(&mut tx, topup_pid, note).await?;
            tx.commit().await?;
            if let Some(ref u) = cancelled_topup {
                self.emit_sse(u);
            }
        }
        Ok(())
    }
}

#[derive(Debug, Clone, sqlx::FromRow)]
struct ZaloPayRefundClaimRow {
    id: Uuid,
    payment_id: Uuid,
    amount_vnd: i64,
    reason: String,
    idempotency_key: String,
    provider_m_refund_id: Option<String>,
    provider_status: Option<String>,
    provider_dispatch_attempted: bool,
    provider_tx_id: Option<String>,
    payment_order_id: String,
    payment_order_group_id: String,
    payment_user_id: String,
    payment_sales_channel: String,
    payment_storefront_shop_id: String,
}

/// Checks whether a duplicate `webhook_events.provider_tx_id` belongs to the SAME provider and
/// target payment/order_ref (true replay) vs a cross-provider or cross-payment collision (p4 Item G).
fn is_same_webhook_target(
    existing_provider: &str,
    existing_payment_id: Option<Uuid>,
    existing_order_ref: Option<&str>,
    incoming_provider: &str,
    incoming_payment_id: Option<Uuid>,
    incoming_order_ref: Option<&str>,
) -> bool {
    if !existing_provider
        .trim()
        .eq_ignore_ascii_case(incoming_provider.trim())
    {
        return false;
    }
    match (existing_payment_id, incoming_payment_id) {
        (Some(ep), Some(ip)) => return ep == ip,
        (Some(_), None) => {
            // Existing event bound to a payment, incoming failed to match a payment:
            // treat as duplicate only when order_ref matches (or incoming omitted order_ref).
            if let (Some(er), Some(ir)) = (
                existing_order_ref.map(str::trim).filter(|s| !s.is_empty()),
                incoming_order_ref.map(str::trim).filter(|s| !s.is_empty()),
            ) {
                return er.eq_ignore_ascii_case(ir);
            }
            return incoming_order_ref.map(str::trim).is_none_or(str::is_empty);
        }
        (None, Some(_)) => {
            if let (Some(er), Some(ir)) = (
                existing_order_ref.map(str::trim).filter(|s| !s.is_empty()),
                incoming_order_ref.map(str::trim).filter(|s| !s.is_empty()),
            ) {
                return er.eq_ignore_ascii_case(ir);
            }
            return false;
        }
        (None, None) => {}
    }
    match (
        existing_order_ref.map(str::trim).filter(|s| !s.is_empty()),
        incoming_order_ref.map(str::trim).filter(|s| !s.is_empty()),
    ) {
        (Some(er), Some(ir)) => er.eq_ignore_ascii_case(ir),
        (None, None) => true,
        _ => false,
    }
}

fn resolve_zalopay_zp_trans_id(
    payment_provider_tx_id: Option<&str>,
    refund_idempotency_key: &str,
) -> Option<String> {
    if let Some(late_tx) = refund_idempotency_key.strip_prefix("late-webhook:") {
        let trimmed = late_tx.trim();
        if !trimmed.is_empty() {
            return Some(trimmed.to_string());
        }
    }
    payment_provider_tx_id
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToString::to_string)
}

// =============================================================================
// Internal Transaction Helpers
// =============================================================================

fn is_unique_violation(err: &sqlx::Error, constraint_substr: &str) -> bool {
    if let sqlx::Error::Database(db_err) = err {
        if db_err.code().as_deref() == Some("23505") {
            return db_err
                .constraint()
                .map(|c| c.contains(constraint_substr))
                .unwrap_or(true);
        }
    }
    false
}

fn map_recon_idempotency_conflict(err: sqlx::Error) -> PaymentError {
    if is_unique_violation(&err, "resolution_idempotency_key") {
        PaymentError::Conflict(
            "idempotency_key already used for a different reconciliation item".to_string(),
        )
    } else {
        PaymentError::Database(err)
    }
}

async fn claim_nats_event_tx(
    tx: &mut Transaction<'_, Postgres>,
    event_id: &str,
    event_type: &str,
) -> Result<bool> {
    let claimed: Option<String> = sqlx::query_scalar(
        r#"
        INSERT INTO processed_nats_events (event_id, event_type)
        VALUES ($1, $2)
        ON CONFLICT (event_id) DO NOTHING
        RETURNING event_id
        "#,
    )
    .bind(event_id)
    .bind(event_type)
    .fetch_optional(&mut **tx)
    .await?;
    Ok(claimed.is_some())
}

async fn lock_payment_group_tx(
    tx: &mut Transaction<'_, Postgres>,
    order_id: &str,
    order_group_id: &str,
) -> Result<Vec<PaymentRecord>> {
    let rows = sqlx::query_as::<_, PaymentRecord>(
        r#"
        SELECT * FROM payments
        WHERE order_id = $1 OR order_group_id = $2
        ORDER BY id ASC
        FOR UPDATE
        "#,
    )
    .bind(order_id)
    .bind(order_group_id)
    .fetch_all(&mut **tx)
    .await?;
    Ok(rows)
}

/// Locks ALL `payments` rows across one or more `(order_id, order_group_id)` groups in a single
/// `ORDER BY id ASC FOR UPDATE` query, preserving strict global lock ordering when an order has
/// both a primary checkout payment and one or more address-change surcharge payments.
async fn lock_payment_groups_tx(
    tx: &mut Transaction<'_, Postgres>,
    group_keys: &[(String, String)],
) -> Result<Vec<PaymentRecord>> {
    if group_keys.is_empty() {
        return Ok(Vec::new());
    }
    let mut order_ids: Vec<String> = Vec::with_capacity(group_keys.len());
    let mut group_ids: Vec<String> = Vec::with_capacity(group_keys.len());
    for (oid, gid) in group_keys {
        let oid = oid.trim();
        if !oid.is_empty() && !order_ids.iter().any(|x| x == oid) {
            order_ids.push(oid.to_string());
        }
        let gid = gid.trim();
        if !gid.is_empty() && !group_ids.iter().any(|x| x == gid) {
            group_ids.push(gid.to_string());
        }
    }
    if order_ids.is_empty() && group_ids.is_empty() {
        return Ok(Vec::new());
    }
    let rows = sqlx::query_as::<_, PaymentRecord>(
        r#"
        SELECT * FROM payments
        WHERE (cardinality($1::TEXT[]) > 0 AND order_id = ANY($1))
           OR (cardinality($2::TEXT[]) > 0 AND order_group_id = ANY($2))
        ORDER BY id ASC
        FOR UPDATE
        "#,
    )
    .bind(&order_ids)
    .bind(&group_ids)
    .fetch_all(&mut **tx)
    .await?;
    Ok(rows)
}

/// Discovers linked `(payment_id, order_id, order_group_id)` rows for F11 rolling-24h aggregation
/// across a primary order payment and its `address-surcharge:*` payments using the strict T27j
/// matching rule (`service.rs:5043-5056`): non-empty trimmed `order_code` (case-insensitive) +
/// exact `shop_id` + exact buyer `payments.user_id` (R1-pay-03).
async fn find_linked_f11_payments_tx(
    tx: &mut Transaction<'_, Postgres>,
    target_order_id: &str,
    shop_id: &str,
    order_code: &str,
    buyer_user_id: &str,
) -> Result<Vec<(Uuid, String, String)>> {
    let clean_code = order_code.trim();
    if clean_code.is_empty() || shop_id.trim().is_empty() || buyer_user_id.trim().is_empty() {
        return Ok(Vec::new());
    }
    let target_is_surcharge = is_address_surcharge_idempotency_key(Some(target_order_id));
    let rows: Vec<(Uuid, String, String)> = sqlx::query_as(
        r#"
        SELECT DISTINCT p.id, p.order_id, p.order_group_id
        FROM payment_shop_allocations a
        JOIN payments p ON p.id = a.payment_id
        WHERE a.shop_id = $1
          AND a.order_code IS NOT NULL
          AND BTRIM(a.order_code) <> ''
          AND LOWER(BTRIM(a.order_code)) = LOWER($2)
          AND p.user_id = $3
          AND ($4::BOOLEAN OR a.order_id LIKE 'address-surcharge:%')
        "#,
    )
    .bind(shop_id)
    .bind(clean_code)
    .bind(buyer_user_id)
    .bind(target_is_surcharge)
    .fetch_all(&mut **tx)
    .await?;
    Ok(rows)
}

/// Runs a COD reconciliation row operation with bounded retry on PostgreSQL deadlock (`40P01`)
/// and propagates any persistent `40P01` without converting it into a fake row error (R1-pay-02).
pub async fn run_cod_row_with_deadlock_retry<T, F, Fut>(
    max_retries: u32,
    base_backoff: std::time::Duration,
    mut op: F,
) -> Result<T>
where
    F: FnMut() -> Fut,
    Fut: std::future::Future<Output = Result<T>>,
{
    let mut attempt = 0_u32;
    loop {
        match op().await {
            Ok(val) => return Ok(val),
            Err(err) => match decide_cod_row_error_action(&err, attempt, max_retries) {
                CodRowErrorAction::RetryDeadlock => {
                    attempt += 1;
                    let delay = base_backoff.saturating_mul(attempt);
                    if !delay.is_zero() {
                        tokio::time::sleep(delay).await;
                    }
                }
                CodRowErrorAction::FailRunOnDeadlock | CodRowErrorAction::IsolateRowError => {
                    return Err(err);
                }
            },
        }
    }
}

fn build_order_ref_set(order_id: &str, surcharge_refs: &[String]) -> Vec<String> {
    let mut refs = Vec::with_capacity(1 + surcharge_refs.len());
    let primary = order_id.trim();
    if !primary.is_empty() {
        refs.push(primary.to_string());
    }
    for raw in surcharge_refs {
        let trimmed = raw.trim();
        if !trimmed.is_empty() && !refs.iter().any(|r| r == trimmed) {
            refs.push(trimmed.to_string());
        }
    }
    refs
}

/// Whether a direct payment can no longer be confirmed, so the shop has to return the transfer.
async fn direct_payment_closed_tx(
    tx: &mut Transaction<'_, Postgres>,
    group: &[PaymentRecord],
    locked: &PaymentRecord,
) -> Result<bool> {
    Ok(locked.status != "pending"
        || has_conflicting_succeeded_payment(group, locked)
        || has_cancelled_allocation_tx(tx, locked.id).await?)
}

async fn has_cancelled_allocation_tx(
    tx: &mut Transaction<'_, Postgres>,
    payment_id: Uuid,
) -> Result<bool> {
    let exists: bool = sqlx::query_scalar(
        r#"
        SELECT EXISTS(
            SELECT 1 FROM payment_shop_allocations
            WHERE payment_id = $1 AND escrow_status = 'cancelled'
        )
        "#,
    )
    .bind(payment_id)
    .fetch_one(&mut **tx)
    .await?;
    Ok(exists)
}

/// Validates an idempotent refund replay against the existing row (review-B P2-8 / review2-P P3-8).
/// For single-shop payments, allows `requested_order_id` to match `payment.order_group_id` or
/// `payment.order_id` even though `refunds.order_id` stores `alloc.order_id`.
async fn validate_existing_refund_replay<'e, E>(
    executor: E,
    existing: &RefundRecord,
    input: &CreateRefundInput,
) -> Result<()>
where
    E: sqlx::Executor<'e, Database = Postgres>,
{
    if validate_refund_idempotency_match(
        existing,
        input.payment_id,
        &input.order_id,
        input.amount_vnd,
        &[],
    )
    .is_ok()
    {
        return Ok(());
    }

    let aliases: Option<(String, String)> = sqlx::query_as(
        r#"
        SELECT p.order_id, p.order_group_id
        FROM payments p
        WHERE p.id = $1
          AND (SELECT COUNT(*)::BIGINT FROM payment_shop_allocations WHERE payment_id = p.id) <= 1
        "#,
    )
    .bind(existing.payment_id)
    .fetch_optional(executor)
    .await?;

    if let Some((pay_order_id, pay_group_id)) = aliases {
        return validate_refund_idempotency_match(
            existing,
            input.payment_id,
            &input.order_id,
            input.amount_vnd,
            &[pay_order_id.as_str(), pay_group_id.as_str()],
        );
    }

    validate_refund_idempotency_match(
        existing,
        input.payment_id,
        &input.order_id,
        input.amount_vnd,
        &[],
    )
}

/// Syncs a `succeeded` payment after a 0 VND allocation is cancelled (by `order.cancelled` or
/// failed-delivery `order.returned`) (review2-P P3-9 + ponytail):
/// - 0 VND full payment with 0 active allocations -> `'cancelled'`.
/// - Paid multi-shop payment with 0 active allocations and 100% refunded -> `'refunded'`.
async fn sync_succeeded_payment_after_alloc_cancel_tx(
    tx: &mut Transaction<'_, Postgres>,
    payment: &PaymentRecord,
) -> Result<Option<PaymentRecord>> {
    if payment.amount_vnd == 0 {
        let remaining_active: i64 = sqlx::query_scalar(
            r#"
            SELECT COUNT(*)::BIGINT
            FROM payment_shop_allocations
            WHERE payment_id = $1
              AND escrow_status IN ('awaiting_collection', 'held', 'pending_release', 'released')
            "#,
        )
        .bind(payment.id)
        .fetch_one(&mut **tx)
        .await?;

        if remaining_active == 0 {
            let updated = sqlx::query_as::<_, PaymentRecord>(
                "UPDATE payments SET status = 'cancelled', updated_at = NOW() WHERE id = $1 RETURNING *",
            )
            .bind(payment.id)
            .fetch_one(&mut **tx)
            .await?;
            return Ok(Some(updated));
        }
        return Ok(None);
    }

    let remaining_active_allocs: i64 = sqlx::query_scalar(
        r#"
        SELECT COUNT(*)::BIGINT
        FROM payment_shop_allocations
        WHERE payment_id = $1
          AND escrow_status IN ('awaiting_collection', 'held', 'pending_release')
        "#,
    )
    .bind(payment.id)
    .fetch_one(&mut **tx)
    .await?;

    if remaining_active_allocs == 0 {
        let already_refunded: i64 = sqlx::query_scalar(
            r#"
            SELECT COALESCE(SUM(amount_vnd), 0)::BIGINT
            FROM refunds
            WHERE payment_id = $1
              AND status IN ('pending', 'completed', 'manual_review')
              AND affects_escrow
              AND NOT is_late_payment
            "#,
        )
        .bind(payment.id)
        .fetch_one(&mut **tx)
        .await?;

        if already_refunded >= payment.amount_vnd && already_refunded > 0 {
            let updated = sqlx::query_as::<_, PaymentRecord>(
                "UPDATE payments SET status = 'refunded', updated_at = NOW() WHERE id = $1 RETURNING *",
            )
            .bind(payment.id)
            .fetch_one(&mut **tx)
            .await?;
            return Ok(Some(updated));
        }
    }
    Ok(None)
}

/// Recomputes and updates parent COD payment status from its allocations in a single query.
/// Returns `Some(updated)` if status changed, or `None` if unchanged (R2 / P2-9 / ponytail).
async fn sync_cod_payment_status_tx(
    tx: &mut Transaction<'_, Postgres>,
    payment_id: Uuid,
    current_status: &str,
) -> Result<Option<PaymentRecord>> {
    let (remaining_awaiting, collected_unrefunded, refunded_count): (i64, i64, i64) =
        sqlx::query_as(
            r#"
            SELECT
                COUNT(*) FILTER (WHERE escrow_status = 'awaiting_collection')::BIGINT,
                COUNT(*) FILTER (WHERE escrow_status IN ('held', 'pending_release', 'released'))::BIGINT,
                COUNT(*) FILTER (WHERE escrow_status = 'refunded')::BIGINT
            FROM payment_shop_allocations
            WHERE payment_id = $1
            "#,
        )
        .bind(payment_id)
        .fetch_one(&mut **tx)
        .await?;

    let next_status =
        resolve_cod_payment_status(remaining_awaiting, collected_unrefunded, refunded_count);
    if next_status == current_status {
        return Ok(None);
    }

    let updated = sqlx::query_as::<_, PaymentRecord>(
        r#"
        UPDATE payments
        SET status = $1,
            paid_at = CASE WHEN $1 = 'succeeded' THEN COALESCE(paid_at, NOW()) ELSE paid_at END,
            updated_at = NOW()
        WHERE id = $2
        RETURNING *
        "#,
    )
    .bind(next_status)
    .bind(payment_id)
    .fetch_one(&mut **tx)
    .await?;
    Ok(Some(updated))
}

enum CodRowOutcome {
    Matched {
        item: ReconciliationItemRecord,
        matched_vnd: i64,
    },
    AlreadyReconciled(ReconciliationItemRecord),
    MissingLocal(ReconciliationItemRecord),
    AmountMismatch(ReconciliationItemRecord),
    NotDelivered(ReconciliationItemRecord),
}

struct CodShippingMeta {
    tracking_code: Option<String>,
    carrier_code: Option<String>,
    order_code: Option<String>,
}

impl CodShippingMeta {
    fn from_opts(
        tracking_code: Option<&str>,
        carrier_code: Option<&str>,
        order_code: Option<&str>,
    ) -> Option<Self> {
        let tracking_code = tracking_code
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(ToString::to_string);
        let carrier_code = carrier_code
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(|s| s.to_ascii_lowercase());
        let order_code = order_code
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(ToString::to_string);
        if tracking_code.is_none() && carrier_code.is_none() && order_code.is_none() {
            None
        } else {
            Some(Self {
                tracking_code,
                carrier_code,
                order_code,
            })
        }
    }
}

/// Idempotently collects COD funds (`Debit cod_receivable / Credit escrow_liability`) for
/// `awaiting_collection` allocations matching `order_id` (and optional `shop_filter`), transitions
/// allocations to `held`, persists optional shipping tracking metadata (`E20`), emits
/// `payment.succeeded`, and syncs parent COD payment status.
/// Shared by `process_order_delivered_event_with_shipping`, `process_order_completed_event`,
/// `process_order_returned_event`, and `release_escrow` (P0-1).
/// Also accepts `payments.status = 'refunded'` purely to backfill shipping tracking metadata
/// when a delayed `order.delivered` arrives after a COD order was already returned & fully refunded,
/// without posting any collection ledger entry or `payment.succeeded` outbox event.
async fn collect_cod_order_allocations_tx(
    tx: &mut Transaction<'_, Postgres>,
    order_id: &str,
    shop_filter: Option<&str>,
    shipping_meta: Option<&CodShippingMeta>,
    trace_id: &str,
    metrics: &Metrics,
) -> Result<Option<PaymentRecord>> {
    let target_meta: Option<(Uuid, String, String)> = sqlx::query_as(
        r#"
        SELECT p.id, p.order_id, p.order_group_id
        FROM payments p
        LEFT JOIN payment_shop_allocations a ON a.payment_id = p.id
        WHERE (a.order_id = $1 OR p.order_id = $1 OR p.order_group_id = $1)
          AND p.method = 'COD'
          AND p.status IN ('pending', 'succeeded', 'refunded')
        ORDER BY p.created_at DESC
        LIMIT 1
        "#,
    )
    .bind(order_id)
    .fetch_optional(&mut **tx)
    .await?;

    let Some((target_pid, pay_order_id, pay_group_id)) = target_meta else {
        return Ok(None);
    };

    // D9-bis point 9: lock entire checkout payment group before inserting `payment.succeeded`.
    let group = lock_payment_group_tx(tx, &pay_order_id, &pay_group_id).await?;
    let Some(payment) = group.into_iter().find(|p| {
        p.id == target_pid
            && p.method == "COD"
            && matches!(p.status.as_str(), "pending" | "succeeded" | "refunded")
    }) else {
        return Ok(None);
    };

    let track_opt = shipping_meta.and_then(|m| m.tracking_code.as_deref());
    let carrier_opt = shipping_meta.and_then(|m| m.carrier_code.as_deref());
    let order_code_opt = shipping_meta.and_then(|m| m.order_code.as_deref());

    // Never collect additional cash or emit `payment.succeeded` when the payment is already
    // fully refunded; only allow shipping metadata backfill below.
    let awaiting_allocs = if payment.status == "refunded" {
        Vec::new()
    } else {
        sqlx::query_as::<_, ShopAllocationRecord>(
            r#"
            SELECT * FROM payment_shop_allocations
            WHERE payment_id = $1
              AND (order_id = $2 OR $2 = $3 OR $2 = $4)
              AND ($5::TEXT IS NULL OR shop_id = $5)
              AND escrow_status = 'awaiting_collection'
            ORDER BY id ASC
            FOR UPDATE
            "#,
        )
        .bind(payment.id)
        .bind(order_id)
        .bind(&payment.order_id)
        .bind(&payment.order_group_id)
        .bind(shop_filter)
        .fetch_all(&mut **tx)
        .await?
    };

    if awaiting_allocs.is_empty() {
        // E20: Even if allocation was already collected (e.g. `order.completed` arrived before
        // `order.delivered` or 0-VND COD), still persist tracking_code/carrier_code/order_code.
        if shipping_meta.is_some() {
            sqlx::query(
                r#"
                UPDATE payment_shop_allocations
                SET tracking_code = CASE
                        WHEN cod_reconciled_at IS NOT NULL THEN COALESCE(NULLIF(BTRIM(tracking_code), ''), NULLIF(BTRIM($6), ''))
                        ELSE COALESCE(NULLIF(BTRIM($6), ''), tracking_code)
                    END,
                    carrier_code = CASE
                        WHEN cod_reconciled_at IS NOT NULL THEN COALESCE(NULLIF(BTRIM(carrier_code), ''), NULLIF(BTRIM($7), ''))
                        ELSE COALESCE(NULLIF(BTRIM($7), ''), carrier_code)
                    END,
                    order_code = COALESCE(NULLIF(BTRIM(order_code), ''), NULLIF(BTRIM($8), ''))
                WHERE payment_id = $1
                  AND (order_id = $2 OR $2 = $3 OR $2 = $4)
                  AND ($5::TEXT IS NULL OR shop_id = $5)
                  AND escrow_status IN ('held', 'pending_release', 'released', 'refunded')
                "#,
            )
            .bind(payment.id)
            .bind(order_id)
            .bind(&payment.order_id)
            .bind(&payment.order_group_id)
            .bind(shop_filter)
            .bind(track_opt)
            .bind(carrier_opt)
            .bind(order_code_opt)
            .execute(&mut **tx)
            .await?;
        }

        // Legacy single-order COD without shop_allocations rows
        let total_allocs: i64 = sqlx::query_scalar(
            "SELECT COUNT(*)::BIGINT FROM payment_shop_allocations WHERE payment_id = $1",
        )
        .bind(payment.id)
        .fetch_one(&mut **tx)
        .await?;

        if total_allocs == 0 && payment.status == "pending" && payment.amount_vnd > 0 {
            let channel =
                ChannelAttribution::from_db(&payment.sales_channel, &payment.storefront_shop_id);
            let draft =
                build_cod_collect_tx(payment.id, order_id, None, payment.amount_vnd, channel);
            if ledger::post_transaction(tx, &draft).await?.is_some() {
                metrics.record_ledger_tx("payment_cod");
            }
            let updated = sqlx::query_as::<_, PaymentRecord>(
                r#"
                UPDATE payments
                SET status = 'succeeded', paid_at = COALESCE(paid_at, NOW()), updated_at = NOW()
                WHERE id = $1
                RETURNING *
                "#,
            )
            .bind(payment.id)
            .fetch_one(&mut **tx)
            .await?;

            insert_outbox_event(
                tx,
                "payment.succeeded",
                &updated.order_group_id,
                trace_id,
                json!({
                    "payment_id": updated.id.to_string(),
                    "order_group_id": updated.order_group_id,
                    "order_id": order_id,
                    "user_id": updated.user_id,
                    "amount_vnd": updated.amount_vnd,
                    "method": "COD",
                    "provider_tx_id": format!("{}:{order_id}", updated.provider_order_code),
                    "sales_channel": updated.sales_channel,
                    "storefront_shop_id": updated.storefront_shop_id,
                }),
            )
            .await?;
            return Ok(Some(updated));
        }

        return Ok(None);
    }

    // review2-P P2-7: aggregate per `(order_id, shop_id)` before posting `cod-collect` ledger
    // transactions (scoped with `shop_id`) so multiple allocations sharing an `order_id` never
    // collide on idempotency_key and drop collected cash.
    let mut per_order_shop_collected: Vec<(String, String, i64, ChannelAttribution)> = Vec::new();
    let mut per_order_collected: Vec<(String, i64)> = Vec::new();
    for alloc in awaiting_allocs {
        let sub_payable = allocation_buyer_payable_vnd(&alloc)?;
        sqlx::query(
            r#"
            UPDATE payment_shop_allocations
            SET escrow_status = 'held',
                tracking_code = COALESCE(NULLIF(BTRIM($2), ''), tracking_code),
                carrier_code = COALESCE(NULLIF(BTRIM($3), ''), carrier_code),
                order_code = COALESCE(NULLIF(BTRIM(order_code), ''), NULLIF(BTRIM($4), ''))
            WHERE id = $1
            "#,
        )
        .bind(alloc.id)
        .bind(track_opt)
        .bind(carrier_opt)
        .bind(order_code_opt)
        .execute(&mut **tx)
        .await?;

        if let Some(entry) = per_order_shop_collected
            .iter_mut()
            .find(|(oid, sid, _, _)| oid == &alloc.order_id && sid == &alloc.shop_id)
        {
            entry.2 = entry
                .2
                .checked_add(sub_payable)
                .ok_or_else(|| PaymentError::LedgerInvariant("COD collect overflow".to_string()))?;
        } else {
            per_order_shop_collected.push((
                alloc.order_id.clone(),
                alloc.shop_id.clone(),
                sub_payable,
                ChannelAttribution::from_db(&alloc.sales_channel, &alloc.storefront_shop_id),
            ));
        }

        if let Some(entry) = per_order_collected
            .iter_mut()
            .find(|(oid, _)| oid == &alloc.order_id)
        {
            entry.1 = entry
                .1
                .checked_add(sub_payable)
                .ok_or_else(|| PaymentError::LedgerInvariant("COD collect overflow".to_string()))?;
        } else {
            per_order_collected.push((alloc.order_id, sub_payable));
        }
    }

    for (collected_order_id, collected_shop_id, collected_vnd, ch) in &per_order_shop_collected {
        if *collected_vnd > 0 {
            let draft = build_cod_collect_tx(
                payment.id,
                collected_order_id,
                Some(collected_shop_id),
                *collected_vnd,
                ch.clone(),
            );
            if ledger::post_transaction(tx, &draft).await?.is_some() {
                metrics.record_ledger_tx("payment_cod");
            }
        }
    }

    let sse_updated = sync_cod_payment_status_tx(tx, payment.id, &payment.status).await?;

    for (collected_order_id, collected_vnd) in &per_order_collected {
        insert_outbox_event(
            tx,
            "payment.succeeded",
            &payment.order_group_id,
            trace_id,
            json!({
                "payment_id": payment.id.to_string(),
                "order_group_id": payment.order_group_id,
                "order_id": collected_order_id,
                "user_id": payment.user_id,
                "amount_vnd": collected_vnd,
                "method": "COD",
                "provider_tx_id": format!("{}:{collected_order_id}", payment.provider_order_code),
                "sales_channel": payment.sales_channel,
                "storefront_shop_id": payment.storefront_shop_id,
            }),
        )
        .await?;

        info!(
            trace_id = %trace_id,
            payment_id = %payment.id,
            order_id = %collected_order_id,
            collected_order_vnd = collected_vnd,
            "COD delivery collected into escrow_liability"
        );
    }

    Ok(sse_updated)
}

fn clamp_hold_hours(hours: i64) -> i32 {
    hours.clamp(0, 24 * 365 * 10) as i32
}

/// P0-1: Transaction-scoped PostgreSQL advisory lock per normalized `provider_tx_id`.
/// MUST always be acquired at the start of the transaction BEFORE locking `reconciliation_queue`
/// or `payments` group rows so the global lock graph remains strictly acyclic.
async fn lock_provider_tx_xact(
    tx: &mut Transaction<'_, Postgres>,
    provider_tx_id: &str,
) -> Result<()> {
    if provider_tx_id.is_empty() {
        return Ok(());
    }
    sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended($1, 7071))")
        .bind(provider_tx_id)
        .execute(&mut **tx)
        .await?;
    Ok(())
}

/// P0-1 & P1-1: Single canonical check across ALL `gateway_clearing` debit paths whether
/// `provider_tx_id` has already been accounted for on paid `payments` (`succeeded`/`refunded`),
/// finalized `reconciliation_queue` (`assigned`/`refunded`), or tx-scoped `refunds`
/// (`late-webhook:`, `recon-refund:`, `recon-overpay:`).
async fn check_provider_tx_accounting_tx(
    tx: &mut Transaction<'_, Postgres>,
    provider_tx_id: &str,
) -> Result<ProviderTxAccountingState> {
    if provider_tx_id.is_empty() {
        return Ok(ProviderTxAccountingState::default());
    }
    let row = sqlx::query(
        r#"
        SELECT
            EXISTS(
                SELECT 1 FROM payments
                WHERE provider_tx_id = $1
                  AND status IN ('succeeded', 'refunded')
            ) AS on_payment,
            EXISTS(
                SELECT 1 FROM reconciliation_queue
                WHERE provider_tx_id = $1
                  AND resolution_status IN ('assigned', 'refunded')
            ) AS recon_queue_finalized,
            EXISTS(
                SELECT 1 FROM refunds
                WHERE idempotency_key IN ($2, $3, $4)
            ) AS has_tx_refund
        "#,
    )
    .bind(provider_tx_id)
    .bind(late_payment_refund_key(provider_tx_id))
    .bind(reconciliation_refund_key(provider_tx_id))
    .bind(reconciliation_overpay_key(provider_tx_id))
    .fetch_one(&mut **tx)
    .await?;

    Ok(ProviderTxAccountingState {
        on_payment: row.try_get("on_payment")?,
        recon_queue_finalized: row.try_get("recon_queue_finalized")?,
        has_tx_refund: row.try_get("has_tx_refund")?,
    })
}

/// P2-1: Auto-closes any open (`pending`/`suspended`) `reconciliation_queue` rows for
/// `provider_tx_id` inside the SAME advisory-locked transaction when the transfer is accounted
/// via webhook, reconciliation, or expiration scanner so queue rows never stay stuck in `pending`.
#[allow(clippy::too_many_arguments)]
async fn auto_close_reconciliation_queue_tx(
    tx: &mut Transaction<'_, Postgres>,
    provider_tx_id: &str,
    resolution_status: &str,
    payment_id: Uuid,
    expected_amount_vnd: i64,
    refund_id: Option<Uuid>,
    source_note: &str,
) -> Result<()> {
    let action = if resolution_status == "assigned" {
        "ASSIGN"
    } else {
        "REFUND"
    };
    sqlx::query(
        r#"
        UPDATE reconciliation_queue
        SET resolution_status = $1,
            expected_payment_id = COALESCE(expected_payment_id, $2),
            expected_amount_vnd = COALESCE(expected_amount_vnd, $3),
            resolution_refund_id = COALESCE(resolution_refund_id, $4),
            resolution_action = $5,
            resolution_payment_id = COALESCE(resolution_payment_id, $2),
            notes = CASE
                WHEN COALESCE(BTRIM(notes), '') = '' THEN $6
                ELSE notes || ' | ' || $6
            END,
            resolved_at = NOW()
        WHERE provider_tx_id = $7
          AND resolution_status IN ('pending', 'suspended')
        "#,
    )
    .bind(resolution_status)
    .bind(payment_id)
    .bind(expected_amount_vnd)
    .bind(refund_id)
    .bind(action)
    .bind(source_note)
    .bind(provider_tx_id)
    .execute(&mut **tx)
    .await?;
    Ok(())
}

/// P1-1: Inserts a `reconciliation_queue` row idempotently per `provider_tx_id` using
/// `WHERE NOT EXISTS (...) ON CONFLICT DO NOTHING` (never triggers `25P02` tx abort, requires no
/// `SAVEPOINT`, and works safely even if the conditional unique index in 0004 was skipped).
#[allow(clippy::too_many_arguments)]
async fn enqueue_reconciliation_item_tx(
    tx: &mut Transaction<'_, Postgres>,
    webhook_event_id: Option<Uuid>,
    provider: &str,
    provider_tx_id: &str,
    expected_payment_id: Option<Uuid>,
    order_ref: Option<&str>,
    expected_amount_vnd: Option<i64>,
    actual_amount_vnd: i64,
    reason: &str,
    occurred_at: Option<DateTime<Utc>>,
    source_type: &str,
    tracking_code: Option<&str>,
) -> Result<()> {
    enqueue_reconciliation_item_with_note_tx(
        tx,
        webhook_event_id,
        provider,
        provider_tx_id,
        expected_payment_id,
        order_ref,
        expected_amount_vnd,
        actual_amount_vnd,
        reason,
        occurred_at,
        source_type,
        tracking_code,
        None,
    )
    .await
}

#[allow(clippy::too_many_arguments)]
async fn enqueue_reconciliation_item_with_note_tx(
    tx: &mut Transaction<'_, Postgres>,
    webhook_event_id: Option<Uuid>,
    provider: &str,
    provider_tx_id: &str,
    expected_payment_id: Option<Uuid>,
    order_ref: Option<&str>,
    expected_amount_vnd: Option<i64>,
    actual_amount_vnd: i64,
    reason: &str,
    occurred_at: Option<DateTime<Utc>>,
    source_type: &str,
    tracking_code: Option<&str>,
    notes: Option<&str>,
) -> Result<()> {
    let tracking = tracking_code.map(str::trim).unwrap_or("");
    let clean_notes = notes.map(str::trim).filter(|s| !s.is_empty());
    sqlx::query(
        r#"
        INSERT INTO reconciliation_queue (
            webhook_event_id, provider, provider_tx_id, expected_payment_id,
            order_ref, expected_amount_vnd, actual_amount_vnd, reason, occurred_at,
            source_type, tracking_code, notes
        )
        SELECT $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12
        WHERE NOT EXISTS (
            SELECT 1 FROM reconciliation_queue WHERE provider_tx_id = $3
        )
        ON CONFLICT DO NOTHING
        "#,
    )
    .bind(webhook_event_id)
    .bind(provider)
    .bind(provider_tx_id)
    .bind(expected_payment_id)
    .bind(order_ref)
    .bind(expected_amount_vnd)
    .bind(actual_amount_vnd)
    .bind(reason)
    .bind(occurred_at)
    .bind(source_type)
    .bind(tracking)
    .bind(clean_notes)
    .execute(&mut **tx)
    .await?;
    Ok(())
}

/// E20 / E20-bis COD file queue upsert helper:
/// - If an open (`pending`/`suspended`) row already exists for `provider_tx_id`, refreshes
///   its reason/amounts/order_ref in place (idempotent across file re-uploads).
/// - If a finalized (`assigned`/`refunded`/`ignored`) row already occupies `provider_tx_id`,
///   leaves it closed without duplicating.
/// - Otherwise inserts a new `pending` queue row with `source_type = 'cod_file'`.
#[allow(clippy::too_many_arguments)]
async fn enqueue_cod_reconciliation_item_tx(
    tx: &mut Transaction<'_, Postgres>,
    carrier_code: &str,
    provider_tx_id: &str,
    tracking_code: &str,
    expected_payment_id: Option<Uuid>,
    order_ref: Option<&str>,
    expected_amount_vnd: Option<i64>,
    actual_amount_vnd: i64,
    reason: &str,
    occurred_at: Option<DateTime<Utc>>,
) -> Result<()> {
    let existing_status: Option<String> = sqlx::query_scalar(
        "SELECT resolution_status FROM reconciliation_queue WHERE provider_tx_id = $1 LIMIT 1",
    )
    .bind(provider_tx_id)
    .fetch_optional(&mut **tx)
    .await?;

    match existing_status.as_deref() {
        Some("pending" | "suspended") => {
            sqlx::query(
                r#"
                UPDATE reconciliation_queue
                SET expected_payment_id = COALESCE($1, expected_payment_id),
                    order_ref = COALESCE($2, order_ref),
                    expected_amount_vnd = COALESCE($3, expected_amount_vnd),
                    actual_amount_vnd = $4,
                    reason = $5,
                    occurred_at = COALESCE($6, occurred_at),
                    source_type = 'cod_file',
                    tracking_code = COALESCE(NULLIF(BTRIM($7), ''), tracking_code)
                WHERE provider_tx_id = $8
                  AND resolution_status IN ('pending', 'suspended')
                "#,
            )
            .bind(expected_payment_id)
            .bind(order_ref)
            .bind(expected_amount_vnd)
            .bind(actual_amount_vnd)
            .bind(reason)
            .bind(occurred_at)
            .bind(tracking_code)
            .bind(provider_tx_id)
            .execute(&mut **tx)
            .await?;
            Ok(())
        }
        Some(_) => Ok(()),
        None => {
            enqueue_reconciliation_item_tx(
                tx,
                None,
                carrier_code,
                provider_tx_id,
                expected_payment_id,
                order_ref,
                expected_amount_vnd,
                actual_amount_vnd,
                reason,
                occurred_at,
                "cod_file",
                Some(tracking_code),
            )
            .await
        }
    }
}

/// E20-bis: Auto-closes open (`pending`/`suspended`) COD reconciliation queue entries for
/// `(carrier_code, tracking_code)` created strictly BEFORE `created_before` (`run_created_at`)
/// inside the SAME transaction when the row matches.
/// - Items created by the current run (`created_at >= created_before`) stay `pending`.
/// - `cod_carrier_mismatch` is NEVER auto-closed, and the `tracking_code` branch strictly filters
///   by `LOWER(BTRIM(provider)) = carrier_code` so one carrier's match never closes another carrier's queue item.
/// - When `only_reasons` is `Some(reasons)`, restricts closing strictly to those `reason` values.
#[allow(clippy::too_many_arguments)]
async fn auto_close_cod_reconciliation_queue_tx(
    tx: &mut Transaction<'_, Postgres>,
    carrier_code: &str,
    cod_provider_tx_id: &str,
    tracking_code: &str,
    payment_id: Uuid,
    expected_amount_vnd: i64,
    source_note: &str,
    only_reasons: Option<&[&str]>,
    created_before: DateTime<Utc>,
) -> Result<()> {
    let reason_filter: Option<Vec<String>> =
        only_reasons.map(|list| list.iter().map(|s| (*s).to_string()).collect());
    sqlx::query(
        r#"
        UPDATE reconciliation_queue
        SET resolution_status = 'assigned',
            expected_payment_id = COALESCE(expected_payment_id, $1),
            expected_amount_vnd = COALESCE(expected_amount_vnd, $2),
            resolution_action = 'ASSIGN',
            resolution_payment_id = COALESCE(resolution_payment_id, $1),
            notes = CASE
                WHEN COALESCE(BTRIM(notes), '') = '' THEN $3
                ELSE notes || ' | ' || $3
            END,
            resolved_at = NOW()
        WHERE resolution_status IN ('pending', 'suspended')
          AND created_at < $7
          AND reason <> 'cod_carrier_mismatch'
          AND (
              provider_tx_id = $4
              OR (
                  source_type = 'cod_file'
                  AND LOWER(BTRIM(provider)) = $8
                  AND tracking_code <> ''
                  AND tracking_code = $5
              )
          )
          AND ($6::TEXT[] IS NULL OR reason = ANY($6))
        "#,
    )
    .bind(payment_id)
    .bind(expected_amount_vnd)
    .bind(source_note)
    .bind(cod_provider_tx_id)
    .bind(tracking_code)
    .bind(reason_filter)
    .bind(created_before)
    .bind(carrier_code)
    .execute(&mut **tx)
    .await?;
    Ok(())
}

#[allow(clippy::too_many_arguments)]
async fn record_late_payment_refund_tx(
    tx: &mut Transaction<'_, Postgres>,
    payment: &PaymentRecord,
    provider_tx_id: &str,
    amount_vnd: i64,
    pending_next_status: Option<&str>,
    accounting_source: &str,
    zalopay_app_id: Option<i32>,
    metrics: &Metrics,
) -> Result<()> {
    // P0-1 defense-in-depth: never debit gateway_clearing or insert a second refund if this
    // provider_tx_id was already accounted for by payments, reconciliation_queue, or refunds.
    let acct = check_provider_tx_accounting_tx(tx, provider_tx_id).await?;
    if acct.is_accounted() {
        return Ok(());
    }

    if let Some(next_status) = pending_next_status {
        sqlx::query(
            r#"
            UPDATE payments
            SET status = $1, updated_at = NOW()
            WHERE id = $2 AND status = 'pending'
            "#,
        )
        .bind(next_status)
        .bind(payment.id)
        .execute(&mut **tx)
        .await?;

        sqlx::query(
            r#"
            UPDATE payment_shop_allocations
            SET escrow_status = 'cancelled'
            WHERE payment_id = $1 AND escrow_status IN ('awaiting_collection', 'held')
            "#,
        )
        .bind(payment.id)
        .execute(&mut **tx)
        .await?;
    }

    let channel = ChannelAttribution::from_db(&payment.sales_channel, &payment.storefront_shop_id);
    let ledger_draft = build_late_payment_refund_tx(provider_tx_id, amount_vnd, channel);
    if ledger::post_transaction(tx, &ledger_draft).await?.is_some() {
        metrics.record_ledger_tx("late_payment_refund");
    }

    // review2-P P1-1: single canonical idempotency key across webhook, expiry scanner, and reconciliation.
    let refund_key = late_payment_refund_key(provider_tx_id);
    let refund_id = Uuid::new_v4();
    let (provider_m_refund_id, provider_status) = if payment.method == "ZALOPAY" {
        if let Some(app_id) = zalopay_app_id {
            (
                Some(generate_m_refund_id(app_id, refund_id, Utc::now())),
                Some(REFUND_PROVIDER_STATUS_PENDING),
            )
        } else {
            (None, None)
        }
    } else {
        (None, None)
    };
    let refund = sqlx::query_as::<_, RefundRecord>(
        r#"
        INSERT INTO refunds (
            id, payment_id, order_id, amount_vnd, reason, status, idempotency_key,
            provider_m_refund_id, provider_status,
            is_late_payment, affects_escrow
        )
        VALUES ($1, $2, $3, $4, 'late_payment', 'pending', $5, $6, $7, TRUE, FALSE)
        ON CONFLICT (idempotency_key) DO UPDATE SET updated_at = NOW()
        RETURNING *
        "#,
    )
    .bind(refund_id)
    .bind(payment.id)
    .bind(&payment.order_id)
    .bind(amount_vnd)
    .bind(&refund_key)
    .bind(provider_m_refund_id.as_deref())
    .bind(provider_status)
    .fetch_one(&mut **tx)
    .await?;

    // P2-1: Auto-close any open reconciliation_queue item for this provider_tx_id in same tx.
    auto_close_reconciliation_queue_tx(
        tx,
        provider_tx_id,
        "refunded",
        payment.id,
        payment.amount_vnd,
        Some(refund.id),
        accounting_source,
    )
    .await?;

    if payment.method == "ZALOPAY" {
        sqlx::query(
            r#"
            UPDATE payments
            SET provider_final_status = $1,
                provider_next_check_at = NULL,
                updated_at = NOW()
            WHERE id = $2
            "#,
        )
        .bind(PROVIDER_FINAL_STATUS_LATE_REFUND_QUEUED)
        .bind(payment.id)
        .execute(&mut **tx)
        .await?;
    }

    // R3 / PAY-B6: Never emit payment.succeeded or payment.refunded for late/superseded payments.
    Ok(())
}

async fn fetch_cod_fee_adjustment_by_key_tx(
    tx: &mut Transaction<'_, Postgres>,
    idempotency_key: &str,
) -> Result<Option<CodFeeAdjustmentRecord>> {
    let row = sqlx::query_as::<_, CodFeeAdjustmentRecord>(
        "SELECT * FROM cod_fee_adjustments WHERE idempotency_key = $1",
    )
    .bind(idempotency_key)
    .fetch_optional(&mut **tx)
    .await?;
    Ok(row)
}

async fn build_cod_adjustment_replay_tx(
    tx: &mut Transaction<'_, Postgres>,
    existing: &CodFeeAdjustmentRecord,
    order_id: &str,
    new_shipping_fee_vnd: i64,
) -> Result<AdjustCodShippingFeeOutput> {
    validate_cod_fee_adjustment_replay(existing, order_id, new_shipping_fee_vnd)?;
    let payment = sqlx::query_as::<_, PaymentRecord>("SELECT * FROM payments WHERE id = $1")
        .bind(existing.payment_id)
        .fetch_one(&mut **tx)
        .await?;
    let allocations = fetch_allocations_tx(tx, payment.id).await?;
    Ok(AdjustCodShippingFeeOutput {
        payment: PaymentWithAllocations {
            payment,
            allocations,
            awaiting_topup: None,
        },
        old_shipping_fee_vnd: existing.old_shipping_fee_vnd,
        new_shipping_fee_vnd: existing.new_shipping_fee_vnd,
        new_order_payable_vnd: existing.new_order_payable_vnd,
        already_applied: true,
    })
}

async fn fetch_awaiting_topup_pool(
    pool: &PgPool,
    payment: &PaymentRecord,
) -> Result<Option<AwaitingTopupInfo>> {
    if payment.status != "pending" || is_reconciliation_topup_payment(payment) {
        return Ok(None);
    }
    let row = sqlx::query(
        r#"
        SELECT rq.topup_payment_id, rq.actual_amount_vnd, rq.shortfall_vnd
        FROM reconciliation_queue rq
        JOIN payments tp ON tp.id = rq.topup_payment_id
        WHERE rq.expected_payment_id = $1
          AND rq.resolution_status = 'awaiting_topup'
          AND rq.topup_payment_id IS NOT NULL
          AND tp.status = 'pending'
          AND tp.user_id = $2
          AND rq.shortfall_vnd > 0
        ORDER BY rq.id ASC
        LIMIT 1
        "#,
    )
    .bind(payment.id)
    .bind(&payment.user_id)
    .fetch_optional(pool)
    .await?;
    Ok(row.map(|r| AwaitingTopupInfo {
        topup_payment_id: r.get("topup_payment_id"),
        received_vnd: r.get("actual_amount_vnd"),
        shortfall_vnd: r.get("shortfall_vnd"),
    }))
}

async fn fetch_allocations_pool(
    pool: &PgPool,
    payment_id: Uuid,
) -> Result<Vec<ShopAllocationRecord>> {
    let rows = sqlx::query_as::<_, ShopAllocationRecord>(
        "SELECT * FROM payment_shop_allocations WHERE payment_id = $1 ORDER BY created_at ASC",
    )
    .bind(payment_id)
    .fetch_all(pool)
    .await?;
    Ok(rows)
}

async fn fetch_allocations_tx(
    tx: &mut Transaction<'_, Postgres>,
    payment_id: Uuid,
) -> Result<Vec<ShopAllocationRecord>> {
    let rows = sqlx::query_as::<_, ShopAllocationRecord>(
        "SELECT * FROM payment_shop_allocations WHERE payment_id = $1 ORDER BY created_at ASC",
    )
    .bind(payment_id)
    .fetch_all(&mut **tx)
    .await?;
    Ok(rows)
}

/// Read-only lookup for incoming webhooks. Caller MUST lock the checkout group via
/// `lock_payment_group_tx` (`ORDER BY id ASC FOR UPDATE`) immediately after (P1-5).
async fn find_payment_for_webhook_tx(
    tx: &mut Transaction<'_, Postgres>,
    payment_id: Option<Uuid>,
    provider_order_code: Option<&str>,
    order_group_id: Option<&str>,
    order_id: Option<&str>,
) -> Result<Option<PaymentRecord>> {
    if let Some(pid) = payment_id {
        if let Some(p) = sqlx::query_as::<_, PaymentRecord>("SELECT * FROM payments WHERE id = $1")
            .bind(pid)
            .fetch_optional(&mut **tx)
            .await?
        {
            return Ok(Some(p));
        }
    }

    if let Some(code) = provider_order_code.filter(|s| !s.trim().is_empty()) {
        if let Some(p) = sqlx::query_as::<_, PaymentRecord>(
            "SELECT * FROM payments WHERE provider_order_code = $1",
        )
        .bind(code)
        .fetch_optional(&mut **tx)
        .await?
        {
            return Ok(Some(p));
        }
    }

    for candidate in [order_group_id, order_id].into_iter().flatten() {
        let trimmed = candidate.trim();
        if trimmed.is_empty() {
            continue;
        }
        if let Some(p) = sqlx::query_as::<_, PaymentRecord>(
            r#"
            SELECT * FROM payments
            WHERE (order_group_id = $1 OR order_id = $1)
              AND method = 'VIETQR'
            ORDER BY
                CASE status
                    WHEN 'pending' THEN 1
                    WHEN 'succeeded' THEN 2
                    ELSE 3
                END,
                created_at DESC
            LIMIT 1
            "#,
        )
        .bind(trimmed)
        .fetch_optional(&mut **tx)
        .await?
        {
            return Ok(Some(p));
        }
    }

    Ok(None)
}

const NOTE_ORIG_PAID_BEFORE_TOPUP: &str =
    "Giao dịch gốc đã được thanh toán đủ trước khi nhận tiền chuyển bù; cần hoàn khoản chuyển thiếu";
const NOTE_ORIG_CANCELLED_BEFORE_TOPUP: &str =
    "Đơn hàng gốc đã hủy trước khi nhận được tiền chuyển bù";
const NOTE_ORIG_SUPERSEDED_BEFORE_TOPUP: &str =
    "Đơn hàng gốc đã tạo giao dịch thanh toán mới; cần hoàn khoản chuyển thiếu";
const NOTE_LATE_TOPUP_ORIG_ALREADY_PAID: &str =
    "Giao dịch gốc đã được thanh toán đủ trước khi nhận tiền chuyển bù; cần hoàn tiền chuyển bù";
const NOTE_LATE_TOPUP_ORIG_CANCELLED: &str =
    "Đơn hàng gốc đã hủy trước khi nhận được tiền chuyển bù; cần hoàn tiền chuyển bù";

fn late_topup_queue_note(reason: &str) -> Option<&'static str> {
    match reason {
        "topup_order_already_paid" => Some(NOTE_LATE_TOPUP_ORIG_ALREADY_PAID),
        "topup_order_cancelled" => Some(NOTE_LATE_TOPUP_ORIG_CANCELLED),
        _ => None,
    }
}

/// Classifies why a late/non-applicable transfer for a synthetic top-up payment must be queued
/// for manual refund instead of confirming the original order, distinguishing
/// `"topup_order_already_paid"` from `"topup_order_cancelled"`.
async fn classify_late_topup_reason_tx(
    tx: &mut Transaction<'_, Postgres>,
    topup_payment: &PaymentRecord,
) -> Result<&'static str> {
    let Some(item_id) = parse_reconciliation_topup_item_id(&topup_payment.order_id)
        .or_else(|| parse_reconciliation_topup_item_id(&topup_payment.order_group_id))
    else {
        return Ok("topup_order_cancelled");
    };
    let orig_paid: bool = sqlx::query_scalar(
        r#"
        SELECT EXISTS(
            SELECT 1
            FROM reconciliation_queue rq
            JOIN payments orig ON orig.id = rq.expected_payment_id
            WHERE rq.id = $1
              AND (
                  orig.status IN ('succeeded', 'refunded')
                  OR EXISTS (
                      SELECT 1
                      FROM payments peer
                      WHERE (
                            (peer.order_group_id = orig.order_group_id AND orig.order_group_id <> '')
                         OR (peer.order_id = orig.order_id AND orig.order_id <> '')
                      )
                        AND peer.status IN ('succeeded', 'refunded')
                        AND COALESCE(peer.idempotency_key, '') NOT LIKE 'address-surcharge:%'
                        AND COALESCE(peer.idempotency_key, '') NOT LIKE 'reconciliation-topup:%'
                  )
              )
        )
        "#,
    )
    .bind(item_id)
    .fetch_one(&mut **tx)
    .await?;

    if orig_paid {
        Ok("topup_order_already_paid")
    } else {
        Ok("topup_order_cancelled")
    }
}

enum OnlineConfirmOutcome {
    Confirmed {
        payment: PaymentRecord,
        original_payment: Option<Box<PaymentRecord>>,
    },
    TopupRejected {
        topup_payment: PaymentRecord,
        reason: &'static str,
    },
}

/// Reverts an `awaiting_topup` reconciliation queue item linked to `topup_payment_id` back to
/// `pending` with an audit note and clears resolution idempotency/top-up pointers so accounting
/// can subsequently `REFUND` or issue a fresh `REQUEST_TOPUP` (UC-A14).
async fn revert_awaiting_topup_item_tx(
    tx: &mut Transaction<'_, Postgres>,
    topup_payment_id: Uuid,
    note: &str,
) -> Result<()> {
    sqlx::query(
        r#"
        UPDATE reconciliation_queue
        SET resolution_status = 'pending',
            resolution_idempotency_key = NULL,
            resolution_action = NULL,
            resolution_payment_id = NULL,
            shortfall_vnd = 0,
            topup_payment_id = NULL,
            notes = CASE
                WHEN COALESCE(BTRIM(notes), '') = '' THEN $2
                ELSE notes || ' | ' || $2
            END
        WHERE topup_payment_id = $1
          AND resolution_status = 'awaiting_topup'
        "#,
    )
    .bind(topup_payment_id)
    .bind(note.trim())
    .execute(&mut **tx)
    .await?;
    Ok(())
}

/// Confirms a regular online payment via `confirm_online_payment_tx`, OR atomically completes a
/// reconciliation top-up payment (`reconciliation-topup:<item_id>`) in ONE transaction (UC-A14):
/// - Top-up payment transitions `pending -> succeeded` with ZERO escrow ledger postings and ZERO
///   synthetic `payment.succeeded` outbox events.
/// - Original payment transitions `pending -> succeeded` with ONE balanced ledger transaction for
///   its full expected amount (`actual + shortfall`), marks allocations `held`, emits ONE normal
///   `payment.succeeded` outbox event for the original order, and finalizes the reconciliation
///   item as `assigned`.
/// - If the original payment/order was cancelled or is no longer confirmable, cancels the top-up
///   payment, reverts the original item to `pending`, and enqueues the top-up transfer into
///   `reconciliation_queue` (`reason = "topup_order_cancelled"`) so accounting can `REFUND` it.
#[allow(clippy::too_many_arguments)]
async fn confirm_online_or_topup_payment_tx(
    tx: &mut Transaction<'_, Postgres>,
    payment: &PaymentRecord,
    provider_tx_id: &str,
    paid_at: Option<DateTime<Utc>>,
    webhook_event_id: Option<Uuid>,
    source_type: &str,
    accounting_source: Option<&str>,
    trace_id: &str,
    metrics: &Metrics,
) -> Result<OnlineConfirmOutcome> {
    if !is_reconciliation_topup_payment(payment) {
        let confirmed = confirm_online_payment_tx(
            tx,
            payment,
            provider_tx_id,
            paid_at,
            accounting_source,
            trace_id,
            metrics,
        )
        .await?;
        return Ok(OnlineConfirmOutcome::Confirmed {
            payment: confirmed,
            original_payment: None,
        });
    }

    let acct = check_provider_tx_accounting_tx(tx, provider_tx_id).await?;
    if acct.is_accounted() {
        return Err(PaymentError::Conflict(format!(
            "provider_tx_id '{provider_tx_id}' is already accounted for"
        )));
    }

    let linked_item = sqlx::query_as::<_, ReconciliationQueueItem>(
        r#"
        SELECT *
        FROM reconciliation_queue
        WHERE topup_payment_id = $1
        ORDER BY id ASC
        FOR UPDATE
        "#,
    )
    .bind(payment.id)
    .fetch_optional(&mut **tx)
    .await?;

    let mut confirmable_orig: Option<(ReconciliationQueueItem, PaymentRecord)> = None;
    let mut orig_already_paid = false;
    if let Some(item) = linked_item.clone() {
        if item.resolution_status == "awaiting_topup" {
            let orig_acct = check_provider_tx_accounting_tx(tx, &item.provider_tx_id).await?;
            if !orig_acct.is_accounted() {
                if let Some(orig_pid) = item.expected_payment_id {
                    if let Some(orig_found) =
                        sqlx::query_as::<_, PaymentRecord>("SELECT * FROM payments WHERE id = $1")
                            .bind(orig_pid)
                            .fetch_optional(&mut **tx)
                            .await?
                    {
                        let orig_group = lock_payment_group_tx(
                            tx,
                            &orig_found.order_id,
                            &orig_found.order_group_id,
                        )
                        .await?;
                        let locked_orig = orig_group
                            .iter()
                            .find(|p| p.id == orig_found.id)
                            .cloned()
                            .unwrap_or(orig_found);
                        let already_succeeded =
                            has_conflicting_succeeded_payment(&orig_group, &locked_orig);
                        if matches!(locked_orig.status.as_str(), "succeeded" | "refunded")
                            || already_succeeded
                        {
                            orig_already_paid = true;
                        }
                        let group_has_terminal_unpaid = orig_group.iter().any(|p| {
                            p.id != locked_orig.id
                                && !is_address_surcharge_idempotency_key(
                                    p.idempotency_key.as_deref(),
                                )
                                && matches!(p.status.as_str(), "cancelled" | "expired" | "failed")
                        });
                        let has_cancelled_alloc =
                            has_cancelled_allocation_tx(tx, locked_orig.id).await?;
                        let sum_matches = item.actual_amount_vnd.checked_add(payment.amount_vnd)
                            == Some(locked_orig.amount_vnd);

                        if locked_orig.status == "pending"
                            && !already_succeeded
                            && !group_has_terminal_unpaid
                            && !has_cancelled_alloc
                            && sum_matches
                        {
                            confirmable_orig = Some((item, locked_orig));
                        }
                    }
                }
            }
        }
    }

    let Some((item, locked_orig)) = confirmable_orig else {
        // Original order/payment was already paid in full, cancelled, expired, or otherwise
        // finalized before top-up money arrived: cancel top-up intent, revert item to pending
        // with an accurate note, and queue the top-up transfer into reconciliation_queue so
        // accounting can REFUND it without posting ledger entries.
        let reason = if orig_already_paid {
            "topup_order_already_paid"
        } else {
            classify_late_topup_reason_tx(tx, payment).await?
        };
        let revert_note = if reason == "topup_order_already_paid" {
            NOTE_ORIG_PAID_BEFORE_TOPUP
        } else {
            NOTE_ORIG_CANCELLED_BEFORE_TOPUP
        };

        let cancelled_topup = sqlx::query_as::<_, PaymentRecord>(
            r#"
            UPDATE payments
            SET status = 'cancelled', updated_at = NOW()
            WHERE id = $1 AND status = 'pending'
            RETURNING *
            "#,
        )
        .bind(payment.id)
        .fetch_optional(&mut **tx)
        .await?
        .unwrap_or_else(|| payment.clone());

        revert_awaiting_topup_item_tx(tx, payment.id, revert_note).await?;

        enqueue_reconciliation_item_with_note_tx(
            tx,
            webhook_event_id,
            &payment.provider,
            provider_tx_id,
            Some(payment.id),
            Some(&payment.order_id),
            Some(payment.amount_vnd),
            payment.amount_vnd,
            reason,
            paid_at,
            source_type,
            None,
            late_topup_queue_note(reason),
        )
        .await?;

        return Ok(OnlineConfirmOutcome::TopupRejected {
            topup_payment: cancelled_topup,
            reason,
        });
    };

    // 1. Mark synthetic top-up payment as succeeded WITHOUT posting a separate escrow ledger
    //    transaction and WITHOUT emitting a synthetic `payment.succeeded` outbox event.
    let updated_topup = match sqlx::query_as::<_, PaymentRecord>(
        r#"
        UPDATE payments
        SET status = 'succeeded',
            provider_tx_id = $1,
            paid_at = COALESCE($2, NOW()),
            provider_final_status = $4,
            provider_next_check_at = NULL,
            updated_at = NOW()
        WHERE id = $3 AND status = 'pending'
        RETURNING *
        "#,
    )
    .bind(provider_tx_id)
    .bind(paid_at)
    .bind(payment.id)
    .bind(PROVIDER_FINAL_STATUS_PAID_CONFIRMED)
    .fetch_optional(&mut **tx)
    .await
    {
        Ok(Some(row)) => row,
        Ok(None) => {
            return Err(PaymentError::Conflict(format!(
                "top-up payment {} is no longer pending and cannot be confirmed",
                payment.id
            )));
        }
        Err(err)
            if is_unique_violation(&err, "provider_tx_id")
                || is_unique_violation(&err, "idx_payments_one_succeeded_per_order")
                || is_unique_violation(&err, "idx_payments_one_succeeded_per_group") =>
        {
            return Err(PaymentError::Conflict(format!(
                "top-up payment {} conflicts with an existing succeeded payment or provider_tx_id",
                payment.id
            )));
        }
        Err(err) => return Err(PaymentError::Database(err)),
    };

    // 2. Confirm the original payment in the SAME transaction as exact full amount
    //    (actual + shortfall = locked_orig.amount_vnd): posts ONE Debit gateway_clearing /
    //    Credit escrow_liability transaction and emits ONE normal `payment.succeeded` outbox event.
    let confirmed_orig = confirm_online_payment_tx(
        tx,
        &locked_orig,
        &item.provider_tx_id,
        paid_at.or(item.occurred_at),
        None,
        trace_id,
        metrics,
    )
    .await?;

    // 3. Finalize the reconciliation item as `assigned` in the SAME transaction.
    let topup_note = format!("Đã nhận đủ tiền chuyển bù ({provider_tx_id})");
    sqlx::query(
        r#"
        UPDATE reconciliation_queue
        SET resolution_status = 'assigned',
            expected_payment_id = $1,
            expected_amount_vnd = $2,
            resolved_at = NOW(),
            notes = CASE
                WHEN COALESCE(BTRIM(notes), '') = '' THEN $3
                ELSE notes || ' | ' || $3
            END
        WHERE id = $4
        "#,
    )
    .bind(confirmed_orig.id)
    .bind(confirmed_orig.amount_vnd)
    .bind(&topup_note)
    .bind(item.id)
    .execute(&mut **tx)
    .await?;

    Ok(OnlineConfirmOutcome::Confirmed {
        payment: updated_topup,
        original_payment: Some(Box::new(confirmed_orig)),
    })
}

#[allow(clippy::too_many_arguments)]
async fn confirm_online_payment_tx(
    tx: &mut Transaction<'_, Postgres>,
    payment: &PaymentRecord,
    provider_tx_id: &str,
    paid_at: Option<DateTime<Utc>>,
    accounting_source: Option<&str>,
    trace_id: &str,
    metrics: &Metrics,
) -> Result<PaymentRecord> {
    let direct_shop_id = payment.direct_shop_id();
    let is_shop_tx = [SHOP_CONFIRM_TX_PREFIX, SHOP_SEPAY_TX_PREFIX]
        .iter()
        .any(|prefix| provider_tx_id.starts_with(prefix));
    if direct_shop_id.is_some() != is_shop_tx {
        return Err(PaymentError::Conflict(format!(
            "payment {} was transferred straight to the shop and only its own account can confirm it",
            payment.id
        )));
    }

    // P0-1 defense-in-depth: refuse to debit gateway_clearing for a provider_tx_id already
    // accounted for on payments, finalized reconciliation_queue, or tx-scoped refunds.
    let acct = check_provider_tx_accounting_tx(tx, provider_tx_id).await?;
    if acct.is_accounted() {
        return Err(PaymentError::Conflict(format!(
            "provider_tx_id '{provider_tx_id}' is already accounted for"
        )));
    }

    let updated = match sqlx::query_as::<_, PaymentRecord>(
        r#"
        UPDATE payments
        SET status = 'succeeded',
            provider_tx_id = $1,
            paid_at = COALESCE($2, NOW()),
            provider_final_status = $4,
            provider_next_check_at = NULL,
            updated_at = NOW()
        WHERE id = $3 AND status = 'pending'
        RETURNING *
        "#,
    )
    .bind(provider_tx_id)
    .bind(paid_at)
    .bind(payment.id)
    .bind(PROVIDER_FINAL_STATUS_PAID_CONFIRMED)
    .fetch_optional(&mut **tx)
    .await
    {
        Ok(Some(row)) => row,
        Ok(None) => {
            return Err(PaymentError::Conflict(format!(
                "payment {} is no longer pending and cannot be confirmed",
                payment.id
            )));
        }
        Err(err)
            if is_unique_violation(&err, "provider_tx_id")
                || is_unique_violation(&err, "idx_payments_one_succeeded_per_order")
                || is_unique_violation(&err, "idx_payments_one_succeeded_per_group") =>
        {
            return Err(PaymentError::Conflict(format!(
                "payment {} conflicts with an existing succeeded payment or provider_tx_id",
                payment.id
            )));
        }
        Err(err) => return Err(PaymentError::Database(err)),
    };

    sqlx::query(
        r#"
        UPDATE payment_shop_allocations
        SET escrow_status = 'held'
        WHERE payment_id = $1 AND escrow_status = 'awaiting_collection'
        "#,
    )
    .bind(updated.id)
    .execute(&mut **tx)
    .await?;

    if updated.amount_vnd > 0 {
        let channel =
            ChannelAttribution::from_db(&updated.sales_channel, &updated.storefront_shop_id);
        let (draft, metric_label) = if updated.method == "ZALOPAY" {
            (
                build_zalopay_confirm_tx(updated.id, updated.amount_vnd, channel),
                "payment_zalopay",
            )
        } else {
            (
                build_vietqr_confirm_tx(updated.id, updated.amount_vnd, channel),
                "payment_vietqr",
            )
        };
        let draft = match direct_shop_id {
            Some(shop_id) => draft.via_shop_account(shop_id),
            None => draft,
        };
        if ledger::post_transaction(tx, &draft).await?.is_some() {
            metrics.record_ledger_tx(metric_label);
        }
    }

    // P2-1: Auto-close any open reconciliation_queue item for this provider_tx_id in same tx.
    if let Some(source) = accounting_source {
        auto_close_reconciliation_queue_tx(
            tx,
            provider_tx_id,
            "assigned",
            updated.id,
            updated.amount_vnd,
            None,
            source,
        )
        .await?;
    }

    insert_outbox_event(
        tx,
        "payment.succeeded",
        &updated.order_group_id,
        trace_id,
        json!({
            "payment_id": updated.id.to_string(),
            "order_group_id": updated.order_group_id,
            "order_id": updated.order_id,
            "user_id": updated.user_id,
            "amount_vnd": updated.amount_vnd,
            "method": updated.method,
            "provider_tx_id": provider_tx_id,
            "sales_channel": updated.sales_channel,
            "storefront_shop_id": updated.storefront_shop_id,
        }),
    )
    .await?;

    Ok(updated)
}

async fn fetch_payment_order_meta_tx(
    tx: &mut Transaction<'_, Postgres>,
    payment_id: Uuid,
) -> Result<(String, i64)> {
    let row = sqlx::query(
        r#"
        SELECT
            p.order_id AS payment_order_id,
            (SELECT COUNT(*)::BIGINT FROM payment_shop_allocations WHERE payment_id = p.id) AS alloc_count
        FROM payments p
        WHERE p.id = $1
        "#,
    )
    .bind(payment_id)
    .fetch_one(&mut **tx)
    .await?;
    Ok((
        row.try_get("payment_order_id")?,
        row.try_get("alloc_count")?,
    ))
}

async fn has_pending_approval_refund_for_alloc_tx(
    tx: &mut Transaction<'_, Postgres>,
    payment_id: Uuid,
    alloc_order_id: &str,
    payment_order_id: &str,
    is_single_allocation: bool,
) -> Result<bool> {
    let exists: bool = sqlx::query_scalar(
        r#"
        SELECT EXISTS(
            SELECT 1
            FROM refunds
            WHERE payment_id = $1
              AND (order_id = $2 OR ($4 AND order_id = $3))
              AND status = 'pending_approval'
              AND affects_escrow
              AND NOT is_late_payment
        )
        "#,
    )
    .bind(payment_id)
    .bind(alloc_order_id)
    .bind(payment_order_id)
    .bind(is_single_allocation)
    .fetch_one(&mut **tx)
    .await?;
    Ok(exists)
}

async fn sum_suborder_refunded_tx(
    tx: &mut Transaction<'_, Postgres>,
    payment_id: Uuid,
    alloc_order_id: &str,
    payment_order_id: &str,
    is_single_allocation: bool,
) -> Result<i64> {
    let sum: i64 = sqlx::query_scalar(
        r#"
        SELECT COALESCE(SUM(amount_vnd), 0)::BIGINT
        FROM refunds
        WHERE payment_id = $1
          AND (order_id = $2 OR ($4 AND order_id = $3))
          AND status IN ('pending', 'completed', 'manual_review')
          AND affects_escrow
          AND NOT is_late_payment
        "#,
    )
    .bind(payment_id)
    .bind(alloc_order_id)
    .bind(payment_order_id)
    .bind(is_single_allocation)
    .fetch_one(&mut **tx)
    .await?;
    Ok(sum)
}

/// SEC2b: When `release_escrow` finds no active payment for `(order_id, shop_filter)`,
/// performs a lightweight unlocked check for an allocation belonging to an inactive payment
/// (`cancelled|expired|failed|superseded`). Returns `Conflict` if found, otherwise `NotFound`.
async fn classify_missing_escrow_allocation_tx(
    tx: &mut Transaction<'_, Postgres>,
    order_id: &str,
    shop_filter: Option<&str>,
) -> Result<PaymentError> {
    let inactive_status: Option<String> = sqlx::query_scalar(
        r#"
        SELECT p.status
        FROM payments p
        JOIN payment_shop_allocations a ON a.payment_id = p.id
        WHERE a.order_id = $1
          AND ($2::TEXT IS NULL OR a.shop_id = $2)
          AND p.status IN ('cancelled', 'expired', 'failed', 'superseded')
        ORDER BY CASE WHEN p.status = 'superseded' THEN 1 ELSE 0 END ASC,
                 p.updated_at DESC,
                 p.created_at DESC,
                 p.id DESC
        LIMIT 1
        "#,
    )
    .bind(order_id)
    .bind(shop_filter)
    .fetch_optional(&mut **tx)
    .await?;

    if let Some(status) = inactive_status {
        Ok(PaymentError::Conflict(format!(
            "cannot release escrow for order {order_id}: payment is {status}"
        )))
    } else {
        Ok(PaymentError::NotFound(format!(
            "escrow allocation not found for order {order_id}"
        )))
    }
}

/// Shared release helper for a single locked `pending_release` allocation:
/// acquires deterministic shop ledger account locks (`seller_available`, `seller_pending`),
/// protects other still-unmatured `pending_release` allocations of the same shop (P2-4),
/// posts `build_escrow_release_tx`, and marks the allocation `'released'`.
async fn release_pending_allocation_tx(
    tx: &mut Transaction<'_, Postgres>,
    alloc: &ShopAllocationRecord,
    hold_hours: i64,
    metrics: &Metrics,
) -> Result<i64> {
    let (payment_order_id, alloc_count) = fetch_payment_order_meta_tx(tx, alloc.payment_id).await?;
    let suborder_refunded = sum_suborder_refunded_tx(
        tx,
        alloc.payment_id,
        &alloc.order_id,
        &payment_order_id,
        alloc_count == 1,
    )
    .await?;
    let suborder_consumed = suborder_refunded.saturating_add(alloc.buyer_return_fee_vnd.max(0));

    let split = compute_settlement_split(
        &alloc.order_id,
        &alloc.shop_id,
        alloc.subtotal_vnd,
        alloc.commission_vnd,
        alloc.shipping_fee_vnd,
        alloc.platform_discount_vnd,
        suborder_consumed,
    )?;

    let (pending_bal, _) = ledger::lock_and_get_seller_balances_tx(tx, &alloc.shop_id).await?;

    // P2-4 & P3-1: Sum seller_net of OTHER still-unmatured `pending_release` allocations for
    // this shop in ONE aggregated SQL query (no N+1 while holding ledger_accounts FOR UPDATE).
    let hold_hours_i32 = clamp_hold_hours(hold_hours);
    let unmatured_hold_vnd = if hold_hours_i32 > 0 {
        let rows = sqlx::query(
            r#"
            WITH unmatured AS (
                SELECT
                    a.id,
                    a.payment_id,
                    a.order_id,
                    a.shop_id,
                    a.subtotal_vnd,
                    a.commission_vnd,
                    a.shipping_fee_vnd,
                    a.platform_discount_vnd,
                    a.buyer_return_fee_vnd,
                    p.order_id AS payment_order_id,
                    (SELECT COUNT(*)::BIGINT FROM payment_shop_allocations a2 WHERE a2.payment_id = a.payment_id) AS alloc_count
                FROM payment_shop_allocations a
                JOIN payments p ON p.id = a.payment_id
                WHERE a.shop_id = $1
                  AND a.id <> $2
                  AND a.escrow_status = 'pending_release'
                  AND a.settled_at IS NOT NULL
                  AND (
                      a.settled_at > NOW() - make_interval(hours => $3)
                      OR EXISTS (
                          SELECT 1
                          FROM refunds r_pa
                          WHERE r_pa.payment_id = a.payment_id
                            AND (
                                r_pa.order_id = a.order_id
                                OR (
                                    (SELECT COUNT(*) FROM payment_shop_allocations a3 WHERE a3.payment_id = a.payment_id) = 1
                                    AND r_pa.order_id = p.order_id
                                )
                            )
                            AND r_pa.status = 'pending_approval'
                            AND r_pa.affects_escrow
                            AND NOT r_pa.is_late_payment
                      )
                  )
                  AND (p.status IN ('succeeded', 'refunded') OR (p.method = 'COD' AND p.status = 'pending'))
            )
            SELECT
                u.order_id,
                u.shop_id,
                u.subtotal_vnd,
                u.commission_vnd,
                u.shipping_fee_vnd,
                u.platform_discount_vnd,
                (COALESCE(SUM(r.amount_vnd), 0)::BIGINT + u.buyer_return_fee_vnd) AS refunded_vnd
            FROM unmatured u
            LEFT JOIN refunds r
                ON r.payment_id = u.payment_id
               AND (r.order_id = u.order_id OR (u.alloc_count = 1 AND r.order_id = u.payment_order_id))
               AND r.status IN ('pending', 'completed', 'manual_review')
               AND r.affects_escrow
               AND NOT r.is_late_payment
            GROUP BY
                u.id, u.order_id, u.shop_id, u.subtotal_vnd, u.commission_vnd, u.shipping_fee_vnd, u.platform_discount_vnd, u.buyer_return_fee_vnd
            "#,
        )
        .bind(&alloc.shop_id)
        .bind(alloc.id)
        .bind(hold_hours_i32)
        .fetch_all(&mut **tx)
        .await?;

        let mut reserved = 0_i64;
        for row in rows {
            let sib_order_id: String = row.try_get("order_id")?;
            let sib_shop_id: String = row.try_get("shop_id")?;
            let sib_subtotal: i64 = row.try_get("subtotal_vnd")?;
            let sib_commission: i64 = row.try_get("commission_vnd")?;
            let sib_shipping: i64 = row.try_get("shipping_fee_vnd")?;
            let sib_discount: i64 = row.try_get("platform_discount_vnd")?;
            let sib_refunded: i64 = row.try_get("refunded_vnd")?;
            let sib_split = compute_settlement_split(
                &sib_order_id,
                &sib_shop_id,
                sib_subtotal,
                sib_commission,
                sib_shipping,
                sib_discount,
                sib_refunded,
            )?;
            reserved = reserved.saturating_add(sib_split.seller_net_vnd.max(0));
        }
        reserved
    } else {
        0
    };

    let release_amount =
        compute_capped_escrow_release_vnd(split.seller_net_vnd, pending_bal, unmatured_hold_vnd);

    if release_amount > 0 {
        let channel = ChannelAttribution::from_db(&alloc.sales_channel, &alloc.storefront_shop_id);
        let draft =
            build_escrow_release_tx(&alloc.order_id, &alloc.shop_id, release_amount, channel)?;
        if ledger::post_transaction(tx, &draft).await?.is_some() {
            metrics.record_ledger_tx("escrow_release");
        }
    }

    sqlx::query(
        r#"
        UPDATE payment_shop_allocations
        SET escrow_status = 'released', released_at = NOW()
        WHERE id = $1
        "#,
    )
    .bind(alloc.id)
    .execute(&mut **tx)
    .await?;

    Ok(release_amount)
}

/// Persists the short human-readable `order_code` (e.g. `NM-YYYYMMDD-XXXXXXXX`) from incoming
/// `order.delivered` events onto `payment_shop_allocations` for all payment methods when not
/// already populated (qa-ops-09), strictly preserving global lock order
/// (`payments (ORDER BY id ASC) -> payment_shop_allocations (ORDER BY id ASC)` — P1-3).
async fn backfill_allocation_order_code_tx(
    tx: &mut Transaction<'_, Postgres>,
    order_id: &str,
    order_code: Option<&str>,
) -> Result<()> {
    let Some(code) = order_code.map(str::trim).filter(|s| !s.is_empty()) else {
        return Ok(());
    };
    let group_keys: Vec<(String, String)> = sqlx::query_as(
        r#"
        SELECT DISTINCT p.order_id, p.order_group_id
        FROM payment_shop_allocations a
        JOIN payments p ON p.id = a.payment_id
        WHERE a.order_id = $1
          AND (a.order_code IS NULL OR BTRIM(a.order_code) = '')
        "#,
    )
    .bind(order_id)
    .fetch_all(&mut **tx)
    .await?;
    if group_keys.is_empty() {
        return Ok(());
    }
    let _locked_groups = lock_payment_groups_tx(tx, &group_keys).await?;
    let alloc_ids: Vec<Uuid> = sqlx::query_scalar(
        r#"
        SELECT id
        FROM payment_shop_allocations
        WHERE order_id = $1
          AND (order_code IS NULL OR BTRIM(order_code) = '')
        ORDER BY id ASC
        FOR UPDATE
        "#,
    )
    .bind(order_id)
    .fetch_all(&mut **tx)
    .await?;
    if alloc_ids.is_empty() {
        return Ok(());
    }
    sqlx::query(
        r#"
        UPDATE payment_shop_allocations
        SET order_code = $2
        WHERE id = ANY($1)
        "#,
    )
    .bind(&alloc_ids)
    .bind(code)
    .execute(&mut **tx)
    .await?;
    Ok(())
}

/// Offsets a post-settlement refund of a direct-to-shop order, which the shop pays itself.
async fn post_direct_refund_tx(
    tx: &mut Transaction<'_, Postgres>,
    refund: &RefundRecord,
    shop_id: &str,
    split: &PostSettlementRefundSplit,
    channel: &ChannelAttribution,
    metrics: &Metrics,
) -> Result<()> {
    let (_, _, shop_debt_vnd) = ledger::lock_and_get_seller_fee_accounts_tx(tx, shop_id).await?;
    let draft = build_direct_refund_tx(
        refund.id,
        shop_id,
        refund.amount_vnd,
        split.commission_reversal_vnd + split.shipping_reversal_vnd,
        shop_debt_vnd,
        channel.clone(),
    )?;
    if ledger::post_transaction(tx, &draft).await?.is_some() {
        metrics.record_ledger_tx("direct_refund");
    }
    Ok(())
}

async fn settle_order_to_pending_tx(
    tx: &mut Transaction<'_, Postgres>,
    order_id: &str,
    shop_filter: Option<&str>,
    order_code: Option<&str>,
    gross_subtotal_vnd: Option<i64>,
    surcharge_refs: &[String],
    metrics: &Metrics,
) -> Result<usize> {
    let match_refs = build_order_ref_set(order_id, surcharge_refs);
    if match_refs.is_empty() {
        return Ok(0);
    }
    let clean_order_code = order_code.map(str::trim).filter(|s| !s.is_empty());

    // P1-3 / Item D: Lock ALL matching payment groups (`payments ORDER BY id ASC`) BEFORE locking
    // or updating `payment_shop_allocations` (including `order_code` backfill) to uphold the
    // global lock order (`payments -> payment_shop_allocations -> ledger_accounts`).
    let group_keys: Vec<(String, String)> = sqlx::query_as(
        r#"
        SELECT DISTINCT p.order_id, p.order_group_id
        FROM payment_shop_allocations a
        JOIN payments p ON p.id = a.payment_id
        WHERE (a.order_id = ANY($1) OR p.order_id = ANY($1) OR p.order_group_id = ANY($1))
          AND ($2::TEXT IS NULL OR a.shop_id = $2)
          AND (
              (
                  (p.status IN ('succeeded', 'refunded') OR (p.method = 'COD' AND p.status = 'pending'))
                  AND a.escrow_status = 'held'
              )
              OR (
                  $3::TEXT IS NOT NULL
                  AND a.order_id = ANY($1)
                  AND (a.order_code IS NULL OR BTRIM(a.order_code) = '')
              )
          )
        "#,
    )
    .bind(&match_refs)
    .bind(shop_filter)
    .bind(clean_order_code)
    .fetch_all(&mut **tx)
    .await?;
    if group_keys.is_empty() {
        return Ok(0);
    }
    let locked_groups = lock_payment_groups_tx(tx, &group_keys).await?;
    let locked_payments_by_id: HashMap<Uuid, &PaymentRecord> =
        locked_groups.iter().map(|p| (p.id, p)).collect();

    let locked_allocs = sqlx::query_as::<_, ShopAllocationRecord>(
        r#"
        SELECT a.*
        FROM payment_shop_allocations a
        JOIN payments p ON p.id = a.payment_id
        WHERE (a.order_id = ANY($1) OR p.order_id = ANY($1) OR p.order_group_id = ANY($1))
          AND ($2::TEXT IS NULL OR a.shop_id = $2)
          AND (
              (
                  (p.status IN ('succeeded', 'refunded') OR (p.method = 'COD' AND p.status = 'pending'))
                  AND a.escrow_status = 'held'
              )
              OR (
                  $3::TEXT IS NOT NULL
                  AND a.order_id = ANY($1)
                  AND (a.order_code IS NULL OR BTRIM(a.order_code) = '')
              )
          )
        ORDER BY a.id ASC
        FOR UPDATE OF a
        "#,
    )
    .bind(&match_refs)
    .bind(shop_filter)
    .bind(clean_order_code)
    .fetch_all(&mut **tx)
    .await?;

    if let Some(code) = clean_order_code {
        let backfill_ids: Vec<Uuid> = locked_allocs
            .iter()
            .filter(|a| {
                allocation_needs_order_code_backfill(
                    &a.order_id,
                    a.order_code.as_deref(),
                    &match_refs,
                )
            })
            .map(|a| a.id)
            .collect();
        if !backfill_ids.is_empty() {
            sqlx::query(
                r#"
                UPDATE payment_shop_allocations
                SET order_code = $2
                WHERE id = ANY($1)
                "#,
            )
            .bind(&backfill_ids)
            .bind(code)
            .execute(&mut **tx)
            .await?;
        }
    }

    let mut settled = 0usize;
    for alloc in locked_allocs.into_iter().filter(|a| {
        a.escrow_status == "held"
            && locked_payments_by_id
                .get(&a.payment_id)
                .is_some_and(|p| payment_status_eligible_for_settlement(&p.method, &p.status))
    }) {
        let (payment_order_id, alloc_count) =
            fetch_payment_order_meta_tx(tx, alloc.payment_id).await?;
        let suborder_refunded = sum_suborder_refunded_tx(
            tx,
            alloc.payment_id,
            &alloc.order_id,
            &payment_order_id,
            alloc_count == 1,
        )
        .await?;
        let suborder_consumed = suborder_refunded.saturating_add(alloc.buyer_return_fee_vnd.max(0));

        let split = compute_settlement_split(
            &alloc.order_id,
            &alloc.shop_id,
            alloc.subtotal_vnd,
            alloc.commission_vnd,
            alloc.shipping_fee_vnd,
            alloc.platform_discount_vnd,
            suborder_consumed,
        )?;
        let is_direct = locked_payments_by_id
            .get(&alloc.payment_id)
            .is_some_and(|p| p.direct_shop_id().is_some());

        if split.total_debit_vnd() > 0 {
            let fee_offset_vnd = if split.seller_net_vnd > 0 && !is_direct {
                let (_, _, fee_receivable_vnd) =
                    ledger::lock_and_get_seller_fee_accounts_tx(tx, &alloc.shop_id).await?;
                split.seller_net_vnd.min(fee_receivable_vnd.max(0))
            } else {
                0
            };
            let channel =
                ChannelAttribution::from_db(&alloc.sales_channel, &alloc.storefront_shop_id);
            let draft = build_escrow_settle_tx_with_fee_offset(
                &alloc.order_id,
                &alloc.shop_id,
                split.escrow_debit_vnd,
                split.platform_promo_debit_vnd,
                split.seller_net_vnd,
                fee_offset_vnd,
                split.commission_vnd,
                split.shipping_fee_vnd,
                channel.clone(),
            )?;
            if ledger::post_transaction(tx, &draft).await?.is_some() {
                metrics.record_ledger_tx("escrow_settle");
            }
            if is_direct {
                let draft = build_direct_settle_tx(
                    &alloc.order_id,
                    &alloc.shop_id,
                    split.escrow_debit_vnd,
                    split.seller_net_vnd,
                    channel,
                )?;
                if ledger::post_transaction(tx, &draft).await?.is_some() {
                    metrics.record_ledger_tx("direct_settle");
                }
            }
        }

        let matching_order_alloc_count =
            if alloc.order_id == order_id && gross_subtotal_vnd.is_some() {
                sqlx::query_scalar::<_, i64>(
                    r#"
                    SELECT COUNT(*)::BIGINT
                    FROM payment_shop_allocations
                    WHERE payment_id = $1 AND order_id = $2
                    "#,
                )
                .bind(alloc.payment_id)
                .bind(order_id)
                .fetch_one(&mut **tx)
                .await?
            } else {
                0
            };
        let shop_discount_vnd = resolve_allocation_shop_discount_vnd(
            &alloc.order_id,
            order_id,
            matching_order_alloc_count,
            gross_subtotal_vnd,
            alloc.subtotal_vnd,
        );

        sqlx::query(
            r#"
            UPDATE payment_shop_allocations
            SET escrow_status = CASE WHEN $3 THEN 'released' ELSE 'pending_release' END,
                settled_at = NOW(),
                released_at = CASE WHEN $3 THEN NOW() ELSE released_at END,
                shop_discount_vnd = CASE
                    WHEN shop_discount_vnd = 0 AND $2 > 0 THEN $2
                    ELSE shop_discount_vnd
                END
            WHERE id = $1
            "#,
        )
        .bind(alloc.id)
        .bind(shop_discount_vnd)
        // Direct-to-shop: the shop already has the money, so there is nothing left to hold.
        .bind(is_direct)
        .execute(&mut **tx)
        .await?;

        settled += 1;
    }

    Ok(settled)
}

fn zalopay_expiry_escalation_identity(
    kind: ZaloPayWatchdogDeferralKind,
    app_trans_id: &str,
) -> (String, &'static str) {
    match kind {
        ZaloPayWatchdogDeferralKind::ProviderError => (
            format!("zalopay-expiry-unreachable:{app_trans_id}"),
            "zalopay_expiry_query_unreachable",
        ),
        ZaloPayWatchdogDeferralKind::IncompletePaid => (
            format!("zalopay-incomplete-paid:{app_trans_id}"),
            "zalopay_expiry_query_incomplete_paid",
        ),
    }
}

/// Classified outcome of ZaloPay `/v2/query` during `scan_expired_payments` (UC-PAY06 / F3 / H-11).
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum ZaloPayExpiryQueryOutcome {
    Confirm {
        zp_trans_id: i64,
        amount_vnd: i64,
        occurred_at: DateTime<Utc>,
        return_code: i32,
        is_processing: bool,
    },
    DeferIncompletePaid {
        zp_trans_id: i64,
        amount_vnd: i64,
        is_processing: bool,
    },
    Expire {
        concluded_not_paid: bool,
        return_code: i32,
        is_processing: bool,
    },
    ProviderError,
}

pub(crate) fn classify_zalopay_expiry_query_result(
    res: &Result<crate::zalopay::ZaloPayQueryOrderResponse>,
    now: DateTime<Utc>,
) -> ZaloPayExpiryQueryOutcome {
    match res {
        Ok(resp)
            if resp.return_code == ZALOPAY_RETURN_SUCCESS
                && resp.zp_trans_id > 0
                && resp.amount > 0 =>
        {
            let occurred_at = resp.normalized_server_time().ok().flatten().unwrap_or(now);
            ZaloPayExpiryQueryOutcome::Confirm {
                zp_trans_id: resp.zp_trans_id,
                amount_vnd: resp.amount,
                occurred_at,
                return_code: resp.return_code,
                is_processing: resp.is_processing,
            }
        }
        Ok(resp) if resp.return_code == ZALOPAY_RETURN_SUCCESS => {
            ZaloPayExpiryQueryOutcome::DeferIncompletePaid {
                zp_trans_id: resp.zp_trans_id,
                amount_vnd: resp.amount,
                is_processing: resp.is_processing,
            }
        }
        Ok(resp) => ZaloPayExpiryQueryOutcome::Expire {
            concluded_not_paid: resp.return_code == ZALOPAY_RETURN_FAIL,
            return_code: resp.return_code,
            is_processing: resp.is_processing,
        },
        Err(_) => ZaloPayExpiryQueryOutcome::ProviderError,
    }
}

fn resolve_allocation_shop_discount_vnd(
    alloc_order_id: &str,
    target_order_id: &str,
    matching_order_alloc_count: i64,
    gross_subtotal_vnd: Option<i64>,
    alloc_subtotal_vnd: i64,
) -> i64 {
    if alloc_order_id == target_order_id && matching_order_alloc_count == 1 {
        compute_shop_discount_vnd(gross_subtotal_vnd, alloc_subtotal_vnd)
    } else {
        0
    }
}

async fn resolve_refund_channel_tx(
    tx: &mut Transaction<'_, Postgres>,
    payment: &PaymentRecord,
    order_id: &str,
) -> Result<ChannelAttribution> {
    let alloc_channel: Option<(String, String)> = sqlx::query_as(
        r#"
        SELECT sales_channel, storefront_shop_id
        FROM payment_shop_allocations
        WHERE payment_id = $1 AND order_id = $2
        ORDER BY created_at ASC
        LIMIT 1
        "#,
    )
    .bind(payment.id)
    .bind(order_id)
    .fetch_optional(&mut **tx)
    .await?;

    Ok(match alloc_channel {
        Some((ch, shop)) => ChannelAttribution::from_db(&ch, &shop),
        None => ChannelAttribution::from_db(&payment.sales_channel, &payment.storefront_shop_id),
    })
}

fn build_cancelled_payment_failed_payload(
    payment: &PaymentRecord,
    effective_reason: &str,
) -> serde_json::Value {
    json!({
        "payment_id": payment.id.to_string(),
        "order_group_id": payment.order_group_id,
        "order_id": payment.order_id,
        "user_id": payment.user_id,
        "reason": effective_reason,
        "cancelled": true,
        "sales_channel": payment.sales_channel,
        "storefront_shop_id": payment.storefront_shop_id,
    })
}

fn build_payment_refunded_payload(
    refund: &RefundRecord,
    payment: &PaymentRecord,
    order_id: &str,
    is_post_settlement: bool,
) -> serde_json::Value {
    json!({
        "refund_id": refund.id.to_string(),
        "payment_id": payment.id.to_string(),
        "order_id": order_id,
        "user_id": payment.user_id,
        "amount_vnd": refund.amount_vnd,
        "reason": refund.reason,
        "status": refund.status,
        "is_post_settlement": is_post_settlement,
        "idempotency_key": refund.idempotency_key,
        "sales_channel": payment.sales_channel,
        "storefront_shop_id": payment.storefront_shop_id,
        "direct_to_shop": payment.direct_shop_id().is_some(),
    })
}

fn build_payment_refund_settled_payload(
    refund: &RefundRecord,
    user_id: &str,
    payment_method: &str,
    sales_channel: &str,
    storefront_shop_id: &str,
    is_post_settlement: bool,
) -> serde_json::Value {
    json!({
        "refund_id": refund.id.to_string(),
        "payment_id": refund.payment_id.to_string(),
        "order_id": refund.order_id,
        "user_id": user_id,
        "amount_vnd": refund.amount_vnd,
        "reason": refund.reason,
        "idempotency_key": refund.idempotency_key,
        "is_post_settlement": is_post_settlement,
        "is_late_payment": refund.is_late_payment,
        "affects_escrow": refund.affects_escrow,
        "method": payment_method,
        "sales_channel": sales_channel,
        "storefront_shop_id": storefront_shop_id,
    })
}

async fn is_refund_post_settlement_tx(
    tx: &mut Transaction<'_, Postgres>,
    refund_id: Uuid,
) -> Result<bool> {
    let accrual_key = format!("refund-accrual:{refund_id}");
    let is_post: bool = sqlx::query_scalar(
        r#"
        SELECT EXISTS(
            SELECT 1
            FROM ledger_transactions lt
            JOIN ledger_entries le ON le.transaction_id = lt.id
            WHERE lt.idempotency_key = $1
              AND le.debit_vnd > 0
              AND (
                  le.account_id LIKE 'seller_pending:%'
                  OR le.account_id LIKE 'seller_available:%'
                  OR le.account_id IN ('platform_fee_revenue', 'shipping_fee_payable')
              )
        )
        "#,
    )
    .bind(&accrual_key)
    .fetch_one(&mut **tx)
    .await?;
    Ok(is_post)
}

async fn insert_outbox_event(
    tx: &mut Transaction<'_, Postgres>,
    event_type: &str,
    aggregate_id: &str,
    trace_id: &str,
    payload: serde_json::Value,
) -> Result<Uuid> {
    insert_outbox_event_with_id(
        tx,
        Uuid::new_v4(),
        event_type,
        aggregate_id,
        trace_id,
        payload,
    )
    .await
}

async fn check_existing_return_shipping_fee_tx(
    tx: &mut Transaction<'_, Postgres>,
    idem_key: &str,
    expected_fee_vnd: i64,
    expected_desc: &str,
    bearer: ReturnFeeBearer,
    expected_shop_id: &str,
) -> Result<Option<Uuid>> {
    type ExistingRow = (Uuid, i64, String, Option<String>);
    let Some((existing_id, existing_total, existing_desc, existing_shop_id)) =
        sqlx::query_as::<_, ExistingRow>(
            r#"
            SELECT
                lt.id,
                COALESCE(
                    (SELECT SUM(e.debit_vnd)::BIGINT FROM ledger_entries e WHERE e.transaction_id = lt.id),
                    0
                )::BIGINT,
                lt.description,
                (
                    SELECT a.shop_id
                    FROM ledger_entries e
                    JOIN ledger_accounts a ON a.id = e.account_id
                    WHERE e.transaction_id = lt.id
                      AND a.shop_id IS NOT NULL
                    LIMIT 1
                )
            FROM ledger_transactions lt
            WHERE lt.idempotency_key = $1
            "#,
        )
        .bind(idem_key)
        .fetch_optional(&mut **tx)
        .await?
    else {
        return Ok(None);
    };

    if existing_total != expected_fee_vnd
        || existing_desc != expected_desc
        || (bearer == ReturnFeeBearer::Seller
            && existing_shop_id.as_deref() != Some(expected_shop_id))
    {
        return Err(PaymentError::Conflict(format!(
            "return shipping fee '{idem_key}' already recorded with different parameters"
        )));
    }
    Ok(Some(existing_id))
}

async fn resolve_reconciliation_event_context_tx(
    tx: &mut Transaction<'_, Postgres>,
    payment_id: Option<Uuid>,
) -> Result<ReconciliationResolvedContext> {
    let Some(pid) = payment_id else {
        return Ok(ReconciliationResolvedContext::default());
    };
    let Some((pay_order_id, pay_group_id, user_id, storefront_shop_id)) =
        sqlx::query_as::<_, (String, String, String, String)>(
            r#"
            SELECT order_id, order_group_id, user_id, storefront_shop_id
            FROM payments
            WHERE id = $1
            "#,
        )
        .bind(pid)
        .fetch_optional(&mut **tx)
        .await?
    else {
        return Ok(ReconciliationResolvedContext::default());
    };

    let allocs: Vec<(String, Option<String>)> = sqlx::query_as(
        r#"
        SELECT order_id, order_code
        FROM payment_shop_allocations
        WHERE payment_id = $1
        ORDER BY id ASC
        "#,
    )
    .bind(pid)
    .fetch_all(&mut **tx)
    .await?;

    let (order_id, order_code) = if allocs.len() == 1 {
        (allocs[0].0.clone(), allocs[0].1.clone().unwrap_or_default())
    } else {
        (
            pay_order_id,
            allocs
                .first()
                .and_then(|(_, c)| c.clone())
                .unwrap_or_default(),
        )
    };

    Ok(ReconciliationResolvedContext {
        order_id,
        order_group_id: pay_group_id,
        order_code,
        user_id,
        storefront_shop_id,
    })
}

async fn emit_reconciliation_resolved_outbox_tx(
    tx: &mut Transaction<'_, Postgres>,
    updated_item: &ReconciliationQueueItem,
    action: ReconciliationActionKind,
    note: &str,
    resolved_by: &str,
    trace_id: &str,
) -> Result<Uuid> {
    let event_id = Uuid::new_v4();
    let resolved_at = updated_item.resolved_at.unwrap_or_else(Utc::now);
    let ctx = resolve_reconciliation_event_context_tx(tx, updated_item.expected_payment_id).await?;
    let event_payload = build_reconciliation_resolved_event_payload_with_context(
        event_id,
        updated_item,
        action,
        note,
        resolved_by,
        resolved_at,
        &ctx,
    );
    // Row `updated_item.id` is already locked FOR UPDATE under `lock_provider_tx_xact`
    // before inserting into `outbox_events`.
    insert_outbox_event_with_id(
        tx,
        event_id,
        EVENT_PAYMENT_RECONCILIATION_RESOLVED,
        &updated_item.id.to_string(),
        trace_id,
        event_payload,
    )
    .await
}

async fn insert_outbox_event_with_id(
    tx: &mut Transaction<'_, Postgres>,
    event_id: Uuid,
    event_type: &str,
    aggregate_id: &str,
    trace_id: &str,
    payload: serde_json::Value,
) -> Result<Uuid> {
    let row = sqlx::query(
        r#"
        INSERT INTO outbox_events (id, event_type, aggregate_id, trace_id, payload)
        VALUES ($1, $2, $3, $4, $5)
        RETURNING id
        "#,
    )
    .bind(event_id)
    .bind(event_type)
    .bind(aggregate_id)
    .bind(trace_id)
    .bind(payload)
    .fetch_one(&mut **tx)
    .await?;
    Ok(row.try_get("id")?)
}

#[allow(clippy::too_many_arguments)]
async fn insert_reconciliation_item(
    tx: &mut Transaction<'_, Postgres>,
    run_id: Uuid,
    classification: &str,
    payment_id: Option<Uuid>,
    provider_tx_id: Option<&str>,
    local_amount_vnd: Option<i64>,
    provider_amount_vnd: Option<i64>,
    details: &str,
    sales_channel: &str,
    storefront_shop_id: &str,
) -> Result<ReconciliationItemRecord> {
    insert_reconciliation_item_ext(
        tx,
        run_id,
        classification,
        payment_id,
        provider_tx_id,
        local_amount_vnd,
        provider_amount_vnd,
        details,
        "",
        "",
        0,
        sales_channel,
        storefront_shop_id,
    )
    .await
}

#[allow(clippy::too_many_arguments)]
async fn insert_reconciliation_item_ext(
    tx: &mut Transaction<'_, Postgres>,
    run_id: Uuid,
    classification: &str,
    payment_id: Option<Uuid>,
    provider_tx_id: Option<&str>,
    local_amount_vnd: Option<i64>,
    provider_amount_vnd: Option<i64>,
    details: &str,
    tracking_code: &str,
    order_id: &str,
    line_number: i32,
    sales_channel: &str,
    storefront_shop_id: &str,
) -> Result<ReconciliationItemRecord> {
    let rec = sqlx::query_as::<_, ReconciliationItemRecord>(
        r#"
        INSERT INTO reconciliation_items (
            run_id, classification, payment_id, provider_tx_id,
            local_amount_vnd, provider_amount_vnd, details,
            tracking_code, order_id, line_number,
            sales_channel, storefront_shop_id
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
        RETURNING *
        "#,
    )
    .bind(run_id)
    .bind(classification)
    .bind(payment_id)
    .bind(provider_tx_id)
    .bind(local_amount_vnd)
    .bind(provider_amount_vnd)
    .bind(details)
    .bind(tracking_code)
    .bind(order_id)
    .bind(line_number)
    .bind(sales_channel)
    .bind(storefront_shop_id)
    .fetch_one(&mut **tx)
    .await?;
    Ok(rec)
}

fn validate_settle_refund_bank_or_note(
    bank_account_number: Option<&str>,
    note: &str,
) -> Result<()> {
    let has_bank_account = bank_account_number.is_some_and(|s| !s.trim().is_empty());
    if !has_bank_account && note.trim().is_empty() {
        return Err(PaymentError::FailedPrecondition(
            "buyer receiving bank account or manual transfer note is required before settling refund"
                .to_string(),
        ));
    }
    Ok(())
}

const FAST_PATH_MATCHED_INSERT_CHUNK_SIZE: usize = 500;

struct FastPathMatchedItem {
    payment_id: Uuid,
    provider_tx_id: String,
    amount_vnd: i64,
    sales_channel: String,
    storefront_shop_id: String,
}

/// Returns true when a provider transaction and its preloaded local payment are already
/// irreversibly settled and exact-matched (`succeeded`/`refunded`, identical non-empty
/// `provider_tx_id`, identical `amount_vnd`). Such pairs never write to the ledger or queue
/// and can skip per-item DB locks/transactions in favor of a single batch insert at the end.
fn is_fast_path_reconciliation_match(local: &PaymentRecord, ptx: &ProviderTransaction) -> bool {
    matches!(local.status.as_str(), "succeeded" | "refunded")
        && !ptx.provider_tx_id.trim().is_empty()
        && local.provider_tx_id.as_deref() == Some(ptx.provider_tx_id.as_str())
        && local.amount_vnd == ptx.amount_vnd
}

async fn insert_fast_path_matched_items_tx(
    tx: &mut Transaction<'_, Postgres>,
    run_id: Uuid,
    matched: &[FastPathMatchedItem],
) -> Result<Vec<ReconciliationItemRecord>> {
    let mut out = Vec::with_capacity(matched.len());
    for chunk in matched.chunks(FAST_PATH_MATCHED_INSERT_CHUNK_SIZE) {
        let payment_ids: Vec<Uuid> = chunk.iter().map(|m| m.payment_id).collect();
        let provider_tx_ids: Vec<&str> = chunk.iter().map(|m| m.provider_tx_id.as_str()).collect();
        let amounts: Vec<i64> = chunk.iter().map(|m| m.amount_vnd).collect();
        let sales_channels: Vec<&str> = chunk.iter().map(|m| m.sales_channel.as_str()).collect();
        let storefront_shop_ids: Vec<&str> = chunk
            .iter()
            .map(|m| m.storefront_shop_id.as_str())
            .collect();

        let rows = sqlx::query_as::<_, ReconciliationItemRecord>(
            r#"
            INSERT INTO reconciliation_items (
                run_id, classification, payment_id, provider_tx_id,
                local_amount_vnd, provider_amount_vnd, details,
                tracking_code, order_id, line_number,
                sales_channel, storefront_shop_id
            )
            SELECT
                $1,
                'matched',
                u.payment_id,
                u.provider_tx_id,
                u.amount_vnd,
                u.amount_vnd,
                'Khớp giao dịch',
                '',
                '',
                0,
                u.sales_channel,
                u.storefront_shop_id
            FROM UNNEST(
                $2::uuid[],
                $3::text[],
                $4::bigint[],
                $5::text[],
                $6::text[]
            ) AS u(payment_id, provider_tx_id, amount_vnd, sales_channel, storefront_shop_id)
            RETURNING *
            "#,
        )
        .bind(run_id)
        .bind(&payment_ids)
        .bind(&provider_tx_ids)
        .bind(&amounts)
        .bind(&sales_channels)
        .bind(&storefront_shop_ids)
        .fetch_all(&mut **tx)
        .await?;
        out.extend(rows);
    }
    Ok(out)
}

#[cfg(test)]
mod qa_order4_payload_tests {
    use super::*;

    fn sample_payment(method: &str) -> PaymentRecord {
        let now = Utc::now();
        PaymentRecord {
            id: Uuid::new_v4(),
            order_group_id: "grp-qa-order4".to_string(),
            order_id: "ord-qa-order4".to_string(),
            user_id: "buyer-qa-4".to_string(),
            method: method.to_string(),
            provider: "vietqr_mock".to_string(),
            amount_vnd: 489_000,
            status: "cancelled".to_string(),
            provider_tx_id: None,
            provider_order_code: "NM-20261202-2CF529BE".to_string(),
            qr_code: None,
            qr_url: None,
            pay_url: None,
            idempotency_key: None,
            expires_at: None,
            paid_at: None,
            trace_id: "trace-qa-4".to_string(),
            sales_channel: "STOREFRONT".to_string(),
            storefront_shop_id: "shop-bep".to_string(),
            created_at: now,
            updated_at: now,
        }
    }

    fn sample_refund(payment_id: Uuid, status: &str) -> RefundRecord {
        let now = Utc::now();
        RefundRecord {
            direct_to_shop: false,
            id: Uuid::new_v4(),
            payment_id,
            order_id: "ord-qa-order4".to_string(),
            order_code: None,
            amount_vnd: 489_000,
            reason: "Order return refund".to_string(),
            status: status.to_string(),
            idempotency_key: "order-return-refund:ord-qa-order4".to_string(),
            provider_refund_id: None,
            provider_m_refund_id: None,
            provider_status: None,
            provider_lease_token: None,
            provider_lease_until: None,
            provider_dispatch_attempted: false,
            created_by_service: true,
            requested_by: None,
            approved_by: None,
            approved_at: None,
            approval_note: None,
            is_late_payment: false,
            bank_code: None,
            bank_account_number: None,
            bank_account_masked: None,
            bank_account_name: None,
            settled_at: None,
            settlement_note: None,
            settlement_idempotency_key: None,
            affects_escrow: true,
            created_at: now,
            updated_at: now,
        }
    }

    #[test]
    fn test_qa_order4_01_cancelled_payment_failed_payload_marks_cancelled_true() {
        let p = sample_payment("VIETQR");
        let payload = build_cancelled_payment_failed_payload(&p, "Đổi địa chỉ nhận hàng");
        assert_eq!(payload["cancelled"], json!(true));
        assert_eq!(payload["reason"], json!("Đổi địa chỉ nhận hàng"));
        assert_eq!(payload["payment_id"], json!(p.id.to_string()));
        assert_eq!(payload["order_group_id"], json!("grp-qa-order4"));
        assert_eq!(payload["storefront_shop_id"], json!("shop-bep"));
    }

    #[test]
    fn test_qa_order4_06_refund_payloads_carry_status_and_settlement_metadata() {
        let p = sample_payment("VIETQR");
        let rf_pending = sample_refund(p.id, "pending");
        let pending_payload =
            build_payment_refunded_payload(&rf_pending, &p, &rf_pending.order_id, false);
        assert_eq!(pending_payload["status"], json!("pending"));
        assert_eq!(
            pending_payload["idempotency_key"],
            json!("order-return-refund:ord-qa-order4")
        );

        let rf_done = sample_refund(p.id, "completed");
        let settled_payload = build_payment_refund_settled_payload(
            &rf_done,
            &p.user_id,
            "BANK_TRANSFER",
            &p.sales_channel,
            &p.storefront_shop_id,
            true,
        );
        assert_eq!(settled_payload["refund_id"], json!(rf_done.id.to_string()));
        assert_eq!(settled_payload["order_id"], json!("ord-qa-order4"));
        assert_eq!(settled_payload["amount_vnd"], json!(489_000));
        assert_eq!(settled_payload["reason"], json!("Order return refund"));
        assert_eq!(
            settled_payload["idempotency_key"],
            json!("order-return-refund:ord-qa-order4")
        );
        assert_eq!(settled_payload["is_post_settlement"], json!(true));
        assert_eq!(settled_payload["is_late_payment"], json!(false));
        assert_eq!(settled_payload["affects_escrow"], json!(true));
        assert_eq!(settled_payload["method"], json!("BANK_TRANSFER"));
        assert_eq!(settled_payload["storefront_shop_id"], json!("shop-bep"));

        // review-run11 #1 & #5: reconciliation overpayment (affects_escrow=false) settled manually
        // emits affects_escrow=false and method="BANK_TRANSFER"; ZaloPay wallet poller emits "ZALOPAY".
        let mut rf_recon = sample_refund(p.id, "completed");
        rf_recon.affects_escrow = false;
        let recon_payload = build_payment_refund_settled_payload(
            &rf_recon,
            &p.user_id,
            "BANK_TRANSFER",
            &p.sales_channel,
            &p.storefront_shop_id,
            false,
        );
        assert_eq!(recon_payload["affects_escrow"], json!(false));
        assert_eq!(recon_payload["is_late_payment"], json!(false));
        assert_eq!(recon_payload["method"], json!("BANK_TRANSFER"));

        let zp_payload = build_payment_refund_settled_payload(
            &rf_done,
            &p.user_id,
            "ZALOPAY",
            &p.sales_channel,
            &p.storefront_shop_id,
            false,
        );
        assert_eq!(zp_payload["affects_escrow"], json!(true));
        assert_eq!(zp_payload["method"], json!("ZALOPAY"));
    }

    #[test]
    fn test_run10_06_shop_discount_zero_when_multiple_allocations_share_order_id() {
        // Exactly one allocation matches order_id -> computes G - R.
        assert_eq!(
            resolve_allocation_shop_discount_vnd(
                "ord-single",
                "ord-single",
                1,
                Some(320_000),
                290_000,
            ),
            30_000
        );
        // Two allocations on the same payment share order_id="ord-multi" (Shop A=200k, Shop B=300k,
        // group gross=500k) -> must NOT attribute sibling subtotal as shop discount; both get 0.
        assert_eq!(
            resolve_allocation_shop_discount_vnd(
                "ord-multi",
                "ord-multi",
                2,
                Some(500_000),
                200_000,
            ),
            0
        );
        assert_eq!(
            resolve_allocation_shop_discount_vnd(
                "ord-multi",
                "ord-multi",
                2,
                Some(500_000),
                300_000,
            ),
            0
        );
        // Group-id fallback (alloc.order_id != target_order_id) -> 0.
        assert_eq!(
            resolve_allocation_shop_discount_vnd("sub-order-1", "grp-1", 1, Some(500_000), 200_000),
            0
        );
    }

    #[tokio::test]
    async fn test_uc_pay06_zalopay_expiry_query_network_and_circuit_open_defer_then_escalate() {
        use crate::vietqr::CircuitBreaker;
        use crate::zalopay::{MockBehavior, MockZaloPay, ZaloPayAdapter, ZaloPayCreateOrderInput};

        let mock = MockZaloPay::new();
        // Low failure threshold so the 2nd query trips the real CircuitBreaker into CircuitOpen.
        let adapter = ZaloPayAdapter::new_mock(mock.clone())
            .with_circuit_breaker(CircuitBreaker::new(2, std::time::Duration::from_millis(25)));
        let now = Utc::now();

        let app_trans_id = "261209_ucpay06_unit".to_string();
        adapter
            .create_order(&ZaloPayCreateOrderInput {
                app_trans_id: app_trans_id.clone(),
                app_user: "buyer-ucpay06".to_string(),
                amount_vnd: 250_000,
                description: "UC-PAY06 unit test order".to_string(),
                embed_data: None,
                item: None,
                callback_url: None,
                expire_duration_seconds: Some(900),
                bank_code: None,
                sub_app_id: None,
                app_time: Some(now),
            })
            .await
            .expect("create mock ZaloPay order");

        // 1. Network error -> ProviderError -> DeferAndRetry (must NOT return Expire).
        mock.set_order_outcome(
            &app_trans_id,
            MockBehavior::NetworkError("simulated gateway timeout".to_string()),
        );
        let res1 = adapter.query_order(&app_trans_id).await;
        assert!(matches!(res1, Err(PaymentError::Provider(_))));
        assert_eq!(
            classify_zalopay_expiry_query_result(&res1, now),
            ZaloPayExpiryQueryOutcome::ProviderError
        );
        assert_eq!(
            decide_zalopay_expiry_query_error(0, ZALOPAY_EXPIRY_QUERY_MAX_ATTEMPTS),
            ZaloPayExpiryQueryErrorDecision::DeferAndRetry { next_attempts: 1 }
        );

        // 2. Subsequent call while circuit is open -> CircuitOpen -> still ProviderError (never Expire),
        //    deferring until retry ceiling then escalating to manual_review.
        let res2 = adapter.query_order(&app_trans_id).await;
        assert!(matches!(
            res2,
            Err(PaymentError::CircuitOpen) | Err(PaymentError::Provider(_))
        ));
        assert_eq!(
            classify_zalopay_expiry_query_result(&res2, now),
            ZaloPayExpiryQueryOutcome::ProviderError
        );

        let mut attempts = 1_i32;
        loop {
            let res = adapter.query_order(&app_trans_id).await;
            assert_eq!(
                classify_zalopay_expiry_query_result(&res, now),
                ZaloPayExpiryQueryOutcome::ProviderError
            );
            match decide_zalopay_expiry_query_error(attempts, ZALOPAY_EXPIRY_QUERY_MAX_ATTEMPTS) {
                ZaloPayExpiryQueryErrorDecision::DeferAndRetry { next_attempts } => {
                    assert!(next_attempts < ZALOPAY_EXPIRY_QUERY_MAX_ATTEMPTS);
                    attempts = next_attempts;
                }
                ZaloPayExpiryQueryErrorDecision::EscalateManualReview { next_attempts } => {
                    assert_eq!(next_attempts, ZALOPAY_EXPIRY_QUERY_MAX_ATTEMPTS);
                    break;
                }
            }
        }

        // 3. Recovery after circuit breaker cooldown:
        //    - return_code = 1 -> Confirm
        //    - return_code = 2 -> Expire (concluded_not_paid = true)
        //    - return_code = 3 -> Expire (concluded_not_paid = false)
        //    - return_code = 1 with missing zp_trans_id -> DeferIncompletePaid (H-11)
        tokio::time::sleep(std::time::Duration::from_millis(35)).await;
        mock.set_order_outcome(&app_trans_id, MockBehavior::return_code(1));
        let res_paid = adapter.query_order(&app_trans_id).await;
        assert!(matches!(
            classify_zalopay_expiry_query_result(&res_paid, now),
            ZaloPayExpiryQueryOutcome::Confirm {
                amount_vnd: 250_000,
                return_code: 1,
                ..
            }
        ));

        mock.set_order_outcome(&app_trans_id, MockBehavior::return_code(2));
        let res_fail = adapter.query_order(&app_trans_id).await;
        assert_eq!(
            classify_zalopay_expiry_query_result(&res_fail, now),
            ZaloPayExpiryQueryOutcome::Expire {
                concluded_not_paid: true,
                return_code: 2,
                is_processing: false,
            }
        );

        mock.set_order_outcome(&app_trans_id, MockBehavior::processing());
        let res_proc = adapter.query_order(&app_trans_id).await;
        assert_eq!(
            classify_zalopay_expiry_query_result(&res_proc, now),
            ZaloPayExpiryQueryOutcome::Expire {
                concluded_not_paid: false,
                return_code: 3,
                is_processing: true,
            }
        );

        mock.set_order_outcome(
            &app_trans_id,
            MockBehavior::ReturnCode {
                return_code: 1,
                sub_return_code: 1,
                return_message: "missing metadata".to_string(),
                amount_vnd: Some(0),
                zp_trans_id: Some(0),
                server_time: None,
                is_processing: Some(false),
            },
        );
        let res_incomplete = adapter.query_order(&app_trans_id).await;
        assert_eq!(
            classify_zalopay_expiry_query_result(&res_incomplete, now),
            ZaloPayExpiryQueryOutcome::DeferIncompletePaid {
                zp_trans_id: 0,
                amount_vnd: 0,
                is_processing: false,
            }
        );

        // F-08: Distinct reconciliation identity for ProviderError vs IncompletePaid.
        assert_eq!(
            zalopay_expiry_escalation_identity(
                ZaloPayWatchdogDeferralKind::ProviderError,
                &app_trans_id
            ),
            (
                format!("zalopay-expiry-unreachable:{app_trans_id}"),
                "zalopay_expiry_query_unreachable"
            )
        );
        assert_eq!(
            zalopay_expiry_escalation_identity(
                ZaloPayWatchdogDeferralKind::IncompletePaid,
                &app_trans_id
            ),
            (
                format!("zalopay-incomplete-paid:{app_trans_id}"),
                "zalopay_expiry_query_incomplete_paid"
            )
        );
    }
}

#[cfg(test)]
mod t3_payment_unit_tests {
    use super::*;

    fn make_local_payment(
        status: &str,
        provider_tx_id: Option<&str>,
        amount_vnd: i64,
    ) -> PaymentRecord {
        let now = Utc::now();
        PaymentRecord {
            id: Uuid::new_v4(),
            order_group_id: "grp-l02".to_string(),
            order_id: "ord-l02".to_string(),
            user_id: "buyer-l02".to_string(),
            method: "VIETQR".to_string(),
            provider: "mock".to_string(),
            amount_vnd,
            status: status.to_string(),
            provider_tx_id: provider_tx_id.map(str::to_string),
            provider_order_code: "NM-L02-001".to_string(),
            qr_code: None,
            qr_url: None,
            pay_url: None,
            idempotency_key: None,
            expires_at: None,
            paid_at: Some(now),
            trace_id: "tr-l02".to_string(),
            sales_channel: "STOREFRONT".to_string(),
            storefront_shop_id: "shop-l02".to_string(),
            created_at: now,
            updated_at: now,
        }
    }

    fn make_provider_tx(provider_tx_id: &str, amount_vnd: i64) -> ProviderTransaction {
        ProviderTransaction {
            provider_tx_id: provider_tx_id.to_string(),
            provider_order_code: "NM-L02-001".to_string(),
            amount_vnd,
            status: "succeeded".to_string(),
            occurred_at: Utc::now(),
        }
    }

    #[test]
    fn l02_fast_path_reconciliation_match_classifier() {
        let ptx = make_provider_tx("TX-100", 250_000);

        // Exact-matched settled payments (succeeded / refunded) must take the fast path.
        assert!(is_fast_path_reconciliation_match(
            &make_local_payment("succeeded", Some("TX-100"), 250_000),
            &ptx
        ));
        assert!(is_fast_path_reconciliation_match(
            &make_local_payment("refunded", Some("TX-100"), 250_000),
            &ptx
        ));

        // Non-settled statuses must fall through to the locked slow path.
        for status in ["pending", "cancelled", "expired", "failed", "superseded"] {
            assert!(
                !is_fast_path_reconciliation_match(
                    &make_local_payment(status, Some("TX-100"), 250_000),
                    &ptx
                ),
                "status '{status}' must not take fast path"
            );
        }

        // Different or missing provider_tx_id must not take fast path (duplicate transfer / P2-6).
        assert!(!is_fast_path_reconciliation_match(
            &make_local_payment("succeeded", Some("TX-OTHER"), 250_000),
            &ptx
        ));
        assert!(!is_fast_path_reconciliation_match(
            &make_local_payment("succeeded", None, 250_000),
            &ptx
        ));
        assert!(!is_fast_path_reconciliation_match(
            &make_local_payment("succeeded", Some("   "), 250_000),
            &make_provider_tx("   ", 250_000)
        ));

        // Amount mismatch must not take fast path.
        assert!(!is_fast_path_reconciliation_match(
            &make_local_payment("succeeded", Some("TX-100"), 240_000),
            &ptx
        ));
    }

    #[test]
    fn l06_settle_refund_missing_bank_account_returns_failed_precondition() {
        let err = validate_settle_refund_bank_or_note(None, "").unwrap_err();
        assert!(
            matches!(err, PaymentError::FailedPrecondition(_)),
            "expected FailedPrecondition, got {err:?}"
        );
        assert_eq!(err.error_code(), "FAILED_PRECONDITION");
        assert_eq!(
            err.to_tonic_status().code(),
            tonic::Code::FailedPrecondition
        );

        // Blank bank account + whitespace-only note must also fail precondition.
        let err_ws = validate_settle_refund_bank_or_note(Some("   "), "   ").unwrap_err();
        assert!(matches!(err_ws, PaymentError::FailedPrecondition(_)));
        assert_eq!(
            err_ws.to_tonic_status().code(),
            tonic::Code::FailedPrecondition
        );

        // Providing either a manual transfer note or a bank account satisfies the precondition.
        assert!(validate_settle_refund_bank_or_note(None, "Chuyển khoản thủ công qua VCB").is_ok());
        assert!(validate_settle_refund_bank_or_note(Some("0123456789"), "").is_ok());
    }
}
