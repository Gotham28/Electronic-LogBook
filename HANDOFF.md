# Handoff: R8 department setup (Parts a–d)

Branch: `claude/mobile-r8-dept-setup-7d78b6` (worktree `D:\Electronic-LogBook-main\.claude\worktrees\mobile-r8-dept-setup-7d78b6`, pinned base `66e9ae355318aad1097e8eba2c3755a61ed9c0da` per `CURRENT_TASK.md:14-17`).
Executed using file-reading and file-editing tools only (shell tools disabled by sandbox constraint).

## What changed, per file, and why

### Part a — provisioning copy
- `artifacts/api-server/src/lib/department-provisioning.ts`:
  - `L6`: imported `departmentLabelOverridesTable` from `@workspace/db`.
  - `L50-51, L56-57`: added `caseLogFields: sourceConfig.caseLogFields` and `academicLogbookProfile: sourceConfig.academicLogbookProfile` to both `.values({...})` and `onConflictDoUpdate` `set: {...}` in `provisionDepartment`'s copy block so copied departments inherit case custom fields and academic logbook profile.
  - `L68-74`: after copying `departmentLogbookSectionsTable`, queried `departmentLabelOverridesTable` (`key` and `value` only) for `source.id` and inserted them for `department.id` when `labelOverrides.length > 0`. `updatedBy` is omitted (`null`) to avoid copying a `usersTable.id` from the source department (`AGENTS.md §4`); `revision` and `updatedAt` take table defaults. No other function or lines in `department-provisioning.ts` were modified.
- `artifacts/api-server/tests/superadmin.test.ts`:
  - `L4-5`: added `departmentLabelOverridesTable` to the existing `./database.js` import (`artifacts/api-server/tests/tsconfig.json:5` aliases `@workspace/db` to `./database.ts`) and imported `isDepartmentLabelKey` from `@workspace/api-zod`.
  - `L135-190`: extended the `"Copied Settings Department"` test to seed `caseLogFields` (`short_note`), `academicLogbookProfile: "physiology"`, and a `"postings.unitTitle"` `department_label_overrides` row with `updatedBy: adminAccount.id` on `departmentIds[0]`; asserted the copy matches `caseLogFields` and `academicLogbookProfile`, has one override row with matching `key`/`value` and `updatedBy === null`, and is unaffected by a later source override edit; restored `requiredCases`, `caseLogFields`, and `academicLogbookProfile` and deleted the source override row afterwards.

### Part b — template `academicLogbookProfile`
- `artifacts/api-server/src/lib/academic-logbook.ts`:
  - `L10`: exported `academicLogbookProfileIds = profiles.map((p) => p.id)` with no behaviour change.
- `artifacts/api-server/src/lib/department-template.ts`:
  - `L12`: imported `academicLogbookProfileIds` from `./academic-logbook.js`.
  - `L46`: added optional `academicLogbookProfile` refined against `academicLogbookProfileIds` (`"Unknown academic logbook profile"`) to `departmentTemplateSchema`.
  - `L87`: added `academicLogbookProfile?: { before: string | null; after: string | null }` to `ApplyTemplateResult`.
  - `L128-140`: selected `academicLogbookProfile` in `configQuery` and, before any write inside `db.transaction`, threw `Department ${departmentId} already uses the "${existingProfile}" academic logbook profile, not "${requestedProfile}". Nothing was changed.` when the template names a profile and `existingProfile !== null && existingProfile !== requestedProfile` (fails closed for both dry runs and `--apply`).
  - `L151-166, L221-229`: applied `profileUpdate` in both `tx.update` and `tx.insert` branches only when `existingProfile === null`, kept existing equal profile unchanged, and populated `result.academicLogbookProfile` only when the template names a profile.
- `artifacts/api-server/scripts/apply-department-template.ts`:
  - `L59-61`: printed `Academic logbook profile: ${result.academicLogbookProfile.before ?? "none"} → ${result.academicLogbookProfile.after ?? "none"}` when `result.academicLogbookProfile` is present.
- `artifacts/api-server/tests/department-template.test.ts`:
  - `L326-401`: added tests verifying (i) unknown profile id rejection and `"physiology"`/`"forensic"` acceptance in `departmentTemplateSchema`; (ii) setting `"physiology"` on both no-config-row (insert) and null-config-row (update) departments with dry-run rollback; (iii) no-op on second apply (and omission of `result.academicLogbookProfile` when template omits profile); (iv) throw with flags and catalog unchanged when applying `"forensic"` to a `"physiology"` department in both dry-run and apply modes.

### Part c — flag-driven Psychiatry tab
- `artifacts/mockup-sandbox/src/components/DepartmentSettings.tsx`:
  - `L251`: replaced the `data.department.code ... "PSY"` / `/psychiatry/i` name match with `const hasPsychiatrySettings = features.psychiatryWorkspace === true;`. Confirmed `features` is `data.config?.enabledFeatures ?? {}` typed as `Record<string, boolean>` via `DepartmentConfig` (`artifacts/mockup-sandbox/src/lib/department-context.tsx:20`), requiring no type changes elsewhere. No other line in `DepartmentSettings.tsx` was modified.
