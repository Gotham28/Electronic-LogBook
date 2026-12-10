import { departmentCompletion } from "../lib/department-completion.js";
import { Router } from "express";
import { db, usersTable, studentsTable, departmentsTable, departmentConfigsTable, procedureTypesTable, caseLogsTable, procedureLogsTable, academicLogsTable, departmentCatalogTable, paymentsTable, leaveRecordsTable, leaveApplicationsTable, assessmentsTable, appraisalsTable, assignmentRecipientsTable, attendanceLogsTable, attendanceMonthlySignoffsTable, certificationsTable, postingsTable, thesisMilestonesTable, researchTable, auditTable, assignmentsTable, assignmentTypesTable, clinicalWorkLogsTable, conferencesTable, awardsTable, postingProcedureTargetsTable } from "@workspace/db";
import { eq, and, count, inArray, sql, or, isNull } from "drizzle-orm";
import { z } from "zod";
import bcrypt from "bcryptjs";
import { randomBytes } from "node:crypto";
import { splitLeaveDaysByYear } from "../lib/leave.js";
import { requireAuth, requireRole, requireDepartment } from "../middlewares/auth.js";
import { completionPercent, configSchema, dateSchema, emailSchema, nameSchema, passwordSchema, targetSchema, validate } from "../lib/validation.js";
import { resolveConfigDepartmentId } from "../lib/department-config-source.js";
import { recomputeProcedureRequirement, recomputeCatalogRequirements } from "../lib/department-requirements.js";
import { clinicalWorkTarget, verifiedClinicalWorkCounts } from "../lib/clinical-work-progress.js";
import { getEmailFailure, sendAccountCreatedEmail, sendStudentApprovalEmail } from "../lib/mailer.js";
import { departmentLogbookSectionsTable } from "@workspace/db";
import { getDepartmentFeatures } from "../lib/department-features.js";
import { resolveConfigDepartmentId as resolveConfigDept } from "../lib/department-config-source.js";
import {
  PROCEDURE_LOG_FIELDS,
  logCustomFieldDefinitionsSchema,
  procedureFieldIdSchema,
  procedureFieldDefinitionsSchema,
  normalizeProcedureFieldDefinitions,
  resolveProcedureFieldDefinitions,
} from "@workspace/api-zod";

const router = Router();

async function isLogbookCatalogOption(departmentId: number, entryId: number) {
  const [row] = await db.select({ id: departmentLogbookSectionsTable.id }).from(departmentLogbookSectionsTable)
    .innerJoin(departmentCatalogTable, and(eq(departmentCatalogTable.departmentId, departmentLogbookSectionsTable.departmentId),
      eq(departmentCatalogTable.value, departmentLogbookSectionsTable.value), eq(departmentCatalogTable.kind, "academic")))
    .where(and(eq(departmentLogbookSectionsTable.departmentId, departmentId), eq(departmentCatalogTable.id, entryId))).limit(1);
  return !!row;
}

// Only HODs can access these routes
router.use(requireAuth, requireRole(["hod"]), requireDepartment);
router.param("id", (req, res, next, value) => {
  if (!Number.isSafeInteger(Number(value)) || Number(value) <= 0) { res.status(400).json({ message: "Invalid record ID" }); return; }
  next();
});

router.post("/users/:id/reactivate", validate(z.object({}).strict()), async (req, res) => {
  const [account] = await db.update(usersTable).set({ status: "approved", sessionVersion: sql`${usersTable.sessionVersion} + 1` })
    .where(and(eq(usersTable.id, Number(req.params.id)), eq(usersTable.departmentId, req.user!.departmentId!),
      inArray(usersTable.role, ["student", "professor"]), eq(usersTable.status, "rejected"))).returning({ id: usersTable.id });
  if (!account) { res.status(404).json({ message: "Inactive account not found in your department" }); return; }
  res.json({ message: "Account reactivated. The user must sign in again." });
});

// GET /api/admin/students/pending
// List all students pending approval
router.get("/students/pending", async (req, res) => {
  try {
    const departmentId = req.user?.departmentId;
    const conditions = [
      eq(usersTable.role, "student"), 
      eq(usersTable.status, "pending")
    ];
    conditions.push(eq(usersTable.departmentId, departmentId!));

    const pendingUsers = await db
      .select({
        id: usersTable.id,
        fullName: usersTable.fullName,
        email: usersTable.email,
        registrationNumber: studentsTable.registrationNumber,
        batch: studentsTable.batch,
        dateOfJoining: studentsTable.dateOfJoining,
        kuhsId: studentsTable.kuhsId,
        specialty: studentsTable.specialty,
        department: departmentsTable.name,
        createdAt: usersTable.createdAt
      })
      .from(usersTable)
      .innerJoin(studentsTable, eq(usersTable.id, studentsTable.userId))
      .leftJoin(departmentsTable, eq(usersTable.departmentId, departmentsTable.id))
      .where(and(...conditions));

    res.json(pendingUsers);
  } catch (error) {
    req.log.error({ departmentId: req.user!.departmentId, status: 500 }, "Error fetching pending students");
    res.status(500).json({ message: "Internal server error" });
  }
});

// POST /api/admin/students/:id/approve
// Approve a student account
router.post("/students/:id/approve", async (req, res) => {
  try {
    const userId = parseInt(req.params.id);
    if (isNaN(userId)) {
      res.status(400).json({ message: "Invalid user ID" });
      return;
    }

    const departmentId = req.user?.departmentId;
    const [target] = await db.select({ id: usersTable.id, email: usersTable.email, fullName: usersTable.fullName,
      departmentId: usersTable.departmentId, adminProvisioned: studentsTable.adminProvisioned })
      .from(usersTable)
      .leftJoin(studentsTable, eq(studentsTable.userId, usersTable.id))
      .where(and(eq(usersTable.id, userId), eq(usersTable.role, "student"), eq(usersTable.status, "pending")))
      .limit(1);
    // Nonexistent id and wrong-department both return the same status and body (SEC-36):
    // an HOD probing ids cannot tell "no such student" from "real student, other department".
    if (!target || target.departmentId !== departmentId) {
      res.status(403).json({ message: "Cannot approve a student outside your department" });
      return;
    }

    // target.id (and therefore userId, since the lookup above matched eq(usersTable.id, userId))
    // is a usersTable.id. paymentsTable.userId is also a usersTable.id (see lib/db/src/schema/payments.ts),
    // so no separate studentsTable lookup is needed to compare them.
    if (!target.adminProvisioned) {
      const [paidPayment] = await db.select({ id: paymentsTable.id }).from(paymentsTable)
        .where(and(eq(paymentsTable.userId, userId), eq(paymentsTable.status, "paid"))).limit(1);
      if (!paidPayment) {
        res.status(402).json({ message: "This student has not completed payment and cannot be approved yet" });
        return;
      }
    }

    const [approved] = await db.update(usersTable)
      .set({ status: "approved" })
      .where(and(eq(usersTable.id, userId), eq(usersTable.departmentId, departmentId!), eq(usersTable.status, "pending")))
      .returning({ id: usersTable.id });

    if (!approved) {
      res.status(409).json({ message: "Student status changed before approval could be completed" });
      return;
    }

    let emailAccepted = false;
    try {
      const [department] = await db.select({ name: departmentsTable.name }).from(departmentsTable)
        .where(eq(departmentsTable.id, target.departmentId!)).limit(1);
      if (!department) throw new Error("Department details unavailable");
      await sendStudentApprovalEmail(target.email, target.fullName, department.name);
      emailAccepted = true;
    } catch {
      req.log.error({ userId, departmentId, status: 200 }, "Student approval email failed");
    }

    res.json({ message: "Student approved successfully", emailAccepted });
  } catch (error) {
    req.log.error({ userId: req.params.id, status: 500 }, "Error approving student");
    res.status(500).json({ message: "Internal server error" });
  }
});

