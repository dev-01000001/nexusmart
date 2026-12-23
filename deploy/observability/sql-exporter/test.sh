#!/usr/bin/env bash
# Runs sql_exporter.yml and grants.sql for real: Postgres with the migrations of this repository, the exporter, and Prometheus with its k3s job.
# Checks every metric with its labels and value, and what the login must not do. Needs docker and python3 with PyYAML; uses only throwaway containers.
set -euo pipefail
H="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"; R="$(cd "$H/../../.." && pwd)"
N="nmtest-sqlexp-$$"; T=$(mktemp -d)
trap 'docker rm -fv $N-pg $N-exporter $N-prom >/dev/null 2>&1 || true; docker network rm $N >/dev/null 2>&1 || true; rm -rf "$T"' EXIT
EXPORTER=$(sed -n 's/^ *image: \(burningalchemist.*\)/\1/p' "$R/deploy/k3s/monitoring.yaml")
PROM=$(sed -n 's/^ *image: \(prom\/prometheus:.*\)/\1/p' "$R/deploy/k3s/monitoring.yaml")

docker network create "$N" >/dev/null
docker run -d --name "$N-pg" --network "$N" --network-alias postgres.nexusmart-production --tmpfs /var/lib/postgresql/data \
  -e POSTGRES_USER=super -e POSTGRES_PASSWORD=super -e POSTGRES_DB=postgres postgres:16-alpine postgres -c fsync=off >/dev/null
psql() { docker exec -i -e PGOPTIONS="${PGOPTIONS:-}" "$N-pg" psql -U super -d postgres -Xq "$@"; }
login() { docker exec -e PGPASSWORD=test-password "$N-pg" psql -h 127.0.0.1 -U nexusmart_metrics -d "$1" -XAtc "$2" 2>&1; }
# The image first starts a temporary server without TCP.
timeout 60 sh -c "until docker exec $N-pg pg_isready -q -h 127.0.0.1; do sleep 1; done"

