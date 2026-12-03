-- Adds payment periods and resident access expiry while retaining historical orders.
-- Legacy payments have no capture timestamp. Use updated_at as an approximation, assuming
-- the stored timestamp is UTC. Updates after capture may make this estimate too late.
-- Pre-apply: back up payments and users, confirm legacy timestamps represent UTC, verify all
-- paid rows reference a plan with a positive duration, and reconcile duplicate non-null
-- Razorpay payment IDs. Review users with multiple created orders and reconcile those orders
-- with Razorpay before applying. Apply during a payment maintenance window, before Part 1.
-- Roll back if payment finalization or access expiry is incorrect. First stop checkout and
-- writes, revert application code, and export the new columns and all payment records.
-- Run the following atomically and remove this migration's ledger row in the same transaction:
--   CREATE UNIQUE INDEX payments_one_paid_per_user ON payments (user_id) WHERE status = 'paid';
--   DROP INDEX payments_one_created_per_user, payments_razorpay_payment_id_unique;
--   ALTER TABLE payments DROP COLUMN years, DROP COLUMN paid_at, DROP COLUMN period_start,
--     DROP COLUMN period_end, DROP COLUMN purpose;
--   ALTER TABLE users DROP COLUMN access_expires_at;
--   DELETE FROM elogbook_migrations WHERE name = '0045_multi_year_renewal.sql';
-- The old index cannot be recreated once a user has two paid rows. Retain the records and
-- fix forward in that case. Rollback discards the new capture and entitlement history and
-- does not undo the superseded-order status changes. Restore those from the backup only
-- after reconciling with Razorpay and preserving all post-migration captures.

ALTER TABLE payments
  ADD COLUMN years integer NOT NULL DEFAULT 1 CONSTRAINT payments_years_check CHECK (years BETWEEN 1 AND 3),
  ADD COLUMN paid_at timestamptz,
  ADD COLUMN period_start timestamptz,
  ADD COLUMN period_end timestamptz,
  ADD COLUMN purpose text NOT NULL DEFAULT 'signup' CONSTRAINT payments_purpose_check CHECK (purpose IN ('signup', 'renewal'));
ALTER TABLE users ADD COLUMN access_expires_at timestamptz;

UPDATE payments AS p
SET paid_at = p.updated_at AT TIME ZONE 'UTC',
    period_start = p.updated_at AT TIME ZONE 'UTC',
    period_end = (p.updated_at + make_interval(months => plan.duration_months)) AT TIME ZONE 'UTC'
FROM subscription_plans AS plan
WHERE p.plan_id = plan.id AND p.status = 'paid';

UPDATE users AS u
SET access_expires_at = latest.period_end
FROM (
  SELECT DISTINCT ON (user_id) user_id, period_end
  FROM payments WHERE status = 'paid'
  ORDER BY user_id, updated_at DESC, id DESC
) AS latest
WHERE u.id = latest.user_id;

-- Older deployments could leave more than one created order. Keep the newest outstanding.
WITH ranked AS (
  SELECT id, row_number() OVER (PARTITION BY user_id ORDER BY created_at DESC, id DESC) AS position
  FROM payments WHERE status = 'created'
)
UPDATE payments AS p SET status = 'failed'
FROM ranked WHERE p.id = ranked.id AND ranked.position > 1;

CREATE UNIQUE INDEX payments_razorpay_payment_id_unique ON payments (razorpay_payment_id) WHERE razorpay_payment_id IS NOT NULL;
CREATE UNIQUE INDEX payments_one_created_per_user ON payments (user_id) WHERE status = 'created';
DROP INDEX payments_one_paid_per_user;
