-- 0058: Add client_request_id and per-student partial unique indexes for offline draft idempotency.
-- Purpose: Replay protection for offline drafts on case_logs and procedure_logs:
--   a retried create with the same Idempotency-Key returns the existing row.
-- Deploy order: Apply this migration BEFORE the API that contains R10 deploys (the new API inserts client_request_id).
-- Compatibility: Additive, nullable column with no default, so no table rewrite and old code ignores the column.
--   Note: CREATE UNIQUE INDEX briefly blocks writes to case_logs and procedure_logs while it builds.
-- When to invoke rollback: Only if 0058 fails to apply or the R10 API is reverted;
--   dropping the column loses only replay protection and no clinical data.
-- Rollback order:
--   0. Revert or redeploy the API without R10 first.
--   1. DROP INDEX IF EXISTS case_logs_student_client_request_uidx;
--      DROP INDEX IF EXISTS procedure_logs_student_client_request_uidx;
--   2. ALTER TABLE case_logs DROP COLUMN IF EXISTS client_request_id;
--      ALTER TABLE procedure_logs DROP COLUMN IF EXISTS client_request_id;

ALTER TABLE case_logs ADD COLUMN IF NOT EXISTS client_request_id uuid;
ALTER TABLE procedure_logs ADD COLUMN IF NOT EXISTS client_request_id uuid;

CREATE UNIQUE INDEX IF NOT EXISTS case_logs_student_client_request_uidx
  ON case_logs (student_id, client_request_id)
  WHERE client_request_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS procedure_logs_student_client_request_uidx
  ON procedure_logs (student_id, client_request_id)
  WHERE client_request_id IS NOT NULL;