// PATCH /api/admin/students/:id/date-of-joining
// Update a student's date of joining within the HOD's own department
router.patch(
  "/students/:id/date-of-joining",
  validate(z.object({ dateOfJoining: dateSchema }).strict()),
  async (req, res) => {
    try {
      const userId = Number(req.params.id);
      const { dateOfJoining } = req.body as { dateOfJoining: string };
      const departmentId = req.user?.departmentId;

      // :id is usersTable.id; resolve the student profile via studentsTable.userId.
      const [target] = await db
        .select({
          id: usersTable.id,
          departmentId: usersTable.departmentId,
          profileId: studentsTable.id,
          dateOfJoining: studentsTable.dateOfJoining,
        })
        .from(usersTable)
        .innerJoin(studentsTable, eq(studentsTable.userId, usersTable.id))
        .where(and(eq(usersTable.id, userId), eq(usersTable.role, "student")))
        .limit(1);

      // Nonexistent id, non-student id, and other-department all return the same status and body (SEC-36, B2).
      if (!target || !departmentId || target.departmentId !== departmentId) {
        res.status(403).json({ message: "Cannot edit a student outside your department" });
        return;
      }

      const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
      if (dateOfJoining > today) {
        res.status(400).json({ message: "Date of joining cannot be in the future" });
        return;
      }

      if (dateOfJoining === target.dateOfJoining) {
        res.json({ id: userId, dateOfJoining });
        return;
      }

      const hodDepartmentId = departmentId;
      const updated = await db.transaction(async (tx) => {
        const [row] = await tx
          .update(studentsTable)
          .set({ dateOfJoining })
          .where(
            and(
              eq(studentsTable.id, target.profileId),
              eq(studentsTable.userId, userId),
              sql`EXISTS (SELECT 1 FROM ${usersTable} WHERE ${usersTable.id} = ${studentsTable.userId} AND ${usersTable.role} = 'student' AND ${usersTable.departmentId} = ${hodDepartmentId})`,
            ),
          )
          .returning({ id: studentsTable.id });

        if (!row) {
          return false;
        }

        await tx.insert(auditTable).values({
          tableName: "students",
          recordId: String(target.profileId),
          action: "UPDATE",
          performedById: req.user!.id,
          beforeState: {
            eventType: "date_of_joining_change",
            userId,
            dateOfJoining: target.dateOfJoining,
          },
          afterState: {
            eventType: "date_of_joining_change",
            userId,
            dateOfJoining,
          },
        });

        return true;
      });

      if (!updated) {
        res.status(403).json({ message: "Cannot edit a student outside your department" });
        return;
      }

      res.json({ id: userId, dateOfJoining });
    } catch (error) {
      req.log.error({ userId: req.params.id, status: 500 }, "Error updating date of joining");
      res.status(500).json({ message: "Internal server error" });
    }
  }
);

// POST /api/admin/students/:id/reject
// Reject (delete) a pending student account
router.post("/students/:id/reject", async (req, res) => {
  try {
    const userId = parseInt(req.params.id);
    if (isNaN(userId)) {
      res.status(400).json({ message: "Invalid user ID" });
      return;
    }

    // Only allow rejecting pending students in HOD's own department
    const departmentId = req.user?.departmentId;
    const [target] = await db.select().from(usersTable)
      .where(and(eq(usersTable.id, userId), eq(usersTable.role, "student"), eq(usersTable.status, "pending")))
      .limit(1);

    // Nonexistent id and wrong-department both return the same status and body (SEC-36):
    // an HOD probing ids cannot tell "no such student" from "real student, other department".
    if (!target || target.departmentId !== departmentId) {
      res.status(403).json({ message: "Cannot reject a student outside your department" });
      return;
    }

    await db.update(usersTable).set({ status: "rejected", sessionVersion: sql`${usersTable.sessionVersion} + 1` })
      .where(and(eq(usersTable.id, userId), eq(usersTable.departmentId, departmentId!), eq(usersTable.status, "pending")));

    res.json({ message: "Student registration rejected" });
  } catch (error) {
    req.log.error({ userId: req.params.id, status: 500 }, "Error rejecting student");
    res.status(500).json({ message: "Internal server error" });
  }
});

// DELETE /api/admin/users/:id
// Remove a student or professor from the department roster
router.delete("/users/:id", async (req, res) => {
  try {
    const userId = parseInt(req.params.id);
    if (isNaN(userId)) {
      res.status(400).json({ message: "Invalid user ID" });
      return;
    }

    const departmentId = req.user?.departmentId;
    const [target] = await db.select().from(usersTable).where(eq(usersTable.id, userId)).limit(1);

    // Nonexistent id and wrong-department/role both return the same status and body
    // (SEC-36): an HOD probing ids cannot tell "no such user" from "real user, not theirs
    // to remove".
    if (!target || target.departmentId !== departmentId || !["student", "professor"].includes(target.role)) {
      res.status(403).json({ message: "Cannot remove a user outside your department" });
      return;
    }
    // Prevent removing yourself
    if (target.id === req.user?.id) {
      res.status(400).json({ message: "Cannot remove your own account" });
      return;
    }

    // Revoke access while preserving logbooks, assignments and their audit history.
    await db.update(usersTable).set({ status: "rejected", sessionVersion: sql`${usersTable.sessionVersion} + 1` })
      .where(and(eq(usersTable.id, userId), eq(usersTable.departmentId, departmentId!), inArray(usersTable.role, ["student", "professor"])));

    res.json({ message: "Account deactivated; records retained" });
  } catch (error: any) {
    if (error.code === "23503") {
      res.status(409).json({ message: "This student has existing logs or records and cannot be removed. Please contact an administrator if removal is required." });
      return;
    }
    req.log.error({ userId: req.params.id, status: 500 }, "Error removing user");
    res.status(500).json({ message: "Internal server error" });
  }
});


const TEST_HOD_ACCOUNT_CREATION_MESSAGE = "Test HOD accounts cannot create faculty or resident accounts.";

async function resolveAccountCreationDepartment(
  departmentId: number,
): Promise<{ ok: true; name: string } | { ok: false; status: 403 | 404; message: string }> {
  const [dept] = await db
    .select({ name: departmentsTable.name, isTest: departmentsTable.isTest })
    .from(departmentsTable)
    .where(eq(departmentsTable.id, departmentId))
    .limit(1);

  if (!dept) {
    return { ok: false, status: 404, message: "Department not found" };
  }
  if (dept.isTest !== false) {
    return { ok: false, status: 403, message: TEST_HOD_ACCOUNT_CREATION_MESSAGE };
  }
  return { ok: true, name: dept.name };
}

// POST /api/admin/professors
// Create a new professor account
router.post("/professors", validate(z.object({ fullName: nameSchema, email: emailSchema }).strict()), async (req, res) => {
  try {
    const { fullName, email } = req.body;
    const departmentId = req.user!.departmentId!;
    const department = await resolveAccountCreationDepartment(departmentId);
    if (!department.ok) {
      res.status(department.status).json({ message: department.message });
      return;
    }

    const existingUser = await db.select().from(usersTable).where(eq(usersTable.email, email)).limit(1);
    if (existingUser.length > 0) {
      res.status(400).json({ message: "Email already registered" });
      return;
    }

    const initialPassword = randomBytes(24).toString("base64url");
    const passwordHash = await bcrypt.hash(initialPassword, 12);

    const [newProf] = await db.insert(usersTable).values({
      fullName,
      email,
      passwordHash,
      role: "professor",
      status: "approved", // Professors created by HOD are auto-approved
      departmentId
    }).returning();

    let emailAccepted = false;
    let emailFailure: ReturnType<typeof getEmailFailure> | undefined;
    try {
      await sendAccountCreatedEmail(email, fullName, initialPassword, "professor", department.name);
      emailAccepted = true;
    } catch (error) {
      // Id only: the welcome email carries the plaintext password, so its error is never logged.
      emailFailure = getEmailFailure(error);
      req.log.error({ userId: newProf.id, status: 201, ...emailFailure }, "Faculty welcome email failed");
      // Continue without returning error to allow account creation to succeed
    }

    res.status(201).json({ 
      message: "Faculty account created successfully",
      emailAccepted,
      ...(emailFailure ? { emailFailure } : {}),
      professor: {
        id: newProf.id,
        fullName: newProf.fullName,
        email: newProf.email,
        departmentId: newProf.departmentId
      }
    });
  } catch (error) {
    // Never the error object itself: a failed insert throws DrizzleQueryError, whose
    // message carries the SQL plus every bound parameter - including the generated
    // professor password hash. Id and status code only, matching app.ts:96.
    req.log.error({ departmentId: req.user!.departmentId, status: 500 }, "Error creating professor");
    res.status(500).json({ message: "Internal server error" });
  }
});