- **R0 guard-list finding**:
  - `docs/MOBILE_UI_CONTRACT.md` is absent on this base (`file does not exist`). Probed `artifacts/mockup-sandbox/tests/mobile-ui-contract.test.ts`, `artifacts/mockup-sandbox/src/mobile-ui-contract.test.ts`, `artifacts/mockup-sandbox/src/lib/mobile-ui-contract.ts`, and `artifacts/mockup-sandbox/tests/guard.test.ts` (none exist), and inspected `App.tsx`, `AppLayout.tsx`, `department-context.tsx`, `.generated/mockup-components.ts`, and `tests/demo-system.test.ts` (`CURRENT_TASK.md:92` also notes base `66e9ae3` lacks it).
  - R0 guard list not on base — removal falls to whichever of R0/R8 merges second.

### Part d — docs
- `docs/DEPARTMENT_ONBOARDING.md`:
  - `L45` (§3): updated provisioning transaction bullet to mention copying `caseLogFields`, `academicLogbookProfile`, and `department_label_overrides` (`key` and `value` only, never `updatedBy`).
  - `L79` (§4): added one short paragraph noting templates may set `academicLogbookProfile` (`physiology`, `forensic`) only when the department has none, failing with nothing changed on a different existing profile.
  - `L89` (§5 table): updated the Copy row to include `caseLogFields`, `academicLogbookProfile`, and `department_label_overrides` (never `updatedBy`).
  - `L124` (§7): replaced the UI enable bullet with the developer-run command `pnpm db:apply-department-template --department-id <id> --expect-name "<name>" --set psychiatryWorkspace=true --apply` and stated that the Psychiatry workspace settings tab appears based on the `psychiatryWorkspace` flag, never the department name or code.
  - `L155` (§9 verification): added `tests/superadmin.test.ts tests/department-template.test.ts` to the focused PGlite command.

## Coordinator verification (2026-12-09, `DATABASE_URL` unset → PGlite; base/HEAD `66e9ae3`, nothing committed)
- `pnpm run typecheck` — exit 0 (`artifacts/api-server`, `artifacts/mockup-sandbox`, `scripts`: Done).
- `pnpm --dir artifacts/api-server exec tsx --tsconfig tests/tsconfig.json --test --test-concurrency=1 tests/superadmin.test.ts tests/department-template.test.ts` — exit 0:
  ```
  ✔ a template with an unknown academicLogbookProfile is rejected by the schema
  ✔ applying a template with an academicLogbookProfile sets it once, dry run saves nothing, re-apply is a no-op, and a conflicting profile fails closed
  ✔ selected college scope returns 401, 403, 200 and 404 for the four roster cases   (holds the extended copy-from-department assertions)
  ℹ tests 41 / pass 41 / fail 0 / cancelled 0 / skipped 0
  ```
- `pnpm --dir artifacts/api-server test` (full suite) — exit 0: `ℹ tests 682 / pass 682 / fail 0 / cancelled 0 / skipped 0` (duration 817.6 s). No failures, so no base comparison was needed.
- `rg -n "PSY|psychiatry" -i artifacts/mockup-sandbox/src/components/DepartmentSettings.tsx` — only the `PsychiatrySettings` import (L14), `hasPsychiatrySettings = features.psychiatryWorkspace === true` (L251), the tab entry (L266, L268) and the render (L559). No name/code match remains.
- `git diff --name-only 66e9ae3` — only the 8 scoped files, plus `HANDOFF.md` and the planner's `CURRENT_TASK.md`. `git diff --name-only 66e9ae3 -- lib/db` — empty (no migration). Stashes untouched (3 listed, none applied).
- Overlap limits (`feat/followups-234-232`): the `department-provisioning.ts` diff is confined to the import line and the copy block (L50-57, L68-74); `createOneClickTestAccount` is untouched. The onboarding §7 change is the single activation bullet. Note: that line uses `pnpm db:apply-department-template` as the task wrote it, while other lines in the doc use `pnpm --dir artifacts/api-server run db:apply-department-template`.

## Skipped / not executed by Antigravity (no shell) — the coordinator ran these, see above
- `pnpm run typecheck` — skipped (shell tools prohibited).
- `pnpm --dir artifacts/api-server exec tsx --tsconfig tests/tsconfig.json --test --test-concurrency=1 tests/superadmin.test.ts tests/department-template.test.ts` (`DATABASE_URL` unset) — skipped (shell tools prohibited).
- `pnpm --dir artifacts/api-server test` (`DATABASE_URL` unset) — skipped (shell tools prohibited).
- `rg -n "PSY|psychiatry" artifacts/mockup-sandbox/src/components/DepartmentSettings.tsx` — shell grep skipped; inspected `artifacts/mockup-sandbox/src/components/DepartmentSettings.tsx:248-268` and full file contents confirming no name/code branch remains.
- Shell directory-wide search of `artifacts/mockup-sandbox/src` for an R0 guard list — skipped (shell tools prohibited; checked `docs/MOBILE_UI_CONTRACT.md` and candidate paths via file reads).
- `git status`, `git diff --stat 66e9ae3`, `git diff --name-only 66e9ae3 -- lib/db` — skipped (shell tools prohibited).

## Expanded beyond Build list
- In `artifacts/api-server/tests/superadmin.test.ts:4-5, 142`, added `departmentLabelOverridesTable` to the `./database.js` import (the file had no direct `@workspace/db` import; `tsconfig.json:5` aliases `@workspace/db` to `./database.ts`) and asserted `isDepartmentLabelKey(sampleOverride.key) === true` directly.
- In `artifacts/api-server/tests/department-template.test.ts:334-401`, covered both the insert branch (department without a `department_configs` row) and update branch (existing row with `academicLogbookProfile: null`), dry-run failure on conflicting profile, and omission of `result.academicLogbookProfile` when a template names no profile.
