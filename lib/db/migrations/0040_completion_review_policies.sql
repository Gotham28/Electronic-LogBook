ALTER TABLE procedure_logs
  ADD COLUMN procedure_type_id integer REFERENCES procedure_types(id) ON DELETE RESTRICT;

CREATE INDEX procedure_logs_procedure_type_id_idx ON procedure_logs(procedure_type_id);

CREATE TABLE completion_policy_versions (
  id serial PRIMARY KEY,
  department_id integer NOT NULL REFERENCES departments(id) ON DELETE CASCADE,
  version integer NOT NULL CHECK (version > 0),
  state text NOT NULL DEFAULT 'draft' CHECK (state IN ('draft', 'published', 'suspended')),
  cohort_key text,
  effective_from text,
  review_settings jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_by integer NOT NULL REFERENCES users(id),
  published_at timestamp,
  created_at timestamp NOT NULL DEFAULT now(),
  CONSTRAINT completion_policy_versions_department_version_uq UNIQUE (department_id, version)
);

CREATE TABLE completion_policy_targets (
  id serial PRIMARY KEY,
  policy_version_id integer NOT NULL REFERENCES completion_policy_versions(id) ON DELETE CASCADE,
  target_key text NOT NULL,
  procedure_type_id integer NOT NULL REFERENCES procedure_types(id) ON DELETE RESTRICT,
  group_snapshot text NOT NULL,
  name_snapshot text NOT NULL,
  required integer NOT NULL CHECK (required >= 0),
  accepted_roles text[] NOT NULL DEFAULT '{}',
  CHECK (required = 0 OR cardinality(accepted_roles) > 0),
  UNIQUE (policy_version_id,procedure_type_id),
  CONSTRAINT completion_policy_targets_version_key_uq UNIQUE (policy_version_id, target_key)
);
CREATE INDEX completion_policy_targets_policy_idx ON completion_policy_targets(policy_version_id);

CREATE TABLE procedure_review_corrections (
  id serial PRIMARY KEY,
  procedure_log_id integer NOT NULL REFERENCES procedure_logs(id) ON DELETE RESTRICT,
  reviewer_id integer NOT NULL REFERENCES users(id),
  confirmed_role text NOT NULL,
  prior_reviewer integer REFERENCES users(id),
  prior_role text,
  prior_reviewed_at timestamp,
  prior_status text NOT NULL,
  reviewed_at timestamp NOT NULL DEFAULT now()
);

CREATE TABLE monthly_logbook_decisions (
  id serial PRIMARY KEY,
  student_id integer NOT NULL REFERENCES students(id),
  department_id integer NOT NULL REFERENCES departments(id),
  policy_version_id integer NOT NULL REFERENCES completion_policy_versions(id),
  period text NOT NULL,
  members jsonb NOT NULL DEFAULT '[]'::jsonb,
  sequence integer NOT NULL CHECK (sequence > 0),
  signer_id integer NOT NULL REFERENCES users(id),
  outcome text NOT NULL CHECK (outcome IN ('reviewed', 'changes_requested')),
  manifest_digest text NOT NULL,
  evidence_token text NOT NULL,
  issues jsonb NOT NULL DEFAULT '[]'::jsonb,
  request_key text NOT NULL,
  prior_decision_id integer REFERENCES monthly_logbook_decisions(id),
  decided_at timestamp NOT NULL DEFAULT now(),
  CONSTRAINT monthly_logbook_decisions_request_uq UNIQUE (student_id, request_key),
  CONSTRAINT monthly_logbook_decisions_student_period_sequence_uq UNIQUE (student_id, period, sequence)
);
CREATE INDEX monthly_logbook_decisions_student_period_idx ON monthly_logbook_decisions(student_id, period);

CREATE TABLE final_completion_decisions (
  evidence_references jsonb NOT NULL DEFAULT '{}'::jsonb,
  id serial PRIMARY KEY,
  student_id integer NOT NULL REFERENCES students(id),
  department_id integer NOT NULL REFERENCES departments(id),
  policy_version_id integer NOT NULL REFERENCES completion_policy_versions(id),
  signer_id integer NOT NULL REFERENCES users(id),
  outcome text NOT NULL CHECK (outcome IN ('approved', 'changes_requested')),
  manifest_digest text NOT NULL,
  evidence_token text NOT NULL,
  issues jsonb NOT NULL DEFAULT '[]'::jsonb,
  request_key text NOT NULL,
  prior_decision_id integer REFERENCES final_completion_decisions(id),
  decided_at timestamp NOT NULL DEFAULT now(),
  CONSTRAINT final_completion_decisions_request_uq UNIQUE (student_id, request_key)
);
CREATE INDEX final_completion_decisions_student_idx ON final_completion_decisions(student_id);