// POST /api/admin/students
// Create a new student account
router.post("/students", validate(z.object({
  fullName: nameSchema,
  email: emailSchema,
  password: passwordSchema,
  registrationNumber: z.string().trim().max(100).optional().nullable(),
  batch: z.string().trim().min(1).max(40),
  dateOfJoining: dateSchema,
  kuhsId: nameSchema
}).strict()), async (req, res) => {
  try {
    const { fullName, email, password, registrationNumber, batch, dateOfJoining, kuhsId } = req.body;

    if (!fullName || !email || !password || !batch || !dateOfJoining || !kuhsId) {
      res.status(400).json({ message: "All fields are required" });
      return;
    }

    const departmentId = req.user!.departmentId!;
    const department = await resolveAccountCreationDepartment(departmentId);
    if (!department.ok) {
      res.status(department.status).json({ message: department.message });
      return;
    }

    const existingUser = await db.select().from(usersTable).where(eq(usersTable.email, email)).limit(1);
    if (existingUser.length > 0) {
      res.status(400).json({ message: "Email already registered" });
      return;
    }

    const passwordHash = await bcrypt.hash(password, 12);

    const newStudent = await db.transaction(async (tx) => {
      const [user] = await tx.insert(usersTable).values({
        fullName,
        email,
        passwordHash,
        role: "student",
        status: "approved", // Students created by HOD are auto-approved
        departmentId
      }).returning();
      
      await tx.insert(studentsTable).values({
        userId: user.id,
        registrationNumber,
        batch,
        dateOfJoining,
        kuhsId,
        specialty: department.name || ""
      });

      return user;
    });

    try {
      await sendAccountCreatedEmail(email, fullName, password, "student", department.name);
    } catch {
      // Id only: the welcome email carries the plaintext password, so its error is never logged.
      req.log.error({ userId: newStudent.id, status: 201 }, "Student welcome email failed");
      // Continue without returning error to allow account creation to succeed
    }

    res.status(201).json({ 
      message: "Student account created successfully",
      student: {
        id: newStudent.id,
        fullName: newStudent.fullName,
        email: newStudent.email,
        departmentId: newStudent.departmentId
      }
    });
  } catch (error) {
    // Never the error object itself: a failed insert throws DrizzleQueryError, whose
    // message carries the SQL plus every bound parameter - including the new student's
    // passwordHash. Id and status code only.
    req.log.error({ departmentId: req.user!.departmentId, status: 500 }, "Error creating student");
    res.status(500).json({ message: "Internal server error" });
  }
});

// GET /api/admin/leaves/pending
// List all pending leave requests for the department
router.get("/leaves/pending", async (req, res) => {
  try {
    const { leaveRecordsTable } = await import("@workspace/db");
    
    // Leave records are scoped through their student's current department.
    const pendingLeaves = await db
      .select({
        id: leaveRecordsTable.id,
        number: leaveRecordsTable.id, // for frontend compat
        fromDate: leaveRecordsTable.startDate,
        toDate: leaveRecordsTable.endDate,
        type: leaveRecordsTable.leaveType,
        reason: leaveRecordsTable.reason,
        status: leaveRecordsTable.status,
        residentName: usersTable.fullName,
        residentId: studentsTable.id
      })
      .from(leaveRecordsTable)
      .innerJoin(studentsTable, eq(leaveRecordsTable.studentId, studentsTable.id))
      .innerJoin(usersTable, eq(studentsTable.userId, usersTable.id))
      .where(and(eq(leaveRecordsTable.status, "pending"), eq(usersTable.departmentId, req.user!.departmentId!)));

    const { resolveConfigDepartmentId } = await import("../lib/department-config-source.js");
    const { departmentCatalogTable } = await import("@workspace/db");
    
    const configSourceId = await resolveConfigDepartmentId(req.user!.departmentId!);
    const leaveTypes = await db.select({ value: departmentCatalogTable.value, required: departmentCatalogTable.required }).from(departmentCatalogTable).where(and(eq(departmentCatalogTable.departmentId, configSourceId), eq(departmentCatalogTable.kind, "leave_type")));
    const limits = Object.fromEntries(leaveTypes.map(t => [t.value, t.required]));

    // Allowances are per calendar year, so each request is measured against the leave taken
    // in the year it starts in - the same rule POST /students/:id/leave-records enforces.
    const studentIds = [...new Set(pendingLeaves.map(l => l.residentId))];
    const usageKey = (studentId: number, year: string, leaveType: string) => `${studentId}|${year}|${leaveType}`;
    const approvedUsedMap: Record<string, number> = {};
    
    if (studentIds.length > 0) {
      const allRelevantLeaves = await db.select({ 
        studentId: leaveRecordsTable.studentId, 
        leaveType: leaveRecordsTable.leaveType, 
        startDate: leaveRecordsTable.startDate, 
        endDate: leaveRecordsTable.endDate 
      })
      .from(leaveRecordsTable)
      .where(and(inArray(leaveRecordsTable.studentId, studentIds), eq(leaveRecordsTable.status, 'approved')));

      for (const l of allRelevantLeaves) {
        if (!l.startDate || !l.endDate) continue;
        const splits = splitLeaveDaysByYear(String(l.startDate), String(l.endDate));
        for (const split of splits) {
          const key = usageKey(l.studentId, split.year, l.leaveType);
          approvedUsedMap[key] = (approvedUsedMap[key] || 0) + split.days;
        }
      }
    }

    const mappedLeaves = pendingLeaves.map(leave => {
      const splits = splitLeaveDaysByYear(String(leave.fromDate), String(leave.toDate));
      const totalDays = splits.reduce((sum, s) => sum + s.days, 0);
      
      const total = limits[leave.type];
      const availableByYear = splits.map(split => {
        if (typeof total !== 'number') return { year: split.year, available: null };
        const used = approvedUsedMap[usageKey(leave.residentId, split.year, leave.type)] || 0;
        return { year: split.year, available: total - used };
      });

      return { 
        ...leave, 
        totalDays: totalDays > 0 ? totalDays : 1, 
        availableByYear 
      };
    });

    res.json(mappedLeaves);
  } catch (error) {
    req.log.error({ departmentId: req.user!.departmentId, status: 500 }, "Error fetching pending leaves");
    res.status(500).json({ message: "Internal server error" });
  }
});

// POST /api/admin/leaves/:id/action
router.post("/leaves/:id/action", async (req, res) => {
  try {
    const leaveId = parseInt(req.params.id);
    const { action } = req.body; // "approve" or "reject"
    const { leaveRecordsTable } = await import("@workspace/db");

    if (!["approve", "reject"].includes(action)) {
      res.status(400).json({ message: "Invalid action" });
      return;
    }

    const status = action === "approve" ? "approved" : "rejected";

    const [updated] = await db.update(leaveRecordsTable)
      .set({ 
        status, 
        reviewedBy: req.user?.id 
      })
      .where(and(eq(leaveRecordsTable.id, leaveId), eq(leaveRecordsTable.status, "pending"),
        inArray(leaveRecordsTable.studentId, db.select({ id: studentsTable.id }).from(studentsTable)
          .innerJoin(usersTable, eq(studentsTable.userId, usersTable.id)).where(eq(usersTable.departmentId, req.user!.departmentId!)))))
      .returning();

    if (!updated) {
      res.status(404).json({ message: "Leave not found" });
      return;
    }

    res.json({ message: `Leave ${status} successfully` });
  } catch (error) {
    req.log.error({ leaveId: req.params.id, status: 500 }, "Error updating leave status");
    res.status(500).json({ message: "Internal server error" });
  }
});

// GET /api/admin/department/config
router.get("/department/config", async (req, res) => {
  try {
    const departmentId = req.user?.departmentId;
    if (!departmentId) {
      res.status(400).json({ message: "No department assigned" });
      return;
    }

    const configSourceId = await resolveConfigDepartmentId(departmentId);
    const [config] = await db.select().from(departmentConfigsTable).where(eq(departmentConfigsTable.departmentId, configSourceId));
    res.json(config || null);
  } catch (error) {
    req.log.error({ departmentId: req.user!.departmentId, status: 500 }, "Error fetching department config");
    res.status(500).json({ message: "Internal server error" });
  }
});

