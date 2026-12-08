# Implementation Plan — Forensic Department Logbook & Monthly Assessment Updates

**Status:** DRAFT — awaiting developer approval  
**Branch / Base:** `forensic_department_elogbook_updates` at `f97d41c`  
**Scope:** Bundled three-part task per `AGENTS.md §9`:
1. **Part 1 — Forensic Logbook Scope, Postings, Conferences & Summary**: Remove clinical cases, procedures, and clinical work from Forensic Medicine; replace the 15 legacy Forensic sections with the Image 1 scope (`Medicolegal Autopsies attended`, `Scene examination / site autopsy`, preserving `legacySections`); add `Interdepartmental` to Forensic postings; add `Workshop` to Conferences/CME; add config-driven `/summary` view & nav entry.
2. **Part 2 — Config-Driven Monthly Assessment (Criteria A–I, 0–4 Scale)**: Add `monthlyAssessment` setting in `department_configs`, `monthly_assessments` Drizzle schema + `0049_monthly_assessments.sql`, `/api/monthly-assessments/*` routes with `AGENTS.md §§3–4, 11` ownership enforcement, cascade cleanup in `hardDeleteUserCascade` & `superadmin` delete, and Faculty/HOD/Student/PrintableLogbook UI replacing the 1–9 Quarterly Appraisal when `monthlyAssessment` is enabled.
3. **Part 3 — Forensic Medicine Department Setup Migration & Verification**: Update `forensic.json`, draft `0050_forensic_department_updates.sql`, update `DepartmentSettings.tsx` / demo parity, and add/update PGlite tests (`forensic-logbook.test.ts`, `monthly-assessments.test.ts`, `migrations.test.ts`, `mirror-cascade-coverage.test.ts`).

**Assumptions & Constraints:**
- Never run `drizzle-kit push`, `drizzle-kit migrate`, `psql`, or any DB-connecting command (`AGENTS.md §6`). Drafted migrations are verified only against in-process PGlite via `tests/migrations.test.ts`.
- All department behavior is configuration-driven (`department_configs.enabledFeatures`, `department_configs.academic_logbook_profile`, `department_catalog`) — zero hardcoded department IDs or names (`AGENTS.md §5`).
- No patient clinical text or leave reasons are logged (`AGENTS.md §8`).
- Existing `academic_logs` rows for Forensic Medicine using any of the 15 prior sections remain readable and valid for display/print via `forensicLogbook.legacySections`.

---

## Part 1 — Forensic Logbook Scope, Postings, Conferences & Summary

### 1.1 Replace Forensic Academic Logbook Sections & Remove Custom Category Nav Override
- **Target:** `lib/api-zod/src/logbook-profiles/forensic.ts:1-254`
- **Changes:**
  - Move the existing 15 sections (`Experience before PG` through `Miscellaneous`) into `legacySections` on `forensicLogbook` so historical `academic_logs` rows still resolve via `academicSectionForRecord` (`lib/api-zod/src/academic-logbook.ts:92-98`).
  - Replace `forensicLogbook.sections` with only the 2 logbook sections from Image 1 that are not already dedicated pages:
    1. `section("Medicolegal Autopsies attended", "PM / Case reference or title", allYears, { name: "Medicolegal Autopsies attended", fields: [{ key: "role", label: "Role", type: "select", options: ["Observed", "Assisted", "Performed"] }, { key: "details", label: "Findings / Notes", type: "textarea", maxLength: 1000 }] })`
    2. `section("Scene examination / site autopsy", "Scene / Site location or case reference", allYears, { name: "Scene examination / site autopsy", fields: [{ key: "examinationType", label: "Type", type: "select", options: ["Scene examination", "Site autopsy", "Exhumation"] }, { key: "details", label: "Findings / Notes", type: "textarea", maxLength: 1000 }] })`
  - Remove `navigationCategories` from `forensicLogbook` (including the stale `{ title: "Clinical Work Logs", href: "/clinical-works" }` link) so `profileNavigation(academicLogbook)` in `artifacts/mockup-sandbox/src/components/layout/AppLayout.tsx:140` returns `null` and the student sidebar renders the standard config-driven links (`/postings`, `/academics`, `/conferences`, `/assessments`, `/summary`, `/milestones`) with Cases, Procedures, and Clinical Work hidden by `enabledFeatures`.
