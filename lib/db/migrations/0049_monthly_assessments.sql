-- 0049: Config-driven monthly assessment (criteria A-I on a 0-4 scale).
CREATE TABLE IF NOT EXISTS public.monthly_assessments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id integer NOT NULL REFERENCES public.students(id),
  evaluator_id integer NOT NULL REFERENCES public.users(id),
  month integer NOT NULL CONSTRAINT monthly_assessments_month_check CHECK (month BETWEEN 1 AND 12),
  year integer NOT NULL CONSTRAINT monthly_assessments_year_check CHECK (year BETWEEN 2000 AND 2200),
  assessment_date date NOT NULL,
  attitude_score integer NOT NULL CHECK (attitude_score BETWEEN 0 AND 4),
  conduct_score integer NOT NULL CHECK (conduct_score BETWEEN 0 AND 4),
  integrity_working_potential_score integer NOT NULL CHECK (integrity_working_potential_score BETWEEN 0 AND 4),
  interaction_supporting_staff_score integer NOT NULL CHECK (interaction_supporting_staff_score BETWEEN 0 AND 4),
  interaction_faculty_score integer NOT NULL CHECK (interaction_faculty_score BETWEEN 0 AND 4),
  group_working_potential_score integer NOT NULL CHECK (group_working_potential_score BETWEEN 0 AND 4),
  dependent_in_work_score integer NOT NULL CHECK (dependent_in_work_score BETWEEN 0 AND 4),
  participation_department_work_score integer NOT NULL CHECK (participation_department_work_score BETWEEN 0 AND 4),
  communication_skill_score integer NOT NULL CHECK (communication_skill_score BETWEEN 0 AND 4),
  remarks text,
  created_at timestamp NOT NULL DEFAULT now(),
  updated_at timestamp NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS monthly_assessments_student_month_year_unique
  ON public.monthly_assessments (student_id, month, year);
