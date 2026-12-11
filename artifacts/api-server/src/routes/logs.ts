import { Router, type IRouter } from "express";
import { db, caseLogsTable, procedureLogsTable, academicLogsTable, studentsTable, usersTable, conferencesTable, departmentConfigsTable, clinicalWorkLogsTable, auditTable } from "@workspace/db";
import { eq, and, inArray, isNull } from "drizzle-orm";
import { requireAuth, requireRole, requireDepartment } from "../middlewares/auth.js";
import { z } from "zod";
import { validate } from "../lib/validation.js";
import { resolveConfigDepartmentId } from "../lib/department-config-source.js";
import { isPsychiatryShortCase, PROCEDURE_ROLE_CODES, psychiatryReviewIssue, psychiatryReviewRatingSchema, redactPsychiatryShortCaseId, resolveProcedureFieldDefinitions } from "@workspace/api-zod";

import { departmentPolicy, reviewRoles } from "../lib/completion-policy.js";
import { notifyEntryReturned, type PushLogType } from "../lib/push.js";

const router: IRouter = Router();

// PATCH /api/logs/:logType/:logId/review
router.patch("/:logType/:logId/review", requireAuth, requireRole(["professor", "hod"]), requireDepartment,
  validate(z.object({
    status: z.enum(["verified", "rejected"]),
    comments: z.string().max(10000).optional(),
    facultyVerifiedLevel: z.string().max(500).optional(),
    facultyGrade: z.enum(["A+", "A", "B+", "B", "C"]).optional(),
    // Psychiatry short cases only: required when verifying one, refused for every other entry.
    reviewRating: psychiatryReviewRatingSchema.optional(),
  }).strict()), async (req, res) => {
  try {
    const { logType, logId } = req.params;
    const { status, comments, facultyVerifiedLevel, facultyGrade, reviewRating } = req.body;

    const id = parseInt(String(logId), 10);
    if (isNaN(id)) {
      res.status(400).json({ message: "Invalid logId" });
      return;
    }

    if (!["verified", "rejected"].includes(status)) {
      res.status(400).json({ message: "Invalid status" });
      return;
    }

    const reviewer = req.user!;
    let target: { supervisorId: number | null; studentId: number; category?: string | null; customFields?: Record<string, string> | null } | undefined;

    if (logType === "case") {
      [target] = await db.select({ supervisorId: caseLogsTable.supervisorId, studentId: caseLogsTable.studentId,
        category: caseLogsTable.category, customFields: caseLogsTable.customFields })
        .from(caseLogsTable).where(eq(caseLogsTable.id, id)).limit(1);
    } else if (logType === "procedure") {
      [target] = await db.select({ supervisorId: procedureLogsTable.supervisorId, studentId: procedureLogsTable.studentId })
        .from(procedureLogsTable).where(eq(procedureLogsTable.id, id)).limit(1);
    } else if (logType === "academic") {
      [target] = await db.select({ supervisorId: academicLogsTable.supervisorId, studentId: academicLogsTable.studentId })
        .from(academicLogsTable).where(eq(academicLogsTable.id, id)).limit(1);
    } else if (logType === "conference") {
      [target] = await db.select({ supervisorId: conferencesTable.supervisorId, studentId: conferencesTable.studentId })
        .from(conferencesTable).where(eq(conferencesTable.id, id)).limit(1);
    } else if (logType === "clinical_work") {
      [target] = await db.select({ supervisorId: clinicalWorkLogsTable.supervisorId, studentId: clinicalWorkLogsTable.studentId })
        .from(clinicalWorkLogsTable).where(and(eq(clinicalWorkLogsTable.id, id), isNull(clinicalWorkLogsTable.deletedAt))).limit(1);
    } else {
      res.status(400).json({ message: "Invalid logType" });
      return;
    }

    // Nonexistent id, wrong supervisor, and wrong department all return the same status
    // and body (SEC-34): a caller who owns none of the three facts cannot use the
    // response to learn which one was false, or that the id exists at all.
    if (!target) {
      res.status(403).json({ message: "Log not found or not assigned to you" });
      return;
    }

    // A faculty member can review only entries explicitly sent to them.
    if (reviewer.role === "professor" && target.supervisorId !== reviewer.id) {
      res.status(403).json({ message: "Log not found or not assigned to you" });
      return;
    }

    // All reviewers, including the named supervisor, are bound to the student's department.
    {
      const [student] = await db.select({ departmentId: usersTable.departmentId })
        .from(studentsTable)
        .innerJoin(usersTable, eq(studentsTable.userId, usersTable.id))
        .where(eq(studentsTable.id, target.studentId))
        .limit(1);
      if (!student || !student.departmentId || student.departmentId !== reviewer.departmentId) {
        res.status(403).json({ message: "Log not found or not assigned to you" });
        return;
      }
    }

    // Ownership is settled above, so these checks cannot reveal whether another reviewer's entry exists.
    const shortCase = logType === "case" && isPsychiatryShortCase(target);
    // "Met expectations" is the default choice, so a verify without a rating (an older app) means "met".
    const rating = status === "verified" && shortCase ? reviewRating ?? "met" : reviewRating;
    const reviewIssue = psychiatryReviewIssue({ status, rating, remark: comments, takesRating: shortCase });
    if (reviewIssue || (status === "rejected" && reviewRating)) {
      res.status(400).json({ message: reviewIssue ?? "A returned entry does not take a rating." });
      return;
    }

    let updatedRows: any[] = [];
    const updateData = {
      status,
      facultyRemarks: comments || null,
      reviewedBy: reviewer.id,
      reviewedAt: new Date()
    };
    // facultyVerifiedLevel only exists on procedureLogsTable — do not spread it into
    // updateData used by case/academic/conference tables which have no such column.
    const procedureUpdateData: any = { ...updateData };
    if (logType === "procedure") {
      const configSourceId = await resolveConfigDepartmentId(reviewer.departmentId!);
      const [config] = await db.select({
        enabledFeatures: departmentConfigsTable.enabledFeatures,
        procedureLogFields: departmentConfigsTable.procedureLogFields,
      })
        .from(departmentConfigsTable)
        .where(eq(departmentConfigsTable.departmentId, configSourceId))
        .limit(1);
      
      const enabledFeatures = config?.enabledFeatures as Record<string, boolean> | undefined;
      const { policy } = await departmentPolicy(reviewer.departmentId!);
      if (policy && status === "verified") {
        if (!(await reviewRoles(configSourceId)).includes(facultyVerifiedLevel)) {
          res.status(400).json({ message: "Confirm the role performed before verifying this procedure" }); return;
        }
        procedureUpdateData.facultyVerifiedLevel = facultyVerifiedLevel;
      }
      if (enabledFeatures?.dynamicProcedureFields) {
        if (facultyVerifiedLevel !== undefined && facultyVerifiedLevel !== "") {
          const activeFields = resolveProcedureFieldDefinitions(config?.procedureLogFields, true);
          const roleField = activeFields.find((field) => field.id === "competencyLevel");
          if (!roleField) {
            res.status(400).json({ message: "Role level verification is not active for this department" }); return;
          }
          if ((roleField.type === "select" || roleField.type === "radio")
            && !(roleField.options ?? []).includes(facultyVerifiedLevel)) {
            res.status(400).json({ message: "Select a valid verified role level" }); return;
          }
        }
      } else if (enabledFeatures?.procedureClinicalDetails && facultyVerifiedLevel !== undefined
        && !(PROCEDURE_ROLE_CODES as readonly string[]).includes(facultyVerifiedLevel)) {
        res.status(400).json({ message: "Select a valid verified role level" }); return;
      }
      if (enabledFeatures?.procedureExperience && facultyVerifiedLevel !== undefined) {
        procedureUpdateData.facultyVerifiedLevel = facultyVerifiedLevel || null;
      }
    }
    const academicUpdateData = logType === "academic"
      ? { ...updateData, facultyGrade: facultyGrade || null }
      : updateData;
    const departmentStudents = db.select({ id: studentsTable.id }).from(studentsTable)
      .innerJoin(usersTable, eq(studentsTable.userId, usersTable.id))
      .where(and(eq(usersTable.departmentId, reviewer.departmentId!), eq(usersTable.status, "approved")));

    if (logType === "case") {
      const caseUpdateData = shortCase ? { ...updateData, reviewRating: status === "verified" ? rating : null } : updateData;
      updatedRows = await db.update(caseLogsTable).set(caseUpdateData).where(and(eq(caseLogsTable.id, id), eq(caseLogsTable.status, "pending"), isNull(caseLogsTable.deletedAt),
        inArray(caseLogsTable.studentId, departmentStudents), reviewer.role === "professor" ? eq(caseLogsTable.supervisorId, reviewer.id) : undefined)).returning();
    } else if (logType === "procedure") {
      updatedRows = await db.update(procedureLogsTable).set(procedureUpdateData).where(and(eq(procedureLogsTable.id, id), eq(procedureLogsTable.status, "pending"), isNull(procedureLogsTable.deletedAt),
        inArray(procedureLogsTable.studentId, departmentStudents), reviewer.role === "professor" ? eq(procedureLogsTable.supervisorId, reviewer.id) : undefined)).returning();
    } else if (logType === "academic") {
      updatedRows = await db.update(academicLogsTable).set(academicUpdateData).where(and(eq(academicLogsTable.id, id), eq(academicLogsTable.status, "pending"),
        inArray(academicLogsTable.studentId, departmentStudents), reviewer.role === "professor" ? eq(academicLogsTable.supervisorId, reviewer.id) : undefined)).returning();
    } else if (logType === "conference") {
      updatedRows = await db.update(conferencesTable).set(updateData).where(and(eq(conferencesTable.id, id), eq(conferencesTable.status, "pending"),
        inArray(conferencesTable.studentId, departmentStudents), reviewer.role === "professor" ? eq(conferencesTable.supervisorId, reviewer.id) : undefined)).returning();
    } else if (logType === "clinical_work") {
      updatedRows = await db.update(clinicalWorkLogsTable).set(updateData).where(and(eq(clinicalWorkLogsTable.id, id), eq(clinicalWorkLogsTable.status, "pending"), isNull(clinicalWorkLogsTable.deletedAt),
        inArray(clinicalWorkLogsTable.studentId, departmentStudents), reviewer.role === "professor" ? eq(clinicalWorkLogsTable.supervisorId, reviewer.id) : undefined)).returning();
    }

    if (updatedRows.length === 0) {
      res.status(404).json({ message: "Log not found" });
      return;
    }

    if (status === "rejected") {
      // target.studentId is a studentsTable.id; the push needs the student's usersTable.id (AGENTS.md sec 4).
      // The review is already saved, so a failed lookup must not change the response.
      try {
        const [owner] = await db.select({ userId: studentsTable.userId }).from(studentsTable)
          .where(eq(studentsTable.id, target.studentId)).limit(1);
        if (owner) void notifyEntryReturned(owner.userId, logType as PushLogType, id);
      } catch {
        req.log.warn({ logId: id }, "Entry-returned push lookup failed");
      }
    }

    let responseRow = updatedRows[0];
    if (logType === "case") {
      const { photoFileKey: _photoKey, ...rest } = redactPsychiatryShortCaseId(responseRow);
      responseRow = rest;
    } else if (logType === "conference") {
      const { certificateFileKey: _certKey, ...rest } = responseRow;
      responseRow = rest;
    }
    res.json(responseRow);
  } catch (error) {
    req.log.error({ logType: req.params.logType, logId: req.params.logId, status: 500 }, "Error updating log review status");
    res.status(500).json({ message: "Internal server error" });
  }
});