- **Acceptance check:** `academicLogbookForDepartment({ academicLogbookProfile: "forensic" })` returns 2 active sections across years 1–3, no `navigationCategories`, and 15 `legacySections`.

### 1.2 Add `summaryPage` & `monthlyAssessment` Feature Keys to Department Settings Schema
- **Target:** `lib/api-zod/src/department-settings.ts:8-48`
- **Changes:**
  - Add `monthlyAssessment: "hod_only"` and `summaryPage: "hod_only"` to `DEPARTMENT_SETTING_TIERS`.
- **Target:** `artifacts/api-server/src/lib/department-features.ts` (verify `getDepartmentFeatures` returns stored flags cleanly; no hardcoded defaults).
- **Acceptance check:** `tests/department-config-settings.test.ts` and `tests/arogya-department-actions.test.ts` pass with the expanded `DEPARTMENT_SETTING_TIERS`.

### 1.3 Add `"workshop"` Option to Conferences / Workshops / CME Programmes
- **Target:** `lib/db/src/schema/conferences.ts:10`
  - Update Drizzle enum list to `enum: ["conference", "cme", "workshop"] as const` (underlying column in `0013_conferences_extension.sql` is unconstrained `text`, so no SQL DDL alteration is required).
- **Target:** `artifacts/api-server/src/routes/student.ts:2094` and `2728`
  - Update Zod validation from `z.enum(["conference", "cme"])` to `z.enum(["conference", "cme", "workshop"])` on both `POST /:studentId/conference-logs` and `PATCH /:studentId/conference-logs/:logId`.
- **Target:** `artifacts/api-server/src/routes/professor.ts:648-655`
  - Ensure `reviewFlags` and returned `conferenceType` work cleanly for `"workshop"`.
- **Target:** `artifacts/mockup-sandbox/src/components/pages/ConferencesPage.tsx:219-315, 420`
  - Add `<SelectItem value="workshop">Workshop</SelectItem>` in both single-date and date-range conference type `<Select>` inputs, display `"Workshop"` badge/cell text when `log.conferenceType === "workshop"`, and update field/page copy from `"Conference/CME"` to `"Workshop / Conference / CME"` where appropriate.
- **Target:** `artifacts/mockup-sandbox/src/components/ProfessorPortal.tsx:824`
  - Render `"Workshop"` when `currentItem.conferenceType === "workshop"`.
- **Target:** `artifacts/mockup-sandbox/src/components/pages/PrintableLogbook.tsx` (Conferences section)
  - Format `"workshop"` cleanly as `"Workshop"`.
- **Acceptance check:** Student can submit, edit, and view a `"workshop"` entry on `/conferences`; invalid types still return `400`.

### 1.4 Add Config-Driven `/summary` Page & Sidebar Entry
- **Target (new file):** `artifacts/mockup-sandbox/src/components/pages/SummaryPage.tsx:1`
  - New component `SummaryPage` gated by `summaryPage` (`FeatureGate requires="summaryPage"`).
  - Fetches `/api/students/${user.studentProfileId}/logs`, `/api/students/${user.studentProfileId}/postings`, `/api/students/${user.studentProfileId}/assessments`, `/api/students/${user.studentProfileId}/thesis`, `/api/students/${user.studentProfileId}/certifications`, and (when `features.monthlyAssessment`) `/api/monthly-assessments/mine`.
  - Shows visible error state with retry if any fetch fails (`AGENTS.md §7`).
  - Summarizes counts (total, verified, pending) across only enabled sections: Postings (grouped by posting name such as Forensic Science Laboratory, Finger Print Bureau, Chemical Examiners Laboratory, Interdepartmental), Academic / Forensic Logbook sections (`Medicolegal Autopsies attended`, `Scene examination / site autopsy`, plus any legacy sections with entries), Workshop / Conferences / CME programmes, Assessments / Monthly Assessments, Thesis & Certifications — omitting Cases, Procedures, and Clinical Work when hidden/disabled.
  - Includes a `Print / Save as PDF` button opening `/print`.
- **Target:** `artifacts/mockup-sandbox/src/App.tsx:486-507`
  - Add `<Route path="/summary">{() => <FeatureGate requires="summaryPage"><SummaryPage /></FeatureGate>}</Route>`.
