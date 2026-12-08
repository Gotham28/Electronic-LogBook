-- 0049: Psychiatry co-presenters (adds `role` to `psychiatry_attendees`).
-- Additive with a default ('attendee' or 'co_presenter'); no backfill of existing rows.
--
-- Rollback (run by hand by the developer, never by an agent):
--   Deploy the previous app build first, then run:
--     ALTER TABLE public.psychiatry_attendees DROP COLUMN IF EXISTS role;
--     DELETE FROM elogbook_migrations WHERE name = '0049_psychiatry_co_presenters.sql';
--
-- Invoke rollback when:
--   Only if /api/psychiatry/entries errors after deploy.
--
-- Data loss on rollback:
--   Co-presenter rows become attendee rows. Nobody loses visibility; only the "presented" credit is lost.
--   No clinical text is lost.
--
-- Compatibility:
--   The old build ignores the column. The new build needs 0049 applied first,
--   so deploy order is migrate, then deploy.

ALTER TABLE public.psychiatry_attendees
  ADD COLUMN IF NOT EXISTS role text NOT NULL DEFAULT 'attendee'
  CONSTRAINT psychiatry_attendees_role_check CHECK (role IN ('attendee', 'co_presenter'));