for s in user order product payment shipping promotion notification chat assistant; do
  d="$R/services/$s/migrations"; [ -d "$d" ] || d="$R/services/$s/internal/store/migrations"
  { printf 'CREATE DATABASE %s_db;\n\\connect %s_db\n' $s $s; awk 1 "$d"/*.sql; } | PGOPTIONS="-c client_min_messages=error" psql -v ON_ERROR_STOP=1 >/dev/null
done

# Shop A is over its AI quota and has a site; shop B has neither usage nor a site. "Yesterday" is 23:59 in Vietnam. Foreign keys are off.
PGOPTIONS="-c session_replication_role=replica" psql -v ON_ERROR_STOP=1 <<'SQL'
\set A '''11111111-1111-1111-1111-111111111111'''
\set B '''22222222-2222-2222-2222-222222222222'''
\set yesterday 'date_trunc(''day'', now(), ''Asia/Ho_Chi_Minh'') - interval ''1 minute'''
\connect user_db
INSERT INTO shops (id, owner_user_id, name, slug, status) VALUES (:A, :A, 'Shop A', 'shop-a', 'ACTIVE'), (:B, :B, 'Shop B', 'shop-b', 'PENDING');
INSERT INTO sites (id, shop_id, subdomain, status, draft_config) VALUES (:A, :A, 'site-a', 'PUBLISHED', '{}');
INSERT INTO users (id, full_name, email, password_hash, created_at) VALUES (:A, 'x', 'a@example.com', 'x', now()), (:B, 'x', 'b@example.com', 'x', :yesterday);
\connect order_db
INSERT INTO orders (id, order_code, checkout_group_id, buyer_id, shop_id, status, payment_method, total_payable_vnd, tracking_code, shipping_address_json, created_at, confirmed_at) VALUES
  ('1', '1', 'g', 'u', :A, 'CONFIRMED', 'COD', 100000, '', '{}', now(), now() - interval '2 hours'),
  ('2', '2', 'g', 'u', :A, 'CANCELLED', 'COD', 999, '', '{}', now(), NULL),
  ('3', '3', 'g', 'u', :A, 'COMPLETED', 'COD', 500, 'T', '{}', :yesterday, NULL),
  ('4', '4', 'g', 'u', :A, 'PREPARING', 'COD', 7, 'T', '{}', now() - interval '9 days', now() - interval '9 days'),
  ('5', '5', 'g', 'u', :B, 'RETURN_REQUESTED', 'COD', 7, 'T', '{}', now() - interval '9 days', now() - interval '9 days');
INSERT INTO return_requests (id, order_id, buyer_id, shop_id, reason, status, created_at) VALUES ('1', '5', 'u', :B, 'x', 'PENDING', now() - interval '5 hours');
INSERT INTO dead_letter_events (id, subject, payload, error_message) VALUES ('1', 's', '', 'e');
\connect product_db
INSERT INTO products (id, shop_id, category_id, name, status, deleted_at) VALUES ('1', :A, 'c', 'x', 'APPROVED', NULL), ('2', :A, 'c', 'x', 'APPROVED', now()), ('3', :B, 'c', 'x', 'PENDING', NULL);
INSERT INTO skus (id, product_id, sku_code, price_vnd, stock, reserved_stock, status) VALUES
  ('1', '1', '1', 1, 5, 5, 'ACTIVE'), ('2', '1', '2', 1, 5, 0, 'ACTIVE'), ('3', '1', '3', 1, 0, 0, 'INACTIVE'), ('4', '2', '4', 1, 0, 0, 'ACTIVE'), ('5', '3', '5', 1, 0, 0, 'ACTIVE');
\connect payment_db
INSERT INTO payments (order_group_id, order_id, user_id, method, provider, amount_vnd, status, provider_order_code, created_at) VALUES
  ('1', '1', 'u', 'VIETQR', 'x', 100000, 'succeeded', '1', now()), ('2', '2', 'u', 'COD', 'x', 5, 'pending', '2', :yesterday);
INSERT INTO outbox_events (event_type, aggregate_id, payload, status, created_at) VALUES ('x', 'a', '{}', 'pending', now() - interval '10 minutes'), ('x', 'a', '{}', 'sent', now() - interval '1 day');
\connect shipping_db
INSERT INTO shipments (id, order_id, shop_id, carrier_code, service_code, tracking_code, status) VALUES (:A, '4', :A, 'c', 's', 'T', 'delivering');
\connect chat_db
INSERT INTO chat_conversations (id, buyer_id, shop_id, last_message_at) VALUES (:A, 'u', :A, now());
INSERT INTO chat_messages (id, conversation_id, sender_id, sender_role, kind, created_at) VALUES (:A, :A, 'u', 'buyer', 'text', :yesterday), (:B, :A, 'u', 'seller', 'text', now());
\connect assistant_db
INSERT INTO assistant_usage_logs (id, shop_id, endpoint, input_tokens, output_tokens, cache_creation_input_tokens, cache_read_input_tokens, cost_vnd, cache_hit, blocked_reason, created_at) VALUES
  ('1', :A, 'chat', 100, 10, 1, 2, 40000, false, '', now()), ('2', :A, 'seller_report', 200, 20, 0, 0, 15000, false, 'llm_error', now()),
  ('3', :A, 'chat', 9, 9, 9, 9, 9999, false, '', :yesterday), ('4', :A, 'chat', 0, 0, 0, 0, 0, true, '', now()),
  ('5', :A, 'chat', 0, 0, 0, 0, 0, false, 'abuse_locked', now()), ('6', '', 'chat', 5, 5, 5, 5, 777, false, '', now());
INSERT INTO assistant_shop_profiles (shop_id, daily_cost_limit_vnd) VALUES (:A, 0), (:B, 20000);
INSERT INTO assistant_handoff_tickets (id, user_id, shop_id, status) VALUES ('1', 'u', :A, 'connected'), ('2', 'u', :A, 'in_progress'), ('3', 'u', :A, 'resolved'), ('4', 'u', :B, 'resolved');
SQL

grants() { { echo "\\set password 'test-password'"; cat "$H/grants.sql"; } | psql 2>&1; }
# A missing database must not stop the grants of the databases after it.
psql -c "ALTER DATABASE user_db RENAME TO gone"; grants >/dev/null || true
[ "$(login assistant_db 'SELECT count(shop_id) FROM assistant_shop_profiles')" = 2 ] || { echo "FAIL a missing database stops grants.sql"; exit 1; }
psql -c "ALTER DATABASE gone RENAME TO user_db"
# Twice, as in two deploys. Neither run may print anything.
for i in 1 2; do out=$(grants); [ -z "$out" ] || { echo "FAIL grants.sql, run $i: $out"; exit 1; }; done
if docker logs "$N-pg" 2>&1 | grep -q test-password; then echo "FAIL the password is in the server log"; exit 1; fi

refused() { local out; out=$(login "$1" "$2" || true); [[ "$out" == *"$3"* ]] || { echo "FAIL $1: $2: got: $out"; exit 1; }; }
refused order_db "SELECT shipping_address_json FROM orders" "permission denied"
refused user_db "SELECT password_hash FROM users" "permission denied"
refused user_db "UPDATE shops SET status = 'X'" "read-only transaction"
refused user_db "BEGIN READ WRITE; UPDATE shops SET status = 'X'" "permission denied"
refused user_db "BEGIN READ WRITE; CREATE TABLE t (i int)" "permission denied"
refused user_db "SELECT pg_sleep(9)" "statement timeout"

docker run -d --name "$N-exporter" --network "$N" --network-alias sql-exporter --user 65534 --read-only --cap-drop ALL -e PGPASSWORD=test-password \
  -v "$H/sql_exporter.yml:/etc/sql-exporter/sql_exporter.yml:ro" "$EXPORTER" -config.file=/etc/sql-exporter/sql_exporter.yml >/dev/null
python3 -I -c '
import sys, yaml
job = next(j for j in yaml.safe_load(open(sys.argv[1]))["scrape_configs"] if j["job_name"] == "sql-exporter")
job.update(scrape_interval="2s", scrape_timeout="2s")
yaml.safe_dump({"scrape_configs": [job]}, sys.stdout)' "$R/deploy/k3s/prometheus.yml" > "$T/prometheus.yml"
chmod 755 "$T"; chmod 644 "$T/prometheus.yml"
docker run -d --name "$N-prom" --network "$N" -v "$T/prometheus.yml:/etc/prometheus/prometheus.yml:ro" "$PROM" >/dev/null
query() { docker exec "$N-prom" promtool query instant http://localhost:9090 "$1" 2>/dev/null; }
for i in $(seq 30); do [[ "$(query 'count(nexusmart_shop_info)')" == *"=> 2 "* ]] && break; sleep 1; done

# Ages in minutes. Of the Postgres statistics, which change all the time, only the labels of one database.
query '{job="sql-exporter", __name__=~"nexusmart_.+|scrape_errors_total|up"}' | sed -E 's/ @\[.*//; s/instance="[^"]*", job="sql-exporter"(, )?//; s/, \}/}/; s/\{\}//' \
  | awk -F' => ' '$1 ~ /^nexusmart_pg_(up|max_connections)$/ {print; next} $1 ~ /^nexusmart_pg_/ {if ($1 ~ /db="postgres"/) print $1; next} $1 ~ /_seconds/ {$2 = int($2 / 60) " min"} {print $1 " => " $2}' \
  | sed -E 's/11111111-[0-9-]+/A/; s/22222222-[0-9-]+/B/' | LC_ALL=C sort > "$T/got"
