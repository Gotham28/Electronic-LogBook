import { Router, type Request, type Response } from "express";
import { rejectExpiredResidentWrite } from "../middlewares/subscription-expiry.js";
import { and, desc, eq, exists, inArray, or, sql } from "drizzle-orm";
import { z } from "zod";
import { db, psychiatryAttendeesTable, psychiatryEntriesTable, psychiatryUnitChiefsTable, studentsTable, usersTable } from "@workspace/db";
import { normalizePsychiatryOpdLocation, resolvePsychiatryDiagnosis, psychiatryEntrySchema, psychiatryEntryTakesRating, psychiatryFieldVisible, psychiatryPages, psychiatryReviewIssue, psychiatryReviewRatingSchema, psychiatrySessionTitle, psychiatryUnitChiefSchema, validatePsychiatryChipList, validatePsychiatryEntry } from "@workspace/api-zod";
import { requireAuth, requireDepartment, requireRole } from "../middlewares/auth.js";
import { getDepartmentFeatures } from "../lib/department-features.js";
import { noUnitChiefMessage, resolveUnitChief } from "../lib/psychiatry-unit-chiefs.js";
import { idSchema } from "../lib/validation.js";

type Entry = typeof psychiatryEntriesTable.$inferSelect;
const router = Router();
const sections = Object.keys(psychiatryPages);
const sharedSections = sections.filter((section) => psychiatryPages[section].shared);
const studentOnly = requireRole(["student"]);
const reviewerOnly = requireRole(["professor", "hod"]);
const hodOnly = requireRole(["hod"]);

router.use(requireAuth, requireDepartment, requireRole(["student", "professor", "hod"]), async (req, res, next) => {
  const { features } = await getDepartmentFeatures(req.user!.departmentId!);
  if (features.psychiatryWorkspace !== true) { res.status(403).json({ message: "Psychiatry workspace is unavailable for your department" }); return; }
  next();
});

async function studentFor(userId: number) {
  const [student] = await db.select({ id: studentsTable.id, mentorId: studentsTable.mentorId }).from(studentsTable).where(eq(studentsTable.userId, userId)).limit(1);
  return student;
}

async function resolveHodReviewerId(departmentId: number) {
  const [hod] = await db.select({ id: usersTable.id }).from(usersTable).where(and(
    eq(usersTable.departmentId, departmentId),
    eq(usersTable.role, "hod"),
    eq(usersTable.status, "approved"),
  )).orderBy(usersTable.id).limit(1);
  return hod?.id ?? null;
}

function scopedToDepartment(departmentId: number) {
  return and(eq(psychiatryEntriesTable.departmentId, departmentId), exists(
    db.select({ id: studentsTable.id }).from(studentsTable).innerJoin(usersTable, eq(usersTable.id, studentsTable.userId)).where(and(
      eq(studentsTable.id, psychiatryEntriesTable.studentId), eq(usersTable.departmentId, departmentId), eq(usersTable.status, "approved"), eq(usersTable.role, "student"),
    )),
  ));
}

