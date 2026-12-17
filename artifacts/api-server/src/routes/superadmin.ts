import { Router } from "express";
import { completionPolicyVersionsTable, completionPolicyTargetsTable, monthlyLogbookDecisionsTable, finalCompletionDecisionsTable, psychiatryEntriesTable } from "@workspace/db";
import { db, usersTable, collegesTable, departmentsTable, studentsTable, departmentConfigsTable, departmentCatalogTable, procedureTypesTable, assignmentTypesTable, assignmentsTable, assignmentRecipientsTable, caseLogsTable, procedureLogsTable, academicLogsTable, leaveRecordsTable, postingsTable, researchTable, assessmentsTable, attendanceLogsTable, leaveApplicationsTable, thesisMilestonesTable, appraisalsTable, monthlyAssessmentsTable, auditTable, clinicalWorkLogsTable, departmentPostingScheduleTable, conferencesTable, awardsTable, certificationsTable, supportTicketsTable } from "@workspace/db";
import { eq, and, sql, inArray, or, gt, isNull, desc } from "drizzle-orm";
import { z } from "zod";
import bcrypt from "bcryptjs";
import { randomBytes } from "node:crypto";
import { requireAuth, requireRole } from "../middlewares/auth.js";
import { emailSchema, nameSchema, profileNameSchema, passwordSchema, idSchema, validate } from "../lib/validation.js";
import { getEmailFailure, sendAccountCreatedEmail, sendHODAppointmentEmail } from "../lib/mailer.js";
import {
  buildCanonicalMirrorEmails,
  buildMirrorSafeName,
  createOneClickTestAccount,
  provisionDepartment,
  provisionMirrorForRealDepartment,
  resetMirrorTestCredentials,
  restoreMirrorTestFaculty,
} from "../lib/department-provisioning.js";
import jwt from "jsonwebtoken";
import { JWT_SECRET } from "../lib/env.js";
import { IMPERSONATION_TOKEN_LIFETIME } from "../lib/session-tokens.js";
import { sessionProfile } from "./auth.js";
import { hardDeleteUserCascade, HardDeleteBlockedError, PsychiatryLinkedDeleteError } from "../lib/hard-delete-user.js";
import { deleteStoredFilesBestEffort } from "../lib/file-storage.js";
import { buildMaintenanceNotice } from "../lib/maintenance-messages.js";
import { notifyCurrentHodOfPendingStudent } from "../lib/student-notifications.js";
import { changeUserName } from "../lib/profile-name-changes.js";

const router = Router();

declare global {
  namespace Express {
    interface Request { adminCollegeId?: number; }
  }
}

// Only admin accounts can access these routes. No requireDepartment — admin
// accounts are not bound to a single department by design (§3 note in
// CURRENT_TASK.md: this role intentionally crosses department boundaries).
router.use(requireAuth, requireRole(["admin"]));

router.use((req, res, next) => {
  if (req.path === "/colleges" || req.path.startsWith("/colleges/") || req.path === "/configuration-sources" || req.path.startsWith("/announcements") || req.path === "/support/tickets" || req.path.startsWith("/support/tickets")) { next(); return; }
  const rawCollegeIds = [req.query.collegeId, req.body?.collegeId, req.body?.setup?.collegeId].filter((value) => value !== undefined && value !== null);
  const collegeIds = rawCollegeIds.map(Number);
  if (!collegeIds.length || collegeIds.some((collegeId) => !Number.isSafeInteger(collegeId) || collegeId <= 0)) {
    res.status(400).json({ message: "Select a college" }); return;
  }
  if (new Set(collegeIds).size > 1) { res.status(403).json({ message: "Selected college does not match the requested operation" }); return; }
  const collegeId = collegeIds[0];
  req.adminCollegeId = collegeId;
  next();
});

router.param("id", (req, res, next, value) => {
  if (!Number.isSafeInteger(Number(value)) || Number(value) <= 0) { res.status(400).json({ message: "Invalid record ID" }); return; }
  if (req.path.startsWith("/announcements/") || req.path.startsWith("/support/tickets/")) { next(); return; }
  const id = Number(value);
  const load = req.path.startsWith("/departments/")
    ? db.select({ collegeId: departmentsTable.collegeId }).from(departmentsTable).where(eq(departmentsTable.id, id)).limit(1)
    : db.select({ collegeId: departmentsTable.collegeId, role: usersTable.role }).from(usersTable)
      .leftJoin(departmentsTable, eq(usersTable.departmentId, departmentsTable.id)).where(eq(usersTable.id, id)).limit(1);
  load.then(([target]) => {
    if (!target) { res.status(404).json({ message: "Record not found" }); return; }
    // Platform admins have no college affiliation. Let each user action apply its
    // own role rules (for example, refusing to deactivate another admin).
    if ("role" in target && target.role === "admin") { next(); return; }
    if (target.collegeId === null) { res.status(403).json({ message: "User is outside the selected college" }); return; }
    if (target.collegeId !== req.adminCollegeId) { res.status(403).json({ message: "Record is outside the selected college" }); return; }
    next();
  }).catch(() => { req.log.error({ userId: req.user!.id, status: 500 }, "Error checking selected college scope"); res.status(500).json({ message: "Internal server error" }); });
});
router.param("userId", (req, res, next, value) => {
  if (!Number.isSafeInteger(Number(value)) || Number(value) <= 0) { res.status(400).json({ message: "Invalid record ID" }); return; }
  db.select({ collegeId: departmentsTable.collegeId }).from(usersTable)
    .innerJoin(departmentsTable, eq(usersTable.departmentId, departmentsTable.id)).where(eq(usersTable.id, Number(value))).limit(1)
    .then(([target]) => {
      if (!target) { res.status(404).json({ message: "User not found" }); return; }
      if (target.collegeId !== req.adminCollegeId) { res.status(403).json({ message: "User is outside the selected college" }); return; }
      next();
    }).catch(() => { req.log.error({ userId: req.user!.id, status: 500 }, "Error checking selected college scope"); res.status(500).json({ message: "Internal server error" }); });
});
router.param("collegeId", (req, res, next, value) => {
  if (!Number.isSafeInteger(Number(value)) || Number(value) <= 0) { res.status(400).json({ message: "Invalid college ID" }); return; }
  next();
});

router.get("/colleges", async (req, res) => {
  try {
    res.json(await db.select({ id: collegesTable.id, name: collegesTable.name,
      acceptingRegistrations: collegesTable.acceptingRegistrations }).from(collegesTable).orderBy(collegesTable.name));
  } catch {
    req.log.error({ userId: req.user!.id, status: 500 }, "Error listing colleges");
    res.status(500).json({ message: "Internal server error" });
  }
});

// Platform-wide source list for settings-only copies. It deliberately excludes HODs,
// staff, residents, records and the configuration contents themselves.
router.get("/configuration-sources", async (req, res) => {
  try {
    return res.json(await db.select({ id: departmentsTable.id, name: departmentsTable.name, code: departmentsTable.code,
      collegeId: collegesTable.id, collegeName: collegesTable.name }).from(departmentsTable)
      .innerJoin(collegesTable, eq(collegesTable.id, departmentsTable.collegeId))
      .where(eq(departmentsTable.isTest, false)).orderBy(collegesTable.name, departmentsTable.name));
  } catch {
    req.log.error({ userId: req.user!.id, status: 500 }, "Error listing settings sources");
    return res.status(500).json({ message: "Internal server error" });
  }
});

const createCollegeBody = z.object({ name: nameSchema, acceptingRegistrations: z.boolean().optional() }).strict();

async function generateCollegeCode(name: string): Promise<string> {
  const base = name.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
    .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "college";
  const existingCodes = new Set((await db.select({ code: collegesTable.code }).from(collegesTable)).map(({ code }) => code));
  if (!existingCodes.has(base)) return base;
  for (let suffix = 2; ; suffix++) {
    const candidate = `${base}-${suffix}`;
    if (!existingCodes.has(candidate)) return candidate;
  }
}

router.post("/colleges", validate(createCollegeBody), async (req, res) => {
  try {
    const code = await generateCollegeCode(req.body.name);
    const [college] = await db.insert(collegesTable).values({ ...req.body, code,
      acceptingRegistrations: req.body.acceptingRegistrations ?? false }).returning({ id: collegesTable.id,
      name: collegesTable.name, acceptingRegistrations: collegesTable.acceptingRegistrations });
    return res.status(201).json(college);
  } catch (error: any) {
    const code = error?.code ?? error?.cause?.code;
    if (code === "23505") return res.status(409).json({ message: "A similar college was added at the same time. Please retry." });
    req.log.error({ userId: req.user!.id, status: 500 }, "Error creating college");
    return res.status(500).json({ message: "Internal server error" });
  }
});

router.delete("/colleges/:collegeId", async (req, res) => {
  const collegeId = Number(req.params.collegeId);
  try {
    const [college] = await db.select({ id: collegesTable.id }).from(collegesTable)
      .where(eq(collegesTable.id, collegeId)).limit(1);
    if (!college) return res.status(404).json({ message: "College not found" });

    const [department] = await db.select({ id: departmentsTable.id }).from(departmentsTable)
      .where(eq(departmentsTable.collegeId, collegeId)).limit(1);
    if (department) return res.status(409).json({ message: "Delete all departments before deleting this college" });

    const [deleted] = await db.delete(collegesTable).where(eq(collegesTable.id, collegeId)).returning({ id: collegesTable.id });
    if (!deleted) return res.status(404).json({ message: "College not found" });
    return res.json({ message: "College deleted" });
  } catch (error: any) {
    const code = error?.code ?? error?.cause?.code;
    if (code === "23503") return res.status(409).json({ message: "Delete all departments before deleting this college" });
    req.log.error({ userId: req.user!.id, status: 500 }, "Error deleting college");
    return res.status(500).json({ message: "Internal server error" });
  }
});