- **Target:** `artifacts/mockup-sandbox/src/components/layout/AppLayout.tsx:200-233`
  - When `features.summaryPage` is `true`, add `{ title: "Summary", icon: FileText, href: "/summary" }` to the Student sidebar navigation (respecting `applyNavOrder`).
  - Update `assistantWorkflowForPath` (`AppLayout.tsx:240-250`) if needed (`"/summary": "dashboard"`).
- **Acceptance check:** When `summaryPage: true` and `hideCaseLogs: true, hideProcedureLogs: true, clinicalWorks: false`, Student sidebar shows Dashboard, Postings, Academic Activities, Conferences, Assessments, Summary, and Milestones/Certifications — with zero Cases, Procedures, or Clinical Work links.

### 1.5 Update `forensic.json` Department Template
- **Target:** `artifacts/api-server/scripts/department-templates/forensic.json:1-47`
- **Changes:**
  - `features`: `{ "hideCaseLogs": true, "hideProcedureLogs": true, "clinicalWorks": false, "radiologyFields": false, "attendedConferences": true, "conferenceLevels": true, "monthlyAssessment": true, "summaryPage": true }`
  - `catalog`: keep postings `"Forensic Science Laboratory"`, `"Finger Print Bureau"`, `"Chemical Examiners Laboratory"`, and add `{ "kind": "posting", "name": "Interdepartmental" }`; remove `clinical_work_category` entries (`Medicolegal autopsy`, `Site autopsy / Scene examination`, `Exhumation`).
  - Note: Check `departmentTemplateSchema` in `artifacts/api-server/src/lib/department-template.ts` (`studentNavOrder` is currently inside `layout`; keep `features` boolean-only in `forensic.json` or support optional `studentNavOrder` if needed).
- **Acceptance check:** `forensic.json` passes `departmentTemplateSchema.safeParse(...)`.

---

## Part 2 — Config-Driven Monthly Assessment (Criteria A–I, 0–4 Scale)

### 2.1 Shared Zod Contract & Criteria Definition
- **Target (new file):** `lib/api-zod/src/monthly-assessments.ts:1`
- **Target:** `lib/api-zod/src/index.ts:1-20` (re-export `./monthly-assessments.js`)
- **Contract:**
  - Export `MONTHLY_ASSESSMENT_CRITERIA` (exact wording from Image 2):
    - `A`: `attitudeScore` — `"Attitude"`
    - `B`: `conductScore` — `"Conduct"`
    - `C`: `integrityWorkingPotentialScore` — `"Integrity and working potential"`
    - `D`: `interactionSupportingStaffScore` — `"Interaction with supporting staff"`
    - `E`: `interactionFacultyScore` — `"Interaction with faculty"`
    - `F`: `groupWorkingPotentialScore` — `"Group working potential"`
    - `G`: `dependentInWorkScore` — `"Dependent in work"`
    - `H`: `participationDepartmentWorkScore` — `"Participation in department work"`
    - `I`: `communicationSkillScore` — `"Communication skill"`
  - Export `MONTHLY_ASSESSMENT_SCALE` (exact wording & numbers from Image 3):
    - `0`: `"Poor"`
    - `1`: `"Satisfactory"`
    - `2`: `"Good"`
    - `3`: `"Very Good"`
    - `4`: `"Excellent"`
  - Export `monthlyAssessmentScoreSchema = z.number().int().min(0).max(4)`.
  - Export `monthlyAssessmentCreateSchema` (`month`: 1–12, `year`: 2000–2200, `assessmentDate`: `YYYY-MM-DD`, all 9 score keys, optional `remarks` max 2000 chars) and `monthlyAssessmentPatchSchema` (partial of scores, `assessmentDate`, `remarks`).

