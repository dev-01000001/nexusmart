mod common;

use std::time::Duration;

use base64::engine::general_purpose::STANDARD;
use base64::Engine;
use chrono::Utc;
use serde_json::json;
use sqlx::postgres::PgPoolOptions;
use sqlx::{Executor, PgPool};
use tokio::sync::OnceCell;
use tonic::metadata::MetadataValue;
use tonic::Request;
use uuid::Uuid;

use nexusmart_payment::config::{AppEnv, Config, VietQrMode, ZaloPayConfig};
use nexusmart_payment::domain::{
    order_cancel_refund_key, order_cancel_surcharge_refund_key, CreatePaymentInput,
    CreateRefundInput, ListRefundsFilter, ListSellerLedgerFilter, PaymentMethod,
    RecordReturnShippingFeeInput, ReturnFeeBearer, SettleRefundInput, ShopAllocationInput,
    SubmitRefundBankAccountInput,
};
use nexusmart_payment::error::PaymentError;
use nexusmart_payment::grpc::pb::payment_service_server::PaymentService as PaymentServiceTrait;
use nexusmart_payment::grpc::pb::ListRefundsRequest;
use nexusmart_payment::grpc::PaymentGrpcServer;
use nexusmart_payment::ledger::{
    account_seller_available, account_seller_pending, ACCOUNT_ESCROW_LIABILITY,
    ACCOUNT_PLATFORM_FEE_REVENUE, ACCOUNT_PLATFORM_PROMO_EXPENSE, ACCOUNT_REFUND_PAYABLE,
    ACCOUNT_SHIPPING_FEE_PAYABLE,
};
use nexusmart_payment::metrics::Metrics;
use nexusmart_payment::service::PaymentService;

static EXT_INIT: OnceCell<()> = OnceCell::const_new();

struct TestDb {
    pool: PgPool,
    admin_url: String,
    schema: String,
}

impl TestDb {
    async fn setup(test_name: &str) -> Option<Self> {
        let db_url = std::env::var("TEST_PAYMENT_DB_URL")
            .ok()
            .filter(|v| !v.trim().is_empty())
            .or_else(|| {
                std::env::var("PAYMENT_TEST_DATABASE_URL")
                    .ok()
                    .filter(|v| !v.trim().is_empty())
            });
        let Some(db_url) = db_url else {
            eprintln!("skipping {test_name}: TEST_PAYMENT_DB_URL not set");
            return None;
        };

        EXT_INIT
            .get_or_init(|| async {
                let base = PgPoolOptions::new()
                    .max_connections(2)
                    .acquire_timeout(Duration::from_secs(10))
                    .connect(&db_url)
                    .await
                    .expect("connect base TEST_PAYMENT_DB_URL");
                let mut conn = base.acquire().await.expect("acquire base conn");
                sqlx::query("SELECT pg_advisory_lock(88442727)")
                    .execute(&mut *conn)
                    .await
                    .expect("advisory lock");
                sqlx::query("CREATE EXTENSION IF NOT EXISTS pgcrypto")
                    .execute(&mut *conn)
                    .await
                    .expect("create pgcrypto");
                sqlx::query("SELECT pg_advisory_unlock(88442727)")
                    .execute(&mut *conn)
                    .await
                    .expect("advisory unlock");
                drop(conn);
                base.close().await;
            })
            .await;

        let schema = format!("payt27_{}", Uuid::new_v4().simple());
        let base = PgPoolOptions::new()
            .max_connections(2)
            .acquire_timeout(Duration::from_secs(10))
            .connect(&db_url)
            .await
            .expect("connect admin pool");
        sqlx::query(&format!("CREATE SCHEMA {schema}"))
            .execute(&base)
            .await
            .expect("create isolated schema");
        base.close().await;

        let schema_for_hook = schema.clone();
        let pool = PgPoolOptions::new()
            .max_connections(8)
            .acquire_timeout(Duration::from_secs(15))
            .after_connect(move |conn, _meta| {
                let s = schema_for_hook.clone();
                Box::pin(async move {
                    conn.execute(format!("SET search_path TO {s}, public").as_str())
                        .await?;
                    Ok(())
                })
            })
            .connect(&db_url)
            .await
            .expect("connect isolated pool");

        sqlx::migrate!("./migrations")
            .run(&pool)
            .await
            .expect("run migrations in isolated schema");

        Some(Self {
            pool,
            admin_url: db_url,
            schema,
        })
    }

    fn base_config(&self) -> Config {
        let mut cfg = Config::from_env();
        cfg.app_env = AppEnv::Development;
        cfg.vietqr_mode = VietQrMode::Mock;
        cfg.webhook_secret = "pg-t27-ledger-c-webhook-secret".to_string();
        cfg.payment_credentials_key = STANDARD.encode([0x77; 32]);
        cfg.zalopay = ZaloPayConfig::mock_default();
        cfg.seller_hold_hours = 0;
        common::apply_test_auth_config(&mut cfg);
        cfg
    }

    async fn cleanup(self) {
        self.pool.close().await;
        if let Ok(base) = PgPoolOptions::new()
            .max_connections(2)
            .connect(&self.admin_url)
            .await
        {
            let _ = sqlx::query(&format!("DROP SCHEMA IF EXISTS {} CASCADE", self.schema))
                .execute(&base)
                .await;
            base.close().await;
        }
    }
}

fn single_alloc(
    order_id: &str,
    shop_id: &str,
    subtotal: i64,
    commission: i64,
    ship: i64,
) -> Vec<ShopAllocationInput> {
    vec![ShopAllocationInput {
        order_id: Some(order_id.to_string()),
        order_code: Some(format!(
            "NM-20261213-{}",
            &order_id[..order_id.len().min(8)]
        )),
        shop_id: shop_id.to_string(),
        subtotal_vnd: subtotal,
        commission_vnd: commission,
        shipping_fee_vnd: ship,
        platform_discount_vnd: 0,
        sales_channel: "STOREFRONT".to_string(),
        storefront_shop_id: shop_id.to_string(),
    }]
}

async fn acct_bal(svc: &PaymentService, account_id: &str) -> i64 {
    svc.get_ledger_summary(None)
        .await
        .expect("ledger summary")
        .accounts
        .into_iter()
        .find(|a| a.account_id == account_id)
        .map(|a| a.balance_vnd)
        .unwrap_or(0)
}

async fn confirm_vietqr(svc: &PaymentService, payment_id: Uuid, grp_id: &str, amount_vnd: i64) {
    let wh = json!({
        "provider": "vietqr_mock",
        "provider_tx_id": format!("TX-T27-{}", Uuid::new_v4()),
        "payment_id": payment_id.to_string(),
        "order_id": grp_id,
        "amount_vnd": amount_vnd,
        "status": "SUCCEEDED",
        "occurred_at": Utc::now().to_rfc3339(),
    });
    svc.process_verified_webhook(
        serde_json::from_value(wh.clone()).unwrap(),
        wh,
        "vietqr_mock",
        "tr-t27-wh",
    )
    .await
    .unwrap();
}

#[allow(clippy::too_many_arguments)]
async fn create_paid_order_and_surcharge(
    svc: &PaymentService,
    order_id: &str,
    shop_id: &str,
    subtotal: i64,
    commission: i64,
    orig_ship: i64,
    surcharge_ref: &str,
    surcharge_vnd: i64,
) -> (Uuid, Uuid) {
    let grp_id = format!("grp-{order_id}");
    let p1_amount = subtotal + orig_ship;
    let p1 = svc
        .create_payment(CreatePaymentInput {
            order_group_id: grp_id.clone(),
            order_id: grp_id.clone(),
            user_id: "buyer-t27".to_string(),
            amount_vnd: p1_amount,
            method: PaymentMethod::VietQr,
            shop_allocations: single_alloc(order_id, shop_id, subtotal, commission, orig_ship),
            expires_at: None,
            idempotency_key: Some(format!("pay-{order_id}")),
            supersede_previous: false,
            sales_channel: "STOREFRONT".to_string(),
            storefront_shop_id: shop_id.to_string(),
            trace_id: "tr-t27-p1".to_string(),
        })
        .await
        .unwrap();
    confirm_vietqr(svc, p1.payment.id, &grp_id, p1_amount).await;

    // Round 2 Item A: surcharge allocation always keeps synthetic `order_id = surcharge_ref`.
    let p2 = create_paid_surcharge(svc, surcharge_ref, shop_id, surcharge_vnd, true).await;
    (p1.payment.id, p2)
}

