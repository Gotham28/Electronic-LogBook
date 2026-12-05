-- 0047: Update the Kannur college display name to 'Government Medical College Kannur'.
-- Guarded by both code = 'kannur-medical-college' and the exact legacy name so missing,
-- already-renamed, custom-named, or same-named colleges with another code are no-ops.
-- Leaves id, code, accepting_registrations, and department links unchanged.
--
-- Compatibility:
--   No schema dependency beyond the existing colleges table; the app reads colleges.name directly.
--
-- Rollback (developer manual step via Superadmin -> College settings; keep migration ledger intact):
--   Select the college, restore the recorded pre-rollout name, keep accepting_registrations as-is, and save.

UPDATE colleges
SET name = 'Government Medical College Kannur'
WHERE code = 'kannur-medical-college'
  AND name = 'Kannur Medical College';
