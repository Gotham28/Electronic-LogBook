-- Run 0027_procedure_log_fields.sql and 0028_surgery_dynamic_procedure_fields.sql before deploying the new application code.
-- This script creates NO department. First create the real Surgery department
-- in Superadmin (see docs/DEPARTMENT_ONBOARDING.md), under the correct college.
-- Then run with psql passing the department id, for example:
--   psql "$DATABASE_URL" -v department_id=<id> -f surgery-setup.sql
-- If department_id is not supplied, psql fails with a syntax error and nothing runs.
-- This script creates no users, patient records, procedure lists or training targets.
BEGIN;

SELECT set_config('surgery_setup.department_id', :'department_id', true);

DO $$
DECLARE
  surgery_id integer := nullif(current_setting('surgery_setup.department_id', true), '')::integer;
  dept_name text;
  dept_is_test boolean;
  dept_source_id integer;
BEGIN
  IF surgery_id IS NULL THEN
    RAISE EXCEPTION 'department_id is required. Run with -v department_id=<id>.';
  END IF;

  SELECT name, is_test, config_source_department_id
  INTO dept_name, dept_is_test, dept_source_id
  FROM public.departments
  WHERE id = surgery_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Department % does not exist.', surgery_id;
  END IF;

  IF lower(btrim(dept_name)) <> 'surgery' THEN
    RAISE EXCEPTION 'Department % is named "%", expected "Surgery".', surgery_id, dept_name;
  END IF;

  IF dept_is_test = true OR dept_source_id IS NOT NULL THEN
    RAISE EXCEPTION 'Department % is a test or mirror department. Only real departments may be configured.', surgery_id;
  END IF;

  INSERT INTO public.department_configs (department_id, enabled_features)
    VALUES (surgery_id, '{"procedureExperience":true,"procedureClinicalDetails":true,"dynamicProcedureFields":true,"freeTextProcedures":false,"hideProcedureAge":false,"hideProcedureLogs":false}'::jsonb)
  ON CONFLICT (department_id) DO UPDATE SET enabled_features =
    COALESCE(public.department_configs.enabled_features, '{}'::jsonb) || EXCLUDED.enabled_features;

  INSERT INTO public.department_catalog (department_id, kind, name, value, required, period)
    SELECT surgery_id, 'competency_level', role_code, role_code, 0, 'total'
    FROM unnest(ARRAY['O', 'A', 'PS', 'PI']) AS role_codes(role_code)
  ON CONFLICT (department_id, kind, value) DO NOTHING;
END $$;

SELECT d.id, d.name, d.code, c.enabled_features
FROM public.departments d
JOIN public.department_configs c ON c.department_id = d.id
WHERE d.id = nullif(current_setting('surgery_setup.department_id', true), '')::integer;

COMMIT;
