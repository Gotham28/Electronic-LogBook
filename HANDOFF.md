# Handoff: Kozhikode Microbiology layout (2026-12-08). Review round 1 fix done; re-review verdict accept, developer accepted 2026-12-09 ("Yes, as recommended"). Branch `feat/kozhikode-microbiology-layout`, base `2965d4d`.

## Changed
- `artifacts/api-server/scripts/department-templates/kozhikode-microbiology-nmc.json`: rewritten. Target `Govt. Medical College Kozhikode` / `Microbiology` / `MIC`; 34 postings; 0 procedures; 24 logbook sections; no `academic` entries; flags `procedureExperience: false`, `postingOtherOption`, `logbookRelatedPages`; posting wording "Laboratory / Department"; menu order without `/cases` and `/procedures`. Case fields, case category and competency levels unchanged.
- `artifacts/api-server/src/lib/department-template.ts`: optional `layout.logbookSections` (max 200, unique values, known group), additive insert with `onConflictDoNothing`, `layoutAdded.logbookSections`.
- `artifacts/api-server/src/lib/academic-logbook.ts` (scope amendment): when the config sets `logbookRelatedPages` and there is no built-in profile, the logbook groups carry `relatedPages`: Practicals & Postings → `/postings` (the department's `nav.postings` wording; omitted when `hidePostings`); Research & Events → `/thesis`, `/conferences` (when `attendedConferences`); Assessments & Appraisal → `/assessments`. Without the flag nothing changes. No schema change.
- `artifacts/api-server/scripts/apply-department-template.ts`: prints the section count.
- `artifacts/api-server/tests/department-template.test.ts`: 4 new tests; the layout test updated for the new college name, sections, dry-run rollback, an HOD edit surviving re-apply, and the links.
- `docs/DEPARTMENT_ONBOARDING.md` §4: one bullet.
- `CURRENT_TASK.md`: blockers answered, scope amendment (it was already modified by planning; the developer applied the `Sonnet direct` line). `HANDOFF.md`: this report.

## Verification (DATABASE_URL unset, PGlite, real repo files)
- `pnpm run typecheck`: exit 0 (api-server, mockup-sandbox, scripts: Done).
- `pnpm --dir artifacts/api-server exec tsx --tsconfig tests/tsconfig.json --test --test-concurrency=1 tests/department-template.test.ts`: exit 0.
  ```
  ✔ the radiology template matches the requested lists
  ✔ a template whose schedule names a posting it does not define is rejected
  ✔ a dry run reports the changes and saves nothing
  ✔ applying merges flags without dropping existing ones and loads the catalog and schedule
  ✔ applying a template sets the department totals from its targets
  ✔ applying twice changes nothing more
  ✔ a single flag can be set for another department, keeping its other flags
  ✔ a wrong expected name aborts and changes nothing
  ✔ a test department that mirrors another is refused
  ✔ a nonexistent department is refused
  ✔ the Kozhikode Microbiology template follows the paper PG log book
  ✔ a template section with an unknown navigation group is rejected
  ✔ a template with a duplicate section value is rejected
  ✔ the NMC layout is exclusive to real Kozhikode Microbiology and inherited by its linked test workspace
  ✔ a department with its own sections gets no record-page links unless its configuration asks
  ℹ tests 15  ℹ pass 15  ℹ fail 0
  ```
- `pnpm --dir artifacts/api-server test`: tests 651, suites 29, pass 651, fail 0, exit 0.
- Brand scan (`check_brand.py` on the six changed code, template and docs files): exit 0. `git diff --check`: exit 0.
- §11 four-case evidence: not applicable (no ownership or authorization change).

## Browser check (Brave, `localhost:5173`, in-memory fixture API on `127.0.0.1:3000` with the real template applied)
Signed in as a synthetic resident and accepted the app's disclaimer for that fixture account.
- Sidebar: Dashboard, Certifications, Teaching & Learning, Practicals & Postings, Research & Events, Assessments & Appraisal, Daily Record & Attendance.
- Group links shown: "Postings & District Residency"; "Thesis", "CME and Conferences"; "Assessments". The postings link was followed and opens Postings.
- Posting list: the 34 entries plus "Other". Teaching Assignment form: Topic, required Batch.
- Not checked: mobile width, faculty and HOD views, submitting an entry, the other three links' destinations.

## For the reviewer / developer
- Case Logs and Procedure Logs have no link in the grouped menu (not among the four asked for), although the template still adds case fields and a case category, and the dashboard still shows their cards.
- Research & Events and Assessments & Appraisal hold links only. Their "Add log entry" button opens a form with no section to choose.
- The app lists postings alphabetically, not in the book's order (existing behaviour of the catalog route).
- Certifications sits above the logbook groups: `studentNavOrder` now matches only `/certifications` (and `/attendance`).
- Seeded sections have no `academic` catalog row (per design).
- Section title uses the book's "District Residency Programme (DRP)"; the posting row uses the design's "District Residency Programme".
- Follow-up (out of scope): Biodata and "Experience before joining PG course" profile fields.

## Process notes
- `git status` shows `artifacts/mockup-sandbox/src/.generated/mockup-components.ts` as modified: the dev server rewrote its line endings. No content change; do not stage it.
- The guard hook first blocked the template and CLI script (`Direct` vs `Sonnet direct`). It also allows `api-server/src/` and `tests/` for any task, and blocks `.ai-state/`, so blockers were recorded in `CURRENT_TASK.md`.
- `AGENTS.md` §14.1 says Claude does not write implementation code here; this task names a direct executor.
- The first test-file edit was made by a Python script through Bash, before any block (an allowed path).
- §1: no `git checkout main` / pull (worktree); `git fetch origin main`, 0 ahead and 0 behind. The tree was already dirty (`CURRENT_TASK.md`).

## Commands
Git: `status`, `stash list`, `branch --show-current`, `log` (several), `fetch origin main`, `rev-parse`, `rev-list --left-right --count`, `check-ignore`, `diff` (`--stat`, `--check`, `--cached`, `--no-index`), `update-index --refresh`. Setup: `pnpm install --frozen-lockfile --prefer-offline` (513 reused, 0 downloaded). Checks: the typecheck, test and brand-scan commands above, also run during development with a test-only preload serving a scratchpad template; `pnpm --dir artifacts/api-server exec tsx <scratchpad>/nav-check.mts`; `... exec tsx --tsconfig tests/tsconfig.json <scratchpad>/mic-fixture.mts` (stopped afterwards); preview `admin-portal` (stopped); `Get-NetTCPConnection`, `Test-Path`, `Get-ChildItem`, `Select-String` lookups. No command connected to a real database.

Stashes (untouched): `stash@{0}: On feat/psychiatry-form-revisions: backup: checkout cleanup before Mochi voice investigation (2026-12-03)`; `stash@{1}: On main: backup: superseded seven-part UI task (pre-PR#188 revision) 2026-11-28`.

Review tier: Standard, medium (direct executor; unratcheted). Note for the reviewer: `academic-logbook.ts` was added to scope during execution.

## Review round 1 (2026-12-08)
Finding verified against the baseline: re-apply compared the whole snapshot there, and the new test skipped `config` and `schedule`. Fix, in `tests/department-template.test.ts`: `assert.deepEqual(reapplied, edited)` replaces the four per-table assertions; the HOD name and revision assertions stay. No other code changed. `mockup-components.ts` stays unstaged.
The sections above describe the first round. Raw output below, with `DATABASE_URL` unset. Brand scan on the test file: exit 0, no output.

### pnpm run typecheck (exit 0)
~~~~text
$ pnpm run typecheck:libs && pnpm -r --filter "./artifacts/**" --filter "./scripts" --if-present run typecheck
$ tsc --build
Scope: 3 of 8 workspace projects
artifacts/api-server typecheck$ tsc -p tsconfig.json --noEmit
scripts typecheck$ tsc -p tsconfig.json --noEmit
artifacts/mockup-sandbox typecheck$ tsc -p tsconfig.json --noEmit
scripts typecheck: Done
artifacts/api-server typecheck: Done
artifacts/mockup-sandbox typecheck: Done

~~~~

### department-template tests (exit 0)
~~~~text
✔ the radiology template matches the requested lists (3255.4427ms)
✔ a template whose schedule names a posting it does not define is rejected (0.8647ms)
✔ a dry run reports the changes and saves nothing (128.6839ms)
✔ applying merges flags without dropping existing ones and loads the catalog and schedule (89.8859ms)
✔ applying a template sets the department totals from its targets (8.7599ms)
✔ applying twice changes nothing more (61.1458ms)
✔ a single flag can be set for another department, keeping its other flags (4.7681ms)
✔ a wrong expected name aborts and changes nothing (2.0299ms)
✔ a test department that mirrors another is refused (2.6385ms)
✔ a nonexistent department is refused (1.1696ms)
✔ the Kozhikode Microbiology template follows the paper PG log book (6.5916ms)
✔ a template section with an unknown navigation group is rejected (2.543ms)
✔ a template with a duplicate section value is rejected (1.5048ms)
✔ the NMC layout is exclusive to real Kozhikode Microbiology and inherited by its linked test workspace (249.8281ms)
✔ a department with its own sections gets no record-page links unless its configuration asks (10.0668ms)
ℹ tests 15
ℹ suites 0
ℹ pass 15
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 8429.1366

~~~~

### git diff --check (exit 0)
~~~~text
warning: in the working copy of 'CURRENT_TASK.md', LF will be replaced by CRLF the next time Git touches it
warning: in the working copy of 'HANDOFF.md', LF will be replaced by CRLF the next time Git touches it
warning: in the working copy of 'artifacts/api-server/scripts/department-templates/kozhikode-microbiology-nmc.json', LF will be replaced by CRLF the next time Git touches it
warning: in the working copy of 'artifacts/mockup-sandbox/src/.generated/mockup-components.ts', LF will be replaced by CRLF the next time Git touches it

~~~~

### pnpm --dir artifacts/api-server test (exit 0)
The per-test lines (about 1,950) were trimmed at close-out; the summary block is unchanged.
~~~~text
$ tsx --tsconfig tests/tsconfig.json --test --test-concurrency=1 tests/*.test.ts
ℹ tests 651
ℹ suites 29
ℹ pass 651
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 766742.8762
~~~~

## Re-review (2026-12-09)
Four lenses at the Standard tier: accept, no blocking findings. Coordinator's own run, `DATABASE_URL` unset: typecheck exit 0; department-template tests 15/15; full suite 651/651 (`ℹ duration_ms 973576.4672`).
