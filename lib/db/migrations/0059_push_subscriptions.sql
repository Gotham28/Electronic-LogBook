-- 0059: Add push_subscriptions for free web push (VAPID).
-- Purpose: Web push subscriptions, one row per device. Pushes carry ids and counts only; this table
--   holds no clinical data.
-- Deploy order: Apply this migration BEFORE the API that contains R11 deploys. Old API code never reads the table.
-- Compatibility: Additive new table, no change to existing tables and no backfill.
--   ON DELETE CASCADE means hard-deleting a user removes their subscriptions. Nothing else references the table.
-- When to invoke rollback: Only if 0059 fails to apply, or the R11 API is reverted and the table must go.
--   Dropping it loses only device subscriptions (users re-subscribe). No clinical or personal record is lost.
-- Rollback order:
--   0. Revert or redeploy the API without R11 first.
--   1. DROP TABLE IF EXISTS push_subscriptions;   (its indexes drop with it)
--   2. DELETE FROM elogbook_migrations WHERE name = '0059_push_subscriptions.sql';

CREATE TABLE IF NOT EXISTS push_subscriptions (
  id serial PRIMARY KEY,
  user_id integer NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  endpoint text NOT NULL,
  p256dh text NOT NULL,
  auth text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_queue_push_at timestamptz
);

CREATE UNIQUE INDEX IF NOT EXISTS push_subscriptions_endpoint_uidx
  ON push_subscriptions (endpoint);

CREATE INDEX IF NOT EXISTS push_subscriptions_user_idx
  ON push_subscriptions (user_id);