async function describe(rows: Entry[], departmentId: number, studentId?: number, callerUserId?: number) {
  if (!rows.length) return [];
  const memberRows = await db.select({ entryId: psychiatryAttendeesTable.entryId, id: usersTable.id, name: usersTable.fullName, role: usersTable.role, membership: psychiatryAttendeesTable.role })
    .from(psychiatryAttendeesTable).innerJoin(usersTable, eq(psychiatryAttendeesTable.userId, usersTable.id)).where(and(
      inArray(psychiatryAttendeesTable.entryId, rows.map((row) => row.id)), eq(usersTable.departmentId, departmentId), eq(usersTable.status, "approved"),
    ));
  const staffIds = [...new Set(rows.flatMap((row) =>
    [row.reviewerId, row.consultantId, row.previousVerifiedBy].filter((id): id is number => id !== null)))];
  const staff = staffIds.length ? await db.select({ id: usersTable.id, name: usersTable.fullName, role: usersTable.role }).from(usersTable)
    .where(and(inArray(usersTable.id, staffIds), eq(usersTable.departmentId, departmentId), eq(usersTable.status, "approved"))) : [];
  const staffInfo = new Map(staff.map((member) => [member.id, member]));
  type Member = { id: number; name: string; role: string };
  const attendeesByEntry = new Map<number, Member[]>();
  const coPresentersByEntry = new Map<number, Member[]>();
  for (const row of memberRows) {
    const target = row.membership === "co_presenter" ? coPresentersByEntry : attendeesByEntry;
    const namesForEntry = target.get(row.entryId) ?? [];
    namesForEntry.push({ id: row.id, name: row.name, role: row.role });
    target.set(row.entryId, namesForEntry);
  }
  const residentIds = [...new Set(
    (studentId === undefined
      ? rows
      : rows.filter((row) => row.studentId !== studentId && callerUserId !== undefined &&
          (coPresentersByEntry.get(row.id) ?? []).some(({ id }) => id === callerUserId))
    ).map((row) => row.studentId),
  )];
  const residents = residentIds.length ? await db.select({ id: studentsTable.id, name: usersTable.fullName }).from(studentsTable)
    .innerJoin(usersTable, eq(studentsTable.userId, usersTable.id)).where(and(eq(usersTable.departmentId, departmentId),
      eq(usersTable.status, "approved"), inArray(studentsTable.id, residentIds))) : [];
  const residentNames = new Map(residents.map((resident) => [resident.id, resident.name]));
  return rows.map(({ departmentId: _department, studentId: ownerId, ...entry }) => {
    const { recordNumber: _legacyPatientId, ...values } = entry.values;
    const own = studentId === ownerId;
    const attendees = attendeesByEntry.get(entry.id) ?? [];
    const coPresenters = coPresentersByEntry.get(entry.id) ?? [];
    const pgCoPresenters = coPresenters.filter(({ role }) => role === "student");
    const reviewer = staffInfo.get(entry.reviewerId ?? 0);
    if (studentId !== undefined && !own) {
      const { date, journal } = entry.values;
      const topic = psychiatrySessionTitle(entry.values);
      const verified = entry.status === "verified" || entry.status === "recorded";
      const coPresenter = callerUserId !== undefined && coPresenters.some(({ id }) => id === callerUserId);
      return { id: entry.id, section: entry.section, status: entry.status, own, coPresenter, values: { date, topic, journal },
        reviewerName: verified ? reviewer?.name : undefined,
        reviewerRole: verified ? reviewer?.role : undefined,
        attendeeNames: verified ? attendees.map(({ name }) => name) : [],
        ...(coPresenter ? { coPresenterNames: pgCoPresenters.map(({ name }) => name), residentName: residentNames.get(ownerId) } : {}) };
    }
    const facultyAttendees = attendees.filter(({ role }) => role === "professor" || role === "hod");
    const pgAttendees = attendees.filter(({ role }) => role === "student");
    const facultyCoPresenters = coPresenters.filter(({ role }) => role === "professor" || role === "hod");
    const consultant = entry.consultantId !== null ? staffInfo.get(entry.consultantId) : undefined;
    const previousVerifier = entry.previousVerifiedBy !== null ? staffInfo.get(entry.previousVerifiedBy) : undefined;
    return {
      ...entry,
      values,
      own,
      reviewerName: reviewer?.name,
      reviewerRole: reviewer?.role,
      consultantName: consultant?.name,
      previousVerifiedByName: previousVerifier?.name,
      residentName: residentNames.get(ownerId),
      attendeeNames: attendees.map(({ name }) => name),
      facultyAttendeeNames: facultyAttendees.map(({ name }) => name),
      pgAttendeeNames: pgAttendees.map(({ name }) => name),
      coPresenterNames: pgCoPresenters.map(({ name }) => name),
      facultyCoPresenterNames: facultyCoPresenters.map(({ name }) => name),
      ...(own ? {
        attendeeIds: attendees.map(({ id }) => id),
        facultyAttendeeIds: facultyAttendees.map(({ id }) => id),
        pgAttendeeIds: pgAttendees.map(({ id }) => id),
        coPresenterIds: pgCoPresenters.map(({ id }) => id),
        facultyCoPresenterIds: facultyCoPresenters.map(({ id }) => id),
      } : {}),
    };
  });
}

