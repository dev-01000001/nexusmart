-- name: InsertProcessedEvent :execrows
INSERT INTO processed_events (event_id, subject)
VALUES ($1, $2)
ON CONFLICT (event_id) DO NOTHING;

-- name: IsEventProcessed :one
SELECT EXISTS(SELECT 1 FROM processed_events WHERE event_id = $1);

-- name: DeleteProcessedEvent :exec
DELETE FROM processed_events WHERE event_id = $1;

-- name: HasNotificationForEvent :one
SELECT EXISTS(SELECT 1 FROM notifications WHERE event_id = $1 AND user_id = $2);

-- name: InsertDeadLetterEvent :exec
INSERT INTO dead_letter_events (id, event_id, subject, payload, error_message, attempts)
VALUES ($1, $2, $3, $4, $5, $6);

-- name: InsertNotification :one
INSERT INTO notifications (id, user_id, category, title, body, link, event_id, dedup_key, is_read, created_at)
VALUES ($1, $2, $3, $4, $5, $6, $7, $8, FALSE, $9)
ON CONFLICT (dedup_key) WHERE dedup_key <> '' DO NOTHING
RETURNING id, user_id, category, title, body, link, event_id, is_read, created_at, dedup_key, seq;

-- name: ListNotifications :many
SELECT id, user_id, category, title, body, link, event_id, is_read, created_at, dedup_key, seq
FROM notifications
WHERE user_id = $1
  AND ($2::text = '' OR category = $2)
  AND (NOT $3::boolean OR is_read = FALSE)
ORDER BY created_at DESC, seq DESC
LIMIT $4 OFFSET $5;

-- name: CountNotifications :one
SELECT COUNT(*)
FROM notifications
WHERE user_id = $1
  AND ($2::text = '' OR category = $2)
  AND (NOT $3::boolean OR is_read = FALSE);

-- name: CountUnreadNotifications :one
SELECT COUNT(*)
FROM notifications
WHERE user_id = $1 AND is_read = FALSE;

-- name: MarkAllNotificationsRead :execrows
UPDATE notifications
SET is_read = TRUE
WHERE user_id = $1 AND is_read = FALSE;

-- name: MarkSelectedNotificationsRead :execrows
UPDATE notifications
SET is_read = TRUE
WHERE user_id = $1
  AND id = ANY($2::uuid[])
  AND is_read = FALSE;

-- name: GetPreferences :one
SELECT user_id, order_in_app, order_email, order_push,
       promotion_in_app, promotion_email, promotion_push,
       system_in_app, system_email, system_push, updated_at
FROM notification_preferences
WHERE user_id = $1;

-- name: UpsertPreferences :one
INSERT INTO notification_preferences (
    user_id,
    order_in_app, order_email, order_push,
    promotion_in_app, promotion_email, promotion_push,
    system_in_app, system_email, system_push,
    updated_at
) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, NOW())
ON CONFLICT (user_id) DO UPDATE SET
    order_in_app = EXCLUDED.order_in_app,
    order_email = EXCLUDED.order_email,
    order_push = EXCLUDED.order_push,
    promotion_in_app = EXCLUDED.promotion_in_app,
    promotion_email = EXCLUDED.promotion_email,
    promotion_push = EXCLUDED.promotion_push,
    system_in_app = EXCLUDED.system_in_app,
    system_email = EXCLUDED.system_email,
    system_push = EXCLUDED.system_push,
    updated_at = NOW()
RETURNING user_id, order_in_app, order_email, order_push,
          promotion_in_app, promotion_email, promotion_push,
          system_in_app, system_email, system_push, updated_at;

-- name: UpsertUserContact :exec
INSERT INTO user_contacts (user_id, email, full_name, updated_at)
VALUES ($1, $2, $3, NOW())
ON CONFLICT (user_id) DO UPDATE SET
    email = EXCLUDED.email,
    full_name = CASE WHEN EXCLUDED.full_name <> '' THEN EXCLUDED.full_name ELSE user_contacts.full_name END,
    updated_at = NOW();

-- name: GetUserContact :one
SELECT user_id, email, full_name, updated_at
FROM user_contacts
WHERE user_id = $1;

