-- Additive schema only. No department is enrolled by this migration.
-- Developer rollback after disabling the rollout and archiving data: drop
-- training_posting_reports, training_identifiers, training_images, training_entries,
-- then training_book_bindings. Preserve all department rows and historic logs.
CREATE TABLE training_book_bindings (
  department_id integer PRIMARY KEY REFERENCES departments(id) ON DELETE CASCADE,
  college_id integer NOT NULL REFERENCES colleges(id),
  template text NOT NULL UNIQUE
);
CREATE TABLE training_entries (
  id serial PRIMARY KEY,
  department_id integer NOT NULL REFERENCES departments(id),
  student_id integer NOT NULL REFERENCES students(id),
  reviewer_id integer NOT NULL REFERENCES users(id),
  section text NOT NULL,
  entry_date date NOT NULL,
  fields jsonb NOT NULL,
  posting_id integer REFERENCES training_entries(id),
  status text NOT NULL CHECK(status IN ('pending','verified','returned')),
  signed_by integer REFERENCES users(id),
  signed_at timestamptz,
  note text,
  revision integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((section='reflection') = (posting_id IS NOT NULL)),
  CHECK ((signed_by IS NULL) = (signed_at IS NULL))
);
CREATE INDEX training_resident ON training_entries(department_id,student_id,entry_date,id);
CREATE INDEX training_staff ON training_entries(department_id,reviewer_id,status,id);
CREATE INDEX training_posting ON training_entries(posting_id) WHERE posting_id IS NOT NULL;
CREATE UNIQUE INDEX training_profile ON training_entries(student_id) WHERE section='course';
CREATE UNIQUE INDEX training_incident ON training_entries(student_id,(fields->>'year'))
  WHERE section='reflection' AND fields->>'kind'='Critical incident';
CREATE UNIQUE INDEX training_month ON training_entries(student_id,(fields->>'month')) WHERE section='monthly';

-- No patient identifiers, image bytes or private reports in the general register projection.
CREATE TABLE training_identifiers (
  entry_id integer PRIMARY KEY REFERENCES training_entries(id) ON DELETE CASCADE,
  patient_name text,
  ip_number text NOT NULL
);
CREATE TABLE training_images (
  entry_id integer PRIMARY KEY REFERENCES training_entries(id) ON DELETE CASCADE,
  jpeg text NOT NULL
);
CREATE TABLE training_posting_reports (
  posting_id integer PRIMARY KEY REFERENCES training_entries(id),
  author_id integer NOT NULL REFERENCES users(id),
  ratings jsonb NOT NULL,
  remarks text NOT NULL,
  submitted_at timestamptz NOT NULL DEFAULT now()
);