async function sharedSummaries(departmentId: number, section: string, entryId?: number) {
  const rows = await db.select({ id: psychiatryEntriesTable.id, section: psychiatryEntriesTable.section, status: psychiatryEntriesTable.status,
    date: sql<string | null>`${psychiatryEntriesTable.values}->>'date'`,
    topic: sql<string | null>`coalesce(nullif(${psychiatryEntriesTable.values}->'diagnosis'->>'title', ''), ${psychiatryEntriesTable.values}->>'topic')` })
    .from(psychiatryEntriesTable).where(and(scopedToDepartment(departmentId), eq(psychiatryEntriesTable.section, section),
      eq(psychiatryEntriesTable.status, section === "a_cme" ? "recorded" : "verified"), entryId === undefined ? undefined : eq(psychiatryEntriesTable.id, entryId)))
    .orderBy(desc(psychiatryEntriesTable.id));
  return rows.map(({ date, topic, ...row }) => ({ ...row, values: { date, topic } }));
}

router.get("/roster", studentOnly, async (req, res) => {
  const rows = await db.select({ id: usersTable.id, name: usersTable.fullName, role: usersTable.role }).from(usersTable)
    .where(and(eq(usersTable.departmentId, req.user!.departmentId!), eq(usersTable.status, "approved"), inArray(usersTable.role, ["student", "professor", "hod"])))
    .orderBy(usersTable.fullName);
  res.json(rows);
});

router.get("/unit-chiefs", async (req, res) => {
  const departmentId = req.user!.departmentId!;
  const rows = await db
    .select({
      unit: psychiatryUnitChiefsTable.unit,
      userId: psychiatryUnitChiefsTable.userId,
      name: usersTable.fullName,
    })
    .from(psychiatryUnitChiefsTable)
    .innerJoin(usersTable, eq(psychiatryUnitChiefsTable.userId, usersTable.id))
    .where(and(
      eq(psychiatryUnitChiefsTable.departmentId, departmentId),
      eq(usersTable.departmentId, departmentId),
      eq(usersTable.status, "approved"),
      inArray(usersTable.role, ["professor", "hod"]),
    ))
    .orderBy(psychiatryUnitChiefsTable.unit);
  res.json(rows);
});

router.get("/faculty", hodOnly, async (req, res) => {
  const rows = await db
    .select({ id: usersTable.id, name: usersTable.fullName, role: usersTable.role })
    .from(usersTable)
    .where(and(
      eq(usersTable.departmentId, req.user!.departmentId!),
      eq(usersTable.status, "approved"),
      inArray(usersTable.role, ["professor", "hod"]),
    ))
    .orderBy(usersTable.fullName, usersTable.id);
  res.json(rows);
});

router.patch("/unit-chiefs", hodOnly, async (req, res) => {
  const input = psychiatryUnitChiefSchema.safeParse(req.body);
  if (!input.success) {
    res.status(400).json({ message: "Invalid unit chief selection" });
    return;
  }
  const caller = req.user!;
  const departmentId = caller.departmentId!;
  const [target] = await db
    .select({ id: usersTable.id, fullName: usersTable.fullName })
    .from(usersTable)
    .where(and(
      eq(usersTable.id, input.data.userId),
      eq(usersTable.departmentId, departmentId),
      eq(usersTable.status, "approved"),
      inArray(usersTable.role, ["professor", "hod"]),
    ))
    .limit(1);
  if (!target) {
    res.status(400).json({ message: "Select an approved faculty member from your department" });
    return;
  }
  await db
    .insert(psychiatryUnitChiefsTable)
    .values({
      departmentId,
      unit: input.data.unit,
      userId: target.id,
      updatedBy: caller.id,
      updatedAt: new Date(),
    })
    .onConflictDoUpdate({
      target: [psychiatryUnitChiefsTable.departmentId, psychiatryUnitChiefsTable.unit],
      set: {
        userId: target.id,
        updatedBy: caller.id,
        updatedAt: new Date(),
      },
    });
  res.json({ unit: input.data.unit, userId: target.id, name: target.fullName });
});