LC_ALL=C sort > "$T/want" <<'WANT'
nexusmart_dead_letter_events{db="notification_db"} => 0
nexusmart_dead_letter_events{db="order_db"} => 1
nexusmart_dead_letter_events{db="payment_db"} => 0
nexusmart_dead_letter_events{db="product_db"} => 0
nexusmart_dead_letter_events{db="promotion_db"} => 0
nexusmart_dead_letter_events{db="shipping_db"} => 0
nexusmart_outbox_oldest_pending_seconds{db="assistant_db"} => 0 min
nexusmart_outbox_oldest_pending_seconds{db="chat_db"} => 0 min
nexusmart_outbox_oldest_pending_seconds{db="order_db"} => 0 min
nexusmart_outbox_oldest_pending_seconds{db="payment_db"} => 10 min
nexusmart_outbox_oldest_pending_seconds{db="product_db"} => 0 min
nexusmart_outbox_oldest_pending_seconds{db="promotion_db"} => 0 min
nexusmart_outbox_oldest_pending_seconds{db="shipping_db"} => 0 min
nexusmart_outbox_oldest_pending_seconds{db="user_db"} => 0 min
nexusmart_outbox_pending{db="assistant_db"} => 0
nexusmart_outbox_pending{db="chat_db"} => 0
nexusmart_outbox_pending{db="order_db"} => 0
nexusmart_outbox_pending{db="payment_db"} => 1
nexusmart_outbox_pending{db="product_db"} => 0
nexusmart_outbox_pending{db="promotion_db"} => 0
nexusmart_outbox_pending{db="shipping_db"} => 0
nexusmart_outbox_pending{db="user_db"} => 0
nexusmart_payments_amount_vnd_today{method="VIETQR", status="succeeded"} => 100000
nexusmart_payments_today{method="VIETQR", status="succeeded"} => 1
nexusmart_pg_blocks_total{db="postgres", source="cache"}
nexusmart_pg_blocks_total{db="postgres", source="disk"}
nexusmart_pg_connections{db="postgres", state="active"}
nexusmart_pg_database_size_bytes{db="postgres"}
nexusmart_pg_deadlocks_total{db="postgres"}
nexusmart_pg_lock_waiting{db="postgres"}
nexusmart_pg_longest_transaction_seconds{db="postgres"}
nexusmart_pg_max_connections => 100
nexusmart_pg_up => 1
nexusmart_pg_xact_total{db="postgres", result="commit"}
nexusmart_pg_xact_total{db="postgres", result="rollback"}
nexusmart_shipments{status="delivering"} => 1
nexusmart_shop_ai_cost_limit_vnd{shop_id="A"} => 50000
nexusmart_shop_ai_cost_limit_vnd{shop_id="B"} => 20000
nexusmart_shop_ai_cost_vnd_today{shop_id="A"} => 55000
nexusmart_shop_ai_cost_vnd_today{shop_id="B"} => 0
nexusmart_shop_ai_handoffs_open{shop_id="A"} => 2
nexusmart_shop_ai_handoffs_open{shop_id="B"} => 0
nexusmart_shop_ai_requests_today{endpoint="chat", outcome="blocked", shop_id="A"} => 1
nexusmart_shop_ai_requests_today{endpoint="chat", outcome="cache_hit", shop_id="A"} => 1
nexusmart_shop_ai_requests_today{endpoint="chat", outcome="ok", shop_id="A"} => 1
nexusmart_shop_ai_requests_today{endpoint="seller_report", outcome="error", shop_id="A"} => 1
nexusmart_shop_ai_tokens_today{direction="cache_creation", shop_id="A"} => 1
nexusmart_shop_ai_tokens_today{direction="cache_creation", shop_id="B"} => 0
nexusmart_shop_ai_tokens_today{direction="cache_read", shop_id="A"} => 2
nexusmart_shop_ai_tokens_today{direction="cache_read", shop_id="B"} => 0
nexusmart_shop_ai_tokens_today{direction="input", shop_id="A"} => 300
nexusmart_shop_ai_tokens_today{direction="input", shop_id="B"} => 0
nexusmart_shop_ai_tokens_today{direction="output", shop_id="A"} => 30
nexusmart_shop_ai_tokens_today{direction="output", shop_id="B"} => 0
nexusmart_shop_chat_messages_today{shop_id="A"} => 1
nexusmart_shop_info{shop="Shop A", shop_id="A", slug="site-a", status="ACTIVE"} => 1
nexusmart_shop_info{shop="Shop B", shop_id="B", slug="shop-b", status="PENDING"} => 1
nexusmart_shop_order_oldest_wait_seconds{shop_id="A"} => 120 min
nexusmart_shop_order_oldest_wait_seconds{shop_id="B"} => 300 min
nexusmart_shop_orders_open{shop_id="A", status="CONFIRMED"} => 1
nexusmart_shop_orders_open{shop_id="A", status="PREPARING"} => 1
nexusmart_shop_orders_open{shop_id="B", status="RETURN_REQUESTED"} => 1
nexusmart_shop_orders_today{shop_id="A", status="CANCELLED"} => 1
nexusmart_shop_orders_today{shop_id="A", status="CONFIRMED"} => 1
nexusmart_shop_products{shop_id="A", status="APPROVED"} => 1
nexusmart_shop_products{shop_id="B", status="PENDING"} => 1
nexusmart_shop_revenue_vnd_today{shop_id="A"} => 100000
nexusmart_shop_skus_out_of_stock{shop_id="A"} => 1
nexusmart_users => 2
nexusmart_users_new_today => 1
up => 1
WANT
diff "$T/want" "$T/got" && echo "ok: $(wc -l < "$T/want") series"
