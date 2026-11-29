-- 0041: one appraisal per student per quarter per year.
-- Fails closed: if duplicates exist, abort and leave them for the developer to resolve by hand.
DO $$
DECLARE
  duplicate_groups integer;
BEGIN
  SELECT count(*)::integer INTO duplicate_groups FROM (
    SELECT student_id, quarter, year FROM public.appraisals
    GROUP BY student_id, quarter, year HAVING count(*) > 1
  ) d;
  IF duplicate_groups > 0 THEN
    RAISE EXCEPTION '0041: % duplicate (student_id, quarter, year) group(s) in appraisals; resolve before migrating', duplicate_groups;
  END IF;
END
$$;

CREATE UNIQUE INDEX IF NOT EXISTS appraisals_student_quarter_year_unique
  ON public.appraisals (student_id, quarter, year);
