import { Router, type IRouter } from "express";
import { db, caseLogsTable, procedureLogsTable, academicLogsTable, studentsTable, usersTable, conferencesTable, departmentConfigsTable, clinicalWorkLogsTable } from "@workspace/db";
import { eq, and, inArray, isNull } from "drizzle-orm";
import { requireAuth, requireRole, requireDepartment } from "../middlewares/auth.js";
import { z } from "zod";
import { validate } from "../lib/validation.js";
import { resolveConfigDepartmentId } from "../lib/department-config-source.js";
import { PROCEDURE_ROLE_CODES, redactPsychiatryShortCaseId, resolveProcedureFieldDefinitions } from "@workspace/api-zod";

import { departmentPolicy, reviewRoles } from "../lib/completion-policy.js";
import { notifyEntryReturned, type PushLogType } from "../lib/push.js";

const router: IRouter = Router();

// PATCH /api/logs/:logType/:logId/review
router.patch("/:logType/:logId/review", requireAuth, requireRole(["professor", "hod"]), requireDepartment,
  validate(z.object({
    status: z.enum(["verified", "rejected"]),
    comments: z.string().max(10000).optional(),
    facultyVerifiedLevel: z.string().max(500).optional(),
    facultyGrade: z.enum(["A+", "A", "B+", "B", "C"]).optional()
  }).strict()), async (req, res) => {
  try {
    const { logType, logId } = req.params;
    const { status, comments, facultyVerifiedLevel, facultyGrade } = req.body;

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
    let target: { supervisorId: number | null; studentId: number } | undefined;

    if (logType === "case") {
      [target] = await db.select({ supervisorId: caseLogsTable.supervisorId, studentId: caseLogsTable.studentId })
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
      updatedRows = await db.update(caseLogsTable).set(updateData).where(and(eq(caseLogsTable.id, id), eq(caseLogsTable.status, "pending"), isNull(caseLogsTable.deletedAt),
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

export default router;
