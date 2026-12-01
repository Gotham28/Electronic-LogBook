-- 0043: Psychiatry sign-off workflow (unit chiefs, consultant snapshot, re-verification metadata).
-- Additive and nullable only; no backfill of existing rows.
--
-- Rollback (run by hand by the developer, never by an agent):
--   Deploy the previous app build first, then run:
--     ALTER TABLE public.psychiatry_entries
--       DROP COLUMN IF EXISTS previous_verified_at,
--       DROP COLUMN IF EXISTS previous_verified_by,
--       DROP COLUMN IF EXISTS consultant_id;
--     DROP TABLE IF EXISTS public.psychiatry_unit_chiefs;
--     DELETE FROM elogbook_migrations WHERE name = '0043_psychiatry_signoff_workflow.sql';
--
-- Invoke rollback when:
--   0043 fails part-way on deploy, or the new build is reverted and the new objects block something.
--   Do not roll back for routing complaints; fix those through the unit-chief configuration.
--
-- Data loss on rollback:
--   The unit-chief mapping is lost. Consultant ids recorded on entries since deploy are lost,
--   but those entries keep their reviewer. Earlier-verification fields are lost. No clinical text is lost.
--   Note on user/department deletion: deleting a user clears consultant and previous-verifier links
--   and removes their chief assignments; deleting a department removes its chief assignments.
--
-- Compatibility:
--   The old build ignores the new columns and table. The new build needs 0043 applied first,
--   so deploy order is migrate, then app.

CREATE TABLE IF NOT EXISTS public.psychiatry_unit_chiefs (
  department_id integer NOT NULL REFERENCES public.departments(id) ON DELETE CASCADE,
  unit text NOT NULL,
  user_id integer NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  updated_by integer REFERENCES public.users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (department_id, unit)
);

ALTER TABLE public.psychiatry_entries
  ADD COLUMN IF NOT EXISTS consultant_id integer REFERENCES public.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS previous_verified_by integer REFERENCES public.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS previous_verified_at timestamptz;