// POST /api/admin/department/config
router.post("/department/config", validate(configSchema), async (req, res) => {
  try {
    const departmentId = req.user?.departmentId;
    if (!departmentId) {
      res.status(400).json({ message: "No department assigned" });
      return;
    }

    const [dept] = await db.select({ configSourceDepartmentId: departmentsTable.configSourceDepartmentId }).from(departmentsTable).where(eq(departmentsTable.id, departmentId));
    if (dept?.configSourceDepartmentId !== null) {
      res.status(403).json({ message: "Test departments cannot modify mirrored settings" });
      return;
    }

    const { enabledFeatures } = req.body;

    const existing = await db.select().from(departmentConfigsTable).where(eq(departmentConfigsTable.departmentId, departmentId));
    
    if (existing.length > 0) {
      const [updated] = await db.update(departmentConfigsTable).set({
        enabledFeatures: enabledFeatures ?? existing[0].enabledFeatures
      }).where(eq(departmentConfigsTable.departmentId, departmentId)).returning();
      res.json(updated);
      return;
    } else {
      const [inserted] = await db.insert(departmentConfigsTable).values({
        departmentId,
        enabledFeatures: { procedureExperience: true, ...(enabledFeatures ?? {}) }
      }).returning();
      res.json(inserted);
      return;
    }
  } catch (error) {
    req.log.error({ departmentId: req.user!.departmentId, status: 500 }, "Error updating department config");
    res.status(500).json({ message: "Internal server error" });
  }
});

// GET /api/admin/department/case-log-fields
router.get("/department/case-log-fields", async (req, res) => {
  try {
    const departmentId = req.user?.departmentId;
    if (!departmentId) {
      res.status(400).json({ message: "No department assigned" });
      return;
    }
    const [dept] = await db.select({ configSourceDepartmentId: departmentsTable.configSourceDepartmentId })
      .from(departmentsTable).where(eq(departmentsTable.id, departmentId)).limit(1);
    const { caseLogFields } = await getDepartmentFeatures(departmentId);
    res.json({
      readOnlyConfig: dept?.configSourceDepartmentId !== null,
      fields: caseLogFields ?? [],
    });
  } catch {
    req.log.error({ departmentId: req.user!.departmentId, status: 500 }, "Error fetching case log fields");
    res.status(500).json({ message: "Internal server error" });
  }
});

// PATCH /api/admin/department/case-log-fields
router.patch("/department/case-log-fields", validate(z.object({
  fields: logCustomFieldDefinitionsSchema,
}).strict()), async (req, res) => {
  try {
    const departmentId = req.user?.departmentId;
    if (!departmentId) {
      res.status(400).json({ message: "No department assigned" });
      return;
    }
    const [dept] = await db.select({ configSourceDepartmentId: departmentsTable.configSourceDepartmentId })
      .from(departmentsTable).where(eq(departmentsTable.id, departmentId)).limit(1);
    if (dept?.configSourceDepartmentId !== null) {
      res.status(403).json({ message: "Test departments cannot modify mirrored settings" });
      return;
    }
    const nextFields = req.body.fields;
    await db.transaction(async (tx) => {
      const [existingConfig] = await tx.select({ id: departmentConfigsTable.id })
        .from(departmentConfigsTable).where(eq(departmentConfigsTable.departmentId, departmentId)).limit(1);
      if (existingConfig) {
        await tx.update(departmentConfigsTable)
          .set({ caseLogFields: nextFields })
          .where(eq(departmentConfigsTable.departmentId, departmentId));
      } else {
        await tx.insert(departmentConfigsTable).values({
          departmentId,
          caseLogFields: nextFields,
        });
      }
    });
    res.json({ readOnlyConfig: false, fields: nextFields });
  } catch {
    req.log.error({ departmentId: req.user!.departmentId, status: 500 }, "Error updating case log fields");
    res.status(500).json({ message: "Internal server error" });
  }
});

// GET /api/admin/department/procedure-fields
router.get("/department/procedure-fields", async (req, res) => {
  try {
    const departmentId = req.user?.departmentId;
    if (!departmentId) {
      res.status(400).json({ message: "No department assigned" });
      return;
    }
    const [dept] = await db.select({ configSourceDepartmentId: departmentsTable.configSourceDepartmentId })
      .from(departmentsTable).where(eq(departmentsTable.id, departmentId)).limit(1);
    const { features, procedureLogFields } = await getDepartmentFeatures(departmentId);
    const dynamicEnabled = Boolean(features.dynamicProcedureFields);
    const fields = resolveProcedureFieldDefinitions(procedureLogFields, dynamicEnabled);
    res.json({
      enabled: dynamicEnabled,
      readOnlyConfig: dept?.configSourceDepartmentId !== null,
      fields,
    });
  } catch (error) {
    req.log.error({ departmentId: req.user!.departmentId, status: 500 }, "Error fetching procedure fields");
    res.status(500).json({ message: "Internal server error" });
  }
});

// PATCH /api/admin/department/procedure-fields
router.patch("/department/procedure-fields", validate(z.object({
  fields: procedureFieldDefinitionsSchema,
  applyRequiredToExisting: z.boolean().optional(),
  syncAllExisting: z.boolean().optional(),
  toggledRequiredIds: z.array(procedureFieldIdSchema).max(40).optional(),
}).strict()), async (req, res) => {
  try {
    const departmentId = req.user?.departmentId;
    if (!departmentId) {
      res.status(400).json({ message: "No department assigned" });
      return;
    }

    const [dept] = await db.select({ configSourceDepartmentId: departmentsTable.configSourceDepartmentId })
      .from(departmentsTable).where(eq(departmentsTable.id, departmentId)).limit(1);
    if (dept?.configSourceDepartmentId !== null) {
      res.status(403).json({ message: "Test departments cannot modify mirrored settings" });
      return;
    }

    const { features, procedureLogFields: currentRawFields } = await getDepartmentFeatures(departmentId);
    if (!features.dynamicProcedureFields) {
      res.status(403).json({ message: "Dynamic procedure fields are not enabled for this department" });
      return;
    }

    const prevFields = resolveProcedureFieldDefinitions(currentRawFields, true);
    const prevMap = new Map(prevFields.map((field) => [field.id, field]));
    const nextFields = normalizeProcedureFieldDefinitions(req.body.fields);
    const activeIdSet = new Set(nextFields.map((field) => field.id));
    const toggledSet = new Set<string>(req.body.toggledRequiredIds ?? []);
    const applyRequiredToExisting = req.body.applyRequiredToExisting !== false;
    const syncAllExisting = Boolean(req.body.syncAllExisting);

    await db.transaction(async (tx) => {
      const [existingConfig] = await tx.select({ id: departmentConfigsTable.id })
        .from(departmentConfigsTable).where(eq(departmentConfigsTable.departmentId, departmentId)).limit(1);
      if (existingConfig) {
        await tx.update(departmentConfigsTable)
          .set({ procedureLogFields: nextFields })
          .where(eq(departmentConfigsTable.departmentId, departmentId));
      } else {
        await tx.insert(departmentConfigsTable).values({
          departmentId,
          enabledFeatures: features,
          procedureLogFields: nextFields,
        });
      }

      const existingProcedures = await tx.select({
        id: procedureTypesTable.id,
        requiredLogFields: procedureTypesTable.requiredLogFields,
      }).from(procedureTypesTable).where(eq(procedureTypesTable.departmentId, departmentId));

      for (const proc of existingProcedures) {
        let updatedReq: string[];
        if (syncAllExisting) {
          updatedReq = nextFields.filter((field) => field.isRequired).map((field) => field.id);
        } else {
          const pruned = proc.requiredLogFields.filter((id) => activeIdSet.has(id));
          if (applyRequiredToExisting) {
            for (const field of nextFields) {
              const prev = prevMap.get(field.id);
              const isNew = !prev;
              const isToggled = toggledSet.has(field.id) || (prev !== undefined && prev.isRequired !== field.isRequired);
              if (!isNew && !isToggled) continue;
              if (field.isRequired) {
                if (!pruned.includes(field.id)) pruned.push(field.id);
              } else {
                const idx = pruned.indexOf(field.id);
                if (idx !== -1) pruned.splice(idx, 1);
              }
            }
          }
          updatedReq = [...new Set<string>(pruned)];
        }
        const changed = updatedReq.length !== proc.requiredLogFields.length
          || updatedReq.some((id, idx) => proc.requiredLogFields[idx] !== id);
        if (changed) {
          await tx.update(procedureTypesTable)
            .set({ requiredLogFields: updatedReq })
            .where(and(eq(procedureTypesTable.id, proc.id), eq(procedureTypesTable.departmentId, departmentId)));
        }
      }
    });

    res.json({
      enabled: true,
      readOnlyConfig: false,
      fields: nextFields,
    });
  } catch (error) {
    req.log.error({ departmentId: req.user!.departmentId, status: 500 }, "Error updating procedure fields");
    res.status(500).json({ message: "Internal server error" });
  }
});