const batchLogTypes = ["case", "procedure", "academic", "conference", "clinical_work"] as const;
const batchVerifySchema = z.object({
  items: z.array(z.object({
    logType: z.enum(batchLogTypes),
    logId: z.number().int().positive(),
  }).strict()).min(1).max(50),
}).strict();

// The five tables share the columns used below (id, studentId, supervisorId, status and the review
// columns), so they are typed as one of them. Drizzle still queries the real table object.
// lookupFilter and updateFilter mirror the soft-delete conditions of the single-item review above.
type ReviewableTable = typeof conferencesTable;
const batchTargets = {
  case: { table: caseLogsTable as unknown as ReviewableTable, tableName: "case_logs",
    lookupFilter: undefined, updateFilter: isNull(caseLogsTable.deletedAt) },
  procedure: { table: procedureLogsTable as unknown as ReviewableTable, tableName: "procedure_logs",
    lookupFilter: undefined, updateFilter: isNull(procedureLogsTable.deletedAt) },
  academic: { table: academicLogsTable as unknown as ReviewableTable, tableName: "academic_logs",
    lookupFilter: undefined, updateFilter: undefined },
  conference: { table: conferencesTable, tableName: "conferences",
    lookupFilter: undefined, updateFilter: undefined },
  clinical_work: { table: clinicalWorkLogsTable as unknown as ReviewableTable, tableName: "clinical_work_logs",
    lookupFilter: isNull(clinicalWorkLogsTable.deletedAt), updateFilter: isNull(clinicalWorkLogsTable.deletedAt) },
};

