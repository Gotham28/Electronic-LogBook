-- 0064: Phone number a signed-out reporter can leave on a support ticket (for people who cannot
-- sign in). Nullable: signed-in reports and every existing ticket keep NULL.
-- Rollback (developer only): ALTER TABLE support_tickets DROP COLUMN IF EXISTS phone;

ALTER TABLE support_tickets ADD COLUMN IF NOT EXISTS phone text;