// GET /api/admin/department/procedures
router.get("/department/procedures", async (req, res) => {
  try {
    const departmentId = req.user?.departmentId;
    if (!departmentId) {
      res.status(400).json({ message: "No department assigned" });
      return;
    }

    const configSourceId = await resolveConfigDepartmentId(departmentId);
    const procedures = await db.select().from(procedureTypesTable).where(eq(procedureTypesTable.departmentId, configSourceId));
    res.json(procedures);
  } catch (error) {
    req.log.error({ departmentId: req.user!.departmentId, status: 500 }, "Error fetching procedures");
    res.status(500).json({ message: "Internal server error" });
  }
});

// POST /api/admin/department/procedures
router.post("/department/procedures", validate(z.object({ name: nameSchema, group: nameSchema, required: targetSchema,
  requiredLogFields: z.array(procedureFieldIdSchema).max(40).optional() }).strict()), async (req, res) => {
  try {
    const departmentId = req.user?.departmentId;
    if (!departmentId) {
      res.status(400).json({ message: "No department assigned" });
      return;
    }

    const [dept] = await db.select({ configSourceDepartmentId: departmentsTable.configSourceDepartmentId }).from(departmentsTable).where(eq(departmentsTable.id, departmentId));
    if (dept?.configSourceDepartmentId !== null) {
      res.status(403).json({ message: "Test departments cannot modify mirrored settings" });
      return;
    }

    const { name, group } = req.body;
    if (!name || !group) {
      res.status(400).json({ message: "Name and group are required" });
      return;
    }

    const { features, procedureLogFields } = await getDepartmentFeatures(departmentId);
    let requiredLogFields: string[];
    if (features.dynamicProcedureFields) {
      const activeFields = resolveProcedureFieldDefinitions(procedureLogFields, true);
      const activeIdSet = new Set(activeFields.map((field) => field.id));
      if (req.body.requiredLogFields !== undefined) {
        const invalid = (req.body.requiredLogFields as string[]).find((id) => !activeIdSet.has(id));
        if (invalid) {
          res.status(400).json({ message: "Unknown procedure field in requiredLogFields" });
          return;
        }
        requiredLogFields = req.body.requiredLogFields;
      } else {
        requiredLogFields = activeFields.filter((field) => field.isRequired).map((field) => field.id);
      }
    } else {
      if (req.body.requiredLogFields !== undefined) {
        const invalid = (req.body.requiredLogFields as string[]).find((id) => !(PROCEDURE_LOG_FIELDS as readonly string[]).includes(id));
        if (invalid) {
          res.status(400).json({ message: "Invalid procedure field" });
          return;
        }
      }
      requiredLogFields = req.body.requiredLogFields
        ?? (features.procedureClinicalDetails ? [...PROCEDURE_LOG_FIELDS] : []);
    }

    const [inserted] = await db.insert(procedureTypesTable).values({
      departmentId,
      name,
      group,
      required: req.body.required,
      requiredLogFields: [...new Set<string>(requiredLogFields)],
    }).returning();
    await recomputeProcedureRequirement(departmentId);
    res.json(inserted);
  } catch (error) {
    req.log.error({ departmentId: req.user!.departmentId, status: 500 }, "Error adding procedure");
    res.status(500).json({ message: "Internal server error" });
  }
});

// GET /api/admin/roster — all students + professors in the HOD's own department
router.get("/roster", async (req, res) => {
  try {
    const departmentId = req.user?.departmentId;
    if (!departmentId) {
      res.status(400).json({ message: "HOD account has no department assigned" });
      return;
    }

    const students = await db
      .select({
        id: usersTable.id,
        studentProfileId: studentsTable.id,
        fullName: usersTable.fullName,
        email: usersTable.email,
        status: usersTable.status,
        registrationNumber: studentsTable.registrationNumber,
        batch: studentsTable.batch,
        dateOfJoining: studentsTable.dateOfJoining,
        createdAt: usersTable.createdAt,
      })
      .from(usersTable)
      .innerJoin(studentsTable, eq(studentsTable.userId, usersTable.id))
      .where(and(eq(usersTable.role, "student"), eq(usersTable.departmentId, departmentId)))
      .orderBy(usersTable.fullName);

    const configSourceId = await resolveConfigDepartmentId(departmentId);
    // Verified, not-deleted entries of this department's students only.
    const studentIds = students.map((student) => student.studentProfileId);
    const [caseCountRows, procedureCountRows, academicCountRows, configs, clinicalWorkTotal, clinicalWorkCounts] = await Promise.all([
      db.select({ studentId: caseLogsTable.studentId, value: count() }).from(caseLogsTable)
        .where(and(inArray(caseLogsTable.studentId, studentIds), eq(caseLogsTable.status, "verified"), isNull(caseLogsTable.deletedAt)))
        .groupBy(caseLogsTable.studentId),
      db.select({ studentId: procedureLogsTable.studentId, value: count() }).from(procedureLogsTable)
        .where(and(inArray(procedureLogsTable.studentId, studentIds), eq(procedureLogsTable.status, "verified"), isNull(procedureLogsTable.deletedAt)))
        .groupBy(procedureLogsTable.studentId),
      // academic_logs has no deletedAt column.
      db.select({ studentId: academicLogsTable.studentId, value: count() }).from(academicLogsTable)
        .where(and(inArray(academicLogsTable.studentId, studentIds), eq(academicLogsTable.status, "verified")))
        .groupBy(academicLogsTable.studentId),
      db.select().from(departmentConfigsTable).where(eq(departmentConfigsTable.departmentId, configSourceId)),
      clinicalWorkTarget(configSourceId),
      verifiedClinicalWorkCounts(studentIds),
    ]);
    const toMap = (rows: Array<{ studentId: number; value: number }>) =>
      new Map(rows.map((row) => [row.studentId, Number(row.value)]));
    const caseCounts = toMap(caseCountRows as any);
    const procedureCounts = toMap(procedureCountRows as any);
    const academicCounts = toMap(academicCountRows as any);
    const config = configs[0];
    const targets = {
      cases: config?.requiredCases ?? 0,
      procedures: config?.requiredProcedures ?? 0,
      academics: config?.requiredAcademic ?? 0,
      clinicalWork: clinicalWorkTotal,
    };
    const pilot = await departmentCompletion(departmentId, studentIds);
    const studentsWithProgress = students.map((student) => {
      const verified = {
        cases: caseCounts.get(student.studentProfileId) || 0,
        procedures: procedureCounts.get(student.studentProfileId) || 0,
        academics: academicCounts.get(student.studentProfileId) || 0,
        clinicalWork: clinicalWorkCounts.get(student.studentProfileId) || 0,
      };
      const summary = pilot?.get(student.studentProfileId)?.summary;
      const completion = pilot && !summary ? null : completionPercent([[verified.cases, targets.cases], [summary?.creditedTowardTotal ?? verified.procedures, summary?.requiredTotal ?? targets.procedures], [verified.academics, targets.academics],
        [verified.clinicalWork, targets.clinicalWork]]);
      return { ...student, verified, targets, completion, ...(pilot ? { procedureCredit: summary ?? null } : {}) };
    });

    const professors = await db
      .select({
        id: usersTable.id,
        fullName: usersTable.fullName,
        email: usersTable.email,
        status: usersTable.status,
        createdAt: usersTable.createdAt,
      })
      .from(usersTable)
      .where(and(eq(usersTable.role, "professor"), eq(usersTable.departmentId, departmentId)))
      .orderBy(usersTable.fullName);

    res.json({ students: studentsWithProgress, professors });
  } catch (error) {
    req.log.error({ departmentId: req.user!.departmentId, status: 500 }, "Error fetching department roster");
    res.status(500).json({ message: "Internal server error" });
  }
});