### 2.2 Drizzle Schema & Drafted SQL Migration `0049_monthly_assessments.sql`
- **Target (new file):** `lib/db/src/schema/monthly_assessments.ts:1`
- **Target:** `lib/db/src/schema/index.ts:1-35` (export `./monthly_assessments.js`)
- **Target (new file):** `lib/db/migrations/0049_monthly_assessments.sql:1`
- **Target:** `lib/db/src/migrations.ts:35` (register `"0049_monthly_assessments.sql"`)
- **Schema (`monthly_assessments` table):**
  - `id`: `uuid("id").primaryKey().defaultRandom()`
  - `studentId`: `integer("student_id").notNull().references(() => studentsTable.id)`
  - `evaluatorId`: `integer("evaluator_id").notNull().references(() => usersTable.id)`
  - `month`: `integer("month").notNull()` (`CHECK (month BETWEEN 1 AND 12)`)
  - `year`: `integer("year").notNull()` (`CHECK (year BETWEEN 2000 AND 2200)`)
  - `assessmentDate`: `date("assessment_date", { mode: "string" }).notNull()`
  - 9 integer columns (`attitude_score`, `conduct_score`, `integrity_working_potential_score`, `interaction_supporting_staff_score`, `interaction_faculty_score`, `group_working_potential_score`, `dependent_in_work_score`, `participation_department_work_score`, `communication_skill_score`), all `NOT NULL` with `CHECK (col BETWEEN 0 AND 4)`
  - `remarks`: `text("remarks")`
  - `createdAt`: `timestamp("created_at").defaultNow().notNull()`
  - `updatedAt`: `timestamp("updated_at").defaultNow().notNull()`
  - Unique index `monthly_assessments_student_month_year_unique` on `(student_id, month, year)`.
- **Migration Rollback & Recovery (`AGENTS.md §6`, `spec-planner §5`):**
  - **Compatibility:** Purely additive table creation (`CREATE TABLE IF NOT EXISTS`); zero impact on existing tables (`appraisals`, `assessments`).
  - **When to invoke rollback:** If `0049_monthly_assessments.sql` fails mid-execution (transactional DDL rolls back automatically in `src/migrate.ts`), or if the feature must be reverted before any production monthly assessment rows are created (or after backing up rows).
  - **Rollback steps:** Verify row count (`SELECT count(*) FROM public.monthly_assessments;`), export backup if non-zero (`pg_dump -t public.monthly_assessments`), then `DROP TABLE IF EXISTS public.monthly_assessments;` and delete its ledger row from `elogbook_migrations` (developer-only).

### 2.3 API Routes `/api/monthly-assessments` & Cascade Deletions
- **Target (new file):** `artifacts/api-server/src/routes/monthly-assessments.ts:1`
- **Target:** `artifacts/api-server/src/routes/index.ts:50` (mount `router.use("/monthly-assessments", monthlyAssessmentsRouter)`)
- **Authorization & Scoping (`AGENTS.md §§3–4, 11`):**
  - Middleware: `router.use(requireAuth, requireRole(["student", "professor", "hod"]), requireDepartment)`.
  - `GET /students` (`professor`, `hod`): lists approved students in `req.user.departmentId`.
  - `GET /mine` (`student`): resolves `studentsTable.id` from `req.user.id` (`404` if no student profile), returns own monthly assessments ordered by `year ASC, month ASC`.
  - `GET /students/:studentId` (`professor`, `hod`): resolves student via `findStudent(studentId)` (`404` if missing), enforces `callerCanAccessStudent` (`403` on cross-department), returns list ordered by `year ASC, month ASC`.
  - `POST /students/:studentId` (`professor`, `hod`): validates body via `monthlyAssessmentCreateSchema`; resolves student (`404` if missing); enforces `callerCanWriteForStudent` (only assigned mentor professor or same-dept HOD -> `403` otherwise); verifies department `enabledFeatures.monthlyAssessment === true` via `getDepartmentFeatures` (`403` if disabled); checks `(studentId, month, year)` uniqueness (`409` on duplicate); sets `evaluatorId = req.user.id` server-side; returns `201`.
  - `PATCH /students/:studentId/:id` (`professor`, `hod`): validates UUID `id` (`400`); checks record exists for `studentId` (`404` if missing); enforces `callerCanWriteForStudent` and (for professor) `record.evaluatorId === req.user.id` (`403` otherwise); updates scores/`assessmentDate`/`remarks`; returns `200`.
  - `DELETE /students/:studentId/:id` (`professor`, `hod`): same `404`/`403` checks; deletes record; returns `200`.
  - Never log student/remark text in `req.log.error` (`AGENTS.md §8`).
