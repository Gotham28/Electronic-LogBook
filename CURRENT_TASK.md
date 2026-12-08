# Current Task

## Feature
Update the Forensic Medicine department to remove clinical cases/procedures/clinical work, restrict logging to the 8 requested Forensic items (autopsies, scene examination, 3 lab/bureau postings, interdepartmental, workshop/conferences/CME, and summary), and add a config-driven monthly student assessment (criteria A–I on a 0–4 scale).

## Plan reference
Unplanned (not roadmap-driven; `AGENTS.md §14.7`) — requested directly by the developer for the Forensic Medicine department with 3 uploaded handwritten/printed reference sheets (`forensic_department_elogbook_updates`, base commit `f97d41c`). The [detailed numbered plan](docs/FORENSIC_MEDICINE_PLAN.md) is available in this branch. Copy it to the ignored `.ai-state/PLAN.md` when preparing an approved execution worktree.

## MASTER_PLAN.md update
- None — repo has no `MASTER_PLAN.md` (`AGENTS.md §14.7`).

## Files/areas in scope

### Part 1 — Forensic Logbook Scope, Postings, Conferences & Summary
- `lib/api-zod/src/logbook-profiles/forensic.ts` — replace active `sections` with `Medicolegal Autopsies attended` and `Scene examination / site autopsy`, move prior 15 sections to `legacySections`, drop `navigationCategories`
- `lib/api-zod/src/department-settings.ts` — add `monthlyAssessment` and `summaryPage` (`hod_only`)
- `lib/db/src/schema/conferences.ts`, `artifacts/api-server/src/routes/student.ts`, `artifacts/api-server/src/routes/professor.ts` — add `"workshop"` to `conferenceType`
- `artifacts/mockup-sandbox/src/components/pages/ConferencesPage.tsx`, `ProfessorPortal.tsx`, `PrintableLogbook.tsx` — support `"workshop"` label/option
- `artifacts/mockup-sandbox/src/components/pages/SummaryPage.tsx` (new), `App.tsx`, `AppLayout.tsx` — add config-gated `/summary` page and Student sidebar link
- `artifacts/api-server/scripts/department-templates/forensic.json` — disable clinical cases/procedures/clinical works, enable `monthlyAssessment` & `summaryPage`, add `Interdepartmental` posting

### Part 2 — Config-Driven Monthly Assessment (Criteria A–I, 0–4 Scale)
- `lib/api-zod/src/monthly-assessments.ts` (new), `lib/api-zod/src/index.ts` — criteria A–I, 0–4 scale constants, Zod schemas
- `lib/db/src/schema/monthly_assessments.ts` (new), `lib/db/src/schema/index.ts` — `monthly_assessments` table schema
- `lib/db/migrations/0049_monthly_assessments.sql` (new), `lib/db/src/migrations.ts` — drafted migration for `monthly_assessments` (never pushed by agent)
- `artifacts/api-server/src/routes/monthly-assessments.ts` (new), `artifacts/api-server/src/routes/index.ts` — `/api/monthly-assessments/*` with `AGENTS.md §§3–4, 11` checks
- `artifacts/api-server/src/lib/hard-delete-user.ts`, `artifacts/api-server/src/routes/superadmin.ts` — cascade cleanup for `monthly_assessments`
- `artifacts/mockup-sandbox/src/components/MonthlyAssessmentSection.tsx` (new), `ProfessorPortal.tsx`, `AssessmentsPage.tsx`, `PrintableLogbook.tsx`, `lib/printable-logbook.ts`, `lib/demoDepartments.ts`, `lib/demoData.ts` — monthly 0–4 matrix UI replacing 1–9 Quarterly Appraisal when `monthlyAssessment` is enabled

### Part 3 — Forensic Medicine Department Migration & Verification
- `lib/db/migrations/0050_forensic_department_updates.sql` (new), `lib/db/src/migrations.ts` — drafted idempotent Forensic Medicine config & posting catalog update
- `artifacts/api-server/tests/forensic-logbook.test.ts`, `monthly-assessments.test.ts` (new), `migrations.test.ts`, `mirror-cascade-coverage.test.ts` — PGlite tests & `AGENTS.md §11` evidence

## Explicitly out of scope
- Running `drizzle-kit push`, `drizzle-kit migrate`, `psql`, or any command against a live/production database (`AGENTS.md §6`)
- Modifying other departments' templates, Psychiatry workspace, or Pediatrics records
- Deleting historical student log rows from `case_logs`, `procedure_logs`, `clinical_work_logs`, or `academic_logs`
- Applying, popping, or dropping existing git stashes (`stash@{0}`, `stash@{1}`)

