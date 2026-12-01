-- 0044: Deactivate all active subscription plans and upsert the annual PG plan (pg-1yr).
--
-- What this does:
--   1. Sets active = false on every currently active row in subscription_plans (global and department-specific).
--   2. Inserts the global annual plan pg-1yr (department_id NULL, 'Postgraduate Annual Subscription',
--      50000 paise, INR, 12 months, active = true), and with ON CONFLICT (code) DO UPDATE also
--      repairs any pre-existing pg-1yr row to those exact values and sets active = true.
--
-- Why:
--   The subscription price changes to ₹500 for 12 months, for new orders only.
--   Without ON CONFLICT (code) DO UPDATE, a pre-existing inactive or wrong-valued pg-1yr row would leave zero active plans, or the wrong price, after statement 1 ran.
--   Existing payments rows and already-paid resident access remain unchanged; only subscription_plans row data is updated, with no schema change.
--
-- Pre-apply note for developer:
--   Before applying this migration, list every row in subscription_plans where active = true
--   and note the full values of any pre-existing pg-1yr row so all prior state is recorded in case rollback is required.
--
-- Rollback (run by hand by the developer, never by an agent):
--   Reactivate the plan row(s) this migration deactivated:
--     UPDATE subscription_plans SET active = true WHERE code = 'pg-3yr';
--   (plus any other plan row that was active before applying this migration, which the developer must list before applying)
--   If a pg-1yr row existed before applying this migration, restore that row's previous values by hand
--   (department_id, name, amount_paise, currency, duration_months, active); otherwise set pg-1yr inactive:
--     UPDATE subscription_plans SET active = false WHERE code = 'pg-1yr';
--
-- Invoke rollback when:
--   New orders show the wrong amount, or creating an order returns "No subscription plan is configured".
--
-- Data loss on rollback:
--   Existing payments rows keep their own plan_id and amount, but if a pg-1yr row existed
--   before this migration, its values are OVERWRITTEN by the insert's ON CONFLICT (code) DO UPDATE
--   and can only be restored from the developer's pre-apply notes.

UPDATE subscription_plans SET active = false WHERE active = true;

INSERT INTO subscription_plans (department_id, code, name, amount_paise, currency, duration_months, active)
VALUES (NULL, 'pg-1yr', 'Postgraduate Annual Subscription', 50000, 'INR', 12, true)
ON CONFLICT (code) DO UPDATE SET active = true, amount_paise = 50000, currency = 'INR', duration_months = 12, department_id = NULL, name = EXCLUDED.name;
