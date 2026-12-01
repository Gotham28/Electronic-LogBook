# Handoff — Psychiatry Task 3: sign-off workflow (dispatches 01–03)

Branch: `feat/psychiatry-signoff-workflow` in `D:\Electronic-LogBook-main\.claude\worktrees\psychiatry-signoff-output-d3601d` (base `36e8984`).

## Dispatches 01–02 (core workflow)
- Schema & migration: `lib/db/migrations/0043_psychiatry_signoff_workflow.sql:1-39`, `lib/db/src/migrations.ts:30`, `lib/db/src/schema/psychiatry.ts:16,23-24,39-45`, `artifacts/api-server/tests/migrations.test.ts:16,186-236`.
- Shared rules & helper: `lib/api-zod/src/psychiatry-workspace.ts:60-61,94,103,118,150-153,182`; `artifacts/api-server/src/lib/psychiatry-unit-chiefs.ts:4-21`.
- Routes & tests: `artifacts/api-server/src/routes/psychiatry.ts:53-94,124-197,231-264,282-438,458-470`; `student.ts:1588-1611,2115-2235`; `tests/psychiatry-workspace.test.ts:1504-2029`.
- Client & docs: `PsychiatryUnitChiefs.tsx:14-175`, `PsychiatryWorkspace.tsx:55-57,129-141,362,468,518-567,797,857-938`, `PsychiatryShortCasesPage.tsx:135,205,242-247,299`, `docs/DEPARTMENT_ONBOARDING.md:124`.

## Fix round 1 (dispatch 03)
- **M1/M2**: `0043_psychiatry_signoff_workflow.sql:20-21,28,30-31,37-38` & `schema/psychiatry.ts:16,23,40,42-43` set `CASCADE` on unit-chief `department_id`/`user_id` and `SET NULL` on `updated_by`/`consultant_id`/`previous_verified_by`. Tests: `hard-delete.test.ts:244-288`, `mirror-department.test.ts:294-391`.
- **M3/M4**: `PsychiatryWorkspace.tsx:678` prints `customFields?.psychiatryConsultantName ?? supervisorName`; `:713` maps `reviewerId` to `consultantName ?? reviewerName` and labels `psy-month` as `"Verifier"`.
- **M5 (pushback + test)**: `student.ts:2187-2191` already matches `res.json` `reviewedAt` (`logs.ts:164`) via `.toISOString()`; earlier log lines 64 vs 68 differed because `createdAt` used PG `DEFAULT now()` session TZ while `reviewedAt` was UTC. Asserted strict equality at `psychiatry-workspace.test.ts:1946-1947`.
- **M6**: `student.ts:2226` nulls `reviewedBy`/`reviewedAt` only when `isShortCase && currentLog.status === "verified"`. Rejected short-case test: `psychiatry-workspace.test.ts:1965-1987`.
- **M7**: `psychiatry-workspace.test.ts:1532-1534` (`GET /faculty` cross-dept), `:1542` (`PATCH /unit-chiefs` cross-dept), `:1604-1611` (`GET /reviews`), `:1795-1828` (`POST`/`PATCH psy-intervention` + month reset), `:1854-1865` (`PATCH psy-month/:id`).
- **m1**: missing-chief `409` on edit tests at `psychiatry-workspace.test.ts:1589-1594` (long) & `:2006-2028` (short); comment message asserted at `:1734-1747`.
- **m4**: `student.ts:2155-2182` sets `supervisorId` to `changes.supervisorId ?? stored psychiatryConsultantId ?? currentLog.supervisorId` and drops unit/consultant snapshot when `unit` is absent; test at `psychiatry-workspace.test.ts:1989-2004`.
- **m7**: `PsychiatryUnitChiefs.tsx:130` adds `aria-label={`${unit} chief`}`; `psychiatry-workspace.ts:118` labels `psy-month` `reviewerId` `"Verifier (faculty)"`.
- **m8**: `psychiatry-workspace.test.ts:24` removes `"PUT"` from `evidence()` method union.

## Pushback & scope notes
- M2 non-mirror: `superadmin.ts:881-888` catches `23503` as `409` (not `500`) and consultant/previous-verifier IDs are same-department, though 0043 `ON DELETE` rules prevent FK errors on all deletes.
- M7 `POST /entries/psy-intervention`: derives `studentId` from `req.user` (`psychiatry.ts:278`), so same-dept wrong-owner `403` is N/A (creates own entry -> `201`); role `403` logged.
- Dispatch 02 coordinator-authorized expansions: `0043` in `migrations.ts:30`, `PATCH /unit-chiefs`, and client prefill/`Retry` handling.

## Skipped
- All shell, git, DB, typecheck, test, and browser runs skipped per no-shell sandbox constraint; coordinator runs verification.