const updateCollegeBody = z.object({ name: nameSchema, acceptingRegistrations: z.boolean() }).strict();

router.patch("/colleges/:collegeId", validate(updateCollegeBody), async (req, res) => {
  try {
    const [college] = await db.update(collegesTable).set({
      name: req.body.name,
      acceptingRegistrations: req.body.acceptingRegistrations,
      updatedAt: new Date(),
    }).where(eq(collegesTable.id, Number(req.params.collegeId))).returning({
      id: collegesTable.id, name: collegesTable.name,
      acceptingRegistrations: collegesTable.acceptingRegistrations,
    });
    if (!college) return res.status(404).json({ message: "College not found" });
    return res.json(college);
  } catch {
    req.log.error({ userId: req.user!.id, status: 500 }, "Error updating college");
    return res.status(500).json({ message: "Internal server error" });
  }
});

// ---------------------------------------------------------------------------
// GET /api/superadmin/departments — list all departments with current HOD
// ---------------------------------------------------------------------------
router.get("/departments", async (req, res) => {
  try {
    const collegeId = Number(req.query.collegeId);
    if (!Number.isSafeInteger(collegeId) || collegeId <= 0) return res.status(400).json({ message: "Select a college" });
    const departments = await db.select({
      id: departmentsTable.id,
      name: departmentsTable.name,
      code: departmentsTable.code,
      description: departmentsTable.description,
      collegeId: departmentsTable.collegeId,
    }).from(departmentsTable).where(and(eq(departmentsTable.isTest, false), eq(departmentsTable.collegeId, collegeId))).orderBy(departmentsTable.name);

    const departmentIdsList = departments.map((department) => department.id);
    const completionPolicies = departmentIdsList.length
      ? await db.select({ departmentId: completionPolicyVersionsTable.departmentId, version: completionPolicyVersionsTable.version,
          state: completionPolicyVersionsTable.state })
        .from(completionPolicyVersionsTable).where(inArray(completionPolicyVersionsTable.departmentId, departmentIdsList))
        .orderBy(desc(completionPolicyVersionsTable.version))
      : [];
    const latestCompletionPolicy = new Map<number, { version: number; state: string }>();
    for (const policy of completionPolicies) if (!latestCompletionPolicy.has(policy.departmentId)) {
      latestCompletionPolicy.set(policy.departmentId, { version: policy.version, state: policy.state });
    }
    const mirrors = departmentIdsList.length
      ? await db.select({
          id: departmentsTable.id,
          name: departmentsTable.name,
          code: departmentsTable.code,
          configSourceDepartmentId: departmentsTable.configSourceDepartmentId,
        }).from(departmentsTable).where(and(
          eq(departmentsTable.isTest, true),
          eq(departmentsTable.collegeId, collegeId),
          inArray(departmentsTable.configSourceDepartmentId, departmentIdsList),
        )).orderBy(departmentsTable.id)
      : [];

    const mirrorsByRealDeptId = new Map<number, typeof mirrors>();
    for (const mirror of mirrors) {
      if (mirror.configSourceDepartmentId === null) continue;
      const list = mirrorsByRealDeptId.get(mirror.configSourceDepartmentId) ?? [];
      list.push(mirror);
      mirrorsByRealDeptId.set(mirror.configSourceDepartmentId, list);
    }

    const singleMirrorIds = Array.from(mirrorsByRealDeptId.values())
      .filter((list) => list.length === 1)
      .map((list) => list[0].id);
    const hodDepartmentIds = [...departmentIdsList, ...singleMirrorIds];

    // Fetch HODs only for the selected college's real departments and unambiguous mirrors.
    const hods = hodDepartmentIds.length
      ? await db.select({
          id: usersTable.id,
          fullName: usersTable.fullName,
          email: usersTable.email,
          departmentId: usersTable.departmentId,
        }).from(usersTable).where(and(
          eq(usersTable.role, "hod"),
          eq(usersTable.status, "approved"),
          inArray(usersTable.departmentId, hodDepartmentIds),
        ))
      : [];

    const hodByDept = new Map(hods.map((h) => [h.departmentId, { id: h.id, fullName: h.fullName, email: h.email }]));

    const [college] = await db.select({ code: collegesTable.code }).from(collegesTable)
      .where(eq(collegesTable.id, collegeId)).limit(1);

    return res.json(departments.map((d) => {
      const linkedMirrors = mirrorsByRealDeptId.get(d.id) ?? [];
      const mirrorAmbiguous = linkedMirrors.length > 1;
      const mirror = linkedMirrors.length === 1 ? linkedMirrors[0] : null;
      return {
        ...d,
        completionPolicy: latestCompletionPolicy.get(d.id) ?? null,
        hod: hodByDept.get(d.id) || null,
        mirrorDepartmentId: mirror?.id ?? null,
        mirrorDepartmentName: mirror?.name ?? null,
        mirrorHod: mirror ? (hodByDept.get(mirror.id) || null) : null,
        mirrorCode: mirror?.code ?? null,
        mirrorDefaultEmails: mirror
          ? buildCanonicalMirrorEmails(buildMirrorSafeName(d.id, college?.code, mirror.code))
          : null,
        mirrorAmbiguous,
      };
    }));
  } catch (error) {
    req.log.error({ userId: req.user!.id, status: 500 }, "Error listing departments");
    return res.status(500).json({ message: "Internal server error" });
  }
});

// ---------------------------------------------------------------------------
// POST /api/superadmin/departments — create a department with its first HOD
// Reuses provisionDepartment() from department-provisioning.ts (not modified).
// ---------------------------------------------------------------------------
const createDepartmentBody = z.object({
  setup: z.object({
    collegeId: z.number().int().positive(),
    copyFromDepartmentId: z.number().int().positive().optional(),
    name: nameSchema,
    code: z.string().trim().min(1).max(32).regex(/^[a-zA-Z0-9_-]+$/),
    description: z.string().max(1000).optional(),
    hod: z.object({ fullName: nameSchema, email: emailSchema }).strict().optional(),
  }).strict(),
}).strict();

router.post("/departments", validate(createDepartmentBody), async (req, res) => {
  try {
    const { setup } = req.body;
    if (setup.collegeId !== req.adminCollegeId) return res.status(403).json({ message: "Department college does not match the selected college" });
    const [college] = await db.select({ id: collegesTable.id }).from(collegesTable)
      .where(eq(collegesTable.id, setup.collegeId)).limit(1);
    if (!college) return res.status(404).json({ message: "College not found" });
    const initialPassword = setup.hod ? randomBytes(24).toString("base64url") : undefined;
    const result = await provisionDepartment(setup, initialPassword);
    req.log.info({ departmentId: result.departmentId, hodId: result.hodId, status: 201 }, "Department provisioned");
    return res.status(201).json(result);
  } catch (error: any) {
    // provisionDepartment throws descriptive errors for constraint violations.
    // Surface the message but never the full error object (§8).
    if (error.message && !error.cause) {
      req.log.error({ userId: req.user!.id, status: 400 }, "Department provisioning rejected");
      res.status(400).json({ message: error.message });
      return;
    }
    req.log.error({ userId: req.user!.id, status: 500 }, "Error provisioning department");
    return res.status(500).json({ message: "Internal server error" });
  }
});

// ---------------------------------------------------------------------------
// POST /api/superadmin/departments/backfill-test-departments — create missing mirrors
// ---------------------------------------------------------------------------
router.post("/departments/backfill-test-departments", async (req, res) => {
  try {
    const collegeId = Number(req.body?.collegeId);
    if (!Number.isSafeInteger(collegeId) || collegeId <= 0) return res.status(400).json({ message: "Select a college" });
    const realDepartments = await db.select({
      id: departmentsTable.id,
      name: departmentsTable.name,
      description: departmentsTable.description,
    }).from(departmentsTable).where(and(eq(departmentsTable.isTest, false), eq(departmentsTable.collegeId, collegeId)));

    const provisioned: number[] = [];
    const skipped: number[] = [];
    const failed: { departmentId: number; message: string }[] = [];

    for (const dept of realDepartments) {
      try {
        const result = await provisionMirrorForRealDepartment(dept.id, dept.name, dept.description);
        if (result.created) {
          provisioned.push(dept.id);
        } else {
          skipped.push(dept.id);
        }
      } catch (error: any) {
        failed.push({ departmentId: dept.id, message: "Failed to provision test department" });
      }
    }

    req.log.info({
      adminId: req.user!.id,
      provisionedCount: provisioned.length,
      skippedCount: skipped.length,
      failedCount: failed.length
    }, "Backfilled mirror test departments");

    return res.json({ provisioned, skipped, failed });
  } catch (error) {
    req.log.error({ userId: req.user!.id, status: 500 }, "Error backfilling mirror test departments");
    return res.status(500).json({ message: "Internal server error" });
  }
});

const restoreTestFacultyBody = z.preprocess(
  (value) => (value === undefined ? {} : value),
  z.object({ expectedMirrorDepartmentId: idSchema.optional() }).strict(),
);
const resetTestCredentialsBody = z.preprocess(
  (value) => (value === undefined ? {} : value),
  z.object({
    collegeId: idSchema.optional(),
    expectedMirrorDepartmentId: idSchema.optional(),
  }).strict(),
);

const STALE_MIRROR_CONFLICT_MESSAGE =
  "The displayed test department is no longer the active test department for this department. Refresh and try again.";
const MIRROR_LOCK_CONFLICT_MESSAGE =
  "Another administrative change is currently updating accounts in this test department. Please try again.";