// POST /api/logs/batch-verify
router.post("/batch-verify", requireAuth, requireRole(["professor", "hod"]), requireDepartment,
  validate(batchVerifySchema), async (req, res) => {
  const reviewer = req.user!;
  const { items } = req.body as z.infer<typeof batchVerifySchema>;
  try {
    const keyOf = (logType: string, logId: number) => `${logType}:${logId}`;
    if (new Set(items.map((item) => keyOf(item.logType, item.logId))).size !== items.length) {
      res.status(400).json({ message: "Duplicate entries in batch" });
      return;
    }

    const groups = batchLogTypes
      .map((logType) => ({ logType, ids: items.filter((item) => item.logType === logType).map((item) => item.logId) }))
      .filter((group) => group.ids.length > 0);

    // Ownership comes only from the database. table.studentId is a studentsTable.id and is joined
    // to studentsTable.id alone; supervisorId and reviewer.id are both usersTable.id.
    const targets = new Map<string, { supervisorId: number | null; departmentId: number | null }>();
    for (const { logType, ids } of groups) {
      const { table, lookupFilter } = batchTargets[logType];
      const rows = await db.select({ id: table.id, supervisorId: table.supervisorId, studentId: table.studentId,
        departmentId: usersTable.departmentId })
        .from(table)
        .innerJoin(studentsTable, eq(table.studentId, studentsTable.id))
        .innerJoin(usersTable, eq(studentsTable.userId, usersTable.id))
        .where(and(inArray(table.id, ids), lookupFilter));
      for (const row of rows) targets.set(keyOf(logType, row.id), row);
    }
    // Psychiatry short cases take a rating, so each one is verified on its own screen.
    const caseIds = groups.find((group) => group.logType === "case")?.ids ?? [];
    const ratedCaseIds = new Set(caseIds.length ? (await db.select({ id: caseLogsTable.id, category: caseLogsTable.category, customFields: caseLogsTable.customFields })
      .from(caseLogsTable).where(inArray(caseLogsTable.id, caseIds))).filter(isPsychiatryShortCase).map((row) => row.id) : []);

    // All or nothing: one entry that is missing or not the caller's rejects the whole batch, with the
    // same status and body whichever of those it is (SEC-34).
    const ownsEveryItem = items.every((item) => {
      const target = targets.get(keyOf(item.logType, item.logId));
      return !!target && !!target.departmentId && target.departmentId === reviewer.departmentId
        && (reviewer.role !== "professor" || target.supervisorId === reviewer.id);
    });
    if (!ownsEveryItem) {
      res.status(403).json({ message: "Log not found or not assigned to you" });
      return;
    }

    // Where a completion policy requires the reviewer to confirm the role performed, procedures
    // must be reviewed one at a time.
    const proceduresNeedReview = items.some((item) => item.logType === "procedure")
      && !!(await departmentPolicy(reviewer.departmentId!)).policy;

    const departmentStudents = db.select({ id: studentsTable.id }).from(studentsTable)
      .innerJoin(usersTable, eq(studentsTable.userId, usersTable.id))
      .where(and(eq(usersTable.departmentId, reviewer.departmentId!), eq(usersTable.status, "approved")));

    const verified = new Set<string>();
    await db.transaction(async (tx) => {
      for (const { logType, ids } of groups) {
        if (logType === "procedure" && proceduresNeedReview) continue;
        const batchIds = logType === "case" ? ids.filter((id) => !ratedCaseIds.has(id)) : ids;
        if (batchIds.length === 0) continue;
        const { table, tableName, updateFilter } = batchTargets[logType];
        const updateData = { status: "verified" as const, facultyRemarks: null, reviewedBy: reviewer.id, reviewedAt: new Date() };
        const values = logType === "academic" ? { ...updateData, facultyGrade: null } : updateData;
        const updated = await tx.update(table).set(values).where(and(inArray(table.id, batchIds), eq(table.status, "pending"), updateFilter,
          inArray(table.studentId, departmentStudents), reviewer.role === "professor" ? eq(table.supervisorId, reviewer.id) : undefined))
          .returning({ id: table.id });
        if (updated.length === 0) continue;
        await tx.insert(auditTable).values(updated.map((row) => ({
          tableName, recordId: String(row.id), action: "UPDATE" as const, performedById: reviewer.id,
          beforeState: { status: "pending" }, afterState: { status: "verified", source: "batch_verify" },
        })));
        for (const row of updated) verified.add(keyOf(logType, row.id));
      }
    });

    const results = items.map(({ logType, logId }) => ({
      logType,
      logId,
      outcome: (logType === "procedure" && proceduresNeedReview) || (logType === "case" && ratedCaseIds.has(logId)) ? "needs_individual_review"
        : verified.has(keyOf(logType, logId)) ? "verified" : "not_pending",
    }));
    const notPending = results.filter((result) => result.outcome === "not_pending").length;
    if (notPending === results.length) {
      res.status(404).json({ message: "Log not found" });
      return;
    }

    req.log.info({ reviewerId: reviewer.id, requested: items.length, verified: verified.size, notPending,
      needsIndividualReview: results.length - verified.size - notPending, status: 200 }, "Batch verify");
    res.json({ verifiedCount: verified.size, results });
  } catch (error) {
    // The error object is deliberately not logged: it can carry row data.
    req.log.error({ reviewerId: reviewer.id, requested: items.length, status: 500 }, "Error in batch verify");
    res.status(500).json({ message: "Internal server error" });
  }
});

export default router;