## Do NOT touch
- `.env` or any secrets (`AGENTS.md §10`)
- Existing `appraisals` table rows or 1–9 Quarterly Appraisal behavior for departments where `monthlyAssessment` is not enabled
- `lib/db/migrations/0001`–`0048` historical SQL files
- Existing clinical ownership guards for unrelated routes

## Execution route
- B — Agent loop
- Why: Touches schema/migrations (`AGENTS.md §6`), ownership-enforced API routes (`§§3–4`), multi-file UI, and requires in-loop verification via `typecheck` and PGlite tests (fails Route C criteria 1, 2, 3, 5, 6).
- Close-out: route B — never route C; project permissions and approvals apply.

## Manual (developer does)
- [ ] Review and approve `CURRENT_TASK.md` and `.ai-state/PLAN.md`
- [ ] After implementation & review acceptance, review and apply `0049_monthly_assessments.sql` and `0050_forensic_department_updates.sql` via `src/migrate.ts`

## Agent (does on its own, once scope is confirmed)
- [ ] Implement Part 1 (Forensic logbook scope, postings, workshop option, `/summary` page, `forensic.json`)
- [ ] Implement Part 2 (`monthly_assessments` schema, `0049` migration, API routes, cascade cleanup, Monthly Assessment UI)
- [ ] Implement Part 3 (`0050` migration, PGlite tests, typecheck, build verification, `§11` evidence capture)

## Blocked on developer input
- None — all three clarifying questions answered in planning session.

## Order
### Steps inside this task
1. Developer approves `CURRENT_TASK.md` and `.ai-state/PLAN.md`.
2. Execute Part 1 in a fresh execution session and run `typecheck` + `forensic-logbook.test.ts`.
3. Execute Part 2 in the execution session (schema, `0049`, routes, cascade, Monthly Assessment UI) and verify `§11` evidence.
4. Execute Part 3 (`0050` migration, `migrations.test.ts`, `mirror-cascade-coverage.test.ts`, full PGlite suite, frontend build).

### Where this task sits
- Before this: nothing
- After this: code review (`AGENTS.md §14.6`), developer acceptance, and developer migration run (`src/migrate.ts`)

## Verification required before this is considered done
- [ ] `pnpm run typecheck` exits `0`
- [ ] `pnpm --dir artifacts/api-server exec tsx --tsconfig tests/tsconfig.json --test tests/migrations.test.ts` passes all cases (including `0049` and `0050`)
- [ ] `pnpm --dir artifacts/api-server exec tsx --tsconfig tests/tsconfig.json --test tests/forensic-logbook.test.ts tests/monthly-assessments.test.ts` passes all cases with individual `401`, `403`, `200`/`201`, `404`, and `409` responses printed per `AGENTS.md §11`
- [ ] `pnpm --dir artifacts/api-server test` passes all tests with `DATABASE_URL` unset (PGlite)
- [ ] `pnpm --dir artifacts/mockup-sandbox run build` exits `0`

## Flags (AGENTS.md rule triggers)
- `§3 / §5.1` — Ownership before data: new `/api/monthly-assessments/*` routes require `requireAuth`, DB student/department resolution, and mentor/HOD scope checks.
- `§4 / §5.1` — Two ID systems: `studentsTable.id` (`studentId`) vs `usersTable.id` (`evaluatorId`, `req.user.id`) resolved strictly via DB joins.
- `§5 / §5.2` — No hardcoded department behavior: driven by `department_configs.enabledFeatures` (`hideCaseLogs`, `hideProcedureLogs`, `clinicalWorks`, `monthlyAssessment`, `summaryPage`, `studentNavOrder`) and `academic_logbook_profile`.
- `§6 / §5.4` — Schema & migrations (`0049_monthly_assessments.sql`, `0050_forensic_department_updates.sql`) drafted only, never pushed against a real DB.
- `§7` — Visible error states on failed fetches in `SummaryPage.tsx`, `MonthlyAssessmentSection.tsx`, `AssessmentsPage.tsx`.
- `§8 / §5.6` — Never log student text, remarks, or clinical details in error logs.
- `§9 / §5.8` — Bundled 3-part task; each Part keeps scoped files, independent verification, and separate commit at close-out.
- `§11 / §5.10` — Full `401` / `403` / `200` / `404` evidence required for `/api/monthly-assessments/*`.

## Suggested review tier (set at scoping time)
- High assurance, `high` effort (legacy Opus) — triggers `AGENTS.md §15.2`: ownership/auth routes (`§3`), two ID systems (`§4`), and schema migrations (`§6`).

## Executor
- Direct
- Why: Multi-file TypeScript + SQL + React changes requiring in-loop `typecheck` and PGlite test verification across 3 Parts (`new-task §8a`).
- Antigravity model: n/a for direct
- Execution session: a fresh agent session; session model per the global rules' section for your tool.

## Approval
- Status: DRAFT — not approved. Execution sessions refuse to start while this says DRAFT.
