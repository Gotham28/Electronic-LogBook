# Current Task

- Status: Active
- Base commit: 36e8984 (main)
- Route: B
- Review tier: Haiku (config/template file only — no code touching clinical tables, ownership, or schema)

## Task

Apply NMC-Aligned PG Resident E-Logbook requirements to the **Pediatrics department of
Kozhikode Medical College ONLY**. No other department or college must be affected.

Scope: add a department template file that the developer applies with the existing
`apply-department-template.ts` CLI against the real Pediatrics department at Kozhikode
Medical College. No schema changes. No direct database commands. No hardcoded departmentId
in application code.

## Parts

### Part 1 — Department template: `kozhikode-pediatrics-nmc.json`

File: `artifacts/api-server/scripts/department-templates/kozhikode-pediatrics-nmc.json`

Purpose: configure the Kozhikode Medical College Pediatrics department with NMC-PGMER-23-
aligned catalog, feature flags, posting schedule, case fields, and wording via the
approved template mechanism (`applyDepartmentTemplate`).

Scope guard: template carries a `layout.target` block with `college: "Kozhikode Medical
College"`, `name: "Pediatrics"`, `code: "PED"`. The CLI verifies both `--expect-name`
and college+code before writing anything.

Developer applies with:
  pnpm --dir artifacts/api-server run db:apply-department-template \
    --department-id <id> --expect-name "Pediatrics" \
    --template kozhikode-pediatrics-nmc [--apply]

## Blocked on developer input

Before the developer runs the CLI, they must:
1. Confirm the exact `code` for the Kozhikode Medical College Pediatrics department in the
   production database (`PED` is the standard; if different, update `layout.target.code`).
2. Run the dry-run first (without `--apply`) to verify the diff.
3. Run with `--apply` only after reviewing the dry-run output.

## Plan reference

Unplanned work added at request of Kozhikode Medical College pilot client (30 Nov 2026).
No prior roadmap entry.

## Files

Created:
- `artifacts/api-server/scripts/department-templates/kozhikode-pediatrics-nmc.json`
- `CURRENT_TASK.md` (this file — reset to idle at close-out)

No files modified in application source.
No schema migrations.
No database commands run by agent.