router.post("/department/catalog", validate(z.object({ kind: z.enum(["posting", "academic", "case_category", "competency_level", "leave_type", "conference_level",
  "clinical_work_category", "clinical_work_subtype"]), name: nameSchema,
  value: nameSchema, required: targetSchema, period: z.enum(["total", "month"]), parentValue: nameSchema.optional() }).strict()), async (req, res) => {
  const [dept] = await db.select({ configSourceDepartmentId: departmentsTable.configSourceDepartmentId }).from(departmentsTable).where(eq(departmentsTable.id, req.user!.departmentId!));
  if (dept?.configSourceDepartmentId !== null) { res.status(403).json({ message: "Test departments cannot modify mirrored settings" }); return; }
  const { parentValue, ...entry } = req.body;
  let values = { ...entry, departmentId: req.user!.departmentId!, parentValue: null as string | null };
  if (entry.kind === "clinical_work_subtype") {
    if (!parentValue) { res.status(400).json({ message: "Choose the category this sub-type belongs to" }); return; }
    const [parent] = await db.select({ id: departmentCatalogTable.id }).from(departmentCatalogTable).where(and(
      eq(departmentCatalogTable.departmentId, req.user!.departmentId!), eq(departmentCatalogTable.kind, "clinical_work_category"),
      eq(departmentCatalogTable.value, parentValue))).limit(1);
    if (!parent) { res.status(400).json({ message: "Choose a clinical work category from your department" }); return; }
    // Namespaced so the same sub-type name can exist under more than one category.
    values = { ...values, value: `${parentValue}::${entry.value}`, parentValue };
  } else if (parentValue !== undefined) {
    res.status(400).json({ message: "Only clinical work sub-types have a parent category" }); return;
  }
  const [row] = await db.insert(departmentCatalogTable).values(values).returning();
  if (req.body.kind === "case_category" || req.body.kind === "academic") {
    await recomputeCatalogRequirements(req.user!.departmentId!);
  }
  res.status(201).json(row);
});

router.patch("/department/procedures/:id", validate(z.object({ required: targetSchema.optional(),
  requiredLogFields: z.array(procedureFieldIdSchema).max(40).optional() }).strict()
  .refine((body) => body.required !== undefined || body.requiredLogFields !== undefined, "Select a field to update")), async (req, res) => {
  const [dept] = await db.select({ configSourceDepartmentId: departmentsTable.configSourceDepartmentId }).from(departmentsTable).where(eq(departmentsTable.id, req.user!.departmentId!));
  if (dept?.configSourceDepartmentId !== null) { res.status(403).json({ message: "Test departments cannot modify mirrored settings" }); return; }
  if (req.body.requiredLogFields !== undefined) {
    const { features, procedureLogFields } = await getDepartmentFeatures(req.user!.departmentId!);
    if (features.dynamicProcedureFields) {
      const activeFields = resolveProcedureFieldDefinitions(procedureLogFields, true);
      const activeIdSet = new Set(activeFields.map((field) => field.id));
      const invalid = (req.body.requiredLogFields as string[]).find((id) => !activeIdSet.has(id));
      if (invalid) { res.status(400).json({ message: "Unknown procedure field in requiredLogFields" }); return; }
    } else {
      const invalid = (req.body.requiredLogFields as string[]).find((id) => !(PROCEDURE_LOG_FIELDS as readonly string[]).includes(id));
      if (invalid) { res.status(400).json({ message: "Invalid procedure field" }); return; }
    }
  }
  const [row] = await db.update(procedureTypesTable).set({
    ...(req.body.required !== undefined ? { required: req.body.required } : {}),
    ...(req.body.requiredLogFields !== undefined ? { requiredLogFields: [...new Set<string>(req.body.requiredLogFields)] } : {}),
  })
    .where(and(eq(procedureTypesTable.id, Number(req.params.id)), eq(procedureTypesTable.departmentId, req.user!.departmentId!))).returning();
  if (!row) { res.status(404).json({ message: "Procedure not found" }); return; }
  await recomputeProcedureRequirement(req.user!.departmentId!);
  res.json(row);
});

router.patch("/department/catalog/:id", validate(z.object({ required: targetSchema, period: z.enum(["total", "month"]) }).strict()), async (req, res) => {
  if (await isLogbookCatalogOption(req.user!.departmentId!, Number(req.params.id))) {
    res.status(409).json({ message: "Edit this activity in Logbook sections" }); return;
  }
  const [dept] = await db.select({ configSourceDepartmentId: departmentsTable.configSourceDepartmentId }).from(departmentsTable).where(eq(departmentsTable.id, req.user!.departmentId!));
  if (dept?.configSourceDepartmentId !== null) { res.status(403).json({ message: "Test departments cannot modify mirrored settings" }); return; }
  const [row] = await db.update(departmentCatalogTable).set(req.body)
    .where(and(eq(departmentCatalogTable.id, Number(req.params.id)), eq(departmentCatalogTable.departmentId, req.user!.departmentId!))).returning();
  if (!row) { res.status(404).json({ message: "Training option not found" }); return; }
  if (row.kind === "case_category" || row.kind === "academic") {
    await recomputeCatalogRequirements(req.user!.departmentId!);
  }
  res.json(row);
});

// GET /department/catalog/:id/usage-count
router.get("/department/catalog/:id/usage-count", async (req, res) => {
  try {
    const entryId = parseInt(req.params.id);
    const departmentId = req.user?.departmentId;
    
    const [entry] = await db.select().from(departmentCatalogTable)
      .where(and(eq(departmentCatalogTable.id, entryId), eq(departmentCatalogTable.departmentId, departmentId!))).limit(1);
      
    if (!entry) {
      res.status(403).json({ message: "Catalog entry not found in your department" });
      return;
    }

    let countRes: { count: number } = { count: 0 };
    if (entry.kind === "posting") {
      [countRes] = await db.select({ count: count() })
        .from(postingsTable)
        .innerJoin(studentsTable, eq(postingsTable.studentId, studentsTable.id))
        .innerJoin(usersTable, eq(studentsTable.userId, usersTable.id))
        .where(and(eq(postingsTable.ward, entry.value), eq(usersTable.departmentId, departmentId!)));
    } else if (entry.kind === "competency_level") {
      [countRes] = await db.select({ count: count() })
        .from(procedureLogsTable)
        .innerJoin(studentsTable, eq(procedureLogsTable.studentId, studentsTable.id))
        .innerJoin(usersTable, eq(studentsTable.userId, usersTable.id))
        .where(and(eq(procedureLogsTable.competencyLevel, entry.value), eq(usersTable.departmentId, departmentId!)));
    } else if (entry.kind === "case_category") {
      [countRes] = await db.select({ count: count() })
        .from(caseLogsTable)
        .innerJoin(studentsTable, eq(caseLogsTable.studentId, studentsTable.id))
        .innerJoin(usersTable, eq(studentsTable.userId, usersTable.id))
        .where(and(eq(caseLogsTable.category, entry.value), eq(usersTable.departmentId, departmentId!)));
    } else if (entry.kind === "academic") {
      [countRes] = await db.select({ count: count() })
        .from(academicLogsTable)
        .innerJoin(studentsTable, eq(academicLogsTable.studentId, studentsTable.id))
        .innerJoin(usersTable, eq(studentsTable.userId, usersTable.id))
        .where(and(eq(academicLogsTable.activityType, entry.value), eq(usersTable.departmentId, departmentId!)));
    } else if (entry.kind === "clinical_work_category" || entry.kind === "clinical_work_subtype") {
      [countRes] = await db.select({ count: count() })
        .from(clinicalWorkLogsTable)
        .innerJoin(studentsTable, eq(clinicalWorkLogsTable.studentId, studentsTable.id))
        .innerJoin(usersTable, eq(studentsTable.userId, usersTable.id))
        .where(and(entry.kind === "clinical_work_category" ? eq(clinicalWorkLogsTable.category, entry.value) : eq(clinicalWorkLogsTable.subType, entry.value),
          eq(usersTable.departmentId, departmentId!)));
    } else if (entry.kind === "leave_type") {
      [countRes] = await db.select({ count: count() })
        .from(leaveRecordsTable)
        .innerJoin(studentsTable, eq(leaveRecordsTable.studentId, studentsTable.id))
        .innerJoin(usersTable, eq(studentsTable.userId, usersTable.id))
        .where(and(eq(leaveRecordsTable.leaveType, entry.value), eq(usersTable.departmentId, departmentId!)));
    }
    
    res.json({ count: countRes.count });
  } catch (error) {
    req.log.error({ entryId: req.params.id, status: 500 }, "Error getting catalog usage count");
    res.status(500).json({ message: "Internal server error" });
  }
});