router.get("/entries", studentOnly, async (req, res) => {
  const caller = req.user!;
  const student = await studentFor(caller.id);
  if (!student) { res.status(403).json({ message: "An active resident profile is required" }); return; }
  const scope = scopedToDepartment(caller.departmentId!);
  if (req.query.view === "department") {
    const section = req.query.section;
    if (typeof section !== "string" || !sharedSections.includes(section)) { res.status(400).json({ message: "Select a shared academic section" }); return; }
    res.json(await sharedSummaries(caller.departmentId!, section));
    return;
  }
  const participant = exists(db.select({ id: psychiatryAttendeesTable.entryId }).from(psychiatryAttendeesTable).where(and(
    eq(psychiatryAttendeesTable.entryId, psychiatryEntriesTable.id), eq(psychiatryAttendeesTable.userId, caller.id),
  )));
  const rows = await db.select().from(psychiatryEntriesTable).where(and(scope, or(eq(psychiatryEntriesTable.studentId, student.id),
    and(inArray(psychiatryEntriesTable.section, sharedSections), participant))))
    .orderBy(desc(psychiatryEntriesTable.id));
  res.json(await describe(rows, caller.departmentId!, student.id, caller.id));
});

router.get("/sessions/:section/:entryId", studentOnly, async (req, res) => {
  const section = String(req.params.section);
  const id = idSchema.safeParse(req.params.entryId);
  if (!id.success || !sharedSections.includes(section)) { res.status(400).json({ message: "Invalid academic session" }); return; }
  if (!await studentFor(req.user!.id)) { res.status(403).json({ message: "An active resident profile is required" }); return; }
  const [row] = await sharedSummaries(req.user!.departmentId!, section, id.data);
  if (!row) { res.status(404).json({ message: "Session not found" }); return; }
  res.json(row);
});

const submission = psychiatryEntrySchema.extend({ revision: z.number().int().positive().optional() });

async function hasPsychologyActivityForMonth(departmentId: number, studentId: number, month: string) {
  const [activity] = await db
    .select({ id: psychiatryEntriesTable.id })
    .from(psychiatryEntriesTable)
    .where(and(
      eq(psychiatryEntriesTable.departmentId, departmentId),
      eq(psychiatryEntriesTable.studentId, studentId),
      inArray(psychiatryEntriesTable.section, ["psy-intervention", "psy-assessment"]),
      sql`${psychiatryEntriesTable.values}->>'month' = ${month}`,
    ))
    .limit(1);
  return Boolean(activity);
}

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

async function resetVerifiedPsychologySignoffs(tx: Tx, departmentId: number, studentId: number, months: string[]) {
  if (!months.length) return;
  await tx.update(psychiatryEntriesTable).set({
    status: "pending",
    previousVerifiedBy: sql`${psychiatryEntriesTable.reviewedBy}`,
    previousVerifiedAt: sql`${psychiatryEntriesTable.reviewedAt}`,
    reviewNote: null,
    reviewRating: null,
    reviewedBy: null,
    reviewedAt: null,
    revision: sql`${psychiatryEntriesTable.revision} + 1`,
  }).where(and(
    eq(psychiatryEntriesTable.departmentId, departmentId),
    eq(psychiatryEntriesTable.studentId, studentId),
    eq(psychiatryEntriesTable.section, "psy-month"),
    inArray(psychiatryEntriesTable.month, months),
    eq(psychiatryEntriesTable.status, "verified"),
  ));
}