-- The review manifest contains row identities and revisions only. Replacing a file
-- or editing text changes the revision even when the activity count is unchanged.
CREATE FUNCTION advance_logbook_review_revision() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.review_revision := OLD.review_revision + 1;
  RETURN NEW;
END;
$$;
ALTER TABLE case_logs ADD COLUMN review_revision integer NOT NULL DEFAULT 1;
CREATE TRIGGER advance_review_revision BEFORE UPDATE ON case_logs FOR EACH ROW EXECUTE FUNCTION advance_logbook_review_revision();
ALTER TABLE procedure_logs ADD COLUMN review_revision integer NOT NULL DEFAULT 1;
CREATE TRIGGER advance_review_revision BEFORE UPDATE ON procedure_logs FOR EACH ROW EXECUTE FUNCTION advance_logbook_review_revision();
ALTER TABLE academic_logs ADD COLUMN review_revision integer NOT NULL DEFAULT 1;
CREATE TRIGGER advance_review_revision BEFORE UPDATE ON academic_logs FOR EACH ROW EXECUTE FUNCTION advance_logbook_review_revision();
ALTER TABLE assessments ADD COLUMN review_revision integer NOT NULL DEFAULT 1;
CREATE TRIGGER advance_review_revision BEFORE UPDATE ON assessments FOR EACH ROW EXECUTE FUNCTION advance_logbook_review_revision();
ALTER TABLE conferences ADD COLUMN review_revision integer NOT NULL DEFAULT 1;
CREATE TRIGGER advance_review_revision BEFORE UPDATE ON conferences FOR EACH ROW EXECUTE FUNCTION advance_logbook_review_revision();
ALTER TABLE certifications ADD COLUMN review_revision integer NOT NULL DEFAULT 1;
CREATE TRIGGER advance_review_revision BEFORE UPDATE ON certifications FOR EACH ROW EXECUTE FUNCTION advance_logbook_review_revision();
ALTER TABLE appraisals ADD COLUMN review_revision integer NOT NULL DEFAULT 1;
CREATE TRIGGER advance_review_revision BEFORE UPDATE ON appraisals FOR EACH ROW EXECUTE FUNCTION advance_logbook_review_revision();
ALTER TABLE postings ADD COLUMN review_revision integer NOT NULL DEFAULT 1;
CREATE TRIGGER advance_review_revision BEFORE UPDATE ON postings FOR EACH ROW EXECUTE FUNCTION advance_logbook_review_revision();
ALTER TABLE posting_attachments ADD COLUMN review_revision integer NOT NULL DEFAULT 1;
CREATE TRIGGER advance_review_revision BEFORE UPDATE ON posting_attachments FOR EACH ROW EXECUTE FUNCTION advance_logbook_review_revision();
ALTER TABLE research ADD COLUMN review_revision integer NOT NULL DEFAULT 1;
CREATE TRIGGER advance_review_revision BEFORE UPDATE ON research FOR EACH ROW EXECUTE FUNCTION advance_logbook_review_revision();

CREATE FUNCTION protect_logbook_decision() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Signed logbook decisions are immutable' USING ERRCODE = '23514';
END;
$$;
CREATE TRIGGER immutable_monthly_decision BEFORE UPDATE OR DELETE ON monthly_logbook_decisions
  FOR EACH ROW EXECUTE FUNCTION protect_logbook_decision();
CREATE TRIGGER immutable_final_decision BEFORE UPDATE OR DELETE ON final_completion_decisions
  FOR EACH ROW EXECUTE FUNCTION protect_logbook_decision();
CREATE TRIGGER immutable_role_correction BEFORE UPDATE OR DELETE ON procedure_review_corrections
  FOR EACH ROW EXECUTE FUNCTION protect_logbook_decision();
