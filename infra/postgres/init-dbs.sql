-- NexusMart Core Backend: per-service isolated PostgreSQL databases
-- No service may query another service's database directly.
-- Idempotent psql script: safe both on fresh initdb and when re-run against an existing volume.

SELECT 'CREATE DATABASE user_db' WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = 'user_db')\gexec
SELECT 'CREATE DATABASE product_db' WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = 'product_db')\gexec
SELECT 'CREATE DATABASE promotion_db' WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = 'promotion_db')\gexec
SELECT 'CREATE DATABASE order_db' WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = 'order_db')\gexec
SELECT 'CREATE DATABASE payment_db' WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = 'payment_db')\gexec
SELECT 'CREATE DATABASE shipping_db' WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = 'shipping_db')\gexec
SELECT 'CREATE DATABASE notification_db' WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = 'notification_db')\gexec
SELECT 'CREATE DATABASE chat_db' WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = 'chat_db')\gexec
SELECT 'CREATE DATABASE assistant_db' WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = 'assistant_db')\gexec
SELECT 'CREATE DATABASE aiops_db' WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = 'aiops_db')\gexec