// ---------------------------------------------------------------------------
// POST /api/superadmin/departments/:id/restore-test-faculty
// Restores a default approved Test Professor in the linked mirror department
// when that mirror currently has no faculty. Scoped to the selected college.
// ---------------------------------------------------------------------------
router.post("/departments/:id/restore-test-faculty", validate(restoreTestFacultyBody), async (req, res) => {
  const realDepartmentId = Number(req.params.id);
  const { expectedMirrorDepartmentId } = req.body as { expectedMirrorDepartmentId?: number };
  try {
    const result = await restoreMirrorTestFaculty(realDepartmentId, req.adminCollegeId!, {
      expectedMirrorDepartmentId,
    });
    if (result.status === "missing_department") {
      res.status(404).json({ message: "Department not found" });
      return;
    }
    if (result.status === "missing_mirror") {
      res.status(404).json({ message: "No test department found for this department" });
      return;
    }
    if (result.status === "ambiguous_mirror") {
      req.log.error({ adminId: req.user!.id, departmentId: realDepartmentId, status: 409 }, "Test faculty restore blocked by multiple linked test departments");
      res.status(409).json({ message: "Multiple test departments are linked to this department" });
      return;
    }
    if (result.status === "stale_mirror") {
      req.log.error({
        adminId: req.user!.id,
        departmentId: realDepartmentId,
        ...(expectedMirrorDepartmentId !== undefined ? { expectedMirrorDepartmentId } : {}),
        status: 409,
      }, "Test faculty restore blocked by stale or replaced test department");
      res.status(409).json({ message: STALE_MIRROR_CONFLICT_MESSAGE });
      return;
    }
    if (result.status === "lock_conflict") {
      req.log.error({
        adminId: req.user!.id,
        departmentId: realDepartmentId,
        ...(expectedMirrorDepartmentId !== undefined ? { expectedMirrorDepartmentId } : {}),
        status: 409,
      }, "Test faculty restore blocked by concurrent account lock");
      res.status(409).json({ message: MIRROR_LOCK_CONFLICT_MESSAGE });
      return;
    }
    if (result.status === "collision") {
      req.log.error({ adminId: req.user!.id, departmentId: realDepartmentId, mirrorDepartmentId: result.mirrorDepartmentId, status: 409 }, "Test faculty restore blocked by email collision");
      res.status(409).json({ message: "Default test faculty email is already assigned to a non-professor account in this test department or to an account in another department" });
      return;
    }

    req.log.info({
      adminId: req.user!.id,
      departmentId: realDepartmentId,
      mirrorDepartmentId: result.mirrorDepartmentId,
      result: result.status,
      status: 200,
    }, "Test faculty restore checked");
    return res.json(result);
  } catch {
    req.log.error({ adminId: req.user!.id, departmentId: realDepartmentId, status: 500 }, "Error restoring test faculty");
    return res.status(500).json({ message: "Internal server error" });
  }
});

// ---------------------------------------------------------------------------
// POST /api/superadmin/departments/:id/reset-test-credentials
// Resets only the exact canonical test accounts in a mirror department to the
// deterministic password (= the mirror dept code) atomically. Custom logins
// are preserved untouched.
// ---------------------------------------------------------------------------
router.post("/departments/:id/reset-test-credentials", validate(resetTestCredentialsBody), async (req, res) => {
  const realDepartmentId = Number(req.params.id);
  const { expectedMirrorDepartmentId } = req.body as { expectedMirrorDepartmentId?: number };
  try {
    const outcome = await resetMirrorTestCredentials(realDepartmentId, req.adminCollegeId!, {
      expectedMirrorDepartmentId,
    });

    if (outcome.status === "missing_department") {
      res.status(404).json({ message: "Department not found" });
      return;
    }
    if (outcome.status === "missing_mirror") {
      res.status(404).json({ message: "No test department found for this department" });
      return;
    }
    if (outcome.status === "ambiguous_mirror") {
      req.log.error({ adminId: req.user!.id, departmentId: realDepartmentId, status: 409 }, "Test credentials reset blocked by multiple linked test departments");
      res.status(409).json({ message: "Multiple test departments are linked to this department" });
      return;
    }
    if (outcome.status === "stale_mirror") {
      req.log.error({
        adminId: req.user!.id,
        departmentId: realDepartmentId,
        ...(expectedMirrorDepartmentId !== undefined ? { expectedMirrorDepartmentId } : {}),
        status: 409,
      }, "Test credentials reset blocked by stale or replaced test department");
      res.status(409).json({ message: STALE_MIRROR_CONFLICT_MESSAGE });
      return;
    }
    if (outcome.status === "lock_conflict") {
      req.log.error({
        adminId: req.user!.id,
        departmentId: realDepartmentId,
        ...(expectedMirrorDepartmentId !== undefined ? { expectedMirrorDepartmentId } : {}),
        status: 409,
      }, "Test credentials reset blocked by concurrent account lock");
      res.status(409).json({ message: MIRROR_LOCK_CONFLICT_MESSAGE });
      return;
    }

    req.log.info({ adminId: req.user!.id, departmentId: outcome.departmentId, mirrorDepartmentId: outcome.mirrorDepartmentId, status: 200 }, "Test credentials reset");
    return res.json({ mirrorCode: outcome.mirrorCode });
  } catch (error) {
    req.log.error({ userId: req.user!.id, status: 500 }, "Error resetting test credentials");
    return res.status(500).json({ message: "Internal server error" });
  }
});

// ---------------------------------------------------------------------------
// POST /api/superadmin/departments/:id/test-accounts
// Creates a numbered approved test resident or professor in the single linked
// mirror department for :id. Scoped to the selected college.
// ---------------------------------------------------------------------------
const createTestAccountBody = z.object({ role: z.enum(["student", "professor"]) }).strict();

router.post("/departments/:id/test-accounts", validate(createTestAccountBody), async (req, res) => {
  const realDepartmentId = Number(req.params.id);
  const { role } = req.body as { role: "student" | "professor" };
  try {
    const result = await createOneClickTestAccount(realDepartmentId, req.adminCollegeId!, role);
    if (result.status === "missing_department") {
      res.status(404).json({ message: "Department not found" });
      return;
    }
    if (result.status === "missing_mirror") {
      res.status(404).json({ message: "No test department found for this department" });
      return;
    }
    if (result.status === "ambiguous_mirror") {
      req.log.error({ adminId: req.user!.id, realDepartmentId, role, status: 409 }, "One-click test account blocked by multiple linked test departments");
      res.status(409).json({ message: "Multiple test departments are linked to this department" });
      return;
    }
    if (result.status === "stale_mirror") {
      req.log.error({ adminId: req.user!.id, realDepartmentId, role, status: 409 }, "One-click test account blocked by stale or replaced test department");
      res.status(409).json({ message: STALE_MIRROR_CONFLICT_MESSAGE });
      return;
    }
    if (result.status === "lock_conflict") {
      req.log.error({ adminId: req.user!.id, realDepartmentId, role, status: 409 }, "One-click test account blocked by concurrent account lock");
      res.status(409).json({ message: MIRROR_LOCK_CONFLICT_MESSAGE });
      return;
    }
    if (result.status === "collision") {
      req.log.error({ adminId: req.user!.id, realDepartmentId, mirrorDepartmentId: result.mirrorDepartmentId, role, status: 409 }, "One-click test account blocked by email collision");
      res.status(409).json({ message: "A test account with this email already exists. Please try again." });
      return;
    }

    const user = {
      id: result.user.id,
      fullName: result.user.fullName,
      email: result.user.email,
      role: result.user.role,
      status: result.user.status,
    };
    req.log.info({
      adminId: req.user!.id,
      realDepartmentId,
      mirrorDepartmentId: result.mirrorDepartmentId,
      createdId: user.id,
      role: user.role,
      status: 201,
    }, "One-click test account created");
    return res.status(201).json({ user });
  } catch {
    req.log.error({ adminId: req.user!.id, realDepartmentId, role, status: 500 }, "Error creating one-click test account");
    return res.status(500).json({ message: "Internal server error" });
  }
});

// ---------------------------------------------------------------------------
// POST /api/superadmin/departments/:id/replace-hod — atomic HOD swap
// Demotes the outgoing HOD to professor, promotes the incoming user to hod,
// bumps sessionVersion on both. Enforces the one-approved-HOD-per-department
// constraint the same way provisionDepartment does (check-then-insert inside
// the transaction).
// ---------------------------------------------------------------------------
const replaceHodBody = z.object({
  incomingUserId: idSchema,
}).strict();

