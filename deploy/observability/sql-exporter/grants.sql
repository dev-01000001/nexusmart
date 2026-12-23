-- The read-only login of the metrics exporter. up.sh pipes this file into psql as superuser on every deploy, after a line that sets :password.
-- Grant only the columns that sql_exporter.yml reads, never a whole table: they hold addresses, phone numbers and password hashes.
-- There is no ON_ERROR_STOP: a table or column that no longer exists prints an error and loses its metrics, and the rest goes on.
-- psql exits when \connect fails. So a database that does not exist is replaced by "postgres", where its grants print errors and change nothing.
\set VERBOSITY terse
\set find 'SELECT coalesce(max(datname), ''postgres'') AS db FROM pg_database WHERE datname ='
SET client_min_messages = 'warning';
-- The password must not get into the server log, not even when its statement fails.
SET log_statement = 'none';
SET log_min_error_statement = 'panic';
SELECT 'CREATE ROLE nexusmart_metrics' WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'nexusmart_metrics') \gexec
ALTER ROLE nexusmart_metrics LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS CONNECTION LIMIT 15 PASSWORD :'password';
ALTER ROLE nexusmart_metrics SET default_transaction_read_only = on;
ALTER ROLE nexusmart_metrics SET statement_timeout = '5s';
GRANT pg_read_all_stats TO nexusmart_metrics;

:find 'user_db' \gset
\connect :db
GRANT SELECT (id, name, slug, status) ON shops TO nexusmart_metrics;
GRANT SELECT (shop_id, subdomain) ON sites TO nexusmart_metrics;
GRANT SELECT (created_at) ON users TO nexusmart_metrics;
GRANT SELECT (published_at, created_at) ON outbox_events TO nexusmart_metrics;

:find 'order_db' \gset
\connect :db
GRANT SELECT (shop_id, status, total_payable_vnd, tracking_code, confirmed_at, created_at, updated_at) ON orders TO nexusmart_metrics;
GRANT SELECT (shop_id, status, created_at) ON return_requests TO nexusmart_metrics;
GRANT SELECT (published_at, created_at) ON outbox_events TO nexusmart_metrics;
GRANT SELECT (created_at) ON dead_letter_events TO nexusmart_metrics;

:find 'product_db' \gset
\connect :db
GRANT SELECT (id, shop_id, status, deleted_at) ON products TO nexusmart_metrics;
GRANT SELECT (product_id, status, stock, reserved_stock, flash_sale_reserved_stock) ON skus TO nexusmart_metrics;
GRANT SELECT (published_at, created_at) ON outbox_events TO nexusmart_metrics;
GRANT SELECT (created_at) ON dead_letter_events TO nexusmart_metrics;

:find 'payment_db' \gset
\connect :db
GRANT SELECT (method, status, amount_vnd, sales_channel, created_at) ON payments TO nexusmart_metrics;
GRANT SELECT (status, created_at) ON outbox_events TO nexusmart_metrics;
GRANT SELECT (created_at) ON dead_letter_events TO nexusmart_metrics;

:find 'shipping_db' \gset
\connect :db
GRANT SELECT (status) ON shipments TO nexusmart_metrics;
GRANT SELECT (published_at, created_at) ON outbox_events TO nexusmart_metrics;
GRANT SELECT (created_at) ON dead_letter_events TO nexusmart_metrics;

:find 'promotion_db' \gset
\connect :db
GRANT SELECT (published_at, created_at) ON outbox_events TO nexusmart_metrics;
GRANT SELECT (created_at) ON dead_letter_events TO nexusmart_metrics;

:find 'notification_db' \gset
\connect :db
GRANT SELECT (created_at) ON dead_letter_events TO nexusmart_metrics;

:find 'chat_db' \gset
\connect :db
GRANT SELECT (id, shop_id, last_message_at) ON chat_conversations TO nexusmart_metrics;
GRANT SELECT (conversation_id, created_at) ON chat_messages TO nexusmart_metrics;
GRANT SELECT (published_at, created_at) ON outbox_events TO nexusmart_metrics;

:find 'assistant_db' \gset
\connect :db
GRANT SELECT (shop_id, endpoint, input_tokens, output_tokens, cache_creation_input_tokens, cache_read_input_tokens, cost_vnd, cache_hit, blocked_reason, created_at)
  ON assistant_usage_logs TO nexusmart_metrics;
GRANT SELECT (shop_id, daily_cost_limit_vnd) ON assistant_shop_profiles TO nexusmart_metrics;
GRANT SELECT (shop_id, status) ON assistant_handoff_tickets TO nexusmart_metrics;
GRANT SELECT (published_at, created_at) ON outbox_events TO nexusmart_metrics;