async function writeEntry(req: Request, res: Response) {
  const section = String(req.params.section ?? "");
  const input = submission.safeParse(req.body);
  const entryId = req.params.entryId === undefined ? null : idSchema.safeParse(req.params.entryId);
  if (!sections.includes(section) || !input.success || (entryId && !entryId.success)) {
    res.status(400).json({ message: "Invalid Psychiatry entry" }); return;
  }
  const page = psychiatryPages[section];
  const issue = validatePsychiatryEntry(page, input.data, { allowLegacyOptional: Boolean(entryId?.success) });
  if (issue) { res.status(400).json({ message: issue }); return; }
  const caller = req.user!;
  const departmentId = caller.departmentId!;
  const student = await studentFor(caller.id);
  if (!student) { res.status(403).json({ message: "An active resident profile is required" }); return; }
  if (!entryId && rejectExpiredResidentWrite(req, res)) return;
  let reviewerId: number | null = null;
  let consultantId: number | null = null;
  if (page.unitChief) {
    consultantId = input.data.values.reviewerId ? Number(input.data.values.reviewerId) : null;
  } else if (page.reviewer === "hod") {
    if (!entryId) {
      reviewerId = await resolveHodReviewerId(departmentId);
      if (!reviewerId) {
        res.status(409).json({ message: "No approved HOD for your department" }); return;
      }
    }
  } else {
    reviewerId = input.data.values.reviewerId ? Number(input.data.values.reviewerId) : page.review ? student.mentorId : null;
  }
  const pgAttendeeIds = Array.isArray(input.data.values.attendees) ? input.data.values.attendees.map(Number) : [];
  const facultyAttendeeIds = Array.isArray(input.data.values.facultyAttendees) ? input.data.values.facultyAttendees.map(Number) : [];
  const attendeeIds = [...new Set([...pgAttendeeIds, ...facultyAttendeeIds])];
  const coPresentersField = page.fields.find((field) => field.key === "coPresenters");
  const facultyCoPresentersField = page.fields.find((field) => field.key === "facultyCoPresenters");
  const pgCoPresenterIds = coPresentersField && psychiatryFieldVisible(coPresentersField, input.data.values) && Array.isArray(input.data.values.coPresenters)
    ? input.data.values.coPresenters.map(Number) : [];
  const facultyCoPresenterIds = facultyCoPresentersField && psychiatryFieldVisible(facultyCoPresentersField, input.data.values) && Array.isArray(input.data.values.facultyCoPresenters)
    ? input.data.values.facultyCoPresenters.map(Number) : [];
  const coPresenterIds = [...new Set([...pgCoPresenterIds, ...facultyCoPresenterIds])];
  const facultyToCheck = [...(reviewerId ? [reviewerId] : []), ...(consultantId ? [consultantId] : [])];
  const userIds = [...new Set([...attendeeIds, ...coPresenterIds, ...facultyToCheck])];
  if (userIds.length) {
    const roster = await db.select({ id: usersTable.id, role: usersTable.role }).from(usersTable).where(and(
      inArray(usersTable.id, userIds), eq(usersTable.departmentId, departmentId), eq(usersTable.status, "approved"),
      inArray(usersTable.role, ["student", "professor", "hod"]),
    ));
    const rolesById = new Map(roster.map((user) => [user.id, user.role]));
    const isFacultyRole = (role: string | undefined) => role === "professor" || role === "hod";
    if (
      roster.length !== userIds.length ||
      [...facultyToCheck, ...facultyAttendeeIds, ...facultyCoPresenterIds].some((id) => !isFacultyRole(rolesById.get(id))) ||
      [...pgAttendeeIds, ...pgCoPresenterIds].some((id) => rolesById.get(id) !== "student")
    ) {
      res.status(400).json({ message: "Select active participants from your department" }); return;
    }
  }
  const hasNonEmptyValue = (value: unknown) => Array.isArray(value) ? value.length > 0 : value !== undefined && value !== "";
  const hiddenCoPresenter = [coPresentersField, facultyCoPresentersField].some(
    (field) => field && !psychiatryFieldVisible(field, input.data.values) && hasNonEmptyValue(input.data.values[field.key]),
  );
  const coPresenterIssue = hiddenCoPresenter
    ? "Co-presenters apply only to paper or poster presentations."
    : coPresenterIds.includes(caller.id)
      ? "You cannot list yourself as a co-presenter."
      : coPresenterIds.some((id) => attendeeIds.includes(id))
        ? "A person cannot be both a co-presenter and an attendee."
        : reviewerId !== null && coPresenterIds.includes(reviewerId)
          ? "The verifying faculty member cannot be a co-presenter."
          : undefined;
  if (!entryId && coPresenterIssue) { res.status(400).json({ message: coPresenterIssue }); return; }
  const status = input.data.draft ? "draft" : page.review ? "pending" : "recorded";
  const preserveDiagnosis = (raw: string) => resolvePsychiatryDiagnosis(raw)!;
  const skippedValueKeys = new Set(["attendees", "facultyAttendees", "coPresenters", "facultyCoPresenters", "reviewerId"]);
  const values: Entry["values"] = {};
  for (const field of page.fields) {
    const value = input.data.values[field.key];
    if (value === undefined || (field.legacyOptional && value === "") || skippedValueKeys.has(field.key) || !psychiatryFieldVisible(field, input.data.values)) continue;
    values[field.key] = field.kind === "diagnosis" && typeof value === "string" && value
      ? preserveDiagnosis(value)
      : field.kind === "chips" && Array.isArray(value)
        ? (validatePsychiatryChipList(value, field.choices ?? []) ?? value)
        : value;
  }
  const diagnosisRows = input.data.rows.map(({ diagnosisCode, additionalDiagnosisCodes, count, medical, visit, location, tags, activities, outcome, department, icu }) => {
    const normalizedLocation = location ? normalizePsychiatryOpdLocation(location) : undefined;
    return {
      diagnosis: preserveDiagnosis(diagnosisCode),
      ...(additionalDiagnosisCodes?.length ? { additionalDiagnoses: additionalDiagnosisCodes.map(preserveDiagnosis) } : {}),
      count, medical,
      ...(page.monthly === "counts"
        ? { visit, ...(normalizedLocation ? { location: normalizedLocation } : {}), tags }
        : page.monthly === "tally"
          ? { ...(visit ? { visit } : {}), tags }
          : {
              department,
              ...(department === "ICU" ? { icu } : {}),
              ...(page.rowDetails ? {
                ...(tags.length ? { tags } : {}),
                ...(activities?.length ? { activities } : {}),
                ...(outcome ? { outcome } : {}),
              } : {}),
            }),
    };
  });
  const baseRecord = { departmentId, studentId: student.id, section, status, values, diagnosisRows, consultantId,
    month: page.monthly ? String(values.month) : null } as const;

  const participantRows = (targetEntryId: number) => [
    ...attendeeIds.map((userId) => ({ userId, entryId: targetEntryId, role: "attendee" as const })),
    ...coPresenterIds.map((userId) => ({ userId, entryId: targetEntryId, role: "co_presenter" as const })),
  ];

  if (entryId?.success) {
    const [row] = await db.select({ id: psychiatryEntriesTable.id, studentId: psychiatryEntriesTable.studentId, status: psychiatryEntriesTable.status,
      revision: psychiatryEntriesTable.revision, departmentId: psychiatryEntriesTable.departmentId, values: psychiatryEntriesTable.values,
      reviewedBy: psychiatryEntriesTable.reviewedBy, reviewedAt: psychiatryEntriesTable.reviewedAt }).from(psychiatryEntriesTable).where(and(
      eq(psychiatryEntriesTable.id, entryId.data), eq(psychiatryEntriesTable.section, section))).limit(1);
    if (!row) { res.status(404).json({ message: "Entry not found" }); return; }
    if (row.studentId !== student.id || row.departmentId !== departmentId) { res.status(403).json({ message: "Entry is outside your access scope" }); return; }
    if (rejectExpiredResidentWrite(req, res)) return;
    if (row.status === "verified" && (!page.review || input.data.draft)) {
      res.status(400).json({ message: "Editing a verified entry cannot be saved as a draft" }); return;
    }
    if (row.revision !== input.data.revision) { res.status(409).json({ message: "This entry changed. Reload it and try again." }); return; }
    const legacyIssue = validatePsychiatryEntry(page, input.data, { existingValues: row.values });
    if (legacyIssue) { res.status(400).json({ message: legacyIssue }); return; }
    if (coPresenterIssue) { res.status(400).json({ message: coPresenterIssue }); return; }
    if (page.reviewer === "hod") {
      reviewerId = await resolveHodReviewerId(departmentId);
      if (!reviewerId) {
        res.status(409).json({ message: "No approved HOD for your department" }); return;
      }
    } else if (page.unitChief) {
      if (input.data.draft) {
        reviewerId = null;
      } else {
        reviewerId = await resolveUnitChief(departmentId, String(input.data.values.unit));
        if (!reviewerId) {
          res.status(409).json({ message: noUnitChiefMessage(String(input.data.values.unit)) }); return;
        }
      }
    }
    if (section === "psy-month" && !(await hasPsychologyActivityForMonth(departmentId, student.id, String(values.month)))) {
      res.status(400).json({ message: "Add an intervention or assessment for this month first" }); return;
    }
    const updated = await db.transaction(async (tx) => {
      const retainedValues: Entry["values"] = { ...values };
      for (const legacyKey of ["recordNumber", "admission", "admittedAt", "dischargedAt"] as const) {
        if (row.values[legacyKey] !== undefined) retainedValues[legacyKey] = row.values[legacyKey];
      }
      if (section === "a_cp" && row.values.topic !== undefined) retainedValues.topic = row.values.topic;
      if ((section === "psy-intervention" || section === "psy-assessment") && row.values.date !== undefined) retainedValues.date = row.values.date;
      const [result] = await tx.update(psychiatryEntriesTable).set({
        ...baseRecord,
        reviewerId,
        values: retainedValues,
        revision: row.revision + 1,
        reviewNote: null,
        reviewRating: null,
        reviewedBy: null,
        reviewedAt: null,
        ...(row.status === "verified" ? { previousVerifiedBy: row.reviewedBy, previousVerifiedAt: row.reviewedAt } : {}),
      }).where(and(eq(psychiatryEntriesTable.id, row.id),
        scopedToDepartment(departmentId), eq(psychiatryEntriesTable.studentId, student.id), eq(psychiatryEntriesTable.revision, row.revision))).returning({ id: psychiatryEntriesTable.id });
      if (!result) return false;
      await tx.delete(psychiatryAttendeesTable).where(eq(psychiatryAttendeesTable.entryId, row.id));
      const members = participantRows(row.id);
      if (members.length) await tx.insert(psychiatryAttendeesTable).values(members);
      if (section === "psy-intervention" || section === "psy-assessment") {
        const affectedMonths = [...new Set([
          typeof row.values.month === "string" ? row.values.month : null,
          typeof retainedValues.month === "string" ? retainedValues.month : null,
        ].filter((m): m is string => Boolean(m)))];
        await resetVerifiedPsychologySignoffs(tx, departmentId, student.id, affectedMonths);
      }
      return true;
    });
    res.status(updated ? 200 : 409).json(updated ? { id: row.id } : { message: "This entry changed. Reload it and try again." });
    return;
  }
  if (page.unitChief && !input.data.draft) {
    reviewerId = await resolveUnitChief(departmentId, String(input.data.values.unit));
    if (!reviewerId) {
      res.status(409).json({ message: noUnitChiefMessage(String(input.data.values.unit)) }); return;
    }
  }
  if (section === "psy-month" && !(await hasPsychologyActivityForMonth(departmentId, student.id, String(values.month)))) {
    res.status(400).json({ message: "Add an intervention or assessment for this month first" }); return;
  }
  const id = await db.transaction(async (tx) => {
    const [created] = await tx.insert(psychiatryEntriesTable).values({ ...baseRecord, reviewerId }).onConflictDoNothing()
      .returning({ id: psychiatryEntriesTable.id });
    const members = created ? participantRows(created.id) : [];
    if (members.length) await tx.insert(psychiatryAttendeesTable).values(members);
    if (created && (section === "psy-intervention" || section === "psy-assessment") && typeof values.month === "string" && values.month) {
      await resetVerifiedPsychologySignoffs(tx, departmentId, student.id, [values.month]);
    }
    return created?.id;
  });
  res.status(id ? 201 : 409).json(id ? { id } : { message: "A log for this month already exists. Open it to make changes." });
}