router.post("/departments/:id/replace-hod", validate(replaceHodBody), async (req, res) => {
  const departmentId = Number(req.params.id);
  const { incomingUserId } = req.body;
  try {
    const result = await db.transaction(async (tx): Promise<
      | { error: string; status: number }
      | { demotedId: number | null; promotedId: number }
    > => {
      // 1. Verify the department exists
      const [dept] = await tx.select({ id: departmentsTable.id }).from(departmentsTable)
        .where(eq(departmentsTable.id, departmentId)).limit(1);
      if (!dept) return { error: "Department not found", status: 404 };

      // 2. Find the current approved HOD for this department (if any)
      const [currentHod] = await tx.select({ id: usersTable.id, role: usersTable.role })
        .from(usersTable)
        .where(and(eq(usersTable.departmentId, departmentId), eq(usersTable.role, "hod"), eq(usersTable.status, "approved")))
        .limit(1);

      // 3. Verify the incoming user exists, is in this department, and is a professor
      const [incoming] = await tx.select({ id: usersTable.id, role: usersTable.role, departmentId: usersTable.departmentId, status: usersTable.status })
        .from(usersTable)
        .where(eq(usersTable.id, incomingUserId))
        .limit(1);
      if (!incoming) return { error: "Incoming user not found", status: 404 };
      if (incoming.departmentId !== departmentId) return { error: "Incoming user is not in this department", status: 400 };
      if (incoming.role !== "professor") return { error: "Incoming user must be a professor in the department", status: 400 };
      if (incoming.status !== "approved") return { error: "Incoming user's account is not active", status: 400 };

      // 4. Demote current HOD to professor + bump sessionVersion (if an HOD currently exists)
      if (currentHod) {
        await tx.update(usersTable)
          .set({ role: "professor", sessionVersion: sql`${usersTable.sessionVersion} + 1` })
          .where(and(eq(usersTable.id, currentHod.id), eq(usersTable.role, "hod"), eq(usersTable.status, "approved")));

        // 5. Confirm no approved HOD remains (matches provisionDepartment's check pattern)
        const [remaining] = await tx.select({ id: usersTable.id }).from(usersTable)
          .where(and(eq(usersTable.departmentId, departmentId), eq(usersTable.role, "hod"), eq(usersTable.status, "approved")))
          .limit(1);
        if (remaining) return { error: "Failed to demote existing HOD; aborting", status: 409 };
      }

      // 6. Promote incoming user to HOD + bump sessionVersion
      await tx.update(usersTable)
        .set({ role: "hod", sessionVersion: sql`${usersTable.sessionVersion} + 1` })
        .where(and(eq(usersTable.id, incoming.id), eq(usersTable.role, "professor"), eq(usersTable.status, "approved")));

      return { demotedId: currentHod ? currentHod.id : null, promotedId: incoming.id };
    });

    if ("error" in result) {
      req.log.error({ departmentId, userId: req.user!.id, status: result.status }, "HOD replacement rejected");
      res.status(result.status).json({ message: result.error });
      return;
    }

    let emailAccepted = false;
    try {
      const [incomingHod] = await db.select({ email: usersTable.email, fullName: usersTable.fullName, departmentName: departmentsTable.name })
        .from(usersTable).innerJoin(departmentsTable, eq(departmentsTable.id, usersTable.departmentId))
        .where(and(eq(usersTable.id, result.promotedId), eq(usersTable.role, "hod"), eq(usersTable.departmentId, departmentId))).limit(1);
      if (!incomingHod) throw new Error("Promoted HOD details unavailable");
      await sendHODAppointmentEmail(incomingHod.email, incomingHod.fullName, incomingHod.departmentName);
      emailAccepted = true;
    } catch {
      req.log.error({ userId: result.promotedId, departmentId, status: 200 }, "HOD appointment email failed");
    }

    req.log.info({ departmentId, demotedId: result.demotedId, promotedId: result.promotedId, status: 200 }, result.demotedId ? "HOD replaced" : "HOD appointed");
    return res.json({ message: result.demotedId ? "HOD replaced successfully" : "HOD appointed successfully", demotedId: result.demotedId, promotedId: result.promotedId, emailAccepted });
  } catch (error) {
    req.log.error({ departmentId, userId: req.user!.id, status: 500 }, "Error replacing HOD");
    return res.status(500).json({ message: "Internal server error" });
  }
});

// ---------------------------------------------------------------------------
// POST /api/superadmin/departments/:id/appoint-hod — create and appoint an HOD
// for a department that currently has no approved HOD.
// ---------------------------------------------------------------------------
const appointHodBody = z.object({
  fullName: nameSchema,
  email: emailSchema,
}).strict();

router.post("/departments/:id/appoint-hod", validate(appointHodBody), async (req, res) => {
  const departmentId = Number(req.params.id);
  const { fullName, email } = req.body;
  try {
    const result = await db.transaction(async (tx): Promise<
      | { error: string; status: number }
      | { departmentName: string; hodId: number; initialPassword: string }
    > => {
      // 1. Verify the department exists
      const [dept] = await tx.select({ id: departmentsTable.id, name: departmentsTable.name })
        .from(departmentsTable).where(eq(departmentsTable.id, departmentId)).limit(1);
      if (!dept) return { error: "Department not found", status: 404 };

      // 2. Confirm no active HOD already exists in this department
      const [existingHod] = await tx.select({ id: usersTable.id })
        .from(usersTable)
        .where(and(eq(usersTable.departmentId, departmentId), eq(usersTable.role, "hod"), eq(usersTable.status, "approved")))
        .limit(1);
      if (existingHod) return { error: "An active HOD already exists in this department", status: 409 };

      // 3. Confirm email is not already registered
      const [existingUser] = await tx.select({ id: usersTable.id })
        .from(usersTable).where(eq(usersTable.email, email)).limit(1);
      if (existingUser) return { error: "Email already registered", status: 400 };

      // 4. Create approved HOD user
      const initialPassword = randomBytes(24).toString("base64url");
      const passwordHash = await bcrypt.hash(initialPassword, 12);
      const [created] = await tx.insert(usersTable).values({
        fullName,
        email,
        passwordHash,
        role: "hod",
        status: "approved",
        departmentId: dept.id,
      }).returning({ id: usersTable.id });

      return { departmentName: dept.name, hodId: created.id, initialPassword };
    });

    if ("error" in result) {
      req.log.error({ departmentId, userId: req.user!.id, status: result.status }, "Appoint HOD rejected");
      res.status(result.status).json({ message: result.error });
      return;
    }

    let emailAccepted = false;
    let emailFailure: ReturnType<typeof getEmailFailure> | undefined;
    try {
      await sendAccountCreatedEmail(email, fullName, result.initialPassword, "hod", result.departmentName);
      emailAccepted = true;
    } catch (error) {
      emailFailure = getEmailFailure(error);
      req.log.error({ userId: result.hodId, departmentId, status: 201, ...emailFailure }, "HOD welcome email failed");
    }

    req.log.info({ createdId: result.hodId, departmentId, status: 201 }, "HOD appointed by admin");
    return res.status(201).json({
      message: "HOD appointed successfully",
      hod: { id: result.hodId, fullName, email, departmentId },
      emailAccepted,
      ...(emailFailure ? { emailFailure } : {}),
    });
  } catch (error) {
    req.log.error({ departmentId, userId: req.user!.id, status: 500 }, "Error appointing HOD");
    return res.status(500).json({ message: "Internal server error" });
  }
});