// DELETE /department/catalog/:id
router.delete("/department/catalog/:id", async (req, res) => {
  try {
    const entryId = parseInt(req.params.id);
    const departmentId = req.user?.departmentId;
    if (await isLogbookCatalogOption(departmentId!, entryId)) {
      res.status(409).json({ message: "Archive this activity in Logbook sections to preserve existing entries" }); return;
    }
    
    const [entry] = await db.select().from(departmentCatalogTable)
      .where(and(eq(departmentCatalogTable.id, entryId), eq(departmentCatalogTable.departmentId, departmentId!))).limit(1);

    if (entry && entry.kind === "leave_type" && (entry.value === "casual" || entry.value === "academic")) {
      res.status(403).json({ message: "This leave type is required for quota tracking and cannot be removed" });
      return;
    }

    if (entry && entry.kind === "clinical_work_category") {
      const [child] = await db.select({ id: departmentCatalogTable.id }).from(departmentCatalogTable).where(and(
        eq(departmentCatalogTable.departmentId, departmentId!), eq(departmentCatalogTable.kind, "clinical_work_subtype"),
        eq(departmentCatalogTable.parentValue, entry.value))).limit(1);
      if (child) { res.status(409).json({ message: "Delete this category's sub-types first" }); return; }
    }

    const [deleted] = await db.delete(departmentCatalogTable)
      .where(and(eq(departmentCatalogTable.id, entryId), eq(departmentCatalogTable.departmentId, departmentId!)))
      .returning();
      
    if (!deleted) {
      res.status(403).json({ message: "Catalog entry not found in your department" });
      return;
    }

    if (deleted.kind === "case_category" || deleted.kind === "academic") {
      await recomputeCatalogRequirements(departmentId!);
    }
    
    res.json({ message: "Catalog entry deleted successfully" });
  } catch (error) {
    req.log.error({ entryId: req.params.id, status: 500 }, "Error deleting catalog entry");
    res.status(500).json({ message: "Internal server error" });
  }
});

// GET /department/procedures/:id/usage-count
router.get("/department/procedures/:id/usage-count", async (req, res) => {
  try {
    const entryId = parseInt(req.params.id);
    const departmentId = req.user?.departmentId;
    
    const [entry] = await db.select().from(procedureTypesTable)
      .where(and(eq(procedureTypesTable.id, entryId), eq(procedureTypesTable.departmentId, departmentId!))).limit(1);
      
    if (!entry) {
      res.status(403).json({ message: "Procedure type not found in your department" });
      return;
    }

    const [countRes] = await db.select({ count: count() })
      .from(procedureLogsTable)
      .innerJoin(studentsTable, eq(procedureLogsTable.studentId, studentsTable.id))
      .innerJoin(usersTable, eq(studentsTable.userId, usersTable.id))
      .where(and(
        eq(procedureLogsTable.procedureName, entry.name),
        eq(procedureLogsTable.procedureGroup, entry.group),
        eq(usersTable.departmentId, departmentId!)
      ));
    
    res.json({ count: countRes.count });
  } catch (error) {
    req.log.error({ entryId: req.params.id, status: 500 }, "Error getting procedure usage count");
    res.status(500).json({ message: "Internal server error" });
  }
});

// DELETE /department/procedures/:id
router.delete("/department/procedures/:id", async (req, res) => {
  try {
    const entryId = parseInt(req.params.id);
    const departmentId = req.user?.departmentId;
    
    const [deleted] = await db.delete(procedureTypesTable)
      .where(and(eq(procedureTypesTable.id, entryId), eq(procedureTypesTable.departmentId, departmentId!)))
      .returning();
      
    if (!deleted) {
      res.status(403).json({ message: "Procedure type not found in your department" });
      return;
    }

    await recomputeProcedureRequirement(departmentId!);
    
    res.json({ message: "Procedure type deleted successfully" });
  } catch (error) {
    req.log.error({ entryId: req.params.id, status: 500 }, "Error deleting procedure type");
    res.status(500).json({ message: "Internal server error" });
  }
});

// GET /department/procedure-groups
router.get("/department/procedure-groups", async (req, res) => {
  try {
    const departmentId = req.user?.departmentId;
    if (!departmentId) {
      res.status(400).json({ message: "No department assigned" });
      return;
    }

    const configSourceId = await resolveConfigDepartmentId(departmentId);
    
    const groups = await db.select({
      id: procedureTypesTable.group,
      name: procedureTypesTable.group,
      count: count(),
    })
    .from(procedureTypesTable)
    .where(eq(procedureTypesTable.departmentId, configSourceId))
    .groupBy(procedureTypesTable.group);

    res.json(groups);
  } catch (error) {
    req.log.error({ departmentId: req.user!.departmentId, status: 500 }, "Error fetching procedure groups");
    res.status(500).json({ message: "Internal server error" });
  }
});

// GET /department/procedure-groups/:group/usage-count
// The group is a name, not a row id, so it must not be called :id (router.param("id") above
// rejects anything that is not a positive integer).
router.get("/department/procedure-groups/:group/usage-count", async (req, res) => {
  try {
    const groupName = req.params.group;
    const departmentId = req.user?.departmentId;
    if (!departmentId) {
      res.status(400).json({ message: "No department assigned" });
      return;
    }

    const configSourceId = await resolveConfigDepartmentId(departmentId);

    const [countRes] = await db.select({ count: count() })
      .from(procedureTypesTable)
      .where(and(
        eq(procedureTypesTable.group, groupName),
        eq(procedureTypesTable.departmentId, configSourceId)
      ));
    
    res.json({ count: countRes?.count || 0 });
  } catch (error) {
    req.log.error({ groupName: req.params.group, status: 500 }, "Error getting procedure group usage count");
    res.status(500).json({ message: "Internal server error" });
  }
});

// DELETE /department/procedure-groups/:group (a name, not a row id; see above)
router.delete("/department/procedure-groups/:group", async (req, res) => {
  try {
    const groupName = req.params.group;
    const departmentId = req.user?.departmentId;
    if (!departmentId) {
      res.status(400).json({ message: "No department assigned" });
      return;
    }

    const [dept] = await db.select({ configSourceDepartmentId: departmentsTable.configSourceDepartmentId }).from(departmentsTable).where(eq(departmentsTable.id, departmentId));
    if (dept?.configSourceDepartmentId !== null) {
      res.status(403).json({ message: "Test departments cannot modify mirrored settings" });
      return;
    }

    const configSourceId = await resolveConfigDepartmentId(departmentId);

    const [countRes] = await db.select({ count: count() })
      .from(procedureTypesTable)
      .where(and(
        eq(procedureTypesTable.group, groupName),
        eq(procedureTypesTable.departmentId, configSourceId)
      ));

    if (countRes && countRes.count > 0) {
      res.status(403).json({ message: "This group is still used by procedure types and cannot be removed." });
      return;
    }

    res.json({ message: "Procedure group deleted successfully" });
  } catch (error) {
    req.log.error({ groupName: req.params.group, status: 500 }, "Error deleting procedure group");
    res.status(500).json({ message: "Internal server error" });
  }
});

router.patch("/students/:id/co-guide", validate(z.object({ coGuideId: z.number().int().positive().nullable() }).strict()), async (req, res) => {
  const studentId = Number(req.params.id);
  const departmentId = req.user!.departmentId!;
  const configDeptId = await resolveConfigDept(departmentId);
  const [config] = await db.select({ enabledFeatures: departmentConfigsTable.enabledFeatures })
    .from(departmentConfigsTable).where(eq(departmentConfigsTable.departmentId, configDeptId)).limit(1);
  if (!Boolean((config?.enabledFeatures as Record<string, unknown> | null)?.extendedStudentProfile)) {
    res.status(403).json({ message: "Extended student profile is not enabled for this department" });
    return;
  }

  const [student] = await db.select({
    id: studentsTable.id,
    departmentId: usersTable.departmentId,
    coGuideId: studentsTable.coGuideId,
  })
    .from(studentsTable)
    .innerJoin(usersTable, eq(usersTable.id, studentsTable.userId))
    .where(eq(studentsTable.id, studentId))
    .limit(1);

  if (!student) {
    res.status(404).json({ message: "Student not found" });
    return;
  }
  if (student.departmentId !== departmentId) {
    res.status(403).json({ message: "Forbidden: student belongs to another department" });
    return;
  }

  const { coGuideId } = req.body as { coGuideId: number | null };
  if (coGuideId !== null) {
    const [coGuide] = await db.select({ id: usersTable.id })
      .from(usersTable)
      .where(and(
        eq(usersTable.id, coGuideId),
        eq(usersTable.departmentId, departmentId),
        eq(usersTable.status, "approved"),
        inArray(usersTable.role, ["professor", "hod"]),
      ))
      .limit(1);
    if (!coGuide) {
      res.status(400).json({ message: "Invalid coGuideId: must be an approved faculty member in the same department" });
      return;
    }
  }

  await db.transaction(async (tx) => {
    await tx.update(studentsTable).set({ coGuideId }).where(eq(studentsTable.id, studentId));
    await tx.insert(auditTable).values({
      tableName: "students",
      recordId: String(studentId),
      action: "UPDATE",
      performedById: req.user!.id,
      beforeState: { eventType: "co_guide_assign", coGuideId: student.coGuideId },
      afterState: { eventType: "co_guide_assign", coGuideId },
    });
  });

  res.json({ studentId, coGuideId });
});