router.post("/entries/:section", studentOnly, writeEntry);
router.patch("/entries/:section/:entryId", studentOnly, writeEntry);

router.get("/reviews", reviewerOnly, async (req, res) => {
  const caller = req.user!;
  const statuses: Entry["status"][] = req.query.view === "history" ? caller.role === "hod" ? ["verified", "rejected", "recorded"] : ["verified", "rejected"] : ["pending"];
  const rows = await db.select().from(psychiatryEntriesTable).where(and(scopedToDepartment(caller.departmentId!),
    inArray(psychiatryEntriesTable.status, statuses), caller.role === "professor" ? eq(psychiatryEntriesTable.reviewerId, caller.id) : undefined)).orderBy(desc(psychiatryEntriesTable.id));
  res.json(await describe(rows, caller.departmentId!));
});

const review = z.object({
  status: z.enum(["verified", "rejected"]),
  comment: z.string().trim().max(2000).optional(),
  // Required when verifying a rated section; "below" also needs a remark (psychiatryReviewIssue).
  reviewRating: psychiatryReviewRatingSchema.optional(),
  revision: z.number().int().positive(),
}).strict();
router.patch("/reviews/:entryId", reviewerOnly, async (req, res) => {
  const caller = req.user!;
  const id = idSchema.safeParse(req.params.entryId);
  const input = review.safeParse(req.body);
  if (!id.success || !input.success) { res.status(400).json({ message: "Invalid review" }); return; }
  const [row] = await db.select({ section: psychiatryEntriesTable.section, values: psychiatryEntriesTable.values, reviewerId: psychiatryEntriesTable.reviewerId, status: psychiatryEntriesTable.status, revision: psychiatryEntriesTable.revision,
    departmentId: psychiatryEntriesTable.departmentId, ownerDepartment: usersTable.departmentId, ownerStatus: usersTable.status })
    .from(psychiatryEntriesTable).innerJoin(studentsTable, eq(studentsTable.id, psychiatryEntriesTable.studentId))
    .innerJoin(usersTable, eq(usersTable.id, studentsTable.userId)).where(eq(psychiatryEntriesTable.id, id.data)).limit(1);
  if (!row) { res.status(404).json({ message: "Entry not found" }); return; }
  if (row.departmentId !== caller.departmentId || row.ownerDepartment !== caller.departmentId || row.ownerStatus !== "approved" ||
    (caller.role === "professor" && row.reviewerId !== caller.id)) {
    res.status(403).json({ message: "Entry is outside your assigned reviews" }); return;
  }
  const takesRating = psychiatryEntryTakesRating(row.section, row.values);
  // "Met expectations" is the default choice, so a verify without a rating (an older app) means "met".
  const rating = input.data.status === "verified" && takesRating ? input.data.reviewRating ?? "met" : input.data.reviewRating;
  const reviewIssue = psychiatryReviewIssue({ status: input.data.status, rating, remark: input.data.comment, takesRating });
  if (reviewIssue) { res.status(400).json({ message: reviewIssue }); return; }
  if (input.data.status === "rejected" && input.data.reviewRating) {
    res.status(400).json({ message: "A returned entry does not take a rating." }); return;
  }
  if (row.status !== "pending" || row.revision !== input.data.revision) { res.status(409).json({ message: "This entry changed or was already reviewed" }); return; }
  const [updated] = await db.update(psychiatryEntriesTable).set({ status: input.data.status, reviewNote: input.data.comment || null,
    reviewRating: input.data.status === "verified" && takesRating ? rating ?? "met" : null, reviewedAt: new Date(), reviewedBy: caller.id, revision: row.revision + 1 }).where(and(eq(psychiatryEntriesTable.id, id.data),
    scopedToDepartment(caller.departmentId!), eq(psychiatryEntriesTable.status, "pending"), eq(psychiatryEntriesTable.revision, row.revision),
    caller.role === "professor" ? eq(psychiatryEntriesTable.reviewerId, caller.id) : undefined)).returning({ id: psychiatryEntriesTable.id });
  res.status(updated ? 200 : 409).json(updated ? { id: updated.id } : { message: "This entry changed. Reload it and try again." });
});

export default router;