// ---------------------------------------------------------------------------
// DELETE /api/superadmin/departments/:id — hard-delete a department
//
// Deletes the department and all rows directly scoped to it: users,
// department_configs, department_catalog, procedure_types, assignment_types,
// and assignments. Everything runs in a single transaction so either all
// rows are removed or none are.
//
// If any of these deletes trips a FK constraint deeper in the graph
// (e.g. a user is referenced by case_logs, procedure_logs, academic_logs,
// leave_records, postings, research, assessments, attendance, appraisals,
// or audit rows), Postgres returns error code 23503 and the transaction
// rolls back cleanly. The client receives a 409 explaining why. This is
// the expected, correct outcome for any department with real clinical
// activity — it is not a bug to engineer around.
// ---------------------------------------------------------------------------
export async function deleteDepartmentCascade(tx: any, targetDepartmentId: number, isMirror: boolean = false): Promise<void> {
  // Guard: when called as a mirror delete, re-verify inside the transaction
  // that the department is actually a test department. Same inline pattern as
  // the impersonation gate (see superadmin.ts impersonate route).
  if (isMirror) {
    const [targetDept] = await tx.select({
      isTest: departmentsTable.isTest,
    }).from(departmentsTable).where(eq(departmentsTable.id, targetDepartmentId)).limit(1);

    if (!targetDept || !targetDept.isTest) {
      const err: any = new Error("Refusing to hard-delete a non-test department as a mirror");
      err.statusOverride = 403;
      throw err;
    }
  }

  // 2. Collect user IDs, student IDs, and assignment IDs in this department
  const deptUsers = await tx.select({ id: usersTable.id }).from(usersTable)
    .where(eq(usersTable.departmentId, targetDepartmentId));
  const userIds = deptUsers.map((u: any) => u.id);

  let studentIds: number[] = [];
  if (userIds.length > 0) {
    const studentRows = await tx.select({ id: studentsTable.id }).from(studentsTable)
      .where(inArray(studentsTable.userId, userIds));
    studentIds = studentRows.map((s: any) => s.id);
  }

  const deptAssignments = await tx.select({ id: assignmentsTable.id }).from(assignmentsTable)
    .where(eq(assignmentsTable.departmentId, targetDepartmentId));
  const assignmentIds = deptAssignments.map((a: any) => a.id);

  // 3. Delete in FK-safe order:
  //    assignment_recipients → assignments → assignment_types → students → users → config/catalog/procs → department
  //
  //    assignment_recipients references assignments.id, students.id, and
  //    users.id (via reviewedBy), so it must go before all three.
  //    students references users.id, so it goes before users.
  //    assignments references assignment_types.id, so assignments before types.
  //    Both assignments and assignment_types reference users.id, so they go before users.
  //    Everything references departments.id, so department is last.

  // ── Conflict check + mirror cleanup ──────────────────────────────────
  // The `checkedTables` list is the single source of truth for which
  // tables carry student-side or user-side references. Both the conflict
  // count (non-mirror) and the mirror delete loop derive from it, so the
  // two cannot diverge.
  const checkedTables: Array<{ name: string; table: any; uFields: any[]; sFields: any[] }> = [
    { name: "case_logs",          table: caseLogsTable,          uFields: [caseLogsTable.supervisorId, caseLogsTable.reviewedBy],                   sFields: [caseLogsTable.studentId] },
    { name: "procedure_logs",     table: procedureLogsTable,     uFields: [procedureLogsTable.supervisorId, procedureLogsTable.reviewedBy],          sFields: [procedureLogsTable.studentId] },
    { name: "academic_logs",      table: academicLogsTable,      uFields: [academicLogsTable.supervisorId, academicLogsTable.reviewedBy],            sFields: [academicLogsTable.studentId] },
    { name: "clinical_work_logs", table: clinicalWorkLogsTable,  uFields: [clinicalWorkLogsTable.supervisorId, clinicalWorkLogsTable.reviewedBy],    sFields: [clinicalWorkLogsTable.studentId] },
    { name: "leave_records",      table: leaveRecordsTable,      uFields: [leaveRecordsTable.reviewedBy],                                           sFields: [leaveRecordsTable.studentId] },
    { name: "postings",           table: postingsTable,          uFields: [postingsTable.supervisorId],                                              sFields: [postingsTable.studentId] },
    { name: "research",           table: researchTable,          uFields: [researchTable.guideId, researchTable.coGuideId],                          sFields: [researchTable.studentId] },
    { name: "assessments",        table: assessmentsTable,       uFields: [assessmentsTable.assessorId],                                             sFields: [assessmentsTable.studentId] },
    { name: "attendance_logs",    table: attendanceLogsTable,    uFields: [attendanceLogsTable.verifiedBy],                                          sFields: [attendanceLogsTable.studentId] },
    { name: "leave_applications", table: leaveApplicationsTable, uFields: [leaveApplicationsTable.approvedBy],                                      sFields: [leaveApplicationsTable.studentId] },
    { name: "thesis_milestones",  table: thesisMilestonesTable,  uFields: [thesisMilestonesTable.guideId, thesisMilestonesTable.coGuideId],          sFields: [thesisMilestonesTable.studentId] },
    { name: "appraisals",          table: appraisalsTable,         uFields: [appraisalsTable.evaluatorId],                                             sFields: [appraisalsTable.studentId] },
    { name: "monthly_assessments", table: monthlyAssessmentsTable, uFields: [monthlyAssessmentsTable.evaluatorId],                                     sFields: [monthlyAssessmentsTable.studentId] },
    { name: "conferences",        table: conferencesTable,       uFields: [conferencesTable.supervisorId, conferencesTable.reviewedBy],              sFields: [conferencesTable.studentId] },
    { name: "awards",             table: awardsTable,            uFields: [awardsTable.supervisorId],                                                sFields: [awardsTable.studentId] },
    { name: "certifications",     table: certificationsTable,    uFields: [],                                                                        sFields: [certificationsTable.studentId] },
    { name: "audit",              table: auditTable,             uFields: [auditTable.performedById],                                                sFields: [] },
  ];

  const conflicts: string[] = [];
  const psychiatryDepartment = eq(psychiatryEntriesTable.departmentId, targetDepartmentId);
  if (isMirror) {
    await tx.delete(psychiatryEntriesTable).where(psychiatryDepartment);
  } else {
    const [result] = await tx.select({ count: sql<number>`cast(count(*) as integer)` }).from(psychiatryEntriesTable).where(or(
      psychiatryDepartment, studentIds.length ? inArray(psychiatryEntriesTable.studentId, studentIds) : undefined,
      userIds.length ? inArray(psychiatryEntriesTable.reviewerId, userIds) : undefined,
      userIds.length ? inArray(psychiatryEntriesTable.reviewedBy, userIds) : undefined,
    ));
    if (result.count > 0) conflicts.push(`psychiatry_entries (${result.count} rows)`);
  }
  if (studentIds.length > 0 || userIds.length > 0) {
    for (const entry of checkedTables) {
      const conditions = [];
      if (studentIds.length > 0) {
        for (const field of entry.sFields) conditions.push(inArray(field, studentIds));
      }
      if (userIds.length > 0) {
        for (const field of entry.uFields) conditions.push(inArray(field, userIds));
      }
      if (conditions.length === 0) continue;

      const [result] = await tx.select({ count: sql<number>`cast(count(*) as integer)` }).from(entry.table).where(or(...conditions));
      if (result && result.count > 0) {
        conflicts.push(`${entry.name} (${result.count} rows)`);
      }
    }
  }

  if (conflicts.length > 0 && !isMirror) {
    const err: any = new Error("Clinical data conflict");
    err.statusOverride = 409;
    err.conflictMessage = `Cannot delete department due to existing clinical data: ${conflicts.join(", ")}`;
    throw err;
  }

  // For mirror (test) departments, delete all rows from every checked
  // table before touching students/users. Audit is last in checkedTables
  // and references usersTable.id (NOT NULL FK), so it is already in the
  // correct position — the loop deletes it before the user-delete at the
  // bottom of this function.
  if (isMirror) {
    if (userIds.length > 0) {
      await tx.delete(auditTable).where(and(
        eq(auditTable.tableName, "users"),
        inArray(auditTable.recordId, userIds.map(String)),
        sql`${auditTable.afterState}->>'eventType' = 'profile_name_change'`,
      ));
    }
    for (const entry of checkedTables) {
      const conditions = [];
      if (studentIds.length > 0) {
        for (const field of entry.sFields) conditions.push(inArray(field, studentIds));
      }
      if (userIds.length > 0) {
        for (const field of entry.uFields) conditions.push(inArray(field, userIds));
      }
      if (conditions.length === 0) continue;
      await tx.delete(entry.table).where(or(...conditions));
    }
  }

  if (assignmentIds.length > 0) {
    await tx.delete(assignmentRecipientsTable).where(inArray(assignmentRecipientsTable.assignmentId, assignmentIds));
  }

  if (studentIds.length > 0) {
    await tx.delete(assignmentRecipientsTable).where(inArray(assignmentRecipientsTable.studentId, studentIds));
  }

  await tx.delete(assignmentsTable).where(eq(assignmentsTable.departmentId, targetDepartmentId));
  await tx.delete(assignmentTypesTable).where(eq(assignmentTypesTable.departmentId, targetDepartmentId));

  if (studentIds.length > 0) {
    await tx.delete(studentsTable).where(inArray(studentsTable.id, studentIds));
  }

  if (userIds.length > 0) {
    await tx.delete(usersTable).where(eq(usersTable.departmentId, targetDepartmentId));
  }

  await tx.delete(departmentConfigsTable).where(eq(departmentConfigsTable.departmentId, targetDepartmentId));
  await tx.delete(departmentCatalogTable).where(eq(departmentCatalogTable.departmentId, targetDepartmentId));
  await tx.delete(departmentPostingScheduleTable).where(eq(departmentPostingScheduleTable.departmentId, targetDepartmentId));
  await tx.delete(procedureTypesTable).where(eq(procedureTypesTable.departmentId, targetDepartmentId));

  // 4. Delete the department row itself
  await tx.delete(departmentsTable).where(eq(departmentsTable.id, targetDepartmentId));
}

router.delete("/departments/:id", async (req, res) => {
  const departmentId = Number(req.params.id);
  try {
    await db.transaction(async (tx) => {
      // 1. Verify the department exists
      const [dept] = await tx.select({ id: departmentsTable.id }).from(departmentsTable)
        .where(eq(departmentsTable.id, departmentId)).limit(1);
      if (!dept) {
        // Throw a sentinel to exit the transaction and return 404 below.
        const err: any = new Error("Department not found");
        err.statusOverride = 404;
        throw err;
      }

      // Look up any mirror departments — only isTest=true departments
      const mirrors = await tx.select({ id: departmentsTable.id, isTest: departmentsTable.isTest }).from(departmentsTable)
        .where(and(eq(departmentsTable.configSourceDepartmentId, departmentId), eq(departmentsTable.isTest, true)));
      
      // Delete mirrors completely before touching the target department
      for (const mirror of mirrors) {
        await deleteDepartmentCascade(tx, mirror.id, true);
      }

      // Delete the target department itself
      await deleteDepartmentCascade(tx, departmentId, false);
    });

    req.log.info({ departmentId, status: 200 }, "Department deleted");
    return res.json({ message: "Department and all associated data deleted" });
  } catch (error: any) {
    if (error.statusOverride === 404) {
      req.log.info({ departmentId, status: 404 }, "Department delete: not found");
      res.status(404).json({ message: "Department not found" });
      return;
    }
    if (error.statusOverride === 403) {
      req.log.error({ departmentId, userId: req.user!.id, status: 403 }, "Department delete refused: non-test department flagged as mirror");
      res.status(403).json({ message: error.message });
      return;
    }
    if (error.statusOverride === 409) {
      req.log.info({ departmentId, status: 409 }, "Department delete blocked by pre-check");
      res.status(409).json({ message: error.conflictMessage });
      return;
    }
    const pgErrorCode = error.code ?? error.cause?.code;
    if (pgErrorCode === "23503") {
      req.log.info({ departmentId, status: 409 }, "Department delete blocked by FK constraint");
      res.status(409).json({
        message: "This department has faculty, residents, or records that reference clinical data and cannot be deleted. Remove or reassign them first.",
      });
      return;
    }
    req.log.error({ departmentId, userId: req.user!.id, status: 500 }, "Error deleting department");
    return res.status(500).json({ message: "Internal server error" });
  }
});

// ---------------------------------------------------------------------------
// GET /api/superadmin/departments/:id/roster — plain user rows, no clinical joins
// Deliberately uses usersTable.id only (§4: never conflates with studentsTable.id).
// ---------------------------------------------------------------------------
router.get("/departments/:id/roster", async (req, res) => {
  const departmentId = Number(req.params.id);
  try {
    const [dept] = await db.select({ id: departmentsTable.id }).from(departmentsTable)
      .where(eq(departmentsTable.id, departmentId)).limit(1);
    if (!dept) { res.status(404).json({ message: "Department not found" }); return; }

    const users = await db.select({
      id: usersTable.id,
      fullName: usersTable.fullName,
      email: usersTable.email,
      role: usersTable.role,
      status: usersTable.status,
    }).from(usersTable)
      .where(eq(usersTable.departmentId, departmentId))
      .orderBy(usersTable.fullName);

    return res.json(users);
  } catch (error) {
    req.log.error({ departmentId, userId: req.user!.id, status: 500 }, "Error fetching roster");
    return res.status(500).json({ message: "Internal server error" });
  }
});

// ---------------------------------------------------------------------------
// PATCH /api/superadmin/departments/:id/users/:userId/name — rename a roster account
// Only HOD, faculty, and student accounts within the requested department can be changed.
// ---------------------------------------------------------------------------
const updateDepartmentUserNameBody = z.object({ fullName: profileNameSchema }).strict();

