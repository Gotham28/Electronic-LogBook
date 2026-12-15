-- 0062: Replace the annual subscription price with global term-based prices.
--
-- What this does and why:
--   Deactivates every active subscription plan and upserts three global INR plans whose
--   amounts are the total price for 1, 2, or 3 years. This lets checkout use the selected
--   term's price while preserving existing payment records.
--
-- Pre-apply note for developer:
--   Record every active subscription_plans row with all column values.
--   Also record every row whose code is pg-term-1y, pg-term-2y, or pg-term-3y,
--   regardless of active state, with all column values; the upsert overwrites these rows.
--
-- Rollback (run by hand by the developer, never by an agent):
--   Restore every row from the active-row list to active = true. Do not reactivate pg-1yr
--   unless it was in that list. For each pre-existing pg-term-* row, restore its recorded
--   values and active flag. For each pg-term-* row absent from the pre-apply list, set
--   active = false; do not delete it because payments.plan_id may reference it.
--
-- Invoke rollback when new orders have an incorrect amount or checkout cannot resolve a plan.
--
-- Compatibility:
--   Deploy API code before applying this migration. Until it runs, a department with any
--   active department-scoped plan uses only its own plans, and any active 24- or 36-month
--   plan in a scope is charged as that term's total. Check the active-plan list before
--   deploying. Orders created before 0062 are verified against their stored amount.
--
-- Data loss on rollback:
--   No payments rows are touched. Pre-existing pg-term-* rows are overwritten and must be
--   restored from the pre-apply list.

UPDATE subscription_plans SET active = false WHERE active = true;

INSERT INTO subscription_plans (department_id, code, name, amount_paise, currency, duration_months, active)
VALUES
  (NULL, 'pg-term-1y', 'Postgraduate 1-Year Subscription', 99900, 'INR', 12, true),
  (NULL, 'pg-term-2y', 'Postgraduate 2-Year Subscription', 159800, 'INR', 24, true),
  (NULL, 'pg-term-3y', 'Postgraduate 3-Year Subscription', 179700, 'INR', 36, true)
ON CONFLICT (code) DO UPDATE SET
  department_id = EXCLUDED.department_id,
  name = EXCLUDED.name,
  amount_paise = EXCLUDED.amount_paise,
  currency = EXCLUDED.currency,
  duration_months = EXCLUDED.duration_months,
  active = EXCLUDED.active;
