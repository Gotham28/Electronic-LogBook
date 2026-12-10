# Current Task

## Feature
R2 — Student mobile shell: switch every role's mobile bottom bar to the fixed navigation contract, and add the student Logbook page, a reworked Home, and a Profile that absorbs the "More" drawer.

## Plan reference
- Unplanned under §14.7 (this repo has no MASTER_PLAN.md). Roadmap task **R2** of the approved mobile revamp, `C:\Users\aravi\.claude\plans\we-need-to-do-elegant-cupcake-of-30e538a5-a457-4bfe-ba22-0adc1b2bd549.md`; decisions by the developer on 2026-12-09.
- Base: worktree branch `claude/mobile-r2-student-shell-4d3ce6`, cut from `claude/mobile-r1-log-registry-983207` at `d34791377204766aed049c12294696381458110d` (R1, PR #238, not yet on main). `git fetch origin` on 2026-12-09: origin/main = `438f7f14e997b70fc1dcfefdc387ee9badc17a75`.
- Wave 2 runs in parallel, each task cut from R1. R4 owns Mochi write and `VoiceLogRecorder`. R5 owns faculty tab content (`ProfessorPortal.tsx` → `faculty/*`). R6 owns HOD tab content. R7 owns the Psychiatry shell and `log-types.ts` registrations. R3 owns the full Mochi page.

## MASTER_PLAN.md update
- [x] None. The repo has no MASTER_PLAN.md (§14.7); the roadmap lives in the plan file above.

## Files/areas in scope
Paths are repo-relative. In the build steps below, short paths starting src/ or tests/ are relative to artifacts/mockup-sandbox/.
- `artifacts/mockup-sandbox/src/components/layout/MobileBottomNav.tsx` — rewrite. The bar renders tabs only from `navigationTabsForRole(role)` (`src/lib/navigation-contract.ts`). Remove the "Logs" and "More" drawers.
- `artifacts/mockup-sandbox/src/components/layout/AppLayout.tsx` — minimal edits: pass the new props to `MobileBottomNav`; listen for two new window events (sign out, open change-password); add a student-only "Logbook" sidebar entry; give the mobile header title for `/logbook`.
- `artifacts/mockup-sandbox/src/lib/mobile-ui.ts` — add the event-name constants `SIGN_OUT_EVENT` and `OPEN_CHANGE_PASSWORD_EVENT`, next to `MOBILE_ADD_LOG_EVENT`.
- `artifacts/mockup-sandbox/src/lib/mobile-nav-routes.ts` (new) — a pure map from each role's contract tab id to its route and `activePaths`, plus the faculty (+) action routes. It has no React imports, so it can be unit-tested.
- `artifacts/mockup-sandbox/src/components/pages/LogbookPage.tsx` (new) — the unified student Logbook at `/logbook`.
- `artifacts/mockup-sandbox/src/components/Dashboard.tsx` — Home rework: a new summary block at the top.
- `artifacts/mockup-sandbox/src/components/pages/ProfilePage.tsx` — add an "Account & settings" card for the student and staff layouts, not `adminShell`.
- `artifacts/mockup-sandbox/src/App.tsx` — exactly one import or lazy line and one `<Route path="/logbook">` line inside the Student `<Switch>`. Nothing else.
- `artifacts/mockup-sandbox/tests/mobile-nav-routes.test.ts` (new) — unit tests for the route map.

## Explicitly out of scope
- `src/lib/log-types.ts` and `src/lib/navigation-contract.ts` — read-only here. R7 owns `log-types.ts`; changing the contract is a developer halt (§14.5).
- The full Mochi page, Inform the devs, and removing the student floating bubble or `SupportWidget` — R3. In R2 the Mochi tab only opens the existing `ArogyaPanel`.
- Faculty Review, Residents and (+) content — R5. HOD Review, Members and Department content — R6. In R2 these tabs only link to existing routes.
- Making HOD login land on Home — R6.
- Mochi write on forms — R4.
- Quick re-log — R9.
- Any server route, query, schema or migration. The Logbook page only reads the existing `GET /api/students/:studentId/logs`.
- Removing `mobileNavigationItems` from `src/lib/academic-navigation.ts`. It goes unused but stays, because `tests/academic-navigation.test.ts` covers it. Deleting it is a later tidy-up.
- Deleting the `/progress` route or `Dashboard mobileView="progress"`. Both keep working; they are just no longer a bar tab.

## Do NOT touch
- `src/components/pages/PsychiatryWorkspace.tsx`, `PsychiatryAddSheet.tsx`, `PsychiatryShortCasesPage.tsx`, and the Psychiatry branch of `App.tsx` (around lines 566–576). R7 owns these.
- `src/lib/log-types.ts`, `src/lib/navigation-contract.ts`, and their tests.
- `ProfessorPortal.tsx` and `HODPortal.tsx`. R5 and R6 own them.
- `VoiceLogRecorder.tsx`, `src/components/arogya/*`, `SupportWidget.tsx` and `src/main.tsx`. R3 and R4 own them.
- `src/components/demo-movie/DemoMovie.tsx`. It already falls back to the header sidebar trigger when `[data-demo-target="mobile-more"]` is absent (lines 457–474).
- Everything under `artifacts/api-server/` and `lib/`.
- `.env*`, `AGENTS.md`, `docs/`, the stashes.

## Execution route
- **B** — Agent loop.
- Why: route-test point 1 fails. Layout and copy need judgement, and verification needs a browser at 375×812.
- Close-out: route B, done by the coordinator after the wave's combined review. Never route C. No push, PR or close-out in this task.

## Manual (developer does)
- [ ] None for this task. The standing rule pre-approves Sonnet-tier work (see Approval). The developer is involved only on a §15 Opus escalation or an important finding in the combined review.

## Agent (does on its own, once scope is confirmed)
- [ ] Build steps 1–8 below, through Antigravity file tools only.
- [ ] The execution session runs every check in "Verification required", and records `.ai-state/HANDOFF.md` and `.agents/runs/<date>-r2-student-shell.md`.

## Blocked on developer input
- None.

## Build steps
1. **Route map** — `src/lib/mobile-nav-routes.ts` (new):
   - Export `mobileTabRoute(role, tabId)` returning `{ href, activePaths }`.
   - Student routes:
     - home → `/`, with activePaths `/dashboard` and `/progress`
     - logbook → `/logbook`
     - mochi → no href; the bar's action
     - profile → `/profile`
     - add → the sheet
   - Faculty routes:
     - home → `/`
     - review → `/review-queue`
     - residents → `/mentees`
     - profile → `/profile`
     - add → the sheet
   - HOD routes:
     - home → `/roster`
     - review → `/review-queue`, with activePaths `/daily-attendance` and `/psychiatry/reviews`
     - members → `/mentees`, with activePaths `/student-access` and `/professors`
     - department → `/requirements`
     - profile → `/profile`
   - Export `facultyAddActionRoute(id)`:
     - add-assessment → `/assessments`
     - mark-attendance → `/daily-attendance`
     - give-feedback → `/review-queue`
     - Give feedback is a placeholder until R5; mark it with a `// R5 replaces` comment.
   - No department branching (§5).
2. **Events** — in `src/lib/mobile-ui.ts`, add `SIGN_OUT_EVENT = "elogbook:sign-out"` and `OPEN_CHANGE_PASSWORD_EVENT = "elogbook:open-change-password"`.
3. **AppLayout** — in `AppLayout.tsx`, make these edits only:
   - (a) Add two `useEffect` listeners. `SIGN_OUT_EVENT` calls `onSignOut?.()`. `OPEN_CHANGE_PASSWORD_EVENT` calls `setIsChangePasswordOpen(true)`.
   - (b) Student only: after the `navigationItems` memo, insert `{ title: "Logbook", icon: <an existing imported lucide icon such as BookOpen>, href: "/logbook" }` right after the Dashboard (`/`) item. Mirror the existing Psychiatry `items.splice` pattern. The entry is not added while `isDepartmentSwitching` is set.
   - (c) Pass `MobileBottomNav` the props it needs: `role`, `location`, `departmentKey`, `switching`, `addLogOptions={studentAddLogOptions}`, `onAddLogSelect`, and `facultyAttendanceAvailable`. That last flag is true when `navigationItems` contains `/daily-attendance`.
   - (d) Leave the header, Print button, sidebar footer and `ArogyaPanel` untouched.
   - Keep the diff small.
4. **MobileBottomNav** — rewrite `MobileBottomNav.tsx`:
   - Render one `<li>` per tab from `navigationTabsForRole(role)`, in contract order, using the contract `label`.
   - Icons:
     - Home → `Home`
     - Logbook → `BookOpen`
     - Add → `Plus`, in the existing forest rounded-square style
     - Mochi → `MessageCircle` or `Bot`; never `Sparkles`
     - Profile → `UserRound`
     - Review → `ClipboardCheck`
     - Residents → `Users`
     - Members → `Users`
     - Department → `Building2`
   - Page tabs are a wouter `Link` to `mobileTabRoute`. Set `aria-current` through `navigationIsActive`, and keep `data-demo-target="nav:<href>"` and `data-demo-navigation-href`.
   - The Student Mochi tab is a `<button aria-label="Open Mochi">`. It dispatches `new Event(AROGYA_OPEN_EVENT)` from `@/lib/arogya-context`.
   - The Student Add tab opens the existing drawer with `addLogOptions`. Keep the `MOBILE_ADD_LOG_EVENT` listener, the title "Add to your logbook" and the existing item markup.
   - The Faculty Add tab opens the same drawer pattern listing `FACULTY_ADD_ACTIONS`. It omits mark-attendance when `facultyAttendanceAvailable` is false, and each item navigates to `facultyAddActionRoute`.
   - HOD has no add tab, per the contract.
   - Delete the "logs" and "more" panels, `groupFor`, `shortLabels`, and the `items`, `hasCustomOrder` and `useSidebar` usage once unused.
   - Keep the class names `mobile-bottom-nav`, `mobile-nav-cell`, `mobile-navigation-sheet` and `data-mobile-nav-icon`, plus the safe-area padding, `print-hidden` and `md:hidden`.
   - While `switching` is set, render the bar with its tabs disabled rather than empty.
5. **Logbook page** — `src/components/pages/LogbookPage.tsx` (new):
   - Load data with `apiGet(`/api/students/${user.studentProfileId}/logs`)`, the same call `Dashboard.tsx:59` makes. Use `useCurrentUser` and `useDepartment`.
   - Merge `caseLogs`, `procedureLogs`, `clinicalWorkLogs`, `academicLogs` and `conferenceLogs` into one list, newest first, by the entry's date field (fall back to `createdAt`).
   - Leave out case logs when `hideCaseLogs` is set, and procedure logs when `hideProcedureLogs` is set, as `Dashboard.tsx:158` does.
   - **Type filter:** chips built from `studentLogTypes(...)` items whose `action` is `case`, `procedure`, `clinical-work`, `conference` or `academic`.
     - Use the item `label`. Collapse every academic item into one "Academic" chip, titled `academicLogbook?.title` when that exists.
     - Build the `studentLogTypes` input the same way `AppLayout.tsx:485` does.
     - If that input is not reachable from the page, ask in `.ai-state/BLOCKERS.md`. Do not duplicate the eligibility logic.
   - **Status filter:** All · Pending (`pending`) · Verified (`verified`) · Returned for revision (`rejected`).
   - Read the initial `?type=` and `?status=` from the URL, so Home can deep-link.
   - **Each row** shows the type label, the date, a status badge, the supervisor name, and one title line. Take the title from the same field the type's existing list page uses as its primary text.
   - Tapping a row navigates to that type's existing page: `href` from the registry item.
   - **Other records:** a short section of links for registry items not in the five types: postings, thesis, certifications, awards and milestones.
   - **States:**
     - Loading shows a spinner.
     - A fetch failure shows a visible error with `MochiFetchError` and a retry (§7).
     - Empty shows "No entries yet" with a button that dispatches `MOBILE_ADD_LOG_EVENT`.
     - Never show 0 or placeholder counts on failure.
   - Mobile-first: cards on narrow widths, and a 44px minimum tap target.
   - No `console.*` of entries (§8).
6. **Home rework** — add a summary block at the top of `Dashboard.tsx`, shown on every width, with existing content kept below:
   - (a) **Progress rings:** SVG rings for each `allCategories` entry where `hasTarget` is true, built from the existing logged and required values. No ring is drawn when the target is absent.
   - (b) **Returned for revision:** up to 3 `rejected` entries, linking to `/logbook?status=rejected`. Hidden when there are none.
   - (c) **What's due:** built from the existing `progressGapsState`. On its `error`, show the existing visible error and retry; on an empty list, show "Nothing due right now".
   - (d) **Recent activity:** the latest 5 entries, linking to `/logbook`.
   - Reuse the data already fetched. Add no new endpoints.
   - The `mobileView="progress"` path still renders.
   - §7: every number comes from loaded data. There is no fallback on failure; the existing `MochiFetchError` path stays.
7. **Profile** — in `ProfilePage.tsx`, when `!adminShell`, add an "Account & settings" card with:
   - "Print logbook" (students only): `window.open('/print', '_blank')`, the same as the header button.
   - "Change password": dispatches `OPEN_CHANGE_PASSWORD_EVENT`.
   - "Sign out": dispatches `SIGN_OUT_EVENT`, styled with `text-status-foreground`.
   - Each is a full-width 44px+ row. The existing account and academic cards stay unchanged.
8. **App.tsx** — add one lazy import of `LogbookPage` (or a static import, matching the neighbouring pages), and `<Route path="/logbook">{() => <LogbookPage />}</Route>` inside the Student `<Switch>`, before the catch-all. No other line changes.
9. **Tests** — `tests/mobile-nav-routes.test.ts` asserts:
   - every contract tab of every role, except `add` and Student `mochi`, maps to an href
   - the HOD home is `/roster`
   - faculty add actions map as listed
   - the module contains no department name or code

## Order
### Steps inside this task
1. Steps 1–2 (pure libraries), then 9 (tests).
2. Step 3 (AppLayout wiring), then 4 (the bar).
3. Step 5 (Logbook), then 8 (route).
4. Step 6 (Home).
5. Step 7 (Profile).
6. Verification.

### Where this task sits
- Before this: R1 (PR #238) is in this branch's base.
- After this: R3 (Mochi page), R5 and R6 (tab content), and R9 (quick re-log) build on this bar. R7 must rebase across the `App.tsx` and `AppLayout.tsx` edits; both are kept to a few lines for that reason.

## Verification required before this is considered done
- [ ] `pnpm run typecheck` (repo root) exits 0. Paste the tail.
- [ ] Frontend tests: from `artifacts/api-server`, run `pnpm exec tsx --tsconfig ../mockup-sandbox/tsconfig.json --test ../mockup-sandbox/tests/*.test.ts ../mockup-sandbox/src/lib/voiceLogMerge.test.ts`. All pass, including the new `mobile-nav-routes` tests. Baseline on 2026-12-09: R1's 11 tests pass. Paste the summary.
- [ ] `pnpm --dir artifacts/mockup-sandbox run build` succeeds.
- [ ] Mobile check at 375×812 in the built-in browser, against a production-build preview, using the one-click "Log in as" test accounts. Take screenshots of:
  - the Student bar (Home · Logbook · + · Mochi · Profile), the student (+) sheet, `/logbook` with a filter applied, Home's summary block, and Profile's Account & settings
  - the Faculty bar (Home · Review · + · Residents · Profile) and its (+) sheet
  - the HOD bar (Home · Review · Members · Department · Profile)
  - the desktop sidebar at ≥1024px still rendering, with the student "Logbook" entry
- [ ] The Mochi tab opens the existing Mochi panel. Sign out from Profile returns to login.
- [ ] Brand scan: `python "$env:USERPROFILE/.agents/skills/brand-guard/scripts/check_brand.py"` with the changed and new paths passed explicitly. 0 violations, and no `Sparkles` import.
- [ ] `git diff --stat` touches only the files in scope.

## Flags (AGENTS.md rule triggers)
- §3 and §4: no route or query change. The page reuses the existing ownership-checked `GET /api/students/:studentId/logs` with `user.studentProfileId`, a `studentsTable.id`, as `Dashboard.tsx` already does. Any server change is a halt.
- §5: tabs come only from the contract, and (+) items only from the registry. Branching on department name or code is a halt.
- §7: Home and Logbook must show visible error states, with no fallback numbers.
- §8: Logbook renders the resident's own entries. Logging entry text is forbidden.
- §9: one feature, the R2 student shell plus the contract bar. The faculty and HOD bar switch is part of the same component.
- §14.5 halt: any change to a role's bar tabs or the contract. Any need to edit `log-types.ts`.
- Placeholder: Faculty "Give feedback" links to `/review-queue` until R5.

## Suggested review tier (set at scoping time)
- Standard, medium effort (Sonnet, §15.2): UI, a new page, and no clinical-table route or query change. The roadmap names R2 as Sonnet.
- Review: the wave's single combined review, not a per-task `code-review` (standing rule).

## Executor
- **Sonnet direct** (the direct executor). This is a temporary override of AGENTS.md §14.1 for this roadmap, in force while Antigravity's quota is exhausted.
- Why: On 2026-12-09, Antigravity jobs `2fa357bc` and `324316ad` returned `429 RESOURCE_EXHAUSTED` on every model the bridge lists (Gemini 4 Hydrogen low, medium, high and xhigh). The quota resets about 2026-12-13. No files were changed.
- §14.1 override:
  - **Developer approval:** Coordinator asked "Allow Sonnet Claude sessions to write the code until Antigravity's quota resets?" The developer replied "proceed with all". The approval was given in the coordinator chat and relayed to this session by the coordinator (`local_1b6f471b…`).
  - **Scope:** this mobile revamp roadmap, until the Antigravity quota resets.
  - **Limits:** the hook and the sandbox still apply. A real tool denial is a halt, never something to route around.
- Originally scoped executor: Antigravity (test point 3). The prepared prompt `.agents/runs/dispatch-r2-01-student-shell.md` is kept for reference.
- Antigravity model: n/a (direct).
- Execution session: a Claude Code session on Sonnet. It writes only the files in scope, using Edit/Write. It runs every check itself. No `code-review`, no close-out.

## Approval
- Status: APPROVED 2026-12-09 — Sonnet tier, pre-approved under the developer's standing rule "Stop only on high-risk" (developer, 2026-12-09, coordinator chat). Approval recorded by the R2 planning session. Executor changed to direct Sonnet on 2026-12-10, under the developer's §14.1 override recorded in `## Executor` ("proceed with all", relayed by the coordinator). The developer confirmed the override directly in the R2 planning session on 2026-12-10, replying "Yes, go direct". The hold is lifted. Execute in the Sonnet execution session with the direct executor.