router.patch("/departments/:id/users/:userId/name", validate(updateDepartmentUserNameBody), async (req, res) => {
  const departmentId = Number(req.params.id);
  const targetUserId = Number(req.params.userId);
  try {
    const [department] = await db.select({ id: departmentsTable.id }).from(departmentsTable)
      .where(eq(departmentsTable.id, departmentId)).limit(1);
    if (!department) { return res.status(404).json({ message: "Department not found" }); }

    const result = await changeUserName({
      subjectUserId: targetUserId,
      actorUserId: req.user!.id,
      source: "admin_roster",
      fullName: req.body.fullName,
      departmentId,
    });
    if (result.missing) { return res.status(404).json({ message: "Department user not found" }); }
    const [updatedUser] = await db.select({
      id: usersTable.id,
      fullName: usersTable.fullName,
      email: usersTable.email,
      role: usersTable.role,
      status: usersTable.status,
    }).from(usersTable).where(and(
      eq(usersTable.id, targetUserId),
      eq(usersTable.departmentId, departmentId),
      inArray(usersTable.role, ["hod", "professor", "student"]),
    )).limit(1);

    if (!updatedUser) { return res.status(404).json({ message: "Department user not found" }); }
    return res.json(updatedUser);
  } catch (error) {
    req.log.error({ departmentId, targetUserId, userId: req.user!.id, status: 500 }, "Error updating department user name");
    return res.status(500).json({ message: "Internal server error" });
  }
});

// ---------------------------------------------------------------------------
// POST /api/superadmin/departments/:id/faculty — create a professor in any dept
// ---------------------------------------------------------------------------
const createFacultyBody = z.object({
  fullName: nameSchema,
  email: emailSchema,
}).strict();

router.post("/departments/:id/faculty", validate(createFacultyBody), async (req, res) => {
  const departmentId = Number(req.params.id);
  try {
    const [dept] = await db.select({ id: departmentsTable.id, name: departmentsTable.name }).from(departmentsTable)
      .where(eq(departmentsTable.id, departmentId)).limit(1);
    if (!dept) { res.status(404).json({ message: "Department not found" }); return; }

    const { fullName, email } = req.body;
    const [existing] = await db.select({ id: usersTable.id }).from(usersTable)
      .where(eq(usersTable.email, email)).limit(1);
    if (existing) { res.status(400).json({ message: "Email already registered" }); return; }

    const initialPassword = randomBytes(24).toString("base64url");
    const passwordHash = await bcrypt.hash(initialPassword, 12);
    const [created] = await db.insert(usersTable).values({
      fullName, email, passwordHash,
      role: "professor", status: "approved", departmentId: dept.id,
    }).returning({ id: usersTable.id });

    let emailAccepted = false;
    let emailFailure: ReturnType<typeof getEmailFailure> | undefined;
    try {
      await sendAccountCreatedEmail(email, fullName, initialPassword, "professor", dept.name);
      emailAccepted = true;
    } catch (error) {
      // Account created successfully; email failure is non-fatal.
      emailFailure = getEmailFailure(error);
      req.log.error({ userId: created.id, status: 201, ...emailFailure }, "Faculty welcome email failed");
    }

    req.log.info({ createdId: created.id, departmentId, status: 201 }, "Faculty created by admin");
    return res.status(201).json({ message: "Faculty account created", faculty: { id: created.id, fullName, email, departmentId }, emailAccepted, ...(emailFailure ? { emailFailure } : {}) });
  } catch (error) {
    req.log.error({ departmentId, userId: req.user!.id, status: 500 }, "Error creating faculty");
    return res.status(500).json({ message: "Internal server error" });
  }
});

// ---------------------------------------------------------------------------
// POST /api/superadmin/departments/:id/students — create a student (approved)
// Status is "approved" so the student is immediately active.
// Payment gate is untouched — this just creates the user + student profile row.
// ---------------------------------------------------------------------------
const createStudentBody = z.object({
  fullName: nameSchema,
  email: emailSchema,
  password: passwordSchema,
  registrationNumber: z.string().trim().max(100).optional().nullable(),
  batch: z.string().trim().min(1).max(40),
  dateOfJoining: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((s) => {
    const d = new Date(s + "T00:00:00Z");
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
  }, "Invalid date"),
  kuhsId: nameSchema,
  approvalMode: z.enum(["hod", "automatic"]).default("automatic"),
}).strict();

router.post("/departments/:id/students", validate(createStudentBody), async (req, res) => {
  const departmentId = Number(req.params.id);
  try {
    const [dept] = await db.select({ id: departmentsTable.id, name: departmentsTable.name }).from(departmentsTable)
      .where(eq(departmentsTable.id, departmentId)).limit(1);
    if (!dept) { res.status(404).json({ message: "Department not found" }); return; }

    const { fullName, email, password, registrationNumber, batch, dateOfJoining, kuhsId, approvalMode } = req.body;
    const [existing] = await db.select({ id: usersTable.id }).from(usersTable)
      .where(eq(usersTable.email, email)).limit(1);
    if (existing) { res.status(400).json({ message: "Email already registered" }); return; }

    const passwordHash = await bcrypt.hash(password, 12);
    const created = await db.transaction(async (tx) => {
      let activeHodId: number | null = null;
      if (approvalMode === "hod") {
        const [hod] = await tx.select({ id: usersTable.id }).from(usersTable)
          .where(and(eq(usersTable.departmentId, dept.id), eq(usersTable.role, "hod"), eq(usersTable.status, "approved"))).limit(1);
        activeHodId = hod?.id ?? null;
      }
      const status = approvalMode === "hod" && activeHodId !== null ? "pending" : "approved";
      const [user] = await tx.insert(usersTable).values({
        fullName, email, passwordHash,
        role: "student", status, departmentId: dept.id,
      }).returning({ id: usersTable.id });
      await tx.insert(studentsTable).values({
        userId: user.id, registrationNumber, batch,
        dateOfJoining, kuhsId, specialty: dept.name, adminProvisioned: true,
      });
      return { ...user, status, activeHodId };
    });

    let hodEmailAccepted: boolean | null = null;
    if (created.status === "pending") {
      try {
        await notifyCurrentHodOfPendingStudent(created.id);
        hodEmailAccepted = true;
      } catch {
        hodEmailAccepted = false;
        req.log.error({ userId: created.id, departmentId, status: 201 }, "Student approval notification failed");
      }
    }

    const fallback = approvalMode === "hod" && created.status === "approved" ? "no_active_hod" : null;
    req.log.info({ createdId: created.id, departmentId, status: 201 }, "Student created by admin");
    return res.status(201).json({
      message: created.status === "pending" ? "Resident account created and is awaiting HOD approval"
        : fallback ? "Resident account created and automatically approved because no active HOD is assigned"
          : "Resident account created and approved",
      student: { id: created.id, fullName, email, departmentId, status: created.status },
      approvalMode,
      approvalFallback: fallback,
      hodEmailAccepted,
    });
  } catch (error) {
    req.log.error({ departmentId, userId: req.user!.id, status: 500 }, "Error creating student");
    return res.status(500).json({ message: "Internal server error" });
  }
});

// ---------------------------------------------------------------------------
// POST /api/superadmin/users/:id/deactivate — soft-deactivate a student or faculty
// Same pattern as admin.ts DELETE /users/:id: status → "rejected", sessionVersion + 1,
// records retained. Refuses if target role is "admin" or "hod" (403).
// ---------------------------------------------------------------------------
router.post("/users/:id/deactivate", validate(z.object({}).strict()), async (req, res) => {
  const targetId = Number(req.params.id);
  try {
    const [target] = await db.select({
      id: usersTable.id,
      role: usersTable.role,
      status: usersTable.status,
    }).from(usersTable).where(eq(usersTable.id, targetId)).limit(1);

    if (!target) { res.status(404).json({ message: "User not found" }); return; }
    if (target.role === "admin" || target.role === "hod") {
      res.status(403).json({ message: "Cannot deactivate an admin or HOD via this endpoint" });
      return;
    }
    if (!["student", "professor"].includes(target.role)) {
      res.status(403).json({ message: "Cannot deactivate this account type" });
      return;
    }

    const [deactivated] = await db.update(usersTable)
      .set({ status: "rejected", sessionVersion: sql`${usersTable.sessionVersion} + 1` })
      .where(and(eq(usersTable.id, targetId), inArray(usersTable.status, ["approved", "pending"])))
      .returning({ id: usersTable.id });

    if (!deactivated) {
      const [current] = await db.select({ status: usersTable.status }).from(usersTable)
        .where(eq(usersTable.id, targetId)).limit(1);
      if (!current) { res.status(404).json({ message: "User not found" }); return; }
      if (current.status === "rejected") {
        res.json({ message: "Account is already deactivated; records retained" });
        return;
      }
      res.status(409).json({ message: "Account status changed before deactivation could be completed" });
      return;
    }

    req.log.info({ targetId, status: 200 }, "Account deactivated by admin");
    return res.json({ message: "Account deactivated; records retained" });
  } catch (error) {
    req.log.error({ targetId, userId: req.user!.id, status: 500 }, "Error deactivating account");
    return res.status(500).json({ message: "Internal server error" });
  }
});