-- name: UpsertOrderParticipant :exec
INSERT INTO order_participants (order_id, buyer_id, shop_id, order_code, checkout_group_id, storefront_shop_id, updated_at)
VALUES ($1, $2, $3, $4, $5, $6, NOW())
ON CONFLICT (order_id) DO UPDATE SET
    buyer_id = CASE WHEN EXCLUDED.buyer_id <> '' THEN EXCLUDED.buyer_id ELSE order_participants.buyer_id END,
    shop_id = CASE WHEN EXCLUDED.shop_id <> '' THEN EXCLUDED.shop_id ELSE order_participants.shop_id END,
    order_code = CASE WHEN EXCLUDED.order_code <> '' THEN EXCLUDED.order_code ELSE order_participants.order_code END,
    checkout_group_id = CASE WHEN EXCLUDED.checkout_group_id <> '' THEN EXCLUDED.checkout_group_id ELSE order_participants.checkout_group_id END,
    storefront_shop_id = CASE WHEN EXCLUDED.storefront_shop_id <> '' THEN EXCLUDED.storefront_shop_id ELSE order_participants.storefront_shop_id END,
    updated_at = NOW();

-- name: GetOrderParticipant :one
SELECT order_id, buyer_id, shop_id, order_code, checkout_group_id, storefront_shop_id, updated_at
FROM order_participants
WHERE order_id = $1;

-- name: ListOrderParticipantsByCheckoutGroup :many
SELECT order_id, buyer_id, shop_id, order_code, checkout_group_id, storefront_shop_id, updated_at
FROM order_participants
WHERE checkout_group_id = $1
ORDER BY order_id ASC;

-- name: UpsertShopOwner :exec
INSERT INTO shop_owners (shop_id, owner_user_id, shop_name, updated_at)
VALUES ($1, $2, $3, NOW())
ON CONFLICT (shop_id) DO UPDATE SET
    owner_user_id = CASE WHEN EXCLUDED.owner_user_id <> '' THEN EXCLUDED.owner_user_id ELSE shop_owners.owner_user_id END,
    shop_name = CASE WHEN EXCLUDED.shop_name <> '' THEN EXCLUDED.shop_name ELSE shop_owners.shop_name END,
    updated_at = NOW();

-- name: GetShopOwner :one
SELECT shop_id, owner_user_id, shop_name, updated_at
FROM shop_owners
WHERE shop_id = $1;

-- name: InsertEmailDedup :execrows
INSERT INTO notification_email_dedups (dedup_key, event_id)
VALUES ($1, $2)
ON CONFLICT (dedup_key) DO NOTHING;

-- name: GetEmailDedupEventID :one
SELECT event_id
FROM notification_email_dedups
WHERE dedup_key = $1;

-- name: CountPushSubscriptionsByUser :one
SELECT COUNT(*)
FROM push_subscriptions
WHERE user_id = $1;

-- name: GetPushSubscriptionByEndpoint :one
SELECT id, user_id, endpoint, p256dh, auth, user_agent, created_at, updated_at
FROM push_subscriptions
WHERE endpoint = $1;

-- name: UpsertPushSubscription :one
INSERT INTO push_subscriptions (id, user_id, endpoint, p256dh, auth, user_agent, created_at, updated_at)
VALUES ($1, $2, $3, $4, $5, $6, NOW(), NOW())
ON CONFLICT (endpoint) DO UPDATE SET
    user_id = EXCLUDED.user_id,
    p256dh = EXCLUDED.p256dh,
    auth = EXCLUDED.auth,
    user_agent = EXCLUDED.user_agent,
    updated_at = NOW()
RETURNING id, user_id, endpoint, p256dh, auth, user_agent, created_at, updated_at;

-- name: ListPushSubscriptionsByUser :many
SELECT id, user_id, endpoint, p256dh, auth, user_agent, created_at, updated_at
FROM push_subscriptions
WHERE user_id = $1
ORDER BY updated_at DESC, id ASC;

-- name: DeletePushSubscriptionByUserAndEndpoint :execrows
DELETE FROM push_subscriptions
WHERE user_id = $1 AND endpoint = $2;

-- name: DeletePushSubscriptionByEndpoint :execrows
DELETE FROM push_subscriptions
WHERE endpoint = $1;
