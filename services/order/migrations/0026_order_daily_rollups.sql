-- UC-A06: Pre-aggregated daily order rollups in Vietnam time (Asia/Ho_Chi_Minh) for long-range platform reports (> 90 days, up to 1825 days).

CREATE TABLE IF NOT EXISTS order_daily_rollups (
    report_date DATE NOT NULL,
    shop_id TEXT NOT NULL,
    sales_channel TEXT NOT NULL DEFAULT 'MARKETPLACE',
    order_count BIGINT NOT NULL DEFAULT 0 CHECK (order_count >= 0),
    pending_count BIGINT NOT NULL DEFAULT 0 CHECK (pending_count >= 0),
    confirmed_count BIGINT NOT NULL DEFAULT 0 CHECK (confirmed_count >= 0),
    preparing_count BIGINT NOT NULL DEFAULT 0 CHECK (preparing_count >= 0),
    shipping_count BIGINT NOT NULL DEFAULT 0 CHECK (shipping_count >= 0),
    delivered_count BIGINT NOT NULL DEFAULT 0 CHECK (delivered_count >= 0),
    completed_status_count BIGINT NOT NULL DEFAULT 0 CHECK (completed_status_count >= 0),
    cancelled_count BIGINT NOT NULL DEFAULT 0 CHECK (cancelled_count >= 0),
    return_requested_count BIGINT NOT NULL DEFAULT 0 CHECK (return_requested_count >= 0),
    returned_count BIGINT NOT NULL DEFAULT 0 CHECK (returned_count >= 0),
    gmv_vnd BIGINT NOT NULL DEFAULT 0 CHECK (gmv_vnd >= 0),
    completed_count BIGINT NOT NULL DEFAULT 0 CHECK (completed_count >= 0),
    net_revenue_vnd BIGINT NOT NULL DEFAULT 0,
    commission_vnd BIGINT NOT NULL DEFAULT 0 CHECK (commission_vnd >= 0),
    payment_fee_vnd BIGINT NOT NULL DEFAULT 0 CHECK (payment_fee_vnd >= 0),
    platform_subsidy_vnd BIGINT NOT NULL DEFAULT 0 CHECK (platform_subsidy_vnd >= 0),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (report_date, shop_id, sales_channel)
);

CREATE INDEX IF NOT EXISTS idx_order_daily_rollups_shop_date
    ON order_daily_rollups (shop_id, report_date ASC);

-- Tracks which VN calendar dates have been rolled up (including 0-order days).
-- finalized = TRUE once rolled up after the Vietnam day has ended (< todayVN);
-- finalized = FALSE for todayVN so the periodic job always refreshes today.
CREATE TABLE IF NOT EXISTS order_daily_rollup_days (
    report_date DATE PRIMARY KEY,
    finalized BOOLEAN NOT NULL DEFAULT FALSE,
    refreshed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