// ---------------------------------------------------------------------------
// POST /api/superadmin/users/:id/reactivate — undo a deactivation
// Same pattern as admin.ts POST /users/:id/reactivate: status "rejected" →
// "approved", sessionVersion + 1. Refuses admin and HOD accounts (403).
// ---------------------------------------------------------------------------
router.post("/users/:id/reactivate", validate(z.object({}).strict()), async (req, res) => {
  const targetId = Number(req.params.id);
  try {
    const [target] = await db.select({ id: usersTable.id, role: usersTable.role, status: usersTable.status })
      .from(usersTable).where(eq(usersTable.id, targetId)).limit(1);

    if (!target) { res.status(404).json({ message: "User not found" }); return; }
    if (!["student", "professor"].includes(target.role)) {
      res.status(403).json({ message: "Only residents and faculty can be reactivated here" });
      return;
    }
    if (target.status !== "rejected") {
      res.status(409).json({ message: "This account is not deactivated" });
      return;
    }

    await db.update(usersTable)
      .set({ status: "approved", sessionVersion: sql`${usersTable.sessionVersion} + 1` })
      .where(and(eq(usersTable.id, targetId), eq(usersTable.status, "rejected"), inArray(usersTable.role, ["student", "professor"])));

    req.log.info({ targetId, status: 200 }, "Account reactivated by admin");
    return res.json({ message: "Account reactivated. The user must sign in again." });
  } catch (error) {
    req.log.error({ targetId, userId: req.user!.id, status: 500 }, "Error reactivating account");
    return res.status(500).json({ message: "Internal server error" });
  }
});

// ---------------------------------------------------------------------------
// DELETE /api/superadmin/users/:id/hard — permanently delete a resident or faculty
// member in any department. Refuses admin and HOD accounts (403).
// :id is a usersTable.id; the studentsTable.id is resolved inside the cascade (§4).
// ---------------------------------------------------------------------------
router.delete("/users/:id/hard", async (req, res) => {
  const targetId = Number(req.params.id);
  try {
    const [target] = await db.select({ id: usersTable.id, role: usersTable.role, departmentId: usersTable.departmentId })
      .from(usersTable).where(eq(usersTable.id, targetId)).limit(1);

    if (!target) { res.status(404).json({ message: "User not found" }); return; }
    if (target.role !== "student" && target.role !== "professor") {
      res.status(403).json({ message: "Only residents and faculty can be permanently deleted here" });
      return;
    }
    const role = target.role;

    let deletedCounts: Record<string, number> = {};
    let certificateFileKeys: string[] = [];
    await db.transaction(async (tx) => {
      // Assignment types the target created are department-scoped, so they pass to the
      // department's HOD. With no approved HOD they pass to the acting admin.
      const [hod] = await tx.select({ id: usersTable.id }).from(usersTable)
        .where(and(eq(usersTable.departmentId, target.departmentId!), eq(usersTable.role, "hod"), eq(usersTable.status, "approved"))).limit(1);
      ({ deletedCounts, certificateFileKeys } = await hardDeleteUserCascade(tx, targetId, role, hod?.id ?? req.user!.id));
    });

    // After commit only; best-effort, never alters the response.
    await deleteStoredFilesBestEffort(certificateFileKeys, req.log);

    req.log.info({ targetId, departmentId: target.departmentId, status: 200 }, "Account hard-deleted by admin");
    return res.json({ message: "Account and associated records permanently deleted", deletedRecords: deletedCounts });
  } catch (error: any) {
    if (error instanceof HardDeleteBlockedError) {
      req.log.warn({ targetId, status: 409 }, "Hard-delete blocked by Psychiatry links");
      res.status(409).json({
        message: "This faculty member is a Psychiatry unit chief or reviewer on Psychiatry entries. Reassign the unit chief and pending entries before deleting the account.",
        conflicts: error.conflicts,
      });
      return;
    }
    if (error instanceof PsychiatryLinkedDeleteError) {
      req.log.info({ targetId, userId: req.user!.id, status: 409 }, "Hard-delete blocked by Psychiatry links");
      res.status(409).json({ message: error.conflictMessage });
      return;
    }
    const pgErrorCode = error.code ?? error.cause?.code;
    if (pgErrorCode === "23503") {
      req.log.error({ targetId, userId: req.user!.id, status: 409 }, "Hard-delete blocked by FK constraint");
      res.status(409).json({ message: "Hard-delete failed due to related data conflict" });
      return;
    }
    req.log.error({ targetId, userId: req.user!.id, status: 500 }, "Error hard-deleting account");
    return res.status(500).json({ message: "Internal server error" });
  }
});

const impersonateAttempts = new Map<number, { count: number; expires: number }>();

// ---------------------------------------------------------------------------
// POST /api/superadmin/users/:id/impersonate — log in as a test account
// ---------------------------------------------------------------------------
router.post("/users/:id/impersonate", validate(z.object({}).strict()), async (req, res) => {
  const targetId = Number(req.params.id);
  const adminId = req.user!.id;
  
  const now = Date.now();
  for (const [key, value] of impersonateAttempts) if (value.expires <= now) impersonateAttempts.delete(key);
  const entry = impersonateAttempts.get(adminId);
  if ((!entry && impersonateAttempts.size >= 5000) || (entry && entry.count >= 100)) {
    res.setHeader("Retry-After", "900");
    res.status(429).json({ message: "Too many impersonation attempts. Try again later." }); 
    return;
  }
  impersonateAttempts.set(adminId, { count: (entry?.count || 0) + 1, expires: entry?.expires || now + 900000 });

  try {
    const [target] = await db.select({
      id: usersTable.id,
      role: usersTable.role,
      status: usersTable.status,
      departmentId: usersTable.departmentId,
      sessionVersion: usersTable.sessionVersion,
    }).from(usersTable).where(eq(usersTable.id, targetId)).limit(1);

    if (!target) { res.status(404).json({ message: "User not found" }); return; }

    if (!target.departmentId) {
      res.status(403).json({ message: "User has no department" }); return;
    }
    
    const [dept] = await db.select({
      isTest: departmentsTable.isTest,
    }).from(departmentsTable).where(eq(departmentsTable.id, target.departmentId)).limit(1);
    
    if (!dept || !dept.isTest) {
      res.status(403).json({ message: "Cannot impersonate accounts outside of test departments" }); return;
    }

    if (!["hod", "professor", "student"].includes(target.role)) {
      res.status(403).json({ message: "Cannot impersonate this account type" }); return;
    }

    if (target.status !== "approved") {
      res.status(403).json({ message: "Cannot impersonate inactive accounts" }); return;
    }

    const token = jwt.sign({ 
      id: target.id, 
      sessionVersion: target.sessionVersion,
      impersonatedBy: adminId,
      impersonatorSessionVersion: req.user!.sessionVersion,
      origIat: Math.floor(Date.now() / 1000),
    }, JWT_SECRET, { algorithm: "HS256", expiresIn: IMPERSONATION_TOKEN_LIFETIME });

    req.log.info({ adminId, targetId: target.id, role: target.role, departmentId: target.departmentId, status: target.status }, "Admin impersonated user");

    return res.json({ ...await sessionProfile(target.id), token });
  } catch (error) {
    req.log.error({ targetId, adminId, status: 500 }, "Error impersonating user");
    return res.status(500).json({ message: "Internal server error" });
  }
});

router.post("/departments/:id/completion-enrolment", async (req,res) => {
  const departmentId = Number(req.params.id);
  const [dept] = await db.select().from(departmentsTable).where(and(eq(departmentsTable.id, departmentId), eq(departmentsTable.collegeId, req.adminCollegeId!)));
  if (!dept || dept.isTest || dept.configSourceDepartmentId !== null) { res.status(403).json({message:"Select the real department in this college"}); return; }
  await db.insert(completionPolicyVersionsTable).values({departmentId,version:1,createdBy:req.user!.id}).onConflictDoNothing();
  res.json({enrolled:true});
});

router.delete("/departments/:id/completion-enrolment", async (req,res) => {
  const departmentId = Number(req.params.id);
  const result = await db.transaction(async (tx) => {
    const [dept] = await tx.select({ id: departmentsTable.id, isTest: departmentsTable.isTest,
      configSourceDepartmentId: departmentsTable.configSourceDepartmentId })
      .from(departmentsTable)
      .where(and(eq(departmentsTable.id, departmentId), eq(departmentsTable.collegeId, req.adminCollegeId!)))
      .for("update");
    if (!dept || dept.isTest || dept.configSourceDepartmentId !== null) return { status: 403, message: "Select the real department in this college" };

    const [latest] = await tx.select().from(completionPolicyVersionsTable)
      .where(eq(completionPolicyVersionsTable.departmentId, departmentId))
      .orderBy(desc(completionPolicyVersionsTable.version)).limit(1).for("update");
    if (!latest) return { status: 404, message: "Completion policy setup is not enabled" };
    if (latest.version !== 1 || latest.state !== "draft" || latest.cohortKey !== null || latest.effectiveFrom !== null || latest.publishedAt !== null || Object.keys(latest.reviewSettings ?? {}).length > 0) {
      return { status: 409, message: "Setup cannot be cancelled after a policy has been published or paused" };
    }

    const [target] = await tx.select({ id: completionPolicyTargetsTable.id }).from(completionPolicyTargetsTable)
      .where(eq(completionPolicyTargetsTable.policyVersionId, latest.id)).limit(1);
    const [monthDecision] = await tx.select({ id: monthlyLogbookDecisionsTable.id }).from(monthlyLogbookDecisionsTable)
      .where(eq(monthlyLogbookDecisionsTable.policyVersionId, latest.id)).limit(1);
    const [finalDecision] = await tx.select({ id: finalCompletionDecisionsTable.id }).from(finalCompletionDecisionsTable)
      .where(eq(finalCompletionDecisionsTable.policyVersionId, latest.id)).limit(1);
    if (target || monthDecision || finalDecision) return { status: 409, message: "Setup cannot be cancelled because policy records already exist" };

    const [deleted] = await tx.delete(completionPolicyVersionsTable)
      .where(and(eq(completionPolicyVersionsTable.id, latest.id), eq(completionPolicyVersionsTable.departmentId, departmentId)))
      .returning({ id: completionPolicyVersionsTable.id });
    return deleted ? { status: 200, message: "Unused completion policy setup cancelled" } : { status: 409, message: "Reload and try again" };
  });
  if (result.status === 200) req.log.info({ departmentId, status: 200 }, "Unused completion policy setup cancelled");
  res.status(result.status).json({ message: result.message });
});