async fn create_paid_surcharge(
    svc: &PaymentService,
    surcharge_ref: &str,
    shop_id: &str,
    surcharge_vnd: i64,
    confirm: bool,
) -> Uuid {
    let p = svc
        .create_payment(CreatePaymentInput {
            order_group_id: surcharge_ref.to_string(),
            order_id: surcharge_ref.to_string(),
            user_id: "buyer-t27".to_string(),
            amount_vnd: surcharge_vnd,
            method: PaymentMethod::VietQr,
            shop_allocations: single_alloc(surcharge_ref, shop_id, 0, 0, surcharge_vnd),
            expires_at: None,
            idempotency_key: Some(surcharge_ref.to_string()),
            supersede_previous: false,
            sales_channel: "STOREFRONT".to_string(),
            storefront_shop_id: shop_id.to_string(),
            trace_id: format!("tr-t27-{surcharge_ref}"),
        })
        .await
        .unwrap();
    if confirm {
        confirm_vietqr(svc, p.payment.id, surcharge_ref, surcharge_vnd).await;
    }
    p.payment.id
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

/// Invariant 1 (REF-01 + MARKETPLACE multi-shop):
/// - Case A: Sync `CreateRefund` for P1 + P2 then async `order.cancelled` with `surcharge_refs`
///   -> full P1+P2 refunded, no double refund, `escrow_liability == 0`.
/// - Case B: MARKETPLACE multi-shop `P1 = O1 + O2` + two paid surcharges `P2`, `P3` + unpaid `P4`
///   on `O1`: async `order.cancelled(O1, surcharge_refs=[P2,P3,P4])` refunds `O1`, `P2`, `P3`,
///   cancels `P4`, leaves `O2` `'held'` and `P1.status == 'succeeded'`, and sync `CreateRefund`
///   replays return `already_existed == true`.
#[tokio::test]
async fn pg_t27_inv1_cancel_paid_order_with_surcharge_sync_and_async_dedup() {
    let Some(db) = TestDb::setup("pg_t27_inv1_cancel").await else {
        return;
    };
    let svc = PaymentService::new(db.pool.clone(), db.base_config(), Metrics::new());

    // Case A: Sync CreateRefund FIRST, then async order.cancelled.
    let ord_a = "ord-t27-can-a";
    let sur_a = "address-surcharge:ch-can-a";
    let (p1_a, p2_a) = create_paid_order_and_surcharge(
        &svc, ord_a, "shop-can", 180_000, 9_000, 20_000, sur_a, 25_000,
    )
    .await;
    assert_eq!(acct_bal(&svc, ACCOUNT_ESCROW_LIABILITY).await, 225_000);

    // GetPayment(order_id = ord_a) returns primary P1 naturally because P2 has synthetic order_id.
    let got_p1 = svc
        .get_payment(None, None, Some(ord_a))
        .await
        .expect("get_payment by order_id");
    assert_eq!(got_p1.payment.id, p1_a);

    let r1 = svc
        .create_refund(CreateRefundInput {
            payment_id: Some(p1_a),
            order_id: ord_a.to_string(),
            amount_vnd: 200_000,
            reason: "buyer_cancelled".to_string(),
            idempotency_key: order_cancel_refund_key(ord_a),
            created_by_service: true,
            require_approval_if_large: false,
            requested_by: None,
            trace_id: "tr-can-a-1".to_string(),
        })
        .await
        .unwrap();
    assert!(!r1.already_existed);

    let r2 = svc
        .create_refund(CreateRefundInput {
            payment_id: Some(p2_a),
            order_id: sur_a.to_string(),
            amount_vnd: 25_000,
            reason: "buyer_cancelled".to_string(),
            idempotency_key: order_cancel_surcharge_refund_key(ord_a, p2_a),
            created_by_service: true,
            require_approval_if_large: false,
            requested_by: None,
            trace_id: "tr-can-a-2".to_string(),
        })
        .await
        .unwrap();
    assert!(!r2.already_existed);
    assert_eq!(acct_bal(&svc, ACCOUNT_ESCROW_LIABILITY).await, 0);
    assert_eq!(acct_bal(&svc, ACCOUNT_REFUND_PAYABLE).await, 225_000);

    // Async order.cancelled arriving afterward must be a clean no-op.
    assert!(svc
        .process_order_cancelled_event_with_surcharges(
            "ev-can-a",
            ord_a,
            &[sur_a.to_string()],
            "tr-can-a-ev",
        )
        .await
        .unwrap());
    assert_eq!(acct_bal(&svc, ACCOUNT_ESCROW_LIABILITY).await, 0);
    assert_eq!(acct_bal(&svc, ACCOUNT_REFUND_PAYABLE).await, 225_000);

    // Case B: MARKETPLACE multi-shop P1 = O1 (120k) + O2 (160k) + paid P2 (15k), P3 (10k) + pending P4 (5k).
    let grp_b = "grp-t27-mkt-b";
    let ord_b1 = "ord-t27-mkt-b1";
    let ord_b2 = "ord-t27-mkt-b2";
    let sur_b2 = "address-surcharge:ch-can-b2";
    let sur_b3 = "address-surcharge:ch-can-b3";
    let sur_b4 = "address-surcharge:ch-can-b4-pend";
    let p1_b = svc
        .create_payment(CreatePaymentInput {
            order_group_id: grp_b.to_string(),
            order_id: grp_b.to_string(),
            user_id: "buyer-t27".to_string(),
            amount_vnd: 280_000,
            method: PaymentMethod::VietQr,
            shop_allocations: vec![
                ShopAllocationInput {
                    order_id: Some(ord_b1.to_string()),
                    order_code: Some("NM-MKT-B1".to_string()),
                    shop_id: "shop-b1".to_string(),
                    subtotal_vnd: 100_000,
                    commission_vnd: 5_000,
                    shipping_fee_vnd: 20_000,
                    platform_discount_vnd: 0,
                    sales_channel: "MARKETPLACE".to_string(),
                    storefront_shop_id: String::new(),
                },
                ShopAllocationInput {
                    order_id: Some(ord_b2.to_string()),
                    order_code: Some("NM-MKT-B2".to_string()),
                    shop_id: "shop-b2".to_string(),
                    subtotal_vnd: 150_000,
                    commission_vnd: 7_500,
                    shipping_fee_vnd: 10_000,
                    platform_discount_vnd: 0,
                    sales_channel: "MARKETPLACE".to_string(),
                    storefront_shop_id: String::new(),
                },
            ],
            expires_at: None,
            idempotency_key: Some(format!("pay-{grp_b}")),
            supersede_previous: false,
            sales_channel: "MARKETPLACE".to_string(),
            storefront_shop_id: String::new(),
            trace_id: "tr-mkt-p1".to_string(),
        })
        .await
        .unwrap()
        .payment
        .id;
    confirm_vietqr(&svc, p1_b, grp_b, 280_000).await;

    let p2_b = create_paid_surcharge(&svc, sur_b2, "shop-b1", 15_000, true).await;
    let p3_b = create_paid_surcharge(&svc, sur_b3, "shop-b1", 10_000, true).await;
    let p4_b = create_paid_surcharge(&svc, sur_b4, "shop-b1", 5_000, false).await;

    assert_eq!(acct_bal(&svc, ACCOUNT_ESCROW_LIABILITY).await, 305_000);

    assert!(svc
        .process_order_cancelled_event_with_surcharges(
            "ev-can-b",
            ord_b1,
            &[sur_b2.to_string(), sur_b3.to_string(), sur_b4.to_string()],
            "tr-can-b-ev",
        )
        .await
        .unwrap());

    // O2 (160,000) MUST remain held in escrow_liability and P1 stays 'succeeded'.
    assert_eq!(acct_bal(&svc, ACCOUNT_ESCROW_LIABILITY).await, 160_000);
    assert_eq!(
        acct_bal(&svc, ACCOUNT_REFUND_PAYABLE).await,
        225_000 + 145_000
    );
    assert_eq!(
        svc.get_payment(Some(p1_b), None, None)
            .await
            .unwrap()
            .payment
            .status,
        "succeeded"
    );
    assert_eq!(
        svc.get_payment(Some(p2_b), None, None)
            .await
            .unwrap()
            .payment
            .status,
        "refunded"
    );
    assert_eq!(
        svc.get_payment(Some(p3_b), None, None)
            .await
            .unwrap()
            .payment
            .status,
        "refunded"
    );
    assert_eq!(
        svc.get_payment(Some(p4_b), None, None)
            .await
            .unwrap()
            .payment
            .status,
        "cancelled"
    );

    // ListRefunds(order_id = ord_b1) sees O1's refund with affects_escrow=true, and NOT O2's.
    let o1_refs = svc
        .list_refunds(ListRefundsFilter {
            caller_user_id: None,
            is_admin: true,
            status: None,
            order_id: Some(ord_b1.to_string()),
            order_code: None,
            page: 1,
            page_size: 20,
        })
        .await
        .unwrap();
    assert_eq!(o1_refs.total, 1);
    assert_eq!(o1_refs.refunds[0].amount_vnd, 120_000);
    assert!(o1_refs.refunds[0].affects_escrow);

    // Sync CreateRefund replay from order service must deduplicate cleanly on all 3 paid legs.
    for (pid, oid, amt, key) in [
        (
            p1_b,
            ord_b1.to_string(),
            120_000,
            order_cancel_refund_key(ord_b1),
        ),
        (
            p2_b,
            sur_b2.to_string(),
            15_000,
            order_cancel_surcharge_refund_key(ord_b1, p2_b),
        ),
        (
            p3_b,
            sur_b3.to_string(),
            10_000,
            order_cancel_surcharge_refund_key(ord_b1, p3_b),
        ),
    ] {
        let replay = svc
            .create_refund(CreateRefundInput {
                payment_id: Some(pid),
                order_id: oid,
                amount_vnd: amt,
                reason: "buyer_cancelled".to_string(),
                idempotency_key: key,
                created_by_service: true,
                require_approval_if_large: false,
                requested_by: None,
                trace_id: "tr-can-b-replay".to_string(),
            })
            .await
            .unwrap();
        assert!(
            replay.already_existed,
            "expected idempotent replay for {pid}"
        );
    }
    assert!(svc.get_ledger_summary(None).await.unwrap().is_balanced);
    db.cleanup().await;
}

/// Invariant 2 & 3 (P1-2 + Item E):
/// - Part A: Pre-settlement full return with BUYER fee spanning P1 + P2 via `surcharge_refs`
///   -> debits 30k from `escrow_liability` (0 `platform_promo_expense`), BOTH P1 and P2 `'refunded'`.
/// - Part B: Post-settlement return with BUYER fee spanning settled P1 + settled P2 via `surcharge_refs`
///   -> claws back cleanly without balance drift.
/// - Part C: Partial return with surcharge rejects cap overflow with exact
///   `PaymentError::RefundExceedsPaid { remaining_vnd: 5_000, requested_vnd: 6_000 }`, then
///   `order.completed` settles remaining 5k on P2 to `shipping_fee_payable`.
#[tokio::test]
async fn pg_t27_inv2_inv3_full_and_partial_returns_with_surcharge_and_buyer_fee() {
    let Some(db) = TestDb::setup("pg_t27_inv2_inv3").await else {
        return;
    };
    let svc = PaymentService::new(db.pool.clone(), db.base_config(), Metrics::new());

    // Part A: Pre-settlement full return with BUYER return shipping fee spanning P1 + P2.
    let ord_full = "ord-t27-ret-full";
    let sur_full = "address-surcharge:ch-ret-full";
    let (p1_f, p2_f) = create_paid_order_and_surcharge(
        &svc, ord_full, "shop-ret", 180_000, 9_000, 20_000, sur_full, 15_000,
    )
    .await;

    // Order withholds 30k BUYER return fee from 215k total -> refunds 185k from P1 (leaving 15k on P1 + 15k on P2).
    svc.create_refund(CreateRefundInput {
        payment_id: Some(p1_f),
        order_id: ord_full.to_string(),
        amount_vnd: 185_000,
        reason: "full_return".to_string(),
        idempotency_key: format!("order-return-refund:{ord_full}"),
        created_by_service: true,
        require_approval_if_large: false,
        requested_by: None,
        trace_id: "tr-ret-full-1".to_string(),
    })
    .await
    .unwrap();

    svc.record_return_shipping_fee_with_surcharges(
        RecordReturnShippingFeeInput {
            return_id: "ret-full-1".to_string(),
            order_id: ord_full.to_string(),
            shop_id: "shop-ret".to_string(),
            fee_vnd: 30_000,
            bearer: ReturnFeeBearer::Buyer,
            buyer_withheld_vnd: Some(30_000),
            trace_id: "tr-ret-full-fee".to_string(),
        },
        &[sur_full.to_string()],
    )
    .await
    .unwrap();

    assert_eq!(acct_bal(&svc, ACCOUNT_ESCROW_LIABILITY).await, 0);
    assert_eq!(acct_bal(&svc, ACCOUNT_SHIPPING_FEE_PAYABLE).await, 30_000);
    assert_eq!(acct_bal(&svc, ACCOUNT_PLATFORM_PROMO_EXPENSE).await, 0);
    assert_eq!(
        svc.get_payment(Some(p1_f), None, None)
            .await
            .unwrap()
            .payment
            .status,
        "refunded"
    );
    assert_eq!(
        svc.get_payment(Some(p2_f), None, None)
            .await
            .unwrap()
            .payment
            .status,
        "refunded"
    );

    // Part B: Post-settlement return with BUYER fee spanning settled P1 + settled P2 via surcharge_refs.
    let ord_post = "ord-t27-ret-post";
    let sur_post = "address-surcharge:ch-ret-post";
    let (p1_post, _p2_post) = create_paid_order_and_surcharge(
        &svc,
        ord_post,
        "shop-ret-post",
        180_000,
        9_000,
        20_000,
        sur_post,
        15_000,
    )
    .await;
    svc.process_order_completed_event_with_surcharges(
        "ev-comp-post",
        ord_post,
        Some("NM-POST"),
        Some(180_000),
        &[sur_post.to_string()],
        "tr-comp-post",
    )
    .await
    .unwrap();
    assert_eq!(acct_bal(&svc, ACCOUNT_ESCROW_LIABILITY).await, 0);
    // Refund 185k from settled P1, then withhold 30k BUYER return fee across P1 + P2.
    svc.create_refund(CreateRefundInput {
        payment_id: Some(p1_post),
        order_id: ord_post.to_string(),
        amount_vnd: 185_000,
        reason: "post_settle_return".to_string(),
        idempotency_key: format!("order-return-refund:{ord_post}"),
        created_by_service: true,
        require_approval_if_large: false,
        requested_by: None,
        trace_id: "tr-ret-post-1".to_string(),
    })
    .await
    .unwrap();
    svc.record_return_shipping_fee_with_surcharges(
        RecordReturnShippingFeeInput {
            return_id: "ret-post-1".to_string(),
            order_id: ord_post.to_string(),
            shop_id: "shop-ret-post".to_string(),
            fee_vnd: 30_000,
            bearer: ReturnFeeBearer::Buyer,
            buyer_withheld_vnd: Some(30_000),
            trace_id: "tr-ret-post-fee".to_string(),
        },
        &[sur_post.to_string()],
    )
    .await
    .unwrap();
    assert_eq!(acct_bal(&svc, ACCOUNT_ESCROW_LIABILITY).await, 0);
    assert_eq!(acct_bal(&svc, ACCOUNT_PLATFORM_PROMO_EXPENSE).await, 0);
    assert!(svc.get_ledger_summary(None).await.unwrap().is_balanced);

    // Part C: Partial return spanning P1 + P2, rejecting cap overflow with exact RefundExceedsPaid,
    // then settling remaining 5k on P2.
    let ord_part = "ord-t27-ret-part";
    let sur_part = "address-surcharge:ch-ret-part";
    let (p1_p, p2_p) = create_paid_order_and_surcharge(
        &svc, ord_part, "shop-ret", 180_000, 9_000, 20_000, sur_part, 15_000,
    )
    .await;

    svc.create_refund(CreateRefundInput {
        payment_id: Some(p1_p),
        order_id: ord_part.to_string(),
        amount_vnd: 200_000,
        reason: "partial_return_leg1".to_string(),
        idempotency_key: format!("order-return-refund:{ord_part}:rr1"),
        created_by_service: true,
        require_approval_if_large: false,
        requested_by: None,
        trace_id: "tr-ret-part-1".to_string(),
    })
    .await
    .unwrap();
    svc.create_refund(CreateRefundInput {
        payment_id: Some(p2_p),
        order_id: sur_part.to_string(),
        amount_vnd: 10_000,
        reason: "partial_return_leg2".to_string(),
        idempotency_key: format!("order-return-refund:{ord_part}:rr1:{p2_p}"),
        created_by_service: true,
        require_approval_if_large: false,
        requested_by: None,
        trace_id: "tr-ret-part-2".to_string(),
    })
    .await
    .unwrap();

    // Attempting 6k more on P2 (remaining cap is 5k) must fail with exact RefundExceedsPaid.
    let over_err = svc
        .create_refund(CreateRefundInput {
            payment_id: Some(p2_p),
            order_id: sur_part.to_string(),
            amount_vnd: 6_000,
            reason: "over_refund".to_string(),
            idempotency_key: format!("order-return-refund:{ord_part}:over"),
            created_by_service: true,
            require_approval_if_large: false,
            requested_by: None,
            trace_id: "tr-ret-part-over".to_string(),
        })
        .await
        .unwrap_err();
    assert!(
        matches!(
            over_err,
            PaymentError::RefundExceedsPaid {
                remaining_vnd: 5_000,
                requested_vnd: 6_000,
            }
        ),
        "expected PaymentError::RefundExceedsPaid {{ remaining_vnd: 5_000, requested_vnd: 6_000 }}, got {over_err:?}"
    );

    // Completing order settles the remaining 5k on P2 to shipping_fee_payable.
    let ship_before = acct_bal(&svc, ACCOUNT_SHIPPING_FEE_PAYABLE).await;
    svc.process_order_completed_event_with_surcharges(
        "ev-comp-part",
        ord_part,
        Some("NM-PART"),
        Some(180_000),
        &[sur_part.to_string()],
        "tr-comp-part",
    )
    .await
    .unwrap();
    assert_eq!(acct_bal(&svc, ACCOUNT_ESCROW_LIABILITY).await, 0);
    assert_eq!(
        acct_bal(&svc, ACCOUNT_SHIPPING_FEE_PAYABLE).await,
        ship_before + 5_000
    );
    assert!(svc.get_ledger_summary(None).await.unwrap().is_balanced);
    db.cleanup().await;
}

/// Invariant 4 + P1-1 + P1-3:
/// - Applied surcharges (`sur_1`, `sur_2`) passed in `surcharge_refs` settle alongside P1,
///   preserving `P1.shop_discount_vnd = 30_000` and `surcharge.shop_discount_vnd = 0`.
/// - Aborted-but-paid surcharge (`sur_abort`, NOT in `surcharge_refs`) stays `escrow_status = 'held'`,
///   NEVER settles into `shipping_fee_payable`, NEVER blocks `release_escrow(ord_id)`, and remains
///   fully refundable via `CreateRefund(payment_id = p_abort)`.
/// - P1-3: Even when `payment_shop_allocations.order_code` starts as `NULL`, `order.completed`
///   acquires `payments` lock BEFORE `payment_shop_allocations`, backfills `order_code`, and settles
///   cleanly.
#[tokio::test]
async fn pg_t27_inv4_order_completed_aborted_isolation_and_null_order_code_backfill() {
    let Some(db) = TestDb::setup("pg_t27_inv4_complete").await else {
        return;
    };
    let svc = PaymentService::new(db.pool.clone(), db.base_config(), Metrics::new());

    let ord_id = "ord-t27-comp-1";
    let shop_id = "shop-t27-comp";
    let sur_1 = "address-surcharge:ch-comp-1";
    let sur_2 = "address-surcharge:ch-comp-2";
    let sur_abort = "address-surcharge:ch-comp-aborted";

    let (p1_id, p2_id) = create_paid_order_and_surcharge(
        &svc, ord_id, shop_id, 180_000, 9_000, 20_000, sur_1, 15_000,
    )
    .await;
    let p3_id = create_paid_surcharge(&svc, sur_2, shop_id, 10_000, true).await;
    let p_abort_id = create_paid_surcharge(&svc, sur_abort, shop_id, 12_000, true).await;

    // P1-3: Force order_code = NULL on P1 & P2 to verify safe lock-ordered backfill in order.completed.
    sqlx::query(
        "UPDATE payment_shop_allocations SET order_code = NULL WHERE payment_id IN ($1, $2)",
    )
    .bind(p1_id)
    .bind(p2_id)
    .execute(&db.pool)
    .await
    .unwrap();

    assert_eq!(acct_bal(&svc, ACCOUNT_ESCROW_LIABILITY).await, 237_000);

    // Gross subtotal = 210,000 -> shop_discount = 30,000 on P1 ONLY (surcharges stay 0).
    // Only APPLIED surcharges [sur_1, sur_2] are passed; aborted `sur_abort` is excluded!
    svc.process_order_completed_event_with_surcharges(
        "ev-comp-1",
        ord_id,
        Some("NM-COMP-1"),
        Some(210_000),
        &[sur_1.to_string(), sur_2.to_string()],
        "tr-comp-1",
    )
    .await
    .unwrap();

    // P1 (200k) + P2 (15k) + P3 (10k) settled; aborted P_abort (12k) stays held in escrow!
    assert_eq!(acct_bal(&svc, ACCOUNT_ESCROW_LIABILITY).await, 12_000);
    assert_eq!(
        acct_bal(&svc, &account_seller_pending(shop_id)).await,
        171_000
    );
    assert_eq!(acct_bal(&svc, ACCOUNT_PLATFORM_FEE_REVENUE).await, 9_000);
    assert_eq!(acct_bal(&svc, ACCOUNT_SHIPPING_FEE_PAYABLE).await, 45_000);

    // Verify order_code backfilled cleanly on P1 and P2, and NOT touched on P_abort.
    let p1_code: Option<String> =
        sqlx::query_scalar("SELECT order_code FROM payment_shop_allocations WHERE payment_id = $1")
            .bind(p1_id)
            .fetch_one(&db.pool)
            .await
            .unwrap();
    let p2_code: Option<String> =
        sqlx::query_scalar("SELECT order_code FROM payment_shop_allocations WHERE payment_id = $1")
            .bind(p2_id)
            .fetch_one(&db.pool)
            .await
            .unwrap();
    assert_eq!(p1_code.as_deref(), Some("NM-COMP-1"));
    assert_eq!(p2_code.as_deref(), Some("NM-COMP-1"));

    // Verify shop_discount_vnd per allocation.
    let p1_disc: i64 = sqlx::query_scalar(
        "SELECT shop_discount_vnd FROM payment_shop_allocations WHERE payment_id = $1",
    )
    .bind(p1_id)
    .fetch_one(&db.pool)
    .await
    .unwrap();
    let p2_disc: i64 = sqlx::query_scalar(
        "SELECT shop_discount_vnd FROM payment_shop_allocations WHERE payment_id = $1",
    )
    .bind(p2_id)
    .fetch_one(&db.pool)
    .await
    .unwrap();
    let p3_disc: i64 = sqlx::query_scalar(
        "SELECT shop_discount_vnd FROM payment_shop_allocations WHERE payment_id = $1",
    )
    .bind(p3_id)
    .fetch_one(&db.pool)
    .await
    .unwrap();
    assert_eq!(p1_disc, 30_000);
    assert_eq!(p2_disc, 0);
    assert_eq!(p3_disc, 0);

    // Verify list_seller_ledger displays P1's shop_discount_vnd (30,000).
    let ledger_list = svc
        .list_seller_ledger(ListSellerLedgerFilter {
            shop_id: Some(shop_id.to_string()),
            reference_type: Some("escrow_settle".to_string()),
            account_filter: None,
            page: 1,
            page_size: 20,
        })
        .await
        .unwrap();
    assert_eq!(ledger_list.entries.len(), 1);
    assert!(
        ledger_list.entries[0].description.contains("30.000")
            || ledger_list.entries[0].description.contains("30,000")
            || ledger_list.entries[0].description.contains("30000"),
        "expected seller ledger description to reflect P1 shop_discount_vnd=30000, got: {}",
        ledger_list.entries[0].description
    );

    // Release escrow moves P1 to 'released' and seller_pending -> seller_available (aborted P_abort unaffected).
    let rel = svc.release_escrow(ord_id, Some(shop_id)).await.unwrap();
    assert!(rel.released);
    assert_eq!(rel.released_amount_vnd, 171_000);
    assert_eq!(acct_bal(&svc, &account_seller_pending(shop_id)).await, 0);
    assert_eq!(
        acct_bal(&svc, &account_seller_available(shop_id)).await,
        171_000
    );

    // Matured hold sweep releases P2 and P3 cleanly (NOT P_abort, which is still 'held').
    let matured = svc.release_matured_escrow_holds().await.unwrap();
    assert_eq!(matured, 2);

    let abort_status: String = sqlx::query_scalar(
        "SELECT escrow_status FROM payment_shop_allocations WHERE payment_id = $1",
    )
    .bind(p_abort_id)
    .fetch_one(&db.pool)
    .await
    .unwrap();
    assert_eq!(abort_status, "held");

    // Aborted surcharge is then refunded cleanly back to buyer, bringing escrow_liability to 0.
    svc.create_refund(CreateRefundInput {
        payment_id: Some(p_abort_id),
        order_id: sur_abort.to_string(),
        amount_vnd: 12_000,
        reason: "address_change_aborted_surcharge_refund".to_string(),
        idempotency_key: format!("address-surcharge-refund:{sur_abort}"),
        created_by_service: true,
        require_approval_if_large: false,
        requested_by: None,
        trace_id: "tr-abort-ref".to_string(),
    })
    .await
    .unwrap();
    assert_eq!(acct_bal(&svc, ACCOUNT_ESCROW_LIABILITY).await, 0);
    assert_eq!(acct_bal(&svc, ACCOUNT_REFUND_PAYABLE).await, 12_000);
    assert!(svc.get_ledger_summary(None).await.unwrap().is_balanced);
    db.cleanup().await;
}

/// Round 2 Item C (P2-1) + Item B (`ListRefunds` gRPC with `order-service` token & `affects_escrow`):
/// - Split return `P1=990k + P2=20k` (`operation_total_vnd = 1_010_000 >= 1_000_000`) -> `pending_approval`.
/// - Surcharge-only return `P2=1_500_000` (`>= 1_000_000`) -> `pending_approval`.
/// - `ListRefunds` via `order-service` service token returns `affects_escrow = Some(true)` and
///   never leaks full bank account numbers.
#[tokio::test]
async fn pg_t27_p2_1_f11_approval_across_legs_surcharge_only_and_list_refunds_grpc() {
    let Some(db) = TestDb::setup("pg_t27_p2_1_f11").await else {
        return;
    };
    let mut cfg = db.base_config();
    cfg.large_refund_approval_vnd = 1_000_000;
    let svc = PaymentService::new(db.pool.clone(), cfg, Metrics::new());
    let grpc = PaymentGrpcServer::new(svc.clone(), common::test_auth());

    // Scenario A: Split across P1 (990k) + P2 (20k) -> operation_total_vnd = 1_010_000 >= 1M.
    let ord_a = "ord-t27-f11-a";
    let sur_a = "address-surcharge:ch-f11-a";
    let (p1_a, _p2_a) = create_paid_order_and_surcharge(
        &svc, ord_a, "shop-f11", 970_000, 48_500, 20_000, sur_a, 20_000,
    )
    .await;
    let r_split = svc
        .create_refund_with_operation_total(
            CreateRefundInput {
                payment_id: Some(p1_a),
                order_id: ord_a.to_string(),
                amount_vnd: 990_000,
                reason: "return_approved".to_string(),
                idempotency_key: format!("order-return-refund:{ord_a}"),
                created_by_service: true,
                require_approval_if_large: true,
                requested_by: Some("cskh-maker-1".to_string()),
                trace_id: "tr-f11-a".to_string(),
            },
            Some(1_010_000),
        )
        .await
        .unwrap();
    assert_eq!(
        r_split.refund.status, "pending_approval",
        "P2-1A: split 990k+20k >= 1M must require maker-checker approval"
    );

    // Scenario B: Surcharge-only return 1.5M >= 1M -> pending_approval.
    let ord_b = "ord-t27-f11-b";
    let sur_b = "address-surcharge:ch-f11-b";
    let p2_b = create_paid_surcharge(&svc, sur_b, "shop-f11", 1_500_000, true).await;
    let r_sur_only = svc
        .create_refund_with_operation_total(
            CreateRefundInput {
                payment_id: Some(p2_b),
                order_id: sur_b.to_string(),
                amount_vnd: 1_500_000,
                reason: "return_approved".to_string(),
                idempotency_key: format!("order-return-refund:{ord_b}:{p2_b}"),
                created_by_service: true,
                require_approval_if_large: true,
                requested_by: Some("cskh-maker-1".to_string()),
                trace_id: "tr-f11-b".to_string(),
            },
            Some(1_500_000),
        )
        .await
        .unwrap();
    assert_eq!(
        r_sur_only.refund.status, "pending_approval",
        "P2-1B: surcharge-only 1.5M >= 1M must require maker-checker approval"
    );

    // ListRefunds via gRPC with order-service token exposes affects_escrow=Some(true).
    let list_resp = grpc
        .list_refunds(with_service_auth(
            ListRefundsRequest {
                own_shop_direct: false,
                status: 0,
                order_id: sur_b.to_string(),
                order_code: String::new(),
                page: 1,
                page_size: 20,
            },
            "order-service",
        ))
        .await
        .expect("order-service ListRefunds with explicit order_id")
        .into_inner();
    assert_eq!(list_resp.total, 1);
    assert_eq!(list_resp.refunds.len(), 1);
    assert_eq!(list_resp.refunds[0].affects_escrow, Some(true));
    assert_eq!(list_resp.refunds[0].amount_vnd, 1_500_000);

    db.cleanup().await;
}

/// Invariant 6 (Regression): Orders without a surcharge behave identically across confirm,
/// complete, release, and cancel flows.
#[tokio::test]
async fn pg_t27_inv6_order_without_surcharge_regression() {
    let Some(db) = TestDb::setup("pg_t27_inv6_reg").await else {
        return;
    };
    let svc = PaymentService::new(db.pool.clone(), db.base_config(), Metrics::new());

    // Complete & release without surcharge.
    let ord_1 = "ord-t27-reg-1";
    let shop_1 = "shop-t27-reg";
    let p1 = svc
        .create_payment(CreatePaymentInput {
            order_group_id: "grp-reg-1".to_string(),
            order_id: "grp-reg-1".to_string(),
            user_id: "buyer-reg".to_string(),
            amount_vnd: 200_000,
            method: PaymentMethod::VietQr,
            shop_allocations: single_alloc(ord_1, shop_1, 180_000, 9_000, 20_000),
            expires_at: None,
            idempotency_key: Some("pay-reg-1".to_string()),
            supersede_previous: false,
            sales_channel: "STOREFRONT".to_string(),
            storefront_shop_id: shop_1.to_string(),
            trace_id: "tr-reg-1".to_string(),
        })
        .await
        .unwrap();
    confirm_vietqr(&svc, p1.payment.id, "grp-reg-1", 200_000).await;

    svc.process_order_completed_event("ev-reg-comp", ord_1, "tr-reg-comp")
        .await
        .unwrap();
    assert_eq!(acct_bal(&svc, ACCOUNT_ESCROW_LIABILITY).await, 0);
    assert_eq!(
        acct_bal(&svc, &account_seller_pending(shop_1)).await,
        171_000
    );
    assert_eq!(acct_bal(&svc, ACCOUNT_SHIPPING_FEE_PAYABLE).await, 20_000);

    let rel = svc.release_escrow(ord_1, Some(shop_1)).await.unwrap();
    assert_eq!(rel.released_amount_vnd, 171_000);
    assert_eq!(
        acct_bal(&svc, &account_seller_available(shop_1)).await,
        171_000
    );

    // Cancel without surcharge.
    let ord_2 = "ord-t27-reg-2";
    let p2 = svc
        .create_payment(CreatePaymentInput {
            order_group_id: "grp-reg-2".to_string(),
            order_id: "grp-reg-2".to_string(),
            user_id: "buyer-reg".to_string(),
            amount_vnd: 120_000,
            method: PaymentMethod::VietQr,
            shop_allocations: single_alloc(ord_2, shop_1, 100_000, 5_000, 20_000),
            expires_at: None,
            idempotency_key: Some("pay-reg-2".to_string()),
            supersede_previous: false,
            sales_channel: "STOREFRONT".to_string(),
            storefront_shop_id: shop_1.to_string(),
            trace_id: "tr-reg-2".to_string(),
        })
        .await
        .unwrap();
    confirm_vietqr(&svc, p2.payment.id, "grp-reg-2", 120_000).await;

    svc.process_order_cancelled_event("ev-reg-can", ord_2, "tr-reg-can")
        .await
        .unwrap();
    assert_eq!(acct_bal(&svc, ACCOUNT_ESCROW_LIABILITY).await, 0);
    assert_eq!(acct_bal(&svc, ACCOUNT_REFUND_PAYABLE).await, 120_000);
    assert_eq!(
        svc.get_payment(Some(p2.payment.id), None, None)
            .await
            .unwrap()
            .payment
            .status,
        "refunded"
    );
    assert!(svc.get_ledger_summary(None).await.unwrap().is_balanced);
    db.cleanup().await;
}

/// T27f P2-2: Legacy pre-0004 `expired` and `superseded` VietQR payments whose allocations still
/// have `escrow_status = 'held'` and `order_code IS NULL` alongside a `succeeded` payment MUST
/// receive `order_code` backfill ONLY and NEVER be settled (nor steal the `escrow-settle` ledger
/// key from the live `succeeded` payment).
#[tokio::test]
async fn pg_t27f_p2_2_legacy_expired_and_superseded_held_alloc_backfills_order_code_without_settling(
) {
    let Some(db) = TestDb::setup("pg_t27f_p22_legacy").await else {
        return;
    };
    let svc = PaymentService::new(db.pool.clone(), db.base_config(), Metrics::new());

    let ord_id = "ord-t27f-p22";
    let grp_id = "grp-t27f-p22";
    let shop_id = "shop-t27f-p22";
    let expiry = Utc::now() + chrono::Duration::minutes(10);

    // 1. Create three sequential VietQR attempts via real supersede flow (distinct shipping fees
    //    50k -> 35k -> 20k on identical subtotal 180k so phantom settlement is immediately visible).
    let p_expired = svc
        .create_payment(CreatePaymentInput {
            order_group_id: grp_id.to_string(),
            order_id: grp_id.to_string(),
            user_id: "buyer-p22".to_string(),
            amount_vnd: 230_000,
            method: PaymentMethod::VietQr,
            shop_allocations: single_alloc(ord_id, shop_id, 180_000, 9_000, 50_000),
            expires_at: Some(expiry),
            idempotency_key: Some("pay-p22-expired".to_string()),
            supersede_previous: false,
            sales_channel: "STOREFRONT".to_string(),
            storefront_shop_id: shop_id.to_string(),
            trace_id: "tr-p22-1".to_string(),
        })
        .await
        .unwrap();

    let p_superseded = svc
        .create_payment(CreatePaymentInput {
            order_group_id: grp_id.to_string(),
            order_id: grp_id.to_string(),
            user_id: "buyer-p22".to_string(),
            amount_vnd: 215_000,
            method: PaymentMethod::VietQr,
            shop_allocations: single_alloc(ord_id, shop_id, 180_000, 9_000, 35_000),
            expires_at: Some(expiry),
            idempotency_key: Some("address-pending-supersede:p22-step2".to_string()),
            supersede_previous: true,
            sales_channel: "STOREFRONT".to_string(),
            storefront_shop_id: shop_id.to_string(),
            trace_id: "tr-p22-2".to_string(),
        })
        .await
        .unwrap();

    let p_live = svc
        .create_payment(CreatePaymentInput {
            order_group_id: grp_id.to_string(),
            order_id: grp_id.to_string(),
            user_id: "buyer-p22".to_string(),
            amount_vnd: 200_000,
            method: PaymentMethod::VietQr,
            shop_allocations: single_alloc(ord_id, shop_id, 180_000, 9_000, 20_000),
            expires_at: Some(expiry),
            idempotency_key: Some("address-pending-supersede:p22-live".to_string()),
            supersede_previous: true,
            sales_channel: "STOREFRONT".to_string(),
            storefront_shop_id: shop_id.to_string(),
            trace_id: "tr-p22-3".to_string(),
        })
        .await
        .unwrap();
    confirm_vietqr(&svc, p_live.payment.id, grp_id, 200_000).await;

    // 2. Simulate legacy pre-0004 DB rows: `p_expired` has status='expired', `p_superseded` has
    //    status='superseded', both retain legacy `escrow_status='held'` & `order_code=NULL`, and
    //    both sort BEFORE `p_live` under `ORDER BY a.id ASC`.
    sqlx::query("UPDATE payments SET status = 'expired' WHERE id = $1")
        .bind(p_expired.payment.id)
        .execute(&db.pool)
        .await
        .unwrap();
    sqlx::query(
        "UPDATE payment_shop_allocations SET id = $2, escrow_status = 'held', order_code = NULL WHERE payment_id = $1",
    )
    .bind(p_expired.payment.id)
    .bind(Uuid::from_u128(1))
    .execute(&db.pool)
    .await
    .unwrap();
    sqlx::query(
        "UPDATE payment_shop_allocations SET id = $2, escrow_status = 'held', order_code = NULL WHERE payment_id = $1",
    )
    .bind(p_superseded.payment.id)
    .bind(Uuid::from_u128(2))
    .execute(&db.pool)
    .await
    .unwrap();
    sqlx::query("UPDATE payment_shop_allocations SET order_code = NULL WHERE payment_id = $1")
        .bind(p_live.payment.id)
        .execute(&db.pool)
        .await
        .unwrap();

    assert_eq!(acct_bal(&svc, ACCOUNT_ESCROW_LIABILITY).await, 200_000);

    // 3. Settle order.completed -> expired & superseded MUST only backfill order_code (NOT settle);
    //    ONLY p_live (180k - 9k = 171k seller_pending, 9k fee, 20k ship) settles!
    svc.process_order_completed_event_with_surcharges(
        "ev-p22-comp",
        ord_id,
        Some("NM-P22-LEGACY"),
        None,
        &[],
        "tr-p22-comp",
    )
    .await
    .unwrap();

    for (label, pid, want_status) in [
        ("expired", p_expired.payment.id, "held"),
        ("superseded", p_superseded.payment.id, "held"),
        ("live", p_live.payment.id, "pending_release"),
    ] {
        let (esc_status, order_code): (String, Option<String>) = sqlx::query_as(
            "SELECT escrow_status, order_code FROM payment_shop_allocations WHERE payment_id = $1",
        )
        .bind(pid)
        .fetch_one(&db.pool)
        .await
        .unwrap();
        assert_eq!(
            esc_status, want_status,
            "{label} allocation escrow_status mismatch"
        );
        assert_eq!(
            order_code.as_deref(),
            Some("NM-P22-LEGACY"),
            "{label} allocation order_code backfill mismatch"
        );
    }

    assert_eq!(acct_bal(&svc, ACCOUNT_ESCROW_LIABILITY).await, 0);
    assert_eq!(
        acct_bal(&svc, &account_seller_pending(shop_id)).await,
        171_000
    );
    assert_eq!(acct_bal(&svc, ACCOUNT_PLATFORM_FEE_REVENUE).await, 9_000);
    assert_eq!(acct_bal(&svc, ACCOUNT_SHIPPING_FEE_PAYABLE).await, 20_000);
    assert!(svc.get_ledger_summary(None).await.unwrap().is_balanced);

    db.cleanup().await;
}

/// T27i: Replaying `address-surcharge-refund:<id>` on a surcharge payment `P2` (20,000 VND) that
/// already has a `completed` full refund of 20,000 VND MUST:
/// - Return `already_existed = true` with the original `refund_id` (no `RefundExceedsPaid`, no extra
///   row in `refunds`);
/// - Reject a replay using the same `idempotency_key` with a different amount (15,000 VND) with
///   `PaymentError::Conflict("idempotency_key already used with different refund amount")`
///   (gRPC `AlreadyExists` / HTTP 409 `CONFLICT`) without inserting any new row.
#[tokio::test]
async fn pg_t27i_legacy_aborted_surcharge_refund_replay_and_amount_mismatch() {
    let Some(db) = TestDb::setup("pg_t27i_aborted_replay").await else {
        return;
    };
    let svc = PaymentService::new(db.pool.clone(), db.base_config(), Metrics::new());

    let ch_id = "ch-t27i-aborted-1";
    let sur_ref = format!("address-surcharge:{ch_id}");
    let idem_key = format!("address-surcharge-refund:{ch_id}");
    let p2_id = create_paid_surcharge(&svc, &sur_ref, "shop-t27i", 20_000, true).await;

    // 1. Seed legacy refund of 20,000 VND and settle it to `completed` (P2 is now 100% refunded).
    let r_old = svc
        .create_refund(CreateRefundInput {
            payment_id: Some(p2_id),
            order_id: sur_ref.clone(),
            amount_vnd: 20_000,
            reason: "legacy aborted surcharge refund".to_string(),
            idempotency_key: idem_key.clone(),
            created_by_service: true,
            require_approval_if_large: false,
            requested_by: None,
            trace_id: "tr-t27i-orig".to_string(),
        })
        .await
        .unwrap();
    assert!(!r_old.already_existed);
    assert_eq!(r_old.refund.amount_vnd, 20_000);

    let settled = svc
        .settle_refund(SettleRefundInput {
            refund_id: r_old.refund.id,
            provider_refund_id: "FT-T27I-001".to_string(),
            note: "legacy manual bank transfer".to_string(),
            idempotency_key: format!("settle-t27i-{}", Uuid::new_v4()),
            trace_id: "tr-t27i-settle".to_string(),
        })
        .await
        .unwrap();
    assert!(!settled.already_settled);
    assert_eq!(settled.refund.status, "completed");

    let pay_status: String = sqlx::query_scalar("SELECT status FROM payments WHERE id = $1")
        .bind(p2_id)
        .fetch_one(&db.pool)
        .await
        .unwrap();
    assert_eq!(pay_status, "refunded");

    // 2. Exact replay after migration 0028 (watchdog re-fires with same 4 params) ->
    //    MUST return already_existed=true with original refund_id, NOT RefundExceedsPaid!
    let replay = svc
        .create_refund(CreateRefundInput {
            payment_id: Some(p2_id),
            order_id: sur_ref.clone(),
            amount_vnd: 20_000,
            reason: "Address update aborted surcharge refund".to_string(),
            idempotency_key: idem_key.clone(),
            created_by_service: true,
            require_approval_if_large: false,
            requested_by: None,
            trace_id: "tr-t27i-replay".to_string(),
        })
        .await
        .expect("exact replay on already-completed surcharge refund must succeed idempotently");
    assert!(replay.already_existed);
    assert_eq!(replay.refund.id, r_old.refund.id);
    assert_eq!(replay.refund.status, "completed");
    assert_eq!(replay.refund.amount_vnd, 20_000);

    let refund_rows_after_replay: i64 =
        sqlx::query_scalar("SELECT COUNT(*)::BIGINT FROM refunds WHERE payment_id = $1")
            .bind(p2_id)
            .fetch_one(&db.pool)
            .await
            .unwrap();
    assert_eq!(refund_rows_after_replay, 1);

    // 3. Replay with same idempotency_key but different amount (15,000 != 20,000) ->
    //    MUST be rejected with PaymentError::Conflict (gRPC AlreadyExists / HTTP 409 CONFLICT).
    let mismatch_err = svc
        .create_refund(CreateRefundInput {
            payment_id: Some(p2_id),
            order_id: sur_ref.clone(),
            amount_vnd: 15_000,
            reason: "mismatched amount replay".to_string(),
            idempotency_key: idem_key.clone(),
            created_by_service: true,
            require_approval_if_large: false,
            requested_by: None,
            trace_id: "tr-t27i-mismatch".to_string(),
        })
        .await
        .expect_err("replaying same idempotency_key with different amount must be rejected");
    assert!(
        matches!(
            mismatch_err,
            PaymentError::Conflict(ref msg)
                if msg == "idempotency_key already used with different refund amount"
        ),
        "expected Conflict(different refund amount), got {mismatch_err:?}"
    );
    assert_eq!(mismatch_err.error_code(), "CONFLICT");
    assert_eq!(mismatch_err.http_status().as_u16(), 409);
    assert_eq!(
        mismatch_err.to_tonic_status().code(),
        tonic::Code::AlreadyExists
    );

    let refund_rows_after_mismatch: i64 =
        sqlx::query_scalar("SELECT COUNT(*)::BIGINT FROM refunds WHERE payment_id = $1")
            .bind(p2_id)
            .fetch_one(&db.pool)
            .await
            .unwrap();
    assert_eq!(refund_rows_after_mismatch, 1);
    assert!(svc.get_ledger_summary(None).await.unwrap().is_balanced);

    db.cleanup().await;
}

fn with_user_auth<T>(msg: T, user_id: &str, role: &str, shop_id: Option<&str>) -> Request<T> {
    let exp = (Utc::now() + chrono::Duration::minutes(5)).timestamp();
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

/// T27j: `list_refunds(order_id)` MUST return primary AND address-surcharge refund legs belonging
/// to that order (matched strictly by shared non-empty `order_code` + same `shop_id` + same buyer
/// `user_id`, scoped to `address-surcharge:%` allocations), while preserving object-level authz,
/// sibling isolation, pagination `total`, and `status` filtering.
#[tokio::test]
async fn pg_t27j_list_refunds_includes_surcharge_legs_with_object_authz_and_status_filter() {
    let Some(db) = TestDb::setup("pg_t27j_list_refunds").await else {
        return;
    };
    let svc = PaymentService::new(db.pool.clone(), db.base_config(), Metrics::new());
    let grpc = PaymentGrpcServer::new(svc.clone(), common::test_auth());

    let buyer_a = "buyer-t27j-a";
    let buyer_b = "buyer-t27j-b";
    let shop_a = "shop-t27j-a";
    let shop_b = "shop-t27j-b";

    let ord_a = "ord-t27j-a";
    let ord_a_code = "NM-20261213-T27J01";
    let ord_b = "ord-t27j-sibling";
    let ord_b_code = "NM-20261213-T27J02";
    let grp_ab = "grp-t27j-ab";

    // 1. Multi-shop payment P1 covering ord_a (338,000 VND, shop_a) and sibling ord_b (100,000 VND, shop_b).
    let p1 = svc
        .create_payment(CreatePaymentInput {
            order_group_id: grp_ab.to_string(),
            order_id: grp_ab.to_string(),
            user_id: buyer_a.to_string(),
            amount_vnd: 438_000,
            method: PaymentMethod::VietQr,
            shop_allocations: vec![
                ShopAllocationInput {
                    order_id: Some(ord_a.to_string()),
                    order_code: Some(ord_a_code.to_string()),
                    shop_id: shop_a.to_string(),
                    subtotal_vnd: 318_000,
                    commission_vnd: 15_900,
                    shipping_fee_vnd: 20_000,
                    platform_discount_vnd: 0,
                    sales_channel: "MARKETPLACE".to_string(),
                    storefront_shop_id: String::new(),
                },
                ShopAllocationInput {
                    order_id: Some(ord_b.to_string()),
                    order_code: Some(ord_b_code.to_string()),
                    shop_id: shop_b.to_string(),
                    subtotal_vnd: 90_000,
                    commission_vnd: 4_500,
                    shipping_fee_vnd: 10_000,
                    platform_discount_vnd: 0,
                    sales_channel: "MARKETPLACE".to_string(),
                    storefront_shop_id: String::new(),
                },
            ],
            expires_at: None,
            idempotency_key: Some("checkout:grp-t27j-ab".to_string()),
            supersede_previous: false,
            sales_channel: "MARKETPLACE".to_string(),
            storefront_shop_id: String::new(),
            trace_id: "tr-t27j-p1".to_string(),
        })
        .await
        .unwrap();
    confirm_vietqr(&svc, p1.payment.id, grp_ab, 438_000).await;

    // 2. Two address-surcharge payments on ord_a sharing ord_a's exact `order_code` (as order-service sends).
    let sur_1 = "address-surcharge:ch-t27j-1";
    let sur_2 = "address-surcharge:ch-t27j-2";
    let mut sur_ids = Vec::new();
    for (sur_ref, amt) in [(sur_1, 8_000_i64), (sur_2, 5_000_i64)] {
        let p_sur = svc
            .create_payment(CreatePaymentInput {
                order_group_id: sur_ref.to_string(),
                order_id: sur_ref.to_string(),
                user_id: buyer_a.to_string(),
                amount_vnd: amt,
                method: PaymentMethod::VietQr,
                shop_allocations: vec![ShopAllocationInput {
                    order_id: Some(sur_ref.to_string()),
                    order_code: Some(ord_a_code.to_string()),
                    shop_id: shop_a.to_string(),
                    subtotal_vnd: 0,
                    commission_vnd: 0,
                    shipping_fee_vnd: amt,
                    platform_discount_vnd: 0,
                    sales_channel: "MARKETPLACE".to_string(),
                    storefront_shop_id: String::new(),
                }],
                expires_at: None,
                idempotency_key: Some(sur_ref.to_string()),
                supersede_previous: false,
                sales_channel: "MARKETPLACE".to_string(),
                storefront_shop_id: String::new(),
                trace_id: format!("tr-t27j-{sur_ref}"),
            })
            .await
            .unwrap();
        confirm_vietqr(&svc, p_sur.payment.id, sur_ref, amt).await;
        sur_ids.push(p_sur.payment.id);
    }
    let p2_id = sur_ids[0];
    let p3_id = sur_ids[1];

    // 3. Create refunds for ord_a (P1=338k, P2=8k, P3=5k) AND sibling ord_b (100k).
    let r_p1 = svc
        .create_refund(CreateRefundInput {
            payment_id: Some(p1.payment.id),
            order_id: ord_a.to_string(),
            amount_vnd: 338_000,
            reason: "order_cancelled_auto_refund".to_string(),
            idempotency_key: order_cancel_refund_key(ord_a),
            created_by_service: true,
            require_approval_if_large: false,
            requested_by: None,
            trace_id: "tr-t27j-r1".to_string(),
        })
        .await
        .unwrap();
    let r_p2 = svc
        .create_refund(CreateRefundInput {
            payment_id: Some(p2_id),
            order_id: sur_1.to_string(),
            amount_vnd: 8_000,
            reason: "order_cancelled_auto_refund".to_string(),
            idempotency_key: order_cancel_surcharge_refund_key(ord_a, p2_id),
            created_by_service: true,
            require_approval_if_large: false,
            requested_by: None,
            trace_id: "tr-t27j-r2".to_string(),
        })
        .await
        .unwrap();
    let r_p3 = svc
        .create_refund(CreateRefundInput {
            payment_id: Some(p3_id),
            order_id: sur_2.to_string(),
            amount_vnd: 5_000,
            reason: "order_cancelled_auto_refund".to_string(),
            idempotency_key: order_cancel_surcharge_refund_key(ord_a, p3_id),
            created_by_service: true,
            require_approval_if_large: false,
            requested_by: None,
            trace_id: "tr-t27j-r3".to_string(),
        })
        .await
        .unwrap();
    let _r_sib = svc
        .create_refund(CreateRefundInput {
            payment_id: Some(p1.payment.id),
            order_id: ord_b.to_string(),
            amount_vnd: 100_000,
            reason: "order_cancelled_auto_refund".to_string(),
            idempotency_key: order_cancel_refund_key(ord_b),
            created_by_service: true,
            require_approval_if_large: false,
            requested_by: None,
            trace_id: "tr-t27j-rsib".to_string(),
        })
        .await
        .unwrap();

    // 4. Buyer A (owner) sees ALL 3 legs of ord_a (338k + 8k + 5k = 351k), total=3, NEVER sibling ord_b.
    let buyer_a_list = grpc
        .list_refunds(with_user_auth(
            ListRefundsRequest {
                own_shop_direct: false,
                status: 0,
                order_id: ord_a.to_string(),
                order_code: String::new(),
                page: 1,
                page_size: 20,
            },
            buyer_a,
            "buyer",
            None,
        ))
        .await
        .expect("buyer A ListRefunds(ord_a)")
        .into_inner();
    assert_eq!(buyer_a_list.total, 3);
    assert_eq!(buyer_a_list.refunds.len(), 3);
    let buyer_a_sum: i64 = buyer_a_list.refunds.iter().map(|r| r.amount_vnd).sum();
    assert_eq!(buyer_a_sum, 351_000);
    assert!(buyer_a_list
        .refunds
        .iter()
        .all(|r| r.order_code == ord_a_code && r.order_id != ord_b));

    // Pagination check: page_size=2 -> page 1 has 2 items (total=3), page 2 has 1 item (total=3).
    let page1 = svc
        .list_refunds(ListRefundsFilter {
            caller_user_id: Some(buyer_a.to_string()),
            is_admin: false,
            status: None,
            order_id: Some(ord_a.to_string()),
            order_code: None,
            page: 1,
            page_size: 2,
        })
        .await
        .unwrap();
    let page2 = svc
        .list_refunds(ListRefundsFilter {
            caller_user_id: Some(buyer_a.to_string()),
            is_admin: false,
            status: None,
            order_id: Some(ord_a.to_string()),
            order_code: None,
            page: 2,
            page_size: 2,
        })
        .await
        .unwrap();
    assert_eq!(page1.total, 3);
    assert_eq!(page1.refunds.len(), 2);
    assert_eq!(page2.total, 3);
    assert_eq!(page2.refunds.len(), 1);

    // Direct query by `address-surcharge:ch-t27j-1` returns ONLY sur_1 (total=1, NOT sur_2!).
    let sur1_only = svc
        .list_refunds(ListRefundsFilter {
            caller_user_id: Some(buyer_a.to_string()),
            is_admin: false,
            status: None,
            order_id: Some(sur_1.to_string()),
            order_code: None,
            page: 1,
            page_size: 20,
        })
        .await
        .unwrap();
    assert_eq!(sur1_only.total, 1);
    assert_eq!(sur1_only.refunds[0].id, r_p2.refund.id);

    // Sibling ord_b sees ONLY its own 100k refund (NEVER ord_a's surcharges).
    let sib_list = svc
        .list_refunds(ListRefundsFilter {
            caller_user_id: Some(buyer_a.to_string()),
            is_admin: false,
            status: None,
            order_id: Some(ord_b.to_string()),
            order_code: None,
            page: 1,
            page_size: 20,
        })
        .await
        .unwrap();
    assert_eq!(sib_list.total, 1);
    assert_eq!(sib_list.refunds[0].amount_vnd, 100_000);

    // 5. Object-level authz: Buyer B, Seller of another shop, Seller of same shop, and Moderator
    //    (staff without refunds.read) MUST receive PermissionDenied when querying by ord_a OR by sur_1!
    for (uid, role, sid) in [
        (buyer_b, "buyer", None),
        ("seller-other", "seller", Some("shop-other")),
        ("seller-a", "seller", Some(shop_a)),
        ("mod-1", "moderator", None),
    ] {
        for q_oid in [ord_a, sur_1] {
            let err = grpc
                .list_refunds(with_user_auth(
                    ListRefundsRequest {
                        own_shop_direct: false,
                        status: 0,
                        order_id: q_oid.to_string(),
                        order_code: String::new(),
                        page: 1,
                        page_size: 20,
                    },
                    uid,
                    role,
                    sid,
                ))
                .await
                .expect_err("non-owner without refunds.read must be denied");
            assert_eq!(
                err.code(),
                tonic::Code::PermissionDenied,
                "caller ({uid}/{role}) querying {q_oid} expected PermissionDenied, got {err:?}"
            );
        }
    }

    // 6. Buyer A submits bank account for EVERY leg -> buyer sees masked only, admin sees full bank
    //    account on all 3 legs, and admin settles R1 without a manual note!
    for rf_id in [r_p1.refund.id, r_p2.refund.id, r_p3.refund.id] {
        let updated = svc
            .submit_refund_bank_account(SubmitRefundBankAccountInput {
                refund_id: rf_id,
                caller_user_id: buyer_a.to_string(),
                bank_code: "VCB".to_string(),
                bank_account_number: "012345678901".to_string(),
                bank_account_name: "NGUYEN VAN A".to_string(),
            })
            .await
            .unwrap();
        assert_eq!(updated.bank_code.as_deref(), Some("VCB"));
        assert_eq!(updated.bank_account_masked.as_deref(), Some("****8901"));
    }

    let admin_list = grpc
        .list_refunds(with_user_auth(
            ListRefundsRequest {
                own_shop_direct: false,
                status: 0,
                order_id: ord_a.to_string(),
                order_code: String::new(),
                page: 1,
                page_size: 20,
            },
            "admin-1",
            "admin",
            None,
        ))
        .await
        .expect("admin ListRefunds(ord_a)")
        .into_inner();
    assert_eq!(admin_list.total, 3);
    assert!(admin_list
        .refunds
        .iter()
        .all(|r| r.bank_account_number == "012345678901"));

    // 7. Settle ONLY R1 (with empty note -> succeeds because bank account was submitted!),
    //    then verify status filter (`completed` vs `pending`).
    let settled_r1 = svc
        .settle_refund(SettleRefundInput {
            refund_id: r_p1.refund.id,
            provider_refund_id: "FT-T27J-R1".to_string(),
            note: String::new(),
            idempotency_key: format!("settle-t27j-r1-{}", Uuid::new_v4()),
            trace_id: "tr-t27j-settle-r1".to_string(),
        })
        .await
        .unwrap();
    assert_eq!(settled_r1.refund.status, "completed");

    let done_only = svc
        .list_refunds(ListRefundsFilter {
            caller_user_id: Some(buyer_a.to_string()),
            is_admin: false,
            status: Some("completed".to_string()),
            order_id: Some(ord_a.to_string()),
            order_code: None,
            page: 1,
            page_size: 20,
        })
        .await
        .unwrap();
    assert_eq!(done_only.total, 1);
    assert_eq!(done_only.refunds[0].id, r_p1.refund.id);

    let pending_only = svc
        .list_refunds(ListRefundsFilter {
            caller_user_id: Some(buyer_a.to_string()),
            is_admin: false,
            status: Some("pending".to_string()),
            order_id: Some(ord_a.to_string()),
            order_code: None,
            page: 1,
            page_size: 20,
        })
        .await
        .unwrap();
    assert_eq!(pending_only.total, 2);
    let pending_sum: i64 = pending_only.refunds.iter().map(|r| r.amount_vnd).sum();
    assert_eq!(pending_sum, 13_000);

    // Settle surcharge legs R2 & R3 with empty note -> both succeed without manual note!
    for (rf_id, ref_code) in [
        (r_p2.refund.id, "FT-T27J-R2"),
        (r_p3.refund.id, "FT-T27J-R3"),
    ] {
        let s = svc
            .settle_refund(SettleRefundInput {
                refund_id: rf_id,
                provider_refund_id: ref_code.to_string(),
                note: String::new(),
                idempotency_key: format!("settle-t27j-{rf_id}"),
                trace_id: format!("tr-t27j-settle-{rf_id}"),
            })
            .await
            .unwrap();
        assert_eq!(s.refund.status, "completed");
    }
    assert!(svc.get_ledger_summary(None).await.unwrap().is_balanced);

    db.cleanup().await;
}
