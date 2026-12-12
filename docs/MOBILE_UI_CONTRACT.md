# Mobile UI contract

This is the mobile UI contract for the Gothos Lab Electronic LogBook.

- Approved by the developer on 2026-12-09.
- It applies to every department in every college.
- Most residents, faculty and HODs use the LogBook on their phones, so the mobile shell is the main target.
- Changing anything in this doc is a halt condition: see AGENTS.md §14.5 and §17.

## The three fixed bottom bars

The bars are fixed and are not configurable per department.

| Role | Tabs | Has (+) |
|---|---|---|
| Student | Home · Logbook · (+) · Mochi · Profile | yes |
| Faculty | Home · Review · (+) · Residents · Profile | yes |
| HOD | Home · Review · Members · Department · Profile | no |

`artifacts/mockup-sandbox/src/lib/navigation-contract.ts` (`NAVIGATION_CONTRACT`, `navigationTabsForRole(role)`, `FACULTY_ADD_ACTIONS`) is the source of truth in code for these tabs, guarded by its per-role snapshot test `artifacts/mockup-sandbox/tests/navigation-contract.test.ts`; the code and this doc must always agree.

## What each tab holds

- **Student Home:** progress rings, entries returned for revision, what is due, and recent activity.
- **Student Logbook:** every entry the resident made, filtered by type and status.
- **Student (+):** the Add sheet of log types the resident's department allows.
- **Student Mochi:**
  - ask Mochi about your logbook (what you've done, what is pending, gaps);
  - the progress coach;
  - an **Inform the devs** button, which replaces today's floating Help (`SupportWidget`).
- **Student Profile:** absorbs today's "More" drawer: account, print logbook, settings and sign out.
- **Faculty Home:** the faculty landing page.
- **Faculty Review:** one entry card at a time, with Return and Verify. Mochi flags missing fields on the card.
- **Faculty (+):** a fixed set: Add assessment, Mark attendance, Give feedback.
- **Faculty Residents:** the faculty member's residents.
- **HOD Review:** three segments: Entries, Assessments and Attendance.
- **HOD Members:** residents and faculty in one place, with details, adding both, and pending sign-ups.
- **HOD Department:** department pulse and analytics, plus requirements and settings (`DepartmentSettings`).
- **Faculty and HOD Profile:** account, settings and sign out.

## Only the student (+) sheet varies by department

- The bars, the tab order and the tab names are identical for every department.
- The one thing that differs between departments is which items appear in the student (+) sheet, plus the targets and fields those log types carry.
- That list is driven by department configuration: `department_configs` and `procedure_types`, served to the app through `/catalog` and `useDepartment()` (`src/lib/department-context.tsx`).
- The faculty (+) sheet is fixed and does not vary.

## Every new log type

A new log type ships with both of these, in the same task:

- **(a)** an entry in the (+) log-type registry, `artifacts/mockup-sandbox/src/lib/log-types.ts` (`studentLogTypes(input)`).
- **(b)** **Mochi write**, the voice-drafting button on its form. Today that is `VoiceLogRecorder.tsx` on case and procedure forms; task R4 extends it to every loggable form.

A log type without both is not done.

## No branching on department id, name or code

- Frontend and backend code never decides behaviour by comparing a department's id, name or code to a literal value. For example, a regex on a department name, or a comparison of a department code to a fixed string.
- Behaviour comes from configuration flags. For example, `enabledFeatures.psychiatryWorkspace`.
- Cross-reference AGENTS.md §5.
- Enforcement: `artifacts/mockup-sandbox/tests/department-branching-guard.test.ts` fails on new branching under `artifacts/mockup-sandbox/src`.
- There are no exceptions. `DepartmentSettings.tsx` uses the `psychiatryWorkspace` flag (task R8).

## Mochi naming and brand

- Every feature that calls a language model is named **Mochi** in user-facing text and accessible names.
- Use these labels: "Ask Mochi", "Mochi write", "Inform the devs".
- Do not use the generic sparkle glyph or icon in any form, neon gradients, or hype marketing verbs. The banned list lives in the `brand-guard` skill; run its checker on UI changes.
- Use the Gothos tokens in `src/index.css`, lucide icons and the existing shadcn components. Add no new UI kit.

## The floating Mochi bubble

- Students have no floating Mochi bubble; they use the Mochi tab.
- Faculty and HOD keep the floating Mochi bubble.
- The faculty and HOD bubble gains an **Inform the devs** action.
- In interactive-demo mode only, a Mochi-shaped demo-controls bubble may sit at the screen edge; it opens demo controls, never chat; production has no student floating bubble.

## Where the code is today, and changing the contract

- Today's code does not match this contract yet. Roadmap tasks R1–R11 bring it in line.
- Every college and department, now and future, renders through the shared Fresh Path phone design. Department configuration may change content (sections, fields, labels) only. The guard is `tests/fresh-path-coverage.test.ts`.
- Any change to a role's tabs, or to this doc, is a halt condition (AGENTS.md §14.5). It needs the developer's explicit approval, and the doc is updated in the same task.
