-- T26 (L-30 / REF-02): Persist exact buyer-borne return shipping fee withheld from
-- the buyer's refund target when a return enters REFUNDING so partial returns where
-- return_fee_vnd > gross_partial_refund (net refund_amount_vnd = 0) retain the exact
-- withheld amount for Payment.RecordReturnShippingFee (immediate + watchdog retry)
-- and ComputeEffectiveReturnRefunded.
ALTER TABLE return_requests
    ADD COLUMN IF NOT EXISTS buyer_fee_withheld_vnd BIGINT
        CHECK (buyer_fee_withheld_vnd IS NULL OR buyer_fee_withheld_vnd >= 0);
