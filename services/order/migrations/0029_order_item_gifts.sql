-- "Mua X tặng Y": a free unit is its own order_items row that names the program giving it.
-- unit_price_vnd keeps the list price; effective_unit_price_vnd and line_total_vnd are 0.
ALTER TABLE order_items
    ADD COLUMN IF NOT EXISTS gift_program_id TEXT NOT NULL DEFAULT '';
