-- 0051: Configure the real Forensic Medicine department at Government Medical College Kannur.
-- Guarded by c.code = 'kannur-medical-college', d.is_test = false,
-- d.config_source_department_id IS NULL, and exact Forensic Medicine name or forensic profile match
-- so test mirrors inherit via resolveConfigDepartmentId and no other college or department is modified.
-- Historical clinical_work_category catalog rows and historical case_logs, procedure_logs,
-- clinical_work_logs, and academic_logs rows are preserved intact (non-destructive).

DO $$
DECLARE
  forensic_department_id integer;
  forensic_department_count integer;
  forensic_features jsonb := '{"hideCaseLogs": true, "hideProcedureLogs": true, "clinicalWorks": false, "attendedConferences": true, "conferenceLevels": true, "monthlyAssessment": true, "summaryPage": true, "studentNavOrder": ["/academics", "/postings", "/conferences", "/assessments", "/summary", "/milestones"]}'::jsonb;
BEGIN
  SELECT count(*)::integer, min(d.id)
  INTO forensic_department_count, forensic_department_id
  FROM departments d
  JOIN colleges c ON c.id = d.college_id
  WHERE c.code = 'kannur-medical-college'
    AND d.is_test = false
    AND d.config_source_department_id IS NULL
    AND (
      d.name ~* '^[[:space:]]*forensics?([[:space:]]+medicine)?[[:space:]]*$'
      OR EXISTS (
        SELECT 1
        FROM department_configs dc
        WHERE dc.department_id = d.id
          AND dc.academic_logbook_profile = 'forensic'
      )
    );

  IF forensic_department_count > 1 THEN
    RAISE EXCEPTION '0051: expected at most one source Forensic Medicine department at kannur-medical-college; found %', forensic_department_count;
  END IF;

  IF forensic_department_count = 1 THEN
    INSERT INTO department_configs (
      department_id,
      academic_logbook_profile,
      required_cases,
      required_procedures,
      enabled_features
    )
    VALUES (
      forensic_department_id,
      'forensic',
      NULL,
      NULL,
      forensic_features
    )
    ON CONFLICT (department_id) DO UPDATE
    SET academic_logbook_profile = 'forensic',
        required_cases = NULL,
        required_procedures = NULL,
        enabled_features = COALESCE(department_configs.enabled_features, '{}'::jsonb) || forensic_features;

    INSERT INTO department_catalog (department_id, kind, name, value, required, period)
    VALUES
      (forensic_department_id, 'posting', 'Forensic Science Laboratory', 'Forensic Science Laboratory', 0, 'total'),
      (forensic_department_id, 'posting', 'Finger Print Bureau', 'Finger Print Bureau', 0, 'total'),
      (forensic_department_id, 'posting', 'Chemical Examiners Laboratory', 'Chemical Examiners Laboratory', 0, 'total'),
      (forensic_department_id, 'posting', 'Interdepartmental', 'Interdepartmental', 0, 'total')
    ON CONFLICT (department_id, kind, value) DO NOTHING;
  END IF;
END
$$;