- **Cascade Cleanup Targets:**
  - `artifacts/api-server/src/lib/hard-delete-user.ts:86, 159`: delete `monthlyAssessmentsTable` rows where `studentId` (student role) or `evaluatorId` (professor role).
  - `artifacts/api-server/src/routes/superadmin.ts:738`: add `monthly_assessments` entry to `checkedTables` (`uFields: [monthlyAssessmentsTable.evaluatorId]`, `sFields: [monthlyAssessmentsTable.studentId]`).

### 2.4 Frontend UI: Monthly Assessment Form, Matrix Table, Student View & Printable View
- **Target (new file):** `artifacts/mockup-sandbox/src/components/MonthlyAssessmentSection.tsx:1`
  - Faculty/HOD entry & review component:
    - Student selector, Month selector (Jan–Dec), Year input, Assessment date input, 9 criteria rows (`A`–`I`) with 0–4 selector (`0 · Poor`, `1 · Satisfactory`, `2 · Good`, `3 · Very Good`, `4 · Excellent`), optional remarks, Save button.
    - Displays the **Month-by-Month Evaluation Matrix** (matching Image 2 & 3: criteria A–I as rows, recorded months as columns e.g. `SEPT. 2026`, `OCT. 2026`, score per cell, `Total / 36` row, `Assessor` initials/name footer, and scale legend `0 Poor · 1 Satisfactory · 2 Good · 3 Very Good · 4 Excellent`).
    - Supports editing or deleting an existing month's record inline/via modal when authorized, and shows clear error states with Retry when API calls fail (`AGENTS.md §7`).
- **Target:** `artifacts/mockup-sandbox/src/components/ProfessorPortal.tsx:179-182, 1188` (and mentee inspector Assessments tab around `1985`)
  - Read `const monthlyAssessmentEnabled = Boolean(config?.enabledFeatures?.monthlyAssessment);`.
  - In the `assessments` tab (`ProfessorPortal.tsx:1188`), render `<MonthlyAssessmentSection />` when `monthlyAssessmentEnabled` is `true`, and hide `<QuarterlyAppraisalSection />` (replacing the 1–9 Quarterly Appraisal when enabled).
  - In the mentee detail dialog's Assessments tab, load and display the student's Monthly Assessment matrix when `monthlyAssessmentEnabled` is `true`.
- **Target:** `artifacts/mockup-sandbox/src/components/pages/AssessmentsPage.tsx:30-150`
  - When `config?.enabledFeatures?.monthlyAssessment` is `true`, fetch `/api/monthly-assessments/mine` and render the Monthly Evaluation matrix (A–I across months, 0–4 scale legend, Total/36, Assessor initials/name) in place of the 1–9 Quarterly Appraisal section (showing legacy `appraisals` only if `appraisals.length > 0`).
- **Target:** `artifacts/mockup-sandbox/src/lib/printable-logbook.ts:8-60` and `artifacts/mockup-sandbox/src/components/pages/PrintableLogbook.tsx:623-630`
  - Fetch `/api/monthly-assessments/mine` (when `monthlyAssessment` is enabled or gracefully in `loadPrintableRecord`) and render the Monthly Evaluation matrix in `PrintableLogbook.tsx`.
- **Target:** `artifacts/mockup-sandbox/src/lib/demoDepartments.ts` & `demoData.ts`
  - Handle `/api/monthly-assessments/*` in demo mode cleanly so interactive demo works for Forensic Medicine without failing requests.

---

## Part 3 — Forensic Medicine Department Migration, Settings & Verification

### 3.1 Drafted SQL Migration `0050_forensic_department_updates.sql`
- **Target (new file):** `lib/db/migrations/0050_forensic_department_updates.sql:1`
- **Target:** `lib/db/src/migrations.ts:36` (register `"0050_forensic_department_updates.sql"`)
- **Behavior (guarded & idempotent):**
  - Matches real non-test Forensic Medicine source departments at `kannur-medical-college` (or departments already configured with `academic_logbook_profile = 'forensic'` and `is_test = false` and `config_source_department_id IS NULL` — guarded so mirrors inherit via `resolveConfigDepartmentId` and no unrelated department is modified).
  - Upserts `department_configs.enabled_features` merging:
    - `"hideCaseLogs": true`
    - `"hideProcedureLogs": true`
    - `"clinicalWorks": false`
    - `"attendedConferences": true`
    - `"conferenceLevels": true`
    - `"monthlyAssessment": true`
    - `"summaryPage": true`
    - `"studentNavOrder": ["/academics", "/postings", "/conferences", "/assessments", "/summary", "/milestones"]`
  - Ensures `academic_logbook_profile = 'forensic'`.
  - Ensures `department_catalog` (`kind = 'posting'`) includes `"Forensic Science Laboratory"`, `"Finger Print Bureau"`, `"Chemical Examiners Laboratory"`, and `"Interdepartmental"` (`ON CONFLICT DO NOTHING` / idempotent).
  - Clears `required_cases` / `required_procedures` if `NULL` or keeps historical logs intact without deleting student rows.
