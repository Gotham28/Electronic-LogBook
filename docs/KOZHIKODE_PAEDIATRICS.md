# Kozhikode Medical College Paediatrics

## Deployment

This is an opt-in register. Migration 0063 adds storage only. It does not activate any department, import cases, or change existing users. The app checks both the enabled feature and a separate binding that cannot be transferred by copying department settings.

1. Review the clinical changes, access tests and migration before merging. Check the migration number is still free on the target branch. Use the project's migration ledger and release procedure. Confirm the intended database host without displaying credentials. Have an authorized developer back up the database and apply reviewed migrations through `pnpm --dir artifacts/api-server run db:migrate`. Deploy both API and web builds.
2. In Superadmin, confirm the current college ID and real department name and code. The example below uses the previously reported college ID 5. Do not use a department ID or a mirror ID. The setup command uses the API project's database environment. Confirm the host before launching it.
3. Preview the target without writing. Check the reported host, college, action and department ID against Superadmin.

```powershell
pnpm --dir artifacts/api-server run db:prepare-training-book --college-id 5
```

4. Expect `reuse` for an existing Pediatrics / Paediatrics department. Stop if the preview is unexpected. A `create` action is appropriate only if the department is absent. An unknown college, conflicting department, duplicate match or conflicting binding must be resolved before activation.
5. After confirming the preview, an authorized developer can run the following once.

```powershell
pnpm --dir artifacts/api-server run db:prepare-training-book --college-id 5 --apply
```

6. Confirm `applied: true`. Repeating the preview should show `reuse` with the same ID. The setup keeps existing staff, settings, records and targets. If created, appoint the HOD and set up faculty, guide assignments, residents and any required test accounts through Superadmin. The command creates no logins.
7. Sign out and back in. An existing linked test department inherits the configuration and keeps its own records. Use fictional records for acceptance. A standalone demo or a settings copy must remain unchanged.

## Acceptance checks

- Resident → Logbook. Check the profile, 22 indexed sections and portfolio. Open a case, select a reviewer and enter the short presentation details and private identifiers. Verify the name and IP appear only in the private fields and on explicit authorized retrieval. Use only non-identifying topics and dates for voice entry. Avoid identifiers in free text, photos and recordings.
- Faculty → Paediatrics reviews. Return a pending entry, edit and resubmit it as its owner, then verify it. Check that another faculty member cannot review the entry. Confirm a verified entry is locked.
- Use a completed posting and its assigned reviewer to submit the confidential report. Confirm the departmental HOD and author can read it and that a resident, other faculty or outside HOD cannot. The separate regular appraisal is visible to the resident.
- Print as the resident. Check the certificate and signature lines, index, dates, entries, verification names and portfolio images. The print includes pending and returned statuses. Final certification, page count and physical signatures are manual. No private identifiers or confidential reports are fetched for print.
- Check another college's Pediatrics and another department in Kozhikode. Neither should show the book. Check that ordinary mobile tabs are unchanged.
- Earlier records remain in the original logbook. New register entries and their status totals are separate from legacy dashboard targets, exports and review queues. No automatic data conversion is provided.

## Rollback

Disable the scoped feature through a reviewed department configuration change or roll back the web and API release together. Keep the new data. If schema removal becomes necessary, export and secure the records first, then follow the dependency order in the migration header with a separately reviewed rollback. Do not delete the department or its accounts to undo activation.