router.patch("/students/:id/training-extension", validate(z.object({
  trainingExtensionDays: z.number().int().min(0).max(1095),
  trainingExtensionReason: z.string().trim().max(1000).nullable().optional(),
}).strict()), async (req, res) => {
  const studentId = Number(req.params.id);
  const departmentId = req.user!.departmentId!;
  const configDeptId = await resolveConfigDept(departmentId);
  const [config] = await db.select({ enabledFeatures: departmentConfigsTable.enabledFeatures })
    .from(departmentConfigsTable).where(eq(departmentConfigsTable.departmentId, configDeptId)).limit(1);
  if (!Boolean((config?.enabledFeatures as Record<string, unknown> | null)?.pgmerAttendanceRules)) {
    res.status(403).json({ message: "Training extension tracking is not enabled for this department" });
    return;
  }

  const [student] = await db.select({
    id: studentsTable.id,
    departmentId: usersTable.departmentId,
    trainingExtensionDays: studentsTable.trainingExtensionDays,
  })
    .from(studentsTable)
    .innerJoin(usersTable, eq(usersTable.id, studentsTable.userId))
    .where(eq(studentsTable.id, studentId))
    .limit(1);

  if (!student) { res.status(404).json({ message: "Student not found" }); return; }
  if (student.departmentId !== departmentId) { res.status(403).json({ message: "Forbidden: student belongs to another department" }); return; }

  const { trainingExtensionDays, trainingExtensionReason } = req.body as { trainingExtensionDays: number; trainingExtensionReason?: string | null };
  await db.transaction(async (tx) => {
    await tx.update(studentsTable).set({
      trainingExtensionDays,
      trainingExtensionReason: trainingExtensionReason ?? null,
    }).where(eq(studentsTable.id, studentId));
    await tx.insert(auditTable).values({
      tableName: "students",
      recordId: String(studentId),
      action: "UPDATE",
      performedById: req.user!.id,
      beforeState: { eventType: "training_extension_update", trainingExtensionDays: student.trainingExtensionDays },
      afterState: { eventType: "training_extension_update", trainingExtensionDays },
    });
  });

  res.json({ studentId, trainingExtensionDays, trainingExtensionReason: trainingExtensionReason ?? null });
});

router.get("/rotation-procedure-targets", async (req, res) => {
  const departmentId = req.user!.departmentId!;
  const configDeptId = await resolveConfigDept(departmentId);
  const { features } = await getDepartmentFeatures(departmentId);
  if (!features.rotationProcedureAlerts) {
    res.status(403).json({ message: "Rotation procedure alerts are not enabled for this department" });
    return;
  }
  const rows = await db
    .select({
      id: postingProcedureTargetsTable.id,
      postingValue: postingProcedureTargetsTable.postingValue,
      procedureTypeId: postingProcedureTargetsTable.procedureTypeId,
      procedureName: procedureTypesTable.name,
      procedureGroup: procedureTypesTable.group,
      required: postingProcedureTargetsTable.required,
    })
    .from(postingProcedureTargetsTable)
    .innerJoin(procedureTypesTable, eq(procedureTypesTable.id, postingProcedureTargetsTable.procedureTypeId))
    .where(eq(postingProcedureTargetsTable.departmentId, configDeptId));
  res.json({ data: rows });
});

router.put("/rotation-procedure-targets", validate(z.object({
  postingValue: z.string().trim().min(1).max(160),
  procedureTypeId: z.number().int().positive(),
  required: z.number().int().min(0).max(10000),
}).strict()), async (req, res) => {
  const departmentId = req.user!.departmentId!;
  const configDeptId = await resolveConfigDept(departmentId);
  const { features } = await getDepartmentFeatures(departmentId);
  if (!features.rotationProcedureAlerts) {
    res.status(403).json({ message: "Rotation procedure alerts are not enabled for this department" });
    return;
  }
  if (configDeptId !== departmentId) {
    res.status(403).json({ message: "Mirror test departments cannot edit source rotation targets" });
    return;
  }

  const { postingValue, procedureTypeId, required } = req.body as { postingValue: string; procedureTypeId: number; required: number };
  const [proc] = await db.select({ id: procedureTypesTable.id })
    .from(procedureTypesTable)
    .where(and(eq(procedureTypesTable.id, procedureTypeId), eq(procedureTypesTable.departmentId, departmentId)))
    .limit(1);
  if (!proc) {
    res.status(400).json({ message: "Invalid procedureTypeId for this department" });
    return;
  }

  const [saved] = await db
    .insert(postingProcedureTargetsTable)
    .values({ departmentId, postingValue, procedureTypeId, required })
    .onConflictDoUpdate({
      target: [postingProcedureTargetsTable.departmentId, postingProcedureTargetsTable.postingValue, postingProcedureTargetsTable.procedureTypeId],
      set: { required },
    })
    .returning();
  res.json(saved);
});

router.post(
  "/students/:id/attendance/countersign",
  validate(z.object({
    month: z.string().regex(/^\d{4}-\d{2}$/, "Month must be YYYY-MM"),
    remarks: z.string().trim().max(1000).nullable().optional(),
  }).strict()),
  async (req, res) => {
    const studentId = Number(req.params.id);
    const departmentId = req.user!.departmentId!;
    const { features } = await getDepartmentFeatures(departmentId);
    if (!features.pgmerAttendanceRules) {
      res.status(403).json({ message: "Monthly attendance countersignature is not enabled for this department" });
      return;
    }

    const [student] = await db
      .select({ id: studentsTable.id, departmentId: usersTable.departmentId })
      .from(studentsTable)
      .innerJoin(usersTable, eq(usersTable.id, studentsTable.userId))
      .where(eq(studentsTable.id, studentId))
      .limit(1);

    if (!student) { res.status(404).json({ message: "Student not found" }); return; }
    if (student.departmentId !== departmentId) {
      res.status(403).json({ message: "Forbidden: student is outside your department" });
      return;
    }

    const { month, remarks } = req.body as { month: string; remarks?: string | null };
    const logs = await db
      .select({ date: attendanceLogsTable.date, status: attendanceLogsTable.status })
      .from(attendanceLogsTable)
      .where(eq(attendanceLogsTable.studentId, studentId));

    let presentUnits = 0, workingDays = 0, weeklyOffDays = 0, leaveDays = 0;
    for (const row of logs) {
      if (!row.date.startsWith(month + "-")) continue;
      if (row.status === "weekly_off") { weeklyOffDays += 1; continue; }
      workingDays += 1;
      if (row.status === "present") presentUnits += 1;
      else if (row.status === "half_day") presentUnits += 0.5;
      else if (row.status === "leave") leaveDays += 1;
    }
    const presentDays = Math.round(presentUnits);
    const attendancePercent = workingDays > 0 ? Math.round((presentUnits / workingDays) * 100) : 0;
    const eligible = workingDays > 0 && attendancePercent >= 80;

    const [saved] = await db.transaction(async (tx) => {
      const rows = await tx
        .insert(attendanceMonthlySignoffsTable)
        .values({
          studentId,
          month,
          presentDays,
          workingDays,
          weeklyOffDays,
          leaveDays,
          attendancePercent,
          eligible,
          countersignedBy: req.user!.id,
          countersignedAt: new Date(),
          remarks: remarks ?? null,
        })
        .onConflictDoUpdate({
          target: [attendanceMonthlySignoffsTable.studentId, attendanceMonthlySignoffsTable.month],
          set: {
            presentDays,
            workingDays,
            weeklyOffDays,
            leaveDays,
            attendancePercent,
            eligible,
            countersignedBy: req.user!.id,
            countersignedAt: new Date(),
            remarks: remarks ?? null,
          },
        })
        .returning();

      await tx.insert(auditTable).values({
        tableName: "attendance_monthly_signoffs",
        recordId: String(rows[0].id),
        action: "CREATE",
        performedById: req.user!.id,
        beforeState: null,
        afterState: { studentId, month, attendancePercent, eligible },
      });
      return rows;
    });

    res.json({
      month,
      presentDays,
      workingDays,
      weeklyOffDays,
      leaveDays,
      attendancePercent,
      eligible,
      countersignature: {
        countersignedBy: saved.countersignedBy,
        countersignedAt: saved.countersignedAt.toISOString(),
        remarks: saved.remarks,
      },
    });
  },
);

export default router;
