-- 0048: Configure the real ENT department at Government Medical College Kannur.
-- Guarded by c.code = 'kannur-medical-college', exact ENT name/code match,
-- is_test = false, and config_source_department_id IS NULL so test mirrors inherit
-- and no other college or department is modified.
-- Historical academic_logs and procedure_logs rows are preserved intact.

DO $$
DECLARE
  ent_department_id integer;
  ent_department_count integer;
BEGIN
  SELECT count(*)::integer, min(d.id)
  INTO ent_department_count, ent_department_id
  FROM departments d
  JOIN colleges c ON c.id = d.college_id
  WHERE c.code = 'kannur-medical-college'
    AND (d.name ~* '^[[:space:]]*(?:department of )?ent[[:space:]]*$' OR d.code ~* '^[[:space:]]*ent[[:space:]]*$')
    AND d.is_test = false
    AND d.config_source_department_id IS NULL;

  IF ent_department_count > 1 THEN
    RAISE EXCEPTION '0048: expected at most one source ENT department at kannur-medical-college; found %', ent_department_count;
  END IF;

  IF ent_department_count = 1 THEN
    INSERT INTO department_configs (department_id, enabled_features)
    VALUES (
      ent_department_id,
      '{"hidePostings": true, "freeTextProcedures": true, "freeTextProcedureGroups": true, "procedureExperience": true, "splitThesisAndCertifications": true}'::jsonb
    )
    ON CONFLICT (department_id) DO UPDATE
    SET enabled_features = COALESCE(department_configs.enabled_features, '{}'::jsonb)
      || '{"hidePostings": true, "freeTextProcedures": true, "freeTextProcedureGroups": true, "procedureExperience": true, "splitThesisAndCertifications": true}'::jsonb;

    DELETE FROM department_catalog
    WHERE department_id = ent_department_id
      AND kind = 'academic'
      AND value NOT IN (
        'Lectures',
        'Seminar',
        'Case presentation',
        'Journal club',
        'Group discussion',
        'Conferences presentations',
        'Conference attended',
        'Undergraduate teaching'
      );

    INSERT INTO department_catalog (department_id, kind, name, value, required, period)
    VALUES
      (ent_department_id, 'academic', 'Lectures', 'Lectures', 0, 'total'),
      (ent_department_id, 'academic', 'Seminar', 'Seminar', 0, 'total'),
      (ent_department_id, 'academic', 'Case presentation', 'Case presentation', 0, 'total'),
      (ent_department_id, 'academic', 'Journal club', 'Journal club', 0, 'total'),
      (ent_department_id, 'academic', 'Group discussion', 'Group discussion', 0, 'total'),
      (ent_department_id, 'academic', 'Conferences presentations', 'Conferences presentations', 0, 'total'),
      (ent_department_id, 'academic', 'Conference attended', 'Conference attended', 0, 'total'),
      (ent_department_id, 'academic', 'Undergraduate teaching', 'Undergraduate teaching', 0, 'total')
    ON CONFLICT (department_id, kind, value) DO UPDATE
    SET name = EXCLUDED.name;

    IF NOT EXISTS (
      SELECT 1 FROM department_catalog
      WHERE department_id = ent_department_id AND kind = 'competency_level'
    ) THEN
      INSERT INTO department_catalog (department_id, kind, name, value, required, period)
      VALUES
        (ent_department_id, 'competency_level', 'Observed / procedure seen', 'observed', 0, 'total'),
        (ent_department_id, 'competency_level', 'Assisted', 'assisted', 0, 'total'),
        (ent_department_id, 'competency_level', 'Performed under supervision', 'performed_under_supervision', 0, 'total'),
        (ent_department_id, 'competency_level', 'Performed independently', 'performed_independently', 0, 'total')
      ON CONFLICT (department_id, kind, value) DO NOTHING;
    END IF;

    DELETE FROM procedure_types pt
    WHERE pt.department_id = ent_department_id
      AND pt."group" NOT IN ('Emergency procedures', 'Operations assisted', 'OP procedure')
      AND NOT EXISTS (SELECT 1 FROM procedure_logs pl WHERE pl.procedure_type_id = pt.id)
      AND NOT EXISTS (SELECT 1 FROM completion_policy_targets cpt WHERE cpt.procedure_type_id = pt.id);

    INSERT INTO procedure_types (department_id, name, "group", required)
    SELECT ent_department_id, v.group_name, v.group_name, 0
    FROM (VALUES
      ('Emergency procedures'),
      ('Operations assisted'),
      ('OP procedure')
    ) AS v(group_name)
    WHERE NOT EXISTS (
      SELECT 1 FROM procedure_types pt
      WHERE pt.department_id = ent_department_id
        AND pt."group" = v.group_name
    );
  END IF;
END
$$;