- **Migration Rollback & Recovery (`AGENTS.md §6`, `spec-planner §5`):**
  - **Compatibility:** Non-destructive config flag merge and catalog insert; historical `case_logs`, `procedure_logs`, `clinical_work_logs`, and `academic_logs` rows are preserved untouched.
  - **Rollback steps:** Snapshot the affected `department_configs.enabled_features` JSONB before applying; to roll back, restore prior `enabled_features` keys (`hideCaseLogs`, `hideProcedureLogs`, `clinicalWorks`, `monthlyAssessment`, `summaryPage`, `studentNavOrder`) and remove the added `Interdepartmental` posting row if unused.

### 3.2 Expose `monthlyAssessment` & `summaryPage` in `DepartmentSettings.tsx` (or HOD Feature Toggles) & Demo Parity
- **Target:** `artifacts/mockup-sandbox/src/components/DepartmentSettings.tsx` (confirm `hideCaseLogs`, `hideProcedureLogs`, `!clinicalWorks` properly hide Case categories, Procedures, Competency levels, Clinical work, and their target totals — lines `253-286` already gate them! Check if `monthlyAssessment` toggle should be visible in Settings or DemoDepartmentCustomizer — `DemoDepartmentCustomizer.tsx:124` automatically picks up keys from `DEPARTMENT_SETTING_TIERS`).

### 3.3 Comprehensive Automated Tests (In-Process PGlite, `DATABASE_URL` Unset)
- **Target:** `artifacts/api-server/tests/forensic-logbook.test.ts:1-202`
  - Update assertions for the 2 active Forensic sections (`Medicolegal Autopsies attended`, `Scene examination / site autopsy`), absence of `navigationCategories`, preservation of 15 `legacySections` for reading historical entries, `forensic.json` validation (`hideCaseLogs: true`, `hideProcedureLogs: true`, `clinicalWorks: false`, `monthlyAssessment: true`, `summaryPage: true`, `Interdepartmental` posting), and conference `"workshop"` creation/PATCH tests.
- **Target (new file):** `artifacts/api-server/tests/monthly-assessments.test.ts:1`
  - Full `AGENTS.md §11` access-control matrix with individual `401` (unauthenticated), `403` (resident write, wrong-dept professor, same-dept non-mentor professor, disabled `monthlyAssessment` flag), `200`/`201` (mentor professor & HOD write/read, student `/mine` read, `PATCH`, `DELETE`), `404` (nonexistent student/record), `409` (duplicate student+month+year), score bounds validation (`0–4` accepted, `-1` and `5` rejected with `400`), and mirror inheritance test.
- **Target:** `artifacts/api-server/tests/migrations.test.ts:59` (and add `0049`/`0050` tests)
  - Update migration ledger count assertion (`47` -> `49`), verify `monthly_assessments` table & constraints, and test `0050_forensic_department_updates.sql` idempotency and scoping guards.
- **Target:** `artifacts/api-server/tests/mirror-cascade-coverage.test.ts`
  - Include `monthlyAssessmentsTable` in mirror cascade & hard-delete coverage.
- **Verification Commands (run in execution session, `DATABASE_URL` unset):**
  - `pnpm run typecheck`
  - `pnpm --dir artifacts/api-server exec tsx --tsconfig tests/tsconfig.json --test tests/migrations.test.ts`
  - `pnpm --dir artifacts/api-server exec tsx --tsconfig tests/tsconfig.json --test tests/forensic-logbook.test.ts tests/monthly-assessments.test.ts`
  - `pnpm --dir artifacts/api-server test`
  - `pnpm --dir artifacts/mockup-sandbox run build`