export default router;

import { maintenanceAnnouncementsTable } from "@workspace/db";

// Validation schema for announcements
const announcementSchema = z.object({
  // Accept legacy fields while older admin tabs are open, but never trust or persist them.
  title: z.string().max(255).optional(),
  description: z.string().max(8000).optional(),
  expectedImpact: z.string().max(2000).optional().nullable(),
  startAt: z.string().datetime(),
  endAt: z.string().datetime(),
  audienceRoles: z.array(z.enum(["student", "professor", "hod", "public"])).min(1)
    .refine((roles) => new Set(roles).size === roles.length, "Audience roles must be unique"),
}).refine(data => new Date(data.endAt) > new Date(data.startAt), {
  message: "End time must be after start time",
  path: ["endAt"]
});

// GET /api/superadmin/announcements
router.get("/announcements", async (req, res) => {
  try {
    const now = new Date();
    const announcements = await db.select()
      .from(maintenanceAnnouncementsTable)
      .where(and(gt(maintenanceAnnouncementsTable.endAt, now), isNull(maintenanceAnnouncementsTable.cancelledAt)))
      .orderBy(sql`${maintenanceAnnouncementsTable.startAt} DESC`);
      
    const mapped = announcements.map((a: any) => {
      const status = a.startAt <= now ? "active" : "scheduled";
      
      const notice = buildMaintenanceNotice(a.startAt, a.endAt, status === "active" ? "active" : "scheduled");
      return { ...a, title: notice.heading, description: notice.message, expectedImpact: null, status };
    });
    
    return res.json(mapped);
  } catch (error) {
    return res.status(500).json({ message: "Failed to fetch announcements" });
  }
});

// POST /api/superadmin/announcements
router.post("/announcements", validate(announcementSchema), async (req, res) => {
  try {
    const { startAt, endAt, audienceRoles } = req.body;
    
    if (new Date(startAt) <= new Date()) {
      return res.status(400).json({ message: "Start time must be in the future" });
    }
    
    const [inserted] = await db.insert(maintenanceAnnouncementsTable)
      .values({
        title: "ELogbook scheduled maintenance",
        description: buildMaintenanceNotice(startAt, endAt, "scheduled").message,
        expectedImpact: null,
        startAt: new Date(startAt),
        endAt: new Date(endAt),
        audienceRoles,
        createdBy: req.user!.id
      }).returning();
      
    // Audit trail
    await db.insert(auditTable).values({
      tableName: "maintenance_announcements",
      recordId: String(inserted.id),
      action: "CREATE",
      performedById: req.user!.id,
      afterState: inserted
    });
    
    return res.status(201).json(inserted);
  } catch (error) {
    return res.status(500).json({ message: "Failed to create announcement" });
  }
});

// PUT /api/superadmin/announcements/:id
router.patch("/announcements/:id", validate(announcementSchema), async (req, res) => {
  try {
    const id = Number(req.params.id);
    const { startAt, endAt, audienceRoles } = req.body;
    
    const [before] = await db.select().from(maintenanceAnnouncementsTable).where(eq(maintenanceAnnouncementsTable.id, id));
    if (!before) return res.status(404).json({ message: "Not found" });
    if (before.cancelledAt) return res.status(400).json({ message: "Cannot edit a cancelled announcement" });
    const now = new Date();
    if (before.endAt <= now) return res.status(400).json({ message: "Cannot edit a completed announcement" });
    if (before.startAt > now && new Date(startAt) <= now) return res.status(400).json({ message: "Start time must be in the future" });
    if (before.startAt <= now && new Date(startAt).getTime() !== before.startAt.getTime()) {
      return res.status(400).json({ message: "The start time of active maintenance cannot be changed" });
    }
    if (new Date(endAt) <= now) return res.status(400).json({ message: "End time must be in the future" });

    const [updated] = await db.update(maintenanceAnnouncementsTable)
      .set({
        title: "ELogbook scheduled maintenance",
        description: buildMaintenanceNotice(startAt, endAt, "scheduled").message,
        expectedImpact: null,
        startAt: new Date(startAt),
        endAt: new Date(endAt),
        audienceRoles,
        updatedAt: new Date()
      })
      .where(eq(maintenanceAnnouncementsTable.id, id))
      .returning();
      
    await db.insert(auditTable).values({
      tableName: "maintenance_announcements",
      recordId: String(id),
      action: "UPDATE",
      performedById: req.user!.id,
      beforeState: before,
      afterState: updated
    });
    
    return res.json(updated);
  } catch (error) {
    return res.status(500).json({ message: "Failed to update announcement" });
  }
});

// POST /api/superadmin/announcements/:id/cancel
router.post("/announcements/:id/cancel", async (req, res) => {
  try {
    const id = Number(req.params.id);
    
    const [before] = await db.select().from(maintenanceAnnouncementsTable).where(eq(maintenanceAnnouncementsTable.id, id));
    if (!before) return res.status(404).json({ message: "Not found" });
    if (before.cancelledAt) return res.status(400).json({ message: "Already cancelled" });
    
    const [updated] = await db.update(maintenanceAnnouncementsTable)
      .set({ cancelledAt: new Date(), updatedAt: new Date() })
      .where(eq(maintenanceAnnouncementsTable.id, id))
      .returning();
      
    await db.insert(auditTable).values({
      tableName: "maintenance_announcements",
      recordId: String(id),
      action: "UPDATE",
      performedById: req.user!.id,
      beforeState: before,
      afterState: updated
    });
    
    return res.json(updated);
  } catch (error) {
    return res.status(500).json({ message: "Failed to cancel announcement" });
  }
});

// Support Tickets Admin Endpoints
const patchSupportTicketSchema = z.object({
  status: z.enum(["open", "in_progress", "resolved"]).optional(),
  adminNotes: z.string().max(5000).nullable().optional(),
}).strict();

// GET /api/superadmin/support/tickets/count-open
router.get("/support/tickets/count-open", async (req, res) => {
  try {
    const [{ count }] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(supportTicketsTable)
      .where(eq(supportTicketsTable.status, "open"));

    res.json({ count: count ?? 0 });
  } catch (error) {
    res.status(500).json({ message: "Failed to fetch open tickets count" });
  }
});

// GET /api/superadmin/support/tickets
router.get("/support/tickets", async (req, res) => {
  try {
    const page = Math.max(1, parseInt(String(req.query.page || "1"), 10) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(String(req.query.limit || "20"), 10) || 20));
    const offset = (page - 1) * limit;

    const rawStatus = typeof req.query.status === "string" ? req.query.status.trim() : "";
    const statusFilter = ["open", "in_progress", "resolved"].includes(rawStatus)
      ? rawStatus
      : null;

    const whereClause = statusFilter ? eq(supportTicketsTable.status, statusFilter) : undefined;

    const [{ total }] = await db
      .select({ total: sql<number>`count(*)::int` })
      .from(supportTicketsTable)
      .where(whereClause);

    const tickets = await db
      .select({
        id: supportTicketsTable.id,
        referenceCode: supportTicketsTable.referenceCode,
        name: supportTicketsTable.name,
        email: supportTicketsTable.email,
        phone: supportTicketsTable.phone,
        category: supportTicketsTable.category,
        message: supportTicketsTable.message,
        pageUrl: supportTicketsTable.pageUrl,
        userAgent: supportTicketsTable.userAgent,
        userId: supportTicketsTable.userId,
        status: supportTicketsTable.status,
        adminNotes: supportTicketsTable.adminNotes,
        emailStatus: supportTicketsTable.emailStatus,
        createdAt: supportTicketsTable.createdAt,
        updatedAt: supportTicketsTable.updatedAt,
        resolvedAt: supportTicketsTable.resolvedAt,
        userFullName: usersTable.fullName,
        userEmail: usersTable.email,
        userRole: usersTable.role,
        departmentName: departmentsTable.name,
      })
      .from(supportTicketsTable)
      .leftJoin(usersTable, eq(supportTicketsTable.userId, usersTable.id))
      .leftJoin(departmentsTable, eq(usersTable.departmentId, departmentsTable.id))
      .where(whereClause)
      .orderBy(desc(supportTicketsTable.createdAt))
      .limit(limit)
      .offset(offset);

    res.json({
      tickets,
      total: total ?? 0,
      page,
      limit,
      totalPages: Math.ceil((total ?? 0) / limit),
    });
  } catch (error) {
    res.status(500).json({ message: "Failed to fetch support tickets" });
  }
});

// PATCH /api/superadmin/support/tickets/:id
router.patch("/support/tickets/:id", validate(patchSupportTicketSchema), async (req, res) => {
  try {
    const id = Number(req.params.id);
    const [existing] = await db
      .select()
      .from(supportTicketsTable)
      .where(eq(supportTicketsTable.id, id))
      .limit(1);

    if (!existing) {
      res.status(404).json({ message: "Ticket not found" });
      return;
    }

    const { status, adminNotes } = req.body;
    const updateData: Partial<typeof supportTicketsTable.$inferInsert> = {
      updatedAt: new Date(),
    };

    if (adminNotes !== undefined) {
      updateData.adminNotes = adminNotes;
    }

    if (status !== undefined) {
      updateData.status = status;
      if (status === "resolved") {
        updateData.resolvedAt = new Date();
      } else if (existing.status === "resolved" && status !== "resolved") {
        updateData.resolvedAt = null;
      }
    }

    const [updated] = await db
      .update(supportTicketsTable)
      .set(updateData)
      .where(eq(supportTicketsTable.id, id))
      .returning();

    await db.insert(auditTable).values({
      tableName: "support_tickets",
      recordId: String(id),
      action: "UPDATE",
      performedById: req.user!.id,
      beforeState: existing,
      afterState: updated,
    }).catch(() => {});

    res.json(updated);
  } catch (error) {
    res.status(500).json({ message: "Failed to update support ticket" });
  }
});

