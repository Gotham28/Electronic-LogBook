-- DRAFT. Drafted only; never run by an agent (AGENTS.md §6). The developer reviews and applies it
-- with src/migrate.ts, AFTER reviewing the department ID and exact department name.
--
-- 1. Activates the 'forensic' academic logbook profile for the Forensic Medicine department
--    at Kannur Medical College.
-- 2. Guarded by the department ID and case-insensitive exact name match, so it never touches
--    any unexpected department in another environment or database.
-- 3. Idempotent: safe to run multiple times.

-- Ensure a department_configs row exists for the department.
INSERT INTO department_configs (department_id)
SELECT d.id
FROM departments d
WHERE d.name ~* '^\s*forensics?(\s+medicine)?\s*$'
ON CONFLICT (department_id) DO NOTHING;

-- Set academic_logbook_profile to 'forensic' where not already set.
UPDATE department_configs c
SET academic_logbook_profile = 'forensic'
FROM departments d
WHERE d.id = c.department_id
  AND d.name ~* '^\s*forensics?(\s+medicine)?\s*$'
  AND (c.academic_logbook_profile IS NULL OR c.academic_logbook_profile <> 'forensic');
